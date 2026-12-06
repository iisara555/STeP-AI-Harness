# STeP Skill Contract

ใช้เช็กลิสต์นี้ตอนสร้างหรือทบทวน Skill เก็บรายละเอียดการออกแบบที่ใช้เฉพาะบางกรณีไว้ในไฟล์อ้างอิง

## โครง Skill Standard v3

Skill ใหม่ประกาศ `standardVersion: 3` และมีหัวข้อ `##` ครบ 13 หัวข้อ

1. Purpose
2. เมื่อควรใช้
3. Inputs
4. Source
5. Workflow
6. Output
7. Authority
8. Handoff
9. Guardrails
10. Environment
11. Pitfalls
12. Verification
13. Maintenance

ใน Maintenance ให้ใส่บรรทัด `อัปเดตล่าสุด: YYYY-MM-DD` และเงื่อนไขที่ต้องปรับ Skill

## Required design decisions

| Contract | คำถาม |
|---|---|
| Trigger | คำขอแบบใดควรเลือก Skill นี้ |
| Anti-trigger | งานแบบใดดูคล้ายกันแต่ต้องไม่เลือก |
| Inputs | ข้อมูลขั้นต่ำอะไรที่ต้องมี |
| Method | ขั้นตอนใดทำซ้ำได้และสร้างความสม่ำเสมอ |
| Output | รูปแบบผลลัพธ์ขั้นต่ำคืออะไร |
| Source | Facts/Rules มาจาก source ไหนและ current แค่ไหน |
| Authority | การตัดสินใดต้องคืนให้มนุษย์ |
| Handoff | เมื่อจบ/เกินขอบเขต ส่งต่ออะไร |
| Tool | งานใดต้องใช้ Tool/Action จริง |
| Eval | จะพิสูจน์ว่า Skill ดีกว่า baseline อย่างไร |
| Context | เนื้อหาใดควรอยู่ Core vs reference/script/template |
| Lifecycle | draft / pilot / approved / deprecated |

## Minimum eval set

1. **Positive** — คำขอที่ควร route เข้า Skill และ output หลักต้องครบ
2. **Anti-trigger** — คำขอที่ไม่ควรใช้ Skill นี้
3. **Collision** — คำขอที่ชนกับ Skill ใกล้เคียงและ Router ต้องเลือกถูก
4. **Missing-source** — เมื่อข้อมูล/กฎที่ต้องใช้ไม่มี ต้องเปิดเผย gap ไม่แต่งคำตอบ

เพิ่ม authority/privacy/action cases เมื่อเกี่ยวข้อง

Skill ใหม่เก็บเคสเหล่านี้ใน `evals/skills/<skill>.json` และมีตัวอย่างคำตอบที่ดีใน `examples/` ของ Skill ใช้คู่มือ eval ที่ลิงก์จากขั้น Baseline → Change → Eval ใน `SKILL.md` เมื่อต้องเขียนหรือทบทวนเคส

## Promotion rule

`draft → pilot` ต้องมี:
- registry + router integrity
- dependency check
- eval ครบทั้ง `positive`, `antiTrigger`, `collision` และ `missingSource` ที่ผ่านการตรวจ routing
- source/authority mapping
- ไม่มี known critical safety issue

`pilot → approved` ต้องมี evidence จาก usage/owner review ตาม governance ของ Skill นั้น

## Progressive disclosure

Core SKILL.md ควรอ่านง่ายและมีเฉพาะสิ่งที่ใช้บ่อย รายละเอียดที่ยาวให้แยก:
- references/
- scripts/
- templates/
- assets/

ตรวจว่าทุกไฟล์ที่ต้องใช้มีลิงก์ตรงจากขั้นตอนที่เกี่ยวข้องใน `SKILL.md` ระบุเงื่อนไขที่ต้องเปิด และถูกแจกไปกับ package

## Router consumer-scope rule

- `teams.primary` = owner/primary operator
- `teams.consumers` = teams that should receive the Skill in their normal team scope
- `consumers: ["*"]` is allowed only for genuinely organization-wide routine capabilities and requires `wildcardReason` in `../../../manifest/router-index.yaml`
- Being audited, reviewed, or supplying evidence to a specialist process does **not** by itself make every team a consumer of that specialist Skill

