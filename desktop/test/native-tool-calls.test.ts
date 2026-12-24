import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { loopRequests } from '../src/tools';
import { NATIVE_TOOL, NATIVE_TOOL_RULE, TOOL_USE_RULE, nativeToolModel, toolUseModel } from '../electron/tool-loop';
import { compatibleModels } from '../electron/providers';
import { LOOP_TOOLS } from '../src/tools';
import { WorkService, type Harness } from '../electron/service';
import { Store } from '../electron/store';
import type { Connection } from '../src/types';
const routing: any = await import('../../src/modules/router/service.js');
const boundary: any = await import('../../src/modules/router/task-boundary.js');
const privacy: any = await import('../../src/modules/privacy/index.js');

test('the native function offers every loop tool by name and the step-tool fields', () => {
  assert.equal(NATIVE_TOOL.function.name, 'step_tool');
  assert.deepEqual(NATIVE_TOOL.function.parameters.properties.tool.enum, [...LOOP_TOOLS]);
  assert.deepEqual(NATIVE_TOOL.function.parameters.required, ['tool', 'input']);
  assert.ok(JSON.stringify(NATIVE_TOOL).length < 2000);
});

test('a converted call with a code fence in its content is read whole', () => {
  const content = 'ตัวอย่าง\n```js\nx\n```';
  const fence = '```step-tool\n' + JSON.stringify({ tool: 'changes', input: 'a.md', content }).replace(/`/g, '\\u0060') + '\n```';
  assert.deepEqual(loopRequests('บันทึก\n\n' + fence), [{ tool: 'changes', input: 'a.md', content }]);
});

function run(connection: Partial<Connection>, native: boolean, scoped?: string) {
  const store = new Store(':memory:');
  store.put('connection', 'c', { id: 'c', provider: 'compatible', model: 'fixture', ready: true, ...connection } as Connection);
  store.put('settings', 'main', { workspace: tmpdir(), team: 'cc' });
  const seen: { tools?: readonly unknown[]; system: string }[] = [];
  const harness: Harness = {
    root: resolve('..'),
    route: (query, opts) => routing.queryStepRouter(query, { autoRoute: true, authorityChecks: true, ...opts }),
    contextPolicy: boundary.classifyContextPolicy,
    privacy: privacy.evaluatePrivacyGate,
    skillMetadata: async () => null,
    documentPrivacy: async () => null,
    nextOutput: async () => null,
    toolLoop: () => true,
    nativeToolCalls: () => native,
    ...(scoped ? { toolInstructions: () => scoped } : {}),
    tools: async () => ({
      enabled: () => true,
      check: async () => {},
      readOnly: () => true,
      execute: async () => 'x',
      outgoing: async s => s,
    }),
  };
  const service = new WorkService(
    store,
    harness,
    async () => ({
      context: { cwd: tmpdir(), env: {} },
      adapter: {
        run: async (_prompt, _c, context) => {
          seen.push({ tools: context.nativeTools, system: context.system || '' });
          return 'คำตอบ';
        },
      },
    }),
    () => {},
  );
  const session = store.create('c', 'cc');
  return service
    .run(session.id, 'ช่วยสรุปงานวันนี้', '', true, undefined, 'chat')
    .then(() => seen)
    .finally(() => store.close());
}

test('policy nativeToolCalls offers the function only to OpenAI-compatible connections', async () => {
  const on = await run({}, true);
  assert.deepEqual(on[0].tools, [NATIVE_TOOL]);
  assert.ok(on[0].system.includes(NATIVE_TOOL_RULE));
  const off = await run({}, false);
  assert.equal(off[0].tools, undefined);
  assert.ok(!off[0].system.includes(NATIVE_TOOL_RULE));
  const anthropic = await run({ protocol: 'anthropic' }, true);
  assert.equal(anthropic[0].tools, undefined);
  const codex = await run({ provider: 'openai' }, true);
  assert.equal(codex[0].tools, undefined);
});

test('the organization gateway turns native calls on per model, without policy nativeToolCalls', async () => {
  const listed = (nativeToolCalls?: boolean) => ({
    models: [{ id: 'fixture', label: 'fixture', ...(nativeToolCalls === undefined ? {} : { nativeToolCalls }) }],
  });
  const on = await run(listed(true), false);
  assert.deepEqual(on[0].tools, [NATIVE_TOOL]);
  assert.ok(on[0].system.includes(NATIVE_TOOL_RULE));
  assert.equal((await run(listed(false), false))[0].tools, undefined);
  assert.equal((await run(listed(), false))[0].tools, undefined);
  // Scoped tool rules (the web's Workspace tools) get the offer for such a model, never from the policy switch alone.
  const scoped = await run(listed(true), false, 'Only workspace tools: files, reference.');
  assert.deepEqual(scoped[0].tools, [NATIVE_TOOL]);
  assert.ok(scoped[0].system.includes(NATIVE_TOOL_RULE));
  assert.equal((await run({}, true, 'Only workspace tools: files, reference.'))[0].tools, undefined);
  // Another model on the same list does not count, and the Anthropic protocol never gets the offer.
  assert.equal((await run({ model: 'other', ...listed(true) }, false))[0].tools, undefined);
  assert.equal((await run({ protocol: 'anthropic', ...listed(true) }, false))[0].tools, undefined);
});

test('only an explicit native_tool_calls field in a model list marks a model; OpenRouter "tools" does not', async () => {
  const list = async (data: unknown[]) =>
    compatibleModels(
      { id: 'c', provider: 'compatible', model: 'step-chat', baseUrl: 'https://fixture.invalid/v1' } as Connection,
      'k',
      (async () => new Response(JSON.stringify({ data }), { headers: { 'content-type': 'application/json' } })) as typeof fetch,
    );
  const models = await list([
    { id: 'step-chat', native_tool_calls: true, supports_tools: true },
    { id: 'step-long' },
    { id: 'deepseek/deepseek-v4.1-flash-1214', supported_parameters: ['tools', 'tool_choice', 'parallel_tool_calls'] },
    { id: 'no-tools', native_tool_calls: true, supports_tools: false },
    { id: 'step-loop', native_tool_calls: true, native_tool_loop: true, supports_tools: true },
    { id: 'loop-only', native_tool_loop: true, supports_tools: true },
  ]);
  assert.deepEqual(
    models.filter(m => m.nativeToolCalls).map(m => m.id),
    ['step-chat', 'step-loop'],
  );
  // The native tool loop needs native calls too; the field alone does nothing.
  assert.deepEqual(
    models.filter(m => m.nativeToolLoop).map(m => m.id),
    ['step-loop'],
  );
  assert.equal(nativeToolModel({ model: 'step-chat', models }), true);
  assert.equal(nativeToolModel({ model: 'step-long', models }), false);
  assert.ok(NATIVE_TOOL_RULE.includes('same reply'));
});

test('models other than Claude are told to act with tools instead of describing the call (Hermes-style discipline)', async () => {
  for (const model of ['step-chat', 'deepseek/deepseek-v4.1-flash', 'qwen/qwen3.5-27b', 'gemini-3.8-flash-medium', 'gpt-5.2', 'z-ai/glm-5'])
    assert.equal(toolUseModel({ provider: 'compatible', model }), true, model);
  for (const connection of [
    { provider: 'claude', model: '' },
    { provider: 'compatible', model: 'anthropic/claude-haiku-5-5' },
    { provider: 'compatible', model: 'step-claude-sonnet' },
  ])
    assert.equal(toolUseModel(connection), false, JSON.stringify(connection));
  const deepseek = await run({ model: 'deepseek/deepseek-v4.1-flash' }, false);
  assert.ok(deepseek[0].system.includes(TOOL_USE_RULE));
  // Scoped rules (the web's Workspace tools) get it too: the web runs the same model and the same failure.
  assert.ok((await run({ model: 'step-chat' }, false, 'Only workspace tools: files, reference.'))[0].system.includes(TOOL_USE_RULE));
  assert.ok(!(await run({ model: 'anthropic/claude-haiku-5-5' }, false))[0].system.includes(TOOL_USE_RULE));
  assert.ok(TOOL_USE_RULE.length < 1000, 'the block stays short: it is sent on every turn');
});
