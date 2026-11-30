# คู่มือใช้งาน Google Sheets ระดับผู้เชี่ยวชาญ (STeP Desktop)

ใช้คู่มือนี้เมื่อผู้ใช้ขออ่าน วิเคราะห์ สรุปยอด ตรวจสูตร สร้าง อัปเดต จัดรูปแบบ หรือสร้างกราฟบน Google Sheets ผ่านเครื่องมือ `google_workspace`

## 1. เริ่มจาก URL และจับคู่แท็บให้ตรง (`#gid=`)

- ลิงก์ Google Sheets มีรูปแบบ `https://docs.google.com/spreadsheets/d/<spreadsheetId>/edit?gid=<sheetId>#gid=<sheetId>`
- ส่งเฉพาะ `<spreadsheetId>` เข้า `params.spreadsheetId` ห้ามส่ง URL เต็ม
- เรียก `sheets.get` ก่อนเสมอ แล้วดู `sheetSummary.tabs` ที่ระบบสรุปให้:
  - ถ้าลิงก์มี `gid=<ตัวเลข>` ให้จับคู่กับ `tab.sheetId` เพื่อให้ทำงานบนแท็บที่ผู้ใช้เปิดอยู่จริง ไม่เดาว่าเป็นแท็บแรก
  - ใช้ `tab.sampleRange` หรือกำหนดช่วงอ่านให้เหมาะกับขนาดแท็บ (`tab.rows × tab.columns`)
  - เก็บ `tab.sheetId` ไว้ใช้กับคำสั่งจัดรูปแบบ `sheets.batchUpdate` และ `sheets.sheets.copyTo`

## 2. การอ่านและตรวจความครอบคลุมของข้อมูล

- **อ่านหลายแท็บหรือหลายช่วงพร้อมกัน** ด้วย `sheets.values.batchGet` (สูงสุด 20 ช่วงใน 1 ครั้ง)
- **ยึดตัวเลขที่ระบบคำนวณจริง (`sheetAnalysis`)** — ทุกครั้งที่เรียก `sheets.values.get` หรือ `sheets.values.batchGet` ระบบของแอปจะคำนวณ `sheetAnalysis` ให้อัตโนมัติ:
  - `headers`: ตารางเทียบตัวอักษรคอลัมน์ (`A`, `B`, `C`...) กับชื่อหัวคอลัมน์จริง ใช้อ้างอิงคอลัมน์ตอนเขียนสูตร ห้ามนับนิ้วเดาคอลัมน์เอง
  - `numericStats`: ผลรวม (`sum`), ค่าเฉลี่ย (`avg`), ต่ำสุด (`min`), สูงสุด (`max`), จำนวนค่า (`count`) ที่คำนวณจากข้อมูลจริง โดยข้ามแถวสรุป/รวม (`รวม`, `Total`, `Subtotal`) และข้ามคอลัมน์รหัส/เลขที่อัตโนมัติ
  - `nextEmptyRow`: เลขแถวว่างถัดไปจริง (1-based) สำหรับเพิ่มข้อมูลหรือวางแถวสรุปรวม
  - `formulaErrors`: รายการเซลล์ที่มี error (`#REF!`, `#DIV/0!`, `#VALUE!`, `#NAME?`, `#N/A`, `#NUM!`, `#ERROR!`, `#NULL!`) พร้อมพิกัดเซลล์จริง
- **ตรวจสูตรก่อนแก้ทับ:** ก่อนแก้ตารางที่มีสูตร ให้เรียก `sheets.values.get` / `sheets.values.batchGet` พร้อม `valueRenderOption: "FORMULA"` หรือเรียก `sheets.get` พร้อม `ranges: ["'ชื่อแท็บ'!A1:J50"]` และ `includeGridData: true` เพื่อดูทั้งสูตร ค่าที่คำนวณได้ รูปแบบตัวเลข หมายเหตุ (`note`) และกฎ Dropdown (`dataValidation`) พร้อมกัน ห้ามเขียนตัวเลขทับสูตรที่ยังใช้งานอยู่
- **ตารางขนาดใหญ่:**
  - ถ้า `readCoverage.reasons` มี `RANGE_BOUNDARY_REACHED` ข้อมูลแตะขอบช่วงที่ขออ่าน ให้ตรวจช่วงถัดไป (เช่น `A301:Z600`) ก่อนสรุปยอดทั้งหมด
  - `VALUES_COMPACTED` หมายถึงย่อเฉพาะข้อมูลดิบ ดูจำนวนแถวหรือคอลัมน์ส่วนต้นและท้ายใน `valuesSample` ตาม `majorDimension` และอ่านช่วงย่อยเมื่อจำเป็นต้องเห็นค่าที่ละไว้
  - `SHEET_CELL_ANALYSIS_UNAVAILABLE` หมายถึงยังตรวจค่าตัวเลขและสูตรจากเซลล์จริงไม่ได้ ให้แบ่งช่วงอ่านแล้วตรวจใหม่ก่อนรายงานยอด
  - `SHEET_STATS_COLUMNS_TRUNCATED` หมายถึงสถิติครอบคลุมเพียงบางคอลัมน์ ให้แบ่งช่วงตามคอลัมน์
  - `SHEET_DATA_COMPACTED` ใน `sheets.get` หมายถึงรายละเอียดเซลล์หรือแท็บเกินขนาดที่ส่งให้แชต ให้ขอช่วงแคบลง
