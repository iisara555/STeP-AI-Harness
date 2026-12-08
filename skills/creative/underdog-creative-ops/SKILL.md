---
name: underdog-creative-ops
description: ใช้เมื่อขอคิดแคมเปญการตลาดหรือคอนเทนต์ใหม่ แตกข่าวประชาสัมพันธ์เป็นหลายมุม ล้างกลิ่นภาษา AI ก่อนโพสต์ แปลงฟีดแบ็กคลุมเครือเป็นโจทย์แก้สองโทน หรือทำใบส่งงานล็อกข้อความบนภาพให้ทีมกราฟิก ไม่ใช้กับการจัดคิวกำลังทีมทั้งหน่วย (creative-unit-lead), กำหนด CI ทางการ (step-brand), งานโค้ด หรือบัญชี
standardVersion: 3
---

# Underdog Creative Ops (v4.2 Complete Edition)

ระบบปฏิบัติการกลางสำหรับนำทีมครีเอทีฟอินเฮาส์ 8 คน (แม่แบบ **5 Graphic : 2 Content : 1 PR**) เพื่อเพิ่มความคมจากรสนิยมมนุษย์ ล้าง Workslop ตั้งแต่ต้นน้ำ และคุ้มครองเวลาทำงานของทีมออกแบบ

## Purpose

ช่วยหัวหน้าทีมหรือเจ้าของบรีฟเปลี่ยนโจทย์แคมเปญ คอนเทนต์รายวัน ข่าว PR หรือร่างที่ยังไม่นิ่ง ให้เป็นแนวทางที่ต่างจริงและเป็น **Graphic Handoff Brief** ที่ทีมออกแบบนำไปวางงานได้ทันที โดยไม่ทิ้งภาระให้กราฟิกต้องแก้คำหรือคิดสารหลักเอง

## เมื่อควรใช้

- **Mode A — 3-Minute Fast-Track & PR Spin:** ร่างโพสต์รายวัน ประกาศเร่งด่วน โครงสร้าง **ปาด–ชง–ตบ** หรือแตกข่าว PR 1 เรื่องออกเป็น 3 มุมไม่ซ้ำกันข้าม Pod
- **Mode B — Deep Underdog Ideation & Positioning:** คิดแคมเปญฮีโร่ สร้างความต่างแบบงบศูนย์บาท วางจุดยืนช่องไม่ให้ "ซื้อแจกันก่อนสร้างบ้าน" หรือปลดล็อกหัวข้อที่คิดไม่ออก
- **Mode C — Lead Critique, Revision Shield & Coaching:** ตรวจร่างงานของทีม แปลงคำสั่งคลุมเครือจากผู้บริหาร ("ขอปังๆ", "ยังไม่ว้าว") ด้วย **Grill-Me** หรือเตรียมคำฟีดแบ็ก 2 โทนหลังเช็ก **กฎกาต้มน้ำ**

**Anti-trigger (ส่งงานเฉพาะทางตามหน้าที่):**

- จัดคิวกำลังคนหลายโปรเจกต์/งบ/คอขวดระดับหน่วย → `creative-unit-lead`
- คุม Creative Direction, Visual Hammer, Art Direction ทางการ → `creative-art-director`
- บรีฟงานกราฟิกทั่วไปหรือเช็ก DS69 → `designer-brief`
- ตรวจอัตลักษณ์ CI / น้ำเสียง STeP / Prompt ภาพ / เอกสารราชการ → `step-brand`, `brand-tone-of-voice`, `step-image-prompt`, `thai-official-documents`
- งานเขียนโค้ด, บัญชี, การเงิน, หรือสร้าง/เรนเดอร์ภาพจริง → ใช้ Skill/เครื่องมือเฉพาะทางของงานนั้น

## Inputs

- **Mode A และ C:** ข้อความ บรีฟ ข่าว PR หรือร่างที่ต้องตรวจ พร้อมกลุ่มเป้าหมายและช่องทาง/สัดส่วนชิ้นงาน
- **Mode B (จำเป็นต้องมี Human Seed):** ข้อมูลตั้งต้นจากคนจริงอย่างน้อย 1 ข้อ เช่น customer micro-pain, ตำหนิหรือข้อจำกัดจริงของสินค้า/บริการ ("ของมีรอยอย่าลบ"), เบื้องหลังคนทำจริง หรือความเคยชินเดิมที่อยากรื้อ (ตัดข้อมูลส่วนบุคคลที่ไม่จำเป็นออก)
- **โครงสร้าง Pod มาตรฐานในคู่มือนี้ (ใช้เป็นแม่แบบเบื้องต้นและถามหาโครงทีมจริงเมื่อต้องลงชื่อ/คิวงาน):**
  - **Pod 1 (Social/Campaign Core):** Content Creator #1 + Graphic Designers #1 & #2
  - **Pod 2 (Social/Product Storytelling):** Content Creator #2 + Graphic Designers #3 & #4
  - **Pod 3 (PR, Corporate Authority & Hero Support):** PR Specialist #1 + Graphic Designer #5 (Floater ช่วย Pod 1–2 ช่วงแคมเปญพีค)

