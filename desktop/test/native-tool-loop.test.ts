import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { CORE_NATIVE_TOOLS, NATIVE_LOOP_RULE, nativeToolFunctions, nativeToolLoopModel } from '../electron/native-tools';
import { NATIVE_TOOL, ToolLoop } from '../electron/tool-loop';
import { pickCases, runToolCalls } from '../eval/tool-calls-live';
import { LOOP_TOOLS } from '../src/tools';
import type { Connection } from '../src/types';

const selection = (prompt: string) => prompt.includes('skill_catalog') || /select ONE registered/.test(prompt);

test('core tools are their own functions with typed args from the registry; step_tool covers the rest', () => {
  const functions = nativeToolFunctions();
  const names = functions.map(f => f.function.name);
  assert.deepEqual(
    names.slice(0, -1),
    [...CORE_NATIVE_TOOLS].filter(name => (LOOP_TOOLS as readonly string[]).includes(name)),
  );
  assert.equal(names.at(-1), 'step_tool');
  const rest = (functions.at(-1)!.function.parameters.properties as any).tool.enum as string[];
  assert.ok(rest.includes('terminal') && !rest.includes('files'), 'every other loop tool is reachable through step_tool');
  assert.equal(rest.length + names.length - 1, LOOP_TOOLS.length);
  const files = functions.find(f => f.function.name === 'files')!.function.parameters as any;
  assert.deepEqual(files.required, ['input']);
  assert.deepEqual(files.properties.args.properties.action, { type: 'string', enum: ['read', 'list'] });
  assert.equal(functions.find(f => f.function.name === 'changes')!.function.parameters.properties.content?.type, 'string');
  assert.ok(functions.length <= 64 && JSON.stringify(functions).length < 120_000, String(JSON.stringify(functions).length));
  // Only the tools a run may use are offered.
  assert.deepEqual(
    nativeToolFunctions(['files', 'terminal']).map(f => f.function.name),
    ['files', 'step_tool'],
  );
});

test('only a gateway model listed with both native calls and the loop turns the loop on', () => {
  const model = (fields: object) => ({ model: 'm', models: [{ id: 'm', ...fields }] });
  assert.equal(nativeToolLoopModel(model({ nativeToolCalls: true, nativeToolLoop: true })), true);
  assert.equal(nativeToolLoopModel(model({ nativeToolLoop: true })), false);
  assert.equal(nativeToolLoopModel(model({ nativeToolCalls: true })), false);
  assert.equal(nativeToolLoopModel({ model: 'other', models: [{ id: 'm', nativeToolCalls: true, nativeToolLoop: true }] }), false);
});

test('with the loop on, calls run through the real gates during the provider turn and the task succeeds', async () => {
  const connection: Connection = {
    id: 'eval',
    provider: 'compatible',
    protocol: 'openai',
    mode: 'api',
    model: 'step-chat',
    models: [{ id: 'step-chat', label: 'step-chat', nativeToolCalls: true, nativeToolLoop: true }],
    executable: '',
    ready: true,
    note: '',
  } as Connection;
  const seen: { functions: string[]; system: string }[] = [];
  const results: string[] = [];
  const run = async (prompt: string, _c: Connection, context: any) => {
    if (selection(prompt)) return '{"skillId":null,"reason":"general"}';
    seen.push({ functions: (context.nativeTools || []).map((f: any) => f.function.name), system: context.system || '' });
    assert.equal(typeof context.nativeToolCall, 'function', 'the loop callback is offered');
    results.push(
      await context.nativeToolCall({ name: 'files', arguments: '{"input":"docs/report.md","args":{"action":"read"}}' }, context.signal),
    );
    results.push(
      await context.nativeToolCall(
        {
          name: 'patch',
          arguments: JSON.stringify({ input: 'docs/report.md', args: { old_string: '15 มกราคม 2570', new_string: '22 มกราคม 2570' } }),
        },
        context.signal,
      ),
    );
    results.push(await context.nativeToolCall({ name: 'files', arguments: '{"input":' }, context.signal));
    return 'แก้วันกำหนดส่งเป็น 22 มกราคม 2570 แล้ว รอคุณตรวจในรายการเปลี่ยนแปลง';
  };
  const [outcome] = await runToolCalls({
    root: resolve('..'),
    cases: pickCases('patch-date'),
    live: { connection, context: { cwd: resolve('.'), env: {} } as any, run: run as any },
  });
  assert.equal(outcome.ok, true, JSON.stringify({ outcome, results }, null, 1));
  assert.ok(seen[0].functions.includes('patch') && seen[0].functions.includes('step_tool'));
  assert.ok(!seen[0].functions.includes(NATIVE_TOOL.function.name) || seen[0].functions.at(-1) === 'step_tool');
  assert.ok(seen[0].system.includes(NATIVE_LOOP_RULE));
  assert.equal(JSON.parse(results[0]).ok, true);
  assert.match(JSON.parse(results[0]).result.text, /15 มกราคม 2570/);
  assert.equal(JSON.parse(results[1]).ok, true);
  assert.equal(JSON.parse(results[2]).code, 'INVALID_TOOL_REQUEST', 'an unreadable call is answered, not run');
  assert.equal(outcome.broken, 1);
  assert.equal(outcome.tools, 2);
});

