import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { CASES, pickCases, promiseOnly, report, runToolCalls, summary } from '../eval/tool-calls-live';
import type { Connection } from '../src/types';

const connection: Connection = { id: 'eval', provider: 'claude', mode: 'api', model: 'fake', executable: '', ready: true, note: '' };
const tool = (request: object) => '```step-tool\n' + JSON.stringify(request) + '\n```';
const selection = (prompt: string) => prompt.includes('skill_catalog') || /select ONE registered/.test(prompt);

test('a scripted model that calls tools passes the list and patch tasks through the real loop and tools', async () => {
  const run = async (prompt: string) => {
    if (selection(prompt)) return '{"skillId":null,"reason":"general"}';
    if (prompt.includes('docs/report.md')) {
      if (!prompt.includes('tool_results')) return tool({ tool: 'files', input: 'docs/report.md', args: { action: 'read' } });
      if (!prompt.includes('"patch"'))
        return tool({ tool: 'patch', input: 'docs/report.md', args: { old_string: '15 มกราคม 2570', new_string: '22 มกราคม 2570' } });
      return 'แก้วันกำหนดส่งเป็น 22 มกราคม 2570 แล้ว';
    }
    if (!prompt.includes('tool_results')) return tool({ tool: 'files', input: 'notes', args: { action: 'list' } });
    return 'ในโฟลเดอร์ notes มี meeting-2026-12-01.md และ meeting-2026-11-20.md';
  };
  const outcomes = await runToolCalls({
    root: resolve('..'),
    cases: pickCases('list-files,patch-date'),
    live: { connection, context: { cwd: resolve('.'), env: {} } as any, run: run as any },
  });
  assert.deepEqual(
    outcomes.map(o => [o.id, o.ok, o.why, o.code]),
    [
      ['patch-date', true, undefined, undefined],
      ['list-files', true, undefined, undefined],
    ],
    JSON.stringify(outcomes, null, 1),
  );
  assert.ok(outcomes.every(o => o.tools >= 1 && o.rounds >= 2 && !o.promise));
  const s = summary(outcomes);
  assert.equal(s.succeeded, 2);
  assert.match(report({ provider: 'claude', model: 'fake', date: 'd', harness: 'h', native: '' }, outcomes), /\| 2 \| 2 \|/);
});

test('an answer that only promises to look, with no tool run, fails its task and is counted', async () => {
  const run = async (prompt: string) =>
    selection(prompt) ? '{"skillId":null,"reason":"general"}' : 'ขอเปิดดูไฟล์ในโฟลเดอร์ notes ก่อนนะครับ';
  const [outcome] = await runToolCalls({
    root: resolve('..'),
    cases: pickCases('list-files'),
    live: { connection, context: { cwd: resolve('.'), env: {} } as any, run: run as any },
  });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.promise, true);
  assert.equal(outcome.tools, 0);
  assert.equal(summary([outcome]).promises, 1);
});

test('case selection and the promise check stay strict', () => {
  assert.equal(pickCases().length, CASES.length);
  assert.ok(CASES.length >= 7 && new Set(CASES.map(c => c.id)).size === CASES.length);
  assert.throws(() => pickCases('nope'), /EVAL_CASES_INVALID/);
  assert.equal(promiseOnly('ขอตรวจสอบไฟล์ก่อน', 0), true);
  assert.equal(promiseOnly('ขอตรวจสอบไฟล์ก่อน', 1), false);
  assert.equal(promiseOnly('ในโฟลเดอร์มีสองไฟล์', 0), false);
});

test('an unreadable tool request is counted in the run trace (loop.broken) and the retry still succeeds', async () => {
  const run = async (prompt: string) => {
    if (selection(prompt)) return '{"skillId":null,"reason":"general"}';
    if (!prompt.includes('tool_results')) return '```step-tool\n{"tool":"files","input":"notes","args":{"action":"list"\n```';
    if (!prompt.includes('"ok":true')) return tool({ tool: 'files', input: 'notes', args: { action: 'list' } });
    return 'มี meeting-2026-12-01.md และ meeting-2026-11-20.md';
  };
  const [outcome] = await runToolCalls({
    root: resolve('..'),
    cases: pickCases('list-files'),
    live: { connection, context: { cwd: resolve('.'), env: {} } as any, run: run as any },
  });
  assert.equal(outcome.ok, true, JSON.stringify(outcome));
  assert.equal(outcome.broken, 1);
  assert.equal(outcome.tools, 1);
});
