import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Download, FileAudio, FileText, LoaderCircle, Mic, Paperclip, Sparkles, X } from './icons';
import { ConfirmDialog } from './ui';
import { MeetingRecorderBar, useMeetingRecorder } from './meeting-recorder';
import { canTranscribeAudioWithConnection, canTranscribeMeetingAudio, resolveEffectiveAudioMode } from './connection-capabilities';
import type { Attachment, Connection, DesktopAPI, LocalWhisperModelId, LocalWhisperProgress, LocalWhisperStatus } from './types';
import {
  DOCUMENT_TOOLS,
  documentTool,
  fieldExample,
  type DocumentField,
  type DocumentToolId,
  type DocumentAttachmentRole,
} from './document-tools';
import { connectionName, errorText } from './messages';
import { t } from './i18n';
import { skillDisplayName } from './skill-display';
import { ThaiText } from './thai-text';
import './document-tools.css';
import { blankInvitationRecipient, type InvitationPresentation, type InvitationRecipient } from './invitation';
import { InvitationQrLinks, InvitationRegister, invalidInvitationLinks } from './invitation-links';

/**
 * The invitation form follows the printed letter from top to bottom, so staff fill each part where they will
 * later see it. RSVP links and source notes are placed by `InvitationFormSections` itself.
 */
const INVITATION_SECTIONS: readonly { title: string; hint: string; keys: readonly string[] }[] = [
  { title: 'หัวหนังสือ', hint: 'ส่วนบนสุดของหนังสือ: เลขที่ ส่วนราชการเจ้าของหนังสือ และวันที่', keys: ['number', 'unit', 'date'] },
  {
    title: 'เรื่องและผู้รับ',
    hint: 'เรื่อง คำขึ้นต้น (เรียน) อ้างถึง และสิ่งที่ส่งมาด้วย',
    keys: ['subject', 'recipient', 'recipientPosition', 'references'],
  },
  {
    title: 'เนื้อความ',
    hint: 'เหตุที่มีหนังสือ วันจัดงาน ความประสงค์ และกำหนดตอบรับ',
    keys: ['background', 'schedule', 'content', 'rsvpDeadline'],
  },
  { title: 'ท้ายหนังสือ', hint: 'ผู้ลงนาม ผู้ประสานงาน และ QR ท้ายหนังสือ', keys: ['signer', 'contact'] },
];
const INVITATION_PLACED = new Set(['rsvpUrl', 'venueUrl', 'sources', ...INVITATION_SECTIONS.flatMap(s => s.keys)]);
const INVITATION_WIDE = new Set(['subject', 'schedule']);