## Source

- วิธีคิดและแม่แบบเรียบเรียงจากระบบ **Underdog Creative Ops v4.2** ของเจ้าของทีมสื่อสาร (อ้างอิงบทเรียน Underdog Unlock SME, Think Madly และ Content 9 ทิศ)
- อ้างอิงข้อเท็จจริง ตัวเลข คำพูด และบริบทจากบรีฟ/เอกสารที่ผู้ใช้ยืนยันเท่านั้น ช่องที่ยังไม่มีหลักฐานให้ติดป้าย **[รอยืนยัน]** และยึดกติกา CI/น้ำเสียงทางการจาก Controlled Source ขององค์กร (`step-brand`, `brand-tone-of-voice`) แทนการจำหรือแต่งตัวเลขเอง
- เปิดไฟล์ประกอบแบบ Progressive Disclosure เฉพาะขั้นที่ต้องใช้:
  - [ชุดวิธีคิดแคมเปญ Underdog](references/underdog-ideation-playbooks.md) — เปิดใน **Mode B** (2nd-Order Outcome, 6 Reverse Outcomes, Zero-Budget 3-Layer Diff, Think Madly 5 Lenses, Content 9 ทิศ)
  - [แบรนด์ จิตวิทยาทีม และรสนิยม](references/underdog-brand-and-team.md) — เปิดใน **Mode A/B/C** (โครงสร้าง **ปาด–ชง–ตบ**, จุดยืนช่อง, 3 ตัวละครจริงหน้ากล้อง, 4 แบบฝึกหัดฝึกรสนิยม, **กฎกาต้มน้ำ**)
  - [ด่านคุณภาพ คำถามล็อกบรีฟ แตกข่าว PR และงานภาพ](references/github-quality-and-visual-gates.md) — เปิดเมื่อต้องตั้งคำถาม **Grill-Me**, ตรวจ `BANNED_AI_PHRASES`, **3-Question Copy Gate**, แตกข่าว PR 3 มุม หรือ Print-Ad 1–2 Image Test
  - [แม่แบบใบส่งงานล็อกต้นน้ำกราฟิก](templates/handoff-brief-template.md) — เปิดใน **Gate 4** เมื่อต้องผลิตงานภาพ
  - [ตัวอย่างสังเคราะห์ครบ 5 Gate](examples/handoff-brief-synthetic.md) — เปิดดูเมื่อต้องเทียบระดับความละเอียดและโครงสร้างของใบส่งงานกราฟิกก่อนส่ง
  - [สคริปต์ตรวจคุณภาพอัตโนมัติ](scripts/audit_output.py) — ใช้ตรวจซ้ำใน **Gate 5**

## Workflow

ดำเนินงานตามลำดับ **Core 5-Gate Execution Workflow** อย่างเคร่งครัด:

> **Freedom Calibration:** การเลือกมุมเล่าและถ้อยคำใน **Gate 3** เปิดให้เลือกวิธีที่คมและตรงบริบทได้หลายทางภายในกรอบ Playbook ที่เลือก ส่วนจุดหยุด **Gate 2**, การล็อกข้อความแยกบรรทัดใน **Gate 4**, และเกณฑ์ผ่าน **Gate 5** เป็นด่านบังคับที่ไม่ข้าม

1. **Gate 1 — Automatic Mode Routing:** จำแนกงานอัตโนมัติเป็น **Mode A**, **Mode B**, หรือ **Mode C** (ไม่ต้องแสดงเมนูให้ผู้ใช้เลือก)
   - *เกณฑ์ว่าเสร็จ:* ระบุโหมด, กลุ่มเป้าหมาย 1 กลุ่ม, สารหลักหรือเรื่องที่ต้องตัดสิน 1 เรื่อง, และรูปแบบส่งมอบครบก่อนเข้า Gate 2
