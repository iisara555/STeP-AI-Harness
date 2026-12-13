import test from 'node:test';
import assert from 'node:assert/strict';
import { continuationBudget, isContinuationProfile, type ContinuationProfile } from '../src/continuation-budget';
import { resolveRun, runPayload } from '../src/run-flow';

test('B1: explicit bounded profiles preserve default and token admission ceiling', () => {
  assert.deepEqual(continuationBudget(), { maxRounds: 3, maxTokens: 50000, maxMs: 600000 });
  assert.deepEqual(continuationBudget('quick'), { maxRounds: 1, maxTokens: 50000, maxMs: 120000 });
  assert.deepEqual(continuationBudget('deep'), { maxRounds: 8, maxTokens: 50000, maxMs: 1800000 });
  assert.deepEqual(continuationBudget('extended'), { maxRounds: 12, maxTokens: 50000, maxMs: 3600000 });
  for (const bad of [null, '', 'unlimited', 60, { maxMs: 99999999 }]) {
    assert.equal(isContinuationProfile(bad), false);
    assert.throws(() => continuationBudget(bad as ContinuationProfile), /INVALID_INPUT/);
  }
});

test('B1: explicit profile survives the host request without changing the default payload', () => {
  const composer = { mode: 'chat' as const, imageModel: '', coordinated: false };
  const run = resolveRun({ workflow: 'execute', autoContinue: true, continuationProfile: 'deep' }, composer);
  assert.equal(runPayload('synthetic', 'ทำต่อ', run, '').continuationProfile, 'deep');
  assert.equal(Object.hasOwn(runPayload('synthetic', 'ทำต่อ', resolveRun({}, composer), ''), 'continuationProfile'), false);
});
