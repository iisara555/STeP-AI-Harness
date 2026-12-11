import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { chmod, copyFile, lstat, mkdir, mkdtemp, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { basename, dirname, join } from 'node:path';
import JSZip from 'jszip';
import { boundedCommand } from '../../src/utils/bounded-command.js';
import type { LocalWhisperModelId, LocalWhisperProgress, LocalWhisperStatus } from '../src/types';
import type { Policy } from './policy';
import {
  installVisaiPython,
  installedVisaiPython,
  visaiArgs,
  visaiFitsMemory,
  VISAI_FILES,
  VISAI_MODEL,
  VISAI_MODEL_REVISION,
  visaiSupported,
  VisaiWorker,
} from './visai';

/** Pinned official upstream releases verified by SHA-256. */
export const LOCAL_WHISPER_RELEASE = 'b5907';
export const SHERPA_ONNX_RELEASE = 'v2.0.3';
/** The recommended model where it runs and fits in memory (`defaultModelForPlatform`), otherwise Typhoon. */
export const DEFAULT_LOCAL_ASR_MODEL: LocalWhisperModelId = VISAI_MODEL;

export type LocalAsrEngine = 'visai-onnx' | 'sherpa-onnx' | 'whisper-cpp';

export type LocalAsrModelFile = {
  fileName: string;
  url: string;
  sha256: string;
  maxBytes: number;
};

export type LocalWhisperModelSpec = {
  id: LocalWhisperModelId;
  engine: LocalAsrEngine;
  /** Single GGML file for whisper-cpp, or multi-file ONNX bundle for sherpa-onnx. */
  files: LocalAsrModelFile[];
  /** Legacy alias pointing at the primary weight filename. */
  fileName: string;
  url: string;
  sha256: string;
  sizeMb: number;
  maxBytes: number;
  label: string;
  shortLabel: string;
};

const TYPHOON_ONNX_BASE = 'https://huggingface.co/juti-ai/typhoon-asr-realtime-onnx/resolve/main';

export const LOCAL_WHISPER_MODELS: Record<LocalWhisperModelId, LocalWhisperModelSpec> = {
  [VISAI_MODEL]: {
    ...VISAI_FILES[0],
    id: VISAI_MODEL,
    engine: 'visai-onnx',
    // Model + runtime files from VISAI_FILES (1,754,392,235 bytes); Python packages come on top.
    sizeMb: 1_754,
    label: 'VISAI OpenSpeech (ภาษาไทยแม่นที่สุด ใส่วรรคตอนและตัวเลข · 1.75 GB · ใช้ RAM ~4 GB)',
    shortLabel: 'VISAI OpenSpeech',
    files: VISAI_FILES,
  },
  'typhoon-asr-realtime': {
    id: 'typhoon-asr-realtime',
    engine: 'sherpa-onnx',
    fileName: 'encoder.int8.onnx',
    url: `${TYPHOON_ONNX_BASE}/encoder.int8.onnx`,
    sha256: '98fc2356b7c8b472c93d0e24cd2ed38c1170e26d64abbfb469f0fedc23079bd7',
    sizeMb: 132,
    maxBytes: 180 * 1024 * 1024,
    label: 'Typhoon ASR Real-Time (ภาษาไทยแม่นและเร็ว ~15× · ~162 MB)',
    shortLabel: 'Typhoon ASR',
    files: [
      {
        fileName: 'encoder.int8.onnx',
        url: `${TYPHOON_ONNX_BASE}/encoder.int8.onnx`,
        sha256: '98fc2356b7c8b472c93d0e24cd2ed38c1170e26d64abbfb469f0fedc23079bd7',
        maxBytes: 180 * 1024 * 1024,
      },
      {
        fileName: 'decoder.int8.onnx',
        url: `${TYPHOON_ONNX_BASE}/decoder.int8.onnx`,
        sha256: 'b32cc819a1c888a228c3f26164e094483fc2c3f1db35c67b3469cf5eb72cc397',
        maxBytes: 20 * 1024 * 1024,
      },
      {
        fileName: 'joiner.int8.onnx',
        url: `${TYPHOON_ONNX_BASE}/joiner.int8.onnx`,
        sha256: '4ad2b398fb5f2a0bbf33e2e93b1b0248bc87cae18f551972fe94dbe4e549e885',
        maxBytes: 20 * 1024 * 1024,
      },
      {
        fileName: 'tokens.txt',
        url: `${TYPHOON_ONNX_BASE}/tokens.txt`,
        sha256: '233bcf07eb4127b89138f779d532459fdeb9896b81376083e1670dc9f1e61357',
        maxBytes: 2 * 1024 * 1024,
      },
    ],
  },
  'large-v3-turbo-q5_0': {
    id: 'large-v3-turbo-q5_0',
    engine: 'whisper-cpp',
    fileName: 'ggml-large-v3-turbo-q5_0.bin',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin',
    sha256: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2',
    sizeMb: 547,
    maxBytes: 650 * 1024 * 1024,
    label: 'Whisper Large-v3 Turbo (หลายภาษา/อังกฤษล้วน · 547 MB · ช้าบน CPU)',
    shortLabel: 'Whisper Large-v3 Turbo',
    files: [
      {
        fileName: 'ggml-large-v3-turbo-q5_0.bin',
        url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin',
        sha256: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2',
        maxBytes: 650 * 1024 * 1024,
      },
    ],
  },
};

export type LocalWhisperRuntimeSpec = {
  kind: 'zip' | 'tar.bz2';
  url: string;
  sha256: string;
  maxBytes: number;
  sizeMb: number;
};

/** Official prebuilt sherpa-onnx C++ runtimes (Windows x64, macOS Universal2, Linux x64) pinned by SHA-256. */
export const SHERPA_ONNX_RUNTIMES: Record<string, LocalWhisperRuntimeSpec> = {
  'win32-x64': {
    kind: 'tar.bz2',
    url: `https://github.com/k2-fsa/sherpa-onnx/releases/download/${SHERPA_ONNX_RELEASE}/sherpa-onnx-${SHERPA_ONNX_RELEASE}-win-x64-shared-MT-Release-no-tts.tar.bz2`,
    sha256: 'e1536db1fcd1dde829f3cf26dfdbf60909aee6984983f6cd16b03b1352ac43fc',
    maxBytes: 60 * 1024 * 1024,
    sizeMb: 31,
  },
  'darwin-arm64': {
    kind: 'tar.bz2',
    url: `https://github.com/k2-fsa/sherpa-onnx/releases/download/${SHERPA_ONNX_RELEASE}/sherpa-onnx-${SHERPA_ONNX_RELEASE}-osx-universal2-shared-no-tts.tar.bz2`,
    sha256: '9fa9f41b28b961a32ff538ae640dd54f7e92c3c2942d1a41728f36153e747ce5',
    maxBytes: 80 * 1024 * 1024,
    sizeMb: 43,
  },
  'darwin-x64': {
    kind: 'tar.bz2',
    url: `https://github.com/k2-fsa/sherpa-onnx/releases/download/${SHERPA_ONNX_RELEASE}/sherpa-onnx-${SHERPA_ONNX_RELEASE}-osx-universal2-shared-no-tts.tar.bz2`,
    sha256: '9fa9f41b28b961a32ff538ae640dd54f7e92c3c2942d1a41728f36153e747ce5',
    maxBytes: 80 * 1024 * 1024,
    sizeMb: 43,
  },
  'linux-x64': {
    kind: 'tar.bz2',
    url: `https://github.com/k2-fsa/sherpa-onnx/releases/download/${SHERPA_ONNX_RELEASE}/sherpa-onnx-${SHERPA_ONNX_RELEASE}-linux-x64-shared-no-tts.tar.bz2`,
    sha256: 'c16987540bc90cd10bab271023b2dcfb0864892b5af74cb1c9a9c7f1c4efe3af',
    maxBytes: 60 * 1024 * 1024,
    sizeMb: 27,
  },
};

/** Official prebuilt whisper.cpp CPU binaries (Windows x64 & ARM64) pinned by SHA-256. */
export const LOCAL_WHISPER_RUNTIMES: Record<string, LocalWhisperRuntimeSpec> = {
  'win32-x64': {
    kind: 'zip',
    url: `https://github.com/ggml-org/whisper.cpp/releases/download/${LOCAL_WHISPER_RELEASE}/whisper-bin-x64.zip`,
    sha256: 'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b',
    maxBytes: 30 * 1024 * 1024,
    sizeMb: 9,
  },
  'win32-arm64': {
    kind: 'zip',
    url: `https://github.com/ggml-org/whisper.cpp/releases/download/${LOCAL_WHISPER_RELEASE}/whisper-bin-win-cpu-arm64.zip`,
    sha256: '4e522946827dcbc517d3cd7ee8d6cfe760e8143076924ac8513622694aa3ccfd',
    maxBytes: 30 * 1024 * 1024,
    sizeMb: 5,
  },
};

const SYSTEM_WHISPER_PATHS = ['/opt/homebrew/bin/whisper-cli', '/usr/local/bin/whisper-cli', '/usr/bin/whisper-cli'];

/** Maximum size of a single 16 kHz mono 16-bit PCM WAV chunk (~128 seconds). */
export const MAX_LOCAL_WAV_CHUNK_BYTES = 4_100_044;
export const MAX_LOCAL_WAV_CHUNKS = 36;
export const DEFAULT_LOCAL_CHUNK_SECONDS = 120;
const MAX_TRANSCRIPT_CHARS = 160_000;
const MAX_DOWNLOAD_REDIRECTS = 5;

export type { LocalWhisperModelId, LocalWhisperProgress, LocalWhisperStatus };

type InstallManifest = {
  schemaVersion: 1 | 2;
  release: string;
  platform: string;
  engine?: LocalAsrEngine;
  runtimeSource: 'bundled-download' | 'system' | 'policy';
  runtimeSha256?: string;
  modelId: LocalWhisperModelId;
  modelFile?: string;
  modelSha256?: string;
  installedAt: string;
};

const ALLOWED_WIN_ZIP_FILE = /^(?:whisper-cli\.exe|whisper\.dll|ggml(?:-[a-z0-9_]+)*\.dll)$/i;
const ALLOWED_SHERPA_BIN_FILE = /^(?:sherpa-onnx-offline(?:\.exe)?|onnxruntime(?:_[a-z0-9_]+)?\.dll|sherpa-onnx-[a-z0-9_-]+\.dll)$/i;
const ALLOWED_SHERPA_LIB_FILE =
  /^(?:onnxruntime(?:_[a-z0-9_]+)?\.dll|sherpa-onnx-[a-z0-9_-]+\.dll|lib(?:onnxruntime|sherpa-onnx)[a-z0-9._-]*\.(?:dylib|so(?:\.\d+)*))$/i;

export function isLocalWhisperModelId(value: unknown): value is LocalWhisperModelId {
  return typeof value === 'string' && value in LOCAL_WHISPER_MODELS;
}

export function detectSystemWhisperCli(platform = process.platform, checkExists: (p: string) => boolean = existsSync): string | null {
  if (platform === 'win32') return null;
  for (const candidate of SYSTEM_WHISPER_PATHS) {
    if (checkExists(candidate)) return candidate;
  }
  return null;
}

/** Normalize decomposed Thai Sara Am ("ํา" = U+0E4D + U+0E32) emitted by NeMo/Typhoon ASR into canonical "ำ" (U+0E33). */
export function normalizeThaiAsrText(raw: string): string {
  return raw
    .replace(/\u0E4D\u0E32/g, '\u0E33')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Parse the JSON recognition line emitted by `sherpa-onnx-offline` from stdout or stderr. */
export function parseSherpaOnnxOutput(stdout: string, stderr = ''): string {
  const combined = `${stdout || ''}\n${stderr || ''}`;
  const lines = combined
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l.startsWith('{') && l.includes('"text"'));
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const parsed = JSON.parse(lines[i]);
      if (typeof parsed?.text === 'string') return normalizeThaiAsrText(parsed.text);
    } catch {
      // Try earlier JSON line
    }
  }
  return '';
}

function isDisallowedDownloadHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return true;
  if (/^(?:127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host)) return true;
  if (/^172\.(?:1[6-9]|2\d|3[01])\./.test(host)) return true;
  if (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) return true;
  return false;
}

/**
 * Download an HTTPS artifact while following at most 5 HTTPS-only redirects (GitHub Releases and HuggingFace
 * both redirect to CDN blobs), streaming to disk while computing and verifying SHA-256.
 */
export async function downloadSha256Verified(
  input: {
    url: string;
    sha256: string;
    maxBytes: number;
    destPath: string;
    signal?: AbortSignal;
    onProgress?: (percent: number, receivedBytes: number, totalBytes: number) => void;
    allowTestHosts?: boolean;
  },
  fetcher: typeof fetch = fetch,
): Promise<string> {
  if (!/^[a-f0-9]{64}$/i.test(input.sha256)) throw new Error('WHISPER_CHECKSUM_FAILED');
  let currentUrl = input.url;
  let response: Response | undefined;
  const timeout = AbortSignal.timeout(20 * 60_000);
  const combinedSignal = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout;

  for (let hop = 0; hop <= MAX_DOWNLOAD_REDIRECTS; hop++) {
    let parsed: URL;
    try {
      parsed = new URL(currentUrl);
    } catch {
      throw new Error('WHISPER_DOWNLOAD_FAILED');
    }
    if (parsed.protocol !== 'https:' && !(input.allowTestHosts && parsed.protocol === 'http:')) {
      throw new Error('WHISPER_DOWNLOAD_FAILED');
    }
    if (parsed.username || parsed.password) throw new Error('WHISPER_DOWNLOAD_FAILED');
    if (!input.allowTestHosts && isDisallowedDownloadHost(parsed.hostname)) throw new Error('WHISPER_DOWNLOAD_FAILED');

    try {
      // Ask for the bytes as stored: pinned sizes and SHA-256 are of the plain file, and a compressed body's
      // Content-Length (e.g. raw.githubusercontent.com gzips small .py files) is not the file's size.
      response = await fetcher(parsed.toString(), {
        redirect: 'manual',
        signal: combinedSignal,
        headers: { 'accept-encoding': 'identity' },
      });
    } catch {
      throw new Error(input.signal?.aborted ? 'CANCELLED' : 'WHISPER_DOWNLOAD_FAILED');
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      await response.body?.cancel().catch(() => {});
      if (!location || hop === MAX_DOWNLOAD_REDIRECTS) throw new Error('WHISPER_DOWNLOAD_FAILED');
      currentUrl = new URL(location, parsed).toString();
      continue;
    }
    break;
  }

  if (!response || !response.ok || !response.body) throw new Error('WHISPER_DOWNLOAD_FAILED');
  // A server that compresses anyway sends the compressed length: fetch hands over the plain bytes, so that length
  // is neither the size to check nor the progress total. maxBytes still holds on the bytes received below.
  const encoded = (response.headers.get('content-encoding') || 'identity').toLowerCase() !== 'identity';
  const totalBytes = encoded ? 0 : Number(response.headers.get('content-length')) || 0;
  if (totalBytes > input.maxBytes) {
    await response.body.cancel().catch(() => {});
    throw new Error('WHISPER_DOWNLOAD_FAILED');
  }

  const hash = createHash('sha256');
  const out = createWriteStream(input.destPath, { mode: 0o600 });
  let received = 0;
  let lastPercent = -1;
  try {
    const reader = response.body.getReader();
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      received += part.value.length;
      if (received > input.maxBytes) throw new Error('WHISPER_DOWNLOAD_FAILED');
      hash.update(part.value);
      if (!out.write(part.value)) {
        await new Promise<void>(resolveDrain => out.once('drain', () => resolveDrain()));
      }
      const percent = totalBytes > 0 ? Math.min(99, Math.floor((received / totalBytes) * 100)) : 0;
      if (percent !== lastPercent) {
        lastPercent = percent;
        input.onProgress?.(percent, received, totalBytes);
      }
    }
    await new Promise<void>((resolveEnd, rejectEnd) => out.end((err?: Error | null) => (err ? rejectEnd(err) : resolveEnd())));
  } catch (err) {
    out.destroy();
    await rm(input.destPath, { force: true }).catch(() => {});
    if (input.signal?.aborted) throw new Error('CANCELLED');
    if (err instanceof Error && (err.message === 'WHISPER_DOWNLOAD_FAILED' || err.message === 'CANCELLED')) throw err;
    throw new Error('WHISPER_DOWNLOAD_FAILED');
  }

  const digest = hash.digest('hex');
  if (!received || digest !== input.sha256.toLowerCase()) {
    await rm(input.destPath, { force: true }).catch(() => {});
    throw new Error('WHISPER_CHECKSUM_FAILED');
  }
  input.onProgress?.(100, received, totalBytes || received);
  return digest;
}

