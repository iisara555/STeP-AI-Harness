---
name: step-skill-authoring
description: ใช้เมื่อผู้ใช้ขอสร้าง ปรับแก้ หรือยกระดับ Skill (SKILL.md) ของ STeP AI Harness หรือต้องการตัดสินว่าโจทย์ควรเป็น Skill, Playbook, Rule, Registry/Source หรือ Action งานนำ Skill เข้าสู่ Pilot ใช้ skill-to-pilot และงานเขียน SOP ใช้ sop-authoring
standardVersion: 3
---

# STeP Skill Authoring

> **Create the smallest reusable capability that solves repeated work.**

## Purpose

เป็นมาตรฐานกลางสำหรับออกแบบหรือปรับ Skill ของ STeP AI Harness โดยยึด **ของที่มีอยู่จริงใน repo ก่อน** และไม่สร้าง Skill ใหม่เพียงเพราะมีคำขอใหม่หนึ่งครั้ง

## เมื่อควรใช้

- ต้องสร้าง Skill ใหม่หรือปรับ Skill เดิมอย่างมีนัยสำคัญ
- ต้องตัดสินว่าโจทย์ควรเป็น Skill, Playbook, Rule, Registry หรือ Action
- ต้องยกระดับ Skill เดิมเป็น Standard v3

**Anti-trigger:**
- ต้องการนำ Skill เข้าสู่ Pilot จริง → Playbook `skill-to-pilot`
- ต้องการแก้โค้ดของ Harness → `coding-git-workflow`
- ต้องการเขียน SOP ของงานจริง ไม่ใช่ Skill → `sop-authoring`

## Inputs

ขั้นต่ำ:
- โจทย์หรือคำขอที่ทำให้คิดว่าต้องมี Skill
- ตัวอย่างงานจริงที่จะใช้ Skill นี้

ช่วยให้ออกแบบได้แม่นขึ้นถ้ามี:
- ตัวอย่างที่ Skill เดิมทำผิดหรือทำไม่พอ
- ทีมเจ้าของงานและกระบวนการที่เกี่ยวข้อง

## Source

- `../../manifest/skills.yaml`, `../../manifest/router-index.yaml` และ registry อื่นใน `manifest/` เป็น source of truth
- ข้อกำหนดกลางสำหรับสร้างและทบทวน Skill อยู่ใน [มาตรฐาน Skill Authoring](../../docs/skill-authoring-standard.md)
- **ห้ามคาดเดาจำนวน Skill, team id, process id หรือ source status จากความจำ**

## Workflow

ทำตามหัวข้อ 1-7 ด้านล่างตามลำดับ

### 1. Need Gate — ต้องเป็น Skill จริงหรือไม่

ก่อนเขียนไฟล์ ให้จัดประเภทความต้องการ:

| สิ่งที่ต้องการ | ควรเป็น |
|---|---|
| ความสามารถเฉพาะงานที่ใช้ซ้ำ | **Skill** |
| งานหลายขั้นที่เรียงหลาย Skill | **Playbook** |
| กฎ/ข้อห้ามที่ทุก Skill ต้องเคารพ | **Rule / Authority** |
| ข้อมูลบริการ ทีม Source หรือรายการที่เปลี่ยนได้ | **Registry / Controlled Source** |
| การลงมือทำกับระบบจริงและมี side effect | **Action / Tool** |

หากของเดิมทำได้อยู่แล้ว ให้ปรับ Skill/Router/Source เดิมก่อนสร้างใหม่

### 2. Inspect Current Harness

ก่อนแก้ ต้องอ่านอย่างน้อย:
- Skill ที่ใกล้เคียง
- `../../manifest/skills.yaml`
- `../../manifest/router-index.yaml`
- Process / Service / Document / Authority ที่เกี่ยวข้อง
- Playbook ที่อาจชนกัน
- Tests/Evals ที่มีอยู่

ห้ามคาดเดาจำนวน Skill, team id, process id หรือ source status จากความจำ

### 3. Skill Contract

Skill ใหม่หรือ Skill ที่ปรับอย่างมีนัยสำคัญต้องตอบได้:

1. **Trigger** — ใช้เมื่ออะไร
2. **Anti-trigger** — เมื่อไรไม่ควรใช้ และควรส่งไปไหน
3. **Inputs** — ข้อมูลขั้นต่ำที่ต้องมี
4. **Method** — ขั้นตอน/หลักการที่ทำซ้ำได้
5. **Output Contract** — ผลลัพธ์ต้องมีอะไร
6. **Source Contract** — Facts/Rules มาจากไหน และ freshness อย่างไร
7. **Authority Boundary** — AI ห้ามตัดสินอะไร
8. **Handoff** — ส่งต่อ Skill/Playbook ไหน
9. **Tool Boundary** — อะไรเป็น reasoning และอะไรต้องเป็น Action
10. **Eval Contract** — positive / anti-trigger / collision / missing-source
11. **Context Budget** — อะไรอยู่ Core และอะไรย้ายไป references/scripts/templates/assets
12. **Lifecycle** — draft → pilot → approved → deprecated

เมื่อร่างหรือตรวจ Skill Contract ให้ใช้ [เช็กลิสต์ Skill Contract](references/skill-contract.md)

### 4. Trigger Metadata & Standard v3

Skill ใหม่ใช้ frontmatter ชุดนี้

- `name`
- `description`
- `standardVersion: 3`

และต้องมี section ระดับ `##` ครบ 9 หัวข้อของ v2:

`Purpose → เมื่อควรใช้ → Inputs → Source → Workflow → Output → Authority → Handoff → Guardrails`

บวกอีก 4 หัวข้อของ v3:

`Environment → Pitfalls → Verification → Maintenance`

- `Environment` — path, ระบบ, เครื่องมือหรือคำสั่งที่ต้องใช้ ถ้าไม่มีให้เขียนว่าไม่มี
- `Pitfalls` — ปัญหาที่มักเกิดและวิธีแก้ที่ตรวจแล้ว
- `Verification` — หลักฐานที่ต้องมีก่อนบอกว่างานเสร็จ (ผลคำสั่ง ผลทดสอบ หรือการอ่านผลกลับมาตรวจ) ตาม `../../rules/learning-and-verification.md`
- `Maintenance` — บรรทัด `อัปเดตล่าสุด: YYYY-MM-DD` และเมื่อไรต้องแก้ Skill นี้

Skill v2 เดิมยังใช้ได้ ให้ยกเป็น v3 เมื่อแก้เนื้อหาที่มีผลต่อการทำงาน

`description` ต้องบอกให้ชัด:
- **เมื่อไรควร Trigger** ด้วยคำที่ผู้ใช้พูดจริง
- **ขอบเขตหลัก**
- **เมื่อไรไม่ควร Trigger** หากมี collision สำคัญ

description บอกเงื่อนไข ไม่สรุปขั้นตอนการทำงาน เพราะ AI อาจทำตามบทสรุปแทนการเปิด Skill และอย่าใช้ description ที่กว้าง เช่น “ช่วยงานโครงการ” หรือ “จัดการเอกสาร”

ตอนเขียนหรือตัดแต่งเนื้อหา ให้ใช้ [คู่มือการเขียนสำหรับ Agent](references/writing-for-the-agent.md) เพื่อกำหนดเกณฑ์ว่าเสร็จของแต่ละขั้น ระบุว่าเปิดไฟล์เมื่อไร ปรับความละเอียดของคำสั่งตามความเสี่ยง และตัดประโยคที่ไม่เปลี่ยนพฤติกรรม

### 5. Progressive Disclosure

`SKILL.md` เก็บเฉพาะ routing contract + core workflow + guardrails ที่ต้องใช้เกือบทุกครั้ง

ลิงก์ทรัพยากรที่ต้องใช้ตรงจากขั้นตอนที่เกี่ยวข้องใน `SKILL.md` เพียงชั้นเดียว พร้อมบอกว่าเปิดหรือรันเมื่อไร

- `references/` — วิธีอ้างอิงหรือข้อมูลสำหรับกรณีเฉพาะ
- `scripts/` — ขั้นตอนที่ต้องทำซ้ำและได้ผลเดียวกันเมื่อใช้ข้อมูลเดียวกัน
- `templates/` หรือ `assets/` — แม่แบบ/ทรัพยากร
- `examples/` — ตัวอย่างคำตอบที่ดี ลิงก์จาก `Output`

