import { parseReceiptDate, type ClaimCategory, type ComplianceItem, type DocumentType } from './receipt-compliance';
import { amount, vatInSatang } from './receipt-money';
import { RECEIPT_FIELDS, type ReceiptField } from './receipt-vision';
import { formatThaiDate } from './thai-date';

const digits = (value: string) => value.replace(/[๐-๙]/g, d => String('๐๑๒๓๔๕๖๗๘๙'.indexOf(d)));

/** Format values already read from the source. Never calculate an absent amount or repair an identifier. */
export function formValues(input: Partial<Record<ReceiptField, string>>): Record<ReceiptField, string> {
  return Object.fromEntries(
    RECEIPT_FIELDS.map(key => {
      let value = digits(input[key] || '').trim();
      if (key === 'date' && value) {
        const date = parseReceiptDate(value);
        if (date) value = formatThaiDate(date);
      }
      if (['subtotal', 'vat', 'total'].includes(key) && value) {
        const number = key === 'vat' ? vatInSatang(value) / 100 : amount(value);
        // Only format whole amounts or up to two decimal places; preserve other readings for review.
        if (Number.isFinite(number) && Math.abs(number) < 1e12) value = number.toFixed(2);
      }
      if (key === 'taxId' && /^[\d\s-]+$/.test(value)) value = value.replace(/[\s-]/g, '');
      return [key, value];
    }),
  ) as Record<ReceiptField, string>;
}

/** Only explicit item labels qualify: shop names and unrelated receipt text are never expense-purpose evidence. */
export function expenseDescriptionFromText(text: string) {
  const lines = text
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean);
  for (let index = 0; index < lines.length; index++) {
    const match = /^(?:รายการ(?:\s*DESCRIPTION)?|description)\s*[:：]?\s*(.*)$/i.exec(lines[index]);
    if (!match) continue;
    const items: string[] = [];
    const column = /^(?:จำนวน(?:\s*QUANTITY)?|quantity|หน่วย(?:\s*UNIT)?|unit|จำนวนเงิน(?:\s*AMOUNT)?|amount)(?:\s*(?:บาท|BAHT))?$/i;
    const boundary = /^(?:ยอด|รวม|ภาษี|ผู้|ชื่อ|นามลูกค้า|ที่อยู่|เลข|วันที่|total\b|subtotal\b|vat\b|received\b|name\b|address\b|date\b)/i;
    const source = match[1] ? [match[1]] : lines.slice(index + 1, index + 21);
    for (const line of source) {
      if (column.test(line)) continue;
      if (boundary.test(line)) break;
      if (/^[๐-๙\d\s,.฿/+-]+(?:\s*(?:บาท|THB))?$/i.test(line)) continue;
      // Unrecognized column labels are not items; do not continue into unrelated sections.
      if (/^(?:จำนวน|quantity|หน่วย|unit|amount)\b/i.test(line) || /^(?:จำนวน|หน่วย)/.test(line)) break;
      items.push(line);
    }
    return items.join('; ').slice(0, 300);
  }
  return '';
}

