// VISAI OpenSpeech (VISAI AI, https://huggingface.co/VISAI-AI/visai-openspeech-offline-flash-preview, CC BY-SA 4.0)
// for offline Thai transcription: FastConformer encoder + attention decoder in Performance mode (beam 4, punctuation
// and numbers as digits), run by VISAI's own ONNX runtime (github.com/visai-ai/visai-openspeech-inference-server,
// Apache-2.0) in a private Python environment. The owner chose it on 2026-12-11.
// Measured 2026-12-11 on 100 FLEURS Thai test sentences (4 CPU threads): 7.6% character errors against Typhoon ASR's
// 13.6% (5.5% against 7.5% without numbers), about the same speed; about 1.75 GB to download and 4 GB of memory
// while loaded, so it is the default only on machines with enough memory (see LocalWhisperManager).
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { devNull, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { boundedCommand } from '../../src/utils/bounded-command.js';
import { installPortablePython, ocrComponentSpec } from './components';

export const VISAI_MODEL = 'visai-openspeech-beam4';
export const VISAI_MODEL_REVISION = '3305a4c99d3a6d33aa0a28a1faa88b3fd78959f5';
export const VISAI_RUNTIME_COMMIT = '0e972c61dd02bb498faddd049de19e304f999ffe';
/** Below this much memory the 4 GB model would crowd the app and the AI; Typhoon stays the default there. */
export const VISAI_MIN_MEMORY = 12 * 1024 ** 3;

const MODEL_BASE = `https://huggingface.co/VISAI-AI/visai-openspeech-offline-flash-preview/resolve/${VISAI_MODEL_REVISION}`;
const RUNTIME_BASE = `https://raw.githubusercontent.com/visai-ai/visai-openspeech-inference-server/${VISAI_RUNTIME_COMMIT}`;
type Pinned = readonly [path: string, sha256: string, bytes: number];
// The encoder comes first: it is most of the download, so the progress bar follows it.
const MODEL_FILES: readonly Pinned[] = [
  ['encoder5.fp32.onnx', '1968147fc2b1bb89e7d4e1cb6fed236a36dcccde36814104a5ec8277911fd514', 1_055_311_297],
  ['dec_prefill_topk.fp32.onnx', 'f46af1f219ea55a4b7f7284cfae9f174327ce5e3c594015a79d5072b6fa23537', 334_949_078],
  ['dec_lean_topk.fp32.onnx', '8fb822ff5c771cda95683aac03fa10119922fbac101d5abd6861e571b67ba293', 334_897_157],
  ['cross_kv3.fp32.onnx', '2be9d200a3e34daefee02a29148dabb9ea10e6fd6745de46437e091c75b5492d', 28_375_997],
  ['gather.fp32.onnx', 'fa6b22c724a673a876d9ff99d037832537f0897ded6005156f810aa55871fcb6', 266],
  ['gather_layers.fp32.onnx', 'ee5e55d0741d660a9e3e4d3e17e53af6413c3657649a437147426f135624cdca', 1_305],
  ['spec.json', 'dbffe1b3eb828259fae4aa581bc51bb5b897a01f63eadbfc13a003c4f6c802f2', 213_429],
  ['mel_stats.json', '0bcee66f50909bee5fdabd865bbbd427d3a32e194f4d09854c6808d06b4e847a', 3_468],
  ['tokenizer.model', '09932f3fff6cd869cc91de5bfb4f76599bff373e22bc1d26fe334a21dba3775f', 437_113],
];
/** The modules the offline decoder and CTC engines import; VISAI's HTTP server, CLI and downloader are left out. */
const RUNTIME_FILES: readonly Pinned[] = [
  ['LICENSE', 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30', 11_358],
  ['speech_server/__init__.py', '40851e117501933af8532e5462419a2f5fb0612fa2146a71712fe48996784929', 68],
  ['speech_server/align.py', 'f9f9e242aea88da69d23872ad02b378df48c684eccba26544a3b74c0d1902549', 18_070],
  ['speech_server/audio.py', 'f109474b60c617e6c23baa42ad7c60308de435c44f8a36bd41d3f275bd550c39', 18_623],
  ['speech_server/boost.py', 'da3aa411aa66754c758b9054b9503e83ff581b346f2ffd763c7a7799155339dd', 20_251],
  ['speech_server/device.py', 'c4f3c3c3c10f43be37a3169aed9f8c4fd1e75aaed3c6de228c72f1eb89b37fdd', 4_311],
  ['speech_server/runtime.py', '0063e19344e60eee973dec758aa870e0d2630399312019d0b411affe3b2cebe0', 111_604],
  ['speech_server/spec.py', '3d70d8f6acc4bd50d9bfa9ff308bc93bf5bab6a88a6b95598b781ebc450daa4f', 6_445],
  ['speech_server/stream.py', 'ac76a8d7a3f68df2b78d02cc03d2d0037a0461e3bed23ecd4e2242ef5725510e', 28_258],
  ['speech_server/text.py', '0a3790b336c0ed552ff098462a8fbbf6c9441b31800a8ca2532ce64d6724a707', 695],
];

/** Model graphs at the folder's top, VISAI's runtime under `runtime/`; each file pinned by size and SHA-256. */
export const VISAI_FILES = [
  ...MODEL_FILES.map(([fileName, sha256, maxBytes]) => ({ fileName, sha256, maxBytes, url: `${MODEL_BASE}/${fileName}` })),
  ...RUNTIME_FILES.map(([path, sha256, maxBytes]) => ({
    fileName: `runtime/${path}`,
    sha256,
    maxBytes,
    url: `${RUNTIME_BASE}/${path}`,
  })),
];

/**
 * onnxruntime and its dependencies, the versions in VISAI's requirements-cpu.txt, each wheel pinned by SHA-256 for the
 * portable Python 3.12 (Windows x64, macOS) and for Linux x64 system Python 3.12 / 3.13. Installed with
 * `--require-hashes --no-deps --only-binary=:all:`, so pip takes nothing it was not given here.
 */
export const VISAI_PACKAGES: readonly (readonly [string, readonly string[]])[] = [
  [
    'cffi==2.1.1',
    [
      'a931079504ecc49efed7744c476a5c343a92fabf66dec2db95edb1b2fdc770e2',
      'c1453022f490d2459a11819d83ad1d586e9ff65a12ac3e705ffebd46d3685dcf',
      'c8c69575568085ba0b1b10c0249d779a214aea6f6522e949a0fc9fb0fcb449d0',
      'f53e442b08449d42821fa4a4fba000095af9f62742a500f978a9f557ec44339a',
      'f81b3b8f3d4e343550fa4baa0e479bba9f2d29ce9c2e9b51d1ce1718d7442fcf',
    ],
  ],
  ['coloredlogs==15.0.1', ['612ee75c546f53e92e70049c9dbfcc18c935a2b9a53b66085ce9ef6a6e5c0934']],
  ['flatbuffers==25.12.19', ['7634f50c427838bb021c2d66a3d1168e9d199b0607e6329399f04846d42e20b4']],
  ['humanfriendly==10.1', ['4b81ab6caae69668d04ba85f5446bf193a96e98ecc585ed211043892e912ac87']],
  ['mpmath==1.3.0', ['a0b2b9fe80bbcd81a6647ff13108738cfb482d481d826cc0e02f5b35e5c88d2c']],
  [
    'numpy==2.2.4',
    [
      '2aad3c17ed2ff455b8eaafe06bcdae0062a1db77cb99f4b9cbb5f4ecb13c5146',
      '4f92084defa704deadd4e0a5ab1dc52d8ac9e8a8ef617f3fbb853e79b0ea3592',
      'bb649f8b207ab07caebba230d851b579a3c8711a851d29efe15008e31bb4de24',
      'bce43e386c16898b91e162e5baaad90c4b06f9dcbe36282490032cec98dc8ae7',
      'f34dc300df798742b3d06515aa2a0aee20941c13579d7a2f2e10af01ae4901ee',
    ],
  ],
  [
    'onnxruntime==1.21.1',
    [
      '0fea0d2b98eecf4bebe01f7ce9a265a5d72b3050e9098063bfe65fa2b0633a8e',
      '2742935d6610fe0f58e1995018d9db7e8239d0201d9ebbdb7964a61386b5390a',
      'a7afdb3fcb162f5536225e13c2b245018068964b1d0eee05303ea6823ca6785e',
      'f615c05869a523a94d0a4de1f0936d0199a473cf104d630fc26174bebd5759bd',
    ],
  ],
  ['packaging==26.4', ['81383611a09c1bc0b08b76e0fd5829d7c6824c65b27a6aee339da133f4233ea2']],
  [
    'protobuf==7.37.0',
    [
      '707d3e47a92fa0756dba406fef964afd19b43983dbeb95fda408c9915b78cd18',
      'b711b8fea9ed92527a2239b1fc22b6f70a05ef1d58ff602d4698e35f10b271c7',
      'ede61b5c93df06bbb412067ea5b07cd150e1eddafe368a4434186947a4ae4522',
    ],
  ],
  ['pycparser==3.12', ['a076f3f489b39b43ed13563a1dafe42447445bec2e294154ec5c57fcdda4c85e']],
  [
    'sentencepiece==0.2.2',
    [
      '38111ed1f79268f399c505028023d5eaaf0ab4e5eafceb709468b0d3323e7838',
      '64b656f025355cf8c51abe9fbe3848540756c6d7ca5e6791b1afa664bc24c7cb',
      '7c6e7bf684dc12145bfa685d3060beaea55139134ba848289bee514ed42e7383',
      'c8a168b040bc61681293f79a949b5d911c8e25086f4260285b8d97ab5f1195da',
      'f7c06c751c19d923435a54bff4f7e66e728fad160e8da28254f133abc9725820',
    ],
  ],
  [
    'soundfile==0.13.1',
    [
      '03267c4e493315294834a0870f31dbb3b28a95561b80b134f0bd3cf2d5f0e618',
      '1e70a05a0626524a69e9f0f4dd2ec174b4e9567f4d8b6c11d38b5c289be36ee9',
      '743f12c12c4054921e15736c6be09ac26b3b3d603aef6fd69f9dde68748f2593',
      '82dc664d19831933fe59adad199bf3945ad06d84bc111a5b4c0d3089a5b9ec33',
    ],
  ],
  [
    'soxr==0.5.0.post1',
    [
      '4704ba6b13a3f1e41d12acf192878384c1c31f71ce606829c64abdf64a8d7d32',
      'a3f16810dd649ab1f433991d2a9661e9e6a116c2b4101039b53b3c3e90a094fc',
      'b1be9fee90afb38546bdbd7bde714d1d9a8c5a45137f97478a83b65e7f3146f6',
      'fef509466c9c25f65eae0ce1e4b9ac9705d22c6038c914160ddaf459589c6e31',
    ],
  ],
  ['sympy==1.14.0', ['e091cc3e99d2141a0ba2847328f5479b05d94a6635cb96148ccb3f34671bd8f5']],
];

export function visaiSupported(platform: NodeJS.Platform, arch: string) {
  return (platform === 'linux' && arch === 'x64') || Boolean(ocrComponentSpec(platform, arch));
}

export function visaiFitsMemory(memory = totalmem()) {
  return memory >= VISAI_MIN_MEMORY;
}

const environmentDir = (root: string) => join(root, 'runtime-visai', 'venv');
const readyFile = (root: string) => join(environmentDir(root), 'step-dependencies-1');
const pythonPath = (root: string, platform: NodeJS.Platform) =>
  platform === 'win32' ? join(environmentDir(root), 'Scripts', 'python.exe') : join(environmentDir(root), 'bin', 'python');

export function installedVisaiPython(root: string, platform: NodeJS.Platform) {
  const python = pythonPath(root, platform);
  return existsSync(readyFile(root)) && existsSync(python) ? python : undefined;
}

export function visaiRequirements() {
  return VISAI_PACKAGES.map(([pin, hashes]) => [pin, ...hashes.map(h => `--hash=sha256:${h}`)].join(' ')).join('\n') + '\n';
}

export async function installVisaiPython(root: string, signal: AbortSignal, runner = boundedCommand) {
  const installed = installedVisaiPython(root, process.platform);
  if (installed) return installed;
  const venv = environmentDir(root);
  const python = pythonPath(root, process.platform);
  const bootstrap =
    process.platform === 'linux'
      ? '/usr/bin/python3'
      : await installPortablePython(join(root, 'runtime-visai', 'python-build'), () => {}, signal);
  signal.throwIfAborted();
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(SystemRoot|WINDIR|TEMP|TMP|PATH|LANG)$/i.test(key)));
  const options = { cwd: root, signal, env, timeout: 15 * 60_000, limit: 30_000 };
  await rm(venv, { recursive: true, force: true });
  await mkdir(join(root, 'runtime-visai'), { recursive: true, mode: 0o700 });
  const work = await mkdtemp(join(root, 'runtime-visai', 'pip-'));
  try {
    const requirements = join(work, 'requirements.txt');
    await writeFile(requirements, visaiRequirements(), { mode: 0o600 });
    const created = await runner(bootstrap, ['-I', '-m', 'venv', '--copies', venv], options);
    if (created.code !== 0) throw new Error('WHISPER_INSTALL_FAILED');
    const pip = await runner(
      python,
      [
        '-I',
        '-m',
        'pip',
        '--isolated',
        '--disable-pip-version-check',
        'install',
        '--only-binary=:all:',
        '--no-deps',
        '--require-hashes',
        '--no-cache-dir',
        '-r',
        requirements,
      ],
      { ...options, env: { ...env, PIP_CONFIG_FILE: devNull } },
    );
    if (pip.code !== 0) throw new Error('WHISPER_INSTALL_FAILED');
    signal.throwIfAborted();
    await writeFile(readyFile(root), '', { mode: 0o600 });
    return python;
  } catch (error) {
    await rm(venv, { recursive: true, force: true });
    if (signal.aborted) throw new Error('CANCELLED');
    throw error;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/**
 * Reads 16 kHz mono WAV files with the model loaded once. Same program as the Webapp's
 * server/src/meeting-asr/visai_runner.py; keep the two alike.
 */
export const VISAI_RUNNER = `# Reads 16 kHz mono WAV pieces with VISAI OpenSpeech in Performance mode (attention decoder, beam 4, punctuation and
# numbers as digits). The model loads once (about 5 seconds), then serves requests on stdin, one per line:
#   python -I -B visai_runner.py <runtime dir> <model dir> <threads>
#   stdin:  {"paths": ["/tmp/a.wav", ...]}          stdout: {"texts": ["...", ...]}  (same order)
# stdout carries the answers only: one line {"ready": true} once the model is loaded, then one line per request.
# The runtime dir holds VISAI's speech_server package (Apache-2.0) at the pinned commit; -I keeps the current and
# script directories off sys.path, so only that folder is added.
# An attention decoder can loop on noise, music or long silence (VISAI's README, "Limitations"). A piece whose
# window hit the token cap, or whose text repeats a short phrase or holds more characters than speech can, is read
# again with the CTC head on the same encoder, which cannot loop.
import json
import re
import sys

runtime, model, threads = sys.argv[1], sys.argv[2], int(sys.argv[3])
sys.path.insert(0, runtime)
out, sys.stdout = sys.stdout, sys.stderr  # the runtime's own prints never mix with the answers

from speech_server.runtime import Engine  # noqa: E402

COMMON = dict(device="cpu", precision="fp32", threads=threads, lang="th", batch_size=4, max_batch_seconds=120.0,
              word_boost=False, align=False)
# 4 pieces per encoder batch and 8 windows per decoder pool: about 4 GB at most, measured 2026-12-11.
POOL = 8
REPEAT = re.compile(r"(.{2,40}?)(?:\\s*\\1){4,}", re.S)
MAX_CHARS_PER_SECOND = 30


def looped(result):
    text = result["text"]
    chars = len(re.sub(r"\\s", "", text))
    return (any(s.get("capped") for s in result.get("segments") or [])
            or bool(REPEAT.search(text))
            or chars > MAX_CHARS_PER_SECOND * max(1.0, float(result.get("duration") or 0)))


decoder = Engine(model, mode="decoder", decode="beam", beam=4, itn=True, pnc=True, **COMMON)
ctc = None


def read(paths):
    global ctc
    texts = [""] * len(paths)
    retry = []
    for r in decoder.transcribe_files(paths, ["th"] * len(paths), pool_windows=POOL):
        if looped(r):
            retry.append(r["index"])
        else:
            texts[r["index"]] = r["text"]
    if retry:
        ctc = ctc or Engine(model, mode="ctc", enc_share=decoder, **COMMON)
        for r in ctc.transcribe_files([paths[i] for i in retry], ["th"] * len(retry), pool_windows=POOL):
            texts[retry[r["index"]]] = r["text"]
    return texts


def answer(value):
    out.write(json.dumps(value, ensure_ascii=False) + "\\n")
    out.flush()


answer({"ready": True})
for line in sys.stdin:
    request = json.loads(line)
    paths = request["paths"]
    if not isinstance(paths, list) or not all(isinstance(p, str) for p in paths):
        sys.exit(2)
    answer({"texts": read(paths)})
`;

export function visaiArgs(modelDir: string, threads: number) {
  return ['-I', '-B', '-X', 'utf8', '-c', VISAI_RUNNER, join(modelDir, 'runtime'), modelDir, String(threads)];
}

/** The model stays loaded between pieces and is let go after this long without one. */
const IDLE_MS = 5 * 60_000;
const START_MS = 3 * 60_000;
const READ_MS = 15 * 60_000;
const MAX_LINE = 4_000_000;

/**
 * One long-lived runner: loading takes about 5 seconds and 3.5 GB, so a meeting's two-minute pieces and a dictated
 * message pay it once per busy spell, not once per piece. Readings go one at a time.
 */
export class VisaiWorker {
  private child?: ChildProcess;
  private lines: string[] = [];
  private waiting?: (line: string | undefined) => void;
  private idle?: NodeJS.Timeout;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly command: { python: string; args: string[]; env?: Record<string, string> },
    private readonly idleMs = IDLE_MS,
  ) {}

  read(paths: string[], signal?: AbortSignal): Promise<string[]> {
    const run = this.queue.then(() => this.readNow(paths, signal));
    this.queue = run.catch(() => {});
    return run;
  }

  stop() {
    clearTimeout(this.idle);
    this.child?.kill();
    this.child = undefined;
  }

  private async readNow(paths: string[], signal?: AbortSignal) {
    signal?.throwIfAborted();
    clearTimeout(this.idle);
    const onAbort = () => this.stop();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      if (!this.child) await this.start();
      this.child!.stdin!.write(JSON.stringify({ paths }) + '\n');
      const line = await this.next(READ_MS);
      const texts = line ? JSON.parse(line)?.texts : undefined;
      if (!Array.isArray(texts) || texts.length !== paths.length || texts.some(t => typeof t !== 'string'))
        throw new Error('AUDIO_TRANSCRIPTION_FAILED');
      return texts as string[];
    } catch {
      this.stop();
      throw new Error(signal?.aborted ? 'CANCELLED' : 'AUDIO_TRANSCRIPTION_FAILED');
    } finally {
      signal?.removeEventListener('abort', onAbort);
      if (this.child) this.idle = setTimeout(() => this.stop(), this.idleMs).unref();
    }
  }

  private async start() {
    const child = spawn(this.command.python, this.command.args, {
      cwd: tmpdir(),
      env: { ...this.command.env, OMP_NUM_THREADS: '1', OPENBLAS_NUM_THREADS: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child = child;
    this.lines = [];
    const decoder = new StringDecoder('utf8');
    let partial = '';
    child.stdout!.on('data', (chunk: Buffer) => {
      partial += decoder.write(chunk);
      if (partial.length > MAX_LINE) return void child.kill();
      let at: number;
      while ((at = partial.indexOf('\n')) >= 0) {
        this.push(partial.slice(0, at));
        partial = partial.slice(at + 1);
      }
    });
    // Only stdout holds answers; stderr (the runtime's notes) is drained and dropped.
    child.stderr!.resume();
    child.stdin!.on('error', () => {});
    child.on('error', () => {});
    child.on('close', () => {
      if (this.child === child) this.child = undefined;
      this.waiting?.(undefined);
    });
    const ready = await this.next(START_MS);
    if (!ready || JSON.parse(ready)?.ready !== true) throw new Error('AUDIO_TRANSCRIPTION_FAILED');
  }

  private push(line: string) {
    if (!line.trim()) return;
    const waiting = this.waiting;
    if (waiting) {
      this.waiting = undefined;
      waiting(line);
    } else this.lines.push(line);
  }

  private next(ms: number) {
    const queued = this.lines.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    if (!this.child) return Promise.resolve(undefined);
    return new Promise<string | undefined>(resolve => {
      const timer = setTimeout(() => {
        this.waiting = undefined;
        resolve(undefined);
      }, ms);
      this.waiting = line => {
        clearTimeout(timer);
        this.waiting = undefined;
        resolve(line);
      };
    });
  }
}