ห้ามฝังกฎที่เปลี่ยนได้ เช่น ราคา เพดาน อัตรา แบบฟอร์ม revision หรือ current policy ไว้เป็น truth ถาวรใน SKILL.md; ให้ resolve จาก Controlled Source

### 6. Baseline → Change → Eval

เริ่มจาก**เคสที่ AI พลาดเมื่อไม่มีการเปลี่ยนแปลงนี้**เสมอ ทั้ง Skill ใหม่และการปรับ Skill เดิม:
1. บันทึกตัวอย่างที่ปัจจุบันทำผิด/ไม่พออย่างน้อย 1 เคส
2. ระบุ expected behavior
3. แก้ให้น้อยที่สุด
4. ทดสอบ routing + anti-collision + authority/source behavior
5. ตรวจ regression ของ Skill ใกล้เคียง

Skill ใหม่ต้องมีครบก่อน merge (test ใน CI ตรวจให้):
- `evals/skills/<skill>.json` ที่มีเคส positive, antiTrigger, collision และ missingSource พร้อม `outputAssertions` และสิ่งที่คำตอบแบบไม่มี Skill พลาด
- โฟลเดอร์ `examples/` ที่มีตัวอย่างคำตอบที่ดีพร้อมเหตุผล และเชื่อมจากหัวข้อ Output

เมื่อเขียนหรือตรวจ eval ให้ใช้ [คู่มือ eval และ baseline](references/eval-and-baseline.md) เพื่อเลือกรูปแบบเคส เขียน assertion ที่ตรวจได้ และดูเงื่อนไขของ `legacyWithoutEvals`

## Output

### 7. Output Package

เมื่อผู้ใช้ขอ “ออกแบบ Skill” ให้ส่ง:
- Need classification
- Proposed name + trigger/anti-trigger
- SKILL.md draft
- Registry/Router changes ที่ต้องมี
- Source/Authority/Handoff mapping
- เคสที่พลาดเมื่อไม่มี Skill และไฟล์ `evals/skills/<skill>.json`
- ตัวอย่างคำตอบที่ดีใน `examples/`
- Risks / unknowns

เมื่อผู้ใช้ขอ “ลง repo / ทำให้พร้อม Pilot” ให้ใช้ Playbook `skill-to-pilot` และทำงานผ่าน workflow ของ repo; ห้าม claim ว่าพร้อม Pilot จน validation/evidence ผ่าน

## Authority

AI ช่วยได้: จัดประเภทความต้องการ ออกแบบ Skill Contract ยกร่าง SKILL.md และเสนอ eval cases

ต้องให้มนุษย์ตัดสิน:
- การอนุมัติให้ Skill เข้าสู่ Pilot หรือ `approved` lifecycle ซึ่งต้องมีหลักฐานการตรวจจากเจ้าของ
- การเปลี่ยน Rule, Authority หรือ Controlled Source
- การ merge เข้า repository

## Handoff

- นำ Skill เข้าสู่ Pilot → Playbook `skill-to-pilot`
- แก้โค้ดหรือ validator ของ Harness → `coding-git-workflow`
- งานที่ควรเป็น SOP ขององค์กร → `sop-authoring`
- การจัดเส้นทางและ collision → `step-router` และ `../../manifest/router-index.yaml`

พร้อมส่งต่อเมื่อ: Skill Contract ครบ 12 ข้อ, มีไฟล์ eval ครบ 4 มิติและตัวอย่างคำตอบ, ผ่านหัวข้อ Verification ด้านล่าง และระบุการเปลี่ยนแปลงใน registry ที่ต้องทำ

## Guardrails

- ไม่สร้าง Process/Layer/Dimension ใหม่หาก registry เดิมรองรับได้
- ไม่ copy third-party Skill แบบ verbatim; ใช้ methodology แล้วเขียนใหม่ให้เข้ากับ STeP และบันทึกที่มากับ license ใน [../../docs/third-party-methods.md](../../docs/third-party-methods.md)
- ไม่แต่ง Source of Truth หรือ Authority
- ไม่เปลี่ยน `approved` lifecycle เองเพียงเพราะไฟล์สร้างเสร็จ
- ไม่ Merge เมื่อ dependency/test ที่เกี่ยวข้องล้มเหลว
- งานที่มี external side effect ต้องใช้ Action/Tool gate ของ Harness