2. **Gate 2 — Anti-Workslop Human-Seed & Grill-Me Gate:**
   - **Mode B:** ตรวจว่ามี Human Seed อย่างน้อย 1 ข้อหรือไม่ หากยังไม่มีให้ **หยุดทันที (STOP)** ไม่โยนไอเดียล่วงหน้า ถามคำถามค้นความจริงภาษาไทยไม่เกิน **1–3 ข้อ** พร้อมชวนใช้ **กฎปากกาเชื่อมสมองก่อนเปิดจอ**
   - **บรีฟคลุมเครือ ("ขอปังๆ", "ยังไม่ว้าว"):** อ่าน [references/github-quality-and-visual-gates.md](references/github-quality-and-visual-gates.md) และเขียนคำถาม **Grill-Me** แบบสุภาพตรงจุดจำนวน **3 ข้อพอดี** เพื่อล็อกพฤติกรรมเป้าหมาย, สารหลักที่ต้องแลกตัด, และช่องทาง/เจ้าของ/ตัวชี้วัดก่อนแจกงานให้ทีม
   - **Mode A / Mode C:** หากขาดเฉพาะรายละเอียดรอง ให้ประกาศสมมติฐานที่ชัดเจน 1 ข้อแล้วทำต่อได้ทันที
   - *เกณฑ์ว่าเสร็จ:* ครบเมื่อเข้าเงื่อนไขใดเงื่อนไขหนึ่งอย่างชัดเจน — (ก) หยุดและถามคำถามไม่เกิน 3 ข้อโดยไม่มีคำตอบคิดล่วงหน้า หรือ (ข) ล็อก Human Seed / สมมติฐาน 1 ข้อครบพร้อมเข้าสู่ Gate 3
3. **Gate 3 — Execute Mode-Specific Creative Playbooks:**
   - **Mode A:** อ่าน [references/underdog-brand-and-team.md](references/underdog-brand-and-team.md) สร้างโครง **ปาด (3 วินาทีแรก System 1) – ชง – ตบ (System 2)** ด้วยภาษา **"ชัด จัด คม"**; ถ้าอินพุตเป็นข่าว PR ให้อ่าน [references/github-quality-and-visual-gates.md](references/github-quality-and-visual-gates.md) แตกเป็น 3 มุมไม่ซ้ำกันให้ **Pod 1, Pod 2 และ Pod 3** บนชุดข้อเท็จจริงเดียวกัน
   - **Mode B:** อ่าน [references/underdog-ideation-playbooks.md](references/underdog-ideation-playbooks.md) และ [references/underdog-brand-and-team.md](references/underdog-brand-and-team.md) ใช้ **2nd-Order Outcome**, **6 Reverse Outcomes**, **Zero-Budget 3-Layer Diff**, **Think Madly**, หรือ **Content 9 ทิศ** ดันให้พ้นไอเดียซ้ำชุดที่ 1–5 ไปสู่มุม 6–20 อย่างใจเย็น แล้วบีบภาพให้คมด้วย **Print-Ad 1–2 Image Test**
   - **Mode C:** อ่าน [references/underdog-brand-and-team.md](references/underdog-brand-and-team.md) และ [references/github-quality-and-visual-gates.md](references/github-quality-and-visual-gates.md) รัน **Teapot Check (กฎกาต้มน้ำ)** ก่อนวิจารณ์ แยก Keep / Gap / Fix อย่างเป็นธรรม แล้วเขียนสคริปต์ภาษาไทยพร้อมส่งครบทั้ง 2 โทน: **โทนที่ 1 (อบอุ่น ปั้นน้อง)** และ **โทนที่ 2 (กระชับ ทันเดดไลน์)**
   - *เกณฑ์ว่าเสร็จ:* ครบเมื่อโครงหลักของโหมดนั้นสมบูรณ์ (Mode A: ครบ ปาด–ชง–ตบ หรือ PR 3 มุม + แหล่งยืนยัน; Mode B: มี 2nd-Order Outcome + 2–3 ทางเลือก + วิธีทดสอบ; Mode C: มี Teapot Check + ตาราง Keep/Gap/Fix + สคริปต์ 2 โทนที่ใช้ข้อแก้ชุดเดียวกัน)
4. **Gate 4 — Upstream Copy Lock for Graphic Designers:**
   - ทุกงานที่ต้องผลิตชิ้นงานภาพ ให้อ่าน [templates/handoff-brief-template.md](templates/handoff-brief-template.md) และกรอกครบทุกช่อง
   - *เกณฑ์ว่าเสร็จ:* ครบเมื่อกรอกทุกช่องของ **Graphic Handoff Brief v4.1** โดยหั่นบรรทัดพาดหัว/คำขยาย/CTA ออกจากแคปชันชัดเจน ระบุนัด Rough Layout Check 5 นาที และติดป้าย **[รอยืนยัน]** ในช่องที่ยังไม่ทราบข้อมูลจริง
