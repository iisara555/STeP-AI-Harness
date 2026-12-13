import { useEffect, useRef, useState } from 'react';
import { ChevronRight, FileText, PenLine, ScanText } from './icons';
import { t } from './i18n';
import type { SignatureStatus } from './receipt-vision';

export type ReceiptQuestion = { text: string; target?: string; title?: string };

type Props = {
  merchant?: string;
  date?: string;
  number?: string;
  total?: string;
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
  const [editing, setEditing] = useState<'address' | 'signature'>();
  useEffect(() => {
    if (editing) dialog.current?.showModal();
  }, [editing]);
  const { merchant, date, number, total, questions } = props;
  return (
    <div className="receipt-overview">
      <header>
        <div>
          <h2>{merchant?.trim() || props.fallback}</h2>
          <span>{[date, number].filter(Boolean).join(' · ')}</span>
        </div>
        {total?.trim() && <strong>{total}</strong>}
      </header>
      <details className="receipt-review-status">
        <summary>
          <b>REVIEW</b>
          {t('ต้องให้เจ้าหน้าที่การเงินตรวจสอบ')}
          <ChevronRight size={15} />
        </summary>
        <p>{t('ยังไม่มีผลตรวจจากชุดกฎที่ฝ่ายการเงินรับรอง คุณตรวจข้อมูลเทียบกับต้นฉบับและบันทึกไว้ก่อนได้')}</p>
      </details>
      {questions.length > 0 && (
        <section className="receipt-questions">
          <h3>{t('ตรวจเพิ่ม {0} จุด', questions.length)}</h3>
          {questions.map(({ text, target, title }) => (
            <button
              className="receipt-question"
              key={text}
              type="button"
              onClick={() => {
                if (target === 'address' || target === 'signature') {
                  setEditing(target);
                } else props.showField(target);
              }}
            >
              {target === 'signature' ? <PenLine size={19} /> : target === 'address' ? <FileText size={19} /> : <ScanText size={19} />}
              <span>
                {title && <strong>{title}</strong>}
                <span>{text}</span>
              </span>
              <ChevronRight size={16} />
            </button>
          ))}
        </section>
      )}
      <dialog ref={dialog} className="receipt-edit-dialog" aria-labelledby="receipt-edit-label" onClose={() => setEditing(undefined)}>
        {editing && (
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
        )}
      </dialog>
    </div>
  );
}
