import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument, PDFName, PDFDict } from 'pdf-lib';
import JSZip from 'jszip';
import { Store } from '../electron/store';
import { ReceiptPackets, receiptSourceToken, mergePacketPdf, loadPacketPdf } from '../electron/receipt-packets';
import { receiptVoucherDocx, receiptVoucherHtml, receiptPacketCoverHtml, packetIndex } from '../electron/receipt-voucher';
import { documentPrintFontCss } from '../electron/document-fonts';
import {
  blankReceiptVoucher,
  createReceiptPacket,
  editReceiptPacket,
  moneySatang,
  voucherTotal,
  thaiBahtWords,
  packetAssessment,
  packetCategoryConflicts,
  packetCategoryTotals,
  parseExpenseCode,
  PACKET_LIMITS,
  type ReceiptPacket,
} from '../src/receipt-packet';
import { classifyFromText, parseDocumentType } from '../src/receipt-compliance';
import { receiptAssessment } from '../src/receipt-workflow';

const id = '11111111-1111-4111-8111-111111111111';
const now = '2026-10-27T00:00:00Z';
async function pdfBytes(widths = [301, 302, 303]) {
  const pdf = await PDFDocument.create();
  for (const width of widths) pdf.addPage([width, 500]);
  return Buffer.from(await pdf.save());
}
async function fixture(action: (packets: ReceiptPackets, root: string, store: Store) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'step-packet-unit-'));
  const store = new Store(join(root, 'workspace.sqlite'));
  try {
    await action(new ReceiptPackets(store, join(root, 'sources'), () => now), root, store);
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
}

test('FM-AF-014 and disbursement vouchers are distinct, including legacy persisted readings', () => {
  assert.equal(classifyFromText('ใบสำคัญรับเงิน FM-AF-014'), 'receipt_voucher');
  assert.equal(classifyFromText('ใบสำคัญจ่าย Payment Voucher'), 'disbursement_voucher');
  assert.equal(parseDocumentType('payment_voucher'), 'receipt_voucher');
  const assessment = receiptAssessment({ type: 'disbursement_voucher', values: {}, items: [], hasRuleWarnings: false, checked: true });
  assert.equal(assessment.status, 'needs-document');
  assert.equal(assessment.paymentApproved, false);
});

test('satang arithmetic and Thai words do not round or silently accept malformed amounts', () => {
  for (const invalid of ['1,00', '1e3', '-2', '0.001', 'Infinity', '100บาท', '', '1,234,56'])
    assert.equal(moneySatang(invalid), null, invalid);
  assert.equal(moneySatang('๑,๒๓๔.๕๐'), 123450);
  const voucher = blankReceiptVoucher();
  voucher.items = [
    { description: 'Synthetic item A', amount: '0.10' },
    { description: 'Synthetic item B', amount: '0.20' },
  ];
  assert.equal(voucherTotal(voucher), 30);
  assert.equal(thaiBahtWords(30), 'สามสิบสตางค์');
  assert.equal(thaiBahtWords(0), 'ศูนย์บาทถ้วน');
  assert.equal(thaiBahtWords(2101), 'ยี่สิบเอ็ดบาทหนึ่งสตางค์');
  assert.equal(thaiBahtWords(10100), 'หนึ่งร้อยเอ็ดบาทถ้วน');
  assert.equal(thaiBahtWords(100000100), 'หนึ่งล้านเอ็ดบาทถ้วน');
  voucher.items.push({ description: 'Missing amount', amount: '' });
  assert.equal(voucherTotal(voucher), null);
});

test('editing clears source comparison and renderer payloads cannot invent source metadata or approval', () => {
  const packet = createReceiptPacket(id, now);
  packet.voucher.checked = true;
  packet.documents = [
    {
      id,
      name: 'original.pdf',
      extension: 'pdf',
      sha256: 'a'.repeat(64),
      bytes: 10,
      pages: [{ number: 1, kind: 'receipt', checked: true, included: true }],
    },
  ];
  const input = structuredClone(packet);
  input.voucher.recipient = 'Synthetic recipient';
  input.documents[0].name = 'forged.pdf';
  input.documents[0].sha256 = 'b'.repeat(64);
  input.documents[0].pages[0].kind = 'transfer_slip';
  (input as any).paymentApproved = true;
  const next = editReceiptPacket(packet, input, now);
  assert.equal(next.voucher.checked, false);
  assert.equal(next.documents[0].pages[0].checked, false);
  assert.equal(next.documents[0].name, 'original.pdf');
  assert.equal(next.documents[0].sha256, 'a'.repeat(64));
  assert.equal(next.paymentApproved, false);
  input.documents[0].pages[0].number = 2;
  assert.throws(() => editReceiptPacket(packet, input, now), /INVALID_INPUT/);
  assert.throws(() => editReceiptPacket(next, packet, now), /PACKET_CONFLICT/);
  assert.equal(packetAssessment(next).policyVerified, false);
});