/**
 * Extract ONLY whitelisted whisper-cli runtime binaries/DLLs from a verified official Windows ZIP archive.
 * Rejects path traversal (".."), absolute entries, symlinks, and missing whisper-cli.exe.
 */
export async function extractWhisperWindowsZip(zipBytes: Buffer, destDir: string): Promise<string> {
  const zip = await JSZip.loadAsync(zipBytes);
  await mkdir(destDir, { recursive: true, mode: 0o700 });
  const extracted = new Set<string>();
  let totalUncompressed = 0;

  for (const [entryName, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    // JSZip strips leading "../" into entryName while preserving the raw archive path on `unsafeOriginalName`.
    const rawName = String((entry as { unsafeOriginalName?: string }).unsafeOriginalName || entryName).replace(/\\/g, '/');
    const normalized = entryName.replace(/\\/g, '/');
    if (
      rawName.startsWith('/') ||
      rawName.includes('..') ||
      rawName.includes('\0') ||
      /^[a-z]:/i.test(rawName) ||
      normalized.startsWith('/') ||
      normalized.includes('..') ||
      normalized.includes('\0') ||
      /^[a-z]:/i.test(normalized)
    ) {
      throw new Error('WHISPER_INSTALL_FAILED');
    }
    const base = basename(normalized);
    if (!ALLOWED_WIN_ZIP_FILE.test(base)) continue;
    // Only allow files at archive root or directly inside Release/ (exact official ggml-org/whisper.cpp ZIP layout).
    if (normalized !== base && normalized !== `Release/${base}`) continue;
    const data = await entry.async('nodebuffer');
    totalUncompressed += data.length;
    if (totalUncompressed > 80 * 1024 * 1024) throw new Error('WHISPER_INSTALL_FAILED');
    const outPath = join(destDir, base);
    const handle = await open(outPath, 'wx', 0o700);
    try {
      await handle.writeFile(data);
    } finally {
      await handle.close();
    }
    extracted.add(base.toLowerCase());
  }

  if (!extracted.has('whisper-cli.exe')) throw new Error('WHISPER_INSTALL_FAILED');
  return join(destDir, 'whisper-cli.exe');
}

function tarExecutable(platform: NodeJS.Platform): string {
  if (platform === 'win32') {
    const sysRoot = process.env.SystemRoot || 'C:\\Windows';
    const sysTar = join(sysRoot, 'System32', 'tar.exe');
    return existsSync(sysTar) ? sysTar : 'tar.exe';
  }
  return existsSync('/usr/bin/tar') ? '/usr/bin/tar' : 'tar';
}

/** Validate raw tar member names and select ONLY the whitelisted sherpa-onnx-offline executable + runtime shared libs. */
export function selectWhitelistedSherpaMembers(
  entries: string[],
  platform: NodeJS.Platform = process.platform,
): { member: string; subdir: 'bin' | 'lib'; base: string }[] {
  const selected: { member: string; subdir: 'bin' | 'lib'; base: string }[] = [];
  const expectedExe = platform === 'win32' ? 'sherpa-onnx-offline.exe' : 'sherpa-onnx-offline';
  let foundExe = false;

  for (const raw of entries) {
    const clean = raw.replace(/\r$/, '');
    if (!clean || clean.endsWith('/')) continue;
    const normalized = clean.replace(/\\/g, '/');
    if (normalized.startsWith('/') || normalized.includes('..') || normalized.includes('\0') || /^[a-z]:/i.test(normalized)) {
      throw new Error('WHISPER_INSTALL_FAILED');
    }
    const parts = normalized.split('/');
    // Expected official layout: <top-folder>/<bin|lib>/<filename>
    if (parts.length !== 3) continue;
    const [, subdir, base] = parts;
    if (subdir === 'bin' && ALLOWED_SHERPA_BIN_FILE.test(base)) {
      if (base.toLowerCase() === expectedExe) foundExe = true;
      selected.push({ member: clean, subdir: 'bin', base });
    } else if (subdir === 'lib' && ALLOWED_SHERPA_LIB_FILE.test(base)) {
      selected.push({ member: clean, subdir: 'lib', base });
    }
  }

  if (!foundExe) throw new Error('WHISPER_INSTALL_FAILED');
  return selected;
}

/**
 * Safely inspect and extract ONLY `bin/sherpa-onnx-offline[.exe]` + required ONNX/sherpa shared libraries from a
 * SHA-256 verified official `k2-fsa/sherpa-onnx` `.tar.bz2` release archive using the OS native `tar` binary.
 */
export async function extractSherpaOnnxTarBz2(
  archivePath: string,
  destDir: string,
  options: { platform?: NodeJS.Platform; signal?: AbortSignal; runner?: typeof boundedCommand } = {},
): Promise<string> {
  const platform = options.platform ?? process.platform;
  const runner = options.runner ?? boundedCommand;
  const tar = tarExecutable(platform);
  const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(SystemRoot|WINDIR|TEMP|TMP|PATH|LANG)$/i.test(k)));

  const listRes = await runner(tar, ['-tjf', archivePath], {
    cwd: dirname(archivePath),
    signal: options.signal,
    timeout: 60_000,
    limit: 512_000,
    env: cleanEnv,
  });
  if (listRes.code !== 0) throw new Error('WHISPER_INSTALL_FAILED');

  const picked = selectWhitelistedSherpaMembers(String(listRes.output || '').split(/\r?\n/), platform);
  const extractTemp = await mkdtemp(join(dirname(archivePath), 'sherpa-unpack-'));
  try {
    const extractRes = await runner(tar, ['-xjf', archivePath, '-C', extractTemp, ...picked.map(p => p.member)], {
      cwd: dirname(archivePath),
      signal: options.signal,
      timeout: 120_000,
      limit: 64_000,
      env: cleanEnv,
    });
    if (extractRes.code !== 0) throw new Error('WHISPER_INSTALL_FAILED');

    const binDest = join(destDir, 'bin');
    const libDest = join(destDir, 'lib');
    await mkdir(binDest, { recursive: true, mode: 0o700 });
    await mkdir(libDest, { recursive: true, mode: 0o700 });

    for (const item of picked) {
      const srcPath = join(extractTemp, ...item.member.split('/'));
      const info = await lstat(srcPath);
      // Skip symlinks (official macOS/Linux archives include regular .dylib/.so files alongside optional version symlinks);
      // copy only verified regular files cleanly.
      if (!info.isFile() || info.isSymbolicLink()) continue;
      const targetPath = join(item.subdir === 'bin' ? binDest : libDest, item.base);
      await copyFile(srcPath, targetPath);
      if (platform !== 'win32') await chmod(targetPath, 0o755).catch(() => {});
    }

    const exePath = join(binDest, platform === 'win32' ? 'sherpa-onnx-offline.exe' : 'sherpa-onnx-offline');
    if (!existsSync(exePath)) throw new Error('WHISPER_INSTALL_FAILED');
    return exePath;
  } finally {
    await rm(extractTemp, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }).catch(() => {});
  }
}

