import type { Verification } from '../electron/finance-registry';
import { t } from './i18n';

// A partial or unsupported service response cannot substantiate a regulatory decision.
function hasEvidence(result: Verification) {
  const present = (s: unknown) => typeof s === 'string' && s.trim().length > 0;
  if (result.engine !== 1 || !Array.isArray(result.findings)) return false;
  if (result.status === 'REVIEW' && !result.findings.length) return true;
  if (!present(result.edition?.version) || !present(result.edition?.hash)) return false;
  for (const f of result.findings) {
    const r = f?.reference;
    if (!r || ![f.id, r.document, r.revision, r.clause, r.from, r.sha256].every(present)) return false;
    if (f.status === 'FAIL' && (!present(f.issue) || !present(f.correction))) return false;
    if (!['PASS', 'REVIEW', 'FAIL', 'NA'].includes(f.status)) return false;
  }
  if (result.status === 'FAIL') return result.findings.some(f => f.status === 'FAIL');
  if (result.status === 'REVIEW') return !result.findings.some(f => f.status === 'FAIL');
  return (
    result.status === 'PASS' &&
    result.findings.some(f => f.status === 'PASS') &&
    result.findings.every(f => f.status === 'PASS' || f.status === 'NA')
  );
}

// Host clients provide the recorded service result. This view never derives a verdict from OCR or model feedback.
export function FinanceResult({ result: response }: { result: Verification | null }) {
  const result = response && hasEvidence(response) ? response : null;
  const status = result?.status ?? 'REVIEW';
  const labels = {
    PASS: t('ถูกต้องตามระเบียบ'),
    FAIL: t('ไม่เป็นไปตามระเบียบ'),
    REVIEW: t('ต้องให้เจ้าหน้าที่การเงินตรวจสอบ'),
    NA: t('ไม่ใช้กับกรณีนี้'),
  };
  const findings = result?.findings ?? [];
  const failures = findings.filter(f => f.status === 'FAIL');
  const review = !result
    ? t('ยังยืนยันผลตรวจไม่ได้ โปรดให้ฝ่ายการเงินตรวจสอบ')
    : result.reason === 'no-release' || result.reason === 'no-profile'
      ? t('ยังไม่มีชุดกฎที่อนุมัติสำหรับรายการนี้')
      : result.reason === 'invalid-evidence'
        ? t('ยังยืนยันข้อมูลหรือวันที่ใช้เลือกเกณฑ์ไม่ได้')
        : result.reason === 'conflict'
          ? t('พบเกณฑ์ที่ใช้ได้มากกว่าหนึ่งฉบับ ให้การเงินยืนยันฉบับที่ใช้')
          : result.reason === 'invalid-release'
            ? t('ยืนยันความถูกต้องของชุดกฎไม่ได้')
            : t('ข้อมูลไม่พอสำหรับตัดสิน ตรวจต้นฉบับและส่งให้การเงินพิจารณา');
  return (
    <section className="finance-result" data-state={status}>
      <header role="status">
        <strong>{status}</strong>
        <h3>{labels[status]}</h3>
      </header>
      {status === 'PASS' && <p>{t('ผ่านเฉพาะรายการที่ระบบตรวจได้ ผู้มีอำนาจยังต้องอนุมัติการเบิกจ่าย')}</p>}
      {status === 'REVIEW' && <p>{review}</p>}
      {failures.map(f => (
        <div className="finance-correction" key={f.id}>
          <strong>{f.issue}</strong>
          <p>
            {t('สิ่งที่ต้องแก้ไข')} · {f.correction}
          </p>
          <details>
            <summary>{t('ดูข้อกำหนดและหลักฐาน')}</summary>
            <Reference reference={f.reference} />
          </details>
        </div>
      ))}
      {status === 'FAIL' && findings.some(f => f.status === 'REVIEW') && <p>{t('ยังมีข้อมูลที่ต้องตรวจเพิ่มเติม')}</p>}
      {result?.edition && findings.length > 0 && (
        <details>
          <summary>
            {t('ข้อกำหนดที่ตรวจ')} ({findings.length})
          </summary>
          <p>
            {t('ฉบับที่ใช้ตรวจ')} · {result.edition.version}
          </p>
          <ul>
            {findings.map(f => (
              <li key={f.id}>
                <strong>{f.status === 'REVIEW' ? t('รอเจ้าหน้าที่ตรวจ') : f.status === 'NA' ? labels.NA : f.status}</strong> · {f.id}
                {f.status === 'NA' && ' · ' + f.issue}
                <Reference reference={f.reference} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
function Reference({ reference: r }: { reference: Verification['findings'][number]['reference'] }) {
  return (
    <p>
      {r.document} · {r.revision} · {r.clause}
      <br />
      {t('วันที่มีผล')} {r.from}
      {r.through && ' – ' + r.through}
    </p>
  );
}