test('snapshots survive original edits and restart, reject duplicates, path injection and overwriting originals', async () =>
  fixture(async (packets, root, store) => {
    const bytes = await pdfBytes(),
      original = join(root, 'original.pdf');
    await writeFile(original, bytes);
    let packet = packets.create();
    packet = await packets.add(packet.id, packet.revision, [{ name: 'original.pdf', extension: 'pdf', bytes, originalPath: original }]);
    const source = packet.documents[0];
    const restarted = new ReceiptPackets(store, join(root, 'sources'));
    assert.equal(restarted.get(packet.id).documents[0].pages.length, 3);
    await assert.rejects(
      packets.add(packet.id, packet.revision, [{ name: 'renamed.pdf', extension: 'pdf', bytes }]),
      /PACKET_DUPLICATE_SOURCE/,
    );
    await assert.rejects(packets.assertDestination(packet, original), /PACKET_EXPORT_SOURCE/);
    await assert.rejects(packets.assertDestination(packet, packets.path(packet.id, source.id)), /PACKET_EXPORT_SOURCE/);
    assert.throws(() => packets.get('../elsewhere'), /INVALID_INPUT/);
    await writeFile(original, 'changed original');
    assert.deepEqual(await packets.sourceBytes(packet, source), bytes);
    await writeFile(packets.path(packet.id, source.id), 'tampered snapshot');
    await assert.rejects(packets.sourceBytes(packet, source), /PACKET_SOURCE_CHANGED/);
  }));

test('checked OCR reuse binds to snapshot content and preserves manual voucher data', async () =>
  fixture(async packets => {
    const bytes = await pdfBytes(),
      token = receiptSourceToken(bytes);
    let packet = packets.create();
    const review = {
      sourceToken: token,
      checked: true,
      recipient: 'Synthetic payee',
      date: '27/10/2569',
      description: 'Synthetic expense',
      total: '100.25',
      kind: 'receipt' as const,
    };
    await assert.rejects(
      packets.add(packet.id, packet.revision, [{ name: 'test.pdf', extension: 'pdf', bytes }], { ...review, sourceToken: 'wrong' }),
      /PACKET_REVIEW_STALE/,
    );
    packet.voucher.recipient = 'Manual payee';
    packet = packets.save(packet);
    packet = await packets.add(packet.id, packet.revision, [{ name: 'test.pdf', extension: 'pdf', bytes }], review);
    assert.equal(packet.voucher.recipient, 'Manual payee');
    assert.equal(packet.voucher.items[0].amount, '', 'a receipt for another recipient does not prefill the manual payee’s voucher');
    assert.equal(packet.voucher.date, '');
    assert.equal(packet.voucher.checked, false);
    assert.equal(packet.documents[0].pages[0].checked, false);
    assert.equal(packet.documents[0].reviewedReceipt?.values.total, '100.25');
    assert.equal(packet.documents[0].sha256, token);
  }));

