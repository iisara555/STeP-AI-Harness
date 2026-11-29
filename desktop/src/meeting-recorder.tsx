import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, LoaderCircle, Mic, Pause, Play, RotateCcw, Square, X } from './icons';
import { transcribeBytesLocallyWithWhisper } from './audio-wav';
import { resolveEffectiveAudioMode } from './connection-capabilities';
import type { Attachment, Connection, DesktopAPI } from './types';
import { explainError } from './messages';
import { t } from './i18n';

/** 32 kbps Opus wideband speech fits a full 60-minute meeting cleanly inside the 20 MB ceiling (~14.4 MB/hour). */
export const MEETING_AUDIO_BITRATE = 32_000;
export const MAX_RECORDING_SECONDS = 3600;
export const AUTO_STOP_RECORDING_BYTES = 19 * 1024 * 1024;

const PREFERRED_MIMES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/ogg', 'audio/mp4'] as const;

export function pickRecorderMimeType(isTypeSupported: (mime: string) => boolean): string {
  for (const mime of PREFERRED_MIMES) {
    try {
      if (isTypeSupported(mime)) return mime;
    } catch {
      // Ignore unsupported mime probe
    }
  }
  return '';
}

export function formatRecordingDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return hours > 0 ? `${hours}:${p(mins)}:${p(secs)}` : `${p(mins)}:${p(secs)}`;
}

function formatMegabytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export type MeetingRecorderState = 'idle' | 'starting' | 'recording' | 'paused' | 'transcribing' | 'recovery';

export type MeetingRecorderProgress = {
  chunk: number;
  totalChunks: number;
  percent: number;
};

export type MeetingRecorderController = {
  state: MeetingRecorderState;
  seconds: number;
  bytes: number;
  level: number;
  error: string;
  progress?: MeetingRecorderProgress;
  start: () => Promise<void>;
  togglePause: () => void;
  stopAndTranscribe: () => void;
  cancelTranscribe: () => void;
  retryTranscribe: () => Promise<void>;
  saveLocal: () => Promise<void>;
  discard: () => void;
};

function mapMicError(e: unknown): string {
  const name = e instanceof Error ? e.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') return explainError('AUDIO_MIC_DENIED');
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return explainError('AUDIO_MIC_UNAVAILABLE');
  if (name === 'NotReadableError' || name === 'TrackStartError') return explainError('AUDIO_MIC_BUSY');
  return explainError(e);
}

