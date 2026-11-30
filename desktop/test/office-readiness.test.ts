import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { OrganizationKnowledge, STRONG_MATCH } from '../electron/knowledge';
import { shouldRunModelSkillSelection } from '../electron/skill-selection';
import { compactSearchQuery, relevantResults, searchPublicWeb, searchUrl } from '../electron/public-search';
import {
  computeColumnStats,
  enrichDelimitedAttachmentText,
  formatWorkbookForAttachment,
  parseSummableNumber,
} from '../electron/spreadsheet-attachment';
import { sheetWorker } from '../electron/sheets';
import { hasCodingWorkspace } from '../electron/coding-project';

const routing: any = await import('../../src/modules/router/service.js');

test('[OFFICE-P0] STeP map and contact queries hit step-public-profile strongly with official map link and skip extra selection', async () => {
  const knowledge = new OrganizationKnowledge(resolve('..'), routing.loadDocumentCatalog);
  const found = await knowledge.searchTurn('ขอแผนที่เดินทางมายัง STeP', 'ขอแผนที่เดินทางมายัง STeP');
  assert.ok(found.length > 0);
  assert.equal(found[0].id, 'step-public-profile');
  assert.ok(found[0].score >= STRONG_MATCH, `Expected STRONG_MATCH (>=${STRONG_MATCH}), got ${found[0].score}`);
  assert.match(found[0].text, /https:\/\/maps\.app\.goo\.gl\/HMPZjhafSpNSJP9j9/);
  assert.match(found[0].text, /18\.764640,\s*98\.934470/);
  assert.match(found[0].text, /https:\/\/www\.step\.cmu\.ac\.th\/contact/);

  // Fast-path skips redundant LLM skill-selection round-trip on map/contact lookups.
  assert.equal(shouldRunModelSkillSelection({ candidateSkills: [{ score: 0.4 }] }, 'ขอแผนที่เดินทางมายัง STeP', '', true), false);
  assert.equal(shouldRunModelSkillSelection({ candidateSkills: [{ score: 0.4 }] }, 'STeP อยู่ที่ไหน', '', false), false);
  // Still runs when user asks for an explicit deliverable (e.g. drafting a letter/report).
  assert.equal(
    shouldRunModelSkillSelection({ candidateSkills: [{ score: 0.4 }] }, 'ช่วยร่างหนังสือเชิญพร้อมแนบแผนที่ STeP', '', true),
    true,
  );
});

