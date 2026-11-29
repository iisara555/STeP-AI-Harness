const IDENTIFIER_COL_RE =
  /รหัส|\b(?:code|id)\b|เลขบัตร|บัตรประชาชน|citizen|national\s*id|เลขบัญชี|account\s*(?:no|num|number)|เบอร์โทร|โทรศัพท์|phone|mobile|employee\s*id|tax\s*id|เลขผู้เสียภาษี|เลขประจำตัว/i;
const AMOUNT_COL_RE =
  /งบประมาณ|จำนวนเงิน|วงเงิน|ยอดเงิน|รายรับ|รายจ่าย|ค่าใช้จ่าย|ต้นทุน|ราคา|เงินบาท|\b(?:amount|budget|revenue|cost|price|expense|balance|THB|baht|USD|EUR|GBP)\b/i;
const SUMMARY_ROW_RE = /^(?:รวม|รวมทั้งหมด|รวมทั้งสิ้น|ยอดรวม|ผลรวม|สุทธิ|total|grand\s*total|subtotal|sum)(?:\s|:|$)/i;
const THAI_DIGITS = '๐๑๒๓๔๕๖๗๘๙';
const toArabicDigits = s => s.replace(/[๐-๙]/g, d => String(THAI_DIGITS.indexOf(d)));
const isIdentifierInteger = n => Number.isInteger(n) && Math.abs(n) >= 1_000_000_000 && Math.abs(n) <= 9_999_999_999_999_999;

/** Parses a spreadsheet scalar as a summable numeric quantity, ignoring identifier-like codes, phones, tax IDs, and 10–16 digit IDs. */
function parseSummableNumber(raw, amountColumn = false) {
  if (typeof raw === 'number') return Number.isFinite(raw) && (amountColumn || !isIdentifierInteger(raw)) ? raw : null;
  if (typeof raw !== 'string') return null;
  const trimmed = toArabicDigits(raw.trim());
  if (!trimmed || trimmed.length > 32) return null;
  let working = trimmed;
  let negative = false;
  if (working.startsWith('(') && working.endsWith(')')) {
    negative = true;
    working = working.slice(1, -1).trim();
  }
  const normalized = working
    .replace(/^(?:THB|USD|EUR|GBP|[฿$€£])\s*/i, '')
    .replace(/\s*(?:บาท|THB|USD|EUR|GBP|[฿$€£%])$/i, '')
    .replace(/,/g, '')
    .trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(normalized)) return null;
  if (/^0\d{2,}$/.test(normalized)) return null;
  const num = Number(normalized) * (negative && !normalized.startsWith('-') ? -1 : 1);
  return Number.isFinite(num) && (amountColumn || /(?:THB|USD|EUR|GBP|บาท|[฿$€£])/i.test(trimmed) || !isIdentifierInteger(num))
    ? num
    : null;
}

module.exports = { AMOUNT_COL_RE, IDENTIFIER_COL_RE, SUMMARY_ROW_RE, parseSummableNumber };
