// Review 2026-12-20: a draft exported before it is ready must say so on paper, and its blanks are grouped by need.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import JSZip from 'jszip';
import { exportDocument } from '../electron/export';
import { draftBlanks, draftNoticeDocument, draftReviewItems, markdownDocument, documentMarkdown } from '../src/draft';
import { createReceiptPacket, voucherGaps, type ReceiptPacket } from '../src/receipt-packet';

// Synthetic GA memo with two pending facts, a conflict and a value the AI proposed.
const MEMO = [
  '# บันทึกข้อความ',
  '',
  'ส่วนงาน งานบริหารทั่วไป (สมมติ)',
  '',
  'ที่ [รอยืนยัน: เลขที่หนังสือ] วันที่ [รอยืนยัน: วันที่]',
  '',
  'เรื่อง ขอความเห็นชอบจัดอบรมความปลอดภัย',
  '',
  'เรียน ผู้อำนวยการ',
  '',
  'ตามที่งานบริหารทั่วไปมีแผนจัดอบรม [ขัดแย้ง: ต้นเรื่องระบุ 12 ม.ค. แต่ตารางระบุ 13 ม.ค.] ใช้งบ 5,000 บาท [ข้อเสนอ AI: เสนอใช้ห้องประชุมชั้น 2]',
  '',
  'จึงเรียนมาเพื่อโปรดพิจารณา [รอยืนยัน: เลขที่หนังสือ]',
].join('\n');

test('review items group conflicts and facts before AI proposals, count repeats, and match draftBlanks', () => {
  const items = draftReviewItems(MEMO);
  assert.deepEqual(
    items.map(item => [item.kind, item.level]),
    [
      ['conflict', 'must'],
      ['fact', 'must'],
      ['fact', 'must'],
      ['ai', 'review'],
    ],
  );
  assert.equal(items.find(item => item.text === 'รอยืนยัน: เลขที่หนังสือ')!.count, 2);
  assert.equal(
    items.reduce((sum, item) => sum + item.count, 0),
    draftBlanks(MEMO).length,
    'the list and the chat summary count the same blanks',
  );
  assert.match(items[0].where, /บันทึกข้อความ · ตามที่งานบริหารทั่วไป/);
  assert.deepEqual(draftReviewItems('ร่างที่ครบแล้ว ไม่มีจุดรอยืนยัน'), []);
});

test('the draft notice appends a separate page and keeps the document itself unchanged', () => {
  const document = markdownDocument(MEMO);
  const noticed = draftNoticeDocument(document, draftReviewItems(MEMO));
  assert.deepEqual(noticed.content!.slice(0, document.content!.length), document.content);
  assert.equal(noticed.content![document.content!.length].type, 'pageBreak');
  const appendix = documentMarkdown({ type: 'doc', content: noticed.content!.slice(document.content!.length) });
  assert.match(appendix, /ร่าง · ยังไม่พร้อมใช้/);
  assert.match(appendix, /ยังมี 5 จุด/);
  assert.match(appendix, /ข้อมูลขัดกัน/);
  assert.match(appendix, /ข้อความที่ AI เสนอ ต้องมีคนทบทวน/);
  assert.equal(draftNoticeDocument(document, []), document);
});

async function docxText(markdown: string, notice: boolean, documentTool = 'tor') {
  const path = join(await mkdtemp(join(tmpdir(), 'step-draft-notice-')), 'draft.docx');
  const document = markdownDocument(markdown);
  await exportDocument(path, 'docx', markdown, async () => Buffer.alloc(0), document, {
    documentTool,
    presentation: { thaiBreaks: false, embedFonts: false },
    ...(notice ? { draftNotice: draftReviewItems(markdown) } : {}),
  });
  const zip = await JSZip.loadAsync(await readFile(path));
  const parts = await Promise.all(
    Object.keys(zip.files)
      .filter(p => /^word\/(document|header\d+)\.xml$/.test(p))
      .map(p => zip.file(p)!.async('string')),
  );
  return parts.join('\n').replace(/<[^>]+>/g, '');
}

