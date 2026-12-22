import test from 'node:test';
import assert from 'node:assert/strict';

import {
  scanPrivacyText,
  redactPrivacyText,
  evaluatePrivacyGate,
  clearPrivacyScanCache,
  getPrivacyScanCacheSize,
} from '../src/modules/privacy/index.js';
import { loadPlaybooks, buildRunState, recordRunFeedback } from '../src/modules/playbooks/index.js';
import { PACKAGE_ROOT } from '../src/modules/role-resolver.js';

test('Lightweight Privacy Gate', async (t) => {
  await t.test('normal TOR text passes without redaction', () => {
    const result = evaluatePrivacyGate('TOR งานจ้างออกแบบบูธ งบประมาณ 500000 บาท');
    assert.equal(result.classification, 'public');
    assert.equal(result.action, 'pass');
    assert.equal(result.containsPersonalData, false);
    assert.equal(result.redactionApplied, false);
  });

  await t.test('phone, email, ID and bank account are masked locally', () => {
    const input = [
      'ชื่อ: นายตัวอย่าง',
      'โทร 081-234-5678',
      'email demo.person@example.com',
      'เลขประจำตัว 1-2345-67890-12-3',
      'เลขบัญชี: 123-4-56789-0',
    ].join('\n');

    const result = evaluatePrivacyGate(input);

    assert.equal(result.classification, 'restricted');
    assert.equal(result.action, 'auto-mask');
    assert.equal(result.canSendToExternalAI, false);
    assert.equal(result.requiresHumanConfirmation, true);
    assert.ok(!result.redactedText.includes('081-234-5678'));
    assert.ok(!result.redactedText.includes('demo.person@example.com'));
    assert.ok(!result.redactedText.includes('1-2345-67890-12-3'));
    assert.ok(!result.redactedText.includes('123-4-56789-0'));
  });

  await t.test('known public organization identifier can be allowlisted', () => {
    const orgId = '0994000164973';
    const masked = redactPrivacyText('เลขผู้เสียภาษี 0994000164973').redactedText;
    assert.ok(!masked.includes(orgId));

    const allowed = redactPrivacyText('เลขผู้เสียภาษี 0994000164973', {
      allowedIdentifiers: [orgId],
    }).redactedText;
    assert.ok(allowed.includes(orgId));
  });

  await t.test('possible sensitive data plus direct identifier blocks external AI', () => {
    const result = evaluatePrivacyGate('ผู้รับบริการ โทร 0812345678 มีข้อมูลสุขภาพเกี่ยวกับผลตรวจสุขภาพ');
    assert.equal(result.classification, 'sensitive');
    assert.equal(result.action, 'block-external');
    assert.equal(result.canSendToExternalAI, false);
    assert.equal(result.requiresHumanConfirmation, true);
  });

  await t.test('sensitive keyword without direct identifier asks for human confirmation instead of auto-blocking everything', () => {
    const result = evaluatePrivacyGate('แนวทางทั่วไปสำหรับการจัดเก็บข้อมูลสุขภาพขององค์กร');
    assert.equal(result.classification, 'restricted');
    assert.equal(result.action, 'human-confirm');
    assert.equal(result.requiresHumanConfirmation, true);
  });

  await t.test('scan cache reuses the same text/options result', () => {
    clearPrivacyScanCache();
    const first = scanPrivacyText('โทร 081-234-5678');
    const second = scanPrivacyText('โทร 081-234-5678');
    assert.equal(first.cacheHit, false);
    assert.equal(second.cacheHit, true);
    assert.equal(getPrivacyScanCacheSize(), 1);
  });

  await t.test('playbook run stores redacted query and metadata, not raw PII', async () => {
    const playbooks = await loadPlaybooks(PACKAGE_ROOT);
    const playbook = playbooks.find((p) => p.id === 'tor-to-project-plan');
    const state = buildRunState({
      playbook,
      query: 'ช่วยตรวจ TOR ติดต่อ 081-234-5678 email demo.person@example.com',
      team: 'afp',
      matchedSignals: ['source', 'planning', 'schedule'],
    });

    assert.ok(!state.query.includes('081-234-5678'));
    assert.ok(!state.query.includes('demo.person@example.com'));
    assert.equal(state.context.privacy.containsPersonalData, true);
    assert.equal(state.context.privacy.privacyClass, 'restricted');
    assert.ok(state.context.privacy.sourceHash);
  });

  await t.test('feedback note is redacted before it is persisted', async () => {
    const playbooks = await loadPlaybooks(PACKAGE_ROOT);
    const playbook = playbooks.find((p) => p.id === 'tor-to-project-plan');
    let state = buildRunState({
      playbook,
      query: 'TOR action plan gantt',
      matchedSignals: ['source', 'planning', 'schedule'],
    });
    state = recordRunFeedback(state, {
      rating: 'needs-fix',
      note: 'ติดต่อผู้แจ้งที่ 081-234-5678 หรือ demo.person@example.com',
    });

    assert.ok(!state.feedback[0].note.includes('081-234-5678'));
    assert.ok(!state.feedback[0].note.includes('demo.person@example.com'));
  });
});