export function useMeetingRecorder(options: {
  api: DesktopAPI | undefined;
  connectionId?: string;
  connection?: Connection;
  localWhisperInstalled?: boolean;
  audioEngine?: 'auto' | 'local' | 'ai';
  ensureSession: () => Promise<string | undefined>;
  onAttached: (sessionId: string, attachment: Attachment) => void | Promise<void>;
  onSaved?: (message: string) => void;
  onDiscarded?: (sessionId: string) => void;
}): MeetingRecorderController {
  const {
    api,
    connectionId,
    connection,
    localWhisperInstalled = false,
    audioEngine = 'auto',
    ensureSession,
    onAttached,
    onSaved,
    onDiscarded,
  } = options;
  const [state, setState] = useState<MeetingRecorderState>('idle');
  const [seconds, setSeconds] = useState(0);
  const [bytes, setBytes] = useState(0);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState<MeetingRecorderProgress | undefined>(undefined);

  const recorderRef = useRef<MediaRecorder | undefined>(undefined);
  const streamRef = useRef<MediaStream | undefined>(undefined);
  const audioCtxRef = useRef<AudioContext | undefined>(undefined);
  const meterTimerRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const clockTimerRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const partsRef = useRef<BlobPart[]>([]);
  const mimeRef = useRef('audio/webm');
  const sessionIdRef = useRef('');
  const pendingBytesRef = useRef<Uint8Array | undefined>(undefined);
  const cancellingRef = useRef(false);
  const secondsRef = useRef(0);
  const elapsedBeforeResumeMsRef = useRef(0);
  const segmentStartedAtRef = useRef(0);
  const stateRef = useRef<MeetingRecorderState>('idle');
  const connectionIdRef = useRef(connectionId);
  const connectionRef = useRef(connection);
  const localWhisperRef = useRef(localWhisperInstalled);
  const audioEngineRef = useRef(audioEngine);
  const permittedModeRef = useRef<'local' | 'ai' | undefined>(undefined);
  const aliveRef = useRef(true);

  connectionIdRef.current = connectionId;
  connectionRef.current = connection;
  localWhisperRef.current = localWhisperInstalled;
  audioEngineRef.current = audioEngine;
  stateRef.current = state;

  // Broadcast recording status so sidebar badges can alert staff if recording continues in the background,
  // and guard beforeunload against losing active or unsaved recordings.
  useEffect(() => {
    const active = state !== 'idle';
    window.dispatchEvent(
      new CustomEvent('step:meeting-recording', {
        detail: { active, recording: state === 'recording' || state === 'paused' },
      }),
    );
    if (!active) return;
    const onUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    const onCheckUnsaved = (event: Event) => event.preventDefault();
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('step:check-unsaved', onCheckUnsaved);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      window.removeEventListener('step:check-unsaved', onCheckUnsaved);
    };
  }, [state]);

  const stopMediaHardware = useCallback(() => {
    if (meterTimerRef.current) clearInterval(meterTimerRef.current);
    if (clockTimerRef.current) clearInterval(clockTimerRef.current);
    meterTimerRef.current = undefined;
    clockTimerRef.current = undefined;
    streamRef.current?.getTracks().forEach(track => {
      track.onended = null;
      track.stop();
    });
    streamRef.current = undefined;
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = undefined;
    }
    setLevel(0);
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      cancellingRef.current = true;
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {
          // Ignore stop race on unmount
        }
      }
      stopMediaHardware();
      window.dispatchEvent(new CustomEvent('step:meeting-recording', { detail: { active: false, recording: false } }));
      void api?.call('meetingAudioRecordCancel').catch(() => {});
    };
  }, [api, stopMediaHardware]);

  const submitRecordedAudio = useCallback(
    async (sessionId: string, payload: Uint8Array, mime: string, durationSec: number) => {
      if (!api) return;
      setError('');
      setProgress(undefined);
      setState('transcribing');
      try {
        const effective =
          resolveEffectiveAudioMode(connectionRef.current, localWhisperRef.current, audioEngineRef.current) !== 'none'
            ? resolveEffectiveAudioMode(connectionRef.current, localWhisperRef.current, audioEngineRef.current)
            : permittedModeRef.current || 'ai';
        const attachment: Attachment =
          effective === 'local'
            ? await transcribeBytesLocallyWithWhisper(api, {
                sessionId,
                bytes: payload,
                durationSec,
                source: 'recording',
                onProgress: p => {
                  if (aliveRef.current) setProgress(p);
                },
              })
            : await api.call('meetingAudioAttachRecording', {
                id: sessionId,
                connectionId: connectionIdRef.current || undefined,
                bytes: payload,
                mime,
                durationSec,
              });
        if (!aliveRef.current) return;
        // Keep pendingBytesRef intact until onAttached completes cleanly so nothing is lost on navigation/attach errors.
        await Promise.resolve(onAttached(sessionId, attachment));
        if (!aliveRef.current) return;
        pendingBytesRef.current = undefined;
        permittedModeRef.current = undefined;
        setProgress(undefined);
        setBytes(0);
        setSeconds(0);
        secondsRef.current = 0;
        elapsedBeforeResumeMsRef.current = 0;
        setState('idle');
      } catch (e) {
        if (!aliveRef.current) return;
        setProgress(undefined);
        setError(explainError(e));
        setState('recovery');
      }
    },
    [api, onAttached],
  );

  const start = useCallback(async () => {
    if (!api || state !== 'idle') return;
    setError('');
    setState('starting');
    cancellingRef.current = false;
    pendingBytesRef.current = undefined;
    partsRef.current = [];
    setBytes(0);
    setSeconds(0);
    secondsRef.current = 0;
    elapsedBeforeResumeMsRef.current = 0;
    segmentStartedAtRef.current = 0;
    try {
      const sessionId = await ensureSession();
      if (!sessionId || !aliveRef.current) {
        setState('idle');
        return;
      }
      sessionIdRef.current = sessionId;
      const perm = await api.call('meetingAudioRecordPermission', { id: sessionId, engine: audioEngineRef.current });
      permittedModeRef.current = perm?.mode === 'local' ? 'local' : 'ai';
      if (!aliveRef.current) return;

      const media = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      if (!aliveRef.current) {
        media.getTracks().forEach(track => track.stop());
        return;
      }
      streamRef.current = media;

      // Live audio level meter (low-overhead 8 Hz poll) so staff immediately see the room mic is live.
      try {
        const ctx = new AudioContext();
        audioCtxRef.current = ctx;
        const source = ctx.createMediaStreamSource(media);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        const samples = new Uint8Array(analyser.frequencyBinCount);
        meterTimerRef.current = setInterval(() => {
          if (recorderRef.current?.state !== 'recording') {
            setLevel(0);
            return;
          }
          analyser.getByteTimeDomainData(samples);
          let peak = 0;
          for (let i = 0; i < samples.length; i++) {
            const dev = Math.abs(samples[i] - 128) / 128;
            if (dev > peak) peak = dev;
          }
          setLevel(Math.min(1, peak * 2.4));
        }, 125);
      } catch {
        // AudioContext unavailable in headless/minimal environments; recording still works normally.
      }

      const chosenMime =
        typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function'
          ? pickRecorderMimeType(m => MediaRecorder.isTypeSupported(m))
          : '';
      const capture = new MediaRecorder(media, {
        ...(chosenMime ? { mimeType: chosenMime } : {}),
        audioBitsPerSecond: MEETING_AUDIO_BITRATE,
      });
      mimeRef.current = capture.mimeType || chosenMime || 'audio/webm';
      recorderRef.current = capture;

      let totalBytes = 0;
      let hardwareError = '';
      capture.ondataavailable = e => {
        if (!e.data.size) return;
        totalBytes += e.data.size;
        partsRef.current.push(e.data);
        if (aliveRef.current) setBytes(totalBytes);
        if (totalBytes >= AUTO_STOP_RECORDING_BYTES && capture.state === 'recording') {
          capture.stop();
        }
      };

      capture.onerror = () => {
        hardwareError = t('ไมโครโฟนขัดข้องระหว่างอัดเสียง บันทึกส่วนที่อัดไว้แล้ว สามารถลองถอดเสียงหรือเซฟลงเครื่องได้');
        if (capture.state !== 'inactive') {
          try {
            capture.stop();
          } catch {
            // Ignore stop error
          }
        }
      };

      // Detect USB/Bluetooth microphone disconnect mid-meeting instead of silently recording dead air.
      for (const track of media.getAudioTracks()) {
        track.onended = () => {
          if (cancellingRef.current || capture.state === 'inactive') return;
          hardwareError = t('ไมโครโฟนถูกตัดการเชื่อมต่อระหว่างอัดเสียง บันทึกส่วนที่อัดไว้แล้ว สามารถลองถอดเสียงหรือเซฟลงเครื่องได้');
          try {
            capture.stop();
          } catch {
            // Ignore
          }
        };
      }

      capture.onstop = () => {
        if (segmentStartedAtRef.current > 0) {
          elapsedBeforeResumeMsRef.current += Math.max(0, Date.now() - segmentStartedAtRef.current);
          segmentStartedAtRef.current = 0;
          secondsRef.current = Math.floor(elapsedBeforeResumeMsRef.current / 1000);
        }
        stopMediaHardware();
        if (!aliveRef.current || cancellingRef.current) {
          partsRef.current = [];
          return;
        }
        const blob = new Blob(partsRef.current, { type: mimeRef.current });
        partsRef.current = [];
        void blob
          .arrayBuffer()
          .then(buf => {
            if (!aliveRef.current) return;
            const raw = new Uint8Array(buf);
            if (raw.byteLength < 12) {
              const abandoned = sessionIdRef.current;
              sessionIdRef.current = '';
              setBytes(0);
              setSeconds(0);
              setError(hardwareError || explainError('AUDIO_FORMAT_INVALID'));
              setState('idle');
              if (abandoned) onDiscarded?.(abandoned);
              return;
            }
            pendingBytesRef.current = raw;
            setBytes(raw.byteLength);
            if (hardwareError) {
              setError(hardwareError);
              setState('recovery');
              return;
            }
            return submitRecordedAudio(sessionIdRef.current, raw, mimeRef.current, secondsRef.current);
          })
          .catch(e => {
            if (!aliveRef.current) return;
            setError(explainError(e));
            setState('recovery');
          });
      };

      segmentStartedAtRef.current = Date.now();
      clockTimerRef.current = setInterval(() => {
        if (recorderRef.current?.state === 'recording' && segmentStartedAtRef.current > 0) {
          const totalSec = Math.floor((elapsedBeforeResumeMsRef.current + (Date.now() - segmentStartedAtRef.current)) / 1000);
          secondsRef.current = totalSec;
          if (aliveRef.current) setSeconds(totalSec);
          if (totalSec >= MAX_RECORDING_SECONDS) capture.stop();
        }
      }, 500);

      capture.start(1000);
      setState('recording');
    } catch (e) {
      stopMediaHardware();
      void api.call('meetingAudioRecordCancel').catch(() => {});
      const abandoned = sessionIdRef.current;
      sessionIdRef.current = '';
      if (abandoned) onDiscarded?.(abandoned);
      if (!aliveRef.current) return;
      const code = e instanceof Error ? e.message : '';
      if (code === 'CANCELLED') {
        setState('idle');
      } else {
        setError(mapMicError(e));
        setState('idle');
      }
    }
  }, [api, ensureSession, onDiscarded, state, stopMediaHardware, submitRecordedAudio]);

  const togglePause = useCallback(() => {
    const rec = recorderRef.current;
    if (!rec) return;
    try {
      if (rec.state === 'recording') {
        rec.pause();
        if (segmentStartedAtRef.current > 0) {
          elapsedBeforeResumeMsRef.current += Math.max(0, Date.now() - segmentStartedAtRef.current);
          segmentStartedAtRef.current = 0;
        }
        setState('paused');
      } else if (rec.state === 'paused') {
        rec.resume();
        segmentStartedAtRef.current = Date.now();
        setState('recording');
      }
    } catch (e) {
      setError(explainError(e));
    }
  }, []);

  const stopAndTranscribe = useCallback(() => {
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch (e) {
        setError(explainError(e));
      }
    }
  }, []);

  const cancelTranscribe = useCallback(() => {
    if (stateRef.current !== 'transcribing') return;
    void api?.call('meetingAudioRecordCancel', { keepTicket: true }).catch(() => {});
    setProgress(undefined);
    setError(t('ยกเลิกการถอดเสียงแล้ว สามารถลองใหม่หรือบันทึกไฟล์เสียงลงเครื่องได้'));
    setState('recovery');
  }, [api]);

  const retryTranscribe = useCallback(async () => {
    const payload = pendingBytesRef.current;
    if (!payload || !sessionIdRef.current) return;
    await submitRecordedAudio(sessionIdRef.current, payload, mimeRef.current, secondsRef.current);
  }, [submitRecordedAudio]);

  const saveLocal = useCallback(async () => {
    const payload = pendingBytesRef.current;
    if (!api || !payload) return;
    try {
      const res = await api.call('meetingAudioSaveRecording', { bytes: payload, mime: mimeRef.current });
      if (res?.saved) onSaved?.(t('บันทึกไฟล์เสียงประชุมลงเครื่องแล้ว'));
    } catch (e) {
      setError(explainError(e));
    }
  }, [api, onSaved]);

  const discard = useCallback(() => {
    cancellingRef.current = true;
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        // Ignore
      }
    }
    stopMediaHardware();
    const abandoned = sessionIdRef.current;
    sessionIdRef.current = '';
    partsRef.current = [];
    pendingBytesRef.current = undefined;
    setBytes(0);
    setSeconds(0);
    secondsRef.current = 0;
    elapsedBeforeResumeMsRef.current = 0;
    segmentStartedAtRef.current = 0;
    setError('');
    setState('idle');
    void api?.call('meetingAudioRecordCancel').catch(() => {});
    if (abandoned) onDiscarded?.(abandoned);
  }, [api, onDiscarded, stopMediaHardware]);

  return {
    state,
    seconds,
    bytes,
    level,
    error,
    progress,
    start,
    togglePause,
    stopAndTranscribe,
    cancelTranscribe,
    retryTranscribe,
    saveLocal,
    discard,
  };
}

