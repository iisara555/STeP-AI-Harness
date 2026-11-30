import { AMOUNT_COL_RE, IDENTIFIER_COL_RE, SUMMARY_ROW_RE, isVerticalSummaryFormula, parseSummableNumber } from './spreadsheet-numbers.cjs';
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
  headerRow?: number;
  nextEmptyRow: number;
  headers: SheetColumnHeader[];
  numericStats: SheetColumnNumericStat[];
  skippedSummaryRows: number;
  formulaCount: number;
  formulaErrorCount: number;
  formulaErrors: string[];
  cellAnalysisUnavailable?: boolean;
  statsTruncatedCols?: boolean;
  boundaryReached?: boolean;
};

type ValueSample = { head: number; tail: number; omitted: number };
export type ValueRange = {
  range?: string;
  majorDimension?: string;
  values?: unknown[][];
  valuesSample?: ValueSample & { majorDimension: string };
};
type GridCell = {
  userEnteredValue?: { formulaValue?: string };
  effectiveValue?: { numberValue?: number; stringValue?: string; boolValue?: boolean; errorValue?: { type?: string } };
  effectiveFormat?: { numberFormat?: { type?: string } };
};
type GridRows = { values?: GridCell[] }[];
type GridBlock = { startRow?: number; startColumn?: number; rowData?: GridRows };
type SheetsGrid = { sheets?: { properties?: { title?: string }; data?: GridBlock[] }[] };

const ERROR_TEXT: Record<string, string> = {
  NULL_VALUE: '#NULL!',
  DIVIDE_BY_ZERO: '#DIV/0!',
  VALUE: '#VALUE!',
  REF: '#REF!',
  NAME: '#NAME?',
  NUM: '#NUM!',
  N_A: '#N/A',
  LOADING: '#LOADING!',
  ERROR: '#ERROR!',
};

function sheetValueLayout(valueRange: ValueRange) {
  const groups = Array.isArray(valueRange.values) ? valueRange.values : [];
  const width = groups.reduce((width, group) => Math.max(width, Array.isArray(group) ? group.length : 0), 0);
  return valueRange.majorDimension === 'COLUMNS' ? { rows: width, cols: groups.length } : { rows: groups.length, cols: width };
}

/** Keep the companion lookup inside the returned range. A compact field mask supplies typed numbers and their formulas together. */
export function sheetAnalysisUrl(spreadsheetUrl: string, ranges: ValueRange[]) {
  const url = new URL(spreadsheetUrl);
  url.pathname = url.pathname.replace(/\/values(?:[:/].*)?$/, '');
  url.search = '';
  const gridRanges = new Set<string>();
  for (const range of ranges) {
    if (!range || typeof range !== 'object') continue;
    const { rows, cols } = sheetValueLayout(range);
    const parsed = parseA1Range(range.range);
    if (!parsed.sheet || !rows || !cols) continue;
    const endRow = parsed.startRow + rows - 1;
    const endCol = parsed.startCol + cols - 1;
    if (endRow > (parsed.endRow ?? endRow) || endCol > (parsed.endCol ?? endCol)) continue;
    gridRanges.add(
      "'" +
        parsed.sheet.replaceAll("'", "''") +
        "'!" +
        columnIndexToLetter(parsed.startCol) +
        parsed.startRow +
        ':' +
        columnIndexToLetter(endCol) +
        endRow,
    );
  }
  if (!gridRanges.size) return;
  for (const range of gridRanges) url.searchParams.append('ranges', range);
  url.searchParams.set(
    'fields',
    'sheets(properties(title),data(startRow,startColumn,rowData(values(userEnteredValue(formulaValue),effectiveValue(numberValue,stringValue,boolValue,errorValue(type)),effectiveFormat(numberFormat(type)))))',
  );
  return url.toString();
}

export function sheetGridRows(grid: SheetsGrid | undefined, range: ValueRange): GridRows | undefined {
  const { rows, cols } = sheetValueLayout(range);
  if (!rows || !cols) return [];
  const parsed = parseA1Range(range.range);
  const tab = Array.isArray(grid?.sheets) ? grid.sheets.find(s => s.properties?.title === parsed.sheet) : undefined;
  const blocks = Array.isArray(tab?.data) ? tab.data : [];
  // Overlapping reads can return blocks with the same start. Select one that covers this returned value rectangle.
  const matches = blocks.filter(b => (b.startRow ?? 0) === parsed.startRow - 1 && (b.startColumn ?? 0) === parsed.startCol);
  return matches.find(
    b => Array.isArray(b.rowData) && b.rowData.length >= rows && b.rowData.some(r => Array.isArray(r.values) && r.values.length >= cols),
  )?.rowData;
}

type SheetAnalysisOptions = { majorDimension?: string; gridRows?: GridRows; requireGrid?: boolean; maxColumns?: number };

