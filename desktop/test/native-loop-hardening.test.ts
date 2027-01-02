import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compatibleRun } from '../../src/modules/providers/compatible.js';
import { helperEffort } from '../electron/effort';
import { Questions } from '../electron/questions';
import { ToolLoop } from '../electron/tool-loop';

const profile = { baseUrl: 'https://ai.example.test/v1', model: 'step-chat' };
const encoder = new TextEncoder();
const text = (content: string) => ({ choices: [{ delta: { content } }] });
const calls = (...items: [string, string][]) => ({
  choices: [
    { delta: { tool_calls: items.map(([name, args], index) => ({ index, id: `c${index}`, function: { name, arguments: args } })) } },
  ],
});
const DONE = '[DONE]';
type Step = object | string | 'drop' | 'hang';
/** One scripted reply per request; 'drop' breaks the connection and 'hang' leaves it silent. */
const service = (...replies: Step[][]) => {
  const bodies: any[] = [];
  const fetcher = (async (_url: unknown, init: { body: string }) => {
    bodies.push(JSON.parse(init.body));
    const steps = [...(replies[bodies.length - 1] ?? [])];
    const stream = new ReadableStream({
      async pull(controller) {
        const step = steps.shift();
        if (step === 'drop') return controller.error(new TypeError('terminated'));
        if (step === 'hang') return new Promise(() => {});
        if (step === undefined) return controller.close();
        controller.enqueue(encoder.encode(`data: ${typeof step === 'string' ? step : JSON.stringify(step)}\n\n`));
      },
    });
    return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
  }) as unknown as typeof fetch;
  return { bodies, fetcher };
};
const context = (extra: object = {}) => {
  const shown = { text: '' };
  return {
    shown,
    nativeTools: [{ type: 'function', function: { name: 'files', parameters: {} } }],
    nativeToolCall: async (call: { arguments: string }) => 'result of ' + call.arguments,
    emit: (delta: string) => void (shown.text += delta),
    discard: (count: number) => void (shown.text = shown.text.slice(0, -count)),
    roundRetryMs: 0,
    ...extra,
  };
};

for (const [name, cut] of [
  ['a dropped connection', ['drop']],
  ['a stream that ends early', []],
  ['a stream that goes silent', ['hang']],
  ['a provider error inside the stream', [{ error: { code: 502 } }]],
] as [string, Step[]][])
  test(`native loop: ${name} repeats only that reply, with everything read so far`, async () => {
    const { bodies, fetcher } = service([calls(['files', '{"input":"a.md"}']), DONE], [text('ครึ่งคำ'), ...cut], [text('คำตอบเต็ม'), DONE]);
    const rounds: any[] = [];
    let ran = 0;
    const ctx = context({
      streamIdleMs: 30,
      onRound: (round: any) => rounds.push(round),
      nativeToolCall: async () => (ran++, 'เนื้อหา a.md'),
    });
    assert.equal(await compatibleRun('คำถาม', profile, ctx, fetcher), 'คำตอบเต็ม');
    assert.equal(ran, 1, 'the tool is not run again');
    assert.equal(ctx.shown.text, 'คำตอบเต็ม', 'the cut text left the screen');
    assert.deepEqual(bodies[2].messages, bodies[1].messages);
    assert.equal(bodies[2].messages.at(-1).content, 'เนื้อหา a.md');
    assert.deepEqual(
      rounds.map(r => [r.tools, Boolean(r.code)]),
      [
        [1, false],
        [0, true],
        [0, false],
      ],
    );
    assert.equal(typeof rounds[0].ttftMs, 'number', 'a reply that only calls tools has a first sign of life too');
  });

test('native loop: a stream that keeps being cut fails after two more tries', async () => {
  const cut: Step[] = [text('ครึ่ง'), 'drop'];
  const { bodies, fetcher } = service(cut, cut, cut, cut);
  await assert.rejects(compatibleRun('q', profile, context(), fetcher), { message: 'PROVIDER_STREAM_INCOMPLETE' });
  assert.equal(bodies.length, 3);
});

test('a request without the loop still reports a cut stream at once', async () => {
  const { bodies, fetcher } = service([text('ครึ่ง'), 'drop']);
  await assert.rejects(compatibleRun('q', profile, { emit: () => {} }, fetcher), { message: 'PROVIDER_STREAM_INCOMPLETE' });
  assert.equal(bodies.length, 1);
});

