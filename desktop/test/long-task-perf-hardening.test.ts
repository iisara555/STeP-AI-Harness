import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { compatibleRun } from '../../src/modules/providers/compatible.js';
import { skillReviewSupported } from '../electron/answer-review';
import { assistantWorkingFacts, preserveUserFacts, type HistoryTurn } from '../electron/checkpoint';
import { CHECKPOINT_SYSTEM } from '../electron/compact';
import { RETRYABLE_CODES } from '../electron/retry';
import { Store } from '../electron/store';
import { combineUsage } from '../electron/usage';

test('PERF-002: empty complete compatible streams map to retryable PROVIDER_EMPTY_RESPONSE while partial streams stay PROVIDER_STREAM_INCOMPLETE, and skillReviewSupported honors reviewCapable', async () => {
  assert.equal(RETRYABLE_CODES.has('PROVIDER_EMPTY_RESPONSE'), true);
  assert.equal(RETRYABLE_CODES.has('PROVIDER_STREAM_INCOMPLETE'), false);
  const fakeFetch = (body: string) => async () => new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  const emptyComplete = `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`;
  const partialCut = `data: ${JSON.stringify({ choices: [{ delta: { content: 'Partial' } }] })}\n\n`;
  await assert.rejects(
    () =>
      compatibleRun(
        'hi',
        { baseUrl: 'https://fixture.invalid/v1', model: 'm', protocol: 'openai' },
        { signal: new AbortController().signal, key: 'k' },
        fakeFetch(emptyComplete),
      ),
    /PROVIDER_EMPTY_RESPONSE/,
  );
  await assert.rejects(
    () =>
      compatibleRun(
        'hi',
        { baseUrl: 'https://fixture.invalid/v1', model: 'm', protocol: 'openai' },
        { signal: new AbortController().signal, key: 'k' },
        fakeFetch(partialCut),
      ),
    /PROVIDER_STREAM_INCOMPLETE/,
  );
  assert.equal(skillReviewSupported({ provider: 'antigravity' }), true);
  assert.equal(skillReviewSupported({ provider: 'claude' }), true);
  // Weak/unvetted compatible models remain disabled by default.
  assert.equal(skillReviewSupported({ provider: 'compatible' }), false);
  // Explicitly vetted compatible/organization models can opt in via reviewCapable.
  assert.equal(skillReviewSupported({ provider: 'compatible', reviewCapable: true }), true);
});

test('PERF-007: combineUsage preserves optional provider-reported costUsd across sum, max, and delta', () => {
  const sum = combineUsage(
    { input: 100, output: 20, total: 120, costUsd: 0.004 },
    { input: 50, output: 10, total: 60, costUsd: 0.002 },
    'sum',
  );
  assert.equal(Number((sum.costUsd ?? 0).toFixed(6)), 0.006);

  const max = combineUsage(
    { input: 100, output: 20, total: 120, costUsd: 0.004 },
    { input: 150, output: 30, total: 180, costUsd: 0.009 },
    'max',
  );
  assert.equal(max.costUsd, 0.009);

  // Absent costUsd stays undefined when neither input carries provider cost.
  const absent = combineUsage({ input: 10, output: 5, total: 15 }, { input: 20, output: 5, total: 25 }, 'sum');
  assert.equal(absent.costUsd, undefined);
});

test('PERF-005: checkpoint preserves assistant-discovered file paths, resolved error codes, and verified figures', () => {
  const turns: HistoryTurn[] = [
    { role: 'user', text: 'เป้าหมายหลัก: โครงการ STEP-MIS-2569 ห้ามเกินงบ 1,850,000 บาท' },
    {
      role: 'assistant',
      text: 'จากการอ่านไฟล์ workspace/budget_2569.xlsx พบยอดรวมจริง 1,742,500 บาท และแก้ไข ERROR-TAX-07 เรียบร้อยแล้ว',
    },
  ];
  const summary = '## Goal\nโครงการ STEP-MIS-2569';
  const working = assistantWorkingFacts(turns, summary);
  assert.ok(working.files.includes('workspace/budget_2569.xlsx'));
  assert.ok(working.errors.includes('ERROR-TAX-07'));
  assert.ok(working.figures.some(f => f.includes('1,742,500')));

  const preserved = preserveUserFacts(turns, summary, 2000);
  assert.ok(preserved.includes('1,850,000'));
  assert.ok(preserved.includes('workspace/budget_2569.xlsx'));
  assert.ok(preserved.includes('ERROR-TAX-07'));
  assert.ok(preserved.includes('1,742,500'));
  assert.ok(CHECKPOINT_SYSTEM.includes('## Files & verified facts:'));
  assert.ok(CHECKPOINT_SYSTEM.includes('## Resolved errors:'));
});

test('PERF-005: Store skips redundant FTS5 rebuild on metadata-only session saves while indexing text changes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'step-store-fts-'));
  const store = new Store(join(dir, 'workspace.sqlite'));
  try {
    const sess = store.create('c1', 'cc');
    sess.title = 'โครงการจัดซื้อแม่ข่าย';
    sess.messages.push({ role: 'user', text: 'ตรวจสอบงบประมาณ 1,200,000 บาท', at: new Date().toISOString() });
    store.save(sess);
    assert.deepEqual(store.search('1,200,000'), [sess.id]);

    // Track actual SQLite DELETE FROM session_search calls by intercepting prepare.
    let ftsDeletes = 0;
    const rawDb = (store as any).db;
    const origPrepare = rawDb.prepare.bind(rawDb);
    rawDb.prepare = (sql: string) => {
      if (sql.includes('DELETE FROM session_search')) ftsDeletes++;
      return origPrepare(sql);
    };

    // Metadata-only updates (status/checkpoint) MUST skip FTS5 rebuild.
    sess.status = 'running';
    store.save(sess);
    sess.status = 'review';
    store.save(sess);
    assert.equal(ftsDeletes, 0);

    // Searchable text changes MUST rebuild FTS5 immediately.
    sess.messages.push({ role: 'assistant', text: 'พบคำสำคัญใหม่ UNIQUE_FTS_TOKEN_99', at: new Date().toISOString() });
    store.save(sess);
    assert.equal(ftsDeletes, 1);
    assert.deepEqual(store.search('UNIQUE_FTS_TOKEN_99'), [sess.id]);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