// Names from the AFP circular table (docs/knowledge/afp-operational-circulars.md §3), so a person who does not know the codes
// can read the suggestion.
const EXPENSE_CODE_NAMES: Record<string, string> = {
  A1: 'ค่าอาหารและเครื่องดื่มจัดประชุม/อบรม/กิจกรรม',
  A2: 'ค่าอาหารและเครื่องดื่มเลี้ยงรับรอง',
  A3: 'ค่าอาหารและเครื่องดื่มประชุมทีม/ฝ่าย',
  A4: 'ค่าอาหารและเครื่องดื่ม inhouse training',
  A5: 'ค่าลงทะเบียน',
  A6: 'ค่าเงินรางวัล / Voucher',
  A7: 'ค่าตอบแทนวิทยากร',
  A8: 'ค่าตอบแทนกรรมการและนักศึกษา',
  A9: 'ค่าใช้จ่ายเดินทางไปราชการ',
  'A9.1': 'ค่าที่พักและภาษีที่พัก',
  'A9.2': 'ค่าพาหนะเดินทางไปราชการ',
  'A9.3': 'ค่าธรรมเนียมจอดรถ',
  'A9.4': 'ค่าเบี้ยเลี้ยง',
  'A9.5': 'ค่าธรรมเนียมคืน/เปลี่ยนบัตรโดยสาร',
  'A9.6': 'ค่าทางด่วน',
  'A9.7': 'ค่าเบี้ยประกันเดินทาง',
  A11: 'ค่าไปรษณีย์',
  A12: 'ค่าตรวจสอบรับรองระบบ ISO',
  A13: 'ค่าสมาชิก/ค่าบำรุงประจำปี',
  A14: 'ค่าสวัสดิการพนักงาน (เฉพาะทีม HD)',
  A15: 'ค่าสนับสนุนผู้ประกอบการ/ผู้เข้าร่วม',
  A16: 'ค่าบริการอื่น ๆ / ค่าธรรมเนียมธนาคาร',
  A17: 'สินค้า INNO STORE / NSP Food Hall / ของที่ระลึก STeP',
  A18: 'ค่าสาธารณูปโภค (เฉพาะทีม GA)',
  A19: 'ขอใช้บริการหน่วยงานภายใน มช. (ไม่เกิน 50,000 บาท)',
  B1: 'จัดประชุม อบรม สัมมนา หรือจัดงาน',
  B3: 'ค่าโล่ ใบประกาศนียบัตร กรอบใบประกาศ',
  B6: 'ค่ากำจัดสัตว์พาหะ เชื้อโรค เชื้อรา',
  B7: 'สมาชิก หนังสือ วารสาร สื่ออิเล็กทรอนิกส์',
  B8: 'ค่ากำจัดสิ่งปฏิกูล จัดเก็บขยะ',
  B9: 'วัสดุและวัตถุดิบสำหรับงานหรือกิจกรรม',
  'B9.2': 'วัตถุดิบสำหรับกิจกรรม',
  B10: 'ค่าน้ำดื่ม',
  BV: 'ค่าพาหนะ',
  BV1: 'ค่าพาหนะรวมน้ำมันเชื้อเพลิง',
  BV2: 'ค่าพาหนะไม่รวมน้ำมันเชื้อเพลิง',
};
/** "B10 · ค่าน้ำดื่ม": the code AFP uses plus its plain name. */
export function expenseCodeLabel(code: string) {
  return EXPENSE_CODE_NAMES[code] ? `${code} · ${EXPENSE_CODE_NAMES[code]}` : code;
}

