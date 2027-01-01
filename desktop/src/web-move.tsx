import { useState } from 'react';
import { Check, Download } from './icons';
import { t } from './i18n';

type Saved = { path: string; chats: number; memories: number; skills: number };

/** "ย้ายไปใช้บนเว็บ": saves this computer's chats, memories and own Skills as one file that STeP web reads. */
export function WebMove({ call, onError }: { call: (method: string, input?: any) => Promise<any>; onError: (error: unknown) => void }) {
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<Saved | null>(null);
  const save = async () => {
    setBusy(true);
    setSaved(null);
    try {
      setSaved(await call('webMoveExport'));
    } catch (error) {
      onError(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="web-move">
      <h2>{t('ใช้งานต่อบนเว็บ')}</h2>
      <p>
        {t(
          'บันทึกแชต ความจำ และ Skill ของคุณเป็นไฟล์เดียว แล้วเปิดไฟล์นั้นใน STeP บนเว็บ ที่ การตั้งค่า › บัญชีและองค์กร ไฟล์และรูปที่แนบในแชตไม่ได้ย้ายไปด้วย',
        )}
      </p>
      <button className="secondary" disabled={busy} onClick={() => void save()}>
        <Download size={16} /> {t('ย้ายไปใช้บนเว็บ')}
      </button>
      {saved && (
        <div role="status">
          <p>
            <Check size={16} /> {t('บันทึกแล้ว: แชต {0} ความจำ {1} Skill {2}', saved.chats, saved.memories, saved.skills)}
          </p>
          <p className="small muted">{saved.path}</p>
          <p className="small muted">{t('ไฟล์นี้มีข้อความแชตของคุณ ย้ายเสร็จแล้วให้ลบทิ้ง')}</p>
        </div>
      )}
    </section>
  );
}
