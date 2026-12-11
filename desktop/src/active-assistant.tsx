import { useEffect, useId, useMemo, useRef, useState } from 'react';
import mascot from './assets/step-assistant-mascot.webp';
import greetingSprite from './assets/step-assistant-greeting.webp';
import thinkingSprite from './assets/step-assistant-thinking.webp';
import workingSprite from './assets/step-assistant-working.webp';
import successSprite from './assets/step-assistant-success.webp';
import sleepSprite from './assets/step-assistant-sleep.webp';
import alertSprite from './assets/step-assistant-alert.webp';
import earWiggle from './assets/step-assistant-ear-wiggle.webp';
import './assistant-mascot.css';
import { locale, t } from './i18n';

export type ActiveAssistantSource = 'calendar' | 'gmail' | 'tasks';
export type ActiveAssistantAutomationId = 'calendar-conflicts' | 'morning-brief' | 'gmail-triage' | 'tasks-due';
export type ActiveAssistantSuggestionKind = 'overlap' | 'invitation' | 'meeting-prep' | 'email-reply' | 'task-due';

// Shared with Cloud Workspace via its /api/assistant endpoints.
export type State = {
  available: boolean;
  enabled: boolean;
  connectedSources?: ActiveAssistantSource[];
  automations?: {
    id: ActiveAssistantAutomationId;
    enabled: boolean;
    available: boolean;
    requiredService: ActiveAssistantSource;
    scheduleLabel: string;
  }[];
  lastCheck: { at: string; outcome: 'complete' | 'partial' | 'failed' } | null;
  brief?: {
    generatedAt: string;
    dateLabel: string;
    headline: string;
    meetingsToday: { title: string; start: string; end: string; allDay: boolean; waiting?: boolean }[];
    unreadImportantEmails: { id: string; subject: string; from: string; snippet: string; receivedAt: string }[];
    dueTasks: { id: string; title: string; due?: string; listTitle?: string; overdue?: boolean }[];
    sourcesUsed: ActiveAssistantSource[];
  } | null;
  suggestions: {
    id: string;
    kind: ActiveAssistantSuggestionKind;
    source?: ActiveAssistantSource;
    priority?: 'high' | 'normal';
    title?: string;
    summary?: string;
    preparedDraft?: string;
    events: { title: string; start: string; end: string; allDay: boolean }[];
    actions?: { id: string; label: string; prompt: string; autoSubmit?: boolean }[];
  }[];
};

export function useActiveAssistant(
  call: ((method: string, input?: unknown) => Promise<State | null>) | undefined,
  onError: (error: unknown) => void,
) {
  const [state, setState] = useState<State | null>();
  const [busy, setBusy] = useState(false);
  const version = useRef(0);
  const updating = useRef(false);
  useEffect(() => {
    if (!call) return;
    let mounted = true;
    const refresh = async () => {
      if (updating.current) return;
      const request = ++version.current;
      const next = await call('activeAssistantState').catch(() => null);
      if (mounted && request === version.current) setState(next);
    };
    const whenVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    void refresh();
    window.addEventListener('focus', whenVisible);
    document.addEventListener('visibilitychange', whenVisible);
    const interval = setInterval(whenVisible, 60_000);
    return () => {
      mounted = false;
      window.removeEventListener('focus', whenVisible);
      document.removeEventListener('visibilitychange', whenVisible);
      clearInterval(interval);
      version.current++;
    };
  }, [call]);
  async function update(action: string, input?: unknown) {
    if (!call || updating.current) return;
    updating.current = true;
    const request = ++version.current;
    setBusy(true);
    try {
      const next = await call(action, input);
      if (request === version.current && action !== 'activeAssistantConnect') setState(next);
    } catch (error) {
      if (request === version.current) onError(error);
    } finally {
      updating.current = false;
      if (request === version.current) setBusy(false);
    }
  }

  return { state, busy, update };
}

export type MascotActivity = 'idle' | 'greeting' | 'thinking' | 'working' | 'success' | 'sleep' | 'alert';

type MoodSpriteKey = Exclude<MascotActivity, 'idle'>;