/** Validate a single 16 kHz mono 16-bit PCM WAV chunk (up to ~128 seconds). */
export function validateLocalWavChunk(value: Uint8Array): Buffer {
  const b = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (
    b.length < 46 ||
    b.length > MAX_LOCAL_WAV_CHUNK_BYTES ||
    b.toString('ascii', 0, 4) !== 'RIFF' ||
    b.toString('ascii', 8, 12) !== 'WAVE' ||
    b.toString('ascii', 12, 16) !== 'fmt ' ||
    b.readUInt32LE(16) !== 16 ||
    b.readUInt16LE(20) !== 1 ||
    b.readUInt16LE(22) !== 1 ||
    b.readUInt32LE(24) !== 16000 ||
    b.readUInt32LE(28) !== 32000 ||
    b.readUInt16LE(32) !== 2 ||
    b.readUInt16LE(34) !== 16 ||
    b.toString('ascii', 36, 40) !== 'data' ||
    b.readUInt32LE(40) !== b.length - 44 ||
    b.readUInt32LE(4) !== b.length - 8 ||
    b.length % 2
  ) {
    throw new Error('AUDIO_FORMAT_INVALID');
  }
  return b;
}

/** Build a standard 44-byte RIFF PCM header around raw 16 kHz mono 16-bit little-endian samples. */
export function buildPcm16kWav(pcmData: Buffer): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcmData.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(32000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcmData.length, 40);
  return Buffer.concat([header, pcmData]);
}

/**
 * Split a raw 16 kHz mono 16-bit PCM WAV file into bounded chunks for chunk-by-chunk local transcription.
 * Returns null if the WAV uses a different sample rate, bit depth, or channel layout (caller decodes via AudioContext).
 */
export function splitPcm16kWavToChunks(wav: Buffer, chunkSeconds = DEFAULT_LOCAL_CHUNK_SECONDS): Buffer[] | null {
  if (wav.length < 46 || wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') return null;
  let offset = 12;
  let fmtOk = false;
  let pcmSlice: Buffer | null = null;
  while (offset + 8 <= wav.length) {
    const id = wav.toString('ascii', offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;
    const bodyEnd = bodyStart + size;
    if (bodyEnd > wav.length) return null;
    if (id === 'fmt ') {
      if (size < 16) return null;
      const audioFormat = wav.readUInt16LE(bodyStart);
      const channels = wav.readUInt16LE(bodyStart + 2);
      const sampleRate = wav.readUInt32LE(bodyStart + 4);
      const bitsPerSample = wav.readUInt16LE(bodyStart + 14);
      fmtOk = audioFormat === 1 && channels === 1 && sampleRate === 16000 && bitsPerSample === 16;
    } else if (id === 'data') {
      pcmSlice = wav.subarray(bodyStart, bodyEnd);
      break;
    }
    offset = bodyEnd + (size % 2);
  }
  if (!fmtOk || !pcmSlice || pcmSlice.length < 2 || pcmSlice.length % 2 !== 0) return null;
  const bytesPerChunk = Math.max(32000, Math.min(125, chunkSeconds) * 32000);
  const chunks: Buffer[] = [];
  for (let pos = 0; pos < pcmSlice.length; pos += bytesPerChunk) {
    chunks.push(buildPcm16kWav(pcmSlice.subarray(pos, Math.min(pcmSlice.length, pos + bytesPerChunk))));
    if (chunks.length > MAX_LOCAL_WAV_CHUNKS) throw new Error('AUDIO_TOO_LARGE');
  }
  return chunks.length ? chunks : null;
}

export function formatChunkTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return hours > 0 ? `${hours}:${p(mins)}:${p(secs)}` : `${p(mins)}:${p(secs)}`;
}

/** Stitch multi-chunk ASR output with clean timestamps when more than one chunk produced text. */
export function stitchWhisperChunks(parts: string[], chunkSeconds = DEFAULT_LOCAL_CHUNK_SECONDS): string {
  const nonEmpty = parts.map((text, index) => ({ text: text.trim(), index })).filter(entry => entry.text.length > 0);
  if (!nonEmpty.length) return '';
  if (parts.length <= 1) return nonEmpty[0].text.slice(0, MAX_TRANSCRIPT_CHARS);
  return nonEmpty
    .map(entry => `[${formatChunkTimestamp(entry.index * chunkSeconds)}]\n${entry.text}`)
    .join('\n\n')
    .slice(0, MAX_TRANSCRIPT_CHARS);
}

async function fileSha256(filePath: string, signal?: AbortSignal): Promise<string> {
  const info = await lstat(filePath);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) throw new Error('WHISPER_INSTALL_FAILED');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) {
    signal?.throwIfAborted();
    hash.update(chunk);
  }
  return hash.digest('hex');
}