test('native loop: the reply timeout starts again each round, and stopping ends the run', async () => {
  const wait = (ms: number) => new Promise(done => setTimeout(done, ms));
  const { fetcher } = service([calls(['files', '{}']), DONE], [calls(['files', '{}']), DONE], [text('จบ'), DONE]);
  const slowTool = context({ roundTimeoutMs: 120, nativeToolCall: async () => (await wait(90), 'ok') });
  assert.equal(await compatibleRun('q', profile, slowTool, fetcher), 'จบ', '180 ms of tools do not spend a 120 ms reply');

  const controller = new AbortController();
  const stopped = service([calls(['files', '{}'], ['files', '{}']), DONE]);
  const ctx = context({ signal: controller.signal, nativeToolCall: async () => (controller.abort(), 'x') });
  await assert.rejects(compatibleRun('q', profile, ctx, stopped.fetcher), { message: 'CANCELLED' });
  assert.equal(stopped.bodies.length, 1);
});

test('native loop: reads run three at a time, everything else alone, and results keep the asked order', async () => {
  const asked: [string, string][] = ['r1', 'r2', 'r3', 'r4', 'write', 'r5'].map(id => ['files', JSON.stringify({ id })]);
  const { bodies, fetcher } = service([calls(...asked), DONE], [text('ok'), DONE]);
  let running = 0;
  const together: Record<string, number> = {};
  const ctx = context({
    nativeToolParallel: (call: { arguments: string }) => !call.arguments.includes('write'),
    nativeToolCall: async (call: { arguments: string }) => {
      const { id } = JSON.parse(call.arguments);
      running++;
      await new Promise(done => setTimeout(done, id === 'r1' ? 30 : 10));
      together[id] = running;
      running--;
      return id;
    },
  });
  await compatibleRun('q', profile, ctx, fetcher);
  assert.equal(Math.max(...Object.values(together)), 3);
  assert.equal(together.write, 1);
  const results = bodies[1].messages.filter((m: any) => m.role === 'tool');
  assert.deepEqual(
    results.map((m: any) => [m.tool_call_id, m.content]),
    ['r1', 'r2', 'r3', 'r4', 'write', 'r5'].map((id, i) => [`c${i}`, id]),
  );
});

test('native loop: past the budget no more tools are offered and the model is told to write', async () => {
  const { bodies, fetcher } = service([calls(['files', '{}']), DONE], [text('คำตอบจากที่อ่านมา'), DONE]);
  assert.equal(await compatibleRun('q', profile, context({ nativeToolStop: () => true }), fetcher), 'คำตอบจากที่อ่านมา');
  assert.equal(bodies[1].tool_choice, 'none');
  assert.match(bodies[1].messages.at(-1).content, /write the complete answer now/);
});

test('native loop: the round after the last tool round is told to write, not only refused tools', async () => {
  const read: Step[] = [calls(['files', '{}']), DONE];
  const { bodies, fetcher } = service(read, read, [text('คำตอบจากที่อ่านมา'), DONE]);
  assert.equal(await compatibleRun('q', profile, context({ nativeToolRounds: 2 }), fetcher), 'คำตอบจากที่อ่านมา');
  assert.deepEqual(
    bodies.map(b => b.tool_choice),
    [undefined, undefined, 'none'],
  );
  assert.doesNotMatch(JSON.stringify(bodies[1].messages), /write the answer now/);
  assert.match(bodies[2].messages.at(-1).content, /Do not request tools: write the answer now/);
});

test('native loop: older results shrink by the host budget, rarely, and the newest stays whole', async () => {
  const count = (value: string) => value.length;
  const replies = Array.from({ length: 6 }, (): Step[] => [calls(['files', '{}']), DONE]);
  const { bodies, fetcher } = service(...replies, [text('ok'), DONE]);
  const ctx = context({ nativeToolBudget: { tokens: 10_000, count }, nativeToolCall: async () => 'ก'.repeat(2500) });
  await compatibleRun('q', profile, ctx, fetcher);
  const shrunk = bodies.map(b => b.messages.filter((m: any) => m.role === 'tool' && m.content.includes('read_remaining')).length);
  // Each result is a quarter of the budget, and one shortening still leaves room for the round after it.
  assert.deepEqual(shrunk, [0, 0, 0, 0, 3, 3, 5]);
  assert.ok(bodies.every(b => b.messages.at(-1).role !== 'tool' || b.messages.at(-1).content.length === 2500));
  assert.ok(bodies.every(b => count(JSON.stringify(b.messages)) <= 10_000));
});