/** Suggestions reference the registered AFP circular; receipt transcription cannot prove eligibility or budget. */
export function expenseCategorySuggestion(description: string, purpose = '', date = '') {
  const evidence = `${description} ${purpose}`.trim();
  const candidates: string[] = [];
  if (
    /น้ำดื่ม|drinking water|bottled water/i.test(description) &&
    !/เครื่องดื่ม|กาแฟ|ชา|สมูทตี้|น้ำผลไม้|เบียร์|ไวน์|สุรา|coffee|smoothie|beer|wine/i.test(description)
  )
    candidates.push('B10');
  if (/หนังสือ|จุลสาร|วารสาร|shutterstock|line\s*oa/i.test(description)) candidates.push('B7');
  if (/ค่าโล่|ใบประกาศนียบัตร|กรอบใบประกาศ/.test(description)) candidates.push('B3');
  if (/กำจัด(?:สัตว์พาหะ|เชื้อโรค|เชื้อรา)|พ่นฆ่าเชื้อ/.test(description)) candidates.push('B6');
  if (/กำจัดสิ่งปฏิกูล|จัดเก็บขยะ/.test(description)) candidates.push('B8');
  if (/วัตถุดิบ|อาหารสด|ผลไม้|ของไหว้/.test(description) && /พิธีกรรม|ไหว้ศาล|ของไหว้|ทางศาสนา/.test(purpose)) candidates.push('B9.2');
  if (/เช่า(?:สถานที่|อุปกรณ์)|ช่างภาพ|พิธีกร/.test(description) && /ประชุม|อบรม|สัมมนา|จัดงาน/.test(purpose)) candidates.push('B1');
  if (/จ้างเหมารถ|เช่ารถ/.test(description)) {
    const issued = parseReceiptDate(date);
    if (issued && issued >= new Date(Date.UTC(2026, 8, 1)))
      candidates.push(/ไม่รวม(?:น้ำมัน|เชื้อเพลิง)/.test(description) ? 'BV2' : /รวมน้ำมัน|รวมเชื้อเพลิง/.test(description) ? 'BV1' : 'BV');
  }
  const hasMealWord = /อาหารว่าง|ข้าวกล่อง|อาหารกลางวัน|อาหารเย็น|ค่าอาหาร|coffee\s*break|อาหารและเครื่องดื่ม/i.test(description);
  if (/อาหาร|เครื่องดื่ม/.test(description) && /เลี้ยงรับรอง|ดูงาน|เยี่ยมชม/.test(evidence)) candidates.push('A2');
  else if (/อาหาร|เครื่องดื่ม/.test(description) && /ประชุมทีม|ประชุมฝ่าย/.test(evidence)) candidates.push('A3');
  else if (/อาหาร|เครื่องดื่ม/.test(description) && /inhouse|in-house/i.test(evidence)) candidates.push('A4');
  else if (hasMealWord && /ประชุม|อบรม|สัมมนา|จัดงาน|กิจกรรม/i.test(evidence)) candidates.push('A1');
  if (/ค่าลงทะเบียน|ลงทะเบียน(?:อบรม|เข้าร่วม|เยี่ยมชม)/.test(description)) candidates.push('A5');
  if (/ค่าเงินรางวัล|เงินรางวัล|บัตรกำนัล|\bvoucher\b/i.test(description)) candidates.push('A6');
  if (/ค่าตอบแทนวิทยากร|ค่าวิทยากร/.test(description)) candidates.push('A7');
  if (/ค่าตอบแทน(?:กรรมการ|นักศึกษา)/.test(description)) candidates.push('A8');
  if (/ค่าที่พัก|ค่าห้องพัก|ภาษีที่พัก|โรงแรม|\bhotel\b/i.test(description)) candidates.push('A9.1');
  if (/บัตรโดยสารเครื่องบิน|ตั๋วเครื่องบิน|ค่าแท็กซี่|ค่ารถไฟฟ้า|\bbts\b|\bmrt\b|airport\s*link/i.test(description))
    candidates.push('A9.2');
  if (/ค่าจอดรถ|ค่าธรรมเนียมจอดรถ/.test(description)) candidates.push('A9.3');
  if (/ค่าเบี้ยเลี้ยง/.test(description)) candidates.push('A9.4');
  if (/คืนบัตรโดยสาร|เปลี่ยนบัตรโดยสาร|ค่าธรรมเนียม.*บัตรโดยสาร/.test(description)) candidates.push('A9.5');
  if (/ค่าทางด่วน|ค่าธรรมเนียมผ่านทาง/.test(description)) candidates.push('A9.6');
  if (/ประกันเดินทาง|ประกันการเดินทาง/.test(description)) candidates.push('A9.7');
  if (/ค่าไปรษณีย์|ค่าบริการไปรษณีย์|เช่าตู้ไปรษณีย์/.test(description)) candidates.push('A11');
  if (/ตรวจสอบเพื่อรับรองระบบ|รับรองระบบ.*iso/i.test(description)) candidates.push('A12');
  if (/ค่าสมาชิกประจำปี|ค่าบำรุงประจำปี/.test(description)) candidates.push('A13');
  if (/ตรวจสุขภาพประจำปี|ค่าใช้จ่ายสำหรับพิธีศพ/.test(description)) candidates.push('A14');
  if (/ค่าสนับสนุน(?:ผู้ประกอบการ|ผู้เข้าร่วม|ม\.?\s*เครือข่าย)/.test(description)) candidates.push('A15');
  if (/ค่าธรรมเนียมธนาคาร|ค่าทำบัตรพนักงาน/.test(description)) candidates.push('A16');
  if (/inno\s*store|nsp\s*food\s*hall|สินค้าที่ระลึก\s*(?:rsp|step)/i.test(description)) candidates.push('A17');
  if (/ค่าน้ำมันรถยานพาหนะส่วนงาน|ค่าซิมการ์ดและโรมมิ่ง|ค่าโทรศัพท์ขององค์กร|ค่าอินเทอร์เน็ตขององค์กร/.test(description))
    candidates.push('A18');
  if (/ขอใช้บริการหน่วยงานภายใน\s*(?:มหาวิทยาลัยเชียงใหม่|มช\.?)/.test(description)) candidates.push('A19');
  const unique = [...new Set(candidates)];
  const parts = description.split(/\s*(?:;|\n|(?<!อาหาร|อาหารว่าง)และ(?!(?:เครื่องดื่ม|ภาษี)))\s*/).filter(part => part.trim());
  // A recognized line must not assign the full receipt to its category when other items remain unknown.
  const partCodes: string[] = parts.length > 1 ? parts.map(part => expenseCategorySuggestion(part, purpose, date).code) : [];
  const code = unique.length === 1 && (!partCodes.length || partCodes.every(part => part === unique[0])) ? unique[0] : '';
  const nextSteps: string[] = [];
  if (code.startsWith('BV')) {
    nextSteps.push('ดำเนินการค่าพาหนะผ่านกระบวนการจัดซื้อจัดจ้าง และตรวจยอดรวมไม่เกิน 10,000 บาทต่อคนขับรถต่อกิจกรรม');
  } else if (code.startsWith('B')) {
    nextSteps.push('ตรวจผลรวมทุกรายการในหมวดเดียวกัน ไม่เกิน 10,000 บาทต่อหมวด ไม่ใช่ตรวจเฉพาะใบนี้');
  } else if (code.startsWith('A')) {
    nextSteps.push('หมวด A ผ่านเงินยืมได้และไม่ต้องทำรายงานขอความเห็นชอบ 3 วันทำการ แต่ต้องตรวจอัตราและเอกสารเฉพาะหมวดย่อย');
  }
  if (code === 'B9.2') nextSteps.push('ดำเนินการผ่าน 5/10000 และแนบรูปถ่ายของไหว้ที่วางหน้าศาลเรียบร้อยแล้ว');
  if (code === 'B7' && /shutterstock|line\s*oa/i.test(description))
    nextSteps.push('หากเป็นการซื้อโปรแกรมหรือสิทธิ์เว็บไซต์ ต้องได้รับอนุมัติ ICT Committee ก่อน ผ่านทีม IQI ที่ cmu.to/it-request');
  if (code === 'A1') nextSteps.push('เทียบอัตรา (ว่าง 50 / กลางวัน 150 / เย็น 400 บาท/คน/มื้อ) และแนบรายชื่อผู้เข้าร่วมประชุม');
  if (code === 'A2')
    nextSteps.push('แยกใบขออนุมัติจากกิจกรรมอื่น และแนบ FM-AF-019 (รายชื่อ+รูปถ่าย) พร้อมบันทึกข้อความขออนุมัติเลี้ยงรับรอง');
  if (code === 'A3') nextSteps.push('เทียบอัตรา 300 บาท/คน และแนบรายชื่อผู้เข้าร่วมประชุมฝ่ายพร้อมลายมือชื่อ');
  if (code === 'A4') nextSteps.push('เทียบอัตรา (ว่าง 50 ร้านในอาคาร / กลางวัน 60 บาท/คน/มื้อ) และแนบรายชื่อผู้เข้าร่วมพร้อมลายมือชื่อ');
  if (code === 'A7') nextSteps.push('แนบ FM-AF-014, CV, กำหนดการ, หนังสือเชิญ และหนังสือตอบรับ (บรรยาย 2,000 / ปฏิบัติการ 1,000 บาท/ชม.)');
  if (code === 'A8')
    nextSteps.push('แนบ FM-AF-014, สำเนาบัตรประชาชน (นศ.ปฏิบัติงาน 50 บาท/ชม. · ฝึกงาน ป.ตรี 200 / ปวส.-ปวช. 100 บาท/วัน)');
  if (code === 'A9.1')
    nextSteps.push('เทียบเพดานที่พัก (1 คน 2,200 / 2 คน 2,400 / 3 คน 3,000 บาท/คืน) และแนบใบเสร็จพร้อม Folio เว้นแต่ใบเสร็จระบุครบ');
  if (code === 'A9.2') nextSteps.push('แนบ Boarding Pass / Itinerary / E-Ticket สำหรับตั๋วเครื่องบิน หรือรูปถ่ายมิเตอร์ประกอบกรณีแท็กซี่');
  if (code === 'A9.4')
    nextSteps.push('แนบ FM-AF-002 (ใบขอเบิก รายงานผล และหลักฐานการจ่ายเดินทาง); จ้างเหมารถตู้ตั้งแต่ 1 ก.ย. 2569 ใช้หมวด BV');
  if (code === 'A14') nextSteps.push('หมวด A14 ใช้ได้เฉพาะทีมพัฒนาศักยภาพบุคลากร (HD) เป็นผู้ยืมเท่านั้น');
  if (code === 'A15')
    nextSteps.push('จ่ายเงินให้ผู้ประกอบการหรือผู้เข้าร่วมกิจกรรมโดยตรงเท่านั้น และแนบ FM-AF-014 + สำเนาบัตรประชาชนกรณีเดินทาง/ที่พัก');
  if (code === 'A18') nextSteps.push('แท็บแนวปฏิบัติ 1 ก.ค. 69 ระบุหมวด A18 เฉพาะทีม GA เท่านั้น โปรดยืนยันกับ AFP/GA');
  if (code === 'A19') nextSteps.push('ตรวจวงเงินขอใช้บริการหน่วยงานภายใน มช. ต้องไม่เกิน 50,000 บาท');
  return {
    category: (code.startsWith('BV') ? 'BV' : code.startsWith('B') ? 'B' : code.startsWith('A') ? 'A' : 'unsure') as ClaimCategory,
    code,
    candidates: unique,
    evidence,
    provenance: 'AI_RECOMMENDATION',
    sourceRef: 'docs/knowledge/afp-operational-circulars.md#3',
    sourceStatus: 'registered-circular-not-live-policy-verification',
    budget: null,
    nextSteps,
  };
}