test('later checked receipts for the same payee fill an empty address and append reconciled items once', async () =>
  fixture(async packets => {
    let packet = packets.create();
    const review = (bytes: Uint8Array, total: string, description: string) => ({
      sourceToken: receiptSourceToken(bytes),
      checked: true,
      recipient: 'Synthetic shop',
      date: '27/10/2569',
      description,
      total,
      kind: 'receipt' as const,
    });
    const first = await pdfBytes([401]);
    packet = await packets.add(
      packet.id,
      packet.revision,
      [{ name: 'first.pdf', extension: 'pdf', bytes: first }],
      review(first, '100.25', 'Original item'),
    );
    const edited = packets.save({
      ...packet,
      voucher: { ...packet.voucher, items: [{ description: 'Manually edited first item', amount: '100.25' }] },
    });
    const second = await pdfBytes([402]);
    const source = { name: 'second.pdf', extension: 'pdf', bytes: second };
    const secondReview = {
      ...review(second, '30.30 THB', 'Second receipt'),
      merchantAddress: 'Synthetic seller address',
      items: [
        { description: 'Second item A', amount: 'THB 10.10' },
        { description: 'Second item B', amount: '20.20' },
      ],
    };
    packet = await packets.add(edited.id, edited.revision, [source], secondReview);
    assert.equal(packet.voucher.address, 'Synthetic seller address');
    assert.deepEqual(packet.voucher.items, [
      { description: 'Manually edited first item', amount: '100.25' },
      { description: 'Second item A', amount: '10.10' },
      { description: 'Second item B', amount: '20.20' },
    ]);
    assert.equal(voucherTotal(packet.voucher), 13_055);
    assert.equal(packet.voucher.checked, false);
    packet = await packets.add(packet.id, packet.revision, [source], secondReview);
    assert.equal(packet.voucher.items.length, 3, 'rechecking the same bytes does not double count');
    const other = await pdfBytes([403]);
    packet = await packets.add(packet.id, packet.revision, [{ name: 'other.pdf', extension: 'pdf', bytes: other }], {
      ...review(other, '40', 'Different payee'),
      recipient: 'Another shop',
      merchantAddress: 'Different synthetic address',
    });
    assert.equal(packet.voucher.items.length, 3, 'one voucher does not claim payment to different payees');
    assert.equal(packet.voucher.address, 'Synthetic seller address');
    assert.equal(packet.documents.at(-1)?.reviewedReceipt?.values.merchantAddress, 'Different synthetic address');
  }));

test('a receipt checked after its file was added links to that file, and duplicates in a batch are skipped', async () =>
  fixture(async packets => {
    const receipt = await pdfBytes([401]),
      attendance = await pdfBytes([402, 403]),
      token = receiptSourceToken(receipt);
    let packet = packets.create();
    let added = await packets.addNew(packet.id, packet.revision, [
      { name: 'ใบเสร็จน้ำดื่ม.pdf', extension: 'pdf', bytes: receipt },
      { name: 'FM-AF-015.pdf', extension: 'pdf', bytes: attendance },
      { name: 'ใบเสร็จน้ำดื่ม สำเนา.pdf', extension: 'pdf', bytes: receipt },
    ]);
    assert.deepEqual(added.skipped, ['ใบเสร็จน้ำดื่ม สำเนา.pdf']);
    assert.equal(added.packet.documents.length, 2);
    await assert.rejects(
      packets.addNew(added.packet.id, added.packet.revision, [{ name: 'again.pdf', extension: 'pdf', bytes: attendance }]),
      /PACKET_DUPLICATE_SOURCE/,
    );
    packet = added.packet;
    const review = {
      sourceToken: token,
      checked: true,
      recipient: 'Synthetic shop',
      date: '20/11/2569',
      description: 'ค่าน้ำดื่ม',
      total: '107.00',
      kind: 'receipt' as const,
      category: 'B' as const,
      code: 'B10',
    };
    await assert.rejects(
      packets.add(packet.id, packet.revision, [{ name: 'x.pdf', extension: 'pdf', bytes: receipt }], {
        ...review,
        checked: false as never,
      }),
      /PACKET_REVIEW_STALE/,
    );
    const linked = await packets.add(packet.id, packet.revision, [{ name: 'checked.pdf', extension: 'pdf', bytes: receipt }], review);
    assert.equal(linked.documents.length, 2, 'no second copy of the same file');
    assert.equal(linked.documents[0].name, 'ใบเสร็จน้ำดื่ม.pdf');
    assert.equal(linked.documents[0].reviewedReceipt?.values.total, '107.00');
    assert.equal(linked.documents[0].reviewedReceipt?.code, 'B10');
    assert.equal(linked.documents[0].pages[0].kind, 'receipt');
    assert.equal(linked.guidance.category, 'B');
    assert.equal(linked.voucher.items[0].amount, '107.00');
    assert.equal(linked.revision, packet.revision + 1);
    assert.deepEqual(packets.get(packet.id).documents[0].reviewedReceipt?.values.total, '107.00');
    assert.deepEqual(
      packetCategoryTotals(linked).map(total => [total.key, total.total]),
      [['B10', 10_700]],
    );
  }));