test('[OFFICE-P1] Thai public web search adds th-TH locale, strips polite filler words, and retries compact query', async () => {
  const thaiUrl = new URL(searchUrl('แผนที่ STeP เชียงใหม่'));
  assert.equal(thaiUrl.searchParams.get('mkt'), 'th-TH');
  assert.equal(thaiUrl.searchParams.get('cc'), 'TH');
  assert.equal(thaiUrl.searchParams.get('setlang'), 'th');

  const enUrl = new URL(searchUrl('Chiang Mai Science Park map'));
  assert.equal(enUrl.searchParams.get('mkt'), null);

  assert.equal(compactSearchQuery('ขอแผนที่เดินทางมายัง STeP หน่อยครับ'), 'แผนที่เดินทาง STeP');
  // Boundary-safe filler stripping must NEVER corrupt real Thai words (ของ, ขอนแก่น, ขอบเขต, ช่วยเหลือ, คะแนน, ผู้ช่วย).
  assert.equal(compactSearchQuery('แผนที่ของ STeP เชียงใหม่'), 'แผนที่ของ STeP เชียงใหม่');
  assert.equal(compactSearchQuery('มหาวิทยาลัยขอนแก่น แผนที่'), 'มหาวิทยาลัยขอนแก่น แผนที่');
  assert.equal(compactSearchQuery('ขอบเขตงาน TOR คืออะไร'), 'ขอบเขตงาน TOR');
  assert.equal(compactSearchQuery('ทุนช่วยเหลือผู้ประกอบการ STeP'), 'ทุนช่วยเหลือผู้ประกอบการ STeP');
  assert.equal(compactSearchQuery('คะแนนประเมิน OIT 2569'), 'คะแนนประเมิน OIT 2569');
  assert.equal(compactSearchQuery('ผู้ช่วยผู้อำนวยการ STeP'), 'ผู้ช่วยผู้อำนวยการ STeP');
  // Overlong Thai queries exceeding the 2000-byte percent-encoded URL cap throw WEB_SEARCH_QUERY_LIMIT, not INVALID_URL.
  assert.throws(() => searchUrl('ก'.repeat(250)), /WEB_SEARCH_QUERY_LIMIT/);

  const hits = [
    {
      title: 'ติดต่อเรา | อุทยานวิทยาศาสตร์และเทคโนโลยี มช. (STeP)',
      url: 'https://www.step.cmu.ac.th/contact',
      snippet: 'แผนที่เดินทางและช่องทางติดต่อ STeP แม่เหียะ เชียงใหม่',
    },
  ];
  assert.equal(relevantResults('ขอแผนที่เดินทางมายัง STeP หน่อยครับ', hits).length, 1);

  // First call with polite phrasing returns empty RSS -> retries once with compact query on the same Bing host.
  const queries: string[] = [];
  const goodRss =
    '<rss><channel><item><title>แผนที่เดินทาง STeP เชียงใหม่</title><link>https://www.step.cmu.ac.th/contact</link><description>ที่ตั้งและแผนที่เดินทาง STeP</description></item></channel></rss>';
  const out = await searchPublicWeb('ขอแผนที่เดินทางมายัง STeP หน่อยครับ', new AbortController().signal, undefined, async url => {
    const q = new URL(url).searchParams.get('q') || '';
    queries.push(q);
    return { url, text: queries.length === 1 ? '<rss><channel></channel></rss>' : goodRss };
  });
  assert.equal(queries.length, 2);
  assert.equal(queries[1], 'แผนที่เดินทาง STeP');
  assert.match(out, /https:\/\/www\.step\.cmu\.ac\.th\/contact/);
});

test('[OFFICE-P1] Excel (.xlsx) worker extraction and CSV stats compute exact totals while ignoring ID codes', async () => {
  assert.equal(parseSummableNumber('1,250.50'), 1250.5);
  assert.equal(parseSummableNumber('฿45,000'), 45000);
  assert.equal(parseSummableNumber('1,500 บาท'), 1500);
  assert.equal(parseSummableNumber('(250.50)'), -250.5);
  assert.equal(parseSummableNumber('๑,๒๐๐'), 1200);
  assert.equal(parseSummableNumber('0812345678'), null);
  assert.equal(parseSummableNumber('0994000423179'), null);
  // Numeric 13-digit Thai national IDs & 16-digit card numbers must NEVER be aggregated!
  assert.equal(parseSummableNumber(1100501234567), null);
  assert.equal(parseSummableNumber(3509900123456), null);
  assert.equal(parseSummableNumber('4532123456789012'), null);

  // Round-trip real XLSX created by sheetWorker -> extracted by sheet_extract in the isolated worker!
  const created = await sheetWorker(
    Buffer.alloc(0),
    {
      operation: 'sheet_create',
      spec: {
        sheets: [
          {
            name: 'งบประมาณ 2569',
            columns: [
              { label: 'รหัสโครงการ', type: 'text' },
              { label: 'แผนก', type: 'text' },
              { label: 'งบประมาณ', type: 'currency' },
              { label: 'เบิกจ่ายจริง', type: 'currency' },
            ],
            rows: [
              ['001', 'CC', 120000, 95000],
              ['002', 'AFP', 80000, 75000],
              ['003', 'QS', 50000, 40000],
            ],
          },
        ],
      },
    },
    new AbortController().signal,
  );
  assert.ok(typeof created?.binary === 'string' && created.binary.length > 0);
  const extracted = await sheetWorker(Buffer.from(created.binary, 'base64'), { operation: 'sheet_extract' }, new AbortController().signal);
  assert.equal(extracted.sheets.length, 1);
  assert.equal(extracted.sheets[0].name, 'งบประมาณ 2569');
  assert.equal(extracted.sheets[0].rowCount, 4);
  const budgetStat = extracted.sheets[0].numericStats.find((s: any) => s.column === 'งบประมาณ');
  const spentStat = extracted.sheets[0].numericStats.find((s: any) => s.column === 'เบิกจ่ายจริง');
  assert.ok(budgetStat && spentStat);
  assert.equal(budgetStat.sum, 250000);
  assert.equal(spentStat.sum, 210000);
  // Leading-zero project IDs ('001', '002', '003') must NOT be summed.
  assert.equal(
    extracted.sheets[0].numericStats.some((s: any) => s.column === 'รหัสโครงการ'),
    false,
  );

  const formatted = formatWorkbookForAttachment(extracted.sheets);
  assert.match(formatted.text, /สรุปสถิติตัวเลขที่ระบบคำนวณจากข้อมูลจริง/);
  assert.match(formatted.text, /250,000/);
  assert.match(formatted.text, /210,000/);

  // CSV enrichment computes identical host-verified stats (including leading space before quotes & skipping summary/ID rows)
  const csv = 'รายการ,เบอร์โทร,จำนวนเงิน\nค่าวิทยากร,0812345678, "3,600"\nค่าอาหาร,0898765432, "4,400"\nรวมทั้งหมด,,8000\n';
  const enriched = enrichDelimitedAttachmentText(csv, 'csv');
  assert.match(enriched, /8,000/);
  assert.doesNotMatch(enriched, /16,000/);
  assert.equal(computeColumnStats([['เบอร์โทร'], ['0812345678'], ['0898765432']]).length, 0);
  assert.equal(computeColumnStats([['เลขบัตรประชาชน'], [1100501234567], [3509900123456]]).length, 0);
});

