import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { Store } from '../electron/store';
import { ReceiptPackets } from '../electron/receipt-packets';
import { receiptPacketCoverHtml } from '../electron/receipt-voucher';
import {
  blankEvidenceGuidance,
  evidenceAiPrompt,
  evidenceChecklist,
  inferActivity,
  storedEvidenceGuidance,
  suggestEvidenceKind,
  suggestPacketKind,
} from '../src/afp-evidence';
import { createReceiptPacket, editReceiptPacket, packetAssessment } from '../src/receipt-packet';
import { setLanguage, t, loadEnglish } from '../src/i18n';

// The English dictionary loads on demand in the app; load it once before tests switch language.
before(() => loadEnglish());

const now = '2026-10-28T00:00:00Z';
const id = '11111111-1111-4111-8111-111111111111';
const sourceId = '22222222-2222-4222-8222-222222222222';
const extraId = '33333333-3333-4333-8333-333333333333';
const base = () => createReceiptPacket(id, now);

test('activity suggestions remain editable, preserve ambiguity and never infer a finance category', () => {
  const packet = base();
  packet.title = 'จัดอบรมเชิงปฏิบัติการโดยวิทยากร';
  assert.equal(inferActivity(packet).activity, 'training');
  assert.equal(inferActivity(packet).speaker, true);
  packet.title = 'จัดกิจกรรมอบรมโดยวิทยากร';
  assert.equal(inferActivity(packet).activity, 'training');
  let list = evidenceChecklist(packet);
  assert.deepEqual(
    list.map(item => item.id),
    ['attendance', 'cv', 'privacy', 'certificate'],
  );
  assert.equal(list.find(item => item.id === 'attendance')?.source, 'qp-af-003');
  assert.equal(list.find(item => item.id === 'cv')?.source, 'need-source');
  assert.ok(!list.some(item => item.source === 'afp-circular'));
  packet.title = 'อบรมและประชุม';
  assert.equal(inferActivity(packet).activity, null);
  assert.deepEqual(inferActivity(packet).candidates, ['training', 'meeting']);
  packet.guidance.activity = 'meeting';
  packet.guidance.speaker = 'no';
  assert.equal(inferActivity(packet).activity, 'meeting');
  assert.equal(inferActivity(packet).speaker, false);
  list = evidenceChecklist(packet);
  assert.ok(!list.some(item => item.id === 'cv'));
});

test('AFP category B items apply only to the explicitly chosen scenario, with alternatives left visible', () => {
  const packet = base();
  packet.title = 'ประชุม';
  packet.guidance.finance = 'b_advance';
  assert.deepEqual(
    evidenceChecklist(packet)
      .filter(item => item.source === 'afp-circular')
      .map(item => item.id),
    ['loan', 'request', 'proposal'],
  );
  packet.guidance.finance = 'b_clearance';
  const list = evidenceChecklist(packet).filter(item => item.source === 'afp-circular');
  assert.deepEqual(
    list.map(item => item.id),
    ['request', 'receipt', 'recipient', 'approval'],
  );
  assert.deepEqual(list.find(item => item.id === 'recipient')?.kinds, ['id_copy', 'employee_certificate', 'executive_certificate']);
  assert.equal(packetAssessment(packet).policyVerified, false);
  assert.equal(packetAssessment(packet).paymentApproved, false);
});

