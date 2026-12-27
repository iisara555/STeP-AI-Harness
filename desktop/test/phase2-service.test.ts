import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { Store } from '../electron/store';
import { WorkService, type Harness } from '../electron/service';
import type { Connection, RunEvent } from '../src/types';
const privacy: any = await import('../../src/modules/privacy/index.js');
test('work assistant emits only host-confirmed metadata and stops when its privacy policy is revoked', async () => {
  const store = new Store(':memory:');
  store.put('connection', 'c', { id: 'c', provider: 'openai', model: 'test', ready: true } as Connection);
  store.put('settings', 'main', { workspace: tmpdir(), team: 'cc' });
  const session = store.create('c', 'cc');
  const events: RunEvent[] = [];
  let calls = 0,
    allowed = true,
    toolCalls = 0;
  const harness: Harness = {
    root: tmpdir(),
    route: async () => ({ routingContract: { mode: 'GENERAL', authority: { status: 'ALLOW' } } }),
    contextPolicy: () => ({ history: 'ignore', carryover: false }),
    privacy: privacy.evaluatePrivacyGate,
    assistantPolicy: () => (allowed ? undefined : 'ASSISTANT_PRIVACY_REQUIRED'),
    skillMetadata: async () => null,
    documentPrivacy: async () => null,
    nextOutput: async () => null,
    toolLoop: () => true,
    tools: async () => ({
      enabled: () => true,
      check: async () => {},
      readOnly: () => true,
      execute: async () => {
        toolCalls++;
        return 'synthetic source content';
      },
      outgoing: async text => text,
    }),
  };
  const service = new WorkService(
    store,
    harness,
    async () => ({
      context: { cwd: tmpdir(), env: {} },
      adapter: {
        run: async () => (++calls === 1 ? '```step-tool\n{"tool":"files","input":"private-name.txt"}\n```' : 'Synthetic completed result'),
      },
    }),
    event => events.push(event),
  );
  try {
    await service.run(session.id, 'Read this file', '', true, undefined, 'chat', undefined, [], { workflow: 'assistant' });
    const work = events.filter(event => event.type === 'work-action').map(event => event.workAction!);
    assert.deepEqual(
      work.map(event => event.state),
      ['running', 'done'],
    );
    assert.equal(work[0].id, work[1].id);
    assert.doesNotMatch(JSON.stringify(work), /private-name|synthetic source/);
    assert.equal(store.session(session.id).runs?.at(-1)?.workflow, 'assistant');
    allowed = false;
    await assert.rejects(
      service.run(session.id, 'Read again', '', true, undefined, 'chat', undefined, [], { workflow: 'assistant' }),
      /ASSISTANT_PRIVACY_REQUIRED/,
    );
    assert.equal(toolCalls, 1);
    assert.equal(calls, 2);
  } finally {
    store.close();
  }
});
test('every connection searches via the host without a native provider search or extra model call', async () => {
  for (const provider of ['openai', 'claude', 'gemini', 'antigravity', 'compatible', 'copilot'] as const) {
    const store = new Store(':memory:');
    store.put('connection', 'c', { id: 'c', provider, model: 'synthetic', ready: true } as Connection);
    store.put('settings', 'main', { workspace: tmpdir() });
    const session = store.create('c', 'cc');
    let searches = 0,
      calls = 0;
    const harness: Harness = {
      root: tmpdir(),
      route: async () => ({ routingContract: { mode: 'GENERAL', authority: { status: 'ALLOW' }, mandatoryReferences: [] } }),
      contextPolicy: () => ({ history: 'ignore', carryover: false }),
      privacy: privacy.evaluatePrivacyGate,
      skillMetadata: async () => null,
      documentPrivacy: async () => null,
      nextOutput: async () => null,
      toolLoop: () => true,
      publicSearch: async (query, signal) => {
        assert.equal(query, 'public synthetic query');
        assert.equal(signal.aborted, false);
        searches++;
        return '[Synthetic public source](https://www.example.org/announcement)\n[Unrelated drama episode](https://www.example.net/drama-ep1)';
      },
      tools: async scope => ({
        enabled: () => true,
        check: async () => {},
        readOnly: () => true,
        outgoing: async text => text,
        execute: request => scope.search(request.input!),
      }),
    };
    const service = new WorkService(
      store,
      harness,
      async () => ({
        context: { cwd: tmpdir(), env: {} },
        adapter: {
          run: async (prompt, _c, context) => {
            assert.notEqual(context.webSearch, true, 'native search must not be used');
            calls++;
            if (calls === 1) return '```step-tool\n{"tool":"web_search","input":"public synthetic query"}\n```';
            assert.match(prompt, /Synthetic public source/);
            return 'Answer with [Synthetic public source](https://www.example.org/announcement)';
          },
        },
      }),
      () => {},
    );
    await service.run(session.id, 'Find public information', '', false, undefined, 'chat');
    assert.equal(store.session(session.id).status, 'review', provider);
    assert.equal(searches, 1, provider);
    assert.equal(calls, 2, provider);
    // Only the hit the answer cites is a source; the unrelated hit in the same result list is not shown.
    assert.deepEqual(
      store.session(session.id).messages.at(-1)?.webSources,
      [{ title: 'Synthetic public source', url: 'https://www.example.org/announcement' }],
      provider,
    );
    store.close();
  }
});
test('after two empty or failed web searches, later searches in the same answer fail at once', async () => {
  // A refusing search engine is not asked again for every wording of the question (2026-12-27).
  const store = new Store(':memory:');
  store.put('connection', 'c', { id: 'c', provider: 'openai', model: 'synthetic', ready: true } as Connection);
  store.put('settings', 'main', { workspace: tmpdir() });
  const session = store.create('c', 'cc');
  let searches = 0,
    calls = 0,
    lastPrompt = '';
  const harness: Harness = {
    root: tmpdir(),
    route: async () => ({ routingContract: { mode: 'GENERAL', authority: { status: 'ALLOW' }, mandatoryReferences: [] } }),
    contextPolicy: () => ({ history: 'ignore', carryover: false }),
    privacy: privacy.evaluatePrivacyGate,
    skillMetadata: async () => null,
    documentPrivacy: async () => null,
    nextOutput: async () => null,
    toolLoop: () => true,
    publicSearch: async () => {
      searches++;
      throw new Error(searches === 1 ? 'WEB_SEARCH_NO_RESULTS' : 'WEB_SEARCH_INVALID_RESPONSE');
    },
    tools: async scope => ({
      enabled: () => true,
      check: async () => {},
      readOnly: () => true,
      outgoing: async text => text,
      execute: request => scope.search(request.input!),
    }),
  };
  const service = new WorkService(
    store,
    harness,
    async () => ({
      context: { cwd: tmpdir(), env: {} },
      adapter: {
        run: async prompt => {
          calls++;
          lastPrompt = prompt;
          if (calls <= 3) return '```step-tool\n{"tool":"web_search","input":"public synthetic query ' + calls + '"}\n```';
          return 'ยังยืนยันจากเว็บไม่ได้ในตอนนี้';
        },
      },
    }),
    () => {},
  );
  await service.run(session.id, 'Find public information', '', false, undefined, 'chat');
  assert.equal(searches, 2, 'the third search never reaches the search engine');
  assert.equal(calls, 4);
  assert.match(lastPrompt, /WEB_SEARCH_UNAVAILABLE/);
  store.close();
});
test('web_search hits an answer does not use are not shown as its sources', async () => {
  const store = new Store(':memory:');
  store.put('connection', 'c', { id: 'c', provider: 'antigravity', model: 'synthetic', ready: true } as Connection);
  store.put('settings', 'main', { workspace: tmpdir() });
  const session = store.create('c', 'cc');
  let calls = 0;
  const harness: Harness = {
    root: tmpdir(),
    route: async () => ({ routingContract: { mode: 'GENERAL', authority: { status: 'ALLOW' }, mandatoryReferences: [] } }),
    contextPolicy: () => ({ history: 'ignore', carryover: false }),
    privacy: privacy.evaluatePrivacyGate,
    skillMetadata: async () => null,
    documentPrivacy: async () => null,
    nextOutput: async () => null,
    toolLoop: () => true,
    publicSearch: async () =>
      '[Royal Betrothal EP01](https://www.example.net/drama-ep1)\n[Royal Betrothal cast](https://www.example.com/cast)',
    tools: async scope => ({
      enabled: () => true,
      check: async () => {},
      readOnly: () => true,
      outgoing: async text => text,
      execute: request => scope.search(request.input!),
    }),
  };
  const service = new WorkService(
    store,
    harness,
    async () => ({
      context: { cwd: tmpdir(), env: {} },
      adapter: {
        run: async () => {
          calls++;
          if (calls === 1) return '```step-tool\n{"tool":"web_search","input":"public synthetic query"}\n```';
          return 'Writing advice from general knowledge, no web source used.';
        },
      },
    }),
    () => {},
  );
  await service.run(session.id, 'Help me write a promo post', '', false, undefined, 'chat');
  assert.equal(store.session(session.id).status, 'review');
  assert.equal(calls, 2);
  assert.equal(store.session(session.id).messages.at(-1)?.webSources, undefined);
  store.close();
});
test('chat and draft both run gated tools and count retries and every model turn', async () => {
  for (const mode of ['chat', 'draft'] as const) {
    const store = new Store(':memory:');
    store.put('connection', 'c', { id: 'c', provider: 'openai', model: 'test', ready: true } as Connection);
    const session = store.create('c', 'cc');
    store.put('settings', 'main', { workspace: tmpdir(), team: 'cc', assistant: 'test' });
    let calls = 0,
      executions = 0;
    const counts: number[] = [];
    const harness: Harness = {
      root: tmpdir(),
      route: async () => ({ routingContract: { mode: 'GENERAL', authority: { status: 'ALLOW' }, mandatoryReferences: [] } }),
      contextPolicy: () => ({ history: 'ignore', carryover: false }),
      privacy: privacy.evaluatePrivacyGate,
      skillMetadata: async () => null,
      documentPrivacy: async () => null,
      nextOutput: async () => null,
      toolLoop: () => true,
      tools: async scope => ({
        enabled: () => true,
        check: async () => {
          assert.equal(scope.contract.authority.status, 'ALLOW');
        },
        readOnly: () => true,
        execute: async () => {
          executions++;
          return 'checked data';
        },
        outgoing: async t => t,
      }),
      recordUsage: (_c, count) => counts.push(count.total),
    };
    const service = new WorkService(
      store,
      harness,
      async () => ({
        context: { cwd: tmpdir(), env: {} },
        adapter: {
          run: async (prompt, _c, context) => {
            calls++;
            context.onUsage?.({ input: 3, output: 2, total: 5 });
            if (calls === 1) throw new Error('PROVIDER_BUSY');
            if (calls === 2) {
              assert.ok(context.system?.includes('host-governed tools'));
              return '```step-tool\n{"tool":"files","input":"a.txt"}\n```';
            }
            assert.ok(prompt.includes('checked data'));
            return 'Completed draft';
          },
        },
      }),
      () => {},
      undefined,
      undefined,
      [0, 0, 0],
    );
    await service.run(session.id, 'Read the local note', '', false, undefined, mode);
    const done = store.session(session.id);
    assert.equal(done.status, 'review');
    assert.equal(calls, 3);
    assert.equal(executions, 1);
    assert.equal(done.usage?.total, 15);
    assert.deepEqual(counts, [5, 5, 5]);
    assert.equal(done.runs?.[0].steps[0].usage?.total, 15);
    assert.equal(done.messages.at(-1)?.text.includes('step-tool'), false);
    if (mode === 'draft') assert.equal(done.proposals[0].text, 'Completed draft');
    store.close();
  }
});
test('toolLoop off leaves validated proposals inert', async () => {
  const store = new Store(':memory:');
  store.put('connection', 'c', { id: 'c', provider: 'openai', ready: true });
  store.put('settings', 'main', { workspace: tmpdir() });
  const session = store.create('c', 'cc');
  let effects = 0;
  const harness: Harness = {
    root: tmpdir(),
    route: async () => ({ routingContract: { mode: 'GENERAL', authority: { status: 'ALLOW' } } }),
    contextPolicy: () => ({ history: 'ignore', carryover: false }),
    privacy: privacy.evaluatePrivacyGate,
    skillMetadata: async () => null,
    documentPrivacy: async () => null,
    nextOutput: async () => null,
    toolLoop: () => false,
    tools: async () => {
      effects++;
      throw new Error('must not run');
    },
  };
  const service = new WorkService(
    store,
    harness,
    async () => ({ context: { cwd: tmpdir(), env: {} }, adapter: { run: async () => '```step-tool\n{"tool":"files","input":"a"}\n```' } }),
    () => {},
  );
  await service.run(session.id, 'Read note', '', false, undefined, 'chat');
  assert.equal(effects, 0);
  assert.equal(store.session(session.id).status, 'review');
  store.close();
});