test('failed batch imports and concurrent edits leave no half-imported source set', async () =>
  fixture(async (packets, root) => {
    const packet = packets.create(),
      bytes = await pdfBytes();
    await assert.rejects(
      packets.add(packet.id, packet.revision, [
        { name: 'good.pdf', extension: 'pdf', bytes },
        { name: 'bad.pdf', extension: 'pdf', bytes: Buffer.from('bad PDF') },
      ]),
      /PACKET_PDF_UNREADABLE/,
    );
    assert.equal(packets.get(packet.id).documents.length, 0);
    const adding = packets.add(packet.id, packet.revision, [{ name: 'pending.pdf', extension: 'pdf', bytes }]);
    packets.save({ ...packet, title: 'Concurrent edit' });
    await assert.rejects(adding, /PACKET_CONFLICT/);
    assert.equal(packets.get(packet.id).title, 'Concurrent edit');
    const entries = await readdir(join(root, 'sources', packet.id));
    assert.deepEqual(entries, []);
  }));

test('packet PDFs allow the documented page limit and reject the next page with the matching error', async () => {
  const widths = Array.from({ length: PACKET_LIMITS.pages }, () => 320);
  assert.equal((await loadPacketPdf(await pdfBytes(widths))).getPageCount(), PACKET_LIMITS.pages);
  await assert.rejects(loadPacketPdf(await pdfBytes([...widths, 320])), /PACKET_PAGE_LIMIT/);
});

test('PDF assembly retains selected page order and visible annotations without executable actions', async () => {
  const original = await PDFDocument.create();
  for (const width of [301, 302, 303]) original.addPage([width, 500]);
  const action = original.context.obj({ Type: 'Action', S: 'JavaScript', JS: 'app.alert("synthetic")' });
  original.getPages()[0].node.set(PDFName.of('AA'), original.context.obj({ O: action }));
  original
    .getPages()[0]
    .node.set(
      PDFName.of('Annots'),
      original.context.obj([{ Type: 'Annot', Subtype: 'Stamp', Rect: [0, 0, 30, 30], A: action, Contents: 'Synthetic review stamp' }]),
    );
  const bytes = await original.save();
  const source = {
    id,
    name: 'mixed.pdf',
    extension: 'pdf' as const,
    sha256: receiptSourceToken(bytes),
    bytes: bytes.length,
    pages: [1, 2, 3].map(number => ({ number, included: number !== 2, checked: false, kind: 'receipt' as const })),
  };
  const merged = await PDFDocument.load(await mergePacketPdf(await pdfBytes([595]), await pdfBytes([400]), [{ source, bytes }]));
  assert.deepEqual(
    merged.getPages().map(page => page.getWidth()),
    [595, 400, 301, 303],
  );
  assert.equal(merged.getPage(2).node.has(PDFName.of('AA')), false);
  const annotations = merged.getPage(2).node.Annots()!;
  const stamp = merged.context.lookup(annotations.get(0)) as PDFDict;
  assert.equal(stamp.has(PDFName.of('A')), false);
  assert.equal(stamp.get(PDFName.of('Subtype'))?.toString(), '/Stamp');
  const packet = createReceiptPacket(id, now);
  packet.documents = [source];
  assert.equal(packetIndex(packet, 1, 1)[0].outputPages, '3–4');
});

test('native Word template is editable, embeds pinned Thai faces, leaves signatures blank and escapes PDF content', async () => {
  const voucher = blankReceiptVoucher();
  const bytes = await receiptVoucherDocx(voucher),
    zip = await JSZip.loadAsync(bytes);
  const xml = await zip.file('word/document.xml')!.async('string');
  const footer = await zip.file('word/footer1.xml')!.async('string');
  assert.match(xml, /ใบสำคัญรับเงิน/);
  assert.match(xml, /w:tblHeader/);
  assert.match(xml, /w:cantSplit/);
  assert.match(xml, /w:val="Title"/);
  assert.match(xml, /th-TH/);
  assert.match(footer, /FM-AF-014 V.02/);
  assert.equal(Object.keys(zip.files).filter(name => name.startsWith('word/fonts/') && name.endsWith('.odttf')).length, 4);
  assert.equal(
    Object.keys(zip.files).some(name => name.startsWith('word/media/')),
    false,
  );
  voucher.recipient = '<img src="https://example.test/private">';
  const printable = receiptVoucherHtml(voucher, await documentPrintFontCss());
  assert.ok(!printable.includes('<img'));
  assert.match(printable, /&lt;img/);
  assert.match(printable, /default-src 'none'/);
  const packet = createReceiptPacket(id, now);
  packet.title = '<script>private</script>';
  assert.ok(!receiptPacketCoverHtml(packet, 1, 0, '').includes('<script>'));
});

