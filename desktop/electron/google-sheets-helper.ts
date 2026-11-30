import { AMOUNT_COL_RE, IDENTIFIER_COL_RE, SUMMARY_ROW_RE, parseSummableNumber } from './spreadsheet-numbers.cjs';
import { tm } from './i18n';

/** Official Google Sheets error tokens checked during host-side read analysis. */
const SHEET_ERROR_RE = /^#(?:REF!|DIV\/0!|VALUE!|NAME\?|N\/A|NUM!|ERROR!|NULL!)$/;

/** Converts a 0-based column index to A1 column letters (0 -> A, 25 -> Z, 26 -> AA). */
export function columnIndexToLetter(index0: number): string {
  let n = Math.max(0, Math.floor(index0)) + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** Converts A1 column letters to a 0-based column index (A -> 0, AA -> 26). */
export function letterToColumnIndex(col: string): number {
  let n = 0;
  for (const ch of col.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return Math.max(0, n - 1);
}

/** Quotes a sheet title safely for A1 notation when it contains spaces, punctuation or non-ASCII characters. */
export function quoteSheetTitle(title: string): string {
  const clean = String(title || 'Sheet1');
  if (/^[A-Za-z0-9_]+$/.test(clean)) return clean;
  return `'${clean.replaceAll("'", "''")}'`;
}

export type ParsedA1Range = {
  sheet?: string;
  startCol: number;
  startRow: number;
  endCol?: number;
  endRow?: number;
};

/** Parses the sheet name and 0-based column / 1-based row coordinates of an A1 notation range. */
export function parseA1Range(range?: string): ParsedA1Range {
  const fallback: ParsedA1Range = { startCol: 0, startRow: 1 };
  if (typeof range !== 'string' || !range.trim()) return fallback;
  const text = range.trim();
  let sheet: string | undefined;
  let ref = text;
  const bang = text.lastIndexOf('!');
  if (bang !== -1) {
    const rawSheet = text.slice(0, bang).trim();
    sheet =
      rawSheet.startsWith("'") && rawSheet.endsWith("'") && rawSheet.length >= 2 ? rawSheet.slice(1, -1).replaceAll("''", "'") : rawSheet;
    ref = text.slice(bang + 1).trim();
  }
  const m = /^([A-Z]{1,3})([1-9]\d{0,6})?(?::([A-Z]{1,3})([1-9]\d{0,6})?)?$/i.exec(ref);
  if (!m) return { ...fallback, ...(sheet ? { sheet } : {}) };
  const startCol = letterToColumnIndex(m[1]);
  const startRow = m[2] ? Number(m[2]) : 1;
  const endCol = m[3] ? letterToColumnIndex(m[3]) : m[2] ? startCol : undefined;
  const endRow = m[4] ? Number(m[4]) : m[2] && !m[3] ? startRow : undefined;
  return {
    ...(sheet ? { sheet } : {}),
    startCol,
    startRow,
    ...(endCol !== undefined ? { endCol } : {}),
    ...(endRow !== undefined ? { endRow } : {}),
  };
}

export type SheetTabSummary = {
  sheetId: number;
  title: string;
  index: number;
  rows: number;
  columns: number;
  frozenRows: number;
  frozenCols: number;
  hidden: boolean;
  hasFilter: boolean;
  filterViews: number;
  mergedRanges: number;
  charts: number;
  protectedRanges: number;
  conditionalFormatRules: number;
  sampleRange: string;
};

export type SpreadsheetSummary = {
  title: string;
  locale?: string;
  timeZone?: string;
  tabCount: number;
  tabs: SheetTabSummary[];
  namedRanges?: { name: string; sheetId?: number }[];
};

/** Builds a compact, instant tab/GID map from a `sheets.get` response so models never guess sheetId or range bounds. */
export function summarizeSpreadsheetMetadata(data: any): SpreadsheetSummary | undefined {
  if (!data || typeof data !== 'object' || !Array.isArray(data.sheets)) return undefined;
  const tabs: SheetTabSummary[] = data.sheets.slice(0, 100).map((sheet: any, idx: number) => {
    const props = sheet?.properties || {};
    const grid = props.gridProperties || {};
    const title = typeof props.title === 'string' ? props.title : `Sheet${idx + 1}`;
    const rows = Number.isFinite(grid.rowCount) ? grid.rowCount : 0;
    const columns = Number.isFinite(grid.columnCount) ? grid.columnCount : 0;
    const sampleRows = Math.max(1, Math.min(rows || 200, 300));
    const sampleCols = Math.max(1, Math.min(columns || 12, 26));
    const sampleRange = `${quoteSheetTitle(title)}!A1:${columnIndexToLetter(sampleCols - 1)}${sampleRows}`;
    return {
      sheetId: typeof props.sheetId === 'number' ? props.sheetId : idx,
      title,
      index: typeof props.index === 'number' ? props.index : idx,
      rows,
      columns,
      frozenRows: Number.isFinite(grid.frozenRowCount) ? grid.frozenRowCount : 0,
      frozenCols: Number.isFinite(grid.frozenColumnCount) ? grid.frozenColumnCount : 0,
      hidden: Boolean(props.hidden),
      hasFilter: Boolean(sheet?.basicFilter),
      filterViews: Array.isArray(sheet?.filterViews) ? sheet.filterViews.length : 0,
      mergedRanges: Array.isArray(sheet?.merges) ? sheet.merges.length : 0,
      charts: Array.isArray(sheet?.charts) ? sheet.charts.length : 0,
      protectedRanges: Array.isArray(sheet?.protectedRanges) ? sheet.protectedRanges.length : 0,
      conditionalFormatRules: Array.isArray(sheet?.conditionalFormats) ? sheet.conditionalFormats.length : 0,
      sampleRange,
    };
  });
  const namedRanges = Array.isArray(data.namedRanges)
    ? data.namedRanges.slice(0, 50).map((nr: any) => ({
        name: String(nr?.name || ''),
        ...(typeof nr?.range?.sheetId === 'number' ? { sheetId: nr.range.sheetId } : {}),
      }))
    : undefined;
  return {
    title: typeof data.properties?.title === 'string' ? data.properties.title : '',
    ...(typeof data.properties?.locale === 'string' ? { locale: data.properties.locale } : {}),
    ...(typeof data.properties?.timeZone === 'string' ? { timeZone: data.properties.timeZone } : {}),
    tabCount: data.sheets.length,
    tabs,
    ...(namedRanges?.length ? { namedRanges } : {}),
  };
}

export type SheetColumnHeader = { col: string; name: string };
export type SheetColumnNumericStat = {
  col: string;
  column: string;
  count: number;
  sum: number;
  avg: number;
  min: number;
  max: number;
};

export type SheetRangeAnalysis = {
  range: string;
  rowCount: number;
  columnCount: number;
  nonEmptyRows: number;
  blankRows: number;
  titleBanner?: string;
  headerRow: number;
  nextEmptyRow: number;
  headers: SheetColumnHeader[];
  numericStats: SheetColumnNumericStat[];
  skippedSummaryRows: number;
  formulaCount: number;
  formulaErrorCount: number;
  formulaErrors: string[];
  statsTruncatedRows?: boolean;
  statsTruncatedCols?: boolean;
  boundaryReached?: boolean;
};

const nonEmptyCount = (row: unknown): number =>
  Array.isArray(row)
    ? row.reduce<number>((n, cell) => n + (cell !== null && cell !== undefined && String(cell).trim() !== '' ? 1 : 0), 0)
    : 0;

/**
 * Computes host-verified structural & numeric statistics on raw Google Sheets `values` rows.
 * Runs in trusted host code so the AI gets exact Thai-currency totals, A1 column letter mappings,
 * `nextEmptyRow`, and formula error diagnostics without arithmetic hallucination.
 */
export function analyzeSheetValues(
  range: string | undefined,
  values: unknown[][] | undefined,
  requestedRange?: string,
): SheetRangeAnalysis {
  const rows = Array.isArray(values) ? values : [];
  const parsed = parseA1Range(range || requestedRange);
  const reqParsed = parseA1Range(requestedRange);
  const rowCount = rows.length;
  let columnCount = 0;
  let nonEmptyRows = 0;
  let lastNonEmptyOffset = -1;
  let formulaCount = 0;
  let formulaErrorCount = 0;
  const formulaErrors: string[] = [];

  for (let r = 0; r < rows.length; r++) {
    const row = Array.isArray(rows[r]) ? rows[r] : [];
    if (row.length > columnCount) columnCount = row.length;
    let rowHasValue = false;
    for (let c = 0; c < row.length; c++) {
      const cell = row[c];
      if (cell === null || cell === undefined) continue;
      const text = String(cell).trim();
      if (!text) continue;
      rowHasValue = true;
      if (text.startsWith('=')) formulaCount++;
      if (SHEET_ERROR_RE.test(text)) {
        formulaErrorCount++;
        if (formulaErrors.length < 30) {
          formulaErrors.push(`${columnIndexToLetter(parsed.startCol + c)}${parsed.startRow + r}: ${text}`);
        }
      }
    }
    if (rowHasValue) {
      nonEmptyRows++;
      lastNonEmptyOffset = r;
    }
  }

  // Detect Row 1 title banner when row 0 has a single label and row 1 has >= 2 header columns.
  let headerOffset = 0;
  let titleBanner: string | undefined;
  if (rows.length >= 2 && nonEmptyCount(rows[0]) === 1 && nonEmptyCount(rows[1]) >= 2) {
    const bannerCell = (rows[0] as unknown[]).find(v => v !== null && v !== undefined && String(v).trim() !== '');
    if (bannerCell !== undefined) {
      titleBanner = String(bannerCell).trim().slice(0, 140);
      headerOffset = 1;
    }
  }

  const maxStatCols = 40;
  const maxStatRows = 5000;
  const inspectedCols = Math.min(columnCount, maxStatCols);
  const headerSource = Array.isArray(rows[headerOffset]) ? rows[headerOffset] : [];
  const headers: SheetColumnHeader[] = [];
  for (let c = 0; c < inspectedCols; c++) {
    const col = columnIndexToLetter(parsed.startCol + c);
    const rawName = headerSource[c];
    const name =
      rawName !== null && rawName !== undefined && String(rawName).trim() ? String(rawName).trim().slice(0, 80) : `คอลัมน์ ${col}`;
    headers.push({ col, name });
  }

  const numericStats: SheetColumnNumericStat[] = [];
  const dataStart = headerOffset + 1;
  const dataEnd = Math.min(rows.length, dataStart + maxStatRows);
  const summaryRowFlags = new Uint8Array(Math.max(0, dataEnd - dataStart));
  let skippedSummaryRows = 0;
  for (let r = dataStart; r < dataEnd; r++) {
    const row = Array.isArray(rows[r]) ? rows[r] : [];
    const firstCell = String(row.find(v => v !== null && v !== undefined && String(v).trim() !== '') ?? '').trim();
    if (SUMMARY_ROW_RE.test(firstCell)) {
      summaryRowFlags[r - dataStart] = 1;
      skippedSummaryRows++;
    }
  }

  if (dataEnd > dataStart) {
    for (let c = 0; c < inspectedCols; c++) {
      const header = headers[c];
      if (!header || IDENTIFIER_COL_RE.test(header.name)) continue;
      const amountColumn = AMOUNT_COL_RE.test(header.name);
      let count = 0;
      let nonEmpty = 0;
      let sum = 0;
      let min = Infinity;
      let max = -Infinity;
      for (let r = dataStart; r < dataEnd; r++) {
        if (summaryRowFlags[r - dataStart]) continue;
        const cell = rows[r]?.[c];
        if (cell === null || cell === undefined || String(cell).trim() === '') continue;
        nonEmpty++;
        const num = parseSummableNumber(cell, amountColumn);
        if (num === null) continue;
        count++;
        sum += num;
        if (num < min) min = num;
        if (num > max) max = num;
      }
      if (count >= 2 && count * 2 >= nonEmpty) {
        numericStats.push({
          col: header.col,
          column: header.name.slice(0, 60),
          count,
          sum: Number(sum.toPrecision(12)),
          avg: Number((sum / count).toPrecision(12)),
          min,
          max,
        });
      }
    }
  }

  const requestedRowSpan =
    reqParsed.endRow !== undefined && reqParsed.endRow >= reqParsed.startRow ? reqParsed.endRow - reqParsed.startRow + 1 : undefined;
  const boundaryReached = Boolean(requestedRowSpan && requestedRowSpan >= 20 && rowCount >= requestedRowSpan);

  return {
    range: range || requestedRange || '',
    rowCount,
    columnCount,
    nonEmptyRows,
    blankRows: Math.max(0, rowCount - nonEmptyRows),
    ...(titleBanner ? { titleBanner } : {}),
    headerRow: parsed.startRow + headerOffset,
    nextEmptyRow: lastNonEmptyOffset >= 0 ? parsed.startRow + lastNonEmptyOffset + 1 : parsed.startRow,
    headers,
    numericStats,
    skippedSummaryRows,
    formulaCount,
    formulaErrorCount,
    formulaErrors,
    ...(rows.length - dataStart > maxStatRows ? { statsTruncatedRows: true } : {}),
    ...(columnCount > maxStatCols ? { statsTruncatedCols: true } : {}),
    ...(boundaryReached ? { boundaryReached: true } : {}),
  };
}

/**
 * Compacts huge value grids after full host analysis so large Sheets never overflow tool-loop caches,
 * keeping the first 200 rows and last 50 rows while preserving full exact stats in `sheetAnalysis`.
 */
export function compactSheetValues(
  values: unknown[][],
  maxSerializedChars = 480_000,
): { values: unknown[][]; compacted: boolean; omittedMiddleRows: number } {
  if (!Array.isArray(values) || values.length <= 260) return { values, compacted: false, omittedMiddleRows: 0 };
  if (JSON.stringify(values).length <= maxSerializedChars) return { values, compacted: false, omittedMiddleRows: 0 };
  const head = values.slice(0, 200);
  const tail = values.slice(-50);
  const omittedMiddleRows = Math.max(0, values.length - head.length - tail.length);
  return {
    values: [
      ...head,
      [`... (ละไว้ ${omittedMiddleRows} แถวกลาง · ใช้ sheetAnalysis สำหรับสถิติรวมทั้งหมด หรืออ่านช่วงย่อยเพิ่ม) ...`],
      ...tail,
    ],
    compacted: true,
    omittedMiddleRows,
  };
}

const SHEET_BATCH_LABELS: Record<string, string> = {
  addSheet: 'เพิ่มแท็บใหม่',
  deleteSheet: 'ลบแท็บ',
  duplicateSheet: 'ทำสำเนาแท็บ',
  updateSheetProperties: 'ตั้งค่าแท็บ (ชื่อ/ตรึงแถว/สีแท็บ)',
  updateSpreadsheetProperties: 'ตั้งค่าไฟล์สเปรดชีต',
  updateCells: 'อัปเดตเซลล์และรูปแบบ',
  repeatCell: 'จัดรูปแบบช่วงเซลล์',
  appendCells: 'เพิ่มเซลล์ต่อท้าย',
  updateBorders: 'ใส่/แก้เส้นขอบตาราง',
  addBanding: 'ใส่สีสลับแถวตาราง',
  updateBanding: 'แก้สีสลับแถวตาราง',
  deleteBanding: 'ลบสีสลับแถวตาราง',
  insertDimension: 'แทรกแถว/คอลัมน์',
  deleteDimension: 'ลบแถว/คอลัมน์',
  appendDimension: 'เพิ่มจำนวนแถว/คอลัมน์',
  moveDimension: 'ย้ายตำแหน่งแถว/คอลัมน์',
  insertRange: 'แทรกช่วงเซลล์',
  deleteRange: 'ลบช่วงเซลล์',
  updateDimensionProperties: 'ปรับขนาดแถว/คอลัมน์',
  autoResizeDimensions: 'ปรับความกว้างคอลัมน์อัตโนมัติ',
  copyPaste: 'คัดลอกและวางช่วงเซลล์',
  cutPaste: 'ตัดและวางช่วงเซลล์',
  autoFill: 'เติมสูตร/ลำดับอัตโนมัติ',
  mergeCells: 'ผสานเซลล์',
  unmergeCells: 'ยกเลิกการผสานเซลล์',
  setBasicFilter: 'เปิด/ตั้งค่าตัวกรอง',
  clearBasicFilter: 'ล้างตัวกรอง',
  addFilterView: 'สร้างมุมมองตัวกรอง',
  updateFilterView: 'แก้มุมมองตัวกรอง',
  deleteFilterView: 'ลบมุมมองตัวกรอง',
  duplicateFilterView: 'ทำสำเนามุมมองตัวกรอง',
  sortRange: 'จัดเรียงข้อมูล',
  trimWhitespace: 'ตัดช่องว่างส่วนเกิน',
  textToColumns: 'แยกข้อความเป็นคอลัมน์',
  deleteDuplicates: 'ลบแถวข้อมูลซ้ำ',
  addConditionalFormatRule: 'เพิ่มการจัดรูปแบบตามเงื่อนไข',
  updateConditionalFormatRule: 'แก้การจัดรูปแบบตามเงื่อนไข',
  deleteConditionalFormatRule: 'ลบการจัดรูปแบบตามเงื่อนไข',
  setDataValidation: 'ตั้งค่าตัวเลือก/ตรวจสอบข้อมูล (Dropdown)',
  addProtectedRange: 'ป้องกันช่วงเซลล์',
  updateProtectedRange: 'แก้การป้องกันช่วงเซลล์',
  deleteProtectedRange: 'ยกเลิกการป้องกันช่วงเซลล์',
  addDimensionGroup: 'จัดกลุ่มแถว/คอลัมน์',
  updateDimensionGroup: 'แก้กลุ่มแถว/คอลัมน์',
  deleteDimensionGroup: 'ยกเลิกกลุ่มแถว/คอลัมน์',
  addChart: 'สร้างกราฟ',
  updateChartSpec: 'แก้ไขกราฟ',
  updateEmbeddedObjectPosition: 'ย้ายตำแหน่งกราฟ/วัตถุ',
  updateEmbeddedObjectBorder: 'แก้เส้นขอบกราฟ/วัตถุ',
  deleteEmbeddedObject: 'ลบกราฟ/วัตถุ',
  addTable: 'สร้างตารางโครงสร้าง',
  updateTable: 'แก้ตารางโครงสร้าง',
  deleteTable: 'ลบตารางโครงสร้าง',
  addSlicer: 'เพิ่มตัวกรอง Slicer',
  updateSlicerSpec: 'แก้ตัวกรอง Slicer',
  addNamedRange: 'เพิ่มชื่อช่วงเซลล์',
  updateNamedRange: 'แก้ชื่อช่วงเซลล์',
  deleteNamedRange: 'ลบชื่อช่วงเซลล์',
  findReplace: 'ค้นหาและแทนที่ข้อความ',
};

const fmtNum = (n: number) => (Number.isFinite(n) ? new Intl.NumberFormat('th-TH', { maximumFractionDigits: 2 }).format(n) : '–');
const previewCell = (v: unknown) =>
  String(v ?? '')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 60);

function renderRowsPreview(rows: unknown[][], maxRows = 10, maxCols = 8): string {
  if (!Array.isArray(rows) || !rows.length) return tm('ไม่มีข้อมูลแถว');
  const lines = rows.slice(0, maxRows).map((row, idx) => {
    const cells = Array.isArray(row) ? row : [];
    const shown = cells.slice(0, maxCols).map(previewCell);
    const suffix = cells.length > maxCols ? ` … (+${cells.length - maxCols})` : '';
    return `${idx + 1}. ${shown.join(' | ')}${suffix}`;
  });
  if (rows.length > maxRows) lines.push(tm('… และอีก {0} แถว', rows.length - maxRows));
  return lines.join('\n');
}

function countFormulasInGrid(rows: unknown[][]): number {
  let count = 0;
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    for (const cell of row) {
      if (typeof cell === 'string' && cell.trim().startsWith('=')) count++;
    }
  }
  return count;
}

