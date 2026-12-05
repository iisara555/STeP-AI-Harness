import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FACTS, runScenario, SCENARIOS } from '../eval/long-chat-recall';

// The 60-turn synthetic chat of eval/long-chat-recall.ts (no AI). Its scripted summaries keep nothing, so these are
// what the host itself guarantees: the employee's early figures, instructions and decisions still reach the model late in
// a long chat, the chat is summarized once every several turns (not every turn), and most of each request starts the same
// as the one before (what a provider's prompt cache reuses).
for (const scenario of SCENARIOS) {
  test(`a long chat keeps the employee's early facts and a stable request start (${scenario.name})`, async () => {
    const result = await runScenario(scenario);
    for (const probe of result.probes)
      assert.deepEqual(probe.missing, [], `turn ${probe.turn}: ${probe.reached.length}/${FACTS.length} early facts reached the model`);
    assert.ok(
      result.probes.every(probe => probe.keepsChatNote),
      'the chat notebook reaches the model on every probed turn',
    );
    assert.ok(result.probes.at(-1)!.namesSummarizedTurns, 'a summarized chat tells the AI it can read earlier turns exactly');
    assert.ok(result.summaryCalls <= 15, `${result.summaryCalls} summary calls in 60 turns`);
    assert.ok(result.reusedShare >= 0.6, `${Math.round(result.reusedShare * 100)}% of each request reused`);
    assert.ok(result.maxInputTokens <= result.budget + 1000, `largest request ${result.maxInputTokens} tokens, budget ${result.budget}`);
  });
}
