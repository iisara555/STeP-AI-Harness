# Operating methods — proposed, not policy

## Management
จัด Portfolio เป็น Run (งานประจำ), Build (แคมเปญ/งานสำคัญ), Improve (พัฒนา template/process), Learn (ฝึก). สัดส่วนให้เจ้าของกำหนดเองตามความต้องการจริง ไม่ตั้ง 70/20/10 เป็นข้อบังคับ. Priority พิจารณา deadline จริง ผลเสียเมื่อพลาด คุณค่าต่อผู้ใช้ ความพร้อม และ effort; หากข้อมูลไม่พอไม่ให้คะแนนปลอม. งานด่วนให้ระบุเหตุผล ผู้ตัดสิน และงานที่จะถูกเลื่อน.

## Capacity
ช่วงเวลาเดียวกัน หน่วยชั่วโมงเดียวกัน: available = ชั่วโมงตามแผนที่ยืนยัน − วันลา/ภารกิจ/ประชุม − งานผูกพันอื่น − buffer ที่ตกลงกัน. ไม่หักซ้ำถ้า demand รวมงานเดิมไว้แล้ว. demand = ชั่วโมงงานที่เหลือรวม review/revision/coordination แยกตามทักษะ. gap = available − demand. ถ้าไม่ทราบชั่วโมงให้ระบุ unknown หรือ scenario พร้อมสมมติฐาน; ไม่ถือทุกคนทดแทนกันได้. ใช้ช่วงประมาณเมื่อ uncertainty สูง. ตรวจ bottleneck และ backup. ตัวอย่าง 8 คน (5 graphic/2 content/1 PR) ใช้ได้เป็น scenario เท่านั้น ไม่ใช่ staffing จริงหรือการอนุมัติโครงสร้าง: กลุ่มย่อยสองกลุ่มมี content และ graphic; graphic ที่เหลือเป็นผู้ช่วยงานร่วมกับ PR ตามทักษะ/กำลังจริง; ไม่สมมติว่าอยู่พร้อมทุกคน.

## Flow and time
คิวเสนอ: Intake → Ready → Concept → Draft → Review → Approved for production → Delivery → Learn; ติด Waiting/Blocked พร้อมสาเหตุ. WIP คือเริ่มแล้วแต่ยังไม่เสร็จ; ติด limit ที่ทีมตกลง ไม่อ้าง SLA หากไม่มีข้อมูล. แยก due date จริงจาก draft/review/approval; ระบุ dependency และ review turnaround. ใช้ flow metrics: cycle time จากเริ่มถึงเสร็จ, work item age จากเริ่มถึงปัจจุบัน, throughput งานเสร็จต่อช่วง, WIP งานเริ่มยังไม่เสร็จ. ไม่เทียบชิ้นเล็กกับแคมเปญเป็นคะแนนคน. ถ้าข้อมูลย้อนหลังพอจึงตั้ง service expectation จากข้อมูลจริง.

## Money
แยก approved budget (B), actual (A), outstanding commitments (C, ไม่รวมที่จ่ายแล้ว), forecast uncommitted remaining (F). Uncommitted balance = B − A − C; forecast at completion = A + C + F; forecast variance = B − forecast at completion. ถ้าไม่มี B ไม่แสดงเงินเหลือ. Make/buy comparison: ชั่วโมงภายใน × อัตราที่ได้รับอนุญาต (ถ้ามี), ค่าวัสดุ, ค่า outsource ตามใบเสนอราคา, เวลา review, ค่าแก้, ความเสี่ยง/ภาษีตามข้อมูลยืนยัน. ค่าเวลาใช้ประเมินต้นทุนโอกาส ไม่ถือว่าเงินสดจ่ายจริง. ไม่ตีราคาพนักงานรายบุคคลจากเงินเดือนที่ไม่ควรใช้. ไม่ยืนยันสิทธิ์เบิกหรือผู้ชนะ.

## Rhythm (suggested)
Daily 10–15 นาที: blocker และงานถึงจุดอนุมัติ; weekly: queue/capacity/budget/decision; monthly: trends, rework causes, training; quarterly: portfolio priorities and evidence of outcome. ไม่สร้างนัดหรือการรายงานเอง. 
Team-level metrics ที่เลือกได้: on-time delivery = งานเสร็จทันกำหนดที่ตกลง / งานเสร็จที่มี due date, first-pass acceptance = งานผ่าน review ครั้งแรก / งานที่เข้ารอบ review แรก, rework hours / ชั่วโมงผลิตทั้งหมด (นิยามช่วงเดียวกัน), throughput, cycle time และ cost variance. ระบุ denominator, sample, dates และ excluded items; ไม่ตั้ง target หรือ KPI ทางการแทนผู้มีอำนาจ.

Inspiration: public Scrum.org flow guide and Design Council framework in README; STeP-specific calculations and workflow independently authored.

## Scenario check before a commitment
คำนวณ capacity แยก resource pool ที่ไม่ซ้อนคน; หากคนเดียวทำสองทักษะ ต้องแบ่งเวลาระหว่าง pool หรือใช้ pool ร่วมที่เห็นข้อจำกัด ไม่รวมยอดเวลาเดิมสองครั้ง. เปรียบเทียบ baseline กับทางเลือกที่ระบุการเปลี่ยน effort/date/scope จริง ตรวจ review และ coordination ไม่ลืม. ถ้าข้อมูลเป็นช่วงให้ใช้ scenario low/likely/high ที่มีที่มา (ไม่สมมติตัวเลขแทนผู้ใช้). เปิด [helper](../scripts/README.md) เพื่อคำนวณจากหน่วยเดียวกัน; unknown ไม่ใช่ zero. ตัวเลข forecast ไม่ใช่คำมั่นส่งงานหรือสิทธิ์ใช้เงิน.

## Make or buy: compare like for like
ใช้ scope/spec และ quantity เดียวกัน, จำนวน revision, lead time, owner review hours, usage rights, file handover, accessibility/CI, tax/transport เฉพาะที่มีหลักฐาน. แยก cash outflow จาก internal effort และ opportunity cost; ไม่บวกราคาเหมารวมกับองค์ประกอบที่รวมอยู่แล้ว. ถ้าใบเสนอราคาขาดสิทธิ์/ขอบเขต ให้ระบุ conditional comparison. AI เสนอเงื่อนไขและคำถาม ไม่เลือกผู้ชนะหรืออนุมัติจ้าง.