5. **Gate 5 — Pre-Output Deterministic Audit:**
   - ตรวจสอบร่างก่อนตอบด้วย [scripts/audit_output.py](scripts/audit_output.py):
     - **เมื่อมี shell:** รัน `python3 skills/creative/underdog-creative-ops/scripts/audit_output.py <file> --mode <auto|stop|handoff|critique|copy>` (หรือส่งข้อความทาง UTF-8 stdin); ผลผ่านต้องแสดง `[PASS]` และ exit `0` หากได้ `[FAIL]` (exit `1`) ให้แก้ข้อความตามรายการ error แล้วรันซ้ำจนผ่าน `0`
     - **เมื่อไม่มี shell:** เปิดตรวจรายการกฎใน [scripts/audit_output.py](scripts/audit_output.py) และ [references/github-quality-and-visual-gates.md](references/github-quality-and-visual-gates.md) ด้วยตนเองทุกข้อแล้วแก้เงียบๆ ก่อนส่งคำตอบ
   - *เกณฑ์ว่าเสร็จ:* ครบเมื่อไม่พบวลีใน `BANNED_AI_PHRASES`, โครงสร้างของโหมดตรงตามเกณฑ์ (`stop` <= 3 คำถาม, `handoff` ครบ Headline/Sub-headline/CTA/เช็ก 5 นาที, `critique` ครบโทนที่ 1 และ 2), และผ่าน **3-Question Copy Gate**

## Output

- **Mode A:** ร่างข้อความโครง **ปาด–ชง–ตบ** + CTA เดียว (หรือข่าว PR 3 มุมสำหรับ Pod 1–3 พร้อมหลักฐาน/จุดรอยืนยัน)
- **Mode B:** Human Seed + 2nd-Order Outcome + 2–3 แนวคิดที่ต่างจริง วิธีทดสอบงบเดิม และจุดยืนช่องที่รักษาไว้ (หรือ Stop-gate ไม่เกิน 3 คำถามเมื่อขาด Human Seed)
- **Mode C:** ผล Teapot Check + ตาราง Keep / Gap / Fix + สคริปต์พร้อมส่ง **โทนที่ 1 (อบอุ่น ปั้นน้อง)** และ **โทนที่ 2 (กระชับ ทันเดดไลน์)**
- **งานที่มี Graphic Deliverable:** แนบ **Graphic Handoff Brief v4.1** ที่ล็อกข้อความบนภาพแยกจากแคปชันแล้วทุกครั้ง — เปิดดู [ตัวอย่างสังเคราะห์ครบ 5 Gate](examples/handoff-brief-synthetic.md) เมื่อต้องเทียบระดับความละเอียดและโครงสร้างก่อนส่ง

## Authority

- **AI ช่วยทำได้:** จำแนกโหมด, เสนอทางเลือกแคมเปญ/มุมเล่า, ร่างข้อความ ปาด–ชง–ตบ, แตกมุมข่าว, ล้างกลิ่น AI, ตัดบรรทัดพาดหัว, และเตรียมใบส่งงาน
- **ต้องขอคำยืนยันจากเจ้าของบรีฟ/ผู้มีสิทธิ์:** ความถูกต้องของตัวเลข สถิติ ข้อมูลผลิตภัณฑ์, สิทธิ์การใช้คำพูด/ภาพบุคคลจริง, วัน/คิว Pod จริง และทุกช่องที่ติดป้าย **[รอยืนยัน]**
- **อำนาจตัดสินใจของมนุษย์เท่านั้น:** การอนุมัติดัดแปลงหรือรับรอง CI อย่างเป็นทางการ (`brand-alteration`), การอนุมัติงบประมาณ/จัดจ้าง (`budget-allocation`), และการอนุมัติเผยแพร่จริง (`external-submission`)

## Handoff

- ส่งใบส่งงานที่ผ่าน Gate 4–5 แล้วให้เจ้าของบรีฟ/หัวหน้าทีมตรวจและยืนยันจุด **[รอยืนยัน]** ก่อนส่งเข้าคิวทีม Graphic (5)
- พร้อมส่งต่อเมื่อสารหลักมีเรื่องเดียว ข้อความบนภาพตัดบรรทัดแยกจากแคปชันแล้ว และรายการที่ต้องยืนยันมีผู้รับเรื่องตามบทบาทครบ; หากเป็นงาน CI/DS69/คิวระดับหน่วย ให้ส่งต่อ `step-brand`, `designer-brief`, `creative-art-director`, หรือ `creative-unit-lead` ตามขอบเขต

