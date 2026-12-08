import { useEffect, useRef, useState } from 'react';
import mascot from './assets/step-assistant-mascot.webp';
import earWiggle from './assets/step-assistant-ear-wiggle.webp';
import './assistant-mascot.css';
import { locale, t } from './i18n';

// Shared with Cloud Workspace via its /api/assistant endpoint.
type State = {
  available: boolean;
  enabled: boolean;
  lastCheck: { at: string; outcome: 'complete' | 'partial' | 'failed' } | null;
  suggestions: {
    id: string;
    kind: 'overlap' | 'invitation';
    events: { title: string; start: string; end: string; allDay: boolean }[];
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

export function AssistantShortcut({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" className="assistant-shortcut" aria-haspopup="dialog" title={t('ผู้ช่วยของฉัน')} onClick={onOpen}>
      <img src={mascot} alt="" width={32} height={26} />
      <span>{t('ผู้ช่วยของฉัน')}</span>
    </button>
  );
}

export function ActiveAssistantCard({
  state,
  busy,
  update,
  onDraft,
}: {
  state: State;
  busy: boolean;
  update: ReturnType<typeof useActiveAssistant>['update'];
  onDraft: (draft: string) => void;
}) {
  const [motion, setMotion] = useState(0);
  const day = new Intl.DateTimeFormat(locale(), { timeZone: 'Asia/Bangkok', dateStyle: 'medium' });
  const moment = new Intl.DateTimeFormat(locale(), { timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'short' });
  const eventText = (event: State['suggestions'][number]['events'][number]) => {
    const when = event.allDay
      ? `${day.format(new Date(event.start))} · ${t('ทั้งวัน')}`
      : moment.formatRange(new Date(event.start), new Date(event.end));
    return `${event.title || t('นัดไม่มีชื่อ')} · ${when}`;
  };
  return (
    <section className="morning-brief active-assistant" aria-label={t('สถานะผู้ช่วย')}>
      <div className="assistant-mascot">
        <img className="assistant-mascot-still" src={mascot} alt="" width={196} height={142} hidden={motion > 0} />
        {motion > 0 && <img key={motion} className="assistant-mascot-motion" src={earWiggle} alt="" width={196} height={142} />}
        <button type="button" className="quiet assistant-mascot-play" onClick={() => setMotion(value => value + 1)}>
          {t('กระดิกหู')}
        </button>
      </div>
      <div>
        <span className="badge">{state.enabled ? 'Active' : t('พักอยู่')}</span>
      </div>
      <p>{t('ตรวจ Google Calendar หลักทุกวันหลัง 08:30 น. ล่วงหน้า 7 วัน แม้ปิดแอป')}</p>
      <div className="morning-brief-actions">
        {state.available ? (
          <button
            type="button"
            className={state.enabled ? 'quiet' : 'primary'}
            disabled={busy}
            onClick={() => void update('activeAssistantSetEnabled', { enabled: !state.enabled })}
          >
            {state.enabled ? t('พักการตรวจปฏิทิน') : t('อนุญาตให้อ่านปฏิทินทุกวัน')}
          </button>
        ) : (
          <>
            <p>{t('เข้าสู่ระบบ Google ขององค์กรใน Desktop และเปิดสิทธิ์อ่าน Calendar ใน Cloud Workspace')}</p>
            <button type="button" className="quiet" disabled={busy} onClick={() => void update('activeAssistantConnect')}>
              {t('เปิดการตั้งค่า Google บนเว็บ')}
            </button>
          </>
        )}
      </div>
      {state.enabled && (
        <>
          <p className="muted small" role="status">
            {state.lastCheck ? t('ตรวจล่าสุด {0}', moment.format(new Date(state.lastCheck.at))) : t('รอตรวจปฏิทินครั้งแรก')}
            {state.lastCheck?.outcome === 'partial' && ` · ${t('อ่านปฏิทินได้บางส่วน')}`}
            {state.lastCheck?.outcome === 'failed' && ` · ${t('อ่านปฏิทินไม่สำเร็จ')}`}
            {state.lastCheck?.outcome === 'complete' && !state.suggestions.length && ` · ${t('ไม่มีข้อเสนอที่รอติดตาม')}`}
          </p>
          <ul>
            {state.suggestions.map(item => {
              const label = item.kind === 'overlap' ? t('นัดซ้อนกัน') : t('คำเชิญที่ยังไม่ได้ตอบ');
              return (
                <li key={item.id}>
                  <div className="morning-brief-what">
                    <strong>{label}</strong>
                    {item.events.map((event, index) => (
                      <small key={index}>{eventText(event)}</small>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="quiet"
                    onClick={() => {
                      onDraft(
                        [
                          t('ช่วยเสนอทางเลือกสำหรับรายการปฏิทินนี้ ({0})', label),
                          ...item.events.map(event => `- ${eventText(event)}`),
                        ].join('\n'),
                      );
                    }}
                  >
                    {t('ร่างคำขอให้ช่วยต่อ')}
                  </button>
                  <button
                    type="button"
                    className="quiet"
                    disabled={busy}
                    onClick={() => void update('activeAssistantDismiss', { id: item.id })}
                  >
                    {t('ซ่อน')}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