export function MeetingRecorderBar({ recorder }: { recorder: MeetingRecorderController }) {
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  useEffect(() => {
    if (recorder.state === 'idle' || recorder.state === 'starting' || recorder.state === 'transcribing') {
      setConfirmDiscard(false);
    }
  }, [recorder.state]);

  if (recorder.state === 'idle' && !recorder.error) return null;
  if (recorder.state === 'idle' && recorder.error) {
    return (
      <div className="meeting-recorder-bar recovery" role="alert">
        <Mic size={15} />
        <span className="recorder-status-text">{recorder.error}</span>
        <button type="button" className="icon" aria-label={t('ปิดแจ้งเตือนเสียง')} onClick={recorder.discard}>
          <X size={14} />
        </button>
      </div>
    );
  }
  const stateAnnouncement =
    recorder.state === 'starting'
      ? t('กำลังเตรียมไมโครโฟน…')
      : recorder.state === 'recording'
        ? t('กำลังอัดเสียงประชุม')
        : recorder.state === 'paused'
          ? t('พักชั่วคราว')
          : recorder.state === 'transcribing'
            ? t('กำลังถอดข้อความจากเสียงประชุม…')
            : recorder.error || t('ถอดข้อความจากไฟล์เสียงประชุมไม่สำเร็จ กรุณาตรวจว่าไฟล์มีเสียงพูดชัดเจนและบัญชี AI พร้อมใช้งาน');

  return (
    <div className={`meeting-recorder-bar ${recorder.state}`}>
      {/* Announce discrete recorder state transitions only — never re-read the 1-second timer aloud to screen readers. */}
      <span className="sr-only" role="status" aria-live="polite">
        {stateAnnouncement}
      </span>
      {recorder.state === 'starting' && (
        <>
          <LoaderCircle size={15} className="spin" />
          <span className="recorder-status-text">{t('กำลังเตรียมไมโครโฟน…')}</span>
        </>
      )}
      {(recorder.state === 'recording' || recorder.state === 'paused') && (
        <>
          <span className={`recorder-dot ${recorder.state}`} aria-hidden="true" />
          <span className="recorder-timer">{formatRecordingDuration(recorder.seconds)}</span>
          <span className="recorder-meter" aria-hidden="true">
            <span className="recorder-meter-fill" style={{ width: `${Math.round(Math.max(0.08, recorder.level) * 100)}%` }} />
          </span>
          <span className="small muted recorder-size">
            {recorder.state === 'paused' ? t('พักชั่วคราว') : formatMegabytes(recorder.bytes)}
          </span>
          <div className="recorder-actions">
            <button type="button" className="quiet" onClick={recorder.togglePause}>
              {recorder.state === 'paused' ? <Play size={14} /> : <Pause size={14} />}
              {recorder.state === 'paused' ? t('อัดต่อ') : t('พัก')}
            </button>
            <button type="button" className="primary recorder-stop" onClick={recorder.stopAndTranscribe}>
              <Square size={13} />
              {t('หยุดและถอดเสียง')}
            </button>
            {confirmDiscard ? (
              <span className="recorder-confirm-discard">
                <button
                  type="button"
                  className="danger"
                  onClick={() => {
                    setConfirmDiscard(false);
                    recorder.discard();
                  }}
                >
                  {t('ยืนยันทิ้งเสียง')}
                </button>
                <button type="button" className="quiet" onClick={() => setConfirmDiscard(false)}>
                  {t('เก็บไว้')}
                </button>
              </span>
            ) : (
              <button
                type="button"
                className="icon"
                aria-label={t('ยกเลิกการอัดเสียง')}
                title={t('ยกเลิกการอัดเสียง')}
                onClick={() => setConfirmDiscard(true)}
              >
                <X size={14} />
              </button>
            )}
          </div>
        </>
      )}
      {recorder.state === 'transcribing' && (
        <>
          <LoaderCircle size={15} className="spin" />
          <span className="recorder-status-text">
            {recorder.progress && recorder.progress.totalChunks > 0
              ? t(
                  'กำลังถอดเสียงในเครื่อง ช่วงที่ {0}/{1} ({2}%)…',
                  recorder.progress.chunk,
                  recorder.progress.totalChunks,
                  recorder.progress.percent,
                )
              : t('กำลังถอดข้อความจากเสียงประชุม ({0})…', formatRecordingDuration(recorder.seconds))}
          </span>
          <div className="recorder-actions">
            <button type="button" className="quiet" onClick={recorder.cancelTranscribe}>
              {t('ยกเลิก')}
            </button>
          </div>
        </>
      )}
      {recorder.state === 'recovery' && (
        <>
          <Mic size={15} />
          <span className="recorder-status-text">
            {recorder.error || t('ถอดข้อความจากไฟล์เสียงประชุมไม่สำเร็จ กรุณาตรวจว่าไฟล์มีเสียงพูดชัดเจนและบัญชี AI พร้อมใช้งาน')}
          </span>
          <div className="recorder-actions">
            <button type="button" className="quiet" onClick={() => void recorder.retryTranscribe()}>
              <RotateCcw size={14} />
              {t('ลองถอดเสียงอีกครั้ง')}
            </button>
            <button type="button" className="quiet" onClick={() => void recorder.saveLocal()}>
              <Download size={14} />
              {t('บันทึกไฟล์เสียงลงเครื่อง')}
            </button>
            {confirmDiscard ? (
              <span className="recorder-confirm-discard">
                <button
                  type="button"
                  className="danger"
                  onClick={() => {
                    setConfirmDiscard(false);
                    recorder.discard();
                  }}
                >
                  {t('ยืนยันทิ้งเสียง')}
                </button>
                <button type="button" className="quiet" onClick={() => setConfirmDiscard(false)}>
                  {t('เก็บไว้')}
                </button>
              </span>
            ) : (
              <button
                type="button"
                className="icon"
                aria-label={t('ทิ้งไฟล์เสียงที่อัด')}
                title={t('ทิ้งไฟล์เสียงที่อัด')}
                onClick={() => setConfirmDiscard(true)}
              >
                <X size={14} />
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