function optimalCpuThreads(): number {
  const logical = cpus().length;
  const physicalEstimate = logical >= 4 ? Math.floor(logical / 2) : logical;
  return Math.max(2, Math.min(8, physicalEstimate));
}

export type LocalWhisperDeps = {
  platform?: NodeJS.Platform;
  arch?: string;
  fetcher?: typeof fetch;
  runner?: typeof boundedCommand;
  extractSherpa?: typeof extractSherpaOnnxTarBz2;
  detectSystemCli?: (platform?: NodeJS.Platform) => string | null;
  allowTestHosts?: boolean;
  installVisaiPython?: typeof installVisaiPython;
  visaiWorker?: (command: { python: string; args: string[]; env?: Record<string, string> }) => Pick<VisaiWorker, 'read' | 'stop'>;
  fitsVisai?: () => boolean;
};

/**
 * Manages offline local meeting transcription inside appData:
 * - Default engine: VISAI OpenSpeech, beam 4 (ONNX via VISAI's runtime in a private Python), on machines with 12 GB+
 * - Otherwise Typhoon ASR Real-Time; existing installations and explicit selections keep Typhoon or Whisper.
 * - Multilingual option: Whisper Large-v3 Turbo (GGML via whisper.cpp with Flash Attention `-fa` and greedy `-bo 1 -bs 1`)
 * - Every runtime archive and model weight is SHA-256 verified before activation
 */
export class LocalWhisperManager {
  private installController?: AbortController;
  private currentProgress?: LocalWhisperProgress;
  private verifiedRuntimeKey = '';
  /** VISAI keeps its model loaded between pieces (visai.ts); one runner per installed model and thread count. */
  private visai?: { key: string; worker: Pick<VisaiWorker, 'read' | 'stop'> };

  constructor(
    private root: string,
    private policy: () => Policy,
    private deps: LocalWhisperDeps = {},
  ) {}

  private platform(): NodeJS.Platform {
    return this.deps.platform ?? process.platform;
  }

  private arch(): string {
    return this.deps.arch ?? process.arch;
  }

  private platformKey(): string {
    return `${this.platform()}-${this.arch()}`;
  }

  private sherpaRuntimeDir(): string {
    return join(this.root, 'runtime-sherpa');
  }

  private whisperRuntimeDir(): string {
    return join(this.root, 'runtime');
  }

  private modelsDir(): string {
    return join(this.root, 'models');
  }

  private modelDirFor(modelId: LocalWhisperModelId): string {
    return LOCAL_WHISPER_MODELS[modelId].engine === 'whisper-cpp' ? this.modelsDir() : join(this.modelsDir(), modelId);
  }

  private manifestPath(): string {
    return join(this.root, 'manifest.json');
  }

  private bundledSherpaBinaryPath(): string {
    return join(this.sherpaRuntimeDir(), 'bin', this.platform() === 'win32' ? 'sherpa-onnx-offline.exe' : 'sherpa-onnx-offline');
  }

  private bundledWhisperBinaryPath(): string {
    return join(this.whisperRuntimeDir(), this.platform() === 'win32' ? 'whisper-cli.exe' : 'whisper-cli');
  }

  private async readManifest(): Promise<InstallManifest | null> {
    try {
      const raw = await readFile(this.manifestPath(), 'utf8');
      const parsed = JSON.parse(raw);
      if ((parsed?.schemaVersion === 1 || parsed?.schemaVersion === 2) && isLocalWhisperModelId(parsed.modelId)) {
        return parsed as InstallManifest;
      }
    } catch {
      // Not installed yet (or retired legacy model id such as small-q5_1)
    }
    return null;
  }

  private resolveRuntimeForEngine(engine: LocalAsrEngine): {
    supported: boolean;
    runtimeInstalled: boolean;
    runtimeSource: 'bundled-download' | 'system' | 'policy' | 'none';
    binaryPath?: string;
    cwd?: string;
    downloadSpec?: LocalWhisperRuntimeSpec;
    platformNote?: string;
  } {
    const key = this.platformKey();
    if (engine === 'visai-onnx') {
      const binaryPath = installedVisaiPython(this.root, this.platform());
      return {
        supported: visaiSupported(this.platform(), this.arch()),
        runtimeInstalled: Boolean(binaryPath),
        runtimeSource: binaryPath ? 'bundled-download' : 'none',
        binaryPath,
      };
    }
    if (engine === 'sherpa-onnx') {
      const spec = SHERPA_ONNX_RUNTIMES[key];
      if (spec) {
        const bin = this.bundledSherpaBinaryPath();
        const installed = existsSync(bin);
        return {
          supported: true,
          runtimeInstalled: installed,
          runtimeSource: installed ? 'bundled-download' : 'none',
          binaryPath: installed ? bin : undefined,
          cwd: installed ? dirname(bin) : undefined,
          downloadSpec: spec,
        };
      }
      return {
        supported: false,
        runtimeInstalled: false,
        runtimeSource: 'none',
        platformNote:
          'Typhoon ASR ออฟไลน์รองรับ Windows x64, macOS และ Linux x64 (เครื่องรุ่นนี้สามารถใช้ Whisper หรือ Antigravity / Gemini API แทนได้)',
      };
    }

    const spec = LOCAL_WHISPER_RUNTIMES[key];
    if (spec) {
      const bin = this.bundledWhisperBinaryPath();
      const installed = existsSync(bin);
      return {
        supported: true,
        runtimeInstalled: installed,
        runtimeSource: installed ? 'bundled-download' : 'none',
        binaryPath: installed ? bin : undefined,
        cwd: installed ? this.whisperRuntimeDir() : undefined,
        downloadSpec: spec,
      };
    }
    const systemCli = (this.deps.detectSystemCli ?? detectSystemWhisperCli)(this.platform());
    if (systemCli) {
      return {
        supported: true,
        runtimeInstalled: true,
        runtimeSource: 'system',
        binaryPath: systemCli,
        cwd: this.root,
      };
    }
    return {
      supported: false,
      runtimeInstalled: false,
      runtimeSource: 'none',
      platformNote:
        this.platform() === 'darwin'
          ? 'บน macOS แนะนำเลือก Typhoon ASR Real-Time (ติดตั้งได้ใน 1 คลิก) หรือหากต้องการใช้ Whisper ให้ติดตั้ง whisper-cpp ผ่าน Homebrew (brew install whisper-cpp)'
          : 'เครื่องรุ่นนี้ยังไม่รองรับตัวติดตั้ง Whisper อัตโนมัติ (สามารถเลือก Typhoon ASR หรือใช้ Antigravity / Gemini API แทนได้)',
    };
  }

