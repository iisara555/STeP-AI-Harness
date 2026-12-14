import { RefreshCw, SlidersHorizontal, ChevronLeft } from './icons';
import { localTime } from './assistant-priorities';
import { WorkAdvice, type WorkContext } from './assistant-work-view';
import { AssistantPlan, useBriefClock } from './assistant-plan';
import type { HomeAssistant } from './home-intro';
import { priorities } from './assistant-priorities';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import './assistant-mascot.css';
import { LiveMascotStage, type MascotActivity } from './pure-mascot';
export type { MascotActivity } from './pure-mascot';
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
    meetingsToday: { meetingKey?: string; title: string; start: string; end: string; allDay: boolean; waiting?: boolean }[];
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

function readableBrief(state: State) {
  // The gateway can build a brief from Tasks or Gmail alone, even when Calendar is disconnected.
  return state.available &&
    state.lastCheck?.outcome !== 'failed' &&
    state.automations?.find(a => a.id === 'morning-brief')?.enabled !== false &&
    state.brief?.sourcesUsed.every(src => !state.connectedSources || state.connectedSources.includes(src))
    ? state.brief
    : null;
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
  // Reuse the authorized brief refreshed by the app. No extra calendar request or polling.
  const meetingSoon = useMemo(() => {
    const brief = assistantState?.enabled && readableBrief(assistantState);
    return brief && priorities(brief, Date.now()).some(row => row.source === 'calendar' && row.rank === 0 && row.minutes > 0);
  }, [assistantState]);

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
    if (isWorking || hasError) setJustFinished(false);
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
  if (
    meetingSoon ||
    hasError ||
    (assistantState?.enabled && assistantState.suggestions.length > 0) ||
    assistantState?.lastCheck?.outcome === 'failed'
  ) {
    return 'alert';
  }
  if (bootGreeting) return 'greeting';
  if (sleepyIdle || (assistantState && !assistantState.enabled)) return 'sleep';
  return 'idle';
}

