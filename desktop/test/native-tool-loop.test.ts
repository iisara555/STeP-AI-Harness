import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { CORE_NATIVE_TOOLS, NATIVE_LOOP_RULE, nativeToolFunctions, nativeToolLoopModel } from '../electron/native-tools';
import { NATIVE_TOOL } from '../electron/tool-loop';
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

test('reads repeated in a row inside the native loop are steered, then refused (no turns to count them)', async () => {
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
  const run = async (prompt: string, _c: Connection, context: any) => {
    if (selection(prompt)) return '{"skillId":null,"reason":"general"}';
    const list = { name: 'files', arguments: '{"input":"notes","args":{"action":"list"}}' };
    const read = { name: 'reference', arguments: '{"input":"afp-procurement-procedure","args":{"action":"outline"}}' };
    for (const call of [read, read, read, read, list, read]) results.push(JSON.parse(await context.nativeToolCall(call, context.signal)));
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
      [true, 'read', false],
      [true, 'repeat', false],
    ],
  );
  assert.ok(outcome.trail?.some(t => t.includes('(repeat)')));
  assert.ok(outcome.calls?.some(c => c.startsWith('files notes action=list')));
});

test('a section inside an earlier read of the same document is pointed to, not sent again', async () => {
  const { ToolLoop } = await import('../electron/tool-loop');
  const whole = '4. ขั้นตอน\n' + 'ก'.repeat(300) + '\n4.1 กรณีที่ 1\n' + 'ข'.repeat(400) + '\n4.2 กรณีที่ 2\n' + 'ค'.repeat(400);
  const texts: Record<string, string> = {
    '4. ขั้นตอน': whole,
    '4.1 กรณีที่ 1': '4.1 กรณีที่ 1\n' + 'ข'.repeat(400),
    '5. แบบฟอร์ม': '5. แบบฟอร์ม\n' + 'ฟ'.repeat(400),
  };
  let executed = 0;
  const loop = new ToolLoop({
    enabled: () => true,
    check: async () => {},
    readOnly: () => true,
    outgoing: async (value: string) => value,
    execute: async (request: any) => {
      executed++;
      return { id: request.input, section: request.args?.section, text: texts[String(request.args?.section)] };
    },
  } as any);
  const signal = new AbortController().signal;
  // Bridged calls go through the same execute as text requests (bridge() adds only the run check).
  const call = (section: string, input = 'afp-procurement-procedure') =>
    (loop as any).execute({ tool: 'reference', input, args: { section } }, signal);
  const first = await call('4. ขั้นตอน');
  const inner = await call('4.1 กรณีที่ 1');
  const other = await call('5. แบบฟอร์ม');
  const elsewhere = await call('4.1 กรณีที่ 1', 'afp-annual-inventory-procedure');
  assert.equal(executed, 4);
  assert.equal(first.ok, true);
  assert.equal(inner.repeat, true);
  assert.equal(inner.id, first.id);
  assert.match(inner.text, /already part of an earlier result/);
  assert.notEqual(other.repeat, true);
  assert.notEqual(elsewhere.repeat, true);
});
