import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import { join } from 'node:path';
import { boundedCommand } from '../../src/utils/bounded-command.js';
import { installPortablePython, ocrComponentSpec } from './components';

export const OPENTHAI_MODEL = 'openthai-2.1-asr-edge';
export const OPENTHAI_REVISION = '2fd39c2f1e6fc91251b769367c529edb165db154';
const BASE = `https://huggingface.co/iapp/OpenThai2.1-ASR-Edge-20261205/resolve/${OPENTHAI_REVISION}/onnx`;
export const OPENTHAI_FILES = (
  [
    ['encoder.onnx', '8a0ea0e3d1b840b69cbc2feeabbf00e11a7c15ca9acc5928b88788cdaa7917e1', 120_000_000],
    ['decoder_joint.onnx', 'e6639872668e2707c9af28f59abca759940e5b5d308972df3fa077d25456c9e2', 30_000_000],
    ['frontend.npz', '905b756e42cb3209653588a3f2a35e0f54e7382dfc37c81154526c905742020a', 100_000],
    ['tokenizer.model', 'c822212df292d1f21ed12733a45e5c6dc646e9cb566026f88f47ec7827b6f3a6', 100_000],
    ['meta.json', '22a041ce7206149c640053c78f77f450bf4eea01fe0b26c244e3e8d884fa143c', 10_000],
    ['edge_onnx.py', '0a488a017a038a6f45a40e1bcb0d5ce9dc7ac7d9f0051e29fa5f414bcb976078', 30_000],
  ] as const
).map(([fileName, sha256, maxBytes]) => ({
  fileName,
  sha256,
  url: `${BASE}/${fileName}`,
  maxBytes,
}));

export function openThaiSupported(platform: NodeJS.Platform, arch: string) {
  return (platform === 'linux' && arch === 'x64') || Boolean(ocrComponentSpec(platform, arch));
}

const environmentDir = (root: string) => join(root, 'runtime-openthai', 'venv');
const readyFile = (root: string) => join(environmentDir(root), 'step-dependencies-1');
const pythonPath = (root: string, platform: NodeJS.Platform) =>
  platform === 'win32' ? join(environmentDir(root), 'Scripts', 'python.exe') : join(environmentDir(root), 'bin', 'python');

export function installedOpenThaiPython(root: string, platform: NodeJS.Platform) {
  const python = pythonPath(root, platform);
  return existsSync(readyFile(root)) && existsSync(python) ? python : undefined;
}

export async function installOpenThaiPython(root: string, signal: AbortSignal, runner = boundedCommand) {
  const installed = installedOpenThaiPython(root, process.platform);
  if (installed) return installed;
  const venv = environmentDir(root);
  const python = pythonPath(root, process.platform);
  const bootstrap =
    process.platform === 'linux'
      ? '/usr/bin/python3'
      : await installPortablePython(join(root, 'runtime-openthai', 'python-build'), () => {}, signal);
  signal.throwIfAborted();
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(SystemRoot|WINDIR|TEMP|TMP|PATH|LANG)$/i.test(key)));
  const options = { cwd: root, signal, env, timeout: 10 * 60_000, limit: 30_000 };
  await rm(venv, { recursive: true, force: true });
  await mkdir(join(root, 'runtime-openthai'), { recursive: true, mode: 0o700 });
  try {
    const created = await runner(bootstrap, ['-I', '-m', 'venv', '--copies', venv], options);
    if (created.code !== 0) throw new Error('WHISPER_INSTALL_FAILED');
    const installed = await runner(
      python,
      [
        '-I',
        '-m',
        'pip',
        '--isolated',
        '--disable-pip-version-check',
        'install',
        '--only-binary=:all:',
        '--no-cache-dir',
        'numpy==2.2.6',
        'onnxruntime==1.22.1',
        'sentencepiece==0.2.1',
      ],
      { ...options, env: { ...env, PIP_CONFIG_FILE: devNull } },
    );
    if (installed.code !== 0) throw new Error('WHISPER_INSTALL_FAILED');
    signal.throwIfAborted();
    await writeFile(readyFile(root), '', { mode: 0o600 });
    return python;
  } catch (error) {
    await rm(venv, { recursive: true, force: true });
    if (signal.aborted) throw new Error('CANCELLED');
    throw error;
  }
}

const RUNNER = `
import json, pathlib, runpy, sys, wave
import numpy as np
folder, path, threads = sys.argv[1:]
runtime = runpy.run_path(str(pathlib.Path(folder) / "edge_onnx.py"))
model = runtime["EdgeASR"](folder, head="tdt", threads=int(threads))
with wave.open(path, "rb") as audio:
    samples = np.frombuffer(audio.readframes(audio.getnframes()), dtype="<i2").astype(np.float32) / 32768
text = runtime["transcribe_long"](model, samples, 25)
print(json.dumps({"text": text}))
`;

export function openThaiArgs(modelDir: string, input: string, threads: number) {
  return ['-I', '-X', 'utf8', '-B', '-c', RUNNER, modelDir, input, String(threads)];
}
