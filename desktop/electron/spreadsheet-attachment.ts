// Host-side spreadsheet extraction formatter & numeric statistics builder for .xlsx, .csv, and .tsv attachments.
// Computes exact totals/averages/min/max in trusted host code so the AI does not miscalculate office budgets or tables.

export type ColumnNumericStat = {
  column: string;
  count: number;
  sum: number;
  avg: number;
  min: number;
  max: number;
};

export type ExtractedWorksheet = {
  name: string;
  titleBanner?: string;
  rowCount: number;
  columnCount: number;
  previewRows: string[][];
  truncatedRows: boolean;
  truncatedCols: boolean;
  statsTruncatedRows?: boolean;
  statsTruncatedCols?: boolean;
  skippedSummaryRows?: number;
  formulaCount: number;
  numericStats: ColumnNumericStat[];
};

const NUM_FMT = new Intl.NumberFormat('th-TH', { maximumFractionDigits: 2 });
const fmt = (n: number) => (Number.isFinite(n) ? NUM_FMT.format(n) : '–');
const cleanCell = (value: string) =>
  String(value || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim()
    .slice(0, 160);
const IDENTIFIER_COL_RE =
  /เลขบัตร|บัตรประชาชน|citizen|national\s*id|เลขบัญชี|account\s*(?:no|num|number)|เบอร์โทร|โทรศัพท์|phone|mobile|รหัสพนักงาน|employee\s*id|รหัสประจำตัว|tax\s*id|เลขผู้เสียภาษี|เลขประจำตัว/i;
const SUMMARY_ROW_RE = /^(?:รวม|รวมทั้งหมด|รวมทั้งสิ้น|ยอดรวม|ผลรวม|สุทธิ|total|grand\s*total|subtotal|sum)(?:\s|:|$)/i;
const THAI_DIGITS = '๐๑๒๓๔๕๖๗๘๙';
const toArabicDigits = (s: string) => s.replace(/[๐-๙]/g, d => String(THAI_DIGITS.indexOf(d)));
const isIdentifierInteger = (n: number) => Number.isInteger(n) && Math.abs(n) >= 1_000_000_000 && Math.abs(n) <= 9_999_999_999_999_999;

/** Parses a spreadsheet scalar as a summable numeric quantity, ignoring identifier-like codes, phones, tax IDs, and 10–16 digit IDs. */
export function parseSummableNumber(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) && !isIdentifierInteger(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const trimmed = toArabicDigits(raw.trim());
  if (!trimmed || trimmed.length > 32) return null;
  // Skip phone numbers, tax IDs, national IDs, bank accounts, postal codes, and padded identifiers.
  if (/^0\d{2,}$/.test(trimmed)) return null;
  if (/^\d{10,16}$/.test(trimmed)) return null;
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
  if (/^0\d{2,}$/.test(normalized) || /^\d{10,16}$/.test(normalized)) return null;
  const num = Number(normalized) * (negative && !normalized.startsWith('-') ? -1 : 1);
  return Number.isFinite(num) && !isIdentifierInteger(num) ? num : null;
}

/** Computes exact host-verified numeric statistics per column from a 2D table whose first row holds column headings. */
export function computeColumnStats(rows: unknown[][], maxRows = 5000): ColumnNumericStat[] {
  if (rows.length < 2) return [];
  const header = rows[0].map((v, i) => String(v ?? '').trim() || `คอลัมน์ ${i + 1}`);
  const colCount = Math.min(header.length, 30);
  const stats: ColumnNumericStat[] = [];
  const dataRowEnd = Math.min(rows.length, maxRows + 1);

  for (let c = 0; c < colCount; c++) {
    if (IDENTIFIER_COL_RE.test(header[c])) continue;
    let count = 0;
    let nonEmpty = 0;
    let sum = 0;
    let min = Infinity;
    let max = -Infinity;
    for (let r = 1; r < dataRowEnd; r++) {
      const firstCell = String(rows[r]?.find(v => String(v ?? '').trim()) ?? '').trim();
      if (SUMMARY_ROW_RE.test(firstCell)) continue;
      const cell = rows[r]?.[c];
      if (cell === null || cell === undefined || String(cell).trim() === '') continue;
      nonEmpty++;
      const num = parseSummableNumber(cell);
      if (num === null) continue;
      count++;
      sum += num;
      if (num < min) min = num;
      if (num > max) max = num;
    }
    // Only report numeric stats when at least 2 numeric values exist and at least half of non-empty cells are numeric.
    if (count >= 2 && count * 2 >= nonEmpty) {
      stats.push({
        column: header[c].slice(0, 60),
        count,
        sum: Number(sum.toPrecision(12)),
        avg: Number((sum / count).toPrecision(12)),
        min,
        max,
      });
    }
  }
  return stats;
}

function renderStatsTable(stats: ColumnNumericStat[], notes: string[] = []): string {
  if (!stats.length) return '';
  const lines = [
    '### สรุปสถิติตัวเลขที่ระบบคำนวณจากข้อมูลจริง',
    '| คอลัมน์ | จำนวนค่า | ผลรวม | ค่าเฉลี่ย | ต่ำสุด | สูงสุด |',
    '| --- | ---: | ---: | ---: | ---: | ---: |',
    ...stats.map(s => `| ${cleanCell(s.column)} | ${fmt(s.count)} | ${fmt(s.sum)} | ${fmt(s.avg)} | ${fmt(s.min)} | ${fmt(s.max)} |`),
    ...notes.map(note => `_(${note})_`),
  ];
  return lines.join('\n');
}

/** Formats extracted Excel worksheets into a bounded Markdown summary + preview tables ready for privacy scanning. */
export function formatWorkbookForAttachment(
  sheets: ExtractedWorksheet[],
  maxChars = 150_000,
  totalSheetCount?: number,
): { text: string; totalRows: number } {
  const totalRows = sheets.reduce((acc, s) => acc + s.rowCount, 0);
  const sheetLabel =
    totalSheetCount && totalSheetCount > sheets.length ? `แสดง ${sheets.length} จาก ${fmt(totalSheetCount)} ชีต` : `${sheets.length} ชีต`;
  const parts: string[] = [`# ข้อมูลจากไฟล์ Excel (${sheetLabel} · รวม ${fmt(totalRows)} แถว)`];
  let chars = parts[0].length;

  for (const sheet of sheets) {
    const headerLines = [
      '',
      `## ชีต: ${cleanCell(sheet.name)} (${fmt(sheet.rowCount)} แถว × ${fmt(sheet.columnCount)} คอลัมน์${sheet.formulaCount ? ` · สูตร ${fmt(sheet.formulaCount)} เซลล์` : ''})`,
    ];
    if (sheet.titleBanner) headerLines.push(`หัวเรื่องชีต: ${cleanCell(sheet.titleBanner)}`);
    const statNotes: string[] = [];
    if (sheet.statsTruncatedRows) statNotes.push(`สถิติคำนวณจาก 5,000 แถวแรกจากทั้งหมด ${fmt(sheet.rowCount)} แถว`);
    if (sheet.statsTruncatedCols) statNotes.push(`สถิติคำนวณจาก 30 คอลัมน์แรกจากทั้งหมด ${fmt(sheet.columnCount)} คอลัมน์`);
    if (sheet.skippedSummaryRows) statNotes.push(`ข้ามแถวสรุป/สูตรรวม ${fmt(sheet.skippedSummaryRows)} แถวเพื่อไม่ให้นับยอดซ้ำ`);
    const statsBlock = renderStatsTable(sheet.numericStats, statNotes);
    if (statsBlock) headerLines.push('', statsBlock);

    const preview = sheet.previewRows;
    if (preview.length) {
      const cols = Math.min(24, Math.max(1, ...preview.map(r => r.length)));
      const headRow = Array.from({ length: cols }, (_, i) => cleanCell(preview[0][i] || `คอลัมน์ ${i + 1}`));
      headerLines.push(
        '',
        `### ตัวอย่างข้อมูล (${preview.length} แถวแรก${sheet.truncatedRows ? ` จากทั้งหมด ${fmt(sheet.rowCount)} แถว` : ''})`,
        `| ${headRow.join(' | ')} |`,
        `| ${headRow.map(() => '---').join(' | ')} |`,
      );
      for (let r = 1; r < preview.length; r++) {
        const line = `| ${Array.from({ length: cols }, (_, i) => cleanCell(preview[r][i] || '')).join(' | ')} |`;
        if (chars + headerLines.join('\n').length + line.length + 120 > maxChars) {
          headerLines.push(`_(ตัดตัวอย่างข้อมูลที่เหลือเพื่อให้อยู่ในขีดจำกัดความยาว · ใช้สถิติสรุปด้านบนในการคำนวณ)_`);
          break;
        }
        headerLines.push(line);
      }
      if (sheet.truncatedCols) {
        headerLines.push(`_(แสดงตัวอย่าง 24 คอลัมน์แรกจากทั้งหมด ${fmt(sheet.columnCount)} คอลัมน์)_`);
      }
    } else {
      headerLines.push('', '_(ชีตนี้ไม่มีข้อมูล)_');
    }

    const block = headerLines.join('\n');
    if (chars + block.length > maxChars) {
      parts.push(`\n_(ข้ามชีต "${cleanCell(sheet.name)}" เนื่องจากความยาวรวมถึงขีดจำกัดแล้ว)_`);
      break;
    }
    parts.push(block);
    chars += block.length;
  }

  return { text: parts.join('\n'), totalRows };
}

/** Parses RFC-4180 CSV or TSV text into bounded rows (runs after privacy masking so masked tokens are never leaked). */
export function parseDelimitedRows(text: string, delimiter: ',' | '\t', maxRows = 5001): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  const clean = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"' && clean[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && !cell.trim()) {
      cell = '';
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some(v => v.length > 0)) rows.push(row);
      row = [];
      cell = '';
      if (rows.length >= maxRows) break;
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some(v => v.length > 0) && rows.length < maxRows) rows.push(row);
  }
  return rows;
}

/** Appends host-computed numeric column statistics to already privacy-checked CSV/TSV attachment text. */
export function enrichDelimitedAttachmentText(text: string, extension: string, maxChars = 175_000): string {
  const delimiter: ',' | '\t' | null = extension === 'csv' ? ',' : extension === 'tsv' ? '\t' : null;
  if (!delimiter || !text.trim()) return text;
  const rows = parseDelimitedRows(text, delimiter, 5002);
  const truncated = rows.length > 5001;
  const capped = truncated ? rows.slice(0, 5001) : rows;
  const stats = computeColumnStats(capped);
  if (!stats.length) return text;
  const rowNote = truncated ? `คำนวณจาก 5,000 แถวแรก (ไฟล์นี้มีมากกว่า 5,000 แถว)` : `จำนวนข้อมูลทั้งหมด ${fmt(capped.length - 1)} แถว`;
  const summary = `\n\n${renderStatsTable(stats)}\n_(${rowNote})_`;
  return text.length + summary.length <= maxChars ? text + summary : text;
}