/** Compute sums from typed effective values and recognize aggregation formulas without treating the first data row as a header. */
export function analyzeSheetValues(
  range: string | undefined,
  values: unknown[][] | undefined,
  requestedRange?: string,
  options: SheetAnalysisOptions = {},
): SheetRangeAnalysis {
  const parsed = parseA1Range(range || requestedRange);
  const reqParsed = parseA1Range(requestedRange);
  const input = Array.isArray(values) ? values : [];
  const { rows: rowCount, cols: columnCount } = sheetValueLayout({ values: input, majorDimension: options.majorDimension });
  const statsColumns = Math.min(columnCount, options.maxColumns ?? 512);
  const cellAnalysisUnavailable = Boolean(options.requireGrid && rowCount && columnCount && !options.gridRows);
  const columns = options.majorDimension === 'COLUMNS';
  const observed = columns && !options.gridRows ? new Map<number, Map<number, unknown>>() : undefined;
  if (observed) {
    input.forEach((column, c) => {
      if (!Array.isArray(column)) return;
      column.forEach((value, r) => {
        if (value === null || value === undefined || value === '') return;
        const entries = observed.get(r) ?? new Map<number, unknown>();
        entries.set(c, value);
        observed.set(r, entries);
      });
    });
  }
  const isPresent = (value: unknown) => value !== null && value !== undefined && String(value).trim() !== '';
  const walk = (r: number, visit: (c: number, value: unknown, formula: string, error: string, amount: boolean, date: boolean) => void) => {
    if (!options.gridRows) {
      const add = (cell: unknown, c: number) => {
        if (isPresent(cell)) {
          const text = typeof cell === 'string' ? cell.trim() : '';
          visit(c, cell, text.startsWith('=') ? text : '', SHEET_ERROR_RE.test(text) ? text : '', false, false);
        }
      };
      if (observed) observed.get(r)?.forEach(add);
      else if (Array.isArray(input[r])) input[r].forEach(add);
      return;
    }
    const cells = options.gridRows[r]?.values;
    if (!Array.isArray(cells)) return;
    for (let c = 0; c < Math.min(columnCount, cells.length); c++) {
      const cell = cells[c];
      const v = cell?.effectiveValue;
      const formula = cell?.userEnteredValue?.formulaValue ?? '';
      const error = v?.errorValue ? (ERROR_TEXT[v.errorValue.type ?? ''] ?? '#ERROR!') : '';
      const value = v?.numberValue ?? v?.stringValue ?? v?.boolValue;
      const type = cell?.effectiveFormat?.numberFormat?.type;
      if (isPresent(value) || formula || error)
        visit(c, value, formula, error, type === 'CURRENCY', type === 'DATE' || type === 'TIME' || type === 'DATE_TIME');
    }
  };

  // A title banner is possible only above a textual header. A numeric first row is always data.
  const headerCandidate = (r: number) => {
    const labels: { c: number; text: string }[] = [];
    let allLabels = true;
    walk(r, (c, value, formula, error) => {
      if (typeof value === 'string' && !formula && !error && parseSummableNumber(value, true) === null && !/^[\p{N}\s.,+-]+$/u.test(value))
        labels.push({ c, text: value.trim() });
      else allLabels = false;
    });
    return allLabels ? labels : [];
  };
  const first = headerCandidate(0);
  const second = headerCandidate(1);
  const titleBanner = first.length === 1 && second.length >= 2 ? first[0].text.slice(0, 140) : undefined;
  const headerOffset = titleBanner ? 1 : first.length && (parsed.startRow === 1 || first.length >= 2) ? 0 : -1;
  const headerLabels = new Map((titleBanner ? second : headerOffset === 0 ? first : []).map(h => [h.c, h.text]));
  const headers = Array.from({ length: statsColumns }, (_, c) => {
    const col = columnIndexToLetter(parsed.startCol + c);
    return { col, name: headerLabels.get(c)?.slice(0, 80) || 'คอลัมน์ ' + col };
  });
  const skip = headers.map(header => IDENTIFIER_COL_RE.test(header.name));
  const amounts = headers.map(header => AMOUNT_COL_RE.test(header.name));
  const acc = headers.map(() => ({ count: 0, nonEmpty: 0, sum: 0, min: Infinity, max: -Infinity }));
  let nonEmptyRows = 0;
  let lastNonEmptyOffset = -1;
  let formulaCount = 0;
  let formulaErrorCount = 0;
  const formulaErrors: string[] = [];
  let skippedSummaryRows = 0;
  for (let r = 0; r < rowCount; r++) {
    let nonEmpty = false;
    let summary = false;
    const numericCells: { c: number; value: number | null }[] = [];
    walk(r, (c, value, formula, error, amount, date) => {
      if (!nonEmpty && SUMMARY_ROW_RE.test(String(value ?? '').trim())) summary = true;
      nonEmpty = true;
      if (formula) {
        formulaCount++;
        if (isVerticalSummaryFormula(formula, parsed.sheet, columnIndexToLetter(parsed.startCol + c), parsed.startRow + r)) summary = true;
      }
      if (error) {
        formulaErrorCount++;
        if (formulaErrors.length < 30) formulaErrors.push(columnIndexToLetter(parsed.startCol + c) + (parsed.startRow + r) + ': ' + error);
      }
      if (r <= headerOffset || c >= statsColumns || skip[c] || cellAnalysisUnavailable) return;
      const num = date || error || (formula && !options.gridRows) ? null : parseSummableNumber(value, amount || amounts[c]);
      numericCells.push({ c, value: num !== null && typeof value === 'string' && /%\s*\)?$/.test(value) ? num / 100 : num });
    });
    if (nonEmpty) {
      nonEmptyRows++;
      lastNonEmptyOffset = r;
    }
    if (r <= headerOffset) continue;
    if (summary) {
      skippedSummaryRows++;
      continue;
    }
    for (const { c, value } of numericCells) {
      const column = acc[c];
      column.nonEmpty++;
      if (value === null) continue;
      column.count++;
      column.sum += value;
      column.min = Math.min(column.min, value);
      column.max = Math.max(column.max, value);
    }
  }
  const numericStats = acc.flatMap(({ count, nonEmpty, sum, min, max }, c) =>
    count > 0 && count * 2 >= nonEmpty
      ? [
          {
            col: headers[c].col,
            column: headers[c].name.slice(0, 60),
            count,
            sum: Number(sum.toPrecision(15)),
            avg: Number((sum / count).toPrecision(15)),
            min,
            max,
          },
        ]
      : [],
  );
  const requestedRowSpan = reqParsed.endRow === undefined ? undefined : reqParsed.endRow - reqParsed.startRow + 1;
  return {
    range: range || requestedRange || '',
    rowCount,
    columnCount,
    nonEmptyRows,
    blankRows: Math.max(0, rowCount - nonEmptyRows),
    ...(titleBanner ? { titleBanner } : {}),
    ...(headerOffset >= 0 ? { headerRow: parsed.startRow + headerOffset } : {}),
    nextEmptyRow: lastNonEmptyOffset >= 0 ? parsed.startRow + lastNonEmptyOffset + 1 : parsed.startRow,
    headers,
    numericStats,
    skippedSummaryRows,
    formulaCount,
    formulaErrorCount,
    formulaErrors,
    ...(cellAnalysisUnavailable ? { cellAnalysisUnavailable: true } : {}),
    ...(columnCount > statsColumns ? { statsTruncatedCols: true } : {}),
    ...(requestedRowSpan && requestedRowSpan >= 20 && rowCount >= requestedRowSpan ? { boundaryReached: true } : {}),
  };
}

