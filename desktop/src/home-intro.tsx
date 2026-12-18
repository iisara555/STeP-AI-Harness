import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CalendarClock } from './icons';
import { LiveMascotStage, type MascotActivity } from './pure-mascot';
import { StaffDialog } from './staff-guide';
import { t } from './i18n';
type Slot = { meetingKey?: string; title: string; start: string; end: string; allDay: boolean; waiting?: boolean };
export type Invitation = {
  topic?: string;
  decision?: string;
  preparation?: string;
  location: string;
  original: string;
  truncated: boolean;
};
export type HomeAssistant = {
  activity: MascotActivity;
  brief?: { generatedAt: string; meetingsToday: Slot[] } | null;
  read: (id: string) => Promise<Invitation>;
};

const zone = 'Asia/Bangkok';
const day = new Intl.DateTimeFormat('en-CA', { timeZone: zone });
const time = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit' });
function clock(ms: number) {
  return time.format(ms);
}
function upcoming(brief: HomeAssistant['brief'], now: number) {
  if (!brief || !Number.isFinite(Date.parse(brief.generatedAt)) || day.format(Date.parse(brief.generatedAt)) !== day.format(now)) return [];
  return brief.meetingsToday
    .filter(m => m.meetingKey && !m.allDay && Date.parse(m.end) > now && Number.isFinite(Date.parse(m.start)))
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}
function timing(meeting: Slot, now: number) {
  const minutes = Math.ceil((Date.parse(meeting.start) - now) / 60000);
  return minutes <= 0
    ? t('กำลังประชุม')
    : minutes < 60
      ? t('อีก') + ' ' + minutes + ' ' + t('นาทีจะเริ่มประชุม')
      : t('นัดถัดไป') + ' ' + clock(Date.parse(meeting.start));
}

/** Greeting plus, when the assistant's brief has one, today's next meeting as one quiet line. No mascot here: the
 * sidebar keeps the one assistant figure, so the start page shows it once. */
/** Short form for the start-page line, where the meeting title already says what it is. */
function soon(meeting: Slot, now: number) {
  const minutes = Math.ceil((Date.parse(meeting.start) - now) / 60000);
  return minutes <= 0 ? t('กำลังประชุม') : minutes < 60 ? t('อีก {0} นาที', minutes) : t('{0} น.', clock(Date.parse(meeting.start)));
}

export function HomeIntro({ children, assistant }: { children: ReactNode; assistant: HomeAssistant }) {
  const [now, setNow] = useState(Date.now);
  const [key, select] = useState('');
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) setNow(Date.now());
    };
    const timer = window.setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  const slots = upcoming(assistant.brief, now);
  const next = slots[0];
  const meeting = slots.find(m => m.meetingKey === key);
  useEffect(() => {
    if (!meeting) select('');
  }, [meeting]);
  return (
    <div className="staff-welcome">
      {children}
      {next && (
        <button type="button" className="staff-next" onClick={() => select(next.meetingKey!)}>
          <CalendarClock size={15} aria-hidden="true" />
          <span>{next.title || t('นัดไม่มีชื่อ')}</span>
          <small>{soon(next, now)}</small>
        </button>
      )}
      {meeting && (
        <StaffDialog title={t('นัดวันนี้ · เวลาไทย')} close={() => select('')}>
          <div className="staff-guide-body">
            <nav className="staff-slots" aria-label={t('เลือกนัด')}>
              {slots.map(s => (
                <button type="button" key={s.meetingKey} aria-pressed={s === meeting} onClick={() => select(s.meetingKey!)}>
                  {clock(Date.parse(s.start))} {s.title || t('นัดไม่มีชื่อ')}
                </button>
              ))}
            </nav>
            <Meeting key={key} slot={meeting} slots={slots} read={assistant.read} now={now} />
          </div>
        </StaffDialog>
      )}
    </div>
  );
}

