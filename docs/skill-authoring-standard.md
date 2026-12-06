# STeP Skill Authoring Standard

สถานะ: Pilot governance standard สำหรับการสร้างและปรับ Skill ใน STeP AI Harness

## หลัก

1. ตรวจของเดิมก่อนสร้างใหม่
2. Skill = atomic reusable capability; Playbook = composite flow; Rule = cross-cutting rule; Registry = changing organization knowledge; Action = side effect
3. `name` + `description` เป็น routing metadata จึงต้องระบุ trigger ชัดและไม่กว้างเกินไป
4. SKILL.md ใช้ progressive disclosure: core สั้นพอใช้งาน รายละเอียดไป references/scripts/templates/assets
5. Mutable rule/fact ต้อง resolve จาก Controlled Source ไม่ hard-code เป็น current truth ใน Skill
6. ทุก Skill ต้องมี Source, Authority และ Handoff boundary ตามความเสี่ยง
7. ก่อน merge Skill ใหม่ต้องมี eval ครบ positive / anti-trigger / collision / missing-source และตัวอย่างคำตอบที่ดีตามหัวข้อ Eval และตัวอย่าง
8. `approvedBy` ระบุ **บทบาทที่ต้องอนุมัติ** ไม่ใช่หลักฐานว่าอนุมัติแล้ว; `stage: approved` ต้องมี explicit owner-review evidence ที่ตรวจย้อนหลังได้

## Flow

```text
Need
 ↓
Skill / Playbook / Rule / Registry / Action?
 ↓
Baseline
 ↓
Author Skill Contract
 ↓
Registry + Router + Sources
 ↓
Routing / Collision / Source / Authority tests
 ↓
Evidence Review
 ↓
Pilot
```

รายละเอียดเชิงปฏิบัติอยู่ที่ `skills/common/step-skill-authoring/`.

## Skill Standard v3

Skill ใหม่ใช้ `standardVersion: 3` ใน frontmatter และมีหัวข้อระดับ `##` ครบ 13 หัวข้อ เริ่มจาก 9 หัวข้อพื้นฐานของ v2

1. `Purpose`
2. `เมื่อควรใช้`
3. `Inputs`
4. `Source`
5. `Workflow`
6. `Output`
7. `Authority`
8. `Handoff`
9. `Guardrails`

- `Source` ระบุแหล่งข้อมูลที่ต้องตรวจ หรือระบุว่าไม่มีแหล่งข้อมูลภายนอกที่จำเป็น
- `Authority` แยกสิ่งที่ AI ทำได้ สิ่งที่ต้องขอคำยืนยัน และการตัดสินใจที่เป็นอำนาจมนุษย์
- `Handoff` ระบุปลายทางหรือเกณฑ์ว่าเมื่อไรงานพร้อมส่งต่อ

v3 เพิ่มอีก 4 หัวข้อเพื่อให้ทำซ้ำและตรวจผลได้ตาม [กฎการเรียนรู้และการตรวจผล](../rules/learning-and-verification.md)

1. `Environment` — path ระบบ เครื่องมือ หรือคำสั่งที่ต้องใช้ ถ้าไม่มีให้เขียนว่าไม่มี
2. `Pitfalls` — ปัญหาที่มักเกิดและวิธีแก้ที่ตรวจแล้ว
3. `Verification` — หลักฐานที่ต้องมีก่อนบอกว่างานเสร็จ เช่น ผลคำสั่ง ผลทดสอบ หรือการอ่านผลกลับมาตรวจ
4. `Maintenance` — ต้องมีบรรทัด `อัปเดตล่าสุด: YYYY-MM-DD` (ปี ค.ศ.; ใช้ `Last updated:` ได้) และบอกว่าเมื่อไรต้องแก้ Skill

- Skill v2 เดิมยังใช้ได้ ให้ยกเป็น v3 เมื่อแก้เนื้อหาที่มีผลต่อการทำงาน
- frontmatter รับเฉพาะ `name`, `description` และ `standardVersion` ให้เก็บวันที่ไว้ใน `Maintenance` และปรับเมื่อขั้นตอนหรือคำสั่งเปลี่ยน
- `scripts/validate_repo.py`, `test/skill-authoring.test.js` และตัวตรวจ Skill Pack ของพนักงาน (`src/modules/packs/review.js`) ตรวจหัวข้อและบรรทัดวันที่ของ v3
- ดู [ตัวอย่าง Skill v3](../skills/common/step-skill-authoring/SKILL.md)

### ข้อยกเว้นที่บันทึกไว้

- `skills/common/step-router` ได้รับการยกเว้นโครงหัวข้อ เพราะเป็นสเปกอัลกอริทึมของ Router
- บันทึกข้อยกเว้นในหัวข้อนี้ Skill อื่นทุกตัวใน `skills/` ใช้โครง v2 หรือ v3 ตามเวอร์ชันใน frontmatter โดย Skill ใหม่ใช้ v3

## การเขียนสำหรับ Agent