  /** VISAI holds ~4 GB while it reads, so it is offered only on computers with enough memory (VISAI_MIN_MEMORY). */
  private visaiFits(): boolean {
    return (this.deps.fitsVisai ?? visaiFitsMemory)();
  }

  /** Whether this computer can install and run the model: its engine runs here and, for VISAI, there is enough memory. */
  private modelUsable(modelId: LocalWhisperModelId): boolean {
    const engine = LOCAL_WHISPER_MODELS[modelId].engine;
    return this.resolveRuntimeForEngine(engine).supported && (engine !== 'visai-onnx' || this.visaiFits());
  }

  private defaultModelForPlatform(): LocalWhisperModelId {
    if (this.modelUsable(DEFAULT_LOCAL_ASR_MODEL)) return DEFAULT_LOCAL_ASR_MODEL;
    if (this.resolveRuntimeForEngine('sherpa-onnx').supported) return 'typhoon-asr-realtime';
    return 'large-v3-turbo-q5_0';
  }

  private isModelPresent(modelId: LocalWhisperModelId): boolean {
    const spec = LOCAL_WHISPER_MODELS[modelId];
    const dir = this.modelDirFor(modelId);
    return spec.files.every(f => existsSync(join(dir, f.fileName)));
  }

  async status(): Promise<LocalWhisperStatus> {
    const enabled = this.policy().features.localWhisper !== false;
    const manifest = await this.readManifest();
    const activeModelId: LocalWhisperModelId = manifest?.modelId || this.defaultModelForPlatform();
    const modelSpec = LOCAL_WHISPER_MODELS[activeModelId];
    const rt = this.resolveRuntimeForEngine(modelSpec.engine);
    const modelInstalled = Boolean(manifest && this.isModelPresent(activeModelId));
    const installed = enabled && rt.runtimeInstalled && modelInstalled;

    const recommendedId = this.defaultModelForPlatform();
    const availableModels = (Object.values(LOCAL_WHISPER_MODELS) as LocalWhisperModelSpec[]).map(m => {
      const engineRt = this.resolveRuntimeForEngine(m.engine);
      return {
        id: m.id,
        label: m.label,
        name: m.shortLabel,
        sizeMb: m.sizeMb + (engineRt.downloadSpec?.sizeMb || 0),
        recommended: m.id === recommendedId,
        supported: this.modelUsable(m.id),
      };
    });
    const anySupported = availableModels.some(m => m.supported);
    const visaiNeedsMemory = this.resolveRuntimeForEngine('visai-onnx').supported && !this.visaiFits();
    const engineNote =
      (!anySupported ? rt.platformNote : undefined) ||
      availableModels
        .map(m => this.resolveRuntimeForEngine(LOCAL_WHISPER_MODELS[m.id].engine))
        .find(engineRt => !engineRt.supported && engineRt.platformNote)?.platformNote;
    // The memory note adds to an engine's note (e.g. Homebrew for Whisper on macOS) instead of hiding it.
    const memoryNote = visaiNeedsMemory ? 'VISAI OpenSpeech ใช้กับเครื่องที่มี RAM 12 GB ขึ้นไป เครื่องนี้จึงใช้ Typhoon ASR' : undefined;
    const platformNote = [engineNote, memoryNote].filter(Boolean).join(' ') || undefined;

    return {
      enabled,
      supported: anySupported,
      installed,
      runtimeInstalled: rt.runtimeInstalled,
      runtimeSource: rt.runtimeSource,
      modelInstalled,
      modelId: activeModelId,
      modelLabel: modelSpec.label,
      engine: modelSpec.engine,
      installing: Boolean(this.installController),
      ...(this.currentProgress ? { progress: this.currentProgress } : {}),
      ...(platformNote ? { platformNote } : {}),
      availableModels,
    };
  }

  cancelInstall() {
    this.installController?.abort();
  }

  /** Lets go of a loaded model (VISAI) now instead of after its idle time, e.g. when the app quits. */
  close() {
    this.visai?.worker.stop();
    this.visai = undefined;
  }

