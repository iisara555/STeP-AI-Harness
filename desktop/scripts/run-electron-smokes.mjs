#!/usr/bin/env node
// Runs the Electron smokes listed in the `test:electron` script of package.json, either all of them in order or one
// shard of them, so CI can spread the ~15 minutes of smokes over several macOS runners.
//
//   node scripts/run-electron-smokes.mjs              all smokes, same order as `npm run test:electron`
//   node scripts/run-electron-smokes.mjs --shard 2/3  every third smoke starting with the second
//   node scripts/run-electron-smokes.mjs --shard 2/3 --lighter-first
//                                                     shard 1 takes half a share, because CI also runs the unit
//                                                     tests in that job
//
// `test:electron` stays the one list of smokes: add a smoke there and every shard picks it up. Like the `&&` chain, a
// shard stops at its first failing smoke. Each smoke's output is folded in the CI log with its duration.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktopDir = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The smoke files of a `test:electron` script, in order. Refuses a script that is not a plain `node x && node y` chain. */
export function smokesFromScript(script) {
  return script.split('&&').map(part => {
    const match = /^\s*node\s+(test\/[\w.-]+\.mjs)\s*$/.exec(part);
    if (!match) throw new Error(`test:electron has a step this runner cannot split: "${part.trim()}"`);
    return match[1];
  });
}

/** Parses "k/n" (1 ≤ k ≤ n). */
export function parseShard(value) {
  const match = /^(\d+)\/(\d+)$/.exec(value ?? '');
  const index = match ? Number(match[1]) : NaN;
  const total = match ? Number(match[2]) : NaN;
  if (!Number.isInteger(index) || !Number.isInteger(total) || index < 1 || index > total) {
    throw new Error(`--shard must look like 2/3, got "${value}"`);
  }
  return { index, total };
}

/**
 * Round-robin, so the slow document and receipt smokes near the end of the list land in different shards. With
 * lighterFirst the cycle is 1, 2..n, 2..n: shard 1 gets one smoke in 2n-1 and every other shard two.
 */
export function shardOf(smokes, { index, total }, { lighterFirst = false } = {}) {
  const others = Array.from({ length: total - 1 }, (_, i) => i + 2);
  const cycle = lighterFirst && total > 1 ? [1, ...others, ...others] : [1, ...others];
  return smokes.filter((_, position) => cycle[position % cycle.length] === index);
}

function main(argv) {
  const shardFlag = argv.indexOf('--shard');
  const pkg = JSON.parse(readFileSync(join(desktopDir, 'package.json'), 'utf8'));
  const all = smokesFromScript(pkg.scripts['test:electron']);
  const shard = shardFlag === -1 ? { index: 1, total: 1 } : parseShard(argv[shardFlag + 1]);
  const smokes = shardOf(all, shard, { lighterFirst: argv.includes('--lighter-first') });
  const inCi = Boolean(process.env.GITHUB_ACTIONS);
  console.log(`Electron smokes, shard ${shard.index}/${shard.total}: ${smokes.length} of ${all.length}`);

  const timings = [];
  for (const smoke of smokes) {
    if (inCi) console.log(`::group::${smoke}`);
    const started = Date.now();
    const result = spawnSync(process.execPath, [smoke], { cwd: desktopDir, stdio: 'inherit' });
    const seconds = Math.round((Date.now() - started) / 1000);
    if (inCi) console.log('::endgroup::');
    timings.push(`${String(seconds).padStart(4)}s ${smoke}`);
    if (result.status !== 0) {
      const reason = result.error?.message ?? (result.signal ? `signal ${result.signal}` : `exit code ${result.status}`);
      console.log(timings.join('\n'));
      console.error(`${inCi ? '::error::' : ''}${smoke} failed (${reason}) after ${seconds}s`);
      return 1;
    }
  }
  console.log(timings.join('\n'));
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = main(process.argv.slice(2));
}