const MOOD_SPRITES: Record<MoodSpriteKey, string> = {
  greeting: greetingSprite,
  thinking: thinkingSprite,
  working: workingSprite,
  success: successSprite,
  sleep: sleepSprite,
  alert: alertSprite,
};

type StopMotionFrame = {
  sprite: MoodSpriteKey;
  flip?: boolean;
  tilt?: number;
  y?: number;
  scale?: number;
  ms: number;
};

const STOP_MOTION_LOOPS: Record<MascotActivity, StopMotionFrame[]> = {
  idle: [
    { sprite: 'alert', ms: 1650 },
    { sprite: 'greeting', tilt: -2, ms: 1150 },
    { sprite: 'alert', ms: 900 },
    { sprite: 'sleep', ms: 190 },
    { sprite: 'alert', ms: 1400 },
    { sprite: 'greeting', flip: true, tilt: 2, ms: 1150 },
    { sprite: 'thinking', tilt: 2, ms: 1250 },
    { sprite: 'sleep', ms: 180 },
    { sprite: 'success', y: -1.5, ms: 950 },
  ],
  greeting: [
    { sprite: 'greeting', tilt: -3, y: -1.5, ms: 480 },
    { sprite: 'greeting', flip: true, tilt: 3, y: -2, ms: 480 },
    { sprite: 'success', y: -2.5, scale: 1.04, ms: 560 },
    { sprite: 'greeting', tilt: -2, ms: 520 },
  ],
  thinking: [
    { sprite: 'thinking', tilt: 2, ms: 950 },
    { sprite: 'thinking', tilt: 4, y: -1.5, ms: 850 },
    { sprite: 'thinking', flip: true, tilt: -2, ms: 950 },
    { sprite: 'thinking', flip: true, tilt: -4, y: -1.5, ms: 850 },
  ],
  working: [
    { sprite: 'working', tilt: -2, y: 0, ms: 520 },
    { sprite: 'working', tilt: 1, y: 1.5, ms: 480 },
    { sprite: 'working', flip: true, tilt: 2, y: 0, ms: 520 },
    { sprite: 'working', flip: true, tilt: -1, y: 1.5, ms: 480 },
  ],
  success: [
    { sprite: 'success', y: 0, scale: 1, ms: 340 },
    { sprite: 'success', y: -3, scale: 1.05, ms: 340 },
    { sprite: 'greeting', tilt: -3, y: -1.5, ms: 380 },
    { sprite: 'success', y: -2.5, scale: 1.04, ms: 380 },
  ],
  sleep: [
    { sprite: 'sleep', y: 0, scale: 1, ms: 1550 },
    { sprite: 'sleep', y: 1.5, scale: 0.96, ms: 1550 },
  ],
  alert: [
    { sprite: 'alert', y: 0, ms: 520 },
    { sprite: 'alert', tilt: -3, y: -2.5, scale: 1.04, ms: 340 },
    { sprite: 'alert', tilt: 3, y: -2.5, scale: 1.04, ms: 340 },
    { sprite: 'alert', y: 0, ms: 820 },
  ],
};

let spritesPreloaded = false;
function preloadStopMotionSprites() {
  if (spritesPreloaded || typeof window === 'undefined') return;
  spritesPreloaded = true;
  Object.values(MOOD_SPRITES).forEach(src => {
    const img = new window.Image();
    img.src = src;
  });
}

