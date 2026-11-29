import test from 'node:test';
import assert from 'node:assert/strict';
import { isClarifyingQuestionReply } from '../electron/answer-review';
import { shouldRunModelSkillSelection } from '../electron/skill-selection';
import { shouldOfferChartHint } from '../electron/service';

test('[P0-3] isClarifyingQuestionReply skips redundant review on short intake questions while keeping drafts and factual answers reviewed', () => {
  assert.equal(isClarifyingQuestionReply('ขอข้อมูลเพิ่มเติมก่อนเริ่มร่างครับ: กิจกรรมจัดวันที่เท่าไร และมีผู้เข้าร่วมกี่คนครับ?'), true);
  assert.equal(isClarifyingQuestionReply('ต้องการให้สรุปแบบสั้นหรือแบบรายงานการประชุมเต็มฉบับดีครับ'), true);

  assert.equal(isClarifyingQuestionReply('Could you confirm the meeting date?'), true);
  assert.equal(isClarifyingQuestionReply('Which format would you prefer?'), true);
  assert.equal(isClarifyingQuestionReply('Employees may claim THB 3,600. Could you confirm the meeting date?'), false);
  assert.equal(isClarifyingQuestionReply('Could you share the date? The budget is approved. Which format would you prefer?'), false);

  assert.equal(isClarifyingQuestionReply('Could you confirm employees are entitled to 15 days of paid leave?'), false);

  // Real deliverables, partial drafts, bold pseudo-headings, fenced blocks, and factual STeP answers must NEVER be skipped
  assert.equal(isClarifyingQuestionReply('บรีฟร่างแรก ยังไม่มีขนาดชิ้นงาน'), false);
  assert.equal(isClarifyingQuestionReply('## บรีฟงานออกแบบ\n- กลุ่มเป้าหมาย: ผู้ประกอบการ\nต้องการปรับเพิ่มเติมไหมครับ?'), false);
  assert.equal(isClarifyingQuestionReply('#### สรุปประเด็น\nขอข้อมูลเพิ่มเติมไหมครับ?'), false);
  assert.equal(isClarifyingQuestionReply('**บรีฟงานออกแบบ**\n- กลุ่มเป้าหมาย: SME\nขอข้อมูลเพิ่มเติมไหมครับ?'), false);
  assert.equal(isClarifyingQuestionReply('| รายการ | งบประมาณ |\n| --- | --- |\n| ค่าวิทยากร | 3,600 |\nถูกต้องไหมครับ?'), false);
  assert.equal(isClarifyingQuestionReply('คุณมีสิทธิลาพักร้อน 15 วันครับ ต้องการให้ช่วยอะไรต่อไหมครับ?'), false);
  assert.equal(isClarifyingQuestionReply('สามารถเบิกค่าตอบแทนวิทยากรได้ 3,600 บาทครับ ถูกต้องไหม?'), false);
  assert.equal(isClarifyingQuestionReply('งานนี้จัดได้ดีครับ'), false);
  assert.equal(isClarifyingQuestionReply('โอเคครับ?'), false);
});

test('[P0-3] shouldRunModelSkillSelection fast-paths trivial acknowledgements and public lookups while preserving high-score Skills', () => {
  const weakRoute = { ranked: [{ score: 0.25 }], candidateSkills: [{ score: 0.25 }] };
  const strongRoute = { ranked: [{ score: 0.55 }], candidateSkills: [{ score: 0.55 }] };
  assert.equal(shouldRunModelSkillSelection(weakRoute, 'ขอบคุณครับ', '', false), false);
  assert.equal(shouldRunModelSkillSelection(weakRoute, 'ขอบคุณมากครับ', '', false), false);
  assert.equal(shouldRunModelSkillSelection(weakRoute, 'thank you', '', false), false);
  assert.equal(shouldRunModelSkillSelection(weakRoute, 'ok krub', '', false), false);
  assert.equal(shouldRunModelSkillSelection(weakRoute, 'STeP เปิดกี่โมง', '', false), false);
  assert.equal(shouldRunModelSkillSelection(weakRoute, 'วันหยุดราชการเดือนธันวาคมมีวันไหนบ้าง', '', false), false);
  assert.equal(shouldRunModelSkillSelection(weakRoute, 'พยากรณ์อากาศวันนี้เชียงใหม่', '', false), false);
  // High-scoring domain Skills must NEVER be bypassed even if query contains "แผนที่" or "เส้นทาง"
  assert.equal(shouldRunModelSkillSelection(strongRoute, 'แผนที่จัดบูธนิทรรศการของ STeP', '', false), true);
  assert.equal(shouldRunModelSkillSelection(strongRoute, 'เส้นทางความก้าวหน้าในสายอาชีพพนักงาน STeP', '', false), true);
  // Real work requests still run selection
  assert.equal(shouldRunModelSkillSelection(weakRoute, 'ช่วยร่างบันทึกข้อความขออนุมัติจัดอบรม', '', false), true);
  assert.equal(shouldRunModelSkillSelection(weakRoute, 'เปิดไฟล์งบประมาณดูให้หน่อย', '', false), true);
  assert.equal(shouldRunModelSkillSelection(weakRoute, 'ช่วยสรุปไฟล์นี้หน่อย', 'แนบไฟล์แล้ว', false), true);
});

test('[P1-2] shouldOfferChartHint triggers for spreadsheet files (including joined multi-file labels), host-computed stats, and chart/trend queries', () => {
  assert.equal(shouldOfferChartHint('สรุปข้อมูลให้หน่อย', [{ name: 'งบประมาณ_2569.xlsx' }]), true);
  assert.equal(shouldOfferChartHint('สรุปข้อมูลให้หน่อย', [{ name: 'งบประมาณ_2569.xlsx, บันทึก.pdf' }]), true);
  assert.equal(shouldOfferChartHint('ดูยอดรวมที', [{ name: 'sales.csv' }]), true);
  assert.equal(shouldOfferChartHint('ช่วยดูหน่อย', [], 'สรุปสถิติตัวเลขที่ระบบคำนวณจากข้อมูลจริง\n- งบ: 250,000'), true);
  assert.equal(shouldOfferChartHint('ช่วยทำกราฟเปรียบเทียบยอดขายรายไตรมาส', []), true);
  assert.equal(shouldOfferChartHint('เปรียบเทียบงบประมาณแต่ละเดือนให้หน่อย', []), true);
  // Ordinary text questions do not get chart clutter
  assert.equal(shouldOfferChartHint('ขอวันลาพักร้อนของพนักงานประจำ', []), false);
  assert.equal(shouldOfferChartHint('ช่วยแปลประโยคนี้เป็นภาษาอังกฤษ', []), false);
});