test('[OFFICE-P1] Excel (.xlsx) hardening: no 13-digit ID leak, no merged/SUM double-count, title banner & clean dates/errors', async () => {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('เบิกจ่าย');
  // Row 1 merged title banner; Row 2 real column headers
  ws.mergeCells('A1:E1');
  ws.getCell('A1').value = 'รายงานงบประมาณประจำปี 2569';
  ws.getRow(2).values = ['รายการ', 'วันที่', 'เลขบัตรประชาชน', 'จำนวนเงิน', 'อัตราส่วน'];
  ws.getRow(3).values = [
    'โครงการ A',
    new Date('2026-11-29T00:00:00Z'),
    1100501234567,
    500,
    { formula: '1/0', result: { error: '#DIV/0!' } },
  ];
  ws.getRow(4).values = ['โครงการ B', new Date('2026-11-30T00:00:00Z'), 3509900123456, 500, 10];
  ws.mergeCells('D3:D4'); // merged 500 across D3:D4 -> must count once, NOT twice!
  ws.getRow(5).values = ['โครงการ C', new Date('2026-12-01T00:00:00Z'), 1509900555666, 700, 20];
  ws.getRow(6).values = ['รวมทั้งหมด', '', '', { formula: 'SUM(D3:D5)', result: 1200 }, 30];

  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const extracted = await sheetWorker(buf, { operation: 'sheet_extract' }, new AbortController().signal);
  const sheet = extracted.sheets[0];
  assert.equal(sheet.titleBanner, 'รายงานงบประมาณประจำปี 2569');
  // Column headers come from Row 2, not Row 1 title banner
  assert.deepEqual(sheet.previewRows[0].slice(0, 4), ['รายการ', 'วันที่', 'เลขบัตรประชาชน', 'จำนวนเงิน']);
  // 13-digit national IDs must NOT appear in numericStats
  assert.equal(
    sheet.numericStats.some((s: any) => s.column === 'เลขบัตรประชาชน'),
    false,
  );
  // Amount must be 500 (merged once) + 700 = 1200, NOT double-counted merged (1700) or SUM row (2400/2900)!
  const amountStat = sheet.numericStats.find((s: any) => s.column === 'จำนวนเงิน');
  assert.ok(amountStat);
  assert.equal(amountStat.count, 2);
  assert.equal(amountStat.sum, 1200);
  // Date formatted as clean UTC YYYY-MM-DD, formula error as #DIV/0! (never [object Object])
  assert.equal(sheet.previewRows[1][1], '2026-11-29');
  assert.equal(sheet.previewRows[1][4], '#DIV/0!');
  assert.doesNotMatch(JSON.stringify(sheet.previewRows), /\[object Object\]/);
});