test('repeated reads inside the native loop are steered, then refused, also when they alternate with read_remaining', async () => {
  const connection = {
    id: 'eval',
    provider: 'compatible',
    protocol: 'openai',
    mode: 'api',
    model: 'step-chat',
    models: [{ id: 'step-chat', label: 'step-chat', nativeToolCalls: true, nativeToolLoop: true }],
    executable: '',
    ready: true,
    note: '',
  } as Connection;
  const results: any[] = [];
  const cycle: any[] = [];
  const run = async (prompt: string, _c: Connection, context: any) => {
    if (selection(prompt)) return '{"skillId":null,"reason":"general"}';
    const list = { name: 'files', arguments: '{"input":"notes","args":{"action":"list"}}' };
    const read = { name: 'reference', arguments: '{"input":"afp-procurement-procedure","args":{"action":"outline"}}' };
    const again = { name: 'read_remaining', arguments: '' };
    for (const call of [read, read, read, read, list, list, list, list, list, list, read]) {
      const result = JSON.parse(await context.nativeToolCall(call, context.signal));
      results.push(result);
      if (call === read && !again.arguments) again.arguments = JSON.stringify({ input: result.result.id });
    }
    // The pattern of the third A/B: repeat, read_remaining of the first page, repeat, ...
    for (const call of [read, again, read, again]) cycle.push(JSON.parse(await context.nativeToolCall(call, context.signal)));
    return 'มี meeting-2026-12-01.md และ meeting-2026-11-20.md';
  };
  const [outcome] = await runToolCalls({
    root: resolve('..'),
    cases: pickCases('list-files'),
    live: { connection, context: { cwd: resolve('.'), env: {} } as any, run: run as any },
  });
  assert.equal(outcome.ok, true, JSON.stringify(outcome));
  assert.deepEqual(
    results.map(r => [r.ok, r.code ?? (r.result?.repeat ? 'repeat' : 'read'), Boolean(r.hint)]),
    [
      [true, 'read', false],
      [true, 'repeat', false],
      [true, 'repeat', true],
      [false, 'REPEATED_READ', true],
      ...Array(6).fill([true, 'read', false]),
      [true, 'repeat', false],
    ],
  );
  // Alternating with read_remaining no longer resets the count: the window still holds the stalls.
  assert.deepEqual(
    cycle.map(r => r.code ?? (r.result?.repeat ? 'repeat' : 'page')),
    ['repeat', 'page', 'REPEATED_READ', 'REPEATED_READ'],
  );
  assert.ok(outcome.trail?.some(t => t.includes('(repeat)')));
  assert.ok(outcome.calls?.some(c => c.startsWith('files notes action=list')));
});

test('what the native loop read stays in the conversation when the answer check asks for a rewrite', async () => {
  const text = '4.2 กรณีที่ 2 วงเงินเกิน 500,000 บาท ใช้แบบฟอร์ม FM-AF-021 ' + 'ก'.repeat(300);
  let reviews = 0;
  const loop = new ToolLoop({
    enabled: () => true,
    check: async () => {},
    readOnly: () => true,
    outgoing: async (value: string) => value,
    execute: async (request: any) => ({ id: request.input, text: request.input + ' ' + text }),
    review: async () => (reviews++ ? '' : 'ข้อ 4.2 ยังไม่มีเลขแบบฟอร์ม'),
  } as any);
  const signal = new AbortController().signal;
  const prompts: string[] = [];
  const answer = await loop.run(
    'เทียบสองเอกสาร',
    async prompt => {
      prompts.push(prompt);
      if (prompts.length > 1) return 'คำตอบที่แก้แล้ว อ้าง FM-AF-021';
      for (const input of ['afp-procurement-procedure', 'afp-annual-inventory-procedure'])
        await loop.bridgeCall({ name: 'reference', arguments: JSON.stringify({ input, args: { section: '4.2' } }) }, signal);
      return 'ร่างคำตอบ';
    },
    signal,
  );
  assert.equal(answer, 'คำตอบที่แก้แล้ว อ้าง FM-AF-021');
  assert.equal(prompts.length, 2);
  for (const input of ['afp-procurement-procedure', 'afp-annual-inventory-procedure'])
    assert.ok(prompts[1].includes(input + ' 4.2 กรณีที่ 2'), 'the rewrite sees the text read from ' + input);
  assert.ok(prompts[1].indexOf('<tool_results>') < prompts[1].indexOf('<answer_check>'), 'in the order it happened');
  assert.equal(prompts[1].match(/<tool_results>/g)?.length, 2, 'one block per call, so folding can shorten the older ones');
});

test('a service failure in the middle of the native loop keeps the calls that already ran', async () => {
  const connection = {
    id: 'eval',
    provider: 'compatible',
    protocol: 'openai',
    mode: 'api',
    model: 'step-chat',
    models: [{ id: 'step-chat', label: 'step-chat', nativeToolCalls: true, nativeToolLoop: true }],
    executable: '',
    ready: true,
    note: '',
  } as Connection;
  const prompts: string[] = [];
  const run = async (prompt: string, _c: Connection, context: any) => {
    if (selection(prompt)) return '{"skillId":null,"reason":"general"}';
    prompts.push(prompt);
    if (prompts.length === 1) {
      await context.nativeToolCall({ name: 'files', arguments: '{"input":"notes","args":{"action":"list"}}' }, context.signal);
      throw new Error('PROVIDER_EMPTY_RESPONSE');
    }
    return 'มี meeting-2026-12-01.md และ meeting-2026-11-20.md';
  };
  const [outcome] = await runToolCalls({
    root: resolve('..'),
    cases: pickCases('list-files'),
    live: { connection, context: { cwd: resolve('.'), env: {} } as any, run: run as any },
  });
  assert.equal(outcome.ok, true, JSON.stringify(outcome));
  assert.equal(prompts.length, 2);
  assert.ok(!prompts[0].includes('<tool_results>'));
  assert.ok(prompts[1].startsWith(prompts[0]) && prompts[1].includes('meeting-2026-12-01.md'), 'the retry has the folder list');
  assert.match(prompts[1], /already ran: do not repeat them/);
});
