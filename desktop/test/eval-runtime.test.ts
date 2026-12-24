import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compatibleBaseUrl, evaluationRuntime } from '../eval/runtime';

test('eval runtime reaches an OpenAI-compatible gateway with the named model only', async () => {
  const live = await evaluationRuntime({
    STEP_EVAL_APPROVE_LIVE: '1',
    STEP_EVAL_PROVIDER: 'compatible',
    STEP_EVAL_BASE_URL: 'http://127.0.0.1:8788/v1/',
    STEP_EVAL_MODEL: 'step-eval-haiku',
    STEP_EVAL_API_KEY: 'synthetic-token',
    STEP_EVAL_MAX_OUTPUT_TOKENS: '8192',
  });
  try {
    assert.equal(live.connection.provider, 'compatible');
    assert.equal(live.connection.mode, 'api');
    assert.equal(live.connection.protocol, 'openai');
    assert.equal(live.connection.baseUrl, 'http://127.0.0.1:8788/v1');
    assert.equal(live.connection.model, 'step-eval-haiku');
    assert.equal(live.connection.maxOutputTokens, 8192);
    // No organization preset: the chosen model is not switched to the document model.
    assert.equal(live.connection.preset, undefined);
    assert.equal((await live.runtime()).context.key, 'synthetic-token');
  } finally {
    await live.close();
  }
});

test('eval gateway address must be https, or http to this machine, without credentials', async () => {
  assert.equal(compatibleBaseUrl('https://gateway.example/v1'), 'https://gateway.example/v1');
  assert.throws(() => compatibleBaseUrl('http://gateway.example/v1'), /EVAL_BASE_URL_INVALID/);
  assert.throws(() => compatibleBaseUrl('https://user:pw@gateway.example/v1'), /EVAL_BASE_URL_INVALID/);
  assert.throws(() => compatibleBaseUrl(''), /EVAL_BASE_URL_REQUIRED/);
  const base = { STEP_EVAL_APPROVE_LIVE: '1', STEP_EVAL_PROVIDER: 'compatible', STEP_EVAL_API_KEY: 'x' };
  await assert.rejects(evaluationRuntime(base), /EVAL_BASE_URL_REQUIRED/);
  await assert.rejects(
    evaluationRuntime({ ...base, STEP_EVAL_BASE_URL: 'http://127.0.0.1:8788/v1', STEP_EVAL_MAX_OUTPUT_TOKENS: '10' }),
    /EVAL_OUTPUT_LIMIT_INVALID/,
  );
  await assert.rejects(
    evaluationRuntime({ ...base, STEP_EVAL_AUTH: 'subscription', STEP_EVAL_BASE_URL: 'http://127.0.0.1:8788/v1' }),
    /EVAL_PROVIDER_INVALID/,
  );
});

test('STEP_EVAL_NATIVE=step lists the compatible model with native tool calls; other values and providers are refused', async () => {
  const base = {
    STEP_EVAL_APPROVE_LIVE: '1',
    STEP_EVAL_PROVIDER: 'compatible',
    STEP_EVAL_BASE_URL: 'http://127.0.0.1:8788/v1',
    STEP_EVAL_MODEL: 'step-chat',
    STEP_EVAL_API_KEY: 'synthetic-token',
  };
  const live = await evaluationRuntime({ ...base, STEP_EVAL_NATIVE: 'step', STEP_EVAL_MAX_CALLS: '120', STEP_EVAL_MAX_TOKENS: '1500000' });
  try {
    assert.deepEqual(
      live.connection.models?.map(m => [m.id, m.nativeToolCalls]),
      [['step-chat', true]],
    );
  } finally {
    await live.close();
  }
  const plain = await evaluationRuntime(base);
  try {
    assert.equal(plain.connection.models, undefined, 'without the switch the model is offered step-tool text only');
  } finally {
    await plain.close();
  }
  const loop = await evaluationRuntime({ ...base, STEP_EVAL_NATIVE: 'loop' });
  try {
    assert.equal(loop.connection.models?.[0].nativeToolLoop, true);
  } finally {
    await loop.close();
  }
  await assert.rejects(evaluationRuntime({ ...base, STEP_EVAL_NATIVE: 'yes' }), /EVAL_NATIVE_INVALID/);
  await assert.rejects(evaluationRuntime({ ...base, STEP_EVAL_MAX_TOKENS: '10' }), /EVAL_TOKEN_LIMIT_INVALID/);
});
