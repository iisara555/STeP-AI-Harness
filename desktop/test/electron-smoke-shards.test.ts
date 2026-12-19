import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
// @ts-expect-error plain ESM script without type declarations
import { parseShard, shardOf, smokesFromScript } from '../scripts/run-electron-smokes.mjs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('CI smoke shards run every smoke of test:electron exactly once, in its order', () => {
  const all: string[] = smokesFromScript(pkg.scripts['test:electron']);
  assert.ok(all.length > 50, 'test:electron lists the Electron smokes');
  assert.equal(new Set(all).size, all.length, 'no smoke listed twice');
  for (const smoke of all) assert.ok(existsSync(new URL(`../${smoke}`, import.meta.url)), smoke);

  const workflow = readFileSync(new URL('../../.github/workflows/validate.yml', import.meta.url), 'utf8');
  const shards = workflow.match(/shard: \[([\d, ]+)\]/);
  assert.ok(shards, 'validate.yml lists the macOS smoke shards');
  const indexes = shards[1].split(',').map(Number);
  const total = indexes.length;
  assert.deepEqual(
    indexes,
    Array.from({ length: total }, (_, i) => i + 1),
  );
  assert.match(workflow, new RegExp(`--shard \\$\\{\\{ matrix\\.shard \\}\\}/${total}\\b`), 'shard total matches the matrix');

  const picked = indexes.flatMap(index => shardOf(all, { index, total }));
  assert.deepEqual([...picked].sort(), [...all].sort());
  for (const index of indexes) {
    const part: string[] = shardOf(all, { index, total });
    assert.deepEqual(
      part,
      [...part].sort((a, b) => all.indexOf(a) - all.indexOf(b)),
      'a shard keeps the listed order',
    );
    assert.ok(Math.abs(part.length - all.length / total) < 1, 'shards are even');
  }
});

test('the smoke runner refuses what it cannot split safely', () => {
  assert.deepEqual(smokesFromScript('node test/a-smoke.mjs && node test/b.mjs'), ['test/a-smoke.mjs', 'test/b.mjs']);
  assert.throws(() => smokesFromScript('node test/a.mjs && npm run build'), /cannot split/);
  assert.throws(() => smokesFromScript('node test/a.mjs || node test/b.mjs'), /cannot split/);
  assert.deepEqual(parseShard('2/3'), { index: 2, total: 3 });
  for (const bad of ['0/3', '4/3', '3', '', undefined, 'a/b']) assert.throws(() => parseShard(bad), /--shard/);
});