export const SHEETS_PREVIEW_CHARS = 480_000;

/** Bound the serialized preview even with few, very wide rows or columns. Keep prefix/suffix coordinates explicit. */
export function compactSheetValues(
  values: unknown[][],
  maxSerializedChars = SHEETS_PREVIEW_CHARS,
): { values: unknown[][]; compacted: false } | { values: unknown[][]; compacted: true; sample: ValueSample } {
  if (JSON.stringify(values).length <= maxSerializedChars) return { values, compacted: false };
  const head: unknown[][] = [];
  const tail: unknown[][] = [];
  let budget = Math.max(0, maxSerializedChars - 2);
  let front = 0;
  let back = values.length - 1;
  let headBlocked = false;
  let tailBlocked = false;
  while (front <= back && (!headBlocked || !tailBlocked)) {
    const first = !headBlocked && (tailBlocked || head.length <= tail.length * 4);
    const group = values[first ? front : back];
    const cost = JSON.stringify(group).length + 1;
    if (cost > budget) {
      if (first) headBlocked = true;
      else tailBlocked = true;
      continue;
    }
    budget -= cost;
    if (first) {
      head.push(group);
      front++;
      headBlocked = head.length >= 200;
    } else {
      tail.push(group);
      back--;
      tailBlocked = tail.length >= 50;
    }
  }
  return {
    values: [...head, ...tail.reverse()],
    compacted: true,
    sample: {
      head: head.length,
      tail: tail.length,
      omitted: values.length - head.length - tail.length,
    },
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
    facts.push({ label: tm('ช่วงเซลล์'), value: data.map(item => String(item?.range ?? '')).join(', ') });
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
    technical: `${accountLabel}\n${technicalPreview}\n${digest}`,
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
    const rows = data?.majorDimension !== 'COLUMNS' && Array.isArray(data?.values) ? data.values : [];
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
      const rows = vr?.majorDimension !== 'COLUMNS' && Array.isArray(vr?.values) ? vr.values : [];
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
