import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VISAI_FILES, VISAI_PACKAGES, VISAI_RUNNER, VisaiWorker, visaiArgs, visaiFitsMemory, visaiRequirements } from '../electron/visai';

/** A stand-in for VISAI_RUNNER with the same stdin/stdout protocol; it counts its own starts. */
const FAKE = `
const fs = require('node:fs');
const [starts, mode] = process.argv.slice(2);
fs.appendFileSync(starts, 'x');
process.stderr.write('loading notes go to stderr\\n');
if (mode === 'die') process.exit(3);
process.stdout.write(JSON.stringify({ ready: true }) + '\\n');
let buffer = '';
process.stdin.on('data', chunk => {
  buffer += chunk;
  let at;
  while ((at = buffer.indexOf('\\n')) >= 0) {
    const { paths } = JSON.parse(buffer.slice(0, at));
    buffer = buffer.slice(at + 1);
    if (mode === 'hang') continue;
    const texts = paths.map(p => 'อ่าน ' + p.split('/').pop());
    process.stdout.write(JSON.stringify({ texts: mode === 'short' ? texts.slice(1) : texts }) + '\\n');
  }
});
`;

async function fixture(mode = 'ok') {
  const dir = await mkdtemp(join(tmpdir(), 'visai-test-'));
  const script = join(dir, 'fake.cjs');
  const starts = join(dir, 'starts');
  await writeFile(script, FAKE);
  await writeFile(starts, '');
  const worker = new VisaiWorker({ python: process.execPath, args: [script, starts, mode] }, 200);
  return { dir, worker, starts: async () => (await readFile(starts, 'utf8')).length };
}

test('VISAI worker loads the model once, answers in order and lets it go when idle', async () => {
  const { dir, worker, starts } = await fixture();
  try {
    const [a, b] = await Promise.all([worker.read(['/tmp/0.wav', '/tmp/1.wav']), worker.read(['/tmp/2.wav'])]);
    assert.deepEqual(a, ['อ่าน 0.wav', 'อ่าน 1.wav']);
    assert.deepEqual(b, ['อ่าน 2.wav']);
    assert.equal(await starts(), 1);
    await new Promise(resolve => setTimeout(resolve, 400));
    assert.deepEqual(await worker.read(['/tmp/3.wav']), ['อ่าน 3.wav']);
    assert.equal(await starts(), 2);
  } finally {
    worker.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test('VISAI worker fails closed on a crash or a wrong answer', async () => {
  for (const mode of ['die', 'short']) {
    const { dir, worker } = await fixture(mode);
    try {
      await assert.rejects(worker.read(['/tmp/0.wav', '/tmp/1.wav']), { message: 'AUDIO_TRANSCRIPTION_FAILED' });
    } finally {
      worker.stop();
      await rm(dir, { recursive: true, force: true });
    }
  }
});

test('VISAI worker stops when the reading is cancelled', async () => {
  const { dir, worker } = await fixture('hang');
  try {
    const controller = new AbortController();
    const reading = worker.read(['/tmp/0.wav'], controller.signal);
    setTimeout(() => controller.abort(), 300);
    await assert.rejects(reading, { message: 'CANCELLED' });
  } finally {
    worker.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test('VISAI pins every file and package; beam search graphs only', () => {
  for (const file of VISAI_FILES) {
    assert.match(file.sha256, /^[a-f0-9]{64}$/, file.fileName);
    assert.match(file.url, /^https:\/\/(huggingface\.co|raw\.githubusercontent\.com)\//);
    assert.ok(
      file.url.includes('3305a4c99d3a6d33aa0a28a1faa88b3fd78959f5') || file.url.includes('0e972c61dd02bb498faddd049de19e304f999ffe'),
    );
  }
  const names = VISAI_FILES.map(f => f.fileName);
  assert.ok(names.includes('dec_prefill_topk.fp32.onnx') && names.includes('dec_lean_topk.fp32.onnx'));
  assert.ok(!names.some(name => name.includes('argmax')));
  assert.ok(names.includes('runtime/LICENSE'));
  for (const [pin, hashes] of VISAI_PACKAGES) {
    assert.match(pin, /^[a-z0-9-]+==[0-9][0-9a-z.]*$/);
    assert.ok(hashes.length >= 1 && hashes.every(h => /^[a-f0-9]{64}$/.test(h)), pin);
  }
  assert.match(visaiRequirements(), /^onnxruntime==1\.21\.1 --hash=sha256:/m);
  assert.equal(visaiFitsMemory(16 * 1024 ** 3), true);
  assert.equal(visaiFitsMemory(8 * 1024 ** 3), false);
  const args = visaiArgs('/m', 4);
  assert.deepEqual(
    args.slice(-3),
    ['/m/runtime', '/m', '4'].map(p => p.replace(/\//g, process.platform === 'win32' ? '\\' : '/')),
  );
  assert.ok(args.includes('-I') && args.includes('-c'));
});

test('VISAI runner is valid Python', { skip: spawnSync('python3', ['--version']).status !== 0 && 'python3 not installed' }, () => {
  const check = spawnSync('python3', ['-I', '-c', 'import ast, sys; ast.parse(sys.stdin.read())'], { input: VISAI_RUNNER });
  assert.equal(check.status, 0, String(check.stderr));
});