export function useMascotActivityMood({
  assistantState,
  assistantBusy,
  sessions,
}: {
  assistantState?: State | null;
  assistantBusy: boolean;
  sessions?: { status?: string }[];
}): MascotActivity {
  const [bootGreeting, setBootGreeting] = useState(true);
  const [justFinished, setJustFinished] = useState(false);
  const [sleepyIdle, setSleepyIdle] = useState(false);
  const wasBusyRef = useRef(false);

  const hasRunning = Boolean(sessions?.some(s => s.status === 'running'));
  const hasWaiting = Boolean(sessions?.some(s => s.status === 'waiting'));
  const hasError = Boolean(sessions?.some(s => s.status === 'error'));
  const isWorking = hasRunning || assistantBusy;

  useEffect(() => {
    const timer = window.setTimeout(() => setBootGreeting(false), 3800);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    let finishTimer = 0;
    if (wasBusyRef.current && !isWorking && !hasError) {
      setJustFinished(true);
      finishTimer = window.setTimeout(() => setJustFinished(false), 4500);
    }
    wasBusyRef.current = isWorking;
    return () => window.clearTimeout(finishTimer);
  }, [isWorking, hasError]);

  useEffect(() => {
    if (isWorking || hasWaiting || bootGreeting) {
      setSleepyIdle(false);
      return;
    }
    let sleepTimer = 0;
    const arm = () => {
      window.clearTimeout(sleepTimer);
      setSleepyIdle(false);
      sleepTimer = window.setTimeout(() => setSleepyIdle(true), 45_000);
    };
    arm();
    const events: (keyof WindowEventMap)[] = ['pointermove', 'keydown', 'touchstart', 'focus'];
    events.forEach(ev => window.addEventListener(ev, arm, { passive: true }));
    return () => {
      window.clearTimeout(sleepTimer);
      events.forEach(ev => window.removeEventListener(ev, arm));
    };
  }, [isWorking, hasWaiting, bootGreeting]);

  if (assistantBusy) return 'thinking';
  if (hasRunning) return 'working';
  if (hasWaiting) return 'thinking';
  if (justFinished) return 'success';
  if (hasError || (assistantState?.enabled && assistantState.suggestions.length > 0) || assistantState?.lastCheck?.outcome === 'failed') {
    return 'alert';
  }
  if (assistantState && !assistantState.enabled) return 'sleep';
  if (bootGreeting) return 'greeting';
  if (sleepyIdle) return 'sleep';
  return 'idle';
}

