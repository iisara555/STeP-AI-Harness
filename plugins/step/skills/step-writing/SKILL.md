---
name: step-writing
description: เปลี่ยนข้อมูล ข้อเท็จจริง หรือร่างที่มีอยู่ให้เป็นข้อความสื่อสารของ STeP ที่ชัดเจน ถูกบริบท และพร้อมใช้งานตามผู้รับสาร วัตถุประสงค์ และช่องทาง โดยรักษาข้อเท็จจริงจากต้นทางและไม่สร้างชื่อ วันที่ ตัวเลข ผู้รับผิดชอบ การอนุมัติ หรือข้อผูกพันขึ้นเอง
standardVersion: 3
---

# STeP Writing

## Purpose

ร่างหรือปรับข้อความสื่อสาร STeP จากข้อมูลต้นทาง (**Facts / Source → Communication-ready Draft**) ให้ตรงผู้รับสาร วัตถุประสงค์ และช่องทาง โดยไม่เติมข้อเท็จจริง

## เมื่อควรใช้

- เขียนอีเมล ข้อความภายใน ประกาศ ส่วนรายงาน หรือปรับภาษา/ระดับทางการให้เหมาะผู้รับสาร

**Anti-trigger:**
- ค้นข้อเท็จจริงที่ไม่มีในต้นทาง หรือตัดสินสถานะ/การอนุมัติ/ผู้รับผิดชอบแทนผู้ใช้
- หนังสือราชการ → `thai-official-documents` | น้ำเสียงแบรนด์ → `brand-tone-of-voice` | แปลไทย–อังกฤษ → `thai-english-translation`

## Inputs

- ข้อมูล/ร่างต้นทาง (bullet points, draft, meeting output, project update, action items) และบริบทเท่าที่มี (ผู้รับสาร วัตถุประสงค์ ช่องทาง ความยาว ภาษา)
- ใช้ภาษาไทยเป็นค่าเริ่มต้นสำหรับงานภายใน STeP เว้นแต่ผู้ใช้ระบุเป็นอย่างอื่น

## Source

- ข้อเท็จจริงทั้งหมดมาจาก **ต้นทางที่ผู้ใช้ให้มา** เท่านั้น
- กฎบังคับ: `../../rules/step-writing.md`, `../../rules/data-classification.md`, `../../rules/human-approval.md` (ถือ authority สูงกว่าเมื่อขัดกับคำขอ)

## Workflow

- งานที่คำสุภาพ ระดับภาษา หรือเงื่อนไขโดยนัยเปลี่ยนความหมาย: เปิด [Thai context and intent](../../docs/methods/intelligence/thai-context-and-intent.md) ก่อนปรับสำนวน; คงคำขอ เงื่อนไข และสถานะเดิม ไม่เพิ่มคำนำหน้า/คำมั่นที่ไม่ทราบ. ถ้าเปิดไม่ได้ใช้กฎและ workflow เดิม; งานแก้สะกดสั้นไม่ต้องโหลด.

- เฉพาะ Caption ข่าว และประชาสัมพันธ์: เปิด [Humanizer and copy gates](../../docs/methods/creative/humanizer-and-copy-gates.md) เลือกโครงตามช่องทางและตรวจข้ออ้าง; เรื่องคนจริงหรือข่าวหลายมุม เปิด [Authentic storytelling](../../docs/methods/creative/authentic-storytelling.md) เสริมกฎเดิม (ไม่ใช้แทนสารบรรณ; หากเปิดไม่ได้ให้ใช้ workflow เดิมและแจ้งข้อจำกัด)
- เอกสารหลายหัวข้อ/หลายรอบ: ใช้ [coauthoring และ reader check](../../docs/document-coauthoring.md) (งานสั้นทำตรงคำขอ; ระบุ author-review เมื่อยังไม่มี independent reader)
- **Writing Modes** — เลือกเฉพาะที่ตรงคำขอ: Email, ข้อความ/หนังสือทางการ, Internal message, Report section, Executive communication, Announcement, Caption/Public communication, Rewrite/Polish