  async install(
    modelId: LocalWhisperModelId = this.defaultModelForPlatform(),
    onProgress?: (progress: LocalWhisperProgress) => void,
  ): Promise<LocalWhisperStatus> {
    if (this.policy().features.localWhisper === false) throw new Error('WHISPER_DISABLED');
    if (this.policy().network?.proxyUrl && !this.deps.allowTestHosts) throw new Error('PROVIDER_PROXY_UNAVAILABLE');
    if (!isLocalWhisperModelId(modelId)) throw new Error('INVALID_INPUT');
    if (this.installController) throw new Error('COMPONENT_BUSY');

    const modelSpec = LOCAL_WHISPER_MODELS[modelId];
    const rt = this.resolveRuntimeForEngine(modelSpec.engine);
    if (!rt.supported) throw new Error('WHISPER_UNSUPPORTED');
    if (modelSpec.engine === 'visai-onnx' && !this.visaiFits()) throw new Error('VISAI_NEEDS_MEMORY');

    const ctl = new AbortController();
    this.installController = ctl;
    let stage = '';

    const report = (p: LocalWhisperProgress) => {
      this.currentProgress = p;
      onProgress?.(p);
    };

    try {
      await mkdir(this.root, { recursive: true, mode: 0o700 });
      const targetModelDir = this.modelDirFor(modelId);
      await mkdir(targetModelDir, { recursive: true, mode: 0o700 });
      stage = await mkdtemp(join(this.root, 'stage-'));

      let runtimeSha256: string | undefined;
      let runtimeSource: 'bundled-download' | 'system' = rt.runtimeSource === 'system' ? 'system' : 'bundled-download';

      if (modelSpec.engine === 'visai-onnx') {
        report({ phase: 'runtime', percent: 0 });
        const python = await (this.deps.installVisaiPython ?? installVisaiPython)(this.root, ctl.signal, this.deps.runner);
        runtimeSha256 = await fileSha256(python, ctl.signal);
      }

      if (rt.downloadSpec) {
        runtimeSource = 'bundled-download';
        const needsRuntime = !rt.runtimeInstalled;
        if (needsRuntime) {
          const archivePath = join(stage, rt.downloadSpec.kind === 'tar.bz2' ? 'runtime.tar.bz2' : 'runtime.zip');
          report({ phase: 'runtime', percent: 0 });
          await downloadSha256Verified(
            {
              url: rt.downloadSpec.url,
              sha256: rt.downloadSpec.sha256,
              maxBytes: rt.downloadSpec.maxBytes,
              destPath: archivePath,
              signal: ctl.signal,
              allowTestHosts: this.deps.allowTestHosts,
              onProgress: percent => report({ phase: 'runtime', percent }),
            },
            this.deps.fetcher ?? fetch,
          );
          report({ phase: 'extracting', percent: 50 });
          const unpackedDir = join(stage, 'runtime-unpacked');
          let extractedBin: string;
          if (modelSpec.engine === 'sherpa-onnx') {
            extractedBin = await (this.deps.extractSherpa ?? extractSherpaOnnxTarBz2)(archivePath, unpackedDir, {
              platform: this.platform(),
              signal: ctl.signal,
              runner: this.deps.runner,
            });
            runtimeSha256 = await fileSha256(extractedBin, ctl.signal);
            await rm(this.sherpaRuntimeDir(), { recursive: true, force: true });
            await rename(unpackedDir, this.sherpaRuntimeDir());
          } else {
            const zipBytes = await readFile(archivePath);
            extractedBin = await extractWhisperWindowsZip(zipBytes, unpackedDir);
            runtimeSha256 = await fileSha256(extractedBin, ctl.signal);
            await rm(this.whisperRuntimeDir(), { recursive: true, force: true });
            await rename(unpackedDir, this.whisperRuntimeDir());
          }
          this.verifiedRuntimeKey = '';
        } else {
          const existingBin = modelSpec.engine === 'sherpa-onnx' ? this.bundledSherpaBinaryPath() : this.bundledWhisperBinaryPath();
          runtimeSha256 = await fileSha256(existingBin, ctl.signal);
        }
      }

      // Download and SHA-256 verify all required model files (single GGML or 4-file Typhoon ONNX bundle).
      const totalFiles = modelSpec.files.length;
      for (let i = 0; i < totalFiles; i++) {
        const fileSpec = modelSpec.files[i];
        const finalPath = join(targetModelDir, fileSpec.fileName);
        let existingValid = false;
        if (existsSync(finalPath)) {
          try {
            existingValid = (await fileSha256(finalPath, ctl.signal)) === fileSpec.sha256;
          } catch {
            existingValid = false;
          }
        }
        if (existingValid) continue;

        const tempPath = join(stage, fileSpec.fileName);
        // Progress follows bytes: files before this one, then this one's share of the whole download.
        const totalBytes = modelSpec.files.reduce((sum, f) => sum + f.maxBytes, 0) || 1;
        const doneBytes = modelSpec.files.slice(0, i).reduce((sum, f) => sum + f.maxBytes, 0);
        const weightStart = Math.floor((doneBytes * 100) / totalBytes);
        const weightSpan = Math.max(1, Math.floor((fileSpec.maxBytes * 100) / totalBytes));
        await mkdir(dirname(tempPath), { recursive: true, mode: 0o700 });
        await mkdir(dirname(finalPath), { recursive: true, mode: 0o700 });
        report({ phase: 'model', percent: weightStart });
        await downloadSha256Verified(
          {
            url: fileSpec.url,
            sha256: fileSpec.sha256,
            maxBytes: fileSpec.maxBytes,
            destPath: tempPath,
            signal: ctl.signal,
            allowTestHosts: this.deps.allowTestHosts,
            onProgress: percent =>
              report({ phase: 'model', percent: Math.min(99, weightStart + Math.floor((percent * weightSpan) / 100)) }),
          },
          this.deps.fetcher ?? fetch,
        );
        await rm(finalPath, { force: true });
        await rename(tempPath, finalPath);
        if (this.platform() !== 'win32') await chmod(finalPath, 0o600).catch(() => {});
      }
      report({ phase: 'model', percent: 100 });

      const manifest: InstallManifest = {
        schemaVersion: 2,
        release:
          modelSpec.engine === 'visai-onnx'
            ? VISAI_MODEL_REVISION
            : modelSpec.engine === 'sherpa-onnx'
              ? SHERPA_ONNX_RELEASE
              : LOCAL_WHISPER_RELEASE,
        platform: this.platformKey(),
        engine: modelSpec.engine,
        runtimeSource,
        ...(runtimeSha256 ? { runtimeSha256 } : {}),
        modelId,
        modelFile: modelSpec.fileName,
        modelSha256: modelSpec.sha256,
        installedAt: new Date().toISOString(),
      };
      const nextManifest = join(stage, 'manifest.json');
      await writeFile(nextManifest, JSON.stringify(manifest, null, 2), { mode: 0o600 });
      ctl.signal.throwIfAborted();
      await rename(nextManifest, this.manifestPath());
      this.verifiedRuntimeKey = '';
      return this.status();
    } finally {
      if (stage) await rm(stage, { recursive: true, force: true }).catch(() => {});
      this.currentProgress = undefined;
      this.installController = undefined;
    }
  }