function AssistantMascot({ active, busy, activity = 'idle' }: { active: boolean; busy: boolean; activity?: MascotActivity }) {
  // Greet on opening a quiet inbox. A tap can replay the wave even while checks are paused.
  const quiet = activity === 'idle' || activity === 'sleep' || activity === 'greeting';
  const [greeting, setGreeting] = useState(quiet);
  const [replay, setReplay] = useState(0);
  useEffect(() => {
    if (!greeting) return;
    const timer = window.setTimeout(() => setGreeting(false), 2450);
    return () => window.clearTimeout(timer);
  }, [greeting, replay]);
  const resting = !active && activity === 'idle' ? 'sleep' : activity;
  const mood = busy ? 'thinking' : greeting && (quiet || replay > 0) ? 'greeting' : resting;
  return (
    <button
      type="button"
      className="assistant-mascot assistant-mascot-hit"
      aria-label={t('ทักทายผู้ช่วย')}
      onClick={() => {
        setGreeting(true);
        setReplay(n => n + 1);
      }}
    >
      <LiveMascotStage key={replay} width={80} height={58} activity={mood} />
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
  work,
  readMeeting,
  state,
  busy,
  activity = 'idle',
  update,
  onDraft,
  onRun,
}: {
  work: WorkContext;
  readMeeting: HomeAssistant['read'];
  state: State;
  busy: boolean;
  activity?: MascotActivity;
  update: ReturnType<typeof useActiveAssistant>['update'];
  onDraft: (draft: string) => void;
  onRun?: (prompt: string) => void;
}) {
  const [tab, setTab] = useState<'inbox' | 'automations'>('inbox');
  const headingId = useId();
  const now = useBriefClock(state.brief?.generatedAt);
  const brief = readableBrief(state);
  const day = new Intl.DateTimeFormat(locale(), { timeZone: 'Asia/Bangkok', dateStyle: 'medium' });
  const moment = new Intl.DateTimeFormat(locale(), { timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'short' });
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
  const checked = state.lastCheck && new Date(state.lastCheck.at);
  const checkedAt = checked && day.format(checked) === day.format(now) ? localTime(+checked) : checked ? moment.format(checked) : '';
  const settings = state.enabled && tab === 'automations';
  const switchLabel = settings ? t('กล่องงาน') : t('งานอัตโนมัติ');
  const runOrDraft = (prompt: string) => {
    if (onRun) onRun(prompt);
    else onDraft(prompt);
  };

  return (
    <section className="active-assistant" aria-labelledby={headingId}>
      <header className="assistant-inbox-header">
        <div className="assistant-inbox-identity">
          <AssistantMascot active={state.enabled} busy={busy} activity={activity} />
          <div className="assistant-inbox-meta">
            <strong id={headingId} className="sr-only">
              {t('สถานะผู้ช่วย')}
            </strong>
            <div className="assistant-inbox-status-row" role="status">
              <strong className={state.enabled ? 'assistant-on' : ''}>
                {settings ? t('งานอัตโนมัติ') : !state.enabled ? t('พักอยู่') : checkedAt ? t('ตรวจล่าสุด {0}', checkedAt) : t('เปิดแล้ว')}
              </strong>
              {state.enabled && state.lastCheck?.outcome === 'partial' && <b>{t('อ่านได้บางส่วน')}</b>}
              {state.enabled && state.lastCheck?.outcome === 'failed' && <b>{t('อ่านข้อมูลไม่สำเร็จ')}</b>}
            </div>
            {!state.enabled && <p className="muted small">{t('อ่านเฉพาะข้อมูลที่อนุญาตเพื่อช่วยเตรียมนัด อีเมล และงานค้าง')}</p>}
          </div>
        </div>
        <div className="assistant-inbox-controls">
          {state.enabled && !settings && state.available && (
            <button
              type="button"
              className="quiet inbox-icon"
              disabled={busy}
              title={t('ตรวจตอนนี้เลย')}
              aria-label={busy ? t('กำลังตรวจ…') : t('ตรวจตอนนี้เลย')}
              onClick={() => void update('activeAssistantRun')}
            >
              <RefreshCw size={18} aria-hidden="true" />
            </button>
          )}
          {state.enabled && (
            <button
              type="button"
              className="quiet inbox-icon"
              title={switchLabel}
              aria-label={switchLabel}
              onClick={() => setTab(settings ? 'inbox' : 'automations')}
            >
              {settings ? <ChevronLeft size={20} aria-hidden="true" /> : <SlidersHorizontal size={18} aria-hidden="true" />}
            </button>
          )}
          {!state.enabled && state.available && (
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => {
                setTab('inbox');
                void update('activeAssistantSetEnabled', { enabled: true });
              }}
            >
              {t('อนุญาตให้ตรวจทุกวัน')}
            </button>
          )}
          {!state.available && (
            <button type="button" className="quiet small" disabled={busy} onClick={() => void update('activeAssistantConnect')}>
              {t('เปิดการตั้งค่า Google บนเว็บ')}
            </button>
          )}
        </div>
      </header>

      {!state.available && (
        <p className="assistant-connect-hint">
          {t('เข้าสู่ระบบ Google ขององค์กรใน Desktop แล้วเลือกสิทธิ์อ่านปฏิทิน อีเมล หรืองานใน Cloud Workspace')}
        </p>
      )}

      {!state.enabled && <LocalWork key={work.scope} work={work} now={now} />}
      {state.enabled && (
        <>
          {tab === 'inbox' ? (
            <div className="assistant-tab-body">
              {brief && <AssistantPlan now={now} brief={brief} key={brief.generatedAt} read={readMeeting} onDraft={onDraft} />}
              <WorkAdvice key={work.scope} work={work} brief={brief} now={now} />
              {state.suggestions.length > 0 ? (
                <details className="inbox-group assistant-follow">
                  <summary>
                    {state.suggestions.length === 1
                      ? kindLabel(state.suggestions[0].kind)
                      : t('ข้อเสนอให้ทำต่อ ({0})', state.suggestions.length)}
                    {state.suggestions.some(item => item.priority === 'high') && <small className="badge warn">{t('ด่วน')}</small>}
                  </summary>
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
                </details>
              ) : (
                !brief && <p className="muted assistant-empty-note">{t('ไม่มีข้อเสนอที่รอติดตาม')}</p>
              )}
            </div>
          ) : (
            <div className="assistant-tab-body">
              <p className="muted small">{t('ตรวจอัตโนมัติทุกวัน 08:30 น. ตามสิทธิ์ที่เปิดไว้')}</p>
              <div className="inbox-sources">
                <span>{state.connectedSources?.map(src => sourceLabel(src)).join(' · ')}</span>
                {state.available && (
                  <button
                    type="button"
                    className="quiet small"
                    disabled={busy}
                    onClick={() => {
                      setTab('inbox');
                      void update('activeAssistantSetEnabled', { enabled: false });
                    }}
                  >
                    {t('พักการตรวจ')}
                  </button>
                )}
              </div>
              {brief && (
                <p className="muted small">
                  {brief.dateLabel} · {brief.headline}
                </p>
              )}
              <ul className="assistant-automation-list">
                {(state.automations ?? []).map(auto => {
                  const meta = automationMeta(auto.id);
                  const daily =
                    auto.id === 'morning-brief' && state.connectedSources?.length
                      ? state.connectedSources.map(src => sourceLabel(src)).join(' · ')
                      : '';
                  const available = auto.available || Boolean(daily);
                  return (
                    <li key={auto.id} className="assistant-automation-row">
                      <div className="assistant-automation-copy">
                        <strong>{meta.title}</strong>
                        <small className="muted">{meta.detail}</small>
                        <small className="muted">
                          {t('กำหนดการ: {0} · แหล่งข้อมูล: {1}', auto.scheduleLabel, daily || meta.serviceLabel)}
                          {!available ? ` (${t('ยังไม่เชื่อมต่อสิทธิ์นี้')})` : ''}
                        </small>
                      </div>
                      {available ? (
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

function LocalWork({ work, now }: { work: WorkContext; now: number }) {
  const [shown, setShown] = useState(false);
  return shown ? (
    <WorkAdvice key={work.scope} work={work} now={now} brief={null} manual />
  ) : (
    <button type="button" className="quiet small" onClick={() => setShown(true)}>
      {t('ดูคำแนะนำจากงานและความจำในแอป')}
    </button>
  );
}