test('wording that says no name is known, file extensions and "ออนไลน์" are not personal data', () => {
  // Lines that stopped synthetic drafts in the 2026-12-22 golden run.
  for (const line of [
    'ยังไม่กำหนดชื่อบุคคลใดเป็นเจ้าภาพ ใช้ Role/TBD',
    'ยังไม่กำหนดชื่อบุคคลใด ๆ เป็นเจ้าภาพ ใช้ Role/TBD',
    'ยังไม่มีชื่อผู้รับผิดชอบหลักในบันทึกโครงการเมื่อถึงวันประชุมเริ่มงาน [เกณฑ์เสนอ]',
    'เป็น active แต่ยังไม่มีชื่อผู้มีอำนาจจริงในโครงการนี้',
    'ไม่ได้ระบุชื่อผู้รับผิดชอบรายบุคคลหรือผู้ประสานงาน ต้องยืนยัน',
    '| งานที่ 1 | ยังไม่มีชื่อผู้รับผิดชอบ |',
    '- ไม่มีชื่อผู้รับผิดชอบ ผู้ประสานงาน ผู้อนุมัติ และไม่มีกำหนดวันที่ใด ๆ [รอยืนยัน]',
    '| ไม่มีชื่อผู้อนุมัติในสรุปโครงการ [รอยืนยัน] | ไม่มีชื่อผู้อนุมัติและวงอำนาจ |',
    'รายชื่อ process และ process owner ที่อยู่ใน scope',
    'ระบุสเปกไฟล์ (นามสกุล, ความละเอียด, โหมดสี, ฟอนต์)',
    'ไฟล์ต้นฉบับต้องเป็นนามสกุลอะไร ความละเอียดเท่าไร',
    'ส่งด้วยตนเองหรือไฟล์ออนไลน์\n\n---',
    'ไทม์ไลน์ 30 วัน และอบรมออนไลน์ 2 รอบ',
    // The 2026-12-23 run.
    'Owner เป็น **บทบาท (Role)** ทั้งหมด เพราะ TOR ไม่ระบุชื่อผู้รับผิดชอบ · `Dur.` = จำนวนวันปฏิทิน',
    '> ชื่อผู้ปฏิบัติและผู้อนุมัติทุกช่องเป็น `TBD` ตามที่ TOR ระบุว่ายังไม่ระบุผู้รับผิดชอบ',
    '| 10 | ชื่อผู้รับผิดชอบและผู้อนุมัติในทุกแถว (Owner/Approver เป็น TBD) | ผู้บริหารโครงการ STeP |',
    '| T2 | เสนอชื่อผู้รับผิดชอบและคำสั่งมอบหมายเป็นลายลักษณ์อักษร; หากยังไม่มี ให้กำหนดผู้รักษาการ |',
    '| P2 | เอกสารหลักฐานการอบรม (รายชื่อผู้เข้าร่วม ใบเสร็จ หลักฐานการรับรอง) ไม่ครบ |',
  ]) {
    const result = evaluatePrivacyGate(line);
    assert.equal(result.action, 'pass', line);
    assert.equal(result.redactedText, line);
  }
});

