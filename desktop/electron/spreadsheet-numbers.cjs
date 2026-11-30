const IDENTIFIER_COL_RE =
  /รหัส|\b(?:code|id)\b|เลขบัตร|บัตรประชาชน|citizen|national\s*id|เลขบัญชี|account\s*(?:no|num|number)|เบอร์โทร|โทรศัพท์|phone|mobile|employee\s*id|tax\s*id|เลขผู้เสียภาษี|เลขประจำตัว/i;
const AMOUNT_COL_RE =
  /งบประมาณ|จำนวนเงิน|วงเงิน|ยอดเงิน|รายรับ|รายจ่าย|ค่าใช้จ่าย|ต้นทุน|ราคา|เงินบาท|\b(?:amount|budget|revenue|cost|price|expense|balance|THB|baht|USD|EUR|GBP)\b/i;
const SUMMARY_ROW_RE = /^(?:รวม|รวมทั้งหมด|รวมทั้งสิ้น|ยอดรวม|ผลรวม|สุทธิ|total|grand\s*total|subtotal|sum)(?:\s|:|$)/i;
// Only a vertical aggregate of earlier cells in this column is a summary. A running or
// horizontal total can include an earlier reference without making its current row a summary.
const VERTICAL_AGGREGATE_RE = /^(?:_xlfn\.)?(SUM|SUBTOTAL|AGGREGATE|AVERAGE|SUMIF|SUMIFS|AVERAGEIF|AVERAGEIFS)\s*\((.*)\)$/i;
const LOCAL_COLUMN_RANGE_RE =
  /^(?:(?:'((?:[^']|'')+)'|([A-Z0-9_\p{L}]+))!)?\$?([A-Z]{1,3})\$?([1-9]\d*)(?::\$?([A-Z]{1,3})\$?([1-9]\d*))?$/iu;

function aggregateArgs(text) {
  const parts = [];
  let start = 0;
  let nesting = 0;
  let quote;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) {
        if (text[i + 1] === quote) i++;
        else quote = undefined;
      }
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === '(') {
      nesting++;
    } else if (ch === ')') {
      nesting--;
    } else if (!nesting && (ch === ',' || ch === ';')) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  return [...parts, text.slice(start).trim()];
}

function isVerticalSummaryFormula(formula, sheetName, column, row) {
  const match = VERTICAL_AGGREGATE_RE.exec(formula.trim().replace(/^=\s*/, ''));
  if (!match) return false;
  const op = match[1].toUpperCase();
  const parts = aggregateArgs(match[2]);
  const options = op === 'SUBTOTAL' ? 1 : op === 'AGGREGATE' ? 2 : 0;
  if (!parts.slice(0, options).every(part => /^\d+$/.test(part))) return false;
  const conditionalColumn = op === 'SUMIF' || op === 'AVERAGEIF' ? (parts[2] ?? parts[0]) : parts[0];
  const ranges = ['SUMIF', 'SUMIFS', 'AVERAGEIF', 'AVERAGEIFS'].includes(op) ? [conditionalColumn] : parts.slice(options);
  if (!ranges.length) return false;
  return ranges.every(range => {
    const ref = LOCAL_COLUMN_RANGE_RE.exec(range);
    if (!ref) return false;
    const sheet = ref[1]?.replaceAll("''", "'") ?? ref[2];
    return (
      (sheet === undefined || sheet.toLowerCase() === sheetName?.toLowerCase()) &&
      ref[3].toUpperCase() === column &&
      Number(ref[4]) < row &&
      (!ref[5] || (ref[5].toUpperCase() === column && Number(ref[6]) < row))
    );
  });
}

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
    .trim();
  if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(normalized)) return null;
  const digits = normalized.replace(/,/g, '');
  if (/^0\d{2,}$/.test(digits)) return null;
  const num = Number(digits) * (negative && !normalized.startsWith('-') ? -1 : 1);
  return Number.isFinite(num) && (amountColumn || /(?:THB|USD|EUR|GBP|บาท|[฿$€£])/i.test(trimmed) || !isIdentifierInteger(num))
    ? num
    : null;
}

module.exports = { AMOUNT_COL_RE, IDENTIFIER_COL_RE, SUMMARY_ROW_RE, isVerticalSummaryFormula, parseSummableNumber };