export function receiptAssessment(input: {
  type: DocumentType | '';
  values: Record<string, string>;
  items: ComplianceItem[];
  hasRuleWarnings: boolean;
  checked: boolean;
}) {
  let status: 'needs-document' | 'needs-correction' | 'needs-policy' | 'needs-actions' | 'awaiting-confirmation' | 'prepared';
  if (input.type === 'invoice_or_quotation' || input.type === 'transfer_slip' || input.type === 'disbursement_voucher')
    status = 'needs-document';
  else if (
    !input.values.merchant?.trim() ||
    !parseReceiptDate(input.values.date || '') ||
    !input.values.total?.trim() ||
    !Number.isFinite(amount(input.values.total || '')) ||
    amount(input.values.total || '') <= 0 ||
    input.items.some(item => item.status === 'missing' && !item.ifCategoryB) ||
    input.hasRuleWarnings
  )
    status = 'needs-correction';
  else if (!input.type || input.type === 'other' || input.items.some(item => item.source === 'need-source' && item.id !== 'buyer'))
    status = 'needs-policy';
  else if (input.items.some(item => (item.status === 'warn' || item.status === 'todo') && !item.ifCategoryB)) status = 'needs-actions';
  else status = input.checked ? 'prepared' : 'awaiting-confirmation';
  return { status, paymentApproved: false, policyVerified: false };
}