- เขียน `description` ด้วยคำที่ผู้ใช้พูดจริง ระบุเงื่อนไขที่ควรเรียก Skill ขอบเขต และกรณีที่ควรส่งไป Skill หรือ Playbook ใกล้เคียง เก็บขั้นตอนทำงานไว้ใน `Workflow`
- ให้แต่ละขั้นมีเกณฑ์ว่าเสร็จที่ตรวจได้ ระบุผลลัพธ์หรือวิธีตรวจที่ใช้ตัดสิน
- ปรับระดับความละเอียดตามความเสี่ยงของงาน (Freedom Calibration) ให้ Agent เลือกวิธีได้เมื่อหลายวิธีให้ผลตามเกณฑ์ และระบุคำสั่ง ลำดับ และจุดหยุดให้ชัดเมื่องานผิดพลาดง่ายหรือย้อนกลับยาก
- ใช้ Progressive Disclosure โดยเก็บขั้นตอนหลักและ Guardrails ที่ใช้ทุกครั้งใน `SKILL.md` ย้ายรายละเอียดเฉพาะกรณีไป `references/`, `scripts/`, `templates/`, `assets/` หรือ `examples/` ลิงก์ไฟล์ที่ต้องใช้ตรงจากขั้นตอนที่เกี่ยวข้องใน `SKILL.md` พร้อมบอกว่าเปิดหรือรันเมื่อไร ให้ใช้สคริปต์กับขั้นตอนที่ต้องได้ผลเหมือนเดิมเมื่อใช้ข้อมูลเดียวกัน
- ตอน review ให้ตรวจว่าพบไฟล์ที่ต้องใช้ในลิงก์ชั้นเดียวจาก `SKILL.md` ส่วน validator ตรวจว่าไฟล์ปลายทางที่ `SKILL.md` อ้างถึงมีอยู่จริง

เมื่อต้องเขียนหรือตรวจเนื้อหา ให้ใช้ [แนวทางพร้อมตัวอย่าง](../skills/common/step-skill-authoring/references/writing-for-the-agent.md)

## Eval และตัวอย่าง — บังคับใน CI

Skill ใหม่ทุกตัวต้องมีก่อน merge:

1. `evals/skills/<skill>.json` ที่มีเคสครบ 4 มิติ: `positive`, `antiTrigger`, `collision`, `missingSource`
   - `positive` และ `missingSource` ต้องมี `outputAssertions` ที่ตรวจได้จริงจากคำตอบ
   - บันทึกใน `baseline.withoutSkillTypicallyMisses` ว่าคำตอบแบบไม่มี Skill พลาดตรงไหน ถ้าบอกไม่ได้ อาจยังไม่ต้องมี Skill นี้
2. โฟลเดอร์ `examples/` ที่มีตัวอย่างคำตอบที่ดีพร้อมเหตุผล ใช้ข้อมูลสังเคราะห์ และเชื่อมจากหัวข้อ `Output`

`test/skill-evals.test.js` รันส่วน routing ของทุกเคส และตรวจว่า Skill ที่ไม่อยู่ในรายการหนี้มีทั้ง eval และ `examples/`
ส่วน `outputAssertions` ใช้ตรวจคำตอบของโมเดลแบบมี Skill เทียบกับไม่มี Skill ซึ่ง CI ไม่ได้รัน ผลการตรวจให้บันทึกใน `baseline.modelSideRun`

### รายการหนี้ `legacyWithoutEvals`

Skill ที่ถึง `pilot` ก่อนมีกลไกนี้อยู่ใน `legacyWithoutEvals` ของ `manifest/skill-evals.json`

- รายการนี้**ลดได้อย่างเดียว** เพิ่ม eval ให้ Skill ใดต้องลบออกจากรายการในการเปลี่ยนแปลงเดียวกัน
- Skill ใหม่เข้ารายการนี้ไม่ได้ และ test ล้มถ้ารายการยาวเกิน `legacyCeiling`
- การอยู่ในรายการไม่ได้แปลว่า Skill นั้นไม่มี test เลย หลายตัวมี routing และ authority regression อยู่แล้ว แต่ยังไม่มีหลักฐานครบ 4 มิติตามข้อ 7

วิธีเขียน eval และ assertion ที่แยก Skill ออกจาก baseline ได้: `skills/common/step-skill-authoring/references/eval-and-baseline.md`

## Lifecycle

| Stage | ต้องมี |
| --- | --- |
| `draft` | Skill Contract และ registry ครบ ยังไม่แนะนำให้ใช้งานจริง |
| `pilot` | registry/router integrity, source/authority mapping และ eval ครบ 4 มิติที่ผ่าน routing |
| `approved` | หลักฐานการทบทวนจากเจ้าของที่ตรวจย้อนได้ นอกเหนือจาก `approvedBy` ซึ่งเป็นเพียงบทบาทที่ต้องอนุมัติ |

Skill ใหม่เริ่มที่ `draft` เสมอ การเลื่อนขั้นเป็นการตัดสินใจของเจ้าของ Skill ไม่ใช่ผลอัตโนมัติจากการที่ test ผ่าน

## วิธีการจากชุมชน

แนวทาง eval, การเขียนเพื่อ agent และ Skill `stakeholder-questionnaire` ดัดแปลงจาก Skill ของชุมชนที่ license อนุญาต ดูที่มาและเหตุผลที่ไม่นำบางตัวมาใช้ใน [third-party-methods.md](third-party-methods.md)

## Router consumer scope

- `teams.consumers` ระบุทีมที่ควร preload Skill เข้า team workspace; ไม่ใช่รายชื่อทุกทีมที่อาจเป็น subject ของกระบวนการ
- ใช้ `consumers: ["*"]` เฉพาะ capability ที่เป็นงานประจำข้ามองค์กรจริง เช่น document review, privacy, meeting, writing
- ทุก wildcard ต้องมี `wildcardReason` ใน Router Registry; validator จะ reject wildcard ที่ไม่มีเหตุผล
- Specialist/QMS Skill ให้ primary owner ถือเป็น baseline และเพิ่ม consumer แบบ explicit เมื่อมี usage evidence; ทีมอื่นยัง route เข้า Skill ได้เมื่อคำขอมี trigger ชัด

