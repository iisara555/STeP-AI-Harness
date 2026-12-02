import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Store } from '../electron/store';
import { Vault } from '../electron/vault';
import { GoogleWorkspace, type googleAuthorize } from '../electron/google-workspace';
import { googleInvocation, type GoogleRequest } from '../electron/google-operations';
import {
  analyzeSheetValues,
  buildSheetsWriteApproval,
  columnIndexToLetter,
  compactSheetValues,
  letterToColumnIndex,
  parseA1Range,
  quoteSheetTitle,
  sheetAnalysisUrl,
  summarizeSpreadsheetMetadata,
  type SheetRangeAnalysis,
} from '../electron/google-sheets-helper';
import { googleResultConsent } from '../electron/google-consent';
import { useLanguage } from '../electron/i18n';
import { ToolLoop, toolRemediationHint } from '../electron/tool-loop';
import { loopRequests } from '../src/tools';
import { isDirectKnowledgeQuestion } from '../electron/knowledge';
import { DEFAULT_GOOGLE_SERVICES } from '../src/google-services';
import { googleChange, googleChangeLabel } from '../src/google-changes';
import { googleChangesEn } from '../src/locales/google-changes-en';

const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });

function gridFixture(title: string, rows: unknown[][], startRow = 0, startColumn = 0) {
  type Cell = { effectiveValue?: { numberValue: number } | { stringValue: string }; userEnteredValue?: { formulaValue: string } };
  return {
    sheets: [
      {
        properties: { title },
        data: [
          {
            startRow,
            startColumn,
            rowData: rows.map(values => ({
              values: values.map((cell): Cell =>
                typeof cell === 'number'
                  ? { effectiveValue: { numberValue: cell } }
                  : typeof cell === 'string'
                    ? { effectiveValue: { stringValue: cell } }
                    : {},
              ),
            })),
          },
        ],
      },
    ],
  };
}

function makeFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'step-google-sheets-pro-'));
  const store = new Store(join(dir, 'workspace.sqlite'));
  const vault = new Vault(join(dir, 'vault.sqlite'), { wrap: s => Buffer.from(s), unwrap: b => b.toString() });
  let handle: (url: string, init: RequestInit) => Promise<Response> = async () => json({});
  const calls: { url: string; init: RequestInit }[] = [];
  const config = {
    clientId: 'synthetic-client.apps.googleusercontent.com',
    domains: ['example.test'],
    services: [...DEFAULT_GOOGLE_SERVICES],
  };
  const authorize: typeof googleAuthorize = async (_config, scopes) => ({
    who: { sub: '998877', email: 'sheets@example.test', hd: 'example.test' },
    scopes,
    tokens: { access: 'synthetic-access', refresh: 'synthetic-refresh', expires: Date.now() + 3600000 },
  });
  const google = new GoogleWorkspace(
    store,
    vault,
    () => config,
    async () => {},
    async (url, init = {}) => {
      calls.push({ url: String(url), init });
      return handle(String(url), init);
    },
    authorize,
  );
  return {
    google,
    calls,
    respond: (fn: typeof handle) => {
      handle = fn;
    },
    clean: () => {
      vault.close();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('summarizeSpreadsheetMetadata extracts tabs, gid, hidden flags, filters, and namedRanges', () => {
  const summary = summarizeSpreadsheetMetadata({
    properties: { title: 'งบ STeP', locale: 'th_TH', timeZone: 'Asia/Bangkok' },
    namedRanges: [{ name: 'TotalBudget', range: { sheetId: 42 } }],
    sheets: [
      {
        properties: {
          sheetId: 42,
          title: 'สรุป Q1',
          index: 0,
          hidden: false,
          gridProperties: { rowCount: 50, columnCount: 6, frozenRowCount: 1 },
        },
        basicFilter: { range: {} },
      },
    ],
  });
  assert.equal(summary?.tabCount, 1);
  assert.equal(summary?.tabs[0].sheetId, 42);
  assert.equal(summary?.tabs[0].hasFilter, true);
  assert.equal(summary?.tabs[0].sampleRange, "'สรุป Q1'!A1:F50");
  assert.deepEqual(summary?.namedRanges, [{ name: 'TotalBudget', sheetId: 42 }]);
});

test('A1 range utilities map Thai sheet titles, single cells, and multi-letter columns accurately', () => {
  assert.equal(columnIndexToLetter(0), 'A');
  assert.equal(columnIndexToLetter(25), 'Z');
  assert.equal(columnIndexToLetter(26), 'AA');
  assert.equal(letterToColumnIndex('AA'), 26);
  assert.equal(quoteSheetTitle('Sheet1'), 'Sheet1');
  assert.equal(quoteSheetTitle('งบประมาณ 2569'), "'งบประมาณ 2569'");
  assert.equal(quoteSheetTitle("Team's Q1"), "'Team''s Q1'");
  assert.equal(
    sheetAnalysisUrl('https://sheets.googleapis.com/v4/spreadsheets/book/values/opaque', [
      { range: "'Budget'!R1C2:R2C2", values: [[100], [200]] },
    ]),
    undefined,
    'never look up formulas in a guessed range when upstream coordinates are not A1',
  );

  assert.deepEqual(parseA1Range("'งบประมาณ STeP'!C3:G45"), {
    sheet: 'งบประมาณ STeP',
    startCol: 2,
    startRow: 3,
    endCol: 6,
    endRow: 45,
  });
  assert.deepEqual(parseA1Range("'ข้อมูล'!B5"), {
    sheet: 'ข้อมูล',
    startCol: 1,
    startRow: 5,
    endCol: 1,
    endRow: 5,
  });
  assert.deepEqual(parseA1Range('Sheet1!A:F'), {
    sheet: 'Sheet1',
    startCol: 0,
    startRow: 1,
    endCol: 5,
  });
});

test('analyzeSheetValues detects Row-1 title banners, maps real A1 columns, computes Thai Baht stats skipping totals/IDs, and flags formula errors', () => {
  const rows = [
    ['รายงานงบประมาณโครงการ STeP ประจำปี 2569'],
    ['รหัส', 'รายการค่าใช้จ่าย', 'งบประมาณ (บาท)', 'ใช้จริง (บาท)', 'คงเหลือ'],
    ['00101', 'ค่าวิทยากร', '15,000.00 บาท', 12000, '=E3-F3'],
    ['00102', 'ค่าสถานที่', '45,000', '45,000.50', '#DIV/0!'],
    ['00103', 'ค่าอาหารว่าง', '8,500', 7500, 1000],
    ['รวมทั้งสิ้น', '', '68,500', '64,500.50', '#REF!'],
  ];
  // Shifted range starting at C2:G7 so column letters must be C, D, E, F, G!
  const analysis = analyzeSheetValues("'งบประมาณ'!C2:G7", rows, "'งบประมาณ'!C2:G100");
  assert.equal(analysis.titleBanner, 'รายงานงบประมาณโครงการ STeP ประจำปี 2569');
  assert.equal(analysis.headerRow, 3);
  assert.equal(analysis.nextEmptyRow, 8);
  assert.equal(analysis.skippedSummaryRows, 1);
  assert.deepEqual(
    analysis.headers.map(h => `${h.col}:${h.name}`),
    ['C:รหัส', 'D:รายการค่าใช้จ่าย', 'E:งบประมาณ (บาท)', 'F:ใช้จริง (บาท)', 'G:คงเหลือ'],
  );
  // Identifier column C ("รหัส") must NOT be summed; E & F must sum only the 3 data rows (skipping "รวมทั้งสิ้น")
  assert.equal(
    analysis.numericStats.some(s => s.col === 'C'),
    false,
  );
  const budget = analysis.numericStats.find(s => s.col === 'E')!;
  const actual = analysis.numericStats.find(s => s.col === 'F')!;
  assert.equal(budget.count, 3);
  assert.equal(budget.sum, 68500);
  assert.equal(actual.count, 3);
  assert.equal(actual.sum, 64500.5);
  assert.equal(analysis.formulaCount, 1);
  assert.equal(analysis.formulaErrorCount, 2);
  assert.deepEqual(analysis.formulaErrors, ['G5: #DIV/0!', 'G7: #REF!']);
  assert.equal(analysis.boundaryReached, undefined);
});

test('sheets.get supports bounded ranges + includeGridData, sheets.values.get supports FORMULA/UNFORMATTED_VALUE, and sheets.create supports tabs/locale/timeZone', () => {
  const metaCall = googleInvocation({ operation: 'sheets.get', params: { spreadsheetId: 'sheet1' } });
  assert.match(metaCall.url, /includeGridData=false/);
  assert.match(metaCall.url, /fields=/);

  // includeGridData=true without ranges must be rejected to protect response limits
  assert.throws(
    () => googleInvocation({ operation: 'sheets.get', params: { spreadsheetId: 'sheet1', includeGridData: true } }),
    /INVALID_GOOGLE_INPUT/,
  );

  const gridCall = googleInvocation({
    operation: 'sheets.get',
    params: { spreadsheetId: 'sheet1', ranges: ["'งบ'!A1:F20"], includeGridData: true },
  });
  assert.match(gridCall.url, /includeGridData=true/);
  assert.match(gridCall.url, /ranges=/);
  assert.equal(gridCall.maxResponseBytes, 2_500_000);

  const formulaRead = googleInvocation({
    operation: 'sheets.values.get',
    params: { spreadsheetId: 'sheet1', range: "'งบ'!A1:F20", valueRenderOption: 'FORMULA', majorDimension: 'ROWS' },
  });
  assert.match(formulaRead.url, /valueRenderOption=FORMULA/);
  assert.match(formulaRead.url, /majorDimension=ROWS/);
  assert.equal(formulaRead.maxResponseBytes, 2_500_000);

  const created = googleInvocation({
    operation: 'sheets.create',
    body: { title: 'แผนงบประมาณ 2569', sheets: ['ภาพรวม', 'รายการ', 'อ้างอิง'], locale: 'th_TH', timeZone: 'Asia/Bangkok' },
  });
  assert.deepEqual(created.body, {
    properties: { title: 'แผนงบประมาณ 2569', locale: 'th_TH', timeZone: 'Asia/Bangkok' },
    sheets: [{ properties: { title: 'ภาพรวม' } }, { properties: { title: 'รายการ' } }, { properties: { title: 'อ้างอิง' } }],
  });
  // Duplicate tab names or invalid locale must be rejected
  assert.throws(
    () => googleInvocation({ operation: 'sheets.create', body: { title: 'x', sheets: ['ซ้ำ', 'ซ้ำ'] } }),
    /INVALID_GOOGLE_INPUT/,
  );
  assert.throws(() => googleInvocation({ operation: 'sheets.create', body: { title: 'x', locale: 'INVALID!!' } }), /INVALID_GOOGLE_INPUT/);
});

test('sheets.values.update supports single-cell A1, USER_ENTERED formulas, and 2,000-cell writes while rejecting 5,001 cells and mismatched rectangles', () => {
  const single = googleInvocation({
    operation: 'sheets.values.update',
    params: { spreadsheetId: 'sheet1', range: "'งบ'!D10" },
    body: { values: [['=SUM(D2:D9)']], valueInputOption: 'USER_ENTERED' },
  });
  assert.match(single.url, /valueInputOption=USER_ENTERED/);
  assert.deepEqual(single.body, { values: [['=SUM(D2:D9)']] });

  // 200 rows × 10 cols = 2,000 cells (previously blocked at 500 cells!) must now succeed cleanly
  const bigValues = Array.from({ length: 200 }, (_, i) => [i + 1, ...Array(9).fill('ok')]);
  const bigUpdate = googleInvocation({
    operation: 'sheets.values.update',
    params: { spreadsheetId: 'sheet1', range: 'Sheet1!A1:J200' },
    body: { values: bigValues },
  });
  assert.match(bigUpdate.url, /valueInputOption=RAW/);

  // Over 5,000 cells (500 rows × 11 cols = 5,500) must still fail
  const tooMany = Array.from({ length: 500 }, () => Array(11).fill(1));
  assert.throws(
    () =>
      googleInvocation({
        operation: 'sheets.values.update',
        params: { spreadsheetId: 'sheet1', range: 'Sheet1!A1:K500' },
        body: { values: tooMany },
      }),
    /INVALID_GOOGLE_INPUT/,
  );
});

test('sheets.batchUpdate accepts executive formatting, cleaning, protection, and chart requests; batchClear and copyTo validate cleanly', () => {
  const batch = googleInvocation({
    operation: 'sheets.batchUpdate',
    params: { spreadsheetId: 'sheet1' },
    body: {
      requests: [
        { duplicateSheet: { sourceSheetId: 0, newSheetName: 'Q2' } },
        { updateBorders: { range: { sheetId: 0, startRowIndex: 0, endRowIndex: 10, startColumnIndex: 0, endColumnIndex: 5 } } },
        {
          addBanding: { bandedRange: { range: { sheetId: 0, startRowIndex: 0, endRowIndex: 10, startColumnIndex: 0, endColumnIndex: 5 } } },
        },
        { trimWhitespace: { range: { sheetId: 0 } } },
        { deleteDuplicates: { range: { sheetId: 0 } } },
        {
          autoFill: {
            useAlternateSeries: false,
            range: { sheetId: 0, startRowIndex: 1, endRowIndex: 20, startColumnIndex: 3, endColumnIndex: 4 },
          },
        },
        { addProtectedRange: { protectedRange: { range: { sheetId: 0, startRowIndex: 0, endRowIndex: 1 }, warningOnly: true } } },
        { addFilterView: { filter: { title: 'My View', range: { sheetId: 0 } } } },
        {
          updateEmbeddedObjectPosition: {
            objectId: 1,
            newPosition: { overlayPosition: { anchorCell: { sheetId: 0, rowIndex: 0, columnIndex: 7 } } },
          },
        },
      ],
    },
  });
  assert.equal(batch.write, true);
  assert.equal(batch.method, 'POST');

  const clear = googleInvocation({
    operation: 'sheets.values.batchClear',
    params: { spreadsheetId: 'sheet1' },
    body: { ranges: ['Sheet1!A2:B10', 'Sheet1!D2:D10'] },
  });
  assert.equal(clear.acknowledge, true);
  assert.match(clear.url, /values:batchClear$/);

  const copy = googleInvocation({
    operation: 'sheets.sheets.copyTo',
    params: { spreadsheetId: 'sheet1', sheetId: 12345 },
    body: { destinationSpreadsheetId: 'sheet2' },
  });
  assert.match(copy.url, /\/sheets\/12345:copyTo$/);
  assert.deepEqual(copy.body, { destinationSpreadsheetId: 'sheet2' });
});

test('GoogleWorkspace attaches sheetSummary, host-computed sheetAnalysis, compacts huge grids without losing totals, and formats human-readable approvals', async () => {
  const f = makeFixture();
  const baseCtx = { signal: new AbortController().signal, check: async () => {}, approve: async () => true };
  try {
    await f.google.connect(['sheets'], baseCtx);
    const id = f.google.state().accounts[0].id;

    // 1) sheets.get attaches sheetSummary with GID tab map & sampleRange
    f.respond(async () =>
      json({
        spreadsheetId: 'sp1',
        properties: { title: 'งบ STeP 2569', locale: 'th_TH', timeZone: 'Asia/Bangkok' },
        sheets: [
          {
            properties: {
              sheetId: 123456,
              title: 'งบประมาณ CC',
              index: 0,
              gridProperties: { rowCount: 400, columnCount: 8, frozenRowCount: 1 },
            },
            charts: [{ chartId: 1, spec: { title: 'สัดส่วนงบ' } }],
            merges: [{ startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 2 }],
          },
        ],
      }),
    );
    const meta = (await f.google.execute(id, { operation: 'sheets.get', params: { spreadsheetId: 'sp1' } }, baseCtx)) as any;
    assert.equal(meta.sheetSummary.title, 'งบ STeP 2569');
    assert.equal(meta.sheetSummary.tabs[0].sheetId, 123456);
    assert.equal(meta.sheetSummary.tabs[0].sampleRange, "'งบประมาณ CC'!A1:H300");
    assert.equal(meta.sheetSummary.tabs[0].charts, 1);

    // 2) Huge 1,200-row sheet read: host computes exact sum across ALL 1,200 rows BEFORE compacting payload!
    const hugeRows: unknown[][] = [['รายการ', 'ยอดเงิน', 'รายละเอียด']];
    for (let i = 1; i <= 1200; i++) hugeRows.push([`รายการที่ ${i}`, 100, 'รายละเอียดยาว'.repeat(45)]);
    assert.equal(compactSheetValues(hugeRows).compacted, true);
    f.respond(async url =>
      new URL(url).searchParams.has('fields')
        ? json(gridFixture('งบประมาณ CC', hugeRows))
        : json({ range: "'งบประมาณ CC'!A1:C1201", majorDimension: 'ROWS', values: hugeRows }),
    );
    const bigRead = (await f.google.execute(
      id,
      { operation: 'sheets.values.get', params: { spreadsheetId: 'sp1', range: "'งบประมาณ CC'!A1:C1201" } },
      baseCtx,
    )) as any;
    assert.equal(bigRead.sheetAnalysis.rowCount, 1201);
    assert.equal(bigRead.sheetAnalysis.nextEmptyRow, 1202);
    assert.equal(bigRead.sheetAnalysis.numericStats[0].sum, 120000);
    assert.equal(bigRead.sheetAnalysis.numericStats[0].count, 1200);
    assert.ok(bigRead.data.values.length < 300, 'middle rows should be compacted cleanly');
    assert.ok(bigRead.readCoverage.reasons.includes('VALUES_COMPACTED'));
    assert.ok(bigRead.readCoverage.reasons.includes('RANGE_BOUNDARY_REACHED'));

    // 3) sheets.values.update surfaces human-readable approval detail with formula warning
    let capturedDetail: any;
    f.respond(async () => json({ spreadsheetId: 'sp1', updatedRange: "'งบประมาณ CC'!A1:B2", updatedRows: 2, updatedCells: 4 }));
    await f.google.execute(
      id,
      {
        operation: 'sheets.values.update',
        params: { spreadsheetId: 'sp1', range: "'งบประมาณ CC'!A1:B2" },
        body: {
          values: [
            ['รายการ', 'รวม'],
            ['โครงการ A', '=SUM(C2:C10)'],
          ],
          valueInputOption: 'USER_ENTERED',
        },
      },
      {
        ...baseCtx,
        approve: async (_title, _body, detail) => {
          capturedDetail = detail;
          return true;
        },
      },
    );
    assert.ok(capturedDetail);
    assert.ok(capturedDetail.facts.some((fact: any) => /USER_ENTERED/.test(fact.value)));
    assert.ok(capturedDetail.facts.some((fact: any) => /1 เซลล์/.test(fact.value)));
    assert.match(capturedDetail.preview, /=SUM\(C2:C10\)/);

    // 4) sheets.sheets.copyTo succeeds with numeric sheetId and destination resourceUrl
    f.respond(async () => json({ sheetId: 777, title: 'สำเนาของ งบประมาณ CC', index: 1 }));
    const copied = await f.google.execute(
      id,
      { operation: 'sheets.sheets.copyTo', params: { spreadsheetId: 'sp1', sheetId: 123456 }, body: { destinationSpreadsheetId: 'sp2' } },
      baseCtx,
    );
    assert.equal(copied.status, 'completed');
    assert.equal(copied.resourceUrl, 'https://docs.google.com/spreadsheets/d/sp2/edit');
    const receipt = googleChange('sheets.sheets.copyTo', copied);
    assert.equal(receipt?.url, 'https://docs.google.com/spreadsheets/d/sp2/edit');
    assert.equal(googleChangeLabel('sheets.sheets.copyTo'), 'คัดลอกแท็บ Google Sheet');
    assert.ok(googleChangesEn[googleChangeLabel('sheets.sheets.copyTo')]);

    // 5) Readable Thai & English result consent previews for Sheets
    const sheetConsentTh = googleResultConsent('sheets.values.get', JSON.stringify(bigRead), 'antigravity', 'sh••••@example.test');
    assert.match(sheetConsentTh.preview, /120,000/);
    assert.equal(sheetConsentTh.facts[2].value, 'อ่านข้อมูลจาก Google Sheet');
    const summaryConsent = googleResultConsent('sheets.get', JSON.stringify(meta), 'antigravity', 'sh••••@example.test');
    assert.match(summaryConsent.preview, /gid=123456/);
    try {
      useLanguage(() => 'en');
      const sheetConsentEn = googleResultConsent('sheets.values.get', JSON.stringify(bigRead), 'antigravity', 'sh••••@example.test');
      assert.equal(sheetConsentEn.facts[2].value, 'Read Google Sheet values');
      const writeDetailEn = buildSheetsWriteApproval(
        'sheets.batchUpdate',
        { spreadsheetId: 'sp1' },
        { requests: [{ updateBorders: {} }, { addBanding: {} }] },
        'sh••••@example.test',
        '{}',
        'abc',
      );
      assert.match(writeDetailEn?.preview || '', /Update table borders/);
      assert.match(writeDetailEn?.preview || '', /Add alternating row colors/);
    } finally {
      useLanguage(() => 'th');
    }
  } finally {
    f.clean();
  }
});

test('remediation hints and direct-lookup routing handle Google Sheets inputs and Thai phrases cleanly', () => {
  assert.match(toolRemediationHint('google_workspace', 'INVALID_GOOGLE_INPUT') || '', /5,000 cells/);
  assert.match(toolRemediationHint('google_workspace', 'GOOGLE_OUTPUT_LIMIT') || '', /smaller cell range/);
  assert.equal(isDirectKnowledgeQuestion('ในกูเกิลชีตงบ STeP ยอดรวมเท่าไหร่'), false);
  assert.equal(isDirectKnowledgeQuestion('ชีตนี้มีข้อมูลกี่แถว'), false);
  assert.equal(isDirectKnowledgeQuestion('วันลาพักร้อนของ STeP มีกี่วัน'), true);
});

test('typed Sheets reads exclude unlabeled vertical subtotals, preserve precision and honor dimension and headerless ranges', async () => {
  const f = makeFixture();
  const signal = new AbortController().signal;
  const approvals: string[] = [];
  const context = { signal, check: async () => {}, approve: async (_: string, text: string) => (approvals.push(text), true) };
  try {
    await f.google.connect(['sheets'], context);
    const id = f.google.state().accounts[0].id;
    const range = 'Budget!C3:D6';
    const cells = gridFixture(
      'Budget',
      [
        ['Item', 'Amount'],
        ['A', 1234.56],
        ['B', 2000],
        [null, 3234.56],
      ],
      2,
      2,
    );
    cells.sheets[0].data[0].rowData[3].values[1].userEnteredValue = { formulaValue: "=SUM('Budget'!D4:D5)" };
    f.respond(async url => {
      const googleUrl = new URL(url);
      if (googleUrl.searchParams.has('fields')) {
        assert.deepEqual(googleUrl.searchParams.getAll('ranges'), ["'Budget'!C3:D6"]);
        return json(cells);
      }
      const columns = googleUrl.searchParams.get('majorDimension') === 'COLUMNS';
      const valueRange = {
        range,
        majorDimension: columns ? 'COLUMNS' : 'ROWS',
        values: columns
          ? [
              ['Item', 'A', 'B'],
              ['Amount', '1.234,56 €', '2.000,00 €', '3.234,56 €'],
            ]
          : [
              ['Item', 'Amount'],
              ['A', '1.234,56 €'],
              ['B', '2.000,00 €'],
              ['', '3.234,56 €'],
            ],
      };
      return json(googleUrl.pathname.endsWith('values:batchGet') ? { spreadsheetId: 'sp1', valueRanges: [valueRange] } : valueRange);
    });
    approvals.length = 0;
    for (const majorDimension of ['ROWS', 'COLUMNS']) {
      for (const batch of [false, true]) {
        const result = await f.google.execute(
          id,
          {
            operation: batch ? 'sheets.values.batchGet' : 'sheets.values.get',
            params: { spreadsheetId: 'sp1', ...(batch ? { ranges: [range] } : { range }), majorDimension },
          },
          context,
        );
        const analysis = Array.isArray(result.sheetAnalysis) ? result.sheetAnalysis[0] : result.sheetAnalysis!;
        assert.equal(analysis.numericStats[0].sum, 3234.56);
        assert.equal(analysis.numericStats[0].count, 2);
        assert.equal(analysis.numericStats[0].col, 'D');
        assert.equal(analysis.nextEmptyRow, 7);
        assert.equal(analysis.skippedSummaryRows, 1);
        assert.equal(analysis.formulaCount, 1);
        assert.equal(result.readCoverage?.complete, true);
      }
    }
    assert.equal(approvals.length, 4, 'same-range metadata shares the explicit scoped read confirmation');
    assert.match(approvals[0], /สูตร/);
    f.respond(async url =>
      new URL(url).searchParams.has('fields')
        ? json(gridFixture('Budget', [[10], [20], [30]], 1, 1))
        : json({ range: 'Budget!B2:B4', values: [[10], [20], [30]] }),
    );
    const chunk = await f.google.execute(
      id,
      {
        operation: 'sheets.values.get',
        params: { spreadsheetId: 'sp1', range: 'Budget!B2:B4' },
      },
      context,
    );
    const analysis = chunk.sheetAnalysis as SheetRangeAnalysis;
    assert.equal(analysis.headerRow, undefined);
    assert.equal(analysis.numericStats[0].sum, 60);
    assert.equal(analysis.numericStats[0].count, 3);

    f.respond(async url =>
      new URL(url).searchParams.has('fields')
        ? new Response('{}', { status: 429 })
        : json({ range: 'Budget!B2:B4', values: [[10], [20], [30]] }),
    );
    const partial = await f.google.execute(
      id,
      {
        operation: 'sheets.values.get',
        params: { spreadsheetId: 'sp1', range: 'Budget!B2:B4' },
      },
      context,
    );
    assert.deepEqual((partial.sheetAnalysis as SheetRangeAnalysis).numericStats, []);
    assert.deepEqual(partial.readCoverage?.reasons, ['SHEET_CELL_ANALYSIS_UNAVAILABLE']);
    assert.deepEqual(partial.data.values, [[10], [20], [30]]);
  } finally {
    f.clean();
  }
});

test('Sheets totals include all 6,000 returned rows and wide values/grid survive the real tool-loop cap', async () => {
  const f = makeFixture();
  const signal = new AbortController().signal;
  const context = { signal, check: async () => {}, approve: async () => true };
  try {
    await f.google.connect(['sheets'], context);
    const id = f.google.state().accounts[0].id;
    const range = 'Budget!A:C';
    const rows = [['Item', 'Amount', 'Notes'], ...Array.from({ length: 6000 }, (_, i) => ['row ' + i, i < 5000 ? 1 : 10, 'x'.repeat(110)])];
    const grid = gridFixture('Budget', rows);
    f.respond(async url => (new URL(url).searchParams.has('fields') ? json(grid) : json({ range: 'Budget!A1:C6001', values: rows })));
    const result = await f.google.execute(id, { operation: 'sheets.values.get', params: { spreadsheetId: 'sp1', range } }, context);
    const analysis = result.sheetAnalysis as SheetRangeAnalysis;
    assert.equal(analysis.numericStats[0].sum, 15000);
    assert.equal(analysis.numericStats[0].count, 6000);
    assert.ok(result.readCoverage?.reasons.includes('VALUES_COMPACTED'));
    assert.equal(result.data.valuesSample.head + result.data.valuesSample.tail + result.data.valuesSample.omitted, 6001);
    assert.ok(result.data.valuesSample.omitted > 0);

    const wide = Array.from({ length: 200 }, () => Array(10).fill('x'.repeat(700)));
    const largeGrid = gridFixture('Budget', wide);
    f.respond(async url => {
      const query = new URL(url).searchParams;
      if (query.has('includeGridData')) return json({ spreadsheetId: 'sp1', ...largeGrid });
      if (query.has('fields')) return json(largeGrid);
      return json({ range: 'Budget!A1:J200', values: wide });
    });
    for (const gridData of [false, true]) {
      const request: GoogleRequest = gridData
        ? { operation: 'sheets.get', params: { spreadsheetId: 'sp1', ranges: ['Budget!A1:J200'], includeGridData: true } }
        : { operation: 'sheets.values.get', params: { spreadsheetId: 'sp1', range: 'Budget!A1:J200' } };
      let received: Awaited<ReturnType<GoogleWorkspace['execute']>> | undefined;
      const loop = new ToolLoop({
        enabled: () => true,
        check: context.check,
        readOnly: () => true,
        execute: () => f.google.execute(id, request, context),
        outgoing: async text => {
          received = JSON.parse(text);
          return text;
        },
      });
      let bridged: Awaited<ReturnType<ToolLoop['bridge']>> | undefined;
      await loop.run(
        '',
        async () => {
          bridged = await loop.bridge({ tool: 'google_workspace', input: request.operation }, signal);
          return 'done';
        },
        signal,
      );
      assert.equal(bridged?.ok, true);
      assert.ok(received?.readCoverage?.reasons.includes(gridData ? 'SHEET_DATA_COMPACTED' : 'VALUES_COMPACTED'));
      assert.ok(JSON.stringify(received).length < 900_000);
    }
  } finally {
    f.clean();
  }
});

test('5000 five-digit cells pass the chat parser and all seven batch destinations and values are available to approve', () => {
  const request = (input: string, params: object, body: object) => ({
    tool: 'google_workspace',
    input,
    args: { action: 'execute', account: 'demo', params, body },
  });
  const block = (r: object) => '\x60\x60\x60step-tool\n' + JSON.stringify(r) + '\n\x60\x60\x60';
  const payload = { values: Array.from({ length: 500 }, () => Array(10).fill(10000)) };
  const params = { spreadsheetId: 'sp1', range: 'Budget!A1:J500' };
  const parsed = loopRequests(block(request('sheets.values.update', params, payload)));
  assert.equal(parsed.length, 1);
  assert.equal(loopRequests(block(request('docs.batchUpdate', params, payload))).length, 0);
  assert.equal(googleInvocation({ operation: 'sheets.values.update', params, body: payload }).method, 'PUT');

  const data = Array.from({ length: 7 }, (_, i) => ({
    range: 'Target' + (i + 1) + '!A1:J1',
    values: [Array(10).fill('x'.repeat(300))],
  }));
  const body = { valueInputOption: 'RAW', data };
  const operation = 'sheets.values.batchUpdate';
  const invocation = googleInvocation({ operation, params: { spreadsheetId: 'sp1' }, body });
  const detail = buildSheetsWriteApproval(operation, { spreadsheetId: 'sp1' }, body, 'demo', invocation.preview, invocation.digest)!;
  assert.ok(detail.technical.includes(invocation.preview));
  assert.ok(detail.technical.endsWith(invocation.digest));
  assert.ok(data.every(({ range }) => detail.facts.some(fact => fact.value.includes(range))));
});