- **แสดงกราฟวิเคราะห์ในแชต:** เมื่อผู้ใช้ขอสรุปหรือวิเคราะห์ข้อมูลจาก Google Sheet สามารถสร้างบล็อก ```` ```chart ```` จากตัวเลข `sheetAnalysis.numericStats` ที่ยืนยันแล้วเพื่อให้ผู้ใช้เห็นภาพรวมทันที

## 3. การสร้างและเขียนข้อมูลอย่างมืออาชีพ

- **สร้างไฟล์ใหม่ครบในครั้งเดียว:** ใช้ `sheets.create` โดยระบุ `title`, `sheets: ["ภาพรวม", "รายการค่าใช้จ่าย", "อ้างอิง"]`, `locale: "th_TH"`, `timeZone: "Asia/Bangkok"` ไม่ต้องสร้างไฟล์เปล่าแล้วมาเพิ่มแท็บทีหลัง
- **ความจุต่อการเขียน 1 ครั้ง:** เขียนได้สูงสุด **500 แถวต่อช่วง และ 5,000 เซลล์กับอาร์กิวเมนต์ 220,000 อักขระต่อคำขอแชต** (ทั้ง `sheets.values.update`, `sheets.values.batchUpdate`, `sheets.values.append`) หากต้องเขียนหลายช่วงให้รวมใน `sheets.values.batchUpdate` ครั้งเดียวเพื่อลดจำนวนหน้าต่างยืนยัน
- **กฎเหล็ก `RAW` vs `USER_ENTERED`:**
  - ค่าเริ่มต้นคือ `RAW` — ใช้กับรหัสโครงการ (`00123`), เลขพัสดุ, เบอร์โทร, ข้อความทั่วไป เพื่อไม่ให้ Google ตัดเลขศูนย์นำหน้าหรือแปลงเป็นวันที่ผิด
  - ใช้ `valueInputOption: "USER_ENTERED"` เมื่อต้องการให้ Google คำนวณสูตร (`=SUM(...)`, `=SUMIF(...)`, `=XLOOKUP(...)`, `=IFERROR(...)`) หรือแปลงวันที่จริง หากมีคอลัมน์รหัสขึ้นต้นด้วยศูนย์ในชุดเดียวกัน ให้ใส่เครื่องหมาย `'` นำหน้า (เช่น `'00123`) หรือแยกช่วง `RAW` กับช่วงสูตร `USER_ENTERED`
  - **ห้ามใช้สูตรที่พังข้ามภาษา/ข้ามเครื่อง:** ใช้ชื่อฟังก์ชันภาษาอังกฤษมาตรฐาน (`SUM`, `SUMIFS`, `COUNTIFS`, `AVERAGE`, `IFERROR`, `XLOOKUP`, `INDEX`/`MATCH`) และคั่นอาร์กิวเมนต์ด้วย `,` (สอดคล้องกับ `locale: "th_TH"`)
  - ใส่ `IFERROR(..., 0)` หรือ `IFERROR(..., "")` ครอบสูตรหารหรือสูตรค้นหา เพื่อกัน `#DIV/0!` และ `#N/A`
- **เพิ่มแถวใหม่:** ใช้ `sheets.values.append` กับช่วงตาราง (เช่น `'รายการ'!A:F`) — ระบบใช้ `insertDataOption: INSERT_ROWS` อัตโนมัติจึงไม่เขียนทับแถวสรุปด้านล่าง
- **ล้างหลายช่วงพร้อมกัน:** ใช้ `sheets.values.batchClear` (คงรูปแบบตารางไว้)
- **ทำสำเนาแท็บต้นแบบ:** ใช้ `duplicateSheet` ใน `sheets.batchUpdate` (ในไฟล์เดิม) หรือ `sheets.sheets.copyTo` (ข้ามไปอีกไฟล์)