test('native loop: a phone photo counts as a fixed size, so a tool call does not end the run as too long', async () => {
  // A phone photo shrunk to 2,048 px is about 1.4 million characters of base64; the service reads it as image tokens.
  const photo = { mime: 'image/jpeg', data: 'A'.repeat(1_400_000) };
  const count = (value: string) => Math.ceil(value.length / 4);
  const { bodies, fetcher } = service([calls(['memory', '{"input":"ทีมจัดงาน"}']), DONE], [text('คำตอบจากรูป'), DONE]);
  const ctx = context({ images: [photo], nativeToolBudget: { tokens: 60_000, count }, nativeToolCall: async () => 'ก'.repeat(3000) });
  assert.equal(await compatibleRun('ในรูปคืองานอะไร', profile, ctx, fetcher), 'คำตอบจากรูป');
  assert.equal(bodies.length, 2);
  const picture = bodies[1].messages.find((m: any) => m.role === 'user').content[1];
  assert.equal(picture.image_url.url, 'data:image/jpeg;base64,' + photo.data, 'the picture itself is still sent whole');
  assert.equal(bodies[1].messages.at(-1).content.length, 3000, 'the result is not shortened because of the picture');
});

test('native loop: text past the request limit still ends the run, with or without a picture', async () => {
  const photo = { mime: 'image/png', data: 'A'.repeat(1_000_000) };
  for (const images of [undefined, [photo]]) {
    const { bodies, fetcher } = service([calls(['files', '{}']), DONE], [text('ไม่ควรถึง'), DONE]);
    const ctx = context({ images, nativeToolCall: async () => 'ก'.repeat(240_000) });
    const long = 'ข'.repeat(160_000);
    await assert.rejects(compatibleRun(long, profile, ctx, fetcher), /PROMPT_TOO_LONG/);
    assert.equal(bodies.length, 1);
  }
});

test('bridged calls that run together stay in the order they were asked for', async () => {
  const loop = new ToolLoop({
    enabled: () => true,
    check: async () => {},
    readOnly: (request: any) => request.tool !== 'patch',
    outgoing: async (value: string) => value,
    execute: async (request: any) => {
      await new Promise(done => setTimeout(done, request.input === 'first' ? 20 : 1));
      return 'text of ' + request.input;
    },
  } as any);
  const call = (name: string, input: string, args = {}) => ({ name, arguments: JSON.stringify({ input, args }) });
  assert.equal(loop.bridgeParallel(call('files', 'a.md', { action: 'read' })), true);
  assert.equal(loop.bridgeParallel(call('patch', 'a.md', { old_string: 'a', new_string: 'b' })), false);
  assert.equal(loop.bridgeParallel({ name: 'files', arguments: '{"input":' }), false);
  const signal = new AbortController().signal;
  await loop.run(
    'q',
    async () => {
      await Promise.all(['first', 'second'].map(input => loop.bridgeCall(call('files', input, { action: 'read' }), signal)));
      const kept = loop.bridgedText();
      assert.ok(kept.indexOf('text of first') < kept.indexOf('text of second'));
      return 'done';
    },
    signal,
  );
});

test('small helper calls think lightly on a service that lists no levels, and never where a listed model lacks the level', () => {
  const compatible = { provider: 'compatible', protocol: 'openai', model: 'step-chat' } as const;
  assert.equal(helperEffort(compatible), 'low');
  assert.equal(
    helperEffort({ ...compatible, models: [{ id: 'step-chat', label: '', efforts: [{ id: 'high' }] }] }),
    undefined,
    'only a listed level is sent',
  );
  assert.equal(helperEffort({ ...compatible, protocol: 'anthropic' }), undefined);
  assert.equal(helperEffort({ provider: 'openai', model: 'x' }), undefined);
});

test('a question nobody answers is not a cancellation', async () => {
  const events: string[] = [];
  const questions = new Questions(e => events.push(e.type), 10);
  const keepAlive = setTimeout(() => {}, 1000);
  await assert.rejects(questions.ask('s', 'งานไหน', ['ก', 'ข'], new AbortController().signal), { message: 'QUESTION_UNANSWERED' });
  clearTimeout(keepAlive);
  assert.deepEqual(events, ['question', 'question-close']);
});