test('a filename is only a hint; classification, selected pages and human review determine the evidence state', () => {
  const packet = base();
  packet.title = 'อบรม';
  packet.documents = [
    {
      id: sourceId,
      name: 'FM-AF-015.pdf',
      extension: 'pdf',
      bytes: 30,
      sha256: 'a'.repeat(64),
      pages: [{ number: 1, kind: 'other', included: true, checked: false }],
    },
  ];
  const status = () => evidenceChecklist(packet).find(item => item.id === 'attendance')?.status;
  assert.equal(status(), 'suggested');
  assert.equal(suggestEvidenceKind('FM-AF-015-FM-AF-035.pdf'), null);
  // Payment documents are suggested from the name too; a mixed name suggests nothing.
  assert.equal(suggestPacketKind('ใบเสร็จน้ำดื่ม-1.pdf'), 'receipt');
  assert.equal(suggestPacketKind('ใบเสร็จรับเงิน/ใบกำกับภาษี ร้านป้าย.pdf'), 'tax_invoice');
  assert.equal(suggestPacketKind('abbreviated-tax-invoice.pdf'), 'abbreviated_tax_invoice');
  assert.equal(suggestPacketKind('tax_invoice.pdf'), 'tax_invoice');
  assert.equal(suggestPacketKind('supplier_invoice.pdf'), 'invoice_or_quotation');
  assert.equal(suggestPacketKind('ใบแจ้งหนี้ร้านป้าย.pdf'), 'invoice_or_quotation');
  assert.equal(suggestPacketKind('สลิปโอนเงิน.jpg'), 'transfer_slip');
  assert.equal(suggestPacketKind('FM-AF-015 ใบเซ็นชื่อประชุม.pdf'), 'attendance');
  assert.equal(suggestPacketKind('ใบเสร็จและใบเซ็นชื่อ.pdf'), null);
  assert.equal(suggestPacketKind('scan001.pdf'), null);
  packet.documents[0].pages[0].kind = 'attendance';
  assert.equal(status(), 'unchecked');
  packet.documents[0].pages[0].checked = true;
  assert.equal(status(), 'checked');
  packet.documents[0].pages[0].included = false;
  assert.equal(status(), 'missing');
});

test('included tax invoices can match the payment evidence without satisfying other evidence requirements', () => {
  const packet = base();
  packet.documents = [
    {
      id: sourceId,
      name: 'tax_invoice.pdf',
      extension: 'pdf',
      bytes: 30,
      sha256: 'a'.repeat(64),
      pages: [{ number: 1, kind: 'other', included: true, checked: false }],
    },
  ];
  const [page] = packet.documents[0].pages;
  const checklist = () => Object.fromEntries(evidenceChecklist(packet).map(item => [item.id, item.status]));
  for (const finance of ['b_clearance', 'reserve_claim'] as const) {
    packet.guidance.finance = finance;
    page.kind = 'other';
    page.checked = false;
    assert.equal(checklist().receipt, 'suggested');
    page.kind = 'tax_invoice';
    assert.equal(checklist().receipt, 'unchecked');
    page.checked = true;
    assert.equal(checklist().receipt, 'checked');
    page.kind = 'abbreviated_tax_invoice';
    assert.equal(checklist().receipt, 'checked');
    assert.equal(checklist().recipient, 'missing');
    page.kind = 'transfer_slip';
    assert.equal(checklist().receipt, 'missing');
    page.kind = 'invoice_or_quotation';
    assert.equal(checklist().receipt, 'missing');
  }
});

test('the AI handoff contains only fixed categories and states, never case text, filenames, custom labels or receipt data', () => {
  const packet = base();
  packet.title = 'อบรมชื่อทดสอบ PERSON_SECRET 1234567890123';
  packet.project = 'PROJECT_SECRET';
  packet.purpose = 'ชื่อบุคคล PURPOSE_SECRET';
  packet.voucher.recipient = 'RECIPIENT_SECRET';
  packet.guidance.extra = [{ id: extraId, label: 'EXTRA_SECRET', sourceId }];
  packet.documents = [
    {
      id: sourceId,
      name: 'FM-AF-015_FILENAME_SECRET.pdf',
      extension: 'pdf',
      bytes: 10,
      sha256: 'a'.repeat(64),
      pages: [{ number: 1, kind: 'other', included: true, checked: false }],
    },
  ];
  const prompt = evidenceAiPrompt(packet);
  assert.match(prompt, /อบรม \/ workshop/);
  for (const secret of [
    'PERSON_SECRET',
    '1234567890123',
    'PROJECT_SECRET',
    'PURPOSE_SECRET',
    'RECIPIENT_SECRET',
    'EXTRA_SECRET',
    'FILENAME_SECRET',
  ])
    assert.ok(!prompt.includes(secret), secret);
  assert.match(prompt, /ชื่อไฟล์ชวนให้ตรวจ ยังไม่ยืนยัน/);
});

