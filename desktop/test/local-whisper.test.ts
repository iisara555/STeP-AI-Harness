import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import JSZip from 'jszip';
import { defaultPolicy, parsePolicy } from '../electron/policy';
import { downloadSizeLabel } from '../src/download-size';
import {
  DEFAULT_LOCAL_ASR_MODEL,
  LOCAL_WHISPER_MODELS,
  LOCAL_WHISPER_RUNTIMES,
  LocalWhisperManager,
  SHERPA_ONNX_RUNTIMES,
  buildPcm16kWav,
  detectSystemWhisperCli,
  downloadSha256Verified,
  extractWhisperWindowsZip,
  normalizeThaiAsrText,
  parseSherpaOnnxOutput,
  selectWhitelistedSherpaMembers,
  splitPcm16kWavToChunks,
  stitchWhisperChunks,
  validateLocalWavChunk,
} from '../electron/local-whisper';
import { encodePcm16kWav } from '../src/audio-wav';

function sha256Hex(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

test('every pinned Local ASR model file and runtime (sherpa-onnx & whisper.cpp) carries a valid 64-char SHA-256 and HTTPS URL', () => {
  assert.equal(DEFAULT_LOCAL_ASR_MODEL, 'visai-openspeech-beam4');
  for (const model of Object.values(LOCAL_WHISPER_MODELS)) {
    assert.match(model.sha256, /^[a-f0-9]{64}$/, `model ${model.id} sha256 must be 64 lowercase hex chars`);
    assert.match(model.url, /^https:\/\//);
    assert.ok(model.files.length >= 1, `model ${model.id} must define at least one file`);
    for (const file of model.files) {
      assert.match(file.sha256, /^[a-f0-9]{64}$/, `model ${model.id}/${file.fileName} sha256 must be 64 lowercase hex chars`);
      assert.match(file.url, /^https:\/\//);
      assert.ok(file.maxBytes > 0);
    }
  }
  for (const [key, rt] of Object.entries(SHERPA_ONNX_RUNTIMES)) {
    assert.match(rt.sha256, /^[a-f0-9]{64}$/, `sherpa runtime ${key} sha256 must be 64 lowercase hex chars`);
    assert.match(rt.url, /^https:\/\//);
    assert.equal(rt.kind, 'tar.bz2');
  }
  for (const [key, rt] of Object.entries(LOCAL_WHISPER_RUNTIMES)) {
    assert.match(rt.sha256, /^[a-f0-9]{64}$/, `whisper runtime ${key} sha256 must be 64 lowercase hex chars`);
    assert.match(rt.url, /^https:\/\//);
    assert.equal(rt.kind, 'zip');
  }
});

test('selectWhitelistedSherpaMembers picks only offline ASR binary and libs across OSes and rejects traversal', () => {
  const winEntries = [
    'sherpa-onnx-v2.0.3-win-x64-shared-MT-Release-no-tts/bin/sherpa-onnx-offline.exe',
    'sherpa-onnx-v2.0.3-win-x64-shared-MT-Release-no-tts/bin/onnxruntime.dll',
    'sherpa-onnx-v2.0.3-win-x64-shared-MT-Release-no-tts/bin/onnxruntime_providers_shared.dll',
    'sherpa-onnx-v2.0.3-win-x64-shared-MT-Release-no-tts/bin/sherpa-onnx-c-api.dll',
    'sherpa-onnx-v2.0.3-win-x64-shared-MT-Release-no-tts/bin/sherpa-onnx-offline-websocket-server.exe',
    'sherpa-onnx-v2.0.3-win-x64-shared-MT-Release-no-tts/lib/onnxruntime.lib',
  ];
  const winPicked = selectWhitelistedSherpaMembers(winEntries, 'win32');
  assert.deepEqual(
    winPicked.map(p => `${p.subdir}/${p.base}`),
    ['bin/sherpa-onnx-offline.exe', 'bin/onnxruntime.dll', 'bin/onnxruntime_providers_shared.dll', 'bin/sherpa-onnx-c-api.dll'],
  );

  const macEntries = [
    'sherpa-onnx-v2.0.3-osx-universal2-shared-no-tts/bin/sherpa-onnx-offline',
    'sherpa-onnx-v2.0.3-osx-universal2-shared-no-tts/bin/sherpa-onnx-offline-denoiser',
    'sherpa-onnx-v2.0.3-osx-universal2-shared-no-tts/lib/libonnxruntime.dylib',
    'sherpa-onnx-v2.0.3-osx-universal2-shared-no-tts/lib/libsherpa-onnx-c-api.dylib',
    'sherpa-onnx-v2.0.3-osx-universal2-shared-no-tts/lib/libsherpa-onnx-cxx-api.dylib',
  ];
  const macPicked = selectWhitelistedSherpaMembers(macEntries, 'darwin');
  assert.deepEqual(
    macPicked.map(p => `${p.subdir}/${p.base}`),
    ['bin/sherpa-onnx-offline', 'lib/libonnxruntime.dylib', 'lib/libsherpa-onnx-c-api.dylib', 'lib/libsherpa-onnx-cxx-api.dylib'],
  );

  const linuxEntries = [
    'sherpa-onnx-v2.0.3-linux-x64-shared-no-tts/bin/sherpa-onnx-offline',
    'sherpa-onnx-v2.0.3-linux-x64-shared-no-tts/lib/libonnxruntime.so',
    'sherpa-onnx-v2.0.3-linux-x64-shared-no-tts/lib/libsherpa-onnx-c-api.so',
    'sherpa-onnx-v2.0.3-linux-x64-shared-no-tts/lib/libsherpa-onnx-cxx-api.so',
  ];
  const linuxPicked = selectWhitelistedSherpaMembers(linuxEntries, 'linux');
  assert.equal(linuxPicked.length, 4);

  // Tar-Slip traversal, absolute paths, drive letters, and missing executable must throw
  assert.throws(() => selectWhitelistedSherpaMembers(['../escape.exe', winEntries[0]], 'win32'), /WHISPER_INSTALL_FAILED/);
  assert.throws(() => selectWhitelistedSherpaMembers(['/etc/passwd', macEntries[0]], 'darwin'), /WHISPER_INSTALL_FAILED/);
  assert.throws(() => selectWhitelistedSherpaMembers(['C:/evil/a.dll', winEntries[0]], 'win32'), /WHISPER_INSTALL_FAILED/);
  assert.throws(() => selectWhitelistedSherpaMembers(['sherpa-onnx/lib/libonnxruntime.dylib'], 'darwin'), /WHISPER_INSTALL_FAILED/);
});

test('normalizeThaiAsrText canonicalizes decomposed Thai Sara Am and parseSherpaOnnxOutput reads JSON transcript', () => {
  // NeMo / Typhoon ASR emits U+0E4D + U+0E32 ("ํา") which must normalize cleanly to U+0E33 ("ำ")
  const decomposed = 'คณะท\u0E4D\u0E32งาน  ส\u0E4D\u0E32หรับโครงการน\u0E4D\u0E32ร่อง';
  assert.equal(normalizeThaiAsrText(decomposed), 'คณะทำงาน สำหรับโครงการนำร่อง');

  const stderrLog = [
    'OfflineRecognizerConfig(feat_config=...)',
    'chunk.wav',
    `{"text": "มติที่ประชุมเห็นชอบ  ${decomposed}", "timestamps": [0.1, 0.2]}`,
    '----',
  ].join('\n');
  assert.equal(parseSherpaOnnxOutput('', stderrLog), 'มติที่ประชุมเห็นชอบ คณะทำงาน สำหรับโครงการนำร่อง');
  assert.equal(parseSherpaOnnxOutput('no json here', ''), '');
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

test('downloadSha256Verified asks for the plain file and checks the size of the bytes, not a gzip length', async () => {
  // A small text file grows when gzipped (the VISAI runtime's 68-byte __init__.py came back as 87 bytes).
  const payload = Buffer.from('"""Synthetic package marker."""\n__all__ = []\n');
  const zipped = gzipSync(payload);
  assert.ok(zipped.length > payload.length);
  const work = await mkdtemp(join(tmpdir(), 'step-whisper-gzip-'));
  const asked: string[] = [];
  const server = createServer((req, res) => {
    asked.push(String(req.headers['accept-encoding']));
    // /always ignores the request and compresses anyway; /polite compresses only when gzip is accepted.
    if (req.url === '/always' || /gzip/.test(String(req.headers['accept-encoding']))) {
      res.setHeader('content-encoding', 'gzip');
      res.setHeader('content-length', String(zipped.length));
      res.end(zipped);
      return;
    }
    res.setHeader('content-length', String(payload.length));
    res.end(payload);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = (server.address() as AddressInfo).port;
    for (const path of ['polite', 'always']) {
      const dest = join(work, `${path}.py`);
      const digest = await downloadSha256Verified({
        url: `http://127.0.0.1:${port}/${path}`,
        sha256: sha256Hex(payload),
        maxBytes: payload.length,
        destPath: dest,
        allowTestHosts: true,
      });
      assert.equal(digest, sha256Hex(payload));
      assert.deepEqual(await readFile(dest), payload);
    }
    assert.deepEqual(asked, ['identity', 'identity']);
    // The size limit still holds on the plain bytes.
    await assert.rejects(
      downloadSha256Verified({
        url: `http://127.0.0.1:${port}/always`,
        sha256: sha256Hex(payload),
        maxBytes: payload.length - 1,
        destPath: join(work, 'small.py'),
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

test('LocalWhisperManager still installs Typhoon ASR, normalizes Thai, detects tampering, and uninstalls', async () => {
  const work = await mkdtemp(join(tmpdir(), 'step-typhoon-mgr-'));
  const fakeArchive = Buffer.from('fake-sherpa-tar-bz2-payload');
  const fakeModelBlobs: Record<string, Buffer> = {
    'encoder.int8.onnx': Buffer.alloc(1024, 0x11),
    'decoder.int8.onnx': Buffer.alloc(512, 0x22),
    'joiner.int8.onnx': Buffer.alloc(256, 0x33),
    'tokens.txt': Buffer.from('<blk> 0\nก 1\nข 2\nค 3\nง 4\n', 'utf8'),
  };

  const origSherpaRuntime = { ...SHERPA_ONNX_RUNTIMES['win32-x64'] };
  const origTyphoonModel = {
    ...LOCAL_WHISPER_MODELS['typhoon-asr-realtime'],
    files: LOCAL_WHISPER_MODELS['typhoon-asr-realtime'].files.map(f => ({ ...f })),
  };

  const server = createServer((req, res) => {
    if (req.url === '/sherpa.tar.bz2') {
      res.setHeader('content-length', String(fakeArchive.length));
      res.end(fakeArchive);
      return;
    }
    const name = req.url?.replace(/^\//, '') || '';
    if (name in fakeModelBlobs) {
      const buf = fakeModelBlobs[name];
      res.setHeader('content-length', String(buf.length));
      res.end(buf);
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = (server.address() as AddressInfo).port;
    SHERPA_ONNX_RUNTIMES['win32-x64'].url = `http://127.0.0.1:${port}/sherpa.tar.bz2`;
    SHERPA_ONNX_RUNTIMES['win32-x64'].sha256 = sha256Hex(fakeArchive);
    LOCAL_WHISPER_MODELS['typhoon-asr-realtime'].url = `http://127.0.0.1:${port}/encoder.int8.onnx`;
    LOCAL_WHISPER_MODELS['typhoon-asr-realtime'].sha256 = sha256Hex(fakeModelBlobs['encoder.int8.onnx']);
    LOCAL_WHISPER_MODELS['typhoon-asr-realtime'].files = Object.entries(fakeModelBlobs).map(([fileName, buf]) => ({
      fileName,
      url: `http://127.0.0.1:${port}/${fileName}`,
      sha256: sha256Hex(buf),
      maxBytes: 10 * 1024 * 1024,
    }));

    const invocations: { bin: string; args: string[]; cwd?: string }[] = [];
    let callIndex = 0;
    const mockRunner: any = async (bin: string, args: string[], opts: any) => {
      invocations.push({ bin, args, cwd: opts?.cwd });
      callIndex += 1;
      const line =
        callIndex === 1
          ? JSON.stringify({ text: 'วาระที่ 1 คณะท\u0E4D\u0E32งานอนุมัติงบประมาณ 65,000 บาท' })
          : JSON.stringify({ text: 'วาระที่ 2 มอบทีม CC น\u0E4D\u0E32เสนอแบบร่างวันศุกร์' });
      return { code: 0, output: '', stderr: `chunk.wav\n${line}\n----\n` };
    };
    const mockExtractSherpa: any = async (_archivePath: string, destDir: string) => {
      const binDir = join(destDir, 'bin');
      await mkdir(binDir, { recursive: true });
      const exePath = join(binDir, 'sherpa-onnx-offline.exe');
      await writeFile(exePath, Buffer.from('fake-sherpa-onnx-offline-exe'));
      return exePath;
    };

    const policy = defaultPolicy();
    const mgr = new LocalWhisperManager(join(work, 'asr'), () => policy, {
      platform: 'win32',
      arch: 'x64',
      runner: mockRunner,
      extractSherpa: mockExtractSherpa,
      allowTestHosts: true,
      fitsVisai: () => true,
    });

    const before = await mgr.status();
    assert.equal(before.supported, true);
    assert.equal(before.installed, false);
    assert.equal(before.engine, 'visai-onnx');
    assert.equal(before.modelId, DEFAULT_LOCAL_ASR_MODEL);

    const phases: string[] = [];
    const afterInstall = await mgr.install('typhoon-asr-realtime', p => phases.push(p.phase));
    assert.equal(afterInstall.installed, true);
    assert.equal(afterInstall.engine, 'sherpa-onnx');
    assert.equal(afterInstall.modelId, 'typhoon-asr-realtime');
    assert.ok(phases.includes('runtime'));
    assert.ok(phases.includes('extracting'));
    assert.ok(phases.includes('model'));

    // Transcribe 2 chunks sequentially and check sherpa-onnx CLI args & normalized Thai output
    const chunk1 = buildPcm16kWav(Buffer.alloc(32000));
    const chunk2 = buildPcm16kWav(Buffer.alloc(32000));
    const res = await mgr.transcribeWavChunks([chunk1, chunk2], { language: 'th' });
    assert.equal(invocations.length, 2);
    assert.ok(invocations[0].args.includes('--model-type=nemo_transducer'));
    assert.ok(invocations[0].args.some(a => a.startsWith('--encoder=') && a.endsWith('encoder.int8.onnx')));
    assert.ok(invocations[0].args.some(a => a.startsWith('--decoder=') && a.endsWith('decoder.int8.onnx')));
    assert.ok(invocations[0].args.some(a => a.startsWith('--joiner=') && a.endsWith('joiner.int8.onnx')));
    assert.ok(invocations[0].args.some(a => a.startsWith('--tokens=') && a.endsWith('tokens.txt')));
    assert.ok(invocations[0].args.some(a => a.startsWith('--num-threads=')));
    assert.equal(res.backendLabel, 'Typhoon ASR ในเครื่อง');
    assert.match(res.transcript, /\[00:00\]/);
    assert.match(res.transcript, /คณะทำงานอนุมัติงบประมาณ 65,000 บาท/);
    assert.match(res.transcript, /\[02:00\]/);
    assert.match(res.transcript, /นำเสนอแบบร่างวันศุกร์/);

    // Tampering with sherpa-onnx-offline.exe on disk must be caught by SHA-256 verification on fresh instance
    await writeFile(join(work, 'asr', 'runtime-sherpa', 'bin', 'sherpa-onnx-offline.exe'), Buffer.from('tampered-sherpa'));
    const mgr2 = new LocalWhisperManager(join(work, 'asr'), () => policy, {
      platform: 'win32',
      arch: 'x64',
      runner: mockRunner,
      extractSherpa: mockExtractSherpa,
      allowTestHosts: true,
    });
    await assert.rejects(() => mgr2.transcribeSingleWavChunk(chunk1), /WHISPER_CHECKSUM_FAILED/);

    // Uninstall removes binaries & models cleanly
    const afterUninstall = await mgr2.uninstall();
    assert.equal(afterUninstall.installed, false);
    assert.equal(afterUninstall.runtimeInstalled, false);
  } finally {
    Object.assign(SHERPA_ONNX_RUNTIMES['win32-x64'], origSherpaRuntime);
    Object.assign(LOCAL_WHISPER_MODELS['typhoon-asr-realtime'], origTyphoonModel);
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(work, { recursive: true, force: true });
  }
});

test('VISAI keeps one loaded runner for the verified model and rejects a changed file', async () => {
  const root = await mkdtemp(join(tmpdir(), 'step-visai-mgr-'));
  const model = LOCAL_WHISPER_MODELS['visai-openspeech-beam4'];
  const originals = model.files;
  const venv = join(root, 'runtime-visai', 'venv');
  const modelDir = join(root, 'models', model.id);
  const binDir = join(venv, 'Scripts');
  const python = join(binDir, 'python.exe');
  const bytes = Buffer.from('synthetic VISAI asset fixture');
  try {
    await mkdir(binDir, { recursive: true });
    await mkdir(join(modelDir, 'runtime', 'speech_server'), { recursive: true });
    await writeFile(python, bytes);
    await writeFile(join(venv, 'step-dependencies-1'), '');
    for (const file of originals) await writeFile(join(modelDir, file.fileName), bytes);
    model.files = originals.map(file => ({ ...file, sha256: sha256Hex(bytes) }));
    await writeFile(
      join(root, 'manifest.json'),
      JSON.stringify({ schemaVersion: 2, modelId: model.id, runtimeSource: 'bundled-download', runtimeSha256: sha256Hex(bytes) }),
    );
    const wav = buildPcm16kWav(Buffer.alloc(32000));
    const started: { python: string; args: string[] }[] = [];
    let stopped = 0;
    const manager = new LocalWhisperManager(root, defaultPolicy, {
      platform: 'win32',
      arch: 'x64',
      visaiWorker: command => {
        started.push(command);
        return {
          read: async (paths: string[]) => {
            assert.deepEqual(await readFile(paths[0]), wav);
            return ['ส\u0E4D\u0E32นักงาน'];
          },
          stop: () => void stopped++,
        };
      },
    });
    assert.equal((await manager.status()).installed, true);
    assert.equal((await manager.transcribeSingleWavChunk(wav)).text, 'สำนักงาน');
    assert.equal((await manager.transcribeSingleWavChunk(wav)).backendLabel, 'VISAI OpenSpeech ในเครื่อง');
    assert.equal(started.length, 1, 'the model loads once for both pieces');
    assert.equal(started[0].python, python);
    assert.ok(started[0].args.includes(modelDir) && started[0].args.includes(join(modelDir, 'runtime')));
    manager.close();
    assert.equal(stopped, 1);
    // A changed file on disk fails the SHA-256 check before any reading on a fresh instance.
    await writeFile(join(modelDir, 'runtime', 'speech_server', 'runtime.py'), 'synthetic changed runtime');
    const fresh = new LocalWhisperManager(root, defaultPolicy, { platform: 'win32', arch: 'x64', visaiWorker: () => assert.fail() });
    await assert.rejects(fresh.transcribeSingleWavChunk(wav), /WHISPER_CHECKSUM_FAILED/);
  } finally {
    model.files = originals;
    await rm(root, { recursive: true, force: true });
  }
});

test('VISAI is the default only where it runs and fits in memory', async () => {
  const root = await mkdtemp(join(tmpdir(), 'step-visai-default-'));
  try {
    const status = async (deps: Record<string, unknown>) =>
      (await new LocalWhisperManager(root, defaultPolicy, { platform: 'win32', arch: 'x64', ...deps }).status()).modelId;
    assert.equal(await status({ fitsVisai: () => true }), 'visai-openspeech-beam4');
    assert.equal(await status({ fitsVisai: () => false }), 'typhoon-asr-realtime');
    assert.equal(await status({ platform: 'win32', arch: 'arm64', fitsVisai: () => true }), 'large-v3-turbo-q5_0');
    // Every install path reads the same choice: the recommended model, whether VISAI may be picked, and the size.
    const small = new LocalWhisperManager(root, defaultPolicy, { platform: 'win32', arch: 'x64', fitsVisai: () => false });
    const offered = (await small.status()).availableModels;
    assert.deepEqual(
      offered.filter(m => m.recommended).map(m => m.id),
      ['typhoon-asr-realtime'],
    );
    assert.equal(offered.find(m => m.id === 'visai-openspeech-beam4')?.supported, false);
    assert.match((await small.status()).platformNote || '', /RAM 12 GB/);
    await assert.rejects(small.install('visai-openspeech-beam4'), /VISAI_NEEDS_MEMORY/);
    const large = await new LocalWhisperManager(root, defaultPolicy, { platform: 'win32', arch: 'x64', fitsVisai: () => true }).status();
    const visai = large.availableModels.find(m => m.id === 'visai-openspeech-beam4');
    assert.equal(visai?.recommended, true);
    assert.equal(visai?.supported, true);
    assert.equal(downloadSizeLabel(visai?.sizeMb || 0), '1.75 GB');
    assert.equal(large.platformNote, undefined);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('LocalWhisperManager installs optional Whisper Large-v3 Turbo with CPU speedup flags and ignores retired small-q5_1 manifest', async () => {
  const work = await mkdtemp(join(tmpdir(), 'step-whisper-mgr-'));
  const fakeZip = new JSZip();
  fakeZip.file('Release/whisper-cli.exe', Buffer.from('fake-whisper-cli-binary'));
  fakeZip.file('Release/whisper.dll', Buffer.from('fake-whisper-dll'));
  const zipBytes = await fakeZip.generateAsync({ type: 'nodebuffer' });
  const modelBytes = Buffer.alloc(2048, 0x42);

  const origRuntime = { ...LOCAL_WHISPER_RUNTIMES['win32-x64'] };
  const origModel = {
    ...LOCAL_WHISPER_MODELS['large-v3-turbo-q5_0'],
    files: LOCAL_WHISPER_MODELS['large-v3-turbo-q5_0'].files.map(f => ({ ...f })),
  };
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
    LOCAL_WHISPER_MODELS['large-v3-turbo-q5_0'].url = `http://127.0.0.1:${port}/model.bin`;
    LOCAL_WHISPER_MODELS['large-v3-turbo-q5_0'].sha256 = sha256Hex(modelBytes);
    LOCAL_WHISPER_MODELS['large-v3-turbo-q5_0'].files = [
      {
        fileName: 'ggml-large-v3-turbo-q5_0.bin',
        url: `http://127.0.0.1:${port}/model.bin`,
        sha256: sha256Hex(modelBytes),
        maxBytes: 10 * 1024 * 1024,
      },
    ];

    const invocations: { bin: string; args: string[] }[] = [];
    const mockRunner: any = async (bin: string, args: string[]) => {
      invocations.push({ bin, args });
      const ofIndex = args.indexOf('-of');
      assert.ok(ofIndex >= 0);
      await writeFile(`${args[ofIndex + 1]}.txt`, 'International board meeting summary', 'utf8');
      return { code: 0, output: '', stderr: '' };
    };

    const policy = defaultPolicy();
    const baseDir = join(work, 'whisper');
    await mkdir(baseDir, { recursive: true });
    // Resolve the current default when the recorded model has been retired.
    await writeFile(
      join(baseDir, 'manifest.json'),
      JSON.stringify({
        schemaVersion: 1,
        release: 'b5907',
        platform: 'win32-x64',
        runtimeSource: 'bundled-download',
        modelId: 'small-q5_1',
        installedAt: '2026-01-01T00:00:00Z',
      }),
    );
    const mgr = new LocalWhisperManager(baseDir, () => policy, {
      platform: 'win32',
      arch: 'x64',
      runner: mockRunner,
      allowTestHosts: true,
      // The default depends on this computer's memory (visaiFitsMemory); pin it so the test means the same everywhere.
      fitsVisai: () => true,
    });
    const before = await mgr.status();
    assert.equal(before.installed, false);
    assert.equal(before.modelId, DEFAULT_LOCAL_ASR_MODEL);

    const afterInstall = await mgr.install('large-v3-turbo-q5_0');
    assert.equal(afterInstall.installed, true);
    assert.equal(afterInstall.engine, 'whisper-cpp');
    assert.equal(afterInstall.modelId, 'large-v3-turbo-q5_0');

    const chunk = buildPcm16kWav(Buffer.alloc(32000));
    const res = await mgr.transcribeWavChunks([chunk], { language: 'th' });
    assert.equal(invocations.length, 1);
    // Verify Flash Attention (-fa) + greedy beam (-bo 1 -bs 1) CPU speedup flags are passed
    assert.ok(invocations[0].args.includes('-fa'));
    assert.equal(invocations[0].args[invocations[0].args.indexOf('-bo') + 1], '1');
    assert.equal(invocations[0].args[invocations[0].args.indexOf('-bs') + 1], '1');
    assert.ok(invocations[0].args.includes('-l'));
    assert.ok(invocations[0].args.includes('th'));
    assert.ok(invocations[0].args.includes('-nt'));
    assert.equal(res.backendLabel, 'Whisper Large-v3 Turbo ในเครื่อง');

    // Tampering with whisper-cli.exe on disk must be caught by SHA-256 verification
    await writeFile(join(baseDir, 'runtime', 'whisper-cli.exe'), Buffer.from('tampered-binary'));
    const mgr2 = new LocalWhisperManager(baseDir, () => policy, {
      platform: 'win32',
      arch: 'x64',
      runner: mockRunner,
      allowTestHosts: true,
    });
    await assert.rejects(() => mgr2.transcribeSingleWavChunk(chunk), /WHISPER_CHECKSUM_FAILED/);
  } finally {
    Object.assign(LOCAL_WHISPER_RUNTIMES['win32-x64'], origRuntime);
    Object.assign(LOCAL_WHISPER_MODELS['large-v3-turbo-q5_0'], origModel);
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(work, { recursive: true, force: true });
  }
});

test('LocalWhisperManager respects policy kill-switch and offers 1-click Typhoon ASR on macOS even without Homebrew', async () => {
  const work = await mkdtemp(join(tmpdir(), 'step-whisper-pol-'));
  try {
    const disabledPolicy = parsePolicy({ features: { localWhisper: false } }).policy;
    const disabledMgr = new LocalWhisperManager(join(work, 'w1'), () => disabledPolicy, { platform: 'win32', arch: 'x64' });
    assert.equal((await disabledMgr.status()).enabled, false);
    await assert.rejects(() => disabledMgr.install(), /WHISPER_DISABLED/);

    // macOS without Homebrew whisper-cli STILL supports 1-click Typhoon ASR, while Whisper option notes Homebrew
    const macNoBrew = new LocalWhisperManager(join(work, 'w2'), () => defaultPolicy(), {
      platform: 'darwin',
      arch: 'arm64',
      detectSystemCli: () => null,
    });
    const s1 = await macNoBrew.status();
    assert.equal(s1.supported, true);
    assert.equal(s1.availableModels.find(m => m.id === 'typhoon-asr-realtime')?.supported, true);
    assert.equal(s1.availableModels.find(m => m.id === 'large-v3-turbo-q5_0')?.supported, false);
    assert.match(s1.platformNote || '', /Typhoon ASR/);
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
    assert.equal(s2.availableModels.find(m => m.id === 'typhoon-asr-realtime')?.supported, true);
    assert.equal(s2.availableModels.find(m => m.id === 'large-v3-turbo-q5_0')?.supported, true);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});
