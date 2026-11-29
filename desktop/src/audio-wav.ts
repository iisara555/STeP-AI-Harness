import type { Attachment, DesktopAPI } from './types';

export const LOCAL_WAV_SAMPLE_RATE = 16_000;
export const LOCAL_WAV_CHUNK_SECONDS = 120;
export const MAX_LOCAL_AUDIO_DURATION_SECONDS = 3_700;

/** Encode mono float samples (-1..1) into a standard 44-byte RIFF 16 kHz 16-bit PCM WAV buffer. */
export function encodePcm16kWav(samples: Float32Array): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const str = (s: string, at: number) => {
    for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i));
  };
  str('RIFF', 0);
  view.setUint32(4, bytes.length - 8, true);
  str('WAVEfmt ', 8);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, LOCAL_WAV_SAMPLE_RATE, true);
  view.setUint32(28, LOCAL_WAV_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  str('data', 36);
  view.setUint32(40, bytes.length - 44, true);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }
  return bytes;
}

export type DecodedLocalAudio = {
  durationSec: number;
  totalChunks: number;
  encodeChunk: (index: number) => Promise<Uint8Array>;
};

/**
 * Decode any Chromium-supported audio container (.webm, .ogg, .mp3, .m4a, .wav, .flac, .aac)
 * and render 16 kHz mono 16-bit PCM WAV one 120-second slice at a time so even 60-minute meetings
 * stay lightweight on memory with zero external ffmpeg dependency.
 */
export async function prepareAudioForLocalWhisper(
  rawBytes: Uint8Array,
  chunkSeconds = LOCAL_WAV_CHUNK_SECONDS,
): Promise<DecodedLocalAudio> {
  if (!rawBytes.byteLength || rawBytes.byteLength < 12) throw new Error('AUDIO_FORMAT_INVALID');
  const copy = new ArrayBuffer(rawBytes.byteLength);
  new Uint8Array(copy).set(rawBytes);

  const probeCtx = new OfflineAudioContext(1, LOCAL_WAV_SAMPLE_RATE, LOCAL_WAV_SAMPLE_RATE);
  let decoded: AudioBuffer;
  try {
    decoded = await probeCtx.decodeAudioData(copy);
  } catch {
    throw new Error('AUDIO_FORMAT_INVALID');
  }

  const duration = decoded.duration;
  if (!Number.isFinite(duration) || duration <= 0 || duration > MAX_LOCAL_AUDIO_DURATION_SECONDS) {
    throw new Error('AUDIO_FORMAT_INVALID');
  }

  const safeChunkSec = Math.max(10, Math.min(125, chunkSeconds));
  const totalChunks = Math.max(1, Math.ceil(duration / safeChunkSec));

  return {
    durationSec: Math.ceil(duration),
    totalChunks,
    async encodeChunk(index: number): Promise<Uint8Array> {
      const startSec = index * safeChunkSec;
      const sliceDuration = Math.min(safeChunkSec, Math.max(0.1, duration - startSec));
      const frameCount = Math.max(1, Math.ceil(sliceDuration * LOCAL_WAV_SAMPLE_RATE));
      const offline = new OfflineAudioContext(1, frameCount, LOCAL_WAV_SAMPLE_RATE);
      const source = offline.createBufferSource();
      source.buffer = decoded;
      source.connect(offline.destination);
      source.start(0, startSec, sliceDuration);
      const rendered = await offline.startRendering();
      return encodePcm16kWav(rendered.getChannelData(0));
    },
  };
}

export async function transcribeBytesLocallyWithWhisper(
  api: DesktopAPI,
  input: {
    sessionId: string;
    bytes: Uint8Array;
    fileName?: string;
    durationSec?: number;
    source: 'recording' | 'file';
    onProgress?: (progress: { chunk: number; totalChunks: number; percent: number }) => void;
  },
): Promise<Attachment> {
  const prepared = await prepareAudioForLocalWhisper(input.bytes);
  const started: { jobId: string } = await api.call('meetingAudioLocalStart', {
    id: input.sessionId,
    fileName: input.fileName,
    totalChunks: prepared.totalChunks,
    durationSec: input.durationSec || prepared.durationSec,
    source: input.source,
  });

  for (let i = 0; i < prepared.totalChunks; i++) {
    input.onProgress?.({
      chunk: i + 1,
      totalChunks: prepared.totalChunks,
      percent: Math.round((i / prepared.totalChunks) * 100),
    });
    const wav = await prepared.encodeChunk(i);
    await api.call('meetingAudioLocalChunk', {
      jobId: started.jobId,
      index: i,
      wav,
    });
    input.onProgress?.({
      chunk: i + 1,
      totalChunks: prepared.totalChunks,
      percent: Math.round(((i + 1) / prepared.totalChunks) * 100),
    });
  }

  return api.call('meetingAudioLocalFinish', {
    jobId: started.jobId,
    originalBytes: input.bytes.byteLength,
  });
}