## Environment

- ไฟล์ Skill: `skills/<namespace>/<name>/SKILL.md` พร้อม `references/` และ `examples/` ในโฟลเดอร์เดียวกัน
- Registry: `../../manifest/skills.yaml`, `../../manifest/router-index.yaml`, `../../manifest/skill-evals.json`
- Eval: `evals/skills/<skill>.json`
- มาตรฐาน: `../../docs/skill-authoring-standard.md`
- คำสั่งที่ root ของ repository: `python3 scripts/validate_repo.py`, `npm test`, `node scripts/build-claude-plugin.mjs`
- Skill Pack ของพนักงานใน STeP Desktop ตรวจด้วย `src/modules/packs/review.js` ซึ่งใช้หัวข้อชุดเดียวกัน

## Pitfalls

| ปัญหา | วิธีแก้ |
|---|---|
| `validate_repo.py` แจ้ง `unsupported frontmatter keys` | frontmatter รับเฉพาะ `name`, `description`, `standardVersion` ย้ายข้อมูลอื่นไปไว้ใน body หรือ `../../manifest/skills.yaml` |
| test แจ้งว่า Skill ใหม่ไม่มี eval หรือ `examples/` | เพิ่ม `evals/skills/<skill>.json` ครบ 4 มิติและโฟลเดอร์ `examples/`; ห้ามเพิ่มชื่อใน `legacyWithoutEvals` |
| `build-claude-plugin.mjs --check` แจ้งว่า plugin ไม่เป็นรุ่นล่าสุด | รัน `node scripts/build-claude-plugin.mjs` แล้ว commit โฟลเดอร์ `plugins/step` ที่สร้างใหม่ |
| Router เลือก Skill ผิดตัวหรือชนกับ Skill เดิม | เพิ่ม anti-trigger ใน description และเคส `collision` ใน eval แล้วปรับ `../../manifest/router-index.yaml` |
| description เล่าขั้นตอนแทนเงื่อนไข | เขียนใหม่ให้บอกเมื่อไรควรใช้และไม่ควรใช้ AI จะได้เปิด Skill แทนการทำตามบทสรุป |
| ลิงก์ปลายทางไม่มีไฟล์ | แก้ลิงก์หรือเพิ่มไฟล์ แล้วตรวจด้วย `validate_repo.py` |
| ต้องเปิดไฟล์อ้างอิงหลายทอดกว่าจะพบทรัพยากรที่ต้องใช้ | ย้ายลิงก์มาไว้ในขั้นตอนที่เกี่ยวข้องใน `SKILL.md` แล้วบอกว่าเปิดเมื่อไร |

## Verification

ห้ามบอกว่า Skill พร้อมจนกว่าจะมีหลักฐานจากงานนี้:

1. `python3 scripts/validate_repo.py` ขึ้น `Validation passed`
2. `npm test` ที่ root ผ่าน รวม test ของ Skill authoring และ eval routing
3. `node scripts/build-claude-plugin.mjs --check` ขึ้น `plugins/step is up to date`
4. เคส eval ครบ positive, antiTrigger, collision และ missingSource
5. เปิดทรัพยากรที่ต้องใช้ได้จากลิงก์ใน `SKILL.md` โดยตรงและรู้ว่าเปิดเมื่อไร

แนบคำสั่งและผลลัพธ์ไว้ใน pull request หรือรายงาน ถ้ารันไม่ได้ให้บอกตรง ๆ ว่ายังไม่ได้ตรวจอะไร

## Maintenance

อัปเดตล่าสุด: 2026-12-05

- เจ้าของ: `ai-admin` ตาม `../../manifest/skills.yaml`
- แก้ Skill นี้ทันทีเมื่อมาตรฐาน validator หรือคำสั่งใน Environment เปลี่ยน แล้วเปลี่ยนวันที่ข้างบน
