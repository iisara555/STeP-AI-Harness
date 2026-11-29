import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import JSZip from 'jszip';
import { defaultPolicy, parsePolicy } from '../electron/policy';
import {
  LOCAL_WHISPER_MODELS,
  LOCAL_WHISPER_RUNTIMES,
  LocalWhisperManager,
  buildPcm16kWav,
  detectSystemWhisperCli,
  downloadSha256Verified,
  extractWhisperWindowsZip,
  splitPcm16kWavToChunks,
  stitchWhisperChunks,
  validateLocalWavChunk,
} from '../electron/local-whisper';
import { encodePcm16kWav } from '../src/audio-wav';

function sha256Hex(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

test('every pinned Local Whisper model and runtime carries a valid 64-char SHA-256 and HTTPS URL', () => {
  for (const model of Object.values(LOCAL_WHISPER_MODELS)) {
    assert.match(model.sha256, /^[a-f0-9]{64}$/, `model ${model.id} sha256 must be 64 lowercase hex chars`);
    assert.match(model.url, /^https:\/\//);
  }
  for (const [key, rt] of Object.entries(LOCAL_WHISPER_RUNTIMES)) {
    assert.match(rt.sha256, /^[a-f0-9]{64}$/, `runtime ${key} sha256 must be 64 lowercase hex chars`);
    assert.match(rt.url, /^https:\/\//);
  }
});

test('extractWhisperWindowsZip extracts official Release binaries and rejects Zip-Slip or missing exe', async () => {
  const work = await mkdtemp(join(tmpdir(), 'step-whisper-zip-'));
  try {
    const validZip = new JSZip();
    validZip.file('Release/whisper-cli.exe', Buffer.from('MZfake-whisper-cli'));
    validZip.file('Release/whisper.dll', Buffer.from('MZfake-whisper-dll'));
    validZip.file('Release/ggml-base.dll', Buffer.from('MZfake-ggml-base'));
    validZip.file('Release/ggml-cpu-haswell.dll', Buffer.from('MZfake-ggml-cpu'));
    validZip.file('Release/extra-unwanted.exe', Buffer.from('should-be-ignored'));
    const validBuf = await validZip.generateAsync({ type: 'nodebuffer' });

    const outDir = join(work, 'ok');
    const binPath = await extractWhisperWindowsZip(validBuf, outDir);
    assert.equal(binPath, join(outDir, 'whisper-cli.exe'));
    assert.equal(existsSync(join(outDir, 'whisper-cli.exe')), true);
    assert.equal(existsSync(join(outDir, 'whisper.dll')), true);
    assert.equal(existsSync(join(outDir, 'ggml-base.dll')), true);
    assert.equal(existsSync(join(outDir, 'ggml-cpu-haswell.dll')), true);
    assert.equal(existsSync(join(outDir, 'extra-unwanted.exe')), false);

    // Path traversal (raw Zip-Slip entry bytes "../escape.exe" bypassing JSZip's builder normalization) must fail immediately
    const evilZip = new JSZip();
    evilZip.file('XX/escape.exe', Buffer.from('evil'));
    evilZip.file('Release/whisper-cli.exe', Buffer.from('ok'));
    const evilBuf = Buffer.from(await evilZip.generateAsync({ type: 'nodebuffer' }));
    const needle = Buffer.from('XX/escape.exe', 'ascii');
    const replacement = Buffer.from('../escape.exe', 'ascii');
    for (let pos = evilBuf.indexOf(needle); pos !== -1; pos = evilBuf.indexOf(needle, pos + needle.length)) {
      replacement.copy(evilBuf, pos);
    }
    await assert.rejects(() => extractWhisperWindowsZip(evilBuf, join(work, 'evil')), /WHISPER_INSTALL_FAILED/);

    // Missing whisper-cli.exe must fail
    const missingZip = new JSZip();
    missingZip.file('Release/whisper.dll', Buffer.from('only-dll'));
    const missingBuf = await missingZip.generateAsync({ type: 'nodebuffer' });
    await assert.rejects(() => extractWhisperWindowsZip(missingBuf, join(work, 'missing')), /WHISPER_INSTALL_FAILED/);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test('downloadSha256Verified follows redirects, verifies SHA-256, rejects tampering and blocks SSRF', async () => {
  const payload = Buffer.from('verified-whisper-model-bytes-1234567890');
  const expectedSha = sha256Hex(payload);
  const work = await mkdtemp(join(tmpdir(), 'step-whisper-dl-'));
  const server = createServer((req, res) => {
    if (req.url === '/redirect') {
      res.statusCode = 302;
      res.setHeader('location', '/blob');
      res.end();
      return;
    }
    if (req.url === '/blob') {
      res.setHeader('content-length', String(payload.length));
      res.end(payload);
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = (server.address() as AddressInfo).port;
    const dest = join(work, 'ok.bin');
    const seenPercents: number[] = [];

    // Production mode (allowTestHosts=false) must refuse HTTP / localhost SSRF targets
    await assert.rejects(
      () =>
        downloadSha256Verified({
          url: `http://127.0.0.1:${port}/blob`,
          sha256: expectedSha,
          maxBytes: 1024,
          destPath: dest,
        }),
      /WHISPER_DOWNLOAD_FAILED/,
    );

    // Following 302 redirect succeeds and verifies exact SHA-256
    const digest = await downloadSha256Verified({
      url: `http://127.0.0.1:${port}/redirect`,
      sha256: expectedSha,
      maxBytes: 1024,
      destPath: dest,
      allowTestHosts: true,
      onProgress: p => seenPercents.push(p),
    });
    assert.equal(digest, expectedSha);
    assert.deepEqual(await readFile(dest), payload);
    assert.ok(seenPercents.includes(100));

    // Wrong SHA-256 must fail with WHISPER_CHECKSUM_FAILED and remove the file
    const tampered = join(work, 'bad.bin');
    await assert.rejects(
      () =>
        downloadSha256Verified({
          url: `http://127.0.0.1:${port}/blob`,
          sha256: '0'.repeat(64),
          maxBytes: 1024,
          destPath: tampered,
          allowTestHosts: true,
        }),
      /WHISPER_CHECKSUM_FAILED/,
    );
    assert.equal(existsSync(tampered), false);

    // Oversized file exceeding maxBytes must fail
    await assert.rejects(
      () =>
        downloadSha256Verified({
          url: `http://127.0.0.1:${port}/blob`,
          sha256: expectedSha,
          maxBytes: 8,
          destPath: join(work, 'too-big.bin'),
          allowTestHosts: true,
        }),
      /WHISPER_DOWNLOAD_FAILED/,
    );
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(work, { recursive: true, force: true });
  }
});

test('WAV chunk helpers validate, encode, split 5-minute PCM WAV into 120s slices, and stitch timestamps', () => {
  // Renderer Float32Array encoder produces valid 16 kHz mono 16-bit PCM WAV accepted by main process validator
  const samples = new Float32Array(16000); // 1 second
  samples[0] = 0.5;
  samples[1] = -0.5;
  const encoded = encodePcm16kWav(samples);
  const validated = validateLocalWavChunk(encoded);
  assert.equal(validated.length, 44 + 32000);

  // Split 5 minutes (300 seconds) of 16 kHz mono PCM into 3 chunks (120s, 120s, 60s)
  const fiveMinPcm = Buffer.alloc(300 * 32000);
  const fiveMinWav = buildPcm16kWav(fiveMinPcm);
  const chunks = splitPcm16kWavToChunks(fiveMinWav, 120);
  assert.ok(chunks);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].length, 44 + 120 * 32000);
  assert.equal(chunks[1].length, 44 + 120 * 32000);
  assert.equal(chunks[2].length, 44 + 60 * 32000);
  for (const c of chunks) validateLocalWavChunk(c);

  // Stereo 44.1 kHz WAV returns null so caller knows to resample via AudioContext
  const stereoWav = Buffer.from(validated);
  stereoWav.writeUInt16LE(2, 22);
  assert.equal(splitPcm16kWavToChunks(stereoWav), null);

  // Stitching single chunk omits timestamp prefix; multi-chunk adds clean [MM:SS] markers
  assert.equal(stitchWhisperChunks(['มติที่ประชุมเห็นชอบ']), 'มติที่ประชุมเห็นชอบ');
  assert.equal(
    stitchWhisperChunks(['เปิดการประชุมวาระที่ 1', '', 'สรุปงบประมาณ 50,000 บาท'], 120),
    '[00:00]\nเปิดการประชุมวาระที่ 1\n\n[04:00]\nสรุปงบประมาณ 50,000 บาท',
  );
});

test('LocalWhisperManager installs, verifies integrity, transcribes chunks offline, detects tampering, and uninstalls', async () => {
  const work = await mkdtemp(join(tmpdir(), 'step-whisper-mgr-'));
  const fakeZip = new JSZip();
  fakeZip.file('Release/whisper-cli.exe', Buffer.from('fake-whisper-cli-binary'));
  fakeZip.file('Release/whisper.dll', Buffer.from('fake-whisper-dll'));
  const zipBytes = await fakeZip.generateAsync({ type: 'nodebuffer' });
  const modelBytes = Buffer.alloc(2048, 0x42);

  // Temporarily override the small-q5_1 & win32-x64 digests for this isolated unit test, restoring in finally.
  const origRuntime = { ...LOCAL_WHISPER_RUNTIMES['win32-x64'] };
  const origModel = { ...LOCAL_WHISPER_MODELS['small-q5_1'] };
  const server = createServer((req, res) => {
    if (req.url === '/runtime.zip') {
      res.setHeader('content-length', String(zipBytes.length));
      res.end(zipBytes);
      return;
    }
    if (req.url === '/model.bin') {
      res.setHeader('content-length', String(modelBytes.length));
      res.end(modelBytes);
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = (server.address() as AddressInfo).port;
    LOCAL_WHISPER_RUNTIMES['win32-x64'].url = `http://127.0.0.1:${port}/runtime.zip`;
    LOCAL_WHISPER_RUNTIMES['win32-x64'].sha256 = sha256Hex(zipBytes);
    LOCAL_WHISPER_MODELS['small-q5_1'].url = `http://127.0.0.1:${port}/model.bin`;
    LOCAL_WHISPER_MODELS['small-q5_1'].sha256 = sha256Hex(modelBytes);

    const invocations: { bin: string; args: string[]; cwd?: string }[] = [];
    let callIndex = 0;
    const mockRunner: any = async (bin: string, args: string[], opts: any) => {
      invocations.push({ bin, args, cwd: opts?.cwd });
      const ofIndex = args.indexOf('-of');
      assert.ok(ofIndex >= 0);
      const outPrefix = args[ofIndex + 1];
      callIndex += 1;
      await writeFile(
        `${outPrefix}.txt`,
        callIndex === 1 ? 'วาระที่ 1 อนุมัติงบจัดกิจกรรม STeP' : 'วาระที่ 2 มอบทีม CC ดำเนินการภายในวันศุกร์',
        'utf8',
      );
      return { code: 0, stdout: '', stderr: '' };
    };

    const policy = defaultPolicy();
    const mgr = new LocalWhisperManager(join(work, 'whisper'), () => policy, {
      platform: 'win32',
      arch: 'x64',
      runner: mockRunner,
      allowTestHosts: true,
    });

    const before = await mgr.status();
    assert.equal(before.supported, true);
    assert.equal(before.installed, false);

    const phases: string[] = [];
    const afterInstall = await mgr.install('small-q5_1', p => phases.push(p.phase));
    assert.equal(afterInstall.installed, true);
    assert.equal(afterInstall.modelId, 'small-q5_1');
    assert.ok(phases.includes('runtime'));
    assert.ok(phases.includes('extracting'));
    assert.ok(phases.includes('model'));

    // Transcribe 2 chunks sequentially and check CLI args & stitched Thai transcript
    const chunk1 = buildPcm16kWav(Buffer.alloc(32000));
    const chunk2 = buildPcm16kWav(Buffer.alloc(32000));
    const res = await mgr.transcribeWavChunks([chunk1, chunk2], { language: 'th' });
    assert.equal(invocations.length, 2);
    assert.ok(invocations[0].args.includes('-l'));
    assert.ok(invocations[0].args.includes('th'));
    assert.ok(invocations[0].args.includes('-nt'));
    assert.match(res.backendLabel, /Whisper ในเครื่อง \(Small\)/);
    assert.match(res.transcript, /\[00:00\]/);
    assert.match(res.transcript, /วาระที่ 1 อนุมัติงบจัดกิจกรรม STeP/);
    assert.match(res.transcript, /\[02:00\]/);
    assert.match(res.transcript, /มอบทีม CC ดำเนินการภายในวันศุกร์/);

    // Tampering with whisper-cli.exe on disk must be caught by SHA-256 verification on fresh instance
    await writeFile(join(work, 'whisper', 'runtime', 'whisper-cli.exe'), Buffer.from('tampered-binary'));
    const mgr2 = new LocalWhisperManager(join(work, 'whisper'), () => policy, {
      platform: 'win32',
      arch: 'x64',
      runner: mockRunner,
      allowTestHosts: true,
    });
    await assert.rejects(() => mgr2.transcribeSingleWavChunk(chunk1), /WHISPER_CHECKSUM_FAILED/);

    // Uninstall removes binaries & model cleanly
    const afterUninstall = await mgr2.uninstall();
    assert.equal(afterUninstall.installed, false);
    assert.equal(afterUninstall.runtimeInstalled, false);
  } finally {
    Object.assign(LOCAL_WHISPER_RUNTIMES['win32-x64'], origRuntime);
    Object.assign(LOCAL_WHISPER_MODELS['small-q5_1'], origModel);
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(work, { recursive: true, force: true });
  }
});

test('LocalWhisperManager respects policy kill-switch and detects macOS Homebrew whisper-cli', async () => {
  const work = await mkdtemp(join(tmpdir(), 'step-whisper-pol-'));
  try {
    const disabledPolicy = parsePolicy({ features: { localWhisper: false } }).policy;
    const disabledMgr = new LocalWhisperManager(join(work, 'w1'), () => disabledPolicy, { platform: 'win32', arch: 'x64' });
    assert.equal((await disabledMgr.status()).enabled, false);
    await assert.rejects(() => disabledMgr.install(), /WHISPER_DISABLED/);

    // macOS without Homebrew whisper-cli shows clear platformNote; with Homebrew it marks supported
    const macNoBrew = new LocalWhisperManager(join(work, 'w2'), () => defaultPolicy(), {
      platform: 'darwin',
      arch: 'arm64',
      detectSystemCli: () => null,
    });
    const s1 = await macNoBrew.status();
    assert.equal(s1.supported, false);
    assert.match(s1.platformNote || '', /brew install whisper-cpp/);

    assert.equal(
      detectSystemWhisperCli('darwin', p => p === '/opt/homebrew/bin/whisper-cli'),
      '/opt/homebrew/bin/whisper-cli',
    );
    const macWithBrew = new LocalWhisperManager(join(work, 'w3'), () => defaultPolicy(), {
      platform: 'darwin',
      arch: 'arm64',
      detectSystemCli: () => '/opt/homebrew/bin/whisper-cli',
    });
    const s2 = await macWithBrew.status();
    assert.equal(s2.supported, true);
    assert.equal(s2.runtimeInstalled, true);
    assert.equal(s2.runtimeSource, 'system');
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});
