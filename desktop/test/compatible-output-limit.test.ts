import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CompatibleAdapter, compatibleOutputLimit } from '../electron/providers';
import type { Connection } from '../src/types';

const organization = (models: Connection['models'], extra: Partial<Connection> = {}): Connection =>
  ({
    id: 'org',
    provider: 'compatible',
    mode: 'api',
    protocol: 'openai',
    preset: 'organization',
    baseUrl: 'https://gateway.invalid/v1',
    model: 'step-long',
    ready: true,
    models,
    ...extra,
  }) as Connection;

test('the organization gateway answer limit comes from its model list', () => {
  assert.equal(compatibleOutputLimit(organization([{ id: 'step-long', label: 'long', maxOutputTokens: 32_000 }])), 32_000);
  // A policy or connection limit wins.
  assert.equal(
    compatibleOutputLimit(organization([{ id: 'step-long', label: 'long', maxOutputTokens: 32_000 }], { maxOutputTokens: 4096 })),
    4096,
  );
  // Capped to what the request check accepts.
  assert.equal(compatibleOutputLimit(organization([{ id: 'step-long', label: 'long', maxOutputTokens: 200_000 }])), 65_536);
  // Another model's limit, a missing list or a nonsense value leaves the default.
  assert.equal(compatibleOutputLimit(organization([{ id: 'step-chat', label: 'chat', maxOutputTokens: 32_000 }])), undefined);
  assert.equal(compatibleOutputLimit(organization(undefined)), undefined);
  assert.equal(compatibleOutputLimit(organization([{ id: 'step-long', label: 'long', maxOutputTokens: 12 }])), undefined);
});

test('other OpenAI-compatible services keep the 8,192-token default even when their list names more', () => {
  assert.equal(
    compatibleOutputLimit({
      preset: 'openrouter',
      model: 'some/model',
      models: [{ id: 'some/model', label: 'm', maxOutputTokens: 128_000 }],
    }),
    undefined,
  );
});

test('a request to the organization gateway asks for the listed limit', async () => {
  const bodies: any[] = [];
  const event = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;
  const adapter = new CompatibleAdapter((async (_url: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(
      event({ choices: [{ delta: { content: 'ok' } }] }) + event({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n',
      { headers: { 'content-type': 'text/event-stream' } },
    );
  }) as typeof fetch);
  const run = (connection: Connection) =>
    adapter.run('สวัสดี', connection, {
      cwd: '.',
      env: {},
      key: 'synthetic',
      signal: new AbortController().signal,
      onText: () => {},
    } as any);
  await run(organization([{ id: 'step-long', label: 'long', maxOutputTokens: 32_000 }]));
  await run(organization([{ id: 'step-long', label: 'long', maxOutputTokens: 32_000 }], { preset: 'openrouter' }));
  assert.equal(bodies[0].max_tokens, 32_000);
  assert.equal(bodies[1].max_tokens, 8192);
});