export type SheetsWriteApprovalDetail = {
  body: string;
  facts: { label: string; value: string }[];
  preview: string;
  technical: string;
};

/** Builds a clear, human-readable Thai approval detail for Google Sheets write operations. */
export function buildSheetsWriteApproval(
  operation: string,
  params: Record<string, any>,
  body: Record<string, any>,
  accountLabel: string,
  technicalPreview: string,
  digest: string,
): SheetsWriteApprovalDetail | undefined {
  if (!operation.startsWith('sheets.')) return undefined;
  const facts: { label: string; value: string }[] = [{ label: tm('บัญชี Google'), value: accountLabel }];
  if (params?.spreadsheetId) facts.push({ label: tm('รหัสไฟล์ Google Sheet'), value: String(params.spreadsheetId) });
  const lines: string[] = [];

  if (operation === 'sheets.create') {
    const tabs = Array.isArray(body?.sheets) ? body.sheets : [];
    facts.push({ label: tm('ชื่อไฟล์ใหม่'), value: String(body?.title || '') });
    if (tabs.length) facts.push({ label: tm('แท็บเริ่มต้น'), value: tabs.join(', ') });
    if (body?.locale || body?.timeZone) {
      facts.push({ label: tm('รูปแบบ/เขตเวลา'), value: [body.locale, body.timeZone].filter(Boolean).join(' · ') });
    }
    lines.push(tm('สร้างไฟล์ Google Sheet ใหม่ชื่อ “{0}”', String(body?.title || '')));
    if (tabs.length) lines.push(tm('แท็บเริ่มต้น {0} แท็บ: {1}', tabs.length, tabs.join(', ')));
  } else if (operation === 'sheets.values.update' || operation === 'sheets.values.append') {
    const rows = Array.isArray(body?.values) ? body.values : [];
    const cols = rows.reduce((m: number, r: any) => Math.max(m, Array.isArray(r) ? r.length : 0), 0);
    const mode = body?.valueInputOption === 'USER_ENTERED' ? tm('USER_ENTERED (คำนวณสูตร/วันที่)') : tm('RAW (เก็บข้อความ/รหัสตามเดิม)');
    const formulas = countFormulasInGrid(rows);
    facts.push({ label: tm('ช่วงเซลล์'), value: String(params?.range || '') });
    facts.push({ label: tm('ขนาดข้อมูล'), value: tm('{0} แถว × {1} คอลัมน์', rows.length, cols) });
    facts.push({ label: tm('โหมดการเขียน'), value: mode });
    if (formulas > 0) facts.push({ label: tm('จำนวนสูตร'), value: tm('{0} เซลล์ (โปรดตรวจสูตรก่อนยืนยัน)', formulas) });
    lines.push(
      operation === 'sheets.values.append'
        ? tm('เพิ่มข้อมูลต่อท้ายช่วง {0} ({1} แถว × {2} คอลัมน์)', String(params?.range || ''), rows.length, cols)
        : tm('เขียนข้อมูลลงช่วง {0} ({1} แถว × {2} คอลัมน์)', String(params?.range || ''), rows.length, cols),
    );
    lines.push(renderRowsPreview(rows));
  } else if (operation === 'sheets.values.batchUpdate') {
    const data = Array.isArray(body?.data) ? body.data : [];
    const totalRows = data.reduce((n: number, d: any) => n + (Array.isArray(d?.values) ? d.values.length : 0), 0);
    const totalCells = data.reduce(
      (n: number, d: any) =>
        n + (Array.isArray(d?.values) ? d.values.reduce((c: number, r: any) => c + (Array.isArray(r) ? r.length : 0), 0) : 0),
      0,
    );
    const formulas = data.reduce((n: number, d: any) => n + countFormulasInGrid(Array.isArray(d?.values) ? d.values : []), 0);
    const mode = body?.valueInputOption === 'USER_ENTERED' ? tm('USER_ENTERED (คำนวณสูตร/วันที่)') : tm('RAW (เก็บข้อความ/รหัสตามเดิม)');
    facts.push({ label: tm('จำนวนช่วงที่แก้'), value: tm('{0} ช่วง ({1} แถว · {2} เซลล์)', data.length, totalRows, totalCells) });
    facts.push({ label: tm('โหมดการเขียน'), value: mode });
    if (formulas > 0) facts.push({ label: tm('จำนวนสูตร'), value: tm('{0} เซลล์ (โปรดตรวจสูตรก่อนยืนยัน)', formulas) });
    for (const item of data.slice(0, 5)) {
      const rows = Array.isArray(item?.values) ? item.values : [];
      lines.push(`[${item.range}] (${rows.length} แถว)`);
      lines.push(renderRowsPreview(rows, 5, 6));
    }
    if (data.length > 5) lines.push(tm('… และอีก {0} ช่วง', data.length - 5));
  } else if (operation === 'sheets.values.clear' || operation === 'sheets.values.batchClear') {
    const ranges = operation === 'sheets.values.batchClear' ? (Array.isArray(body?.ranges) ? body.ranges : []) : [params?.range];
    facts.push({ label: tm('ช่วงที่จะล้างข้อมูล'), value: ranges.filter(Boolean).join(', ') });
    lines.push(tm('ล้างค่าทั้งหมดในช่วง: {0} (คงรูปแบบตารางไว้)', ranges.filter(Boolean).join(', ')));
  } else if (operation === 'sheets.batchUpdate') {
    const requests = Array.isArray(body?.requests) ? body.requests : [];
    const counts = new Map<string, number>();
    for (const req of requests) {
      const key = req && typeof req === 'object' ? Object.keys(req)[0] : 'unknown';
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    facts.push({ label: tm('จำนวนคำสั่งจัดรูปแบบ/โครงสร้าง'), value: tm('{0} รายการ', requests.length) });
    lines.push(tm('รายการเปลี่ยนแปลงโครงสร้าง/รูปแบบใน Google Sheet:'));
    for (const [key, count] of counts.entries()) {
      const label = SHEET_BATCH_LABELS[key] ? tm(SHEET_BATCH_LABELS[key]) : key;
      lines.push(`• ${label} (${count})`);
    }
  } else if (operation === 'sheets.sheets.copyTo') {
    facts.push({ label: tm('แท็บต้นทาง (sheetId)'), value: String(params?.sheetId ?? '') });
    facts.push({ label: tm('ไฟล์ปลายทาง'), value: String(body?.destinationSpreadsheetId || '') });
    lines.push(tm('คัดลอกแท็บ #{0} ไปยังไฟล์ปลายทาง {1}', String(params?.sheetId ?? ''), String(body?.destinationSpreadsheetId || '')));
  } else {
    return undefined;
  }

  return {
    body: tm('ตรวจรายละเอียดการเปลี่ยนแปลงใน Google Sheet ก่อนยืนยันด้านล่าง'),
    facts,
    preview: lines.join('\n').slice(0, 6000),
    technical: `${accountLabel}\n${technicalPreview}\n${digest}`.slice(0, 16000),
  };
}

/** Builds a crisp, readable Thai preview of Google Sheets read/write results for the AI-handoff consent dialog. */
export function formatSheetsResultPreview(operation: string, value: any): string | undefined {
  if (!operation.startsWith('sheets.')) return undefined;
  const data = value?.data ?? value;
  if (operation === 'sheets.get' && value?.sheetSummary) {
    const summary: SpreadsheetSummary = value.sheetSummary;
    const lines = [
      tm('ไฟล์ Google Sheet: {0}', summary.title || tm('ไม่ระบุชื่อ')),
      tm('จำนวนแท็บทั้งหมด {0} แท็บ', summary.tabCount),
      ...summary.tabs
        .slice(0, 20)
        .map(
          (tab, i) =>
            `${i + 1}. ${tab.title} (gid=${tab.sheetId} · ${tab.rows}×${tab.columns}${tab.hidden ? ' · ซ่อน' : ''}${tab.charts ? ` · กราฟ ${tab.charts}` : ''})`,
        ),
    ];
    return lines.join('\n');
  }
  if (operation === 'sheets.values.get') {
    const analysis: SheetRangeAnalysis | undefined = value?.sheetAnalysis;
    const rows = Array.isArray(data?.values) ? data.values : [];
    const lines = [
      tm('ช่วงข้อมูล Google Sheet: {0}', String(data?.range || analysis?.range || '')),
      tm('อ่านได้ {0} แถว × {1} คอลัมน์', analysis?.rowCount ?? rows.length, analysis?.columnCount ?? 0),
    ];
    if (analysis?.numericStats?.length) {
      lines.push(
        tm('สถิติตัวเลขที่ระบบคำนวณ:'),
        ...analysis.numericStats
          .slice(0, 8)
          .map(s => `• ${s.column} (${s.col}): รวม ${fmtNum(s.sum)} · เฉลี่ย ${fmtNum(s.avg)} (${s.count} ค่า)`),
      );
    }
    if (analysis?.formulaErrorCount) {
      lines.push(tm('พบข้อผิดพลาดสูตร {0} เซลล์: {1}', analysis.formulaErrorCount, analysis.formulaErrors.slice(0, 5).join(', ')));
    }
    if (rows.length) lines.push('', renderRowsPreview(rows, 10, 8));
    return lines.join('\n');
  }
  if (operation === 'sheets.values.batchGet') {
    const ranges = Array.isArray(data?.valueRanges) ? data.valueRanges : [];
    const analyses: SheetRangeAnalysis[] = Array.isArray(value?.sheetAnalysis) ? value.sheetAnalysis : [];
    const lines = [tm('อ่านข้อมูล Google Sheet {0} ช่วง', ranges.length)];
    for (let i = 0; i < Math.min(ranges.length, 6); i++) {
      const vr = ranges[i];
      const a = analyses[i];
      const rows = Array.isArray(vr?.values) ? vr.values : [];
      lines.push(`\n[${vr?.range || a?.range || i + 1}] (${a?.rowCount ?? rows.length} แถว × ${a?.columnCount ?? 0} คอลัมน์)`);
      if (a?.numericStats?.length) {
        lines.push(...a.numericStats.slice(0, 4).map(s => `• ${s.column} (${s.col}): รวม ${fmtNum(s.sum)} (${s.count} ค่า)`));
      }
      if (rows.length) lines.push(renderRowsPreview(rows, 5, 6));
    }
    if (ranges.length > 6) lines.push(tm('… และอีก {0} ช่วง', ranges.length - 6));
    return lines.join('\n');
  }
  if (operation === 'sheets.create') {
    return tm('สร้าง Google Sheet “{0}” เรียบร้อยแล้ว', String(data?.properties?.title || ''));
  }
  if (operation === 'sheets.values.update' || operation === 'sheets.values.append') {
    const updated = data?.updates || data;
    return tm(
      'อัปเดตช่วง {0} ({1} แถว · {2} เซลล์)',
      String(updated?.updatedRange || ''),
      updated?.updatedRows ?? 0,
      updated?.updatedCells ?? 0,
    );
  }
  if (operation === 'sheets.values.batchUpdate') {
    return tm('อัปเดตหลายช่วงรวม {0} แถว ({1} เซลล์)', data?.totalUpdatedRows ?? 0, data?.totalUpdatedCells ?? 0);
  }
  if (operation === 'sheets.values.clear' || operation === 'sheets.values.batchClear') {
    const cleared = Array.isArray(data?.clearedRanges) ? data.clearedRanges.join(', ') : String(data?.clearedRange || '');
    return tm('ล้างข้อมูลช่วง {0} เรียบร้อยแล้ว', cleared);
  }
  if (operation === 'sheets.batchUpdate') {
    const count = Array.isArray(data?.replies) ? data.replies.length : 0;
    return tm('ปรับโครงสร้าง/รูปแบบ Google Sheet สำเร็จ {0} รายการ', count);
  }
  if (operation === 'sheets.sheets.copyTo') {
    return tm('คัดลอกแท็บ “{0}” (gid={1}) เรียบร้อยแล้ว', String(data?.title || ''), data?.sheetId ?? '');
  }
  return undefined;
}
