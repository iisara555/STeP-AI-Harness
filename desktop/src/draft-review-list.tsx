// The blanks still in a draft, grouped by what they need, so a person settles the important ones first.
// Local only: it reads the same brackets the export notice and the chat summary count.
import { useMemo } from 'react';
import { DRAFT_REVIEW_GROUPS, draftReviewItems, type DraftReviewItem } from './draft';
import { t } from './i18n';
import './draft-review.css';

export function DraftReviewList({
  text,
  onLocate,
  open,
}: {
  text: string;
  /** Moves the editor to the blank; leave out where the editor cannot select. */
  onLocate?: (item: DraftReviewItem) => void;
  open?: boolean;
}) {
  const items = useMemo(() => draftReviewItems(text), [text]);
  if (!items.length) return null;
  const total = items.reduce((sum, item) => sum + item.count, 0);
  const must = items.filter(item => item.level === 'must').reduce((sum, item) => sum + item.count, 0);
  return (
    <details className="draft-review-list" open={open}>
      <summary>
        {t('ตรวจก่อนใช้ · {0} จุด', total)}
        {must > 0 && <span className="draft-review-must">{t('ต้องยืนยัน {0}', must)}</span>}
      </summary>
      {DRAFT_REVIEW_GROUPS.map(group => {
        const list = items.filter(item => item.kind === group.kind);
        if (!list.length) return null;
        return (
          <section key={group.kind} className={'draft-review-group ' + group.kind} aria-label={t(group.label)}>
            <h4>{t(group.label)}</h4>
            <ul>
              {list.map(item => (
                <li key={item.text}>
                  {onLocate ? (
                    <button type="button" className="text-link" onClick={() => onLocate(item)}>
                      [{item.text}]
                    </button>
                  ) : (
                    <span>[{item.text}]</span>
                  )}
                  {item.where && <span className="small muted"> · {item.where}</span>}
                  {item.count > 1 && <span className="small muted"> {t('({0} จุด)', item.count)}</span>}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <p className="small muted">{t('AI ไม่ได้ยืนยันข้อมูลเหล่านี้ ผู้รับผิดชอบเรื่องต้องตรวจกับต้นเรื่องก่อนเสนอ')}</p>
    </details>
  );
}