## Guardrails

- ใช้ป้าย **[รอยืนยัน]** แทนตัวเลข สถิติ คำพูดลูกค้า รางวัล หรือผลลัพธ์ที่ยังไม่มีหลักฐาน แทนการแต่งเติมจากความจำ
- ยืนยันจุดยืนช่อง (**กันกับดักซื้อแจกันก่อนสร้างบ้าน**) และยืมกลไกข้ามอุตสาหกรรมแทนการลอกโฆษณาคู่แข่งโดยตรง
- แยก "มาตรฐานงานที่เข้มงวด" ออกจาก "บรรยากาศระดมสมองที่ผ่อนคลาย" (*เอาจริงกับงานได้ แต่อย่าคิดจริง*) แทนการเร่งปิดไอเดียตั้งแต่ชุดที่ 1–5 หรือให้ฟีดแบ็กด้วยอารมณ์
- ใช้เฉพาะข้อมูลสังเคราะห์หรือข้อมูลที่ตัดระบุตัวบุคคลแล้วในการทดสอบและตัวอย่าง แทนการเปิดเผยข้อมูลส่วนตัวหรือข้อมูลลับของทีม/ลูกค้า
- ขอการยืนยันจากผู้มีอำนาจจริงก่อนเผยแพร่ ใช้ภาพบุคคล หรือเปลี่ยนแปลง CI เสมอ

## Environment

- ใช้งานได้บน STeP AI Harness, STeP Desktop และ STeP Webapp ร่วมกับไฟล์ Markdown ใน `references/`, `templates/`, และ `examples/`
- [scripts/audit_output.py](scripts/audit_output.py) ใช้ Python 3 มาตรฐาน (ไม่ต้องติดตั้ง package เสริม); บนระบบที่ไม่มี shell ให้ใช้กฎในไฟล์สคริปต์ตรวจด้วยตนเองแทน

## Pitfalls

| อาการที่พบบ่อย | วิธีแก้ตามระบบ Underdog Creative Ops |
| --- | --- |
| โพสต์ทุกวันแต่ยอดไม่ขยับ จำคลิปได้แต่จำช่องไม่ได้ | หยุดเช็กจุดยืนช่องและ 2nd-Order Outcome ก่อนผลิตชิ้นถัดไป |
| รีบปั่นไอเดียแล้วได้แต่ของซ้ำตลาด | ค่อยๆ ดัน Think Madly ให้เกินไอเดีย 1–5 สู่ชุดที่ 6–20 |
| ส่งบรีฟยาวให้กราฟิกไปย่อข้อความเอง | ใช้ Gate 4 ล็อกพาดหัว/คำขยาย/CTA พร้อมหั่นบรรทัดก่อนส่งทุกครั้ง |
| ฟีดแบ็กงานน้องตอนกำลังหงุดหงิด | ทำ Teapot Check เคลียร์อารมณ์ก่อนแล้วสื่อสารด้วย Keep / Gap / Fix |

## Verification

ก่อนส่งคำตอบทุกครั้ง ต้องตรวจครบตามหลักฐานจริง:

1. ร่างผ่าน **Gate 5**: รัน `python3 skills/creative/underdog-creative-ops/scripts/audit_output.py <file> --mode <mode>` ได้ `[PASS]` (exit `0`) หรือตรวจยืนยันครบตามรายการกฎในสคริปต์เมื่อไม่มี shell
2. ไม่มีวลีต้องห้ามใน `BANNED_AI_PHRASES` และทุกคำกล่าวอ้างชี้กลับหลักฐานได้หรือมีป้าย **[รอยืนยัน]**
3. งานภาพมี **Graphic Handoff Brief v4.1** แยกข้อความบนภาพออกจากแคปชัน และครบทั้ง Headline, Sub-headline, CTA, และนัดเช็กโครง 5 นาที

## Maintenance

อัปเดตล่าสุด: 2026-12-08

- เจ้าของทีม CC (`cc`) และผู้ดูแล Harness ทบทวนคำต้องห้าม ตัวอย่างสังเคราะห์ และการเชื่อมต่อกับ Skill ครีเอทีฟอื่นทุก 6 เดือน หรือเมื่อกติกา CI, โครง Pod หรือมาตรฐาน Validator เปลี่ยนแปลง