test('project totals stay in Excel statistics and large currency amounts stay distinct from identifiers', async () => {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Team's budget, 2026");
  ws.addRow(['โครงการ', 'งบประมาณ', 'ค่าใช้จ่าย', 'Amount', 'Other', 'Budget ID', 'Unknown']);
  ws.addRow(['A', 1_100_000_000, 50, { formula: 'SUM($B2:C2)', result: 1_100_000_050 }, 1_100_000_000, 1100501234567, 1100501234567]);
  ws.addRow(['B', 2_200_000_000, 70, { formula: 'SUM(B3:C3)', result: 2_200_000_070 }, 2_200_000_000, 3509900123456, 3509900123456]);
  ws.getColumn('E').numFmt = '฿#,##0';
  ws.getColumn('F').numFmt = '฿#,##0';
  ws.addRow([null, null, null, { formula: "SUM('Team''s budget, 2026'!$D$2:$D$3)", result: 3_300_000_120 }]);
  const running = wb.addWorksheet('Running totals');
  running.addRows([
    ['Item', 'Amount', 'Running total'],
    ['A', 10, 10],
    ['B', 20, 30],
    ['C', 30, { formula: 'SUM(C3,B4)', result: 60 }],
    ['D', 40, { formula: 'SUM(C4,B5)', result: 100 }],
  ]);

  const extracted = await sheetWorker(
    Buffer.from(await wb.xlsx.writeBuffer()),
    { operation: 'sheet_extract' },
    new AbortController().signal,
  );
  const sheet = extracted.sheets[0];
  assert.equal(sheet.skippedSummaryRows, 1);
  assert.deepEqual(
    sheet.numericStats.map((s: any) => [s.column, s.count, s.sum]),
    [
      ['งบประมาณ', 2, 3_300_000_000],
      ['ค่าใช้จ่าย', 2, 120],
      ['Amount', 2, 3_300_000_120],
      ['Other', 2, 3_300_000_000],
    ],
  );
  assert.equal(extracted.sheets[1].skippedSummaryRows, 0);
  assert.equal(extracted.sheets[1].numericStats.find((s: any) => s.column === 'Amount')?.sum, 100);
  assert.match(formatWorkbookForAttachment(extracted.sheets).text, /3,300,000,120/);
  const csvStats = computeColumnStats([
    ['Budget', 'Budget ID'],
    ['1100000000', '1100501234567'],
    ['2,200,000,000', '3509900123456'],
  ]);
  assert.deepEqual(
    csvStats.map(stat => [stat.column, stat.sum]),
    [['Budget', 3_300_000_000]],
  );
});

test('[OFFICE-P0] hasCodingWorkspace hides Coding nav for ordinary office folders and shows it for software repos', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'step-office-ws-'));
  try {
    await writeFile(join(dir, 'รายงานประจำเดือน.docx'), 'dummy');
    assert.equal(await hasCodingWorkspace(dir), false);
    assert.equal(await hasCodingWorkspace(''), false);

    // Recognizes Python/Java/Flutter/.NET markers too
    await writeFile(join(dir, 'requirements.txt'), 'fastapi\n');
    assert.equal(await hasCodingWorkspace(dir), true);
    await rm(join(dir, 'requirements.txt'));

    await mkdir(join(dir, 'apps', 'web'), { recursive: true });
    await writeFile(join(dir, 'apps', 'web', 'package.json'), '{"name":"web"}');
    assert.equal(await hasCodingWorkspace(dir), true);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