test('a TOR with blanks exports with a "ร่าง" header and the list of points to confirm', async () => {
  const tor =
    '# ขอบเขตของงาน (TOR) จ้างจัดอบรม (สมมติ)\n\n1. ความเป็นมา\n\nงบประมาณ [รอยืนยัน: วงเงินงบประมาณ]\n\n2. คุณสมบัติผู้ยื่นข้อเสนอ\n\n[รอยืนยัน: เกณฑ์คุณสมบัติตามระเบียบพัสดุ]';
  const marked = await docxText(tor, true);
  assert.match(marked, /ร่าง · ยังมี 2 จุดรอยืนยัน/);
  assert.match(marked, /ร่าง · ยังไม่พร้อมใช้/);
  assert.match(marked, /วงเงินงบประมาณ/);
  const plain = await docxText(tor, false);
  assert.doesNotMatch(plain, /ยังไม่พร้อมใช้/);
});

test('a draft without blanks exports without any draft notice', async () => {
  const ready = '# ขอบเขตของงาน (TOR) (สมมติ)\n\n1. ความเป็นมา\n\nข้อความครบถ้วนตามข้อมูลสังเคราะห์';
  const text = await docxText(ready, true);
  assert.doesNotMatch(text, /ร่าง · /);
});

test('the Markdown export carries the same list at the end', async () => {
  const path = join(await mkdtemp(join(tmpdir(), 'step-draft-notice-')), 'draft.md');
  await exportDocument(path, 'md', MEMO, async () => Buffer.alloc(0), undefined, { draftNotice: draftReviewItems(MEMO) });
  const text = await readFile(path, 'utf8');
  assert.ok(text.startsWith('# บันทึกข้อความ'));
  assert.match(text, /## ร่าง · ยังไม่พร้อมใช้/);
});

const caseWithReceipt = (voucher: Partial<ReceiptPacket['voucher']>, receiptTotal = '1,070.00'): ReceiptPacket => {
  const packet = createReceiptPacket('case-1', '2026-12-20T00:00:00.000Z');
  return {
    ...packet,
    voucher: { ...packet.voucher, ...voucher },
    documents: [
      {
        id: 'src-1',
        name: 'ใบเสร็จ-สมมติ.pdf',
        extension: 'pdf',
        sha256: 'a'.repeat(64),
        bytes: 1000,
        // Synthetic receipt: 1,000 + VAT 70 = 1,070.
        reviewedReceipt: {
          comparedAt: '2026-12-20T00:00:00.000Z',
          values: { recipient: 'ร้านสมมติ', date: '1 ธ.ค. 2569', description: 'ค่าอาหารว่าง', total: receiptTotal },
        },
        pages: [{ number: 1, kind: 'receipt', included: true, checked: true }],
      },
    ],
  };
};

test('FM-AF-014 gaps list missing fields and the unticked check before Word, and never claim approval', () => {
  const gaps = voucherGaps(caseWithReceipt({ items: [{ description: 'ค่าอาหารว่าง', amount: '1,070.00' }] }));
  assert.deepEqual(
    gaps.map(gap => (gap.code === 'field' ? gap.field : gap.code)),
    ['date', 'recipient', 'address', 'payerSignatory', 'unchecked'],
  );
});

test('FM-AF-014 total is compared with the checked receipts: 1,000 + 70 matches 1,070, 1,000 alone does not', () => {
  const full = { date: '1 ธ.ค. 2569', recipient: 'ร้านสมมติ', address: 'เชียงใหม่ (สมมติ)', payerSignatory: 'ผู้จ่ายสมมติ', checked: true };
  assert.deepEqual(
    voucherGaps(
      caseWithReceipt({
        ...full,
        items: [
          { description: 'ค่าอาหารว่าง', amount: '1,000' },
          { description: 'ภาษีมูลค่าเพิ่ม 7%', amount: '70' },
        ],
      }),
    ),
    [],
  );
  const short = voucherGaps(caseWithReceipt({ ...full, items: [{ description: 'ค่าอาหารว่าง', amount: '1,000' }] }));
  assert.deepEqual(short, [{ code: 'total-mismatch', voucher: 100000, receipts: 107000, count: 1 }]);
  const unreadable = voucherGaps(caseWithReceipt({ ...full, items: [{ description: 'ค่าอาหารว่าง', amount: 'หนึ่งพัน' }] }));
  assert.deepEqual(unreadable, [{ code: 'item', index: 0 }]);
});