// Form examples are display text only. They never become form values or source evidence.
export type DocumentAttachment = { sessionId: string; file: Attachment };
export type DocumentForm = {
  values: Record<string, string>;
  variant: string;
  recipients?: InvitationRecipient[];
  /** Invitation only: one addressee in the letter fields, or one letter per row of the register. */
  recipientMode?: 'single' | 'multi';
  source?: DocumentAttachment;
  sourceRole?: DocumentAttachmentRole;
};
export function DocumentTools({
  api,
  connections,
  connectionId,
  chooseConnection,
  attach,
  attachAudio,
  createAudioSession,
  detach,
  localWhisper,
  whisperProgress,
  audioEngine = 'auto',
  onAudioEngineChange,
  onInstallWhisper,
  onCancelWhisper,
  draft,
  existingDraft,
  revise,
  consumedTask,
  busy,
  onError,
  onNotify,
  openAiSettings,
}: {
  api?: DesktopAPI;
  connections: Connection[];
  connectionId: string;
  chooseConnection: (id: string) => void;
  attach: (id: DocumentToolId) => Promise<DocumentAttachment | null>;
  attachAudio?: (id: DocumentToolId) => Promise<DocumentAttachment | null>;
  createAudioSession?: (id: DocumentToolId) => Promise<string | undefined>;
  detach?: (sessionId: string, fileId: string) => Promise<void>;
  localWhisper?: LocalWhisperStatus | null;
  whisperProgress?: LocalWhisperProgress | null;
  audioEngine?: 'auto' | 'local' | 'ai';
  onAudioEngineChange?: (engine: 'auto' | 'local' | 'ai') => Promise<void> | void;
  onInstallWhisper?: (modelId?: LocalWhisperModelId) => Promise<LocalWhisperStatus | undefined>;
  onCancelWhisper?: () => Promise<void> | void;
  draft: (id: DocumentToolId, form: DocumentForm) => Promise<void>;
  existingDraft?: { id: string; tool: DocumentToolId; title: string };
  revise: (id: string, request: string) => Promise<boolean>;
  consumedTask: string;
  busy: boolean;
  onError: (error: unknown) => void;
  onNotify?: (message: string, kind?: 'info' | 'error') => void;
  openAiSettings: () => void;
}) {
  const [selected, setSelected] = useState<DocumentToolId>(() => existingDraft?.tool || 'tor');
  const [forms, setForms] = useState<Partial<Record<DocumentToolId, DocumentForm>>>({});
  const [working, setWorking] = useState(false);
  const [revisionRequest, setRevisionRequest] = useState('');
  const [clearConfirm, setClearConfirm] = useState(false);
  const profile = documentTool(selected)!;
  const form = forms[selected] || { values: {}, variant: profile.variants[0].id };
  const ready = connections.filter(c => c.ready);
  const connected = ready.some(c => c.id === connectionId);
  const ensureMinutesAudioSession = useCallback(
    () => (createAudioSession ? createAudioSession('minutes') : Promise.resolve(undefined)),
    [createAudioSession],
  );
  const onMinutesAudioAttached = useCallback((sessionId: string, file: Attachment) => {
    setForms(current => {
      const existing = current.minutes || { values: {}, variant: documentTool('minutes')!.variants[0].id };
      return { ...current, minutes: { ...existing, source: { sessionId, file }, sourceRole: 'source' } };
    });
  }, []);
  const onMinutesAudioSaved = useCallback((message: string) => onNotify?.(message, 'info'), [onNotify]);
  const onMinutesAudioDiscarded = useCallback(
    (sessionId: string) => {
      if (api && sessionId) void api.call('remove', { id: sessionId }).catch(() => {});
    },
    [api],
  );
  const [attachingAudio, setAttachingAudio] = useState(false);
  const currentConnection = ready.find(c => c.id === connectionId);
  const whisperInstalled = Boolean(localWhisper?.installed);
  const aiAudioSupported = canTranscribeAudioWithConnection(currentConnection);
  const audioSupported = canTranscribeMeetingAudio(currentConnection, whisperInstalled);
  const effectiveAudioMode = resolveEffectiveAudioMode(currentConnection, whisperInstalled, audioEngine);
  const meetingRecorder = useMeetingRecorder({
    api,
    connectionId,
    connection: currentConnection,
    localWhisperInstalled: whisperInstalled,
    audioEngine,
    ensureSession: ensureMinutesAudioSession,
    onAttached: onMinutesAudioAttached,
    onSaved: onMinutesAudioSaved,
    onDiscarded: onMinutesAudioDiscarded,
  });
  const recordingBusy = meetingRecorder.state !== 'idle';
  const disabled = busy || working || recordingBusy;
  const canChangeAi = !busy && !working && (!recordingBusy || meetingRecorder.state === 'recovery');
  const invitation = selected === 'letter' && form.variant === 'invitation';
  const links: InvitationPresentation = {
    rsvpUrl: form.values.rsvpUrl || '',
    venueUrl: form.values.venueUrl || '',
    ...(form.recipients?.length ? { recipients: form.recipients } : {}),
  };
  const invalidLinks = invitation && invalidInvitationLinks(links).length > 0;
  const hasRecipients = Boolean(invitation && form.recipients?.some(r => r.recipient.trim() || r.position.trim() || r.number.trim()));
  const hasInput =
    profile.fields.some(f => (!f.invitationOnly || invitation) && (form.values[f.key] || '').trim()) ||
    hasRecipients ||
    Boolean(form.source?.file.usable);
  const templateAllowed = Boolean(form.source?.file.templateReady && !invitation);
  const sourceBlocked = Boolean(
    form.source &&
    (!form.source.file.usable ||
      (form.sourceRole === 'template' && !templateAllowed) ||
      (form.sourceRole !== 'template' && form.source.file.sourceUsable === false)),
  );
  // The same checks that disable the draft button, worded for staff so a grey button never goes unexplained.
  const blockedReason = disabled
    ? ''
    : !connected
      ? t('เลือก AI ที่เชื่อมต่อแล้วด้านล่างก่อน')
      : sourceBlocked
        ? t('ไฟล์แนบส่งให้ AI ไม่ได้ ให้นำออกหรือแนบไฟล์อื่นก่อน')
        : invalidLinks
          ? t('ตรวจลิงก์ QR ให้ขึ้นต้นด้วย http:// หรือ https://')
          : !hasInput
            ? t('กรอกอย่างน้อยหนึ่งช่อง หรือแนบต้นเรื่อง แล้วจึงให้ AI ร่าง')
            : '';
  const update = (patch: Partial<DocumentForm>) => setForms(old => ({ ...old, [selected]: { ...form, ...patch } }));
  const placeholder = (f: DocumentField) => {
    const example = fieldExample(selected, f.key, form.variant);
    return example ? t('เช่น {0} (เว้นไว้ได้)', t(example)) : t('เว้นได้หากยังไม่มีข้อมูล');
  };
  const renderField = (f: DocumentField, className = f.multiline ? 'wide' : '') => (
    <label key={f.key} className={className}>
      {t(f.label)}
      {f.multiline ? (
        <textarea
          aria-label={t(f.label)}
          rows={3}
          maxLength={6000}
          value={form.values[f.key] || ''}
          disabled={disabled}
          placeholder={placeholder(f)}
          onChange={e => update({ values: { ...form.values, [f.key]: e.target.value } })}
        />
      ) : (
        <input
          aria-label={t(f.label)}
          maxLength={6000}
          value={form.values[f.key] || ''}
          disabled={disabled}
          placeholder={placeholder(f)}
          onChange={e => update({ values: { ...form.values, [f.key]: e.target.value } })}
        />
      )}
      {f.missingAction === 'draft-proposal' && <small className="muted">{t('AI ช่วยเสนอร่างให้พิจารณา')}</small>}
      {f.hint && <small className="muted">{t(f.hint)}</small>}
    </label>
  );
  useEffect(() => {
    if (existingDraft?.tool && !recordingBusy) setSelected(existingDraft.tool);
  }, [existingDraft?.id, existingDraft?.tool, recordingBusy]);
  useEffect(() => setRevisionRequest(''), [existingDraft?.id, selected]);
  // Consent is handled by the normal send dialog. Only a started send consumes the attachment.
  useEffect(() => {
    if (!consumedTask) return;
    setForms(old =>
      Object.fromEntries(
        Object.entries(old).map(([id, f]) => [
          id,
          f?.source?.sessionId === consumedTask ? { ...f, source: undefined, sourceRole: undefined } : f,
        ]),
      ),
    );
  }, [consumedTask]);
  async function run(task: () => Promise<void>) {
    setWorking(true);
    try {
      await task();
    } catch (e) {
      onError(e);
    } finally {
      setWorking(false);
    }
  }
  return (
    <div className="document-tools">
      {clearConfirm && (
        <ConfirmDialog
          title={t('ล้างข้อมูลในฟอร์มนี้หรือไม่?')}
          confirmLabel={t('ล้างฟอร์ม')}
          focusCancel
          onCancel={() => setClearConfirm(false)}
          onConfirm={() => {
            const attached = form.source;
            setClearConfirm(false);
            setForms(old => ({ ...old, [selected]: { values: {}, variant: profile.variants[0].id } }));
            if (attached && detach) void run(() => detach(attached.sessionId, attached.file.id));
          }}
        >
          <p>{t('ข้อมูลที่กรอกไว้และไฟล์แนบในแบบฟอร์มนี้จะถูกล้าง')}</p>
        </ConfirmDialog>
      )}
      <h1 className="sr-only">{t('เครื่องมือร่างเอกสาร')}</h1>
      <div className="document-tool-picker" role="group" aria-label={t('ชนิดเอกสาร')}>
        {DOCUMENT_TOOLS.map(p => (
          <button
            key={p.id}
            aria-pressed={selected === p.id}
            disabled={disabled}
            className={selected === p.id ? 'active' : ''}
            onClick={() => setSelected(p.id)}
          >
            <FileText size={18} />
            <strong>{t(p.title)}</strong>
            <small>
              <ThaiText text={t(p.description)} />
            </small>
          </button>
        ))}
      </div>
      <form
        className="document-form"
        onSubmit={e => {
          e.preventDefault();
          if (!disabled && connected && hasInput && !sourceBlocked && !invalidLinks) void run(() => draft(selected, form));
        }}
      >
        <header>
          {/* The selected card above already names the document; the heading stays for screen readers. */}
          <h2 className="sr-only">{t(profile.title)}</h2>
          <p className="small muted">
            {selected === 'tor'
              ? t('เลือกประเภทงานให้ตรงต้นเรื่อง หากไม่มีแบบหน่วยงานจะใช้โครงร่าง TOR และแยกข้อมูลที่ต้องยืนยัน')
              : selected === 'other'
                ? t('ระบุประเภทและผลลัพธ์ที่ต้องการ แนบต้นเรื่องได้ ส่งออกเป็น Word/PDF แล้วให้เจ้าของเรื่องตรวจ ก่อนออกเลขหรือลงนาม')
                : invitation
                  ? t('หนังสือเชิญใช้มาตรฐาน STeP ทั้งภาษาและการจัดหน้า')
                  : t('แนบไฟล์ Word จาก MIS เป็นแม่แบบได้ เพื่อรักษารูปแบบต้นฉบับ หากไม่แนบจะใช้แบบร่างทั่วไป')}
          </p>
        </header>
        {existingDraft?.tool === selected && (
          <section className="document-revision">
            <h3>{t('ปรับร่างเดิม')}</h3>
            <p className="small muted">{t('ร่างที่กำลังแก้: {0}', existingDraft.title)}</p>
            <label>
              {t('ระบุเฉพาะส่วนที่ต้องการปรับ')}
              <textarea
                aria-label={t('ระบุเฉพาะส่วนที่ต้องการปรับ')}
                value={revisionRequest}
                maxLength={6000}
                disabled={disabled}
                onChange={e => setRevisionRequest(e.target.value)}
              />
            </label>
            <p className="small muted">{t('ใช้ร่างล่าสุดและข้อความที่คุณแก้ไว้ คงส่วนอื่นไว้ให้ตรวจเทียบก่อนใช้')}</p>
            <button
              type="button"
              className="quiet"
              disabled={disabled || !connected || !revisionRequest.trim()}
              onClick={() =>
                void run(async () => {
                  if (await revise(existingDraft.id, revisionRequest.trim())) setRevisionRequest('');
                })
              }
            >
              {t('ปรับร่างเดิม')}
            </button>
          </section>
        )}
        <div className="document-form-options">
          <label>
            {t('ชนิด / เรื่อง')}
            <select
              aria-label={t('ชนิด / เรื่อง')}
              value={form.variant}
              disabled={disabled}
              onChange={e => {
                const nextVariant = e.target.value;
                const nextInvitation = selected === 'letter' && nextVariant === 'invitation';
                const patch: Partial<DocumentForm> = { variant: nextVariant };
                if (!nextInvitation && form.recipients?.length) {
                  const row = form.recipients.length === 1 ? form.recipients[0] : undefined;
                  patch.recipients = undefined;
                  patch.recipientMode = undefined;
                  if (row)
                    patch.values = {
                      ...form.values,
                      ...(form.values.number?.trim() ? {} : { number: row.number }),
                      ...(form.values.recipient?.trim() ? {} : { recipient: row.recipient }),
                    };
                }
                if (nextInvitation && form.sourceRole === 'template') patch.sourceRole = 'source';
                update(patch);
              }}
            >
              {profile.variants.map(v => (
                <option key={v.id} value={v.id}>
                  {t(v.label)}
                </option>
              ))}
            </select>
          </label>
          {(hasInput || Boolean(form.source)) && (
            <button type="button" className="quiet" disabled={disabled} onClick={() => setClearConfirm(true)}>
              {t('ล้างฟอร์ม')}
            </button>
          )}
        </div>
        {!connected && (
          <p className="small">
            {t('เพิ่มหรือเลือกบัญชี AI เพื่อร่างใน Desktop')}{' '}
            <button type="button" className="quiet" onClick={openAiSettings}>
              {t('เชื่อมต่อ AI')}
            </button>
          </p>
        )}
        <details className="document-skill-info">
          <summary>{t('ขั้นตอนที่ใช้ร่างและตรวจข้อมูล')}</summary>
          <p>
            {t('Skill หลัก:')} <strong title={profile.skill}>{skillDisplayName(profile.skill)}</strong>
            {profile.supportSkills.length > 0 && (
              <>
                {' '}
                · {t('ร่วมกับ')} {profile.supportSkills.map(skillDisplayName).join(', ')}
              </>
            )}
          </p>
          <p className="small muted">
            {t(
              'ใช้โครงสร้าง กติกา และการตรวจแหล่งข้อมูลของ Skill พร้อมแม่แบบเพื่อร่าง หากยังไม่มีแบบหน่วยงานที่ยืนยันแล้ว ระบบจะระบุไว้ให้ตรวจ',
            )}
          </p>
        </details>
        <div className="document-source">
          <div className="document-source-actions">
            <button
              type="button"
              className="quiet"
              disabled={disabled || !connected || Boolean(form.source)}
              onClick={() =>
                void run(async () => {
                  const source = await attach(selected);
                  if (source) update({ source, sourceRole: source.file.templateReady ? 'template' : 'source' });
                })
              }
            >
              <Paperclip size={16} />
              {t('แนบต้นเรื่อง / แบบฟอร์มหน่วยงาน')}
            </button>
            {selected === 'minutes' && api && (
              <>
                <button
                  type="button"
                  className="quiet"
                  disabled={disabled || !connected || !audioSupported || Boolean(form.source)}
                  title={
                    audioSupported
                      ? t('อัดเสียงประชุมสดจากไมโครโฟน แล้วถอดเทปสรุปมติ (สูงสุด 60 นาที)')
                      : t(
                          'บัญชี AI ที่เลือกยังไม่รองรับการถอดเสียงโดยตรง — ติดตั้งตัวถอดเสียงภาษาไทยในเครื่อง (Typhoon ASR ออฟไลน์) หรือเลือก Antigravity / Gemini API / OpenAI API ด้านล่าง',
                        )
                  }
                  onClick={() => void meetingRecorder.start()}
                >
                  <Mic size={16} />
                  {t('อัดเสียงประชุมสด')}
                </button>
                {attachAudio && (
                  <button
                    type="button"
                    className="quiet"
                    disabled={disabled || !connected || !audioSupported || Boolean(form.source)}
                    title={
                      audioSupported
                        ? t('แนบไฟล์เสียงประชุมเพื่อถอดเทปและสรุปมติ (MP3, M4A, WAV)')
                        : t(
                            'บัญชี AI ที่เลือกยังไม่รองรับการถอดเสียงโดยตรง — ติดตั้งตัวถอดเสียงภาษาไทยในเครื่อง (Typhoon ASR ออฟไลน์) หรือเลือก Antigravity / Gemini API / OpenAI API ด้านล่าง',
                          )
                    }
                    onClick={() =>
                      void run(async () => {
                        setAttachingAudio(true);
                        try {
                          const source = await attachAudio('minutes');
                          if (source) update({ source, sourceRole: 'source' });
                        } finally {
                          setAttachingAudio(false);
                        }
                      })
                    }
                  >
                    {attachingAudio ? <LoaderCircle size={16} className="spin" /> : <FileAudio size={16} />}
                    {attachingAudio
                      ? whisperProgress?.phase === 'transcribing' && whisperProgress.totalChunks
                        ? t(
                            'กำลังถอดเสียงในเครื่อง ช่วงที่ {0}/{1} ({2}%)…',
                            whisperProgress.chunk || 1,
                            whisperProgress.totalChunks,
                            whisperProgress.percent,
                          )
                        : t('กำลังถอดข้อความจากไฟล์เสียง…')
                      : t('แนบไฟล์เสียงประชุม')}
                  </button>
                )}
              </>
            )}
          </div>
          {selected === 'minutes' && connected && audioSupported && !form.source && !recordingBusy && (
            <div className="minutes-audio-engine-row" role="note">
              <span className="small muted">
                {effectiveAudioMode === 'local'
                  ? localWhisper?.engine === 'sherpa-onnx'
                    ? t('ช่องทางถอดเสียง: Typhoon ASR ในเครื่อง (ออฟไลน์ · ไม่ส่งเสียงออกนอกเครื่อง)')
                    : t('ช่องทางถอดเสียง: Whisper ในเครื่อง (ออฟไลน์ · ไม่ส่งเสียงออกนอกเครื่อง)')
                  : t('ช่องทางถอดเสียง: {0}', currentConnection ? connectionName(currentConnection) : '')}
              </span>
              {whisperInstalled && aiAudioSupported && onAudioEngineChange && (
                <select
                  aria-label={t('เลือกช่องทางถอดเสียงประชุม')}
                  className="minutes-audio-engine-select"
                  value={audioEngine}
                  disabled={disabled}
                  onChange={e => void onAudioEngineChange(e.target.value as 'auto' | 'local' | 'ai')}
                >
                  <option value="auto">{t('อัตโนมัติ (ออฟไลน์ก่อน)')}</option>
                  <option value="local">
                    {localWhisper?.engine === 'sherpa-onnx' ? t('Typhoon ASR ในเครื่อง (ออฟไลน์)') : t('Whisper ในเครื่อง (ออฟไลน์)')}
                  </option>
                  <option value="ai">{t('ใช้ AI ที่เลือก')}</option>
                </select>
              )}
            </div>
          )}
          {selected === 'minutes' && connected && !audioSupported && !form.source && !recordingBusy && (
            <div className="audio-capability-hint audio-whisper-card" role="note">
              <p>
                {t(
                  'บัญชี AI ที่เลือกยังไม่รองรับการถอดเสียงโดยตรง — ติดตั้ง Typhoon ASR ในเครื่อง (ออฟไลน์ · ~162 MB · เร็วและแม่นยำภาษาไทย) เพื่อใช้ได้กับทุก AI ทั้ง Claude, Antigravity และ Ollama หรือเลือก Antigravity / Gemini API / OpenAI API ด้านล่าง',
                )}
              </p>
              {localWhisper?.enabled !== false && localWhisper?.supported && onInstallWhisper && (
                <div className="audio-whisper-actions">
                  {localWhisper.installing ? (
                    <>
                      <span className="small">
                        {whisperProgress?.phase === 'runtime'
                          ? t('กำลังดาวน์โหลดโปรแกรมถอดเสียง ({0}%)…', whisperProgress.percent)
                          : whisperProgress?.phase === 'extracting'
                            ? t('กำลังแตกไฟล์และตรวจรหัส SHA-256…')
                            : whisperProgress?.phase === 'model'
                              ? t('กำลังดาวน์โหลดโมเดลภาษาไทย ({0}%)…', whisperProgress.percent)
                              : t('กำลังเตรียมติดตั้งตัวถอดเสียงในเครื่อง…')}
                      </span>
                      <div className="whisper-progress-track" aria-hidden="true">
                        <div className="whisper-progress-fill" style={{ width: `${Math.max(4, whisperProgress?.percent || 0)}%` }} />
                      </div>
                      {onCancelWhisper && (
                        <button type="button" className="quiet" onClick={() => void onCancelWhisper()}>
                          {t('ยกเลิก')}
                        </button>
                      )}
                    </>
                  ) : (
                    (() => {
                      const preferredModel: LocalWhisperModelId =
                        localWhisper.availableModels?.find(m => m.recommended && m.supported)?.id ||
                        localWhisper.availableModels?.find(m => m.supported)?.id ||
                        'typhoon-asr-realtime';
                      return (
                        <button
                          type="button"
                          className="quiet"
                          disabled={disabled}
                          onClick={() =>
                            void run(async () => {
                              await onInstallWhisper(preferredModel);
                            })
                          }
                        >
                          <Download size={15} />
                          {preferredModel === 'typhoon-asr-realtime'
                            ? t('ติดตั้งตัวถอดเสียงภาษาไทยในเครื่อง (Typhoon ASR · ~162 MB)')
                            : t('ติดตั้งตัวถอดเสียงในเครื่อง (Whisper · 547 MB)')}
                        </button>
                      );
                    })()
                  )}
                </div>
              )}
              {localWhisper && !localWhisper.supported && localWhisper.platformNote && (
                <p className="small muted">{localWhisper.platformNote}</p>
              )}
            </div>
          )}
          {/* Always keep recorder controls visible when active/recovering so switching draft types never deadlocks a live mic. */}
          {(selected === 'minutes' || recordingBusy || Boolean(meetingRecorder.error)) && <MeetingRecorderBar recorder={meetingRecorder} />}
          {form.source && (
            <div className="document-source-preview">
              <strong>{form.source.file.name}</strong>
              <button
                type="button"
                className="icon"
                aria-label={t('นำต้นเรื่องออก')}
                disabled={disabled}
                onClick={() =>
                  void run(async () => {
                    if (form.source && detach) await detach(form.source.sessionId, form.source.file.id);
                    update({ source: undefined, sourceRole: undefined });
                  })
                }
              >
                <X size={16} />
              </button>
              <p className={form.source.file.usable ? 'small muted' : 'small error'}>{form.source.file.status}</p>
              {!form.source.file.audio && (
                <label>
                  {t('ใช้ไฟล์แนบเป็น')}
                  <select
                    aria-label={t('ใช้ไฟล์แนบเป็น')}
                    disabled={disabled}
                    value={form.sourceRole || 'source'}
                    onChange={e => update({ sourceRole: e.target.value as DocumentAttachmentRole })}
                  >
                    <option value="source">{t('ต้นเรื่องของงานนี้')}</option>
                    <option value="template" disabled={!templateAllowed}>
                      {templateAllowed
                        ? t('แบบฟอร์ม / ตัวอย่าง (ใช้เฉพาะโครงสร้าง)')
                        : t('แบบฟอร์ม / ตัวอย่าง (รองรับเฉพาะไฟล์ Word .docx ที่ตรวจโครงสร้างแล้ว)')}
                    </option>
                  </select>
                </label>
              )}
              {form.sourceRole === 'template' && (
                <p className="small muted">
                  {t(
                    invitation
                      ? 'หนังสือเชิญใช้มาตรฐาน STeP ทั้งภาษาและการจัดหน้า'
                      : 'เลือกแม่แบบ DOCX ข้อมูลตัวอย่างไม่ส่งให้ AI รักษาฟอนต์ ตาราง ระยะขอบและตราของแบบเมื่อส่งออก DOCX ส่วน PDF ให้เปิดจาก Word หลังตรวจหน้า',
                  )}
                </p>
              )}
              {form.sourceRole !== 'template' && form.source.file.sourceUsable === false && (
                <p className="small error">{t('ไฟล์นี้ใช้เป็นแม่แบบได้เท่านั้น หากใช้เป็นต้นเรื่องให้แนบข้อความที่ตรวจแล้ว')}</p>
              )}
              {form.source.file.usable && (
                <details>
                  <summary>{t('ดูข้อความต้นเรื่องก่อนส่ง')}</summary>
                  <pre>{form.source.file.preview || t('ไม่มีข้อความที่อ่านได้')}</pre>
                </details>
              )}
              {!form.source.file.usable && (
                <p className="small">
                  {(form.source.file.reason && errorText[form.source.file.reason]) ||
                    t('ไฟล์นี้ส่งให้ AI ไม่ได้ ให้นำออกหรือแนบไฟล์อื่นก่อนร่าง')}
                </p>
              )}
            </div>
          )}
          <p className="small muted">{t('แนบได้ 1 ไฟล์ หรือวางข้อมูลด้านล่าง · ส่งให้ AI ตามการตั้งค่าความเป็นส่วนตัว')}</p>
        </div>
        {invitation && <p className="small muted">{t('กรอกเท่าที่ทราบ ตัวอย่างในช่องมีไว้ดูวิธีกรอก')}</p>}
        {invitation ? (
          <InvitationFormSections fields={profile.fields} form={form} disabled={disabled} update={update} renderField={renderField} />
        ) : (
          <div className="document-fields">{profile.fields.filter(f => !f.invitationOnly).map(f => renderField(f))}</div>
        )}
        {/* Sticky: the only primary action stays in reach on a form that is several screens tall. */}
        <footer className="document-form-actions">
          <p className="small muted">{t('การตรวจ อนุมัติ และลงนาม เป็นของเจ้าของเรื่อง')}</p>
          <div className="document-form-submit">
            {blockedReason && (
              <p id="document-draft-reason" className="small document-draft-reason" role="status">
                {blockedReason}
              </p>
            )}
            {/* Which AI drafts is a detail of the action, so it sits beside the button, not among the document's fields. */}
            <label className="document-ai-choice">
              <span>{t('AI ที่ใช้ร่าง')}</span>
              <select
                aria-label={t('AI ที่ใช้ร่าง')}
                value={connected ? connectionId : ''}
                disabled={!canChangeAi}
                onChange={e => chooseConnection(e.target.value)}
              >
                <option value="" disabled>
                  {t('เลือก AI ที่เชื่อมต่อแล้ว')}
                </option>
                {ready.map(c => (
                  <option key={c.id} value={c.id}>
                    {connectionName(c)}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="primary"
              type="submit"
              aria-describedby={blockedReason ? 'document-draft-reason' : undefined}
              disabled={disabled || !connected || !hasInput || sourceBlocked || invalidLinks}
            >
              {working ? <LoaderCircle size={17} className="spin" /> : <Sparkles size={17} />}
              {t('ให้ AI ร่างเอกสาร')}
            </button>
          </div>
        </footer>
      </form>
    </div>
  );
}

const limit = (value: string | undefined, max: number) => (value || '').trim().slice(0, max);

/** Invitation fields grouped and ordered like the printed letter: header, subject and addressee, body, closing. */
function InvitationFormSections({
  fields,
  form,
  disabled,
  update,
  renderField,
}: {
  fields: DocumentField[];
  form: DocumentForm;
  disabled: boolean;
  update: (patch: Partial<DocumentForm>) => void;
  renderField: (field: DocumentField, className?: string) => ReactNode;
}) {
  const byKey = new Map(fields.map(f => [f.key, f]));
  const recipients = form.recipients || [];
  const multi = form.recipientMode === 'multi' || recipients.length > 0;
  const field = (key: string, className?: string) => {
    const f = byKey.get(key);
    if (!f) return null;
    return renderField(f, className ?? (f.multiline || INVITATION_WIDE.has(key) ? 'wide' : ''));
  };
  // Moving between modes carries the addressee across instead of leaving a hidden value behind.
  const toMulti = () => {
    const v = form.values;
    const seed = {
      ...blankInvitationRecipient(),
      number: limit(v.number, 160),
      recipient: limit(v.recipient, 500),
      position: limit(v.recipientPosition, 500),
    };
    update({
      recipientMode: 'multi',
      recipients: recipients.length ? recipients : [seed],
      values: { ...v, number: '', recipient: '', recipientPosition: '' },
    });
  };
  const toSingle = () => {
    if (recipients.length > 1) return;
    const row = recipients[0];
    update({
      recipientMode: 'single',
      recipients: undefined,
      values: row ? { ...form.values, number: row.number, recipient: row.recipient, recipientPosition: row.position } : form.values,
    });
  };
  const sectionBody = (keys: readonly string[]) => {
    switch (keys[0]) {
      case 'number':
        return (
          <>
            {multi ? (
              <p className="small muted invitation-number-note">{t('เลขที่หนังสือแยกรายฉบับ กรอกในส่วนเรื่องและผู้รับ')}</p>
            ) : (
              field('number')
            )}
            {field('unit')}
            {field('date', 'invitation-date')}
          </>
        );
      case 'subject':
        return (
          <>
            {field('subject')}
            <fieldset className="invitation-recipient-mode wide" disabled={disabled}>
              <legend>{t('ส่งหนังสือถึง')}</legend>
              <label>
                <input
                  type="radio"
                  name="invitation-recipient-mode"
                  checked={!multi}
                  disabled={recipients.length > 1}
                  onChange={toSingle}
                />
                {t('ผู้รับคนเดียว')}
              </label>
              <label>
                <input type="radio" name="invitation-recipient-mode" checked={multi} onChange={toMulti} />
                {t('หลายหน่วยงาน (แยกเลขที่และผู้รับรายฉบับ)')}
              </label>
              {multi && recipients.length > 1 && <small className="muted">{t('ลบให้เหลือ 1 ฉบับก่อน จึงกลับไปแบบผู้รับคนเดียวได้')}</small>}
            </fieldset>
            {multi ? (
              <div className="wide">
                <InvitationRegister
                  recipients={recipients}
                  disabled={disabled}
                  tracking={false}
                  onChange={next => update({ recipientMode: 'multi', recipients: next.length ? next : undefined })}
                />
              </div>
            ) : (
              <>
                {field('recipient')}
                {field('recipientPosition')}
              </>
            )}
            {field('references')}
          </>
        );
      default:
        return <>{keys.map(key => field(key))}</>;
    }
  };
  const unplaced = fields.filter(f => !INVITATION_PLACED.has(f.key));
  return (
    <div className="invitation-sections">
      {INVITATION_SECTIONS.map((section, index) => (
        <section key={section.title} className="invitation-section" aria-labelledby={`invitation-section-${index}`}>
          <header>
            <h3 id={`invitation-section-${index}`}>
              <span className="invitation-section-number" aria-hidden="true">
                {index + 1}
              </span>
              {t(section.title)}
            </h3>
            <p className="small muted">{t(section.hint)}</p>
          </header>
          <div className="document-fields">
            {sectionBody(section.keys)}
            {section.keys[0] === 'signer' && (
              <div className="wide">
                <InvitationQrLinks
                  value={{ rsvpUrl: form.values.rsvpUrl || '', venueUrl: form.values.venueUrl || '' }}
                  disabled={disabled}
                  onChange={links => update({ values: { ...form.values, rsvpUrl: links.rsvpUrl, venueUrl: links.venueUrl } })}
                />
              </div>
            )}
          </div>
        </section>
      ))}
      {unplaced.length > 0 && <div className="document-fields">{unplaced.map(f => renderField(f))}</div>}
      <details className="invitation-section invitation-section-extra">
        <summary>{t('ข้อมูลประกอบสำหรับ AI (ไม่ปรากฏในหนังสือ)')}</summary>
        <div className="document-fields">{field('sources')}</div>
      </details>
    </div>
  );
}
