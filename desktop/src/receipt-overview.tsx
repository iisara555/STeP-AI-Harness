import { useEffect, useRef, useState } from 'react';
import { CalendarClock, ChevronRight, Copy, FileText, ListChecks, MessageSquare, PenLine, ScanText } from './icons';
import { t } from './i18n';
import type { SignatureStatus } from './receipt-vision';

export type ReceiptQuestion = { text: string; target?: string; title?: string; warning?: boolean; amountMismatch?: boolean };

type Props = {
  merchant?: string;
  date?: string;
  number?: string;
  total?: string;
  comparison?: { sum: number; difference: number };
  onPreview?: () => void;
  copyText: (text: string) => Promise<unknown>;
  fallback: string;
  questions: ReceiptQuestion[];
  address?: string;
  signature: SignatureStatus;
  onAddress: (value: string) => void;
  onSignature: (value: SignatureStatus) => void;
  showField: (target?: string) => void;
};

// The OCR checklist describes the document, never an approved regulatory decision.
export function ReceiptOverview(props: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [editing, setEditing] = useState<'address' | 'signature' | 'draft'>();
  useEffect(() => {
    if (editing) dialog.current?.showModal();
  }, [editing]);
  const { merchant, date, number, total, questions, comparison } = props;
  const [first, ...others] = questions;
  const money = (satang: number) => (satang / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const open = ({ target }: ReceiptQuestion) => {
    if (target === 'address' || target === 'signature') setEditing(target);
    else props.showField(target);
  };
  const draft = [
    t('เรียนฝ่ายการเงิน'),
    [merchant, number && t('เลขที่ {0}', number), date, total && t('ยอด {0}', total)].filter(Boolean).join(' · '),
    t('ขอสอบถามว่าใบเสร็จนี้ใช้ประกอบการเบิกได้หรือไม่ และต้องแนบเอกสารอะไรเพิ่มเติม'),
    first && t('จุดที่ต้องตรวจเพิ่มเติม · {0}', first.text),
  ]
    .filter(Boolean)
    .join('\n');
  const draftRef = useRef<HTMLTextAreaElement>(null);
  const [copyNote, setCopyNote] = useState('');
  const ask = (
    <button
      type="button"
      className={first ? 'receipt-ask' : 'receipt-next'}
      onClick={() => {
        setCopyNote('');
        setEditing('draft');
      }}
    >
      <MessageSquare size={18} />
      {t('ร่างคำถามถึงการเงิน')}
    </button>
  );
  return (
    <div className="receipt-overview">
      <header>
        <div>
          <h2>{merchant?.trim() || props.fallback}</h2>
          <span>{[date, number].filter(Boolean).join(' · ')}</span>
        </div>
      </header>
      <section className="receipt-review-status">
        <div className="receipt-verdict" role="status">
          <CalendarClock size={16} />
          REVIEW · {t('ให้การเงินตรวจสอบ')}
        </div>
        <h3 className="receipt-outcome">
          {comparison
            ? t('ยอดต่างกัน {0} บาท', money(comparison.difference))
            : first
              ? t('ตรวจเพิ่ม {0} จุด', questions.length)
              : t('ยังยืนยันสิทธิ์เบิกไม่ได้')}
        </h3>
        <div className="receipt-reason">{first?.text || t('ให้ฝ่ายการเงินยืนยันสิทธิ์เบิกและเอกสารที่ต้องใช้')}</div>
        <div className="receipt-total">
          <div>
            <small>{t('ยอดรวมที่ชำระ')}</small>
            <strong>{total?.trim() || t('ยังไม่พบยอด')}</strong>
          </div>
          {comparison ? (
            <div>
              <small>{t('ยอดก่อนภาษีรวมภาษี')}</small>
              <strong>{money(comparison.sum)}</strong>
            </div>
          ) : (
            props.onPreview && (
              <button type="button" className="quiet" onClick={props.onPreview}>
                <ScanText size={16} />
                {t('ดูต้นฉบับ')}
              </button>
            )
          )}
        </div>
        {first ? (
          <button type="button" className="receipt-next receipt-question" onClick={() => open(first)}>
            <ScanText size={19} />
            <span>{first.title ? t('ตรวจ{0}', first.title) : t('ตรวจข้อมูลกับต้นฉบับ')}</span>
          </button>
        ) : (
          ask
        )}
        {others.length > 0 && (
          <details className="receipt-fold receipt-questions" open={others.some(q => q.warning) || undefined}>
            <summary>
              <ListChecks size={18} />
              {t('จุดอื่นที่ต้องตรวจ')}
              <small>{t('{0} รายการ', others.length)}</small>
            </summary>
            {others.map(q => (
              <button className="receipt-question" key={q.text} type="button" onClick={() => open(q)}>
                {q.target === 'signature' ? (
                  <PenLine size={19} />
                ) : q.target === 'address' ? (
                  <FileText size={19} />
                ) : (
                  <ScanText size={19} />
                )}
                <span>
                  {q.title && <strong>{q.title}</strong>}
                  <span>{q.text}</span>
                </span>
                <ChevronRight size={16} />
              </button>
            ))}
          </details>
        )}
        <details className="receipt-fold receipt-evidence">
          <summary>
            <FileText size={18} />
            {t('เหตุผลและข้ออ้างอิง')}
          </summary>
          <p>{t('ยังไม่มีผลตรวจจากเกณฑ์ที่ฝ่ายการเงินรับรอง การแก้ไขหรือบันทึกข้อมูลยังไม่ใช่การอนุมัติเบิกจ่าย')}</p>
          {first && ask}
        </details>
      </section>
      <dialog ref={dialog} className="receipt-edit-dialog" aria-labelledby="receipt-edit-label" onClose={() => setEditing(undefined)}>
        {editing === 'draft' ? (
          <form
            onSubmit={async e => {
              e.preventDefault();
              const field = draftRef.current;
              if (!field?.value.trim()) return;
              try {
                await props.copyText(field.value);
                setCopyNote(t('คัดลอกแล้ว ยังไม่ได้ส่งข้อความ'));
              } catch {
                field.select();
                setCopyNote(t('เลือกข้อความแล้ว ใช้เมนูคัดลอกของอุปกรณ์ได้เลย'));
              }
            }}
          >
            <h3 id="receipt-edit-label">{t('ร่างคำถามถึงการเงิน')}</h3>
            <p className="muted">{t('ตรวจข้อความก่อนคัดลอก ระบบจะไม่ส่งให้อัตโนมัติ')}</p>
            <textarea aria-label={t('ข้อความถึงการเงิน')} rows={7} ref={draftRef} defaultValue={draft} onChange={() => setCopyNote('')} />
            <div role="status">{copyNote}</div>
            <footer>
              <button type="button" className="quiet" onClick={() => dialog.current?.close()}>
                {t('ปิด')}
              </button>
              <button type="submit">
                <Copy size={16} />
                {t('คัดลอกข้อความ')}
              </button>
            </footer>
          </form>
        ) : (
          editing && (
            <form
              key={editing}
              onSubmit={event => {
                event.preventDefault();
                const value = String(new FormData(event.currentTarget).get('value') || '');
                if (editing === 'address') props.onAddress(value.trim());
                else props.onSignature(value as SignatureStatus);
                dialog.current?.close();
              }}
            >
              <h3 id="receipt-edit-label">{editing === 'address' ? t('ที่อยู่ผู้รับเงิน / ร้าน') : t('ลายเซ็นผู้รับเงิน')}</h3>
              <p className="muted">{t('ระบุสิ่งที่เห็นในต้นฉบับ')}</p>
              {editing === 'address' ? (
                <input aria-labelledby="receipt-edit-label" name="value" defaultValue={props.address} />
              ) : (
                <select name="value" aria-labelledby="receipt-edit-label" defaultValue={props.signature}>
                  <option value="present">{t('พบลายเซ็นในช่องนี้')}</option>
                  <option value="absent">{t('ไม่พบลายเซ็นในช่องนี้')}</option>
                  <option value="uncertain">{t('ยังไม่แน่ใจ')}</option>
                </select>
              )}
              <footer>
                <button className="quiet" type="button" onClick={() => dialog.current?.close()}>
                  {t('ยกเลิก')}
                </button>
                <button type="submit">{t('ยืนยันข้อมูล')}</button>
              </footer>
            </form>
          )
        )}
      </dialog>
    </div>
  );
}