function reducedMotionEnabled() {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

function useMascotLife({
  active = true,
  busy = false,
  activity = 'idle',
  allowWebpWiggle = false,
  pulseKey = '',
}: {
  active?: boolean;
  busy?: boolean;
  activity?: MascotActivity;
  allowWebpWiggle?: boolean;
  pulseKey?: string;
}) {
  const stageRef = useRef<HTMLSpanElement>(null);
  const [wiggling, setWiggling] = useState(allowWebpWiggle);
  const [tick, setTick] = useState(0);
  const [happy, setHappy] = useState(false);
  const [frameIndex, setFrameIndex] = useState(0);

  const effectiveMood: MascotActivity = happy ? 'success' : activity !== 'idle' ? activity : busy ? 'working' : !active ? 'sleep' : 'idle';

  const frames = STOP_MOTION_LOOPS[effectiveMood];
  const frame = frames[frameIndex % frames.length] ?? frames[0];

  useEffect(() => {
    preloadStopMotionSprites();
  }, []);

  const playWiggle = (ms = 2400) => {
    if (!allowWebpWiggle || reducedMotionEnabled()) return;
    setWiggling(true);
    setTick(n => n + 1);
    window.setTimeout(() => setWiggling(false), ms);
  };

  useEffect(() => {
    if (!allowWebpWiggle) return;
    setWiggling(true);
    setTick(n => n + 1);
    const timer = window.setTimeout(() => setWiggling(false), 2400);
    return () => window.clearTimeout(timer);
  }, [allowWebpWiggle, pulseKey]);

  // Reset to first frame smoothly whenever mood switches.
  useEffect(() => {
    setFrameIndex(0);
  }, [effectiveMood]);

  // Step frame-by-frame like stop-motion photography.
  useEffect(() => {
    if (reducedMotionEnabled()) return;
    const timer = window.setTimeout(() => {
      if (document.visibilityState === 'visible') {
        setFrameIndex(n => (n + 1) % frames.length);
      }
    }, frame.ms);
    return () => window.clearTimeout(timer);
  }, [frameIndex, frame.ms, frames.length, effectiveMood]);

  const triggerReaction = () => {
    setHappy(true);
    window.setTimeout(() => setHappy(false), 1800);
    if (allowWebpWiggle) {
      playWiggle(2400);
    }
  };

  return { stageRef, wiggling, tick, effectiveMood, frame, triggerReaction };
}

function LiveMascotStage({
  width,
  height,
  active = true,
  busy = false,
  activity = 'idle',
  allowWebpWiggle = false,
  pulseKey = '',
  life: externalLife,
}: {
  width: number;
  height: number;
  active?: boolean;
  busy?: boolean;
  activity?: MascotActivity;
  allowWebpWiggle?: boolean;
  pulseKey?: string;
  life?: ReturnType<typeof useMascotLife>;
}) {
  const internalLife = useMascotLife({ active, busy, activity, allowWebpWiggle, pulseKey });
  const { stageRef, wiggling, tick, effectiveMood, frame } = externalLife ?? internalLife;
  const transforms: string[] = [];
  if (frame.y) transforms.push(`translateY(${frame.y}px)`);
  if (frame.tilt) transforms.push(`rotate(${frame.tilt}deg)`);
  if (frame.flip) transforms.push('scaleX(-1)');
  if (frame.scale && frame.scale !== 1) transforms.push(`scale(${frame.scale})`);
  const frameTransform = transforms.length ? transforms.join(' ') : undefined;

  return (
    <span ref={stageRef} className="assistant-mascot-stage" data-mood={effectiveMood} style={{ width, height }} aria-hidden="true">
      <span className={`assistant-mascot-rig mood-${effectiveMood}`} hidden={allowWebpWiggle && wiggling}>
        <img
          className="assistant-mascot-frame"
          src={MOOD_SPRITES[frame.sprite]}
          alt=""
          width={width}
          height={height}
          style={frameTransform ? { transform: frameTransform } : undefined}
        />
        <img className="assistant-mascot-still" src={mascot} alt="" width={width} height={height} hidden={allowWebpWiggle && wiggling} />
      </span>
      {allowWebpWiggle && wiggling && (
        <img key={tick} className="assistant-mascot-motion" src={earWiggle} alt="" width={width} height={height} />
      )}
    </span>
  );
}

function AssistantMascot({
  active,
  busy,
  activity = 'idle',
  pulseKey,
}: {
  active: boolean;
  busy: boolean;
  activity?: MascotActivity;
  pulseKey: string;
}) {
  const life = useMascotLife({ active, busy, activity, allowWebpWiggle: true, pulseKey });

  return (
    <button type="button" className="assistant-mascot assistant-mascot-hit" aria-label={t('ทักทายผู้ช่วย')} onClick={life.triggerReaction}>
      <LiveMascotStage
        width={80}
        height={58}
        active={active}
        busy={busy}
        activity={activity}
        allowWebpWiggle
        pulseKey={pulseKey}
        life={life}
      />
    </button>
  );
}

export function AssistantShortcut({
  count = 0,
  activity = 'idle',
  onOpen,
}: {
  count?: number;
  activity?: MascotActivity;
  onOpen: () => void;
}) {
  const title = count > 0 ? t('ผู้ช่วยของฉัน ({0})', count) : t('ผู้ช่วยของฉัน');
  return (
    <button type="button" className="assistant-shortcut" aria-haspopup="dialog" title={title} aria-label={title} onClick={onOpen}>
      <LiveMascotStage width={32} height={23} activity={activity} />
      <span>{t('ผู้ช่วยของฉัน')}</span>
      {count > 0 && <small className="assistant-count-pill">{count > 99 ? '99+' : count}</small>}
    </button>
  );
}

export function ActiveAssistantCard({
  state,
  busy,
  activity = 'idle',
  update,
  onDraft,
  onRun,
}: {
  state: State;
  busy: boolean;
  activity?: MascotActivity;
  update: ReturnType<typeof useActiveAssistant>['update'];
  onDraft: (draft: string) => void;
  onRun?: (prompt: string) => void;
}) {
  const [tab, setTab] = useState<'inbox' | 'automations'>('inbox');
  const headingId = useId();
  const day = new Intl.DateTimeFormat(locale(), { timeZone: 'Asia/Bangkok', dateStyle: 'medium' });
  const moment = new Intl.DateTimeFormat(locale(), { timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'short' });
  const pulseKey = useMemo(
    () => `${state.enabled}-${state.lastCheck?.at ?? 'none'}-${state.suggestions.length}`,
    [state.enabled, state.lastCheck?.at, state.suggestions.length],
  );
  const sourceLabel = (src: ActiveAssistantSource) => (src === 'calendar' ? t('ปฏิทิน') : src === 'gmail' ? 'Gmail' : 'Tasks');
  const kindLabel = (kind: ActiveAssistantSuggestionKind) => {
    switch (kind) {
      case 'overlap':
        return t('นัดซ้อนกัน');
      case 'invitation':
        return t('คำเชิญที่ยังไม่ได้ตอบ');
      case 'meeting-prep':
        return t('เตรียมประชุม');
      case 'email-reply':
        return t('อีเมลรอตอบ');
      case 'task-due':
        return t('งานใกล้กำหนด');
    }
  };
  const automationMeta = (id: ActiveAssistantAutomationId) => {
    switch (id) {
      case 'morning-brief':
        return {
          title: t('สรุปเช้านี้ทุกวัน'),
          detail: t('รวมนัดหมาย อีเมลสำคัญ และงานที่ครบกำหนดให้ในที่เดียว'),
          serviceLabel: 'Calendar',
        };
      case 'calendar-conflicts':
        return {
          title: t('เตือนนัดซ้อนและเตรียมเข้าประชุม'),
          detail: t('ตรวจเวลานัดชนกัน คำเชิญที่ยังไม่ตอบ และร่างบรีฟก่อนประชุม'),
          serviceLabel: 'Calendar',
        };
      case 'gmail-triage':
        return {
          title: t('คัดกรองอีเมลที่ควรตอบกลับ'),
          detail: t('สรุปอีเมลยังไม่อ่านจากคนจริง พร้อมเตรียมโครงร่างคำตอบรอให้ตรวจ'),
          serviceLabel: 'Gmail',
        };
      case 'tasks-due':
        return {
          title: t('ติดตามงานค้างใกล้ครบกำหนด'),
          detail: t('ดึงงานที่ใกล้ถึงกำหนดหรือเลยกำหนดจาก Google Tasks มาวางแผนต่อ'),
          serviceLabel: 'Tasks',
        };
    }
  };
  const eventText = (event: State['suggestions'][number]['events'][number]) => {
    const when = event.allDay
      ? `${day.format(new Date(event.start))} · ${t('ทั้งวัน')}`
      : moment.formatRange(new Date(event.start), new Date(event.end));
    return `${event.title || t('นัดไม่มีชื่อ')} · ${when}`;
  };
  const fallbackDraftText = (item: State['suggestions'][number]) => {
    const editAction = item.actions?.find(a => !a.autoSubmit);
    if (editAction) return editAction.prompt;
    const label = kindLabel(item.kind);
    if (item.events.length) {
      return [t('ช่วยเสนอทางเลือกสำหรับรายการปฏิทินนี้ ({0})', label), ...item.events.map(event => `- ${eventText(event)}`)].join('\n');
    }
    return [
      t('ช่วยจัดการรายการนี้จากผู้ช่วย ({0})', `${label}: ${item.title || label}`),
      ...(item.summary ? [item.summary] : []),
      ...(item.preparedDraft ? ['', item.preparedDraft] : []),
    ].join('\n');
  };
  const runOrDraft = (prompt: string) => {
    if (onRun) onRun(prompt);
    else onDraft(prompt);
  };

  return (
    <section className="morning-brief active-assistant" aria-labelledby={headingId}>
      <header className="assistant-inbox-header">
        <div className="assistant-inbox-identity">
          <AssistantMascot active={state.enabled} busy={busy} activity={activity} pulseKey={pulseKey} />
          <div className="assistant-inbox-meta">
            <div className="assistant-inbox-status-row">
              <strong id={headingId} className="sr-only">
                {t('สถานะผู้ช่วย')}
              </strong>
              <span className={'badge' + (state.enabled ? ' ok' : '')}>{state.enabled ? 'Active' : t('พักอยู่')}</span>
              {state.connectedSources?.map(src => (
                <span key={src} className="badge muted-chip">
                  {sourceLabel(src)}
                </span>
              ))}
            </div>
            <p className="muted small">{t('ตรวจปฏิทิน อีเมลสำคัญ และงานค้างทุกวัน 08:30 น. หรือกดตรวจได้ทันที (อ่านอย่างเดียว)')}</p>
          </div>
        </div>
        <div className="assistant-inbox-controls">
          {state.available && state.enabled && (
            <button type="button" className="primary small" disabled={busy} onClick={() => void update('activeAssistantRun')}>
              {busy ? t('กำลังตรวจ…') : t('ตรวจตอนนี้เลย')}
            </button>
          )}
          {state.available ? (
            <button
              type="button"
              className={state.enabled ? 'quiet small' : 'primary'}
              disabled={busy}
              onClick={() => void update('activeAssistantSetEnabled', { enabled: !state.enabled })}
            >
              {state.enabled ? t('พักการตรวจ') : t('อนุญาตให้อ่านปฏิทินทุกวัน')}
            </button>
          ) : (
            <button type="button" className="quiet small" disabled={busy} onClick={() => void update('activeAssistantConnect')}>
              {t('เปิดการตั้งค่า Google บนเว็บ')}
            </button>
          )}
        </div>
      </header>

      {!state.available && (
        <p className="assistant-connect-hint">
          {t('เข้าสู่ระบบ Google ขององค์กรใน Desktop และเปิดสิทธิ์อ่าน Calendar ใน Cloud Workspace')}
        </p>
      )}

      {state.enabled && (
        <>
          <div className="assistant-tabs" role="tablist" aria-label={t('มุมมองผู้ช่วย')}>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'inbox'}
              className={tab === 'inbox' ? 'is-selected' : ''}
              onClick={() => setTab('inbox')}
            >
              {t('กล่องงาน ({0})', state.suggestions.length)}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'automations'}
              className={tab === 'automations' ? 'is-selected' : ''}
              onClick={() => setTab('automations')}
            >
              {t('งานอัตโนมัติ')}
            </button>
          </div>

          {tab === 'inbox' ? (
            <div className="assistant-tab-body" role="tabpanel">
              <p className="muted small" role="status">
                {state.lastCheck ? t('ตรวจล่าสุด {0}', moment.format(new Date(state.lastCheck.at))) : t('รอตรวจปฏิทินครั้งแรก')}
                {state.lastCheck?.outcome === 'partial' && ` · ${t('อ่านได้บางส่วน')}`}
                {state.lastCheck?.outcome === 'failed' && ` · ${t('อ่านข้อมูลไม่สำเร็จ')}`}
              </p>

              {state.brief && (
                <div className="assistant-brief-panel">
                  <div className="assistant-brief-top">
                    <div>
                      <span className="muted small">{state.brief.dateLabel}</span>
                      <h3>{state.brief.headline}</h3>
                    </div>
                    <button
                      type="button"
                      className="quiet small"
                      onClick={() => {
                        const prompt = [
                          t('ช่วยสรุปแผนงานวันนี้ ({0}) และเรียงลำดับความสำคัญจากข้อมูลนี้:', state.brief!.dateLabel),
                          `- ${state.brief!.headline}`,
                          ...state.brief!.meetingsToday.map(m => `- ${t('ประชุม')}: ${m.title || t('นัดไม่มีชื่อ')}`),
                          ...state.brief!.unreadImportantEmails.map(e => `- ${t('อีเมล')}: ${e.subject} (${e.from})`),
                          ...state.brief!.dueTasks.map(task => `- ${t('งาน')}: ${task.title}`),
                        ].join('\n');
                        runOrDraft(prompt);
                      }}
                    >
                      {t('สรุปและวางแผนวันนี้ในแชท')}
                    </button>
                  </div>
                  {(state.brief.meetingsToday.length > 0 ||
                    state.brief.unreadImportantEmails.length > 0 ||
                    state.brief.dueTasks.length > 0) && (
                    <details className="assistant-brief-details">
                      <summary>{t('ดูรายละเอียดทั้งหมดของวันนี้')}</summary>
                      <div className="assistant-brief-lists">
                        {state.brief.meetingsToday.length > 0 && (
                          <div>
                            <strong>{t('ประชุมวันนี้')}</strong>
                            <ul>
                              {state.brief.meetingsToday.map((m, i) => (
                                <li key={i}>{eventText(m)}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {state.brief.unreadImportantEmails.length > 0 && (
                          <div>
                            <strong>{t('อีเมลที่ยังไม่อ่าน')}</strong>
                            <ul>
                              {state.brief.unreadImportantEmails.map(e => (
                                <li key={e.id}>
                                  {e.subject} <small className="muted">· {e.from}</small>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {state.brief.dueTasks.length > 0 && (
                          <div>
                            <strong>{t('งานใกล้ครบกำหนด')}</strong>
                            <ul>
                              {state.brief.dueTasks.map(task => (
                                <li key={task.id}>
                                  {task.title}
                                  {task.overdue ? ` (${t('เลยกำหนด')})` : ''}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    </details>
                  )}
                </div>
              )}

              {state.suggestions.length > 0 ? (
                <ul className="assistant-suggestion-list">
                  {state.suggestions.map(item => {
                    const label = kindLabel(item.kind);
                    const primary = item.actions?.find(a => a.autoSubmit);
                    const draftText = fallbackDraftText(item);
                    return (
                      <li key={item.id} className="assistant-suggestion-card">
                        <div className="assistant-suggestion-tags">
                          {item.source && <span className="badge muted-chip">{sourceLabel(item.source)}</span>}
                          <span className="badge">{label}</span>
                          {item.priority === 'high' && <span className="badge warn">{t('ด่วน')}</span>}
                        </div>
                        <div className="morning-brief-what">
                          <strong>{item.title || label}</strong>
                          {item.summary && <small>{item.summary}</small>}
                          {!item.summary && item.events.map((event, index) => <small key={index}>{eventText(event)}</small>)}
                        </div>
                        {item.preparedDraft && (
                          <details className="assistant-prepared-draft">
                            <summary>{t('ดูร่างที่เตรียมไว้')}</summary>
                            <pre>{item.preparedDraft}</pre>
                          </details>
                        )}
                        <div className="assistant-suggestion-actions">
                          {primary && (
                            <button type="button" className="primary small" onClick={() => runOrDraft(primary.prompt)}>
                              {primary.label}
                            </button>
                          )}
                          <button type="button" className="quiet small" onClick={() => onDraft(draftText)}>
                            {t('ร่างคำขอให้ช่วยต่อ')}
                          </button>
                          <button
                            type="button"
                            className="quiet small"
                            disabled={busy}
                            onClick={() => void update('activeAssistantDismiss', { id: item.id })}
                          >
                            {t('ซ่อน')}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="muted assistant-empty-note">
                  {t('ไม่มีข้อเสนอที่รอติดตาม กด "ตรวจตอนนี้เลย" เพื่อดึงข้อมูลล่าสุดจาก Google')}
                </p>
              )}
            </div>
          ) : (
            <div className="assistant-tab-body" role="tabpanel">
              <ul className="assistant-automation-list">
                {(state.automations ?? []).map(auto => {
                  const meta = automationMeta(auto.id);
                  return (
                    <li key={auto.id} className="assistant-automation-row">
                      <div className="assistant-automation-copy">
                        <strong>{meta.title}</strong>
                        <small className="muted">{meta.detail}</small>
                        <small className="muted">
                          {t('กำหนดการ: {0} · แหล่งข้อมูล: {1}', auto.scheduleLabel, meta.serviceLabel)}
                          {!auto.available ? ` (${t('ยังไม่เชื่อมต่อสิทธิ์นี้')})` : ''}
                        </small>
                      </div>
                      {auto.available ? (
                        <input
                          type="checkbox"
                          role="switch"
                          aria-label={meta.title}
                          checked={auto.enabled}
                          disabled={busy}
                          onChange={e =>
                            void update('activeAssistantSetEnabled', {
                              enabled: true,
                              automations: { [auto.id]: e.target.checked },
                            })
                          }
                        />
                      ) : (
                        <button type="button" className="quiet small" disabled={busy} onClick={() => void update('activeAssistantConnect')}>
                          {t('เชื่อมต่อ')}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