test('English handoff translates the selected finance scenario and preserves reviewed optional context', () => {
  const packet = base();
  packet.title = 'อบรม';
  packet.guidance.finance = 'b_clearance';
  packet.guidance.category = 'B';
  packet.guidance.speaker = 'no';
  setLanguage('en');
  try {
    const prompt = evidenceAiPrompt(packet, t, 'One-day workshop with meals');
    assert.match(prompt, /Advance settlement/);
    assert.match(prompt, /Expense category: /);
    assert.match(prompt, /the employee selected no \/ not relevant/);
    assert.match(prompt, /One-day workshop with meals/);
    assert.doesNotMatch(prompt, /[\u0e00-\u0e7f]/);
  } finally {
    setLanguage('th');
  }
});

test('legacy packets migrate additively; custom items persist and losing a linked source clears only that link', async () => {
  const root = await mkdtemp(join(tmpdir(), 'step-afp-evidence-'));
  const store = new Store(join(root, 'workspace.sqlite'));
  try {
    const packets = new ReceiptPackets(store, join(root, 'sources'), () => now);
    const legacy = base();
    delete (legacy as Partial<typeof legacy>).guidance;
    store.put('receipt-packet', id, legacy);
    let packet = packets.get(id);
    assert.deepEqual(packet.guidance, blankEvidenceGuidance());
    const pdf = await PDFDocument.create();
    pdf.addPage();
    packet = await packets.add(id, packet.revision, [{ name: 'example.pdf', extension: 'pdf', bytes: Buffer.from(await pdf.save()) }]);
    const addedId = packet.documents[0].id;
    packet.guidance = {
      ...packet.guidance,
      activity: 'training',
      extra: [{ id: extraId, label: 'เอกสารประกอบที่ผู้ใช้กำหนด', sourceId: addedId }],
    };
    packet = packets.save(packet);
    assert.equal(packets.get(id).guidance.extra[0].sourceId, addedId);
    const malformed = structuredClone(packet);
    malformed.guidance.finance = 'b_clearance_invented' as typeof malformed.guidance.finance;
    assert.throws(() => packets.save(malformed), /INVALID_INPUT/);
    packet = await packets.remove(id, packet.revision, addedId);
    assert.equal(packet.guidance.extra[0].label, 'เอกสารประกอบที่ผู้ใช้กำหนด');
    assert.equal(packet.guidance.extra[0].sourceId, '');
    assert.equal(packets.get(id).paymentApproved, false);
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('changing activity context invalidates voucher comparison and PDF summary escapes custom labels', () => {
  const packet = base();
  packet.disbursement.checked = true;
  const input = structuredClone(packet);
  input.guidance.activity = 'training';
  input.guidance.extra = [{ id: extraId, label: '<script>synthetic</script>', sourceId: '' }];
  const result = editReceiptPacket(packet, input, now);
  assert.equal(result.disbursement.checked, false);
  const cover = receiptPacketCoverHtml(result, 1, 0, '');
  assert.match(cover, /รายการตรวจตามบริบท/);
  assert.match(cover, /FM-AF-015/);
  assert.ok(!cover.includes('<script>synthetic</script>'));
  assert.match(cover, /&lt;script&gt;synthetic&lt;\/script&gt;/);
});

test('changing selected evidence or its review state invalidates a previous disbursement comparison', () => {
  const packet = base();
  packet.disbursement.checked = true;
  packet.documents = [
    {
      id: sourceId,
      name: 'evidence.pdf',
      extension: 'pdf',
      bytes: 10,
      sha256: 'a'.repeat(64),
      pages: [{ number: 1, kind: 'attendance', included: true, checked: true }],
    },
  ];
  const input = structuredClone(packet);
  input.documents[0].pages[0].included = false;
  assert.equal(editReceiptPacket(packet, input, now).disbursement.checked, false);
  input.documents[0].pages[0].included = true;
  input.documents[0].pages[0].checked = false;
  assert.equal(editReceiptPacket(packet, input, now).disbursement.checked, false);
});

test('paying with my own money follows QP-AF-003 section 4.3 and never asks for a loan agreement', () => {
  const packet = base();
  packet.guidance.finance = 'reserve_approval';
  let list = evidenceChecklist(packet);
  assert.deepEqual(
    list.map(item => item.id),
    ['request', 'proposal'],
  );
  assert.ok(list.every(item => item.source === 'qp-af-003-reserve'));
  packet.guidance.finance = 'reserve_claim';
  packet.guidance.category = 'B';
  list = evidenceChecklist(packet);
  assert.deepEqual(
    list.map(item => item.id),
    ['request', 'proposal', 'receipt', 'recipient', 'approval'],
  );
  assert.ok(!list.some(item => item.id === 'loan' || item.kinds.includes('loan_agreement')));
  assert.match(list.find(item => item.id === 'approval')!.reason, /3 วันทำการ/);
  packet.guidance.category = 'emergency';
  assert.match(evidenceChecklist(packet).find(item => item.id === 'approval')!.reason, /5 วันทำการ/);
  packet.guidance.category = 'other';
  assert.ok(!evidenceChecklist(packet).some(item => item.id === 'approval'));
  assert.match(receiptPacketCoverHtml(packet, 1, 0, ''), /QP-AF-003 ข้อ 4\.3/);
});

test('packets saved before the category existed read their หมวด B finance choice as category B', () => {
  assert.deepEqual(storedEvidenceGuidance(undefined), blankEvidenceGuidance());
  const legacy = { activity: 'auto', finance: 'b_clearance', speaker: 'auto', extra: [] } as never;
  assert.equal(storedEvidenceGuidance(legacy).category, 'B');
  assert.equal(storedEvidenceGuidance({ ...blankEvidenceGuidance(), finance: 'reserve_claim' }).category, 'unsure');
  assert.equal(storedEvidenceGuidance({ ...blankEvidenceGuidance(), category: 'nonsense' as never }).category, 'unsure');
  const packet = base();
  const input = structuredClone(packet);
  input.guidance.category = 'BV';
  assert.equal(editReceiptPacket(packet, input, now).guidance.category, 'BV');
  input.guidance.category = 'A';
  assert.equal(editReceiptPacket(packet, input, now).guidance.category, 'A');
  input.guidance.category = 'C' as never;
  assert.throws(() => editReceiptPacket(packet, input, now), /INVALID_INPUT/);
});

test('category A clearing and reserve claims omit the 3-day approval report and cite AFP category A guidance', () => {
  const packet = base();
  packet.title = 'ประชุมวิชาการ หมวด A';
  packet.guidance.category = 'A';
  packet.guidance.finance = 'b_advance';
  let list = evidenceChecklist(packet).filter(item => item.source === 'afp-circular-a');
  assert.deepEqual(
    list.map(item => item.id),
    ['loan', 'request', 'proposal'],
  );

  packet.guidance.finance = 'b_clearance';
  list = evidenceChecklist(packet);
  assert.ok(!list.some(item => item.id === 'approval'));
  assert.ok(list.some(item => item.source === 'afp-circular-a'));
  assert.match(receiptPacketCoverHtml(packet, 1, 0, ''), /แนวปฏิบัติ AFP หมวด A/);

  packet.guidance.finance = 'reserve_claim';
  list = evidenceChecklist(packet);
  assert.ok(!list.some(item => item.id === 'approval'));
});
