// Use --live only with an authorized Gemini account. Default is an in-memory transport
// contract check with synthetic inputs; no network, artificial delay, or simulated speedup.
import assert from 'node:assert/strict';
import { GeminiApiAdapter } from '../electron/gemini-api.ts';
import { tmpdir } from 'node:os';

const live = process.argv.includes('--live');
const key = live ? process.env.GEMINI_API_KEY : 'evaluation-only';
if (!key) throw new Error('The live comparison requires GEMINI_API_KEY.');
const model = process.env.STEP_EVAL_GEMINI_MODEL || 'gemini-2.5-flash';
const rounds = 12;
const system =
  'Use the supplied synthetic reference. Reply with only the value requested.\n' +
  Array.from({ length: 370 }, (_, i) => 'Synthetic office reference item ' + i + ': the test value is ' + (1000 + i) + '.').join('\n');
let bytes = 0,
  requests = 0;
const statuses = [];
const adapter = new GeminiApiAdapter(async (url, init) => {
  bytes += Buffer.byteLength(init.body);
  requests++;
  if (live) return fetch(url, init);
  const body = JSON.parse(init.body);
  if (String(url).endsWith('/cachedContents')) {
    assert.equal(body.systemInstruction.parts[0].text, system);
    return Response.json({ name: 'cachedContents/bench' });
  }
  if (body.cachedContent) assert.equal(body.cachedContent, 'cachedContents/bench');
  else assert.equal(body.systemInstruction.parts[0].text, system);
  const item = Number(body.contents[0].parts[0].text.match(/item (\d+)/)[1]);
  const event = { candidates: [{ content: { parts: [{ text: String(item + 1000) }] }, finishReason: 'STOP' }] };
  return new Response('data: ' + JSON.stringify(event) + '\n\n', { headers: { 'content-type': 'text/event-stream' } });
}, new Map());
const observations = { off: [], 'gemini-explicit': [] };
for (let i = 0; i < rounds; i++) {
  for (const promptCaching of i % 2 ? ['gemini-explicit', 'off'] : ['off', 'gemini-explicit']) {
    const connection = { id: 'eval', provider: 'gemini', mode: 'api', model, promptCaching, maxOutputTokens: 128 };
    const start = performance.now();
    const before = bytes;
    const beforeRequests = requests;
    let cachedInput = 0;
    const reply = await adapter.run('Return the numeric value for item ' + i + '.', connection, {
      cwd: tmpdir(),
      env: {},
      key,
      system,
      signal: AbortSignal.timeout(60_000),
      emit() {},
      onTransport(event) {
        if (promptCaching === 'gemini-explicit') statuses.push(event.cacheStatus);
      },
      onUsage(usage) {
        cachedInput = usage.cachedInput || 0;
      },
    });
    assert.equal(reply.trim(), String(1000 + i));
    observations[promptCaching].push({
      requestBodyBytes: bytes - before,
      requests: requests - beforeRequests,
      ...(live ? { ms: Math.round(performance.now() - start), cachedInput } : {}),
    });
  }
}
if (!live) assert.deepEqual(statuses, ['created', ...Array(rounds - 1).fill('reused')]);
console.log(JSON.stringify({ live, model, rounds, statuses, observations }, null, 2));
