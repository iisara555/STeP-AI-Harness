const { parentPort, workerData } = require('node:worker_threads');
const ExcelJS = require('exceljs');
const { boundedZip, editWorkbook, createWorkbook, createPresentation, coord } = require('./office-package.cjs');
const { AMOUNT_COL_RE, IDENTIFIER_COL_RE, SUMMARY_ROW_RE, parseSummableNumber } = require('./spreadsheet-numbers.cjs');
globalThis.fetch = async () => {
  throw new Error('network-disabled');
};
const cell = value => {
  try {
    coord(value);
    return true;
  } catch {
    return false;
  }
};
const SUMMARY_FORMULA_RE = /^(?:_xlfn\.)?(?:SUM|SUMIF|SUMIFS|SUBTOTAL|AGGREGATE|AVERAGE|AVERAGEIF|AVERAGEIFS)\s*\(/i;
function isSummaryFormula(cell) {
  const formula = cell.formula.trim();
  if (!SUMMARY_FORMULA_RE.test(formula) || formula.includes('!')) return false;
  // A row total across adjacent columns is a detail value. A subtotal references other rows in its own column.
  const column = cell.address.replace(/\d+$/, '');
  const localRefs = formula.replace(/"(?:""|[^"])*"/g, '').matchAll(/(?<![\w.])\$?([A-Z]{1,3})\$?(\d+)\b/gi);
  for (const [, refColumn, refRow] of localRefs) {
    if (refColumn.toUpperCase() === column && Number(refRow) !== cell.row) return true;
  }
  return false;
}
(async () => {
  try {
    if (workerData.operation === 'sheet_extract') {
      await boundedZip(Buffer.from(workerData.bytes));
      const book = new ExcelJS.Workbook();
      await book.xlsx.load(Buffer.from(workerData.bytes));
      const MAX_SHEETS = 12;
      const MAX_STAT_ROWS = 5000;
      const MAX_PREVIEW_ROWS = 120;
      const MAX_STAT_COLS = 30;
      const MAX_PREVIEW_COLS = 24;
      const MAX_SCAN_TEXT_CHARS = 350_000;
      const formatUtcDate = d => {
        if (!(d instanceof Date) || Number.isNaN(d.getTime())) return '';
        const iso = d.toISOString();
        return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso.slice(0, 16).replace('T', ' ');
      };
      const cellDisplay = c => {
        if (!c) return '';
        if (c.isMerged && c.master && c.master.address !== c.address) return '';
        if (c.formula) {
          const res = c.result;
          if (res instanceof Date) return formatUtcDate(res);
          if (res && typeof res === 'object') {
            if ('error' in res && res.error !== undefined) return String(res.error);
            if ('result' in res && res.result !== undefined && res.result !== null) {
              return res.result instanceof Date ? formatUtcDate(res.result) : String(res.result);
            }
          }
          if (res !== undefined && res !== null && typeof res !== 'object') return String(res);
          return `[สูตร: =${String(c.formula).slice(0, 80)}]`;
        }
        if (c.value instanceof Date) return formatUtcDate(c.value);
        if (c.value && typeof c.value === 'object' && 'error' in c.value) return String(c.value.error);
        return c.text || '';
      };
      const cellNumeric = (c, amountColumn = false) => {
        if (!c) return null;
        if (c.isMerged && c.master && c.master.address !== c.address) return null;
        const val = c.formula ? (c.result && typeof c.result === 'object' && 'result' in c.result ? c.result.result : c.result) : c.value;
        if (val instanceof Date) return null;
        // A currency format can identify an amount even under a generic column heading.
        const currencyFormat = /฿|€|£|THB|USD|EUR|GBP|\$(?!-)/i.test(c.numFmt || '');
        return parseSummableNumber(typeof val === 'number' ? val : cellDisplay(c), amountColumn || currencyFormat);
      };
      const sheets = [];
      const scanChunks = [];
      let scanChars = 0;
      const pushScan = text => {
        if (!text || scanChars >= MAX_SCAN_TEXT_CHARS) return;
        const slice = text.slice(0, MAX_SCAN_TEXT_CHARS - scanChars);
        scanChunks.push(slice);
        scanChars += slice.length;
      };
      for (const ws of book.worksheets.slice(0, MAX_SHEETS)) {
        const rowCount = ws.rowCount || 0;
        const colCount = ws.columnCount || 0;
        const statRows = Math.min(rowCount, MAX_STAT_ROWS);
        const statCols = Math.min(colCount, MAX_STAT_COLS);
        const prevRows = Math.min(rowCount, MAX_PREVIEW_ROWS);
        const prevCols = Math.min(colCount, MAX_PREVIEW_COLS);
        const readRowCells = r => {
          const rowObj = ws.findRow(r);
          if (!rowObj) return null;
          const cells = [];
          let nonEmpty = 0;
          for (let c = 1; c <= statCols; c++) {
            const cellObj = rowObj.findCell(c);
            const text = cellDisplay(cellObj);
            if (text.trim()) nonEmpty++;
            cells.push({ cellObj, text });
          }
          return nonEmpty > 0 ? { cells, nonEmpty } : null;
        };
        // Detect a Row 1 merged title banner when Row 1 has 1 non-empty cell and Row 2 has >=2 distinct headers.
        const row1 = readRowCells(1);
        const row2 = statRows >= 2 ? readRowCells(2) : null;
        const row2TextCount = row2 ? row2.cells.filter(item => item.text.trim() && cellNumeric(item.cellObj) === null).length : 0;
        const hasTitleBanner = Boolean(row1 && row1.nonEmpty === 1 && row2 && row2.nonEmpty >= 2 && row2TextCount >= 2);
        const headerRowIdx = hasTitleBanner ? 2 : 1;
        const titleBanner = hasTitleBanner ? row1.cells.find(item => item.text.trim())?.text.trim() || '' : '';
        const headerData = hasTitleBanner ? row2 : row1;
        const headers = Array.from({ length: statCols }, (_, idx) => headerData?.cells[idx]?.text.trim() || `คอลัมน์ ${idx + 1}`);
        const skipColStats = headers.map(h => IDENTIFIER_COL_RE.test(h));
        const amountColumns = headers.map(h => AMOUNT_COL_RE.test(h));
        if (titleBanner) pushScan(titleBanner + '\n');
        pushScan(headers.join('\t') + '\n');

        const previewRows = [];
        if (headerData) previewRows.push(headers.slice(0, prevCols));
        const colAcc = Array.from({ length: statCols }, () => ({ count: 0, nonEmpty: 0, sum: 0, min: Infinity, max: -Infinity }));
        let formulaCount = 0;
        let skippedSummaryRows = 0;
        for (let r = headerRowIdx + 1; r <= statRows; r++) {
          const rowData = readRowCells(r);
          if (!rowData) continue;
          const texts = rowData.cells.map(item => item.text);
          pushScan(texts.join('\t') + '\n');
          let firstText = '';
          let hasSummaryFormula = false;
          for (const item of rowData.cells) {
            if (item.cellObj?.formula) {
              formulaCount++;
              if (isSummaryFormula(item.cellObj)) hasSummaryFormula = true;
            }
            if (!firstText && item.text.trim()) firstText = item.text.trim();
          }
          const isSummaryRow = hasSummaryFormula || SUMMARY_ROW_RE.test(firstText);
          if (isSummaryRow) {
            skippedSummaryRows++;
          } else {
            for (let c = 0; c < statCols; c++) {
              if (skipColStats[c]) continue;
              const { cellObj, text } = rowData.cells[c];
              if (!text.trim()) continue;
              const acc = colAcc[c];
              acc.nonEmpty++;
              const num = cellNumeric(cellObj, amountColumns[c]);
              if (num !== null) {
                acc.count++;
                acc.sum += num;
                if (num < acc.min) acc.min = num;
                if (num > acc.max) acc.max = num;
              }
            }
          }
          if (r <= prevRows) previewRows.push(texts.slice(0, prevCols));
        }
        const numericStats = [];
        for (let c = 0; c < statCols; c++) {
          const acc = colAcc[c];
          if (!skipColStats[c] && acc.count >= 2 && acc.count * 2 >= acc.nonEmpty) {
            numericStats.push({
              column: (headers[c] || `คอลัมน์ ${c + 1}`).slice(0, 60),
              count: acc.count,
              sum: Number(acc.sum.toPrecision(12)),
              avg: Number((acc.sum / acc.count).toPrecision(12)),
              min: acc.min,
              max: acc.max,
            });
          }
        }
        sheets.push({
          name: ws.name,
          ...(titleBanner ? { titleBanner } : {}),
          rowCount,
          columnCount: colCount,
          previewRows,
          truncatedRows: rowCount > MAX_PREVIEW_ROWS,
          truncatedCols: colCount > MAX_PREVIEW_COLS,
          statsTruncatedRows: rowCount > MAX_STAT_ROWS,
          statsTruncatedCols: colCount > MAX_STAT_COLS,
          skippedSummaryRows,
          formulaCount,
          numericStats,
        });
      }
      parentPort.postMessage({ sheets, sheetCount: book.worksheets.length, fullScanText: scanChunks.join('') });
      return;
    }
    if (workerData.operation) {
      const create =
        workerData.operation === 'sheet_create' ? createWorkbook : workerData.operation === 'slides_create' ? createPresentation : null;
      if (!create) throw new Error('INVALID_INPUT');
      parentPort.postMessage(await create(workerData.spec));
      return;
    }
    if (workerData.edits !== undefined) {
      parentPort.postMessage(await editWorkbook(Buffer.from(workerData.bytes), workerData.sheet, workerData.edits));
      return;
    }
    await boundedZip(Buffer.from(workerData.bytes));
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(Buffer.from(workerData.bytes));
    const { sheet, range } = workerData;
    const ws = typeof sheet === 'string' ? book.getWorksheet(sheet) : book.worksheets[0];
    if (!ws) throw new Error('SHEET_NOT_FOUND');
    {
      const parts = String(range || 'A1:J20').split(':');
      if (parts.length > 2 || parts.some(p => !cell(p))) throw new Error('INVALID_INPUT');
      const from = ws.getCell(parts[0]),
        to = ws.getCell(parts[1] || parts[0]);
      if (to.row < from.row || to.col < from.col || (to.row - from.row + 1) * (to.col - from.col + 1) > 500)
        throw new Error('SHEET_RANGE_LIMIT');
      const rows = [];
      const formulas = [];
      let characters = 0;
      for (let r = from.row; r <= to.row; r++) {
        const row = [];
        for (let c = from.col; c <= to.col; c++) {
          const text = ws.getCell(r, c).text;
          const value = ws.getCell(r, c);
          if (value.formula) formulas.push({ cell: value.address, formula: value.formula, cachedResult: value.result ?? null });
          characters += text.length;
          if (characters > 900_000) throw new Error('TOOL_OUTPUT_LIMIT');
          row.push(text);
        }
        rows.push(row);
      }
      parentPort.postMessage({
        sheet: ws.name,
        sheets: book.worksheets.map(s => s.name).slice(0, 100),
        sheetCount: book.worksheets.length,
        range: parts.join(':'),
        rows,
        formulas,
        cacheStatus: 'not-verified',
        rowCount: ws.rowCount,
        columnCount: ws.columnCount,
      });
    }
  } catch (e) {
    parentPort.postMessage({ error: /^[A-Z_]+$/.test(e.message) ? e.message : 'SHEET_READ_FAILED' });
  }
})();