## 4. สูตรจัดหน้ามาตรฐาน STeP ด้วย `sheets.batchUpdate`

ส่งรวมได้สูงสุด 50 คำสั่งในครั้งเดียว (ใช้ `sheetId` จริงจาก `sheets.get` เสมอ — `startRowIndex`/`startColumnIndex` เป็น **0-based inclusive**, `endRowIndex`/`endColumnIndex` เป็น **0-based exclusive**):

1. **ตรึงหัวตาราง (`updateSheetProperties`):**
   ```json
   { "updateSheetProperties": { "properties": { "sheetId": 0, "gridProperties": { "frozenRowCount": 1 } }, "fields": "gridProperties.frozenRowCount" } }
   ```
2. **จัดรูปแบบแถวหัวตาราง (พื้นสีเข้ม ตัวอักษรขาวหนา จัดกลาง ตัดบรรทัด — `repeatCell`):**
   ```json
   {
     "repeatCell": {
       "range": { "sheetId": 0, "startRowIndex": 0, "endRowIndex": 1, "startColumnIndex": 0, "endColumnIndex": 6 },
       "cell": {
         "userEnteredFormat": {
           "backgroundColor": { "red": 0.12, "green": 0.16, "blue": 0.23 },
           "horizontalAlignment": "CENTER",
           "verticalAlignment": "MIDDLE",
           "wrapStrategy": "WRAP",
           "textFormat": { "foregroundColor": { "red": 1, "green": 1, "blue": 1 }, "bold": true, "fontSize": 10 }
         }
       },
       "fields": "userEnteredFormat(backgroundColor,horizontalAlignment,verticalAlignment,wrapStrategy,textFormat)"
     }
   }
   ```
3. **รูปแบบตัวเลขเงินบาท / เปอร์เซ็นต์ / วันที่ (`repeatCell`):**
   - เงินบาท: `"numberFormat": { "type": "NUMBER", "pattern": "#,##0.00" }`
   - เปอร์เซ็นต์: `"numberFormat": { "type": "PERCENT", "pattern": "0.0%" }`
   - วันที่: `"numberFormat": { "type": "DATE", "pattern": "yyyy-mm-dd" }`
4. **เส้นขอบตาราง (`updateBorders`) และสีสลับแถว (`addBanding`):** ใช้ `SOLID` สีเทาอ่อน (`red: 0.85, green: 0.87, blue: 0.90`) สำหรับตาราง และ `SOLID_MEDIUM` ด้านบน/ล่างแถวรวม
5. **ปรับความกว้างคอลัมน์อัตโนมัติ (`autoResizeDimensions`)** และ **เปิด Filter (`setBasicFilter`)**
6. **ตัวเลือก Dropdown (`setDataValidation`):** ใช้ `ONE_OF_LIST` กับคอลัมน์สถานะ เช่น `["รอดำเนินการ", "กำลังดำเนินการ", "เสร็จแล้ว"]`
7. **สีแจ้งเตือนตามเงื่อนไข (`addConditionalFormatRule`):** เช่น สีเขียวอ่อนเมื่อเป็น `เสร็จแล้ว` สีแดงอ่อนเมื่อยอดติดลบหรือ `เกินกำหนด`
8. **ทำความสะอาดข้อมูล (`trimWhitespace`, `deleteDuplicates`, `textToColumns`, `sortRange`)**
9. **สร้างกราฟ (`addChart`):** วาง `overlayPosition.anchorCell` ไว้คอลัมน์ถัดจากตาราง (เช่น `columnIndex: columnCount + 1, rowIndex: 1`) หรือด้านล่างตาราง ห้ามวางทับข้อมูล

## 5. ตรวจผลหลังเขียนทุกครั้ง (Verify-After-Write)

- หลังเขียนสูตรหรืออัปเดตตัวเลขสำคัญ ให้อ่านกลับด้วย `sheets.values.get` (ค่าเริ่มต้น `FORMATTED_VALUE`) เพื่อตรวจ:
  1. `sheetAnalysis.formulaErrorCount === 0` (ไม่มี `#REF!`, `#DIV/0!`, `#VALUE!`, `#NAME?`, `#N/A`)
  2. ยอดรวมในแถวสรุปตรงกับ `sheetAnalysis.numericStats`
  3. รหัสที่มีศูนย์นำหน้ายังครบถ้วน
- รายงานลิงก์ไฟล์ (`resourceUrl`), ชื่อแท็บ, ช่วงเซลล์ที่แก้ และแยกผล `completed` กับ `verified-after-read` ให้ชัดเจน