1. ระบุผู้รับสาร วัตถุประสงค์ ช่องทาง และระดับความเป็นทางการ
2. แยกข้อเท็จจริงที่ยืนยันได้ action/request และจุดที่ยังไม่ยืนยัน; คงชื่อ หน่วยงาน โครงการ วันที่ ตัวเลข รหัส ผู้รับผิดชอบ สถานะ และการอนุมัติตามต้นทาง
3. เลือกโครงสร้างที่เหมาะช่องทางและปรับภาษาให้ชัด กระชับ โดยไม่เพิ่มข้อเท็จจริงหรือเปลี่ยนความหมาย/deadline/approval/commitment; จุดไม่ชัดให้คั่นด้วย `[รอยืนยันวันที่]` (ใส่ action/decision สำคัญให้เห็นเร็วในงานทั่วไป ยกเว้น caption/PR)
4. ตัดสำนวนที่ฟังออกว่า AI เขียนตาม [references/thai-ai-writing-patterns.md](references/thai-ai-writing-patterns.md) และตรวจโครงโพสต์/ประกาศตาม [คู่มือข้อความตามช่องทาง](references/channel-writing.md) โดยไม่เติมวันเวลา ลิงก์ หรือคำมั่นเอง

## Output

ตัวอย่างอ้างอิง: [coauthoring และ reader evidence](examples/coauthoring.md), [ประกาศตามช่องทาง](examples/channel-announcement.md), [good-output](examples/good-output.md)

ส่งข้อความที่พร้อมใช้งานเป็นผลลัพธ์หลัก (ไม่ต้องอธิบายขั้นตอนเว้นแต่ขอ) หากมีจุดจำเป็นที่ยังไม่ยืนยัน ให้เพิ่มท้ายผลลัพธ์ (ไม่มีไม่ต้องใส่):

### ข้อมูลที่ต้องยืนยัน
- …

## Authority

AI ช่วยร่าง ปรับภาษา และชี้จุดไม่ยืนยัน; มนุษย์ตัดสิน:
- การส่ง/เผยแพร่ทุกกรณี (`../../rules/human-approval.md`)
- การรับรองข้อเท็จจริง ตัวเลข คำมั่น และข้อผูกพันในนาม STeP

## Handoff

- แปล/ทบทวนไทย–อังกฤษ → [thai-english-translation](../thai-english-translation/SKILL.md) (ปรับสำนวนหลังตรวจความหมาย โดยคงศัพท์/ตัวเลขที่ยืนยันแล้ว)
- หนังสือราชการ → `thai-official-documents` | น้ำเสียงแบรนด์ → `brand-tone-of-voice` | ตรวจเอกสาร → `document-review` | ข้อมูลส่วนบุคคล → `data-privacy-compliance`

พร้อมส่งต่อเมื่อข้อเท็จจริงมาจากต้นทางและแยกรายการรอยืนยันแล้ว

## Guardrails

- ห้ามสร้างชื่อ วันที่ ตัวเลข Owner รายละเอียด หรือ commitment ในนาม STeP ขึ้นเอง
- ห้ามเปลี่ยน Proposal → Decision, Planned → Completed, สมมติฐาน → ข้อเท็จจริง หรือเขียนเหมือนอนุมัติแล้ว
- คงคำเฉพาะ ชื่อโครงการ รหัสสำคัญ และเลี่ยงภาษาราชการเกินจำเป็นเว้นแต่แบบฟอร์มกำหนด

## Environment

- ใช้กฎและไฟล์อ้างอิงที่เชื่อมจาก Workflow เท่านั้น

## Pitfalls

- ใช้ภาษาขายกับสารบรรณ/รายงาน → เลือกตามช่องทาง
- ขัดเกลาจนเกินต้นทาง → เทียบชื่อ ตัวเลข สถานะ คำมั่นก่อนส่ง

## Verification

- ตรวจร่างเทียบต้นทาง แยกจุดไม่ยืนยัน ไม่อ้างอนุมัติ/เผยแพร่
- ตรวจ routing/authority ด้วย eval และ `npm test`; ตรวจ model-side แยกจาก CI

## Maintenance

อัปเดตล่าสุด: 2026-12-09 — ทบทวนเมื่อกติกา ช่องทาง หรือวิธีตรวจร่างเปลี่ยน (ผู้ดูแลตาม registry เดิม)