test('the receipt check category travels into the packet and fills only an unset packet category', async () =>
  fixture(async packets => {
    const first = await pdfBytes([310]),
      second = await pdfBytes([320]);
    let packet = packets.create();
    const review = (bytes: Buffer, category: 'B' | 'BV', code: string) => ({
      sourceToken: receiptSourceToken(bytes),
      checked: true,
      recipient: 'Synthetic payee',
      date: '27/10/2569',
      description: 'Synthetic expense',
      total: '6,000.00',
      kind: 'receipt' as const,
      category,
      code,
    });
    packet = await packets.add(packet.id, packet.revision, [{ name: 'a.pdf', extension: 'pdf', bytes: first }], review(first, 'B', 'B10'));
    assert.equal(packet.guidance.category, 'B');
    assert.equal(packet.documents[0].reviewedReceipt?.category, 'B');
    assert.equal(packet.documents[0].reviewedReceipt?.code, 'B10');
    packet = await packets.add(packet.id, packet.revision, [{ name: 'b.pdf', extension: 'pdf', bytes: second }], {
      ...review(second, 'BV', '<script>'),
    });
    assert.equal(packet.guidance.category, 'B');
    assert.equal(packet.documents[1].reviewedReceipt?.code, '');
    assert.deepEqual(
      packetCategoryConflicts(packet).map(item => [item.name, item.category]),
      [['b.pdf', 'BV']],
    );
  }));

test('the 10,000 baht cap sums every receipt in one sub-category, not each receipt alone', () => {
  const packet: ReceiptPacket = createReceiptPacket(id, now);
  packet.guidance.category = 'B';
  const source = (n: number, total: string, code: string, kind = 'receipt', category?: 'B' | 'BV' | 'unsure') => ({
    id: `00000000-0000-4000-8000-00000000000${n}`,
    name: `r${n}.pdf`,
    extension: 'pdf' as const,
    sha256: String(n),
    bytes: 1,
    reviewedReceipt: {
      comparedAt: now,
      values: { recipient: 'Synthetic', date: '27/10/2569', description: 'Synthetic', total },
      category,
      code,
    },
    pages: [{ number: 1, kind: kind as never, included: true, checked: true }],
  });
  packet.documents = [
    source(1, '6,000.00', 'B10'),
    source(2, '4,500.50', 'B10'),
    source(3, '9,000', 'B10', 'invoice_or_quotation'),
    source(4, '3,000', 'B9.2'),
    source(5, '2,000', 'B9.1'),
    source(6, '12,000', ''),
    source(7, 'unreadable', 'B10'),
    source(8, '11,000', 'BV1', 'receipt', 'BV'),
  ];
  const totals = Object.fromEntries(packetCategoryTotals(packet).map(total => [total.key, total]));
  assert.deepEqual(Object.keys(totals), ['B?', 'B9', 'B10', 'BV']);
  assert.equal(totals.B10.total, 1_050_050);
  assert.equal(totals.B10.receipts, 2);
  assert.equal(totals.B10.unreadable, 1);
  assert.equal(totals.B10.status, 'over');
  assert.equal(totals.B9.total, 500_000);
  assert.equal(totals.B9.status, 'within');
  // Without a sub-category, or for BV (per driver), the sum is a prompt to check, not a finding.
  assert.equal(totals['B?'].status, 'check');
  assert.equal(totals.BV.status, 'check');
  packet.guidance.category = 'other';
  packet.documents = [source(1, '20,000', '')];
  assert.deepEqual(packetCategoryTotals(packet), []);
  // With no category on the receipts or the packet the sum still shows, marked as not yet compared with a cap.
  packet.guidance.category = 'unsure';
  packet.documents = [source(1, '107.00', '', 'receipt', 'unsure'), source(2, '9,950.00', '', 'receipt', 'unsure')];
  const unset = packetCategoryTotals(packet);
  assert.deepEqual(
    unset.map(total => [total.key, total.receipts, total.total, total.status]),
    [['unsure', 2, 1_005_700, 'unset']],
  );
  assert.match(receiptPacketCoverHtml(packet, 1, 0, ''), /ยังไม่ระบุหมวด — 2 ใบ 10,057.00 บาท \(ยังไม่ได้เทียบเพดาน\)/);
  assert.match(
    receiptPacketCoverHtml({ ...packet, documents: [source(1, '20,000', 'B10', 'receipt', 'B')] }, 1, 0, ''),
    /เกินเพดาน 10,000/,
  );
});

