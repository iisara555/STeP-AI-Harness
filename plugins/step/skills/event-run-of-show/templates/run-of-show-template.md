# แม่แบบ Run of Show

คัดลอกโครงสำหรับงานใหม่ เลือก lane ตามงาน หากมี Workbook ของทีมผลิต ให้ใช้ [แม่แบบ Workbook](production-workbook-template.md)

## Show Parameters

| Parameter | Value | Basis | Remark |
| --- | --- | --- | --- |
| Event Name | | SOURCE_FACT / USER_INPUT | |
| Date(s) | | SOURCE_FACT | |
| Venue | | SOURCE_FACT | |
| Room | | SOURCE_FACT | |
| Expected Pax | | SOURCE_FACT / รอยืนยัน | |
| Doors Open | | SOURCE_FACT | |
| Hard Stop | | SOURCE_FACT | เวลาที่ต้องจบแน่นอน |
| Timezone | | SOURCE_FACT / USER_INPUT | ระบุเมื่อใช้เวลาเทียบข้ามเวที |
| Show Caller | | USER_INPUT / รอยืนยัน | |
| MC | | USER_INPUT / รอยืนยัน | |
| AV Lead | | USER_INPUT / รอยืนยัน | |
| Source Document | | SOURCE_FACT | ไฟล์ต้นทางที่ใช้ทำตารางนี้ |
| Version | v01 | ORGANIZATION_RULE | |
| Lane ที่ไม่ใช้ในงานนี้ | | ORGANIZATION_RULE | ระบุให้ชัดว่าลบคอลัมน์ไหนออกไปเพราะอะไร |

### การเตรียมงานรายเวที

| วัน / เวที | ชื่อแท็บหรือห้อง | Show Caller | AV Lead | สิ่งที่ต้องยืนยัน | ผู้ยืนยัน / กำหนดส่ง |
| --- | --- | --- | --- | --- | --- |
| | | รอยืนยัน | รอยืนยัน | จอ สตรีม Live Demo เอกสาร Talent sheet, Mic list และ Input list ตามที่งานใช้ | |

## Run of Show

| Day | Date | Block No. | Block | Block Time | Block Duration (นาที) | Cue No. | Cue Time | Cue Duration (นาที) | Timer (นาที) | Cue | Format / Scene | Screen L | Screen Main | Screen R | Monitor | Sound | Light | Facilities (ของที่ต้องมี) | Set Change (สิ่งที่ต้องทำ) | Asset Link | Lead | Support | Zone / Room | Status | Provenance | Remark / Checklist | Call |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |

เพิ่ม `Asset ID`, `Asset Status`, `Timer type`, `End action` และ `Colour` เมื่อใช้จริงตาม [Lane Contract](../references/lane-contract.md) หากมีหลายเวที ให้ระบุเวทีใน `Zone / Room` หรือชื่อแท็บพร้อมตารางเทียบใน Setup

## Sync Points

ใช้เมื่องานมี [คิวข้ามเวที](../references/parallel-tracks.md)

| ID | ชนิด | คิวส่ง (วัน / เวที / คิว) | คิวรับ (วัน / เวที / คิว) | เวลาที่ตกลง / ช่วงเผื่อ | สัญญาณหรือข้อมูลประกาศ | ผู้ส่ง / ผู้ตอบรับ | Status | Basis |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| | | | | | | | รอยืนยัน | |

## Cue Enums

ดู [แม่แบบ Cue Enums](cue-enums-template.md)

## Open Items

| # | กฎที่ตรวจพบ | ความรุนแรง | คิว | สิ่งที่พบ | ต้องให้ใครยืนยัน | ภายในวันที่ | สถานะ |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | | | | | | | เปิด |

## กติกาที่ห้ามลืม

- ทุกแถวถือค่า `Block` ของตัวเอง ห้ามใช้ merged cell หรือช่องว่างแทนคำว่า "เหมือนแถวบน"
- หนึ่งแถวคือหนึ่งจังหวะเรียกคิว ใช้แถวเดียวเมื่อทุก lane เริ่มตามสัญญาณเดียวกัน แยกแถวเมื่อสัญญาณต่างกัน
- `Lead` ว่างไม่ได้ ถ้ายังไม่รู้ว่าใคร ให้ใส่บทบาทและตั้ง `Status = รอยืนยัน`
- `Support` เขียนเป็น `ชื่อ : งานย่อย` บรรทัดละคน
- `Timer` ต้องไม่เกิน `Cue Duration` ถ้าสั้นกว่าโดยตั้งใจ ให้เขียนเหตุผลใน `Remark`
- ห้ามเขียนเบอร์โทร ทะเบียนรถ หรือเลขเที่ยวบินลงในตารางนี้
