/**
 * Context Scanner for STeP Skill Router
 * Cheaply inspects folder paths, file extensions, and user request intent.
 * Also provides cheap context disambiguation for ambiguous scoring tiers.
 */

import { extname, basename, dirname } from 'node:path';
import { scoreSkillCandidate } from './scorer.js';
import { neutralizeDraftingPhrases } from './authority-preflight.js';
import { translationTargetInScope } from './translation-scope.js';
import { referencesOrganization } from './entrepreneur-intent.js';

export const BRAND_REVIEW_SIGNALS = ['brand', 'tone of voice', 'น้ำเสียงแบรนด์', 'โลโก้', 'logo', 'identity', 'บุคลิกแบรนด์', 'ตราสัญลักษณ์', 'คู่มือแบรนด์', 'ci guideline'];

// Employees name the work, not the product. Implicit account requests are narrow:
// reading supplied/local material and drafting content keep their own Skills.
const SUPPLIED_WORKSPACE_SOURCE = /ที่แนบ|แนบมา|ในเครื่อง|(?:จาก|ตาม)(?:ไฟล์|รายงาน|บันทึก|ข้อความ|ระเบียบ|นโยบาย|คู่มือ|sop)|(?:อีเมล|เมล|ข้อความ)(?:นี้|ด้านล่าง)\s*[:：\n]|(?:ข้อความ|เนื้อหา)(?:คือ|ว่า|ดังนี้)|ดังนี้\s*[:：]|ต่อไปนี้|[:：]\s*\n|(?:งานที่ต้องทำ|รายการงาน).{0,8}ของ(?:ทีม|ฝ่าย|หน่วยงาน)|(?:ปฏิทิน|ตาราง)วันหยุดราชการ|(?:บน|ใน)\s*(?:github|gitlab|trello|asana|notion|outlook)\b|\.(?:xlsx|docx|pptx|eml|msg)\b|\b(?:attached|pasted|local file|from (?:the )?(?:report|notes|text))\b/i;
// A plain account question is short. Longer messages carry their own material.
const PLAIN_WORKSPACE_MAX_LENGTH = 200;
// "What must be done before/for X" asks about a procedure, not the employee's own task list or calendar.
const PROCEDURE_QUESTION = /ขั้นตอน|ในการ|สำหรับการ|ก่อน(?:ส่ง|เบิก|ยื่น|จัด|เริ่ม|ปิด)|หลัง(?:จัด|อบรม|ปิด)|จัด(?:อบรม|งาน|สัมมนา|กิจกรรม|ประชุม)|(?:แต่ละ|ต่อ|ประจำ)(?:ปี|เดือน|ไตรมาส)|\b(?:procedure|process|checklist)\b/i;
// "เมล" is also the start of เมล็ด (seed) and เมลเบิร์น (Melbourne).
const MAIL = '(?:อีเมล|เมล)(?!็|เบิร์น|เบิร์ล)';
// Calendar and task questions: an organization's meetings or a procedure belong to organization documents.
const PLAIN_SCHEDULE_REQUESTS = [
  /(?:วันนี้|พรุ่งนี้|มะรืน|สัปดาห์นี้|สัปดาห์หน้า|อาทิตย์นี้|อาทิตย์หน้า).{0,12}มี(?:นัด|ประชุม)(?:อะไร|ไหม|มั้ย|บ้าง|หรือเปล่า|กี่|ตอนไหน|เมื่อไหร่)/,
  /มี(?:นัด|ประชุม)(?:อะไร|ไหน|กี่โมง|เมื่อไหร่|บ้าง|ไหม|มั้ย)/,
  /(?:ดู|เช็ก|เช็ค|ตรวจ|สรุป).{0,12}(?:ปฏิทิน|ตารางนัด|นัดหมาย|นัดวันนี้|นัดพรุ่งนี้|นัดประชุม)/,
  /(?:ดู|เช็ก|เช็ค|สรุป).{0,12}ตาราง(?:งาน|ประชุม).{0,12}(?:วันนี้|พรุ่งนี้|สัปดาห์นี้|สัปดาห์หน้า)/,
  /(?:ลง|สร้าง|เพิ่ม).{0,8}(?:นัด|นัดหมาย|ตารางนัด|ปฏิทิน)/,
  /(?:มี|ดู|เช็ก|เช็ค|สรุป|รายการ|ลิสต์).{0,12}(?:งานอะไรค้าง|งานค้าง|งานที่ค้าง|งานที่ต้องทำ|งานที่ยังไม่เสร็จ|รายการงาน|สิ่งที่ต้องทำ)/,
  /(?:งานค้าง|งานที่ต้องทำ|รายการงาน).{0,12}(?:มีอะไร|อะไรบ้าง|มีไหม|เหลืออะไร)/,
  /(?:วันนี้|พรุ่งนี้).{0,8}(?:มีงานอะไร|ต้องทำอะไร)/,
  /เพิ่มงาน(?:\s|ว่า|ใหม่|ให้|เตือน)/,
  /(?:เพิ่ม|บันทึก|สร้าง).{0,8}(?:งานว่า|งานใหม่|รายการงาน|รายการสิ่งที่ต้องทำ|สิ่งที่ต้องทำ)/,
  /(?:เพิ่ม|จด|ติ๊ก|ปิด).{0,8}(?:task|งานค้าง|รายการงาน)/i,
  /\b(?:what(?:'s| is)|show|check|read|summari[sz]e).{0,25}\b(?:my calendar|my appointments|my meetings|my tasks|my to-do list)\b/i,
  /\b(?:what|any).{0,18}\b(?:meetings|appointments).{0,25}\b(?:today|tomorrow|this week|next week)\b/i,
];
const PLAIN_MAIL_REQUESTS = [
  new RegExp(`(?:ดู|อ่าน|เช็ก|เช็ค|ค้น|หา|สรุป|เปิด|ตอบ).{0,12}(?:${MAIL}|กล่องจดหมาย|จดหมายเข้า)`),
  new RegExp(`${MAIL}.{0,8}(?:ใหม่|ยังไม่ได้อ่าน|เข้ามา|ล่าสุด)`),
  /\b(?:what(?:'s| is)|show|check|read|summari[sz]e).{0,25}\bmy inbox\b/i,
  /\b(?:find|search|read|check|summari[sz]e).{0,20}\b(?:emails|unread mail|inbox)\b/i,
];

function isPlainWorkspaceRequest(text) {
  if (text.length > PLAIN_WORKSPACE_MAX_LENGTH || SUPPLIED_WORKSPACE_SOURCE.test(text)) return false;
  if (PLAIN_MAIL_REQUESTS.some(pattern => pattern.test(text))) return true;
  if (PROCEDURE_QUESTION.test(text) || referencesOrganization(text)) return false;
  return PLAIN_SCHEDULE_REQUESTS.some(pattern => pattern.test(text));
}

export const QUALIFIED_INTENT_RULES = [
  { intent: 'privacy-review', any: ['เลขบัตรประชาชน', 'เลขบัตร', 'ข้อมูลส่วนบุคคล', 'pii', 'pdpa', 'credential', 'password', 'ข้อมูลสุขภาพ'] },
  { intent: 'spreadsheet-edit', allAny: [['excel', 'xlsx', 'workbook'], ['แก้ไฟล์', 'แก้เซลล์', 'เปลี่ยนค่าเซลล์', 'อ่านไฟล์', 'read workbook', 'edit workbook']] },
  { intent: 'create', allAny: [['decision memo', 'บันทึกเพื่อการตัดสินใจ'], ['ช่วยทำ', 'ร่าง', 'จัดทำ', 'draft']] },
  // A complaint may be source material for survey synthesis, not an individual
  // service case to triage. Require the explicit VoC deliverable and survey.
  {
    intent: 'customer-feedback-synthesis',
    allAny: [
      ['voice of customer', 'เสียงลูกค้า'],
      ['แบบสำรวจ', 'survey'],
    ],
  },
  // Comparing competitors needs the action, subject and comparison dimension;
  // a passing mention of a competitor or a generic feature comparison is not enough.
  {
    intent: 'competitor-comparison',
    allAny: [
      ['เทียบ', 'เปรียบเทียบ', 'compare', 'comparison'],
      ['คู่แข่ง', 'competitor'],
      ['feature', 'capability', 'positioning', 'ฟีเจอร์', 'จุดยืน'],
    ],
  },
  {
    intent: 'form-submit',
    allAny: [
      ['กดส่ง', 'ส่งแบบฟอร์ม', 'submit', 'กดยืนยัน', 'ส่งให้เลย'],
      ['ฟอร์ม', 'แบบฟอร์ม', 'เว็บ', 'เว็บไซต์', 'ล็อกอิน'],
    ],
  },
  // Campaign ideation may mention posts as source material or delivery constraints.
  {
    intent: 'creative-ideation',
    any: ['เวิร์กช็อปคิดแคมเปญ'],
    allAny: [
      ['step-copywriting', 'underdog-creative-ops', 'underdog creative ops'],
      ['คิดแคมเปญ', 'ทำแคมเปญ', 'วางแผนแคมเปญ'],
    ],
  },
  {
    intent: 'social-writing',
    allAny: [
      ['เขียน', 'ร่าง', 'แคปชั่น', 'caption', 'โพสต์'],
      ['แคปชั่น', 'caption', 'โพสต์เฟซบุ๊ก', 'facebook', 'social post'],
    ],
  },
  {
    intent: 'lab-review',
    allAny: [
      ['ผลทดสอบ', 'ผลแล็บ', 'ผลวิเคราะห์', 'ใบคำขอ', 'หน่วยวัด'],
      ['ไม่ตรง', 'ไม่ตรงกัน', 'หน่วย', 'ตรวจ', 'ทบทวน'],
    ],
  },
  {
    intent: 'translation',
    allAny: [
      ['แปลเป็น', 'แปลไทย', 'แปลอังกฤษ', 'แปลข้อความ', 'แปลอีเมล', 'แปลเอกสาร', 'แปลบันทึกข้อความ', 'แปลหนังสือราชการ', 'ตรวจคำแปล', 'translate', 'translation'],
      ['ไทย', 'อังกฤษ', 'thai', 'english'],
    ],
  },
  // Copy that asks the reader to do one thing (ad, landing page, headline, CTA).
  // Placed after translation so "แปลข้อความโฆษณา" stays a translation request.
  {
    intent: 'copywriting',
    allAny: [
      ['คำโฆษณา', 'ข้อความโฆษณา', 'ad copy', 'copywriting', 'landing page', 'แลนดิ้งเพจ', 'สคริปต์โฆษณา', 'สคริปต์วิดีโอโฆษณา'],
      ['เขียน', 'ร่าง', 'อยากได้', 'ขอ', 'ช่วย', 'ปรับ', 'รีวิว', 'ตรวจ', 'ทำ'],
    ],
  },
  // Booking on the organization calendar (calendar@step.cmu.ac.th), finding a
  // shared free slot or moving/cancelling a meeting. An official invitation letter
  // or minutes stay with their writing Skills.
  {
    intent: 'calendar-scheduling',
    any: [
      'ปฏิทินองค์กร', 'ปฏิทินกลาง', 'calendar@step', 'หาเวลาว่าง', 'หาเวลาที่ทุกคนว่าง', 'หาช่วงเวลาว่าง',
      'เวลาว่างตรงกัน', 'หาเวลาประชุม', 'ส่งคำเชิญประชุม', 'เชิญเข้าประชุม', 'นัดประชุมทีม', 'นัดประชุมกับ',
      'เลื่อนนัด', 'เลื่อนประชุม', 'ยกเลิกนัด', 'ยกเลิกประชุม', 'find a free slot', 'reschedule',
    ],
    none: ['หนังสือ', 'บันทึกข้อความ', 'รายงานการประชุม', 'สรุปการประชุม', 'สรุปประชุม'],
  },
  // A plain "นัดประชุม…" is work, so it goes on the organization calendar too
  // (owner 2026-12-05). Looking at one's own meetings, a personal calendar, or a
  // personal appointment without "ประชุม" stays with google-workspace.
  {
    intent: 'calendar-scheduling',
    any: ['นัดประชุม', 'นัดคุยงาน', 'schedule a meeting', 'book a meeting'],
    none: [
      'หนังสือ', 'บันทึกข้อความ', 'รายงานการประชุม', 'สรุปการประชุม', 'สรุปประชุม', 'สรุปนัด',
      'ปฏิทินส่วนตัว', 'ปฏิทินของฉัน', 'ปฏิทินของผม', 'ปฏิทินของหนู', 'ปฏิทินตัวเอง', 'นัดส่วนตัว', 'primary',
      'มีนัดประชุม', 'ดูนัด', 'เช็กนัด', 'เช็คนัด', 'ตรวจนัด', 'นัดประชุมอะไร', 'นัดประชุมไหม', 'นัดประชุมกี่',
    ],
  },
  // Native Google work needs both a named service and an operation. A passing
  // mention of Google, or an attached local Office file, keeps its own routing.
  {
    intent: 'google-workspace',
    allAny: [
      [
        'google workspace',
        'gmail',
        'google doc',
        'google docs',
        'google sheet',
        'google sheets',
        'google slide',
        'google slides',
        'google calendar',
        'google tasks',
        'google chat',
        'google meet',
        'google drive',
        'ไฟล์ drive',
        'google forms',
        'apps script',
        'appscript',
        'script.google.com',
        'docs.google.com',
        'sheets.google.com',
        'drive.google.com',
        'slides.google.com',
        'calendar.google.com',
        'mail.google.com',
        'forms.google.com',
        'meet.google.com',
        'gdrive',
        'gsheet',
        'gdoc',
        'gcal',
        'กูเกิลไดรฟ์',
        'กูเกิลชีต',
        'กูเกิลชีท',
        'กูเกิ้ลชีต',
        'กูเกิ้ลชีท',
        'กูเกิลด็อก',
        'กูเกิลฟอร์ม',
        'จีเมล',
        'ไดรฟ์',
      ],
      [
        'ค้น',
        'หา',
        'ดู',
        'อ่าน',
        'สรุป',
        'วิเคราะห์',
        'คำนวณ',
        'สร้าง',
        'แก้',
        'อัปเดต',
        'เขียน',
        'กรอก',
        'ใส่สูตร',
        'ตรวจ',
        'ล้าง',
        'ส่ง',
        'ร่าง',
        'เชื่อม',
        'เผยแพร่',
        'รัน',
        'จัดรูปแบบ',
        'จัดหน้า',
        'จัดตาราง',
        'จัดเรียง',
        'กรอง',
        'เปิด',
        'เช็ก',
        'เช็ค',
        'ดึง',
        'แชร์',
        'ลบ',
        'ย้าย',
        'คัดลอก',
        'เพิ่ม',
        'ลง',
        'บันทึก',
        'ตอบ',
        'ส่งออก',
        'search',
        'read',
        'create',
        'update',
        'write',
        'append',
        'clear',
        'format',
        'formula',
        'analyze',
        'analyse',
        'chart',
        'sort',
        'filter',
        'send',
        'draft',
        'summarize',
        'connect',
        'publish',
        'deploy',
        'run',
        'list',
        'get',
        'check',
        'open',
        'add',
        'delete',
        'move',
        'copy',
        'reply',
        'edit',
        'write',
        'append',
        'share',
        'export',
        'import',
      ],
    ],
  },
  { intent: 'market-test', any: ['ขายได้ไหม', 'จะขายได้ไหม', 'ทดสอบตลาด', 'ทดลองตลาด', 'market test', 'test market'] },
  {
    intent: 'triage',
    allAny: [
      ['faq', 'คำถามผู้รับบริการ', 'คำถามลูกค้า', 'ตอบลูกค้า'],
      ['ร่างคำตอบ', 'ช่วยตอบ', 'ตอบคำถาม', 'คัดแยก'],
    ],
  },
  // A one-year revenue target is a business-planning request even when the
  // owner says "ตั้งเป้า" or "ต้องขายกี่ชิ้น" instead of "วางแผน". Require the
  // financial subject, time horizon and business context together so salary
  // forecasts or standalone market-price questions keep their own routing.
  {
    intent: 'plan',
    allAny: [
      ['รายได้', 'ยอดขาย', 'เป้าหมายธุรกิจ', 'ล้านบาท', 'business revenue', 'sales target'],
      ['ปีหน้า', '1 ปี', 'หนึ่งปี', '12 เดือน', 'ทั้งปี', 'รายปี', 'annual', 'one year', '1-year'],
      ['ธุรกิจ', 'ยอดขาย', 'ต้องขาย', 'ลูกค้า', 'สินค้า', 'สมาชิก', 'subscription', 'business', 'sales'],
    ],
  },
  {
    intent: 'onboarding-plan',
    allAny: [
      ['น้องใหม่', 'พนักงานใหม่', 'คนใหม่', 'new hire', 'onboarding'],
      ['เตรียม', 'เข้ามา', 'เริ่มงาน', 'เดือนหน้า', 'onboarding'],
    ],
  },
  { intent: 'nonconformity', any: ['ไม่ได้มาตรฐาน', 'ไม่เป็นไปตามข้อกำหนด', 'ข้อไม่เป็นไปตามข้อกำหนด', 'เปิด nc', 'เปิด ncr', 'nonconformity', 'non-conformity'] },
  // Entitlement questions name an HR subject and ask for a quantity or a
  // condition. Both halves are required: "ลาออก" alone can belong to an
  // offboarding plan, and "เท่าไหร่" alone belongs to any costing question.
  {
    intent: 'hr-entitlement',
    allAny: [
      ['ลาพักผ่อน', 'ลาป่วย', 'ลากิจ', 'ลาคลอด', 'ลาบวช', 'ลาอุปสมบท', 'ลาปฏิบัติธรรม', 'วันลา', 'สิทธิลา', 'ลาออก', 'พ้นสภาพ', 'เบี้ยขยัน', 'เบี้ยเลี้ยง', 'ค่าที่พัก', 'ค่ายานพาหนะ', 'ค่าตำแหน่ง', 'ค่าความเชี่ยวชาญ', 'กองทุนสำรองเลี้ยงชีพ', 'ระเบียบวินัย', 'โทษทางวินัย', 'เลื่อนขั้น', 'ขั้นเงินเดือน', 'career path', 'เส้นทางความก้าวหน้า', 'สวัสดิการ', 'ค่ารักษาพยาบาล', 'รักษาพยาบาล', 'ระเบียบบุคคล', 'สลิปเงินเดือน', 'วันหยุดชดเชย', 'วันหยุดเพิ่มเติม', 'วันหยุดราชการ', 'บันทึกการพัฒนาบุคลากร', 'ใบลา', 'ยื่นใบลา', 'ปฏิบัติงานต่างประเทศ', 'ไปปฏิบัติงานต่างประเทศ', 'business travel', 'เบิกค่ารถ', 'เบิกค่าน้ำมัน', 'ค่ายานพาหนะ'],
      ['กี่วัน', 'กี่บาท', 'เท่าไหร่', 'เท่าไร', 'ได้ไหม', 'ได้มั้ย', 'ได้บ้าง', 'ยังไง', 'อย่างไร', 'เมื่อไหร่', 'ใครอนุมัติ', 'สิทธิ', 'เงื่อนไข', 'หลักเกณฑ์', 'ข้อไหน', 'ต้องทำ', 'ต้องมี', 'ต้องใช้', 'ล่วงหน้า', 'ที่ไหน', 'ระบบไหน', 'ยื่นที่', 'ขั้นตอน'],
    ],
  },
  // A question asked inside one claims case (ผู้ช่วยเบิกจ่าย) or about the wording
  // AFP reads in a case (BV travel reason, payment certificate note). Both halves
  // are required, and it is checked before afp-operations so a travel reason that
  // mentions a van or a speaker stays with the case expert.
  {
    intent: 'claims-case',
    allAny: [
      ['ผู้ช่วยเบิกจ่าย', 'เรื่องเบิกจ่ายนี้', 'ชุดเอกสารเบิกจ่ายนี้', 'เหตุผลการเดินทาง', 'เหตุผลจ้างรถตู้', 'ใบรับรองแทนใบเสร็จ'],
      ['เขียน', 'ร่าง', 'ช่วย', 'กี่วัน', 'ภายใน', 'ยังไง', 'อย่างไร', 'เท่าไหร่', 'เท่าไร', 'ต้องใช้', 'ต้องมี', 'ต้องทำ', 'ได้ไหม', 'ได้มั้ย', 'หมวดอะไร', 'เอกสารอะไร', 'ครบ'],
    ],
  },
  // AFP operations questions name a finance or procurement subject and ask
  // about time, category or procedure. Both halves are required: 'ใบเสร็จ'
  // alone is a receipt-audit job, and 'กี่วัน' alone belongs to any planning
  // question.
  {
    intent: 'afp-operations',
    allAny: [
      ['lead time', 'leadtime', 'ระยะเวลาดำเนินงาน', 'ปิดรับเอกสาร', 'ยืมเงิน', 'เคลียร์เงิน', 'สำรองจ่าย', 'เงินอุดหนุน', 'ใบแจ้งหนี้', 'ใบเสร็จรับเงิน', 'หมวดค่าใช้จ่าย', 'หมวด b', 'หมวด bv', 'จ้างเหมารถตู้', 'เช่ารถตู้', 'รถตู้', 'ค่าตอบแทนวิทยากร', 'วิทยากร', 'จัดซื้อจัดจ้าง', 'งานพัสดุ', 'ใบสั่งซื้อ', 'ใบสั่งจ้าง', 'e-signature', 'ลายเซ็นอิเล็กทรอนิกส์', 'step mis', 'เงินชดเชยคอมพิวเตอร์', 'คอมพิวเตอร์พกพา', 'เอกสารภาษาต่างประเทศ', 'อัตราแลกเปลี่ยน'],
      ['กี่วัน', 'กี่บาท', 'เท่าไหร่', 'เท่าไร', 'นานแค่ไหน', 'ใช้เวลา', 'เสร็จเมื่อไหร่', 'ทันไหม', 'ได้ไหม', 'ได้มั้ย', 'ยังไง', 'อย่างไร', 'เมื่อไหร่', 'เงื่อนไข', 'หลักเกณฑ์', 'ต้องทำ', 'ขั้นตอน', 'ลงหมวด', 'หมวดอะไร', 'ที่ไหน', 'ระบบไหน'],
    ],
  },
];

function matchesQualifiedIntent(lower, rule) {
  if (rule.none?.some((term) => lower.includes(term))) return false;
  if (rule.any?.some((term) => lower.includes(term))) return true;
  if (rule.allAny) return rule.allAny.every((group) => group.some((term) => lower.includes(term)));
  return false;
}

export const INTENT_KEYWORDS = {
  summarize: ['สรุป', 'ย่อ', 'ถอดมติ', 'รวบรวม', 'จัดกลุ่มความเห็น', 'จดประชุม', 'โน้ตประชุม', 'ใครต้องทำอะไร', 'summarize', 'summary', 'minutes'],
  interview: ['สัมภาษณ์ตรวจ', 'สัมภาษณ์ลูกค้า', 'customer interview', 'mom test', 'สัมภาษณ์ audit', 'audit interview', 'interview coach', 'ซ้อมตอบผู้ตรวจ', 'ซ้อมสัมภาษณ์'],
  review: ['ปรับสำนวน', 'ปรับข้อความ', 'ตรวจ', 'รีวิว', 'เช็ก', 'เช็ค', 'ตรวจสอบ', 'ทบทวน', 'ความครบถ้วน', 'ครบถ้วน', 'ครบยัง', 'ครบมั้ย', 'ครบไหม', 'ช่วยดู', 'เบิกได้', 'review', 'check', 'audit', 'evaluate'],
  fill: ['กรอก', 'จองห้อง', 'ขอใช้ห้อง', 'ลงทะเบียน', 'fill', 'book', 'register'],
  // Everyday Thai drafting verbs ("ช่วยคิด…", "จัดโครง…", "ร่างอีเมล…", "คิด Big idea…") seen in staff usability testing.
  create: ['ทำ creative brief', 'คิด concept', 'ช่วยคิด', 'หามุม', 'เลือกมุม', 'คิดคอนเซ็ปต์', 'คิด big idea', 'คิดบิ๊กไอเดีย', 'คิดไอเดีย', 'ขอไอเดีย', 'คิดธีม', 'ขอธีม', 'อยากได้ธีม', 'อยากได้ไอเดีย', 'ระดมไอเดีย', 'brainstorm', 'จัดโครง', 'วางโครง', 'ร่างหนังสือ', 'ร่างอีเมล', 'ร่างโพสต์', 'จัดทำ', 'ยกร่าง', 'ร่าง', 'สร้าง', 'เขียน', 'ออกแบบ', 'ดีไซน์', 'แต่ง', 'ทำตาราง', 'ทำสไลด์', 'ทำบรีฟ', 'ทำแบบ', 'ทำ prompt', 'ทำ brief', 'ทำ tor', 'ขอ prompt ภาพ', 'ขอ prompt รูป', 'ขอ prompt ทำภาพ', 'ขอ prompt โปสเตอร์', 'prompt ภาพโปสเตอร์', 'prompt งานสัมมนา', 'key visual', 'create', 'draft', 'write', 'generate', 'design'],
  plan: ['ทำ pre-mortem', 'วางแผน', 'แผนงาน', 'กะเวลา', 'ไทม์ไลน์', 'timeline', 'milestone', 'plan', 'schedule', 'gantt', 'ไทมไลน์'],
  deploy: ['deploy', 'เดพลอย', 'ขึ้นระบบ', 'production', 'staging'],
  triage: ['คัดแยก', 'ส่งต่อ', 'รับเรื่อง', 'triage', 'inquiry', 'สอบถาม', 'ถาม', 'ติดต่อ', 'ราคา'],
  approve: ['อนุมัติ', 'ขออนุมัติ', 'เซ็น', 'ลงนาม', 'approve', 'sign', 'เคาะ'],
  report: ['รายงานผล', 'ทำรายงาน'],
  evaluate: ['วิเคราะห์', 'จัดลำดับ', 'เลือก', 'ประเมิน', 'ตัดสิน', 'เปรียบเทียบ', 'compare', 'select', 'evaluate'],
};

/**
 * Infer intent from prompt text
 * @param {string} promptText 
 * @returns {string} Inferred intent (brand-review, review, create, summarize, plan, deploy, triage, or unknown)
 */
export function inferIntentFromText(promptText = '') {
  // Drafting a request for approval is writing, not approving: neutralise the
  // drafting phrases the authority gates also neutralise, so
  // "ร่างบันทึกข้อความขออนุมัติ" keeps its head verb instead of being outranked
  // by the longer "ขออนุมัติ".
  const lower = neutralizeDraftingPhrases(promptText).toLowerCase();

  for (const rule of QUALIFIED_INTENT_RULES) {
    if (rule.intent === 'translation' && !translationTargetInScope(lower)) continue;
    if (matchesQualifiedIntent(lower, rule)) return rule.intent;
  }

  if (isPlainWorkspaceRequest(lower)) {
    return 'google-workspace';
  }

  // Brand review is a qualified review intent: require both a brand-domain
  // signal and a review/check signal. A prompt that says "สร้างภาพ ... brand"
  // must remain a create task and route to image/creative generation Skills.
  const hasBrandSignal = BRAND_REVIEW_SIGNALS.some((kw) => lower.includes(kw.toLowerCase()));
  const hasReviewSignal = INTENT_KEYWORDS.review.some((kw) => lower.includes(kw.toLowerCase()));
  if (hasBrandSignal && hasReviewSignal) {
    return 'brand-review';
  }

  // Pick the intent by position first, not by the order categories happen to be
  // declared in. Thai requests lead with the head verb ("ช่วยตรวจ TOR งานจ้าง
  // ออกแบบ...") and trail with objects and subordinate clauses ("...และสรุป
  // evidence gap"), so the earliest keyword usually carries the intent.
  // A later keyword only overrides it when it is far more specific — at least
  // twice as long — which protects phrases like "สัมภาษณ์ลูกค้า" from a short
  // generic keyword ("ถาม") that merely sits inside an earlier word.
  const matches = [];
  for (const [intent, keywords] of Object.entries(INTENT_KEYWORDS)) {
    for (const kw of keywords) {
      const lowerKw = kw.toLowerCase();
      if (!lowerKw) continue;
      const index = lower.indexOf(lowerKw);
      if (index === -1) continue;
      matches.push({ intent, index, length: lowerKw.length });
    }
  }

  if (matches.length === 0) return 'unknown';

  matches.sort((a, b) => a.index - b.index || b.length - a.length);
  const earliest = matches[0];
  let best = earliest;
  for (const match of matches) {
    if (match.length >= earliest.length * 2 && match.length > best.length) {
      best = match;
    }
  }

  return best.intent;
}

/**
 * Extract distinct file extensions from a list of filenames
 * @param {string[]} filenames 
 * @returns {string[]} Extensions without leading dot (e.g. ['docx', 'xlsx'])
 */
export function extractFileTypes(filenames = []) {
  const exts = new Set();
  for (const f of filenames) {
    const ext = extname(f).replace(/^\./, '').toLowerCase();
    if (ext) exts.add(ext);
  }
  return Array.from(exts);
}

/**
 * Build context object for router scoring
 * @param {object} params
 * @returns {object}
 */
/**
 * Remove a deliverable the employee explicitly declined ("ไม่ต้องทำ TOR นะ แค่
 * ช่วยสรุปประชุม") so it cannot win routing. Only a negation followed by a
 * deliverable is removed; descriptive negatives ("ไม่ตรงสเปก") stay, because
 * they are the content of the request.
 */
const DECLINED_DELIVERABLE = /(?:ยังไม่ต้อง|ไม่ต้อง(?!รอ)|ไม่ได้ต้องการ|ไม่เอา|ไม่ใช่)\s*(?:ทำ|เขียน|ร่าง|สร้าง|ใช้|ขอ)?\s*[^\s,;]+(?:\s*(?:นะ|ครับ|ค่ะ|คะ))?/g;

export function stripDeclinedDeliverables(promptText = '') {
  return String(promptText).replace(DECLINED_DELIVERABLE, ' ');
}

export function buildContext({
  path = '',
  filenames = [],
  promptText = '',
  team = '',
  cluster = '',
}) {
  const routedText = stripDeclinedDeliverables(promptText);
  const intent = inferIntentFromText(routedText);
  const fileTypes = extractFileTypes(filenames);

  return {
    path,
    filenames,
    fileTypes,
    text: routedText,
    intent,
    team,
    cluster,
  };
}

/**
 * Inspect cheap contextual signals without loading entire files into memory:
 * - Active file name and path
 * - First 10 lines or frontmatter snippet of active document
 * - Project README title snippet or package.json description snippet
 * @param {object} params
 * @returns {{
 *   fileName: string,
 *   extraText: string,
 *   extraFileTypes: string[],
 *   pathSignal: string
 * }}
 */
export function inspectCheapContext({
  currentFile = '',
  openFiles = [],
  snippet = '',
  projectTitle = '',
  currentPath = '',
} = {}) {
  const extraFileTypes = extractFileTypes([...openFiles, currentFile].filter(Boolean));
  const fileBase = currentFile ? basename(currentFile) : '';
  const textSignals = [fileBase, snippet, projectTitle].filter(Boolean).join(' ');
  const pathSignal = currentPath || (currentFile && (currentFile.includes('/') || currentFile.includes('\\')) ? dirname(currentFile) : '');

  return {
    fileName: fileBase,
    extraText: textSignals,
    extraFileTypes,
    pathSignal,
  };
}

/**
 * Perform Cheap Context Disambiguation when a candidate is in AMBIGUOUS tier (0.50 - 0.79)
 * Instead of asking the user immediately, rescore using cheap context signals.
 * @param {object} skill
 * @param {object} baseContext
 * @param {object} cheapContextSignals
 * @param {object} scoringOptions
 * @returns {{
 *   rescored: object,
 *   disambiguated: boolean,
 *   reason: string
 * }}
 */
export function rescoreWithCheapContext(skill, baseContext, cheapContextSignals = {}, scoringOptions = {}) {
  const enrichedText = [baseContext.text, cheapContextSignals.extraText].filter(Boolean).join(' ');
  const combinedFileTypes = Array.from(new Set([
    ...(baseContext.fileTypes || []),
    ...(cheapContextSignals.extraFileTypes || []),
  ]));
  const enrichedPath = cheapContextSignals.pathSignal || baseContext.path;

  const enrichedContext = {
    ...baseContext,
    path: enrichedPath,
    text: enrichedText,
    fileTypes: combinedFileTypes,
  };

  const rescored = scoreSkillCandidate(skill, enrichedContext, scoringOptions);
  const disambiguated = rescored.tier === 'HIGH';

  return {
    rescored,
    disambiguated,
    reason: disambiguated
      ? `Disambiguated via cheap context (${cheapContextSignals.fileName || 'metadata'}) to HIGH tier (${rescored.score})`
      : `Remains in ${rescored.tier} tier (${rescored.score}) after cheap context inspection`,
  };
}