test('deleting a case removes it and its app-owned file copies, never the original the person picked', async () =>
  fixture(async (packets, root, store) => {
    const bytes = await pdfBytes(),
      original = join(root, 'original.pdf');
    await writeFile(original, bytes);
    let packet = packets.create();
    let other = packets.create();
    packet = await packets.add(packet.id, packet.revision, [{ name: 'original.pdf', extension: 'pdf', bytes, originalPath: original }]);
    other = await packets.add(other.id, other.revision, [{ name: 'original.pdf', extension: 'pdf', bytes, originalPath: original }]);
    const copy = packets.path(packet.id, packet.documents[0].id);
    assert.equal(store.get('receipt-packet-origin', packet.documents[0].id), original);
    const extra = await pdfBytes([555]);
    const importing = assert.rejects(
      packets.add(packet.id, packet.revision, [{ name: 'new.pdf', extension: 'pdf', bytes: extra, originalPath: original }]),
      /PACKET_NOT_FOUND/,
    );
    const deleting = packets.delete(packet.id);
    assert.throws(() => packets.save({ ...packet, title: 'Stale autosave' }), /PACKET_NOT_FOUND/);
    assert.equal(await deleting, true);
    await importing;
    assert.throws(() => packets.get(packet.id), /PACKET_NOT_FOUND/);
    assert.equal(store.get('receipt-packet-origin', packet.documents[0].id), undefined);
    assert.equal(store.get('receipt-packet-origin', other.documents[0].id), original);
    assert.deepEqual(
      packets.list().map(item => item.id),
      [other.id],
    );
    await assert.rejects(readFile(copy), /ENOENT/);
    await assert.rejects(readdir(join(root, 'sources', packet.id)), /ENOENT/);
    assert.deepEqual(await readFile(original), bytes);
    await assert.rejects(packets.delete(packet.id), /PACKET_NOT_FOUND/);
    await assert.rejects(packets.delete('../elsewhere'), /INVALID_INPUT/);
  }));

test('category A codes pass validation and A19 enforces the 50,000 baht limit while other A codes have no 10,000 cap', () => {
  for (const valid of ['A1', 'A9.1', 'A14', 'A19']) assert.equal(parseExpenseCode(valid), valid);
  for (const invalid of ['A0', 'A10', 'A20']) assert.equal(parseExpenseCode(invalid), '');

  const packet: ReceiptPacket = createReceiptPacket(id, now);
  packet.guidance.category = 'A';
  const makeDoc = (n: number, total: string, code: string) => ({
    id: `00000000-0000-4000-8000-00000000000${n}`,
    name: `a${n}.pdf`,
    extension: 'pdf' as const,
    sha256: String(n),
    bytes: 1,
    reviewedReceipt: {
      comparedAt: now,
      values: { recipient: 'Synthetic', date: '27/10/2569', description: 'Synthetic', total },
      category: 'A' as const,
      code,
    },
    pages: [{ number: 1, kind: 'receipt' as const, included: true, checked: true }],
  });
  packet.documents = [makeDoc(1, '24,000.00', 'A7'), makeDoc(2, '55,000.00', 'A19')];
  const totals = Object.fromEntries(packetCategoryTotals(packet).map(total => [total.key, total]));
  assert.equal(totals.A7.status, 'category-a');
  assert.equal(totals.A19.status, 'over-a19');
  const cover = receiptPacketCoverHtml(packet, 1, 0, '');
  assert.match(cover, /หมวด A ผ่านเงินยืมได้/);
  assert.match(cover, /เกินเพดานหมวด A19 50,000 บาท/);
});