export function Meeting({
  inline = false,
  slot,
  slots,
  read,
  now,
}: {
  inline?: boolean;
  slot: Slot;
  slots: Slot[];
  read: HomeAssistant['read'];
  now: number;
}) {
  const [info, setInfo] = useState<Invitation | null>();
  const [questions, show] = useState(false);
  const request = useRef<{ key: string; promise: Promise<Invitation> } | null>(null);
  const reader = useRef(read);
  reader.current = read;
  useEffect(() => {
    let live = true;
    const key = slot.meetingKey!;
    if (request.current?.key !== key) request.current = { key, promise: reader.current(key) };
    void request.current.promise.then(
      result => {
        if (live) setInfo(result || null);
      },
      () => {
        if (live) setInfo(null);
      },
    );
    return () => {
      live = false;
    };
  }, [slot.meetingKey]);
  const start = Date.parse(slot.start),
    end = Date.parse(slot.end);
  const overlaps = slot.allDay
    ? []
    : slots.filter(other => other !== slot && !other.allDay && Date.parse(other.start) < end && Date.parse(other.end) > start);
  const hasAgenda = info?.topic || info?.decision || info?.preparation;
  // Under way: replying to the invite or asking for an agenda first no longer helps.
  const live = !slot.allDay && start <= now;
  const where = info?.location ? place(info.location) : '';
  return (
    <article className="staff-meeting">
      {inline ? (
        where && <p>{where}</p>
      ) : (
        <div className="staff-lead">
          <LiveMascotStage width={100} height={73} activity={overlaps.length ? 'alert' : !hasAgenda ? 'thinking' : 'greeting'} />
          <div>
            <small>{timing(slot, now)}</small>
            <h2>{slot.title || t('นัดไม่มีชื่อ')}</h2>
            {clock(start)}–{clock(end)}
            {where && ' · ' + where}
            {slot.waiting && !live && <p>{t('ยังไม่ได้ตอบรับ')}</p>}
          </div>
        </div>
      )}
      {overlaps.map(other => (
        <p className="staff-conflict" key={other.meetingKey}>
          {t('เวลาซ้อนกัน')} {clock(Math.max(start, Date.parse(other.start)))}–{clock(Math.min(end, Date.parse(other.end)))} · {other.title}
        </p>
      ))}
      {info === undefined ? (
        <p role="status">{t('กำลังอ่านคำเชิญนี้…')}</p>
      ) : info === null ? (
        <p role="alert">{t('อ่านคำเชิญไม่ได้ โปรดตรวจสิทธิ์ปฏิทิน')}</p>
      ) : (
        <>
          {inline ? (
            <Preparation info={info} conflict={overlaps.length > 0} waiting={slot.waiting} live={live} />
          ) : (
            <>
              {' '}
              <h3>{t('จากคำเชิญ')}</h3>
              {hasAgenda ? (
                <dl>
                  {[
                    [t('คุยเรื่องอะไร'), info.topic],
                    [t('ต้องตัดสินใจ'), info.decision],
                    [t('เตรียมไปด้วย'), info.preparation],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{value || t('ไม่ได้ระบุ')}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p>{t('ยังไม่พบวาระที่ชัดเจนในคำเชิญ')}</p>
              )}
            </>
          )}{' '}
          {info.original && (
            <details>
              <summary>{t('ดูข้อความต้นฉบับ')}</summary>
              <p>
                {info.original}
                {info.truncated && t('… ดูส่วนที่เหลือใน Calendar')}
              </p>
            </details>
          )}
          {!inline && (
            <div className="staff-tip">
              <strong>{t('ข้อเสนอจากผู้ช่วย')}</strong>
              <p>
                {overlaps.length
                  ? t('ถามผู้จัดว่าช่วงใดต้องเข้าร่วม เพื่อหลีกเลี่ยงเวลาที่ซ้อนกัน')
                  : live
                    ? t(NOTE_STEP)
                    : !hasAgenda
                      ? t('ขอวาระและผลที่คาดหวังจากผู้จัดก่อนเตรียมเอกสาร')
                      : info.decision
                        ? t('เตรียมทางเลือกพร้อมข้อดีและข้อจำกัด เพื่อช่วยทีมตัดสินใจ')
                        : info.preparation
                          ? t('ตรวจว่าของที่ต้องเตรียมครบและเป็นฉบับล่าสุด')
                          : t('จดประเด็นที่จะถามและผลลัพธ์ที่อยากได้จากการประชุม')}
              </p>
            </div>
          )}{' '}
          <button type="button" className="primary" aria-expanded={questions} onClick={() => show(!questions)}>
            {t('เตรียมคำถาม')}
          </button>
          {questions && (
            <ul>
              <li>{info.topic ? t('เมื่อจบนัดนี้ ทีมควรได้ข้อสรุปเรื่องใด') : t('วาระหลักของนัดนี้คืออะไร')}</li>
              <li>{info.decision ? t('จะใช้เกณฑ์ใดตัดสินใจ และใครเป็นผู้ยืนยัน') : t('มีข้อมูลอะไรที่ต้องอ่านล่วงหน้าบ้าง')}</li>
              <li>{overlaps.length ? t('ช่วงที่นัดซ้อนกันให้ใครร่วมแทนได้บ้าง') : t('ใครรับผิดชอบงานถัดไปและต้องส่งเมื่อไร')}</li>
            </ul>
          )}
        </>
      )}
    </article>
  );
}

/** Tasks that cannot go on without the employee (questions to answer, details to fill in). Finished drafts are not
 * listed: the task list beside it already marks them, and listing them twice was noise. */
export function WaitingTasks<S extends { id: string; title: string; status?: string }>({
  tasks,
  open,
}: {
  tasks: S[];
  open: (item: S) => void;
}) {
  const pending = tasks.filter(task => task.status === 'waiting');
  if (!pending.length) return null;
  return (
    <section className="staff-pending" aria-label={t('รอคุณดำเนินการ')}>
      <h2>{t('รอคุณดำเนินการ')}</h2>
      {pending.slice(0, 3).map(item => (
        <button key={item.id} type="button" onClick={() => open(item)}>
          <strong>{item.title}</strong>
          <span>{t('เติมข้อมูล')}</span>
        </button>
      ))}
    </section>
  );
}

const NOTE_STEP = 'จดข้อสรุป ผู้รับผิดชอบ และกำหนดส่ง';

/** Google Maps places arrive as "name, address" and the address often repeats the name: show the name once. */
export function place(location: string) {
  const comma = location.indexOf(',');
  const name = location.slice(0, comma).trim();
  return comma > 3 && location.slice(comma + 1).includes(name) ? name : location;
}

function Preparation({ info, conflict, waiting, live }: { info: Invitation; conflict: boolean; waiting?: boolean; live: boolean }) {
  const agenda = info.topic || info.decision || info.preparation;
  const steps = live
    ? [conflict && t('ตกลงกับผู้จัดว่าจะอยู่ช่วงไหน'), t(NOTE_STEP)]
    : [
        conflict && t('ตกลงกับผู้จัดว่าจะเข้าประชุมช่วงไหน'),
        waiting && t('ตรวจเวลาว่างแล้วตอบคำเชิญ'),
        info.decision && t('เตรียมทางเลือกพร้อมข้อดีและข้อจำกัด เพื่อช่วยทีมตัดสินใจ'),
        !agenda && t('ขอวาระและผลที่คาดหวังจากผู้จัดก่อนเตรียมเอกสาร'),
        info.topic && !info.decision && t('จดคำถามที่ต้องการข้อสรุปจากการประชุม'),
      ];
  const todo = steps.filter((step): step is string => Boolean(step));
  return (
    <div className="plan-checks">
      {agenda && <h3>{t('จากคำเชิญ')}</h3>}
      {info.topic && (
        <p>
          <b>{t('คุยเรื่องอะไร')}</b> · {info.topic}
        </p>
      )}
      {info.decision && (
        <p>
          <b>{t('ต้องตัดสินใจ')}</b> · {info.decision}
        </p>
      )}
      {info.preparation && (
        <label>
          <input type="checkbox" />
          <span>{info.preparation}</span>
        </label>
      )}
      {todo.length > 0 && (
        <>
          <h3>{t('ข้อเสนอจากผู้ช่วย')}</h3>
          {todo.map((text, i) => (
            <label key={i}>
              <input type="checkbox" />
              <span>{text}</span>
            </label>
          ))}
        </>
      )}
    </div>
  );
}