test('the same words still stop or mask real personal data', () => {
  for (const line of [
    'ไม่ได้ระบุชื่อผู้รับผิดชอบ สมชาย ใจดี',
    'ไม่ได้ระบุชื่อผู้รับผิดชอบคือสมชาย ใจดี',
    'ไม่ได้ระบุชื่อผู้รับผิดชอบ แต่คาดว่าเป็น สมชาย ใจดี',
    'ยังไม่กำหนดชื่อบุคคลใด ๆ สมชาย ใจดี',
    'ยังไม่กำหนดชื่อบุคคลใด ๆ เป็นเจ้าภาพ สมชาย ใจดี',
    'ไม่ระบุชื่อผู้รับผิดชอบ [สมชาย ใจดี]',
    'ไม่ระบุชื่อผู้รับผิดชอบ (สมชาย ใจดี)',
    'ไม่มีชื่อผู้รับผิดชอบ: สมชาย ใจดี',
    'ยังไม่มีชื่อผู้อนุมัติ\nชื่อผู้ประสานงาน สมชาย ใจดี',
    '| ชื่อผู้ประสานงาน | สมชาย ใจดี |',
    'รายชื่อ process owner สมชาย ใจดี',
    'แนบไฟล์แล้ว นามสกุล ใจดี',
    'ไฟล์รายชื่อ (ชื่อ, นามสกุล, ความละเอียด)',
    'ไฟล์ออนไลน์ส่งแล้ว ชื่อ สมชาย ใจดี',
    'ไม่ระบุชื่อผู้รับผิดชอบ · สมชาย ใจดี',
    'ชื่อผู้รับผิดชอบสมชายเป็น TBD',
    'ชื่อผู้อนุมัติทุกช่องเป็น สมชาย ใจดี',
    'ชื่อผู้รับผิดชอบในทุกแถว (สมชาย ใจดี เป็น TBD)',
    'เสนอชื่อผู้รับผิดชอบ สมชาย ใจดี',
    'เสนอชื่อผู้รับผิดชอบและสมชาย ใจดี',
    '(รายชื่อผู้เข้าร่วม สมชาย ใจดี ใบเสร็จ)',
    'รายชื่อผู้เข้าร่วม\n- สมชาย ใจดี',
    // Left for a person on purpose: names often follow a heading like these.
    '- รายชื่อผู้ที่จะถูกสัมภาษณ์และบทบาท',
    '| รหัส | ชื่อ | วันที่ |\n|---|---|---|\n| M2 | Kick-off เสร็จสิ้น | 2026-09-04 |',
  ]) {
    assert.notEqual(evaluatePrivacyGate(line).action, 'pass', line);
  }
  for (const line of ['ไลน์ somchai99', 'แอดไลน์: somchai99', 'ไลน์ไอดี somchai99', 'Line ID: somchai99', 'ประชุมออนไลน์ ไลน์ somchai99']) {
    const { redactedText } = evaluatePrivacyGate(line);
    assert.ok(redactedText.includes('[Line ID ถูกปิดบัง]') && !redactedText.includes('somchai99'), line);
  }
});

test('text that was already masked is not a new finding when it is scanned again', () => {
  for (const line of ['ไลน์ somchai99', 'โทร 081-234-5678', 'วันเกิด 1 มกราคม 2540', 'passport AB1234567']) {
    const masked = redactPrivacyText(line).redactedText;
    assert.notEqual(masked, line);
    assert.equal(evaluatePrivacyGate(masked).action, 'pass', masked);
  }
});
