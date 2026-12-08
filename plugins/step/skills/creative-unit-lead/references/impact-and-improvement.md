# DesignOps impact and improvement

วัดระบบงานเพื่อปรับปรุง ไม่ใช้ metric เป็นรายงานประเมินบุคคล. เลือกเพียงตัววัดที่ช่วยตัดสินใจในบริบทจริง.

## Four measurement lenses
- Value: ผลต่อผู้รับสารที่ตรวจได้ เช่น qualified inquiries, comprehension, service next action; กำหนด baseline, source, window และข้อจำกัด attribution. ยอด reach/likes ไม่พิสูจน์ผลธุรกิจเอง.
- Flow: throughput แยกประเภทงาน, WIP, elapsed cycle time, work item age, blocked reason/time. ระบุ start/end ที่ตกลง และข้อมูลที่ขาด. Aging item ที่เกิน forecast ให้ทบทวน blocker ไม่ถือว่าคนทำงานช้า.
- Quality: first-pass acceptance, defects after delivery, rework reason และ brief readiness. แยกการทดลองและ scope change จาก defect; denominator และ sample ต้องชัด.
- Capability & cost: coverage gaps/backup, evidence of learning, approved/actual/committed/forecast costs, ชั่วโมง review และเวลาที่คืนได้จาก process improvement. ไม่ถือเวลาที่ประหยัดเป็นเงินสดทันที.

## Forecast and learning
ใช้ cycle time ของงานที่ comparable ในช่วงที่ระบุเพื่อสร้าง forecast (เช่น empirical percentile) เฉพาะเมื่อ sample และ definition เหมาะสม. ระบุ sample size, window, percentile/method, excluded cases และ uncertainty. ถ้าไม่มีประวัติพอให้ใช้ estimate range หรือ unknown; ห้ามเรียก forecast ว่า SLA/วันที่รับประกัน. งานที่ยังไม่เสร็จรายงาน age แยกจาก cycle time.

## Monthly improvement experiment
1. เลือก bottleneck ที่มีหลักฐานและผลกระทบจริงหนึ่งเรื่อง.
2. ระบุ hypothesis, สิ่งที่จะเปลี่ยน, measure และ guardrail เช่น brief readiness ดีขึ้นโดยไม่ลด first-pass quality.
3. เสนอ small reversible trial และ owner/ช่วงเวลาที่มนุษย์ตกลง.
4. เปรียบเทียบก่อน/หลังตามงานประเภทเดียวกันและข้อจำกัด; แยก correlation จาก causal claim.
5. ขอมนุษย์ตัดสิน keep / adapt / stop; บันทึกสิ่งที่เรียนรู้ ไม่สร้าง policy อัตโนมัติ.

## Team health discussion (optional)
ถามในระดับทีมว่าเป้าหมาย/บทบาทชัดไหม, งานล้นหรือไม่, ขอความช่วยเหลือได้หรือไม่, มีเวลาพัฒนาทักษะหรือไม่. ให้ทีมสมัครใจและเก็บผลรวมที่ไม่เปิดเผยบุคคล. ไม่เก็บข้อมูลสุขภาพส่วนบุคคลหรือทำ psychological scoring. เลือกการเปลี่ยนแปลงหนึ่งอย่างที่ทีมเห็นร่วมกัน.

Sources: NN/g DesignOps Study Guide and REACH Metrics article (impact, optimization), Atlassian Team Health Monitor, Kanban Guides (flow definitions). The measurement lenses and experiment are STeP-specific proposals.
