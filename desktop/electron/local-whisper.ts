import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { chmod, lstat, mkdir, mkdtemp, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { basename, join } from 'node:path';
import JSZip from 'jszip';
import { boundedCommand } from '../../src/utils/bounded-command.js';
import type { Policy } from './policy';

/** Pinned official ggml-org/whisper.cpp release tag and verified SHA-256 digests. */
export const LOCAL_WHISPER_RELEASE = 'b5907';

export type LocalWhisperModelId = 'large-v3-turbo-q5_0' | 'small-q5_1';

export type LocalWhisperModelSpec = {
  id: LocalWhisperModelId;
  fileName: string;
  url: string;
  sha256: string;
  sizeMb: number;
  maxBytes: number;
  label: string;
  recommended?: boolean;
};

export const LOCAL_WHISPER_MODELS: Record<LocalWhisperModelId, LocalWhisperModelSpec> = {
  'large-v3-turbo-q5_0': {
    id: 'large-v3-turbo-q5_0',
    fileName: 'ggml-large-v3-turbo-q5_0.bin',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin',
    sha256: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2',
    sizeMb: 547,
    maxBytes: 650 * 1024 * 1024,
    label: 'Large-v3 Turbo (แม่นยำภาษาไทยสูง · 547 MB)',
    recommended: true,
  },
  'small-q5_1': {
    id: 'small-q5_1',
    fileName: 'ggml-small-q5_1.bin',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin',
    sha256: 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb',
    sizeMb: 181,
    maxBytes: 250 * 1024 * 1024,
    label: 'Small (เบาและเร็วกว่า · 181 MB)',
  },
};

export type LocalWhisperRuntimeSpec = {
  kind: 'zip';
  url: string;
  sha256: string;
  maxBytes: number;
  sizeMb: number;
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

export type LocalWhisperProgress = {
  phase: 'runtime' | 'extracting' | 'model' | 'transcribing';
  percent: number;
  detail?: string;
  chunk?: number;
  totalChunks?: number;
};

export type LocalWhisperStatus = {
  enabled: boolean;
  supported: boolean;
  installed: boolean;
  runtimeInstalled: boolean;
  runtimeSource: 'bundled-download' | 'system' | 'policy' | 'none';
  modelInstalled: boolean;
  modelId: LocalWhisperModelId;
  modelLabel: string;
  installing: boolean;
  progress?: LocalWhisperProgress;
  platformNote?: string;
  availableModels: { id: LocalWhisperModelId; label: string; sizeMb: number; recommended?: boolean }[];
};

type InstallManifest = {
  schemaVersion: 1;
  release: string;
  platform: string;
  runtimeSource: 'bundled-download' | 'system' | 'policy';
  runtimeSha256?: string;
  modelId: LocalWhisperModelId;
  modelFile: string;
  modelSha256: string;
  installedAt: string;
};

const ALLOWED_WIN_ZIP_FILE = /^(?:whisper-cli\.exe|whisper\.dll|ggml(?:-[a-z0-9_]+)*\.dll)$/i;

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
      response = await fetcher(parsed.toString(), { redirect: 'manual', signal: combinedSignal });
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
  const totalBytes = Number(response.headers.get('content-length')) || 0;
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

/** Stitch multi-chunk Whisper output with clean timestamps when more than one chunk produced text. */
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

export type LocalWhisperDeps = {
  platform?: NodeJS.Platform;
  arch?: string;
  fetcher?: typeof fetch;
  runner?: typeof boundedCommand;
  detectSystemCli?: (platform?: NodeJS.Platform) => string | null;
  allowTestHosts?: boolean;
};

/**
 * Manages the offline local Whisper (whisper.cpp) meeting transcriber:
 * - SHA-256 verified binary & GGML model installation inside appData
 * - Zero-ffmpeg chunked 16 kHz mono WAV transcription (works with Claude, Antigravity, Ollama, and every AI)
 * - Clean cancellation, uninstall, and integrity verification
 */
export class LocalWhisperManager {
  private installController?: AbortController;
  private currentProgress?: LocalWhisperProgress;
  private verifiedRuntimeKey = '';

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

  private runtimeDir(): string {
    return join(this.root, 'runtime');
  }

  private modelsDir(): string {
    return join(this.root, 'models');
  }

  private manifestPath(): string {
    return join(this.root, 'manifest.json');
  }

  private bundledBinaryPath(): string {
    return join(this.runtimeDir(), this.platform() === 'win32' ? 'whisper-cli.exe' : 'whisper-cli');
  }

  private async readManifest(): Promise<InstallManifest | null> {
    try {
      const raw = await readFile(this.manifestPath(), 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed?.schemaVersion === 1 && isLocalWhisperModelId(parsed.modelId)) return parsed as InstallManifest;
    } catch {
      // Not installed yet
    }
    return null;
  }

  private resolveRuntime(): {
    supported: boolean;
    runtimeInstalled: boolean;
    runtimeSource: 'bundled-download' | 'system' | 'policy' | 'none';
    binaryPath?: string;
    cwd?: string;
    downloadSpec?: LocalWhisperRuntimeSpec;
    platformNote?: string;
  } {
    const key = this.platformKey();
    const spec = LOCAL_WHISPER_RUNTIMES[key];
    if (spec) {
      const bin = this.bundledBinaryPath();
      const installed = existsSync(bin);
      return {
        supported: true,
        runtimeInstalled: installed,
        runtimeSource: installed ? 'bundled-download' : 'none',
        binaryPath: installed ? bin : undefined,
        cwd: installed ? this.runtimeDir() : undefined,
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
          ? 'บน macOS ให้ติดตั้ง whisper-cpp ผ่าน Homebrew (brew install whisper-cpp) แล้วกดติดตั้งโมเดลที่นี่ หรือใช้ Antigravity / Gemini API ได้ทันที'
          : 'เครื่องรุ่นนี้ยังไม่รองรับตัวติดตั้ง Whisper อัตโนมัติ (สามารถติดตั้ง whisper-cli ในระบบ หรือใช้ Antigravity / Gemini API แทนได้)',
    };
  }

  async status(): Promise<LocalWhisperStatus> {
    const enabled = this.policy().features.localWhisper !== false;
    const rt = this.resolveRuntime();
    const manifest = await this.readManifest();
    const modelId: LocalWhisperModelId = manifest?.modelId || 'large-v3-turbo-q5_0';
    const modelSpec = LOCAL_WHISPER_MODELS[modelId];
    const modelPath = join(this.modelsDir(), modelSpec.fileName);
    const modelInstalled = Boolean(manifest && existsSync(modelPath));
    const installed = enabled && rt.runtimeInstalled && modelInstalled;

    return {
      enabled,
      supported: rt.supported,
      installed,
      runtimeInstalled: rt.runtimeInstalled,
      runtimeSource: rt.runtimeSource,
      modelInstalled,
      modelId,
      modelLabel: modelSpec.label,
      installing: Boolean(this.installController),
      ...(this.currentProgress ? { progress: this.currentProgress } : {}),
      ...(rt.platformNote ? { platformNote: rt.platformNote } : {}),
      availableModels: (Object.values(LOCAL_WHISPER_MODELS) as LocalWhisperModelSpec[]).map(m => ({
        id: m.id,
        label: m.label,
        sizeMb: m.sizeMb,
        recommended: m.recommended,
      })),
    };
  }

  cancelInstall() {
    this.installController?.abort();
  }

  async install(
    modelId: LocalWhisperModelId = 'large-v3-turbo-q5_0',
    onProgress?: (progress: LocalWhisperProgress) => void,
  ): Promise<LocalWhisperStatus> {
    if (this.policy().features.localWhisper === false) throw new Error('WHISPER_DISABLED');
    if (this.policy().network?.proxyUrl && !this.deps.allowTestHosts) throw new Error('PROVIDER_PROXY_UNAVAILABLE');
    if (!isLocalWhisperModelId(modelId)) throw new Error('INVALID_INPUT');
    if (this.installController) throw new Error('COMPONENT_BUSY');

    const rt = this.resolveRuntime();
    if (!rt.supported) throw new Error('WHISPER_UNSUPPORTED');

    const modelSpec = LOCAL_WHISPER_MODELS[modelId];
    const ctl = new AbortController();
    this.installController = ctl;
    let stage = '';

    const report = (p: LocalWhisperProgress) => {
      this.currentProgress = p;
      onProgress?.(p);
    };

    try {
      await mkdir(this.root, { recursive: true, mode: 0o700 });
      await mkdir(this.modelsDir(), { recursive: true, mode: 0o700 });
      stage = await mkdtemp(join(this.root, 'stage-'));

      let runtimeSha256: string | undefined;
      let runtimeSource: 'bundled-download' | 'system' = rt.runtimeSource === 'system' ? 'system' : 'bundled-download';

      if (rt.downloadSpec) {
        runtimeSource = 'bundled-download';
        const needsRuntime = !rt.runtimeInstalled;
        if (needsRuntime) {
          const zipPath = join(stage, 'runtime.zip');
          report({ phase: 'runtime', percent: 0 });
          await downloadSha256Verified(
            {
              url: rt.downloadSpec.url,
              sha256: rt.downloadSpec.sha256,
              maxBytes: rt.downloadSpec.maxBytes,
              destPath: zipPath,
              signal: ctl.signal,
              allowTestHosts: this.deps.allowTestHosts,
              onProgress: percent => report({ phase: 'runtime', percent }),
            },
            this.deps.fetcher ?? fetch,
          );
          report({ phase: 'extracting', percent: 50 });
          const zipBytes = await readFile(zipPath);
          const unpackedDir = join(stage, 'runtime-unpacked');
          const extractedBin = await extractWhisperWindowsZip(zipBytes, unpackedDir);
          runtimeSha256 = await fileSha256(extractedBin, ctl.signal);
          await rm(this.runtimeDir(), { recursive: true, force: true });
          await rename(unpackedDir, this.runtimeDir());
          this.verifiedRuntimeKey = '';
        } else {
          runtimeSha256 = await fileSha256(this.bundledBinaryPath(), ctl.signal);
        }
      }

      const finalModelPath = join(this.modelsDir(), modelSpec.fileName);
      let existingModelValid = false;
      if (existsSync(finalModelPath)) {
        try {
          const existingHash = await fileSha256(finalModelPath, ctl.signal);
          existingModelValid = existingHash === modelSpec.sha256;
        } catch {
          existingModelValid = false;
        }
      }

      if (!existingModelValid) {
        const tempModelPath = join(stage, modelSpec.fileName);
        report({ phase: 'model', percent: 0 });
        await downloadSha256Verified(
          {
            url: modelSpec.url,
            sha256: modelSpec.sha256,
            maxBytes: modelSpec.maxBytes,
            destPath: tempModelPath,
            signal: ctl.signal,
            allowTestHosts: this.deps.allowTestHosts,
            onProgress: percent => report({ phase: 'model', percent }),
          },
          this.deps.fetcher ?? fetch,
        );
        await rm(finalModelPath, { force: true });
        await rename(tempModelPath, finalModelPath);
        if (this.platform() !== 'win32') await chmod(finalModelPath, 0o600).catch(() => {});
      }

      const manifest: InstallManifest = {
        schemaVersion: 1,
        release: LOCAL_WHISPER_RELEASE,
        platform: this.platformKey(),
        runtimeSource,
        ...(runtimeSha256 ? { runtimeSha256 } : {}),
        modelId,
        modelFile: modelSpec.fileName,
        modelSha256: modelSpec.sha256,
        installedAt: new Date().toISOString(),
      };
      await writeFile(this.manifestPath(), JSON.stringify(manifest, null, 2), { mode: 0o600 });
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
    await rm(this.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
    return this.status();
  }

  private async resolveVerifiedBinaryAndModel(signal?: AbortSignal): Promise<{
    binaryPath: string;
    cwd: string;
    modelPath: string;
    modelLabel: string;
  }> {
    if (this.policy().features.localWhisper === false) throw new Error('WHISPER_DISABLED');
    const manifest = await this.readManifest();
    const rt = this.resolveRuntime();
    if (!manifest || !rt.runtimeInstalled || !rt.binaryPath) throw new Error('WHISPER_NOT_INSTALLED');
    const modelSpec = LOCAL_WHISPER_MODELS[manifest.modelId];
    const modelPath = join(this.modelsDir(), modelSpec.fileName);
    if (!existsSync(modelPath)) throw new Error('WHISPER_NOT_INSTALLED');

    const checkKey = `${rt.binaryPath}:${manifest.runtimeSha256 || ''}:${modelPath}`;
    if (this.verifiedRuntimeKey !== checkKey) {
      if (manifest.runtimeSource === 'bundled-download' && manifest.runtimeSha256) {
        const currentBinHash = await fileSha256(rt.binaryPath, signal);
        if (currentBinHash !== manifest.runtimeSha256) throw new Error('WHISPER_CHECKSUM_FAILED');
      }
      const modelInfo = await lstat(modelPath);
      if (!modelInfo.isFile() || modelInfo.isSymbolicLink() || modelInfo.size < 1024) throw new Error('WHISPER_NOT_INSTALLED');
      this.verifiedRuntimeKey = checkKey;
    }

    return {
      binaryPath: rt.binaryPath,
      cwd: rt.cwd || this.root,
      modelPath,
      modelLabel: manifest.modelId === 'small-q5_1' ? 'Small' : 'Large-v3 Turbo',
    };
  }

  /**
   * Transcribe a single validated 16 kHz mono 16-bit PCM WAV chunk (<= 128s) using local whisper-cli.
   * Safe for streaming chunk-by-chunk IPC transcription so long meetings use minimal RAM.
   */
  async transcribeSingleWavChunk(
    wavChunk: Uint8Array,
    options: { language?: 'th' | 'auto'; signal?: AbortSignal } = {},
  ): Promise<{ text: string; backendLabel: string }> {
    const validated = validateLocalWavChunk(wavChunk);
    const { binaryPath, cwd, modelPath, modelLabel } = await this.resolveVerifiedBinaryAndModel(options.signal);
    const runner = this.deps.runner ?? boundedCommand;

    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const work = await mkdtemp(join(this.root, 'chunk-'));
    try {
      const inputPath = join(work, 'chunk.wav');
      const outputPrefix = join(work, 'out');
      const h = await open(inputPath, 'wx', 0o600);
      try {
        await h.writeFile(validated);
      } finally {
        await h.close();
      }

      const threads = Math.max(2, Math.min(8, cpus().length - 1));
      const lang = options.language || 'th';
      const args = ['-m', modelPath, '-f', inputPath, '-l', lang, '-nt', '-otxt', '-of', outputPrefix, '-t', String(threads)];
      const cleanEnv = Object.fromEntries(
        Object.entries(process.env).filter(([k]) => /^(SystemRoot|WINDIR|TEMP|TMP|PATH|LANG|LC_ALL)$/i.test(k)),
      );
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
      return { text, backendLabel: `Whisper ในเครื่อง (${modelLabel})` };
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
    let backendLabel = 'Whisper ในเครื่อง';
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