  async uninstall(): Promise<LocalWhisperStatus> {
    if (this.installController) {
      this.installController.abort();
      throw new Error('COMPONENT_BUSY');
    }
    this.verifiedRuntimeKey = '';
    this.close();
    await rm(this.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
    return this.status();
  }

  private async resolveVerifiedBinaryAndModel(signal?: AbortSignal): Promise<{
    engine: LocalAsrEngine;
    binaryPath: string;
    cwd: string;
    modelDir: string;
    modelSpec: LocalWhisperModelSpec;
  }> {
    if (this.policy().features.localWhisper === false) throw new Error('WHISPER_DISABLED');
    const manifest = await this.readManifest();
    if (!manifest) throw new Error('WHISPER_NOT_INSTALLED');
    const modelSpec = LOCAL_WHISPER_MODELS[manifest.modelId];
    const rt = this.resolveRuntimeForEngine(modelSpec.engine);
    if (!rt.runtimeInstalled || !rt.binaryPath) throw new Error('WHISPER_NOT_INSTALLED');
    const modelDir = this.modelDirFor(manifest.modelId);
    if (!this.isModelPresent(manifest.modelId)) throw new Error('WHISPER_NOT_INSTALLED');

    const checkKey = `${rt.binaryPath}:${manifest.runtimeSha256 || ''}:${modelDir}:${manifest.modelId}`;
    if (this.verifiedRuntimeKey !== checkKey) {
      if (manifest.runtimeSource === 'bundled-download' && manifest.runtimeSha256) {
        const currentBinHash = await fileSha256(rt.binaryPath, signal);
        if (currentBinHash !== manifest.runtimeSha256) throw new Error('WHISPER_CHECKSUM_FAILED');
      }
      for (const f of modelSpec.files) {
        const info = await lstat(join(modelDir, f.fileName));
        if (!info.isFile() || info.isSymbolicLink() || info.size < 16) throw new Error('WHISPER_NOT_INSTALLED');
        if (modelSpec.engine === 'visai-onnx' && (await fileSha256(join(modelDir, f.fileName), signal)) !== f.sha256)
          throw new Error('WHISPER_CHECKSUM_FAILED');
      }
      this.verifiedRuntimeKey = checkKey;
    }

    return {
      engine: modelSpec.engine,
      binaryPath: rt.binaryPath,
      cwd: rt.cwd || this.root,
      modelDir,
      modelSpec,
    };
  }

  /**
   * Transcribe a single validated 16 kHz mono 16-bit PCM WAV chunk (<= 128s) using the installed offline engine.
   * Safe for streaming chunk-by-chunk IPC transcription so long meetings use minimal RAM.
   */
  async transcribeSingleWavChunk(
    wavChunk: Uint8Array,
    options: { language?: 'th' | 'auto'; signal?: AbortSignal; modelId?: LocalWhisperModelId } = {},
  ): Promise<{ text: string; backendLabel: string }> {
    const validated = validateLocalWavChunk(wavChunk);
    const { engine, binaryPath, cwd, modelDir, modelSpec } = await this.resolveVerifiedBinaryAndModel(options.signal);
    if (options.modelId && modelSpec.id !== options.modelId) throw new Error('WHISPER_NOT_INSTALLED');
    const runner = this.deps.runner ?? boundedCommand;

    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const work = await mkdtemp(join(this.root, 'chunk-'));
    try {
      const inputPath = join(work, 'chunk.wav');
      const h = await open(inputPath, 'wx', 0o600);
      try {
        await h.writeFile(validated);
      } finally {
        await h.close();
      }

      const threads = optimalCpuThreads();
      const cleanEnv: Record<string, string> = Object.fromEntries(
        Object.entries(process.env).filter(
          (entry): entry is [string, string] =>
            typeof entry[1] === 'string' && /^(SystemRoot|WINDIR|TEMP|TMP|PATH|LANG|LC_ALL)$/i.test(entry[0]),
        ),
      );

      if (engine === 'visai-onnx') {
        const key = `${binaryPath}:${modelDir}:${threads}`;
        if (this.visai?.key !== key) {
          this.visai?.worker.stop();
          const command = { python: binaryPath, args: visaiArgs(modelDir, threads), env: cleanEnv };
          this.visai = { key, worker: (this.deps.visaiWorker ?? (c => new VisaiWorker(c)))(command) };
        }
        const [text] = await this.visai.worker.read([inputPath], options.signal);
        if (options.signal?.aborted) throw new Error('CANCELLED');
        return { text: normalizeThaiAsrText(text), backendLabel: `${modelSpec.shortLabel} ในเครื่อง` };
      }

      if (engine === 'sherpa-onnx') {
        const libDir = join(this.sherpaRuntimeDir(), 'lib');
        if (this.platform() === 'darwin') cleanEnv.DYLD_LIBRARY_PATH = libDir;
        else if (this.platform() === 'linux') cleanEnv.LD_LIBRARY_PATH = libDir;
        const args = [
          `--encoder=${join(modelDir, 'encoder.int8.onnx')}`,
          `--decoder=${join(modelDir, 'decoder.int8.onnx')}`,
          `--joiner=${join(modelDir, 'joiner.int8.onnx')}`,
          `--tokens=${join(modelDir, 'tokens.txt')}`,
          '--model-type=nemo_transducer',
          `--num-threads=${threads}`,
          inputPath,
        ];
        const res = await runner(binaryPath, args, {
          cwd,
          signal: options.signal,
          timeout: 180_000,
          limit: 512_000,
          env: cleanEnv,
        });
        if (options.signal?.aborted) throw new Error('CANCELLED');
        if (res.code !== 0) throw new Error('AUDIO_TRANSCRIPTION_FAILED');
        const text = parseSherpaOnnxOutput(String(res.output || ''), String(res.stderr || ''));
        return { text, backendLabel: `${modelSpec.shortLabel} ในเครื่อง` };
      }

      // whisper.cpp with Flash Attention (-fa) and greedy single-beam decoding (-bo 1 -bs 1) for 2-3x faster CPU throughput.
      const outputPrefix = join(work, 'out');
      const modelPath = join(modelDir, modelSpec.fileName);
      const lang = options.language || 'th';
      const args = [
        '-m',
        modelPath,
        '-f',
        inputPath,
        '-l',
        lang,
        '-fa',
        '-bo',
        '1',
        '-bs',
        '1',
        '-nt',
        '-otxt',
        '-of',
        outputPrefix,
        '-t',
        String(threads),
      ];
      const res = await runner(binaryPath, args, {
        cwd,
        signal: options.signal,
        timeout: 300_000,
        limit: 120_000,
        env: cleanEnv,
      });
      if (options.signal?.aborted) throw new Error('CANCELLED');
      if (res.code !== 0) throw new Error('AUDIO_TRANSCRIPTION_FAILED');
      const outPath = `${outputPrefix}.txt`;
      const statOut = await lstat(outPath);
      if (!statOut.isFile() || statOut.isSymbolicLink() || statOut.size > 120_000) throw new Error('AUDIO_TRANSCRIPTION_FAILED');
      const text = (await readFile(outPath, 'utf8')).trim();
      return { text, backendLabel: `${modelSpec.shortLabel} ในเครื่อง` };
    } catch (err) {
      if (options.signal?.aborted) throw new Error('CANCELLED');
      if (err instanceof Error && /^(CANCELLED|WHISPER_|AUDIO_)/.test(err.message)) throw err;
      throw new Error('AUDIO_TRANSCRIPTION_FAILED');
    } finally {
      await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
    }
  }

  /** Transcribe an array of validated 16 kHz mono WAV chunks sequentially with progress updates. */
  async transcribeWavChunks(
    chunks: Uint8Array[],
    options: {
      language?: 'th' | 'auto';
      chunkSeconds?: number;
      signal?: AbortSignal;
      onProgress?: (progress: LocalWhisperProgress) => void;
    } = {},
  ): Promise<{ transcript: string; backendLabel: string; charCount: number }> {
    if (!chunks.length || chunks.length > MAX_LOCAL_WAV_CHUNKS) throw new Error('AUDIO_FORMAT_INVALID');
    const texts: string[] = [];
    let backendLabel = 'Typhoon ASR ในเครื่อง';
    for (let i = 0; i < chunks.length; i++) {
      options.signal?.throwIfAborted();
      options.onProgress?.({
        phase: 'transcribing',
        chunk: i + 1,
        totalChunks: chunks.length,
        percent: Math.round((i / chunks.length) * 100),
      });
      const res = await this.transcribeSingleWavChunk(chunks[i], {
        language: options.language,
        signal: options.signal,
      });
      backendLabel = res.backendLabel;
      texts.push(res.text);
    }
    options.onProgress?.({
      phase: 'transcribing',
      chunk: chunks.length,
      totalChunks: chunks.length,
      percent: 100,
    });
    const transcript = stitchWhisperChunks(texts, options.chunkSeconds ?? DEFAULT_LOCAL_CHUNK_SECONDS);
    if (!transcript) throw new Error('AUDIO_TRANSCRIPTION_FAILED');
    return { transcript, backendLabel, charCount: transcript.length };
  }
}
