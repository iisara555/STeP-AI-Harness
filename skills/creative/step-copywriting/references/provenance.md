# ที่มาของ step-copywriting

ตรวจ license และต้นทางเมื่อ 2026-12-27 วิธีคิดถูกเขียนใหม่เป็นภาษาไทยสำหรับงานของ STeP ตัวอย่างทั้งหมดเป็นข้อมูลสังเคราะห์
ไม่ได้ติดตั้ง Skill หรือโปรแกรมจากภายนอก และไม่ได้เปลี่ยนกฎขององค์กร

| ต้นทาง | License | สิ่งที่นำมาใช้ | อยู่ที่ |
|---|---|---|---|
| [coreyhaines31/marketingskills](https://github.com/coreyhaines31/marketingskills/tree/52e78c716af775e50b80f72025413872aa0b09b5/skills/copywriting) `skills/copywriting` v2.4.1 @ `52e78c7` | MIT © 2025 Corey Haines ([สำเนา](marketingskills-MIT.txt)) | วินิจฉัยร่าง 3 กรณี · อ่านรสนิยมจากต้นฉบับ · ร่างทีละยูนิตแล้วล็อก · ปฏิเสธคำเคลมพร้อมหลักฐานที่ปลดล็อก · หมวดกลิ่น AI ระดับโครงประโยคและกลิ่นรุ่นที่สอง · สร้างผู้เขียน · สูตรพาดหัว โครงหน้า "Now you can" Human Action Model และ Perception Gap · กฎลิงก์ CTA ในหน้า HTML | `SKILL.md` ขั้น 1–4 และ 10, [copy-ai-tells.md](copy-ai-tells.md), [headline-and-page-patterns.md](headline-and-page-patterns.md) |
| [boraoztunc/skills](https://github.com/boraoztunc/skills/tree/ad0e3ac51f7d16faf6db74e3cce251815753640f/ogilvy) `ogilvy` @ `ad0e3ac` | MIT (ระบุใน README และ frontmatter ของ SKILL.md ไม่มีไฟล์ LICENSE ที่ระบุเจ้าของลิขสิทธิ์) | Positioning ก่อนเขียน · แบ่งกลุ่มตามความคิด · Single Promise · สินค้าเป็นพระเอก · ภาพถ่ายจริง แคปชัน เลย์เอาต์แบบบทความ · กฎวิดีโอ 3 วินาทีแรก เดโม คนพูดหน้ากล้อง เพลงเบา สิ่งช่วยจำ | `SKILL.md` ขั้น 2, [visual-and-video.md](visual-and-video.md) |
| Underdog Creative Ops v4.3 (Skill เดิมใน Harness ของทีม CC) | เนื้อหาภายใน ดูที่มาของวิธีคิดใน [third-party-methods.md](../../../../docs/third-party-methods.md) หัวข้อ Shared creative methods | Human Seed · Grill-Me · ปาด–ชง–ตบ · PR 3 มุม · กฎกาต้มน้ำและคอมเมนต์สองโทน · ใบส่งงานล็อกต้นน้ำ · สคริปต์ตรวจคำต้องห้าม | ย้ายมาทั้งชุด: [campaign-ideation-playbooks.md](campaign-ideation-playbooks.md), [content-arc-and-team.md](content-arc-and-team.md), [quality-and-handoff-gates.md](quality-and-handoff-gates.md), `templates/`, `examples/campaign-ideation-synthetic.md`, `examples/handoff-brief-synthetic.md`, `scripts/audit_output.py` |

## สิ่งที่ไม่นำมาใช้

- `copywriting/references/natural-transitions.md` ดัดแปลงจาก Academic Phrasebank ของ University of Manchester ซึ่งมีลิขสิทธิ์แยก
  และเป็นคำเชื่อมภาษาอังกฤษ ไม่ได้นำมา คำเชื่อมภาษาไทยที่ควรเลี่ยงอยู่ใน `step-writing/references/thai-ai-writing-patterns.md` แล้ว
- ตัวเลขผลลัพธ์ที่ต้นทางยกมา เช่น SavvyCal เพิ่ม conversion 3 เท่า และตัวเลขจากหนังสือ *Founding Marketing* ไม่ได้นำมา
  เพราะตรวจแหล่งไม่ได้และขัดกับกฎข้อเคลมของ Skill นี้
- ตัวอย่างภาษาอังกฤษของ SaaS ต้นทางและชุด `evals.json` ต้นทาง ไม่ได้คัดลอก เขียนเคสใหม่ใน `evals/skills/step-copywriting.json`
- ข้อความที่ต้นทาง `ai-tells.md` ระบุว่าอิง Wikipedia "Signs of AI writing" (CC BY-SA) ไม่ได้คัดลอก ใช้เฉพาะชื่อหมวดและเขียนตัวอย่างไทยใหม่
- คำแนะนำให้อ่าน `.agents/product-marketing.md` แทนด้วยแหล่งของ STeP ในหัวข้อ Source

## ข้อจำกัด

ผลตรวจ model-side ของ Skill นี้ยังเป็น `not-yet-run` การผ่าน routing test ไม่ใช่หลักฐานว่าคำโฆษณาดีขึ้น
