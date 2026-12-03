import { readFile } from "node:fs/promises";
import { join } from "node:path";

const UNREADABLE_DOCUMENT = new Set([
  "not-provided",
  "superseded",
  "archived",
  "withdrawn",
  "restricted",
  "unregistered",
]);

function stripYamlScalar(raw = "") {
  const text = String(raw).trim();
  if (text.length >= 2 && text.startsWith("'") && text.endsWith("'")) {
    return text.slice(1, -1).replace(/''/g, "'");
  }
  return text.replace(/^['"]|['"]$/g, "");
}

export function parseMisRegister(markdown) {
  const fetchedAt =
    /\*\*ดึงข้อมูลเมื่อ:\*\*\s*(\d{4}-\d{2}-\d{2})/.exec(markdown)?.[1] || "";
  const entries = [];
  const seen = new Set();
  let currentTeam = "";

  for (const rawLine of String(markdown || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith("## ")) {
      const teamMatch = /^##\s+ทีม\s+([^·\n]+?)\s*·/.exec(line);
      currentTeam = teamMatch ? teamMatch[1].trim() : "";
      continue;
    }
    if (!line.startsWith("|") || !line.endsWith("|")) continue;
    const cells = line
      .slice(1, -1)
      .split("|")
      .map((cell) => cell.trim());
    if (cells.length !== 6 && cells.length !== 7) continue;
    if (cells[0] === "ทีม" || cells[0] === "เลขที่" || /^-{3,}$/.test(cells[0])) {
      continue;
    }

    const [team, code, type, rev, effectiveDate, title, status] =
      cells.length === 7 ? cells : [currentTeam, ...cells];
    const key = `${team}|${code}|${title}`;
    if (seen.has(key)) continue;
    seen.add(key);

    entries.push({
      team,
      code,
      type,
      rev,
      effectiveDate,
      title,
      status,
      active: status === "ใช้อยู่",
    });
  }

  return { fetchedAt, entries };
}

export function parseDocumentsYaml(yamlText) {
  const lines = String(yamlText || "").split(/\r?\n/);
  const entries = [];
  let current = null;

  for (const line of lines) {
    const key = line.match(/^  ([a-z0-9_-]+):\s*$/);
    if (key) {
      current = {
        id: key[1],
        title: "",
        path: "",
        status: "",
        owner: "",
        type: "",
        authority: "",
        verification: "",
        sensitivity: "",
        keywords: [],
      };
      entries.push(current);
      continue;
    }
    if (!current) continue;

    const title = line.match(/^    title:\s*(.+)/);
    if (title) current.title = stripYamlScalar(title[1]);
    const pathMatch = line.match(/^    path:\s*(.+)/);
    if (pathMatch) current.path = stripYamlScalar(pathMatch[1]);
    const index = line.match(/^    index:\s*(.+)/);
    if (index && !current.path) current.path = stripYamlScalar(index[1]);
    const keywords = line.match(/^    keywords:\s*\[(.*)\]/);
    if (keywords) {
      current.keywords = keywords[1]
        .split(",")
        .map((word) => stripYamlScalar(word.trim()))
        .filter(Boolean);
    }
    const meta = line.match(
      /^    (status|owner|type|authority|verification|sensitivity):\s*(.+)/,
    );
    if (meta) current[meta[1]] = stripYamlScalar(meta[2]);
  }

  return entries
    .filter(
      (ref) =>
        ref.path &&
        ref.title &&
        ref.sensitivity !== "restricted" &&
        !UNREADABLE_DOCUMENT.has(ref.status),
    )
    .map(({ sensitivity: _s, ...publicRef }) => publicRef);
}

const A_CATEGORY_DETAILS = {
  A1: {
    scope:
      "ค่าอาหารและเครื่องดื่มในการจัดประชุม อบรม สัมมนา จัดงาน กิจกรรม ทั้งในและนอกสถานที่ของรัฐ รวมถึง Zoom/Google Meeting ฯลฯ",
    rates: [
      "1.1 ค่าอาหารว่างและเครื่องดื่ม: 50 บาท/คน/มื้อ",
      "1.2 ค่าอาหารกลางวัน: 150 บาท/คน/มื้อ",
      "1.3 ค่าอาหารเย็น: 400 บาท/คน/มื้อ",
      "1.4 ค่าบริการรับ-ส่ง: ตามใบเสร็จ/หลักฐาน",
    ],
    capThb: null,
    restrictions: [],
    extraAdvanceDocuments: [],
    clearingDocuments: [
      "ใบขอเบิกค่าใช้จ่ายการจัดโครงการและเดินทางไปปฏิบัติงาน (FM-AF-002)",
      "ใบเสร็จรับเงิน",
      "รายชื่อผู้เข้าร่วมประชุม (ภายในล้วน: ชื่อ ตำแหน่ง และลงลายมือชื่อ; มีบุคคลภายนอก: ชื่อ ตำแหน่ง สังกัด หรือข้อมูลสรุปจากการ Scan QR Code)",
    ],
    acceptedReceipts: [
      "ใบเสร็จรับเงิน",
      "ใบเสร็จรับเงิน/ใบกำกับภาษี (อย่างย่อ)",
      "ใบเสร็จรับเงิน/ใบกำกับภาษี",
      "บิลเงินสด",
      "ใบสำคัญรับเงิน (FM-AF-014)",
      "ใบรับรองแทนใบเสร็จ (FM-AF-035/FM-AF-036)",
    ],
  },
  A2: {
    scope:
      "ค่าอาหารและเครื่องดื่มในการเลี้ยงรับรอง (กรณีหน่วยงานอื่นหรือบุคคลภายนอกเข้าดูงาน หรือเยี่ยมชมหน่วยงาน)",
    rates: [
      "ไม่มีอัตราตายตัวในชีต (ครอบคลุม 2.1 อาหารว่าง, 2.2 กลางวัน, 2.3 เย็น, 2.4 รับ-ส่ง)",
    ],
    capThb: null,
    restrictions: [
      "กรณียืมเงินหรือเบิกเงินสำรองจ่าย ให้จัดทำเอกสารขออนุมัติแยกออกมาต่างหากจากกิจกรรมอื่น",
    ],
    extraAdvanceDocuments: [
      "จัดทำเอกสารขออนุมัติแยกจากกิจกรรมอื่น",
    ],
    clearingDocuments: [
      "ใบขอเบิกค่าใช้จ่ายฯ (FM-AF-002) แยกชุดจากกิจกรรมอื่น",
      "ใบเสร็จรับเงิน",
      "รายชื่อและรูปถ่ายของผู้เข้าร่วมเลี้ยงรับรอง (FM-AF-019 แสดงชื่อ ตำแหน่ง สังกัด และรูปถ่ายในสถานที่ที่เหมาะสม)",
      "บันทึกข้อความขออนุมัติใช้จ่ายค่าอาหารและเครื่องดื่มในการเลี้ยงรับรอง",
    ],
    acceptedReceipts: [
      "ใบเสร็จรับเงิน",
      "ใบเสร็จรับเงิน/ใบกำกับภาษี (อย่างย่อ)",
      "ใบเสร็จรับเงิน/ใบกำกับภาษี",
      "บิลเงินสด",
      "ใบสำคัญรับเงิน (FM-AF-014)",
      "ใบรับรองแทนใบเสร็จ (FM-AF-035/FM-AF-036)",
    ],
  },
  A3: {
    scope: "ค่าอาหารและเครื่องดื่ม สำหรับประชุมทีม/ประชุมฝ่าย",
    rates: ["3.1 ค่าอาหารและเครื่องดื่ม: 300 บาท/คน", "3.2 ค่าบริการรับ-ส่ง"],
    capThb: null,
    restrictions: [],
    extraAdvanceDocuments: [],
    clearingDocuments: [
      "ใบขอเบิกค่าใช้จ่ายฯ (FM-AF-002)",
      "ใบเสร็จรับเงิน หรือ FM-AF-014 + สำเนาบัตรประชาชน หรือ FM-AF-035/FM-AF-036",
      "รายชื่อผู้เข้าร่วมประชุมฝ่าย (แสดงชื่อ ตำแหน่ง และลงลายมือชื่อทุกครั้ง)",
    ],
    acceptedReceipts: [
      "ใบเสร็จรับเงิน",
      "ใบเสร็จรับเงิน/ใบกำกับภาษี (อย่างย่อ)",
      "ใบเสร็จรับเงิน/ใบกำกับภาษี",
      "บิลเงินสด",
      "ใบสำคัญรับเงิน (FM-AF-014)",
      "ใบรับรองแทนใบเสร็จ (FM-AF-035/FM-AF-036)",
    ],
  },
  A4: {
    scope: "ค่าอาหารและเครื่องดื่ม inhouse training",
    rates: [
      "4.1 ค่าอาหารว่างและเครื่องดื่ม: 50 บาท/คน/มื้อ (ใช้บริการร้านค้าภายในอาคาร)",
      "4.2 ค่าอาหารกลางวัน: 60 บาท/คน/มื้อ",
      "4.3 ค่าบริการรับ-ส่ง",
    ],
    capThb: null,
    restrictions: ["4.1 ค่าอาหารว่างใช้บริการร้านค้าภายในอาคาร"],
    extraAdvanceDocuments: [],
    clearingDocuments: [
      "ใบขอเบิกค่าใช้จ่ายฯ (FM-AF-002)",
      "ใบเสร็จรับเงิน หรือ FM-AF-014 + สำเนาบัตรประชาชน หรือ FM-AF-035/FM-AF-036",
      "รายชื่อผู้เข้าร่วมประชุม/อบรม/กิจกรรม (แสดงชื่อ ตำแหน่ง และลงลายมือชื่อทุกครั้ง)",
    ],
    acceptedReceipts: [
      "ใบเสร็จรับเงิน",
      "ใบเสร็จรับเงิน/ใบกำกับภาษี (อย่างย่อ)",
      "ใบเสร็จรับเงิน/ใบกำกับภาษี",
      "บิลเงินสด",
      "ใบสำคัญรับเงิน (FM-AF-014)",
      "ใบรับรองแทนใบเสร็จ (FM-AF-035/FM-AF-036)",
    ],
  },
  A5: {
    scope: "ค่าลงทะเบียน (5.1 อบรม, 5.2 เข้าร่วมกิจกรรม, 5.3 เข้าเยี่ยมชมสถานที่)",
    rates: [],
    capThb: null,
    restrictions: [],
    extraAdvanceDocuments: [
      "หนังสือเชิญ/E-mail (กรณีองค์กร/หน่วยงานอื่นเชิญไปเข้าร่วมอบรม)",
      "เอกสารขออนุมัติการเข้าร่วมอบรมจากฝ่าย HD (กรณีขอไปอบรมเอง)",
    ],
    clearingDocuments: [
      "ใบขอเบิกค่าใช้จ่ายฯ (FM-AF-002)",
      "รายงานผลการปฏิบัติงาน (FM-AF-002)",
      "ใบเสร็จรับเงิน หรือ FM-AF-014 + สำเนาบัตรประชาชน หรือ FM-AF-035/FM-AF-036",
    ],
    acceptedReceipts: [
      "ใบเสร็จรับเงิน/ใบกำกับภาษี",
      "ใบเสร็จรับเงิน",
      "ใบเสร็จรับเงิน (Receipt)",
    ],
  },
  A6: {
    scope: "ค่าเงินรางวัล (6.1 ค่าเงินรางวัล, 6.2 Voucher/บัตรกำนัล)",
    rates: [],
    capThb: null,
    restrictions: [],
    extraAdvanceDocuments: ["เอกสารประกอบการโอนเงิน (ถ้ามี)"],
    clearingDocuments: [
      "ใบขอเบิกค่าใช้จ่ายฯ (FM-AF-002)",
      "ใบเสร็จรับเงิน หรือ FM-AF-014 + สำเนาบัตรประชาชนผู้รับเงิน หรือ FM-AF-035/FM-AF-036",
    ],
    acceptedReceipts: ["ใบสำคัญรับเงิน และสำเนาบัตรประชาชน"],
  },
  A7: {
    scope: "ค่าตอบแทนวิทยากร (7.1 บรรยาย, 7.2 ปฏิบัติการ, 7.3 สันทนาการ)",
    rates: [
      "7.1 ค่าตอบแทนวิทยากรบรรยาย: ชั่วโมงละ 2,000 บาท",
      "7.2 ค่าตอบแทนวิทยากรปฏิบัติการ: ชั่วโมงละ 1,000 บาท",
      "7.3 ค่าตอบแทนในการให้บริการสันทนาการ (*งบ มช. ห้ามใช้*)",
      "การนับชั่วโมง: 50 นาทีขึ้นไปนับ 1 ชม. · 25–49 นาทินับ 0.5 ชม. (ไม่ต้องหักเวลาพักว่าง); ขออัตราพิเศษขึ้นกับดุลยพินิจผู้อำนวยการ",
    ],
    capThb: null,
    restrictions: [
      "ห้ามเบิกค่าตอบแทนวิทยากรบรรยายมากกว่า 1 คนต่อการบรรยาย 1 เรื่อง",
      "7.3 สันทนาการ: งบ มช. ห้ามใช้",
    ],
    extraAdvanceDocuments: [
      "กำหนดการของกิจกรรม",
      "หนังสือเชิญ/E-mail เชิญวิทยากร (ถ้ามี)",
    ],
    clearingDocuments: [
      "ใบขอเบิกค่าใช้จ่ายฯ (FM-AF-002)",
      "ใบสำคัญรับเงิน FM-AF-014 (ระบุชื่อกิจกรรมและจำนวนชั่วโมงในการเป็นวิทยากร)",
      "สำเนาบัตรประชาชนของผู้รับเงิน (พร้อมรับรองสำเนาถูกต้อง) (ถ้ามี)",
      "ประวัติโดยย่อ (CV) ของวิทยากรบรรยาย/ปฏิบัติการ",
      "กำหนดการของกิจกรรม",
      "หนังสือเชิญ/E-mail เชิญวิทยากร",
      "หนังสือตอบรับ",
    ],
    acceptedReceipts: ["ใบสำคัญรับเงิน และสำเนาบัตรประชาชน"],
  },
  A8: {
    scope: "ค่าตอบแทนกรรมการ (8.1) และนักศึกษา (8.2)",
    rates: [
      "8.1 ค่าตอบแทนกรรมการ: ชั่วโมงละ 2,000 บาท",
      "8.2 นักศึกษาปฏิบัติงาน: ชั่วโมงละ 50 บาท (ไม่เกิน 8 ชม./วัน, เศษเกิน 30 นาทีนับ 1 ชม. ไม่ถึงตัดทิ้ง)",
      "8.2 นักศึกษาฝึกงาน: ป.ตรี วันละ 200 บาท · ปวส./ปวช. วันละ 100 บาท (มาหลัง 09.00 น. นับลาครึ่งวัน จ่ายกึ่งหนึ่ง)",
    ],
    capThb: null,
    restrictions: [],
    extraAdvanceDocuments: [
      "หนังสือเชิญ/E-mail เชิญกรรมการ หรือ หนังสือส่งตัวนักศึกษาฝึกงาน",
    ],
    clearingDocuments: [
      "ใบขอเบิกค่าใช้จ่ายฯ (FM-AF-002)",
      "ใบสำคัญรับเงิน FM-AF-014 (ระบุชื่อกิจกรรม วันที่ เวลา และจำนวนชั่วโมง)",
      "สำเนาบัตรประชาชนของผู้รับเงิน (พร้อมรับรองสำเนาถูกต้อง)",
      "ตารางบันทึกการเข้าออกงานของนักศึกษาปฏิบัติงาน (กรณี The Brick Startup Space/Plus/X)",
    ],
    acceptedReceipts: ["ใบสำคัญรับเงิน และสำเนาบัตรประชาชน"],
  },
  A9: {
    scope:
      "ค่าใช้จ่ายในการเดินทางไปราชการ (9.1 ที่พัก, 9.2 พาหนะ, 9.3 จอดรถ, 9.4 เบี้ยเลี้ยง, 9.5 เปลี่ยน/คืนตั๋ว, 9.6 ทางด่วน, 9.7 ประกันเดินทาง)",
    rates: [
      "9.1 ที่พักต่างจังหวัด: 1 ท่าน ≤ 2,200 · 2 ท่าน ≤ 2,400 · 3 ท่าน ≤ 3,000 บาท/คืน (พักกับผู้บริหารขึ้นกับดุลยพินิจผู้บริหาร; ต่างประเทศอ้างอิงเรทกระทรวงการคลัง ให้ถาม AFP)",
      "9.2 ตั๋วเครื่องบิน: ผู้บริหาร = Flexed · หัวหน้าทีม/ผู้ช่วย = ปกติเท่านั้น (Flexed ต้องขออนุมัติผู้บริหารก่อน) · พนักงาน = ปกติเท่านั้น",
      "9.4 เบี้ยเลี้ยงในประเทศ (บวกเพิ่ม 1 ชม.): 1–6 ชม. = 0 · 7–12 ชม. = 150 · 13–24 ชม. = 300 บาท",
      "9.4 เบี้ยเลี้ยงต่างประเทศ: ผู้บริหาร 3,100 บาท/วัน · พนักงาน 2,100 บาท/วัน (24 ชม.=1 วัน, เศษ ≥12 ชม. นับ 1 วัน)",
    ],
    capThb: null,
    restrictions: [
      "ตั้งแต่ 1 ก.ย. 2569 การจ้างเหมารถตู้/เช่าพาหนะ (รวม-ไม่รวมน้ำมัน) ย้ายไปหมวด BV (เพดาน 10,000 บาท/ผู้รับจ้าง/กิจกรรม)",
    ],
    extraAdvanceDocuments: ["หนังสือเชิญ/E-mail เชิญไปร่วมงาน (ถ้ามี)"],
    clearingDocuments: [
      "9.1: FM-AF-002 + ใบเสร็จ + Folio (ชื่อ-ที่อยู่ผู้เข้าพัก, Check-in/Check-out เว้นใบเสร็จระบุครบ)",
      "9.2 ตั๋วเครื่องบิน: FM-AF-002 + ใบเสร็จขาไป–ขากลับ + Boarding Pass หรือ Itinerary หรือ E-Ticket",
      "9.2 แท็กซี่/BTS/MRT/รถเมล์: FM-AF-002 + FM-AF-035/FM-AF-036 (+ รูปถ่ายมิเตอร์กรณีแท็กซี่)",
      "9.3/9.6: FM-AF-002 + ใบเสร็จหรือ FM-AF-035/FM-AF-036 + บัตรจอดรถ/ตั๋วทางด่วน (ถ้ามี)",
      "9.4 เบี้ยเลี้ยง: FM-AF-002 + รายงานผลการปฏิบัติงาน + หลักฐานการจ่ายเงินเดินทาง (FM-AF-002)",
      "9.5 คืน/เปลี่ยนบัตร: FM-AF-002 + ใบเสร็จ + บันทึกข้อความชี้แจง · 9.7 ประกันเดินทาง: เพิ่มกรมธรรม์/ตารางกรมธรรม์",
    ],
    acceptedReceipts: [
      "ใบเสร็จรับเงิน/ใบกำกับภาษี + Folio",
      "ใบเสร็จค่าตั๋วเครื่องบิน + Boarding Pass / Itinerary / E-Ticket",
      "ใบรับรองแทนใบเสร็จ (FM-AF-035/FM-AF-036)",
      "หลักฐานการจ่ายเงินเดินทาง",
    ],
  },
  A11: {
    scope: "ค่าไปรษณีย์ (11.1 ค่าบริการไปรษณีย์, 11.2 ค่าเช่าตู้ไปรษณีย์)",
    rates: [],
    capThb: null,
    restrictions: [],
    extraAdvanceDocuments: [],
    clearingDocuments: [
      "ใบขอเบิกค่าใช้จ่ายฯ (FM-AF-002)",
      "ใบเสร็จรับเงิน หรือ FM-AF-014 + สำเนาบัตรประชาชน หรือ FM-AF-035/FM-AF-036",
    ],
    acceptedReceipts: ["ใบเสร็จรับเงิน", "FM-AF-014", "FM-AF-035/FM-AF-036"],
  },
  A12: {
    scope:
      "ค่าตรวจสอบเพื่อรับรองระบบการทำงานหรือมาตรฐานการทำงาน (ISO) (12.1)",
    rates: [],
    capThb: null,
    restrictions: [],
    extraAdvanceDocuments: [],
    clearingDocuments: ["ใบขอเบิกค่าใช้จ่ายฯ (FM-AF-002)", "ใบเสร็จรับเงิน"],
    acceptedReceipts: ["ใบเสร็จรับเงิน"],
  },
  A13: {
    scope:
      "ค่าสมาชิกหรือค่าบำรุงประจำปีของสถาบัน องค์กร หรือสโมสรต่างๆ (13.1)",
    rates: [],
    capThb: null,
    restrictions: [],
    extraAdvanceDocuments: [],
    clearingDocuments: [
      "ใบขอเบิกค่าใช้จ่ายฯ (FM-AF-002)",
      "ใบเสร็จรับเงิน หรือ FM-AF-014 + สำเนาบัตรประชาชน หรือ FM-AF-035/FM-AF-036",
    ],
    acceptedReceipts: ["ใบเสร็จรับเงิน", "ใบรับรองแทนใบเสร็จ"],
  },
  A14: {
    scope: "ค่าสวัสดิการพนักงาน (14.1 ค่าตรวจสุขภาพประจำปี, 14.2 ค่าใช้จ่ายสำหรับพิธีศพ)",
    rates: [],
    capThb: null,
    restrictions: ["สำหรับทีมพัฒนาศักยภาพบุคลากร (HD) เป็นผู้ยืมเท่านั้น"],
    extraAdvanceDocuments: [
      "14.1: ใบเสนอราคา หรือรายละเอียดรายการการตรวจสุขภาพ (ถ้ามี)",
    ],
    clearingDocuments: [
      "14.1: FM-AF-002 + ใบเสร็จรับเงิน + รายชื่อผู้เข้ารับการตรวจสุขภาพ",
      "14.2: FM-AF-002 + ใบสำคัญรับเงิน",
    ],
    acceptedReceipts: ["14.1: ใบเสร็จรับเงิน", "14.2: ใบสำคัญรับเงิน"],
  },
  A15: {
    scope:
      "ค่าสนับสนุนผู้ประกอบการ/ผู้เข้าร่วมกิจกรรม/ม.เครือข่าย (15.1 การตลาด/เดินทาง/ที่พัก, 15.2 ผู้เข้าร่วม, 15.3 ม.เครือข่าย)",
    rates: [],
    capThb: null,
    restrictions: ["จ่ายเงินให้ผู้ประกอบการหรือผู้เข้าร่วมกิจกรรมโดยตรงเท่านั้น"],
    extraAdvanceDocuments: [],
    clearingDocuments: [
      "ใบขอเบิกค่าใช้จ่ายฯ (FM-AF-002)",
      "ด้านการตลาด: ใบเสร็จรับเงิน / บิลเงินสด / ใบแจ้งค่าบริการ",
      "ด้านการเดินทาง/ที่พัก/ผู้เข้าร่วม: ใบสำคัญรับเงิน (FM-AF-014 ระบุชื่อกิจกรรม) + สำเนาบัตรประชาชนพร้อมรับรองสำเนาถูกต้อง",
    ],
    acceptedReceipts: [
      "ใบเสร็จรับเงิน / บิลเงินสด / ใบแจ้งค่าบริการ (ด้านการตลาด)",
      "ใบสำคัญรับเงิน + สำเนาบัตรประชาชน (เดินทาง/ที่พัก/ผู้เข้าร่วม)",
    ],
  },
  A16: {
    scope:
      "ค่าบริการอื่นๆ (ค่าบริการในการดำเนินงาน, ค่าธรรมเนียมธนาคาร, ค่าทำบัตรพนักงาน)",
    rates: [],
    capThb: null,
    restrictions: ["ค่าทำบัตรพนักงาน: เฉพาะทีม HD เท่านั้น"],
    extraAdvanceDocuments: [],
    clearingDocuments: [
      "ใบขอเบิกค่าใช้จ่ายฯ (FM-AF-002)",
      "ใบเสร็จรับเงิน หรือ FM-AF-014 + สำเนาบัตรประชาชน หรือ FM-AF-035/FM-AF-036",
    ],
    acceptedReceipts: ["ใบเสร็จรับเงิน", "FM-AF-014", "FM-AF-035/FM-AF-036"],
  },
  A17: {
    scope:
      "สินค้า INNO STORE / ค่าใช้บริการ NSP Food Hall / สินค้าที่ระลึก RSP North / STeP",
    rates: [],
    capThb: null,
    restrictions: [
      "การใช้บริการ NSP Food Hall เพื่อจัดอาหารต้องแนบเอกสารตามประเภทอาหาร (ประชุม A1, เลี้ยงรับรอง A2 + FM-AF-019 + บันทึกข้อความ, ประชุมทีม A3, หรือ inhouse A4)",
    ],
    extraAdvanceDocuments: [],
    clearingDocuments: [
      "FM-AF-002 + FM-AF-035/FM-AF-036",
      "INNO STORE: ใบเสร็จรับเงินจาก NSP INNO STORE (+ เอกสารประชุม/เลี้ยงรับรองหากเป็นค่าอาหาร)",
      "NSP Food Hall / ของที่ระลึก: ใบเสนอราคา + หลักฐานการโอนเงิน (+ เอกสารผู้เข้าร่วม/รูปถ่ายตามกรณี)",
    ],
    acceptedReceipts: ["ใบรับรองแทนใบเสร็จ (FM-AF-035/FM-AF-036)", "ใบเสร็จ NSP INNO STORE"],
  },
  A18: {
    scope:
      "ค่าสาธารณูปโภค (ค่าน้ำมันรถยานพาหนะส่วนงาน, ค่าซิมการ์ดและโรมมิ่ง, ค่าโทรศัพท์/อินเทอร์เน็ตขององค์กรรายเดือน)",
    rates: [],
    capThb: null,
    restrictions: [
      "แท็บแนวปฏิบัติ 1 ก.ค. 69 ระบุเฉพาะทีม GA เท่านั้น (แท็บหมวด A เดิมไม่ระบุจำกัดทีม — ให้ยืนยันกับ AFP/GA)",
    ],
    extraAdvanceDocuments: [],
    clearingDocuments: [
      "ใบขอเบิกค่าใช้จ่ายฯ (FM-AF-002)",
      "ใบเสร็จรับเงิน หรือ FM-AF-014 + สำเนาบัตรประชาชน หรือ FM-AF-035/FM-AF-036",
    ],
    acceptedReceipts: ["ใบเสร็จรับเงิน/ใบกำกับภาษี"],
  },
  A19: {
    scope:
      "ขอใช้บริการหน่วยงานภายในมหาวิทยาลัยเชียงใหม่ (การตรวจวิเคราะห์ตัวอย่าง, การทดสอบผลิตภัณฑ์, และอื่นๆ)",
    rates: ["วงเงินไม่เกิน 50,000 บาท เท่านั้น"],
    capThb: 50_000,
    restrictions: ["วงเงินไม่เกิน 50,000 บาท เท่านั้น"],
    extraAdvanceDocuments: [],
    clearingDocuments: [
      "ใบขอเบิกค่าใช้จ่ายฯ (FM-AF-002)",
      "ใบเสร็จรับเงิน หรือ FM-AF-014 + สำเนาบัตรประชาชน หรือ FM-AF-035/FM-AF-036",
    ],
    acceptedReceipts: ["ใบเสร็จรับเงิน", "FM-AF-014", "FM-AF-035/FM-AF-036"],
  },
};

const B_CATEGORY_DETAILS = {
  B1: {
    scope:
      "ค่าใช้จ่ายจัดประชุม/อบรม/สัมมนา/จัดงาน ทั้งในและนอกสถานที่ของรัฐ รวม Zoom/Google Meet (B1.1–B1.8)",
    restrictions: [
      "B1.5 ของที่ระลึกวิทยากร: ห้ามจัดซื้อครุภัณฑ์เพื่อใช้เป็นของขวัญ/ของที่ระลึก/ของรางวัล",
    ],
  },
  B2: {
    scope:
      "ค่ารับรองอื่น ๆ นอกเหนือจากอาหาร-เครื่องดื่ม และวัสดุอุปโภคบริโภคสำหรับให้บริการบุคคลภายนอก",
    restrictions: ["เฉพาะ The Brick startup space และ The Brick Plus"],
  },
  B3: {
    scope:
      "ค่าโล่/ใบประกาศนียบัตร/กรอบใบประกาศ (พนักงาน/ผู้ช่วยเหลือ/กิจกรรมประกวด)",
    restrictions: [],
  },
  B4: {
    scope:
      "ของขวัญ/ของที่ระลึกแสดงความยินดี เทศกาล/โอกาสสำคัญ และค่าใช้จ่ายจัดงานเฉลิมพระเกียรติหรือพิธีฌาปนกิจในนามหน่วยงาน (B4.1–B4.2)",
    restrictions: [
      "B4.1 ของขวัญ/ของที่ระลึก: ห้ามจัดซื้อครุภัณฑ์เพื่อใช้เป็นของขวัญ/ของที่ระลึก/ของรางวัล",
    ],
  },
  B5: { scope: "ค่าประดับตกแต่งอาคารสถานที่ของรัฐ", restrictions: [] },
  B6: { scope: "ค่ากำจัดสัตว์พาหะโรค/เชื้อโรค-เชื้อรา หน่วยงานรัฐ", restrictions: [] },
  B7: {
    scope:
      "ค่าสมาชิก/จัดซื้อหนังสือ-จุลสาร-วารสาร-สื่ออิเล็กทรอนิกส์ รวม Shutterstock, Line OA (B7.1–B7.2)",
    restrictions: [
      "B7.1 cookies เฉพาะทีม IQI เท่านั้น",
      "จัดซื้อโปรแกรม/สิทธิ์เว็บไซต์ (B7.1) ต้องได้รับอนุมัติจากคณะกรรมการ ICT Committee ก่อน (cmu.to/it-request ผ่านทีม IQI)",
    ],
  },
  B8: { scope: "ค่ากำจัดสิ่งปฏิกูล/จัดเก็บขยะ", restrictions: [] },
  B9: {
    scope:
      "วัสดุอำนวยความสะดวกปฏิบัติงาน และวัตถุดิบการผลิต/การจัดกิจกรรม (B9.1–B9.2)",
    restrictions: [
      "วัสดุอุปโภคบริโภคพนักงานเฉพาะทีม HD เท่านั้น",
      "B9.2 พิธีกรรมทางศาสนา: ดำเนินการผ่าน 5/10000 และต้องแนบรูปถ่ายของไหว้ที่วางหน้าศาลเรียบร้อยแล้ว (แทนหมวด A10 เดิมที่ยกเลิกแล้ว)",
    ],
  },
  B10: { scope: "ค่าน้ำดื่ม", restrictions: [] },
  B11: { scope: "ค่าใช้จ่ายรับเสด็จ/เกี่ยวเนื่องพระราชวงศ์", restrictions: [] },
  B12: {
    scope:
      "ค่าจ้างดำเนินงานนอกเหนือจัดกิจกรรม — ผลิต/บรรจุหีบห่อ (B12.1) และทำความสะอาด/ล้างจาน (B12.2)",
    restrictions: [
      "B12.1 เฉพาะทีม LES/FOODFABR/Foodhall",
      "B12.2 เฉพาะทีม LES/FOODFABR/FOODHALL/IFU/Tech Up/HD",
    ],
  },
};

const FUNDING_FORMS = {
  advance: {
    label: "ขอยืมเงินโครงการ (QP-AF-003 ข้อ 4.1)",
    documents: [
      "สัญญายืมเงิน (FM-AF-001)",
      "ใบขออนุมัติจัดโครงการและเดินทางไปปฏิบัติงาน (FM-AF-002)",
      "ข้อเสนอโครงการ การวางแผนการดำเนินงาน (FM-AF-003)",
      "ใบแจ้งหนี้/ใบเสนอราคา (ถ้ามี)",
    ],
    notes: [
      "ห้ามจ่ายเงินก่อนได้รับอนุมัติสัญญายืม และห้ามใช้เงินยืมสำหรับหมวด C หรือรายการจ้าง/บริการเกิน 10,000 บาทที่ต้องผ่านงานพัสดุ",
    ],
  },
  clearing: {
    label: "เคลียร์เงินยืมโครงการ (QP-AF-003 ข้อ 4.2)",
    documents: [
      "ใบขอเบิกค่าใช้จ่ายการจัดโครงการและเดินทางไปปฏิบัติงาน (FM-AF-002)",
      "ใบเสร็จรับเงิน หรือใบสำคัญรับเงิน (FM-AF-014)",
      "สำเนาบัตรประชาชนผู้รับเงิน หรือใบรับรองแทนใบเสร็จ/ใบรับรองการจ่ายเงิน (พนักงาน FM-AF-035 / ผู้บริหาร FM-AF-036)",
      "เอกสารประกอบเฉพาะงาน (เช่น FM-AF-015 ใบเซ็นชื่อเข้าร่วม / FM-AF-019 ใบรายชื่อเลี้ยงรับรอง / บันทึกข้อความ ถ้ามี)",
      "รายงานขอความเห็นชอบ (ต้องทำภายในกำหนดตามหมวด)",
    ],
    notes: [
      "ต้องสแกน/ถ่ายรูปใบเสร็จเข้าสู่ระบบตรวจสอบใบเสร็จรับเงินใน MIS STeP เพื่อให้งานการเงินตรวจอนุมัติก่อนส่งเอกสารฉบับจริง",
    ],
  },
  reserve: {
    label: "สำรองเงินจ่ายล่วงหน้า (QP-AF-003 ข้อ 4.3)",
    documents: [
      "ขั้นขออนุมัติสำรองจ่าย: ใบขอเบิกค่าใช้จ่ายฯ (FM-AF-002) + ข้อเสนอโครงการฯ (FM-AF-003) (ไม่ต้องทำสัญญายืมเงิน FM-AF-001)",
      "ขั้นขอเบิกเงินสำรองจ่าย: ตรวจใบเสร็จในระบบ MIS STeP + แนบชุดอนุมัติสำรองจ่าย + ใบเสร็จรับเงิน/หลักฐานการจ่ายจริง",
    ],
    notes: ["กรณีขอเบิกสำรองจ่ายไม่ต้องแนบสัญญายืมเงิน (FM-AF-001)"],
  },
};

const BV_TRAVEL_REASON_PARTS = [
  "1. ผู้เดินทาง / ผู้เกี่ยวข้อง (ใคร)",
  "2. วัตถุประสงค์การเดินทาง (ทำอะไร เช่น รับ / ส่ง / อำนวยความสะดวกในการเดินทาง)",
  "3. วันที่หรือช่วงวันที่เดินทาง (เมื่อไร)",
  "4. เส้นทาง / สถานที่ / ต้นทาง–ปลายทาง (จากไหนไปไหน)",
  "5. ชื่อกิจกรรม / โครงการ / งานที่เกี่ยวข้อง (เพื่อกิจกรรมอะไร)",
];

const AFP_DISCLAIMER =
  "ข้อมูลอ้างอิงจากเอกสาร AFP ที่ลงทะเบียนไว้เท่านั้น ไม่ใช่การอนุมัติเบิกจ่าย อัตราที่ไม่ได้ระบุในเอกสาร (เช่น เงินชดเชยคอมพิวเตอร์พกพา เรทที่พักต่างประเทศตามระเบียบกระทรวงการคลัง เกณฑ์ภาษี หรือขออัตราพิเศษ) ต้องสอบถามงานการเงิน/พัสดุ AFP และยึดฉบับควบคุมใน STeP MIS เป็นหลัก";

function formsForMode(fundingMode, { omitApprovalReport = false } = {}) {
  const source = omitApprovalReport
    ? {
        ...FUNDING_FORMS,
        clearing: {
          ...FUNDING_FORMS.clearing,
          documents: FUNDING_FORMS.clearing.documents.filter(
            (doc) => !doc.startsWith("รายงานขอความเห็นชอบ"),
          ),
        },
      }
    : FUNDING_FORMS;
  if (fundingMode && Object.hasOwn(source, fundingMode)) {
    return { [fundingMode]: source[fundingMode] };
  }
  return source;
}

export function checkAfpCategory({ category, amountThb, fundingMode } = {}) {
  const raw = String(category || "").trim();
  const upper = raw.toUpperCase();
  const hasAmount = typeof amountThb === "number" && Number.isFinite(amountThb);

  if (upper === "A") {
    return {
      found: true,
      category: "A",
      scope:
        "หมวด A (A1–A19 ยกเว้น A10) — ค่าใช้จ่ายที่ผ่านเงินยืมได้เลย ไม่ติดเพดาน 10,000 บาทต่อหมวด และไม่ต้องทำรายงานขอความเห็นชอบ 3 วันทำการ",
      advanceAllowed: true,
      approvalReportRequired: false,
      eSignatureSupported: false,
      subCategories: Object.keys(A_CATEGORY_DETAILS),
      retiredSubCategories: [
        { code: "A10", replacedBy: "B9.2", note: "พิธีกรรมทางศาสนา ย้ายไปหมวด B9.2" },
      ],
      ...(hasAmount ? { amountThb } : {}),
      forms: formsForMode(fundingMode, { omitApprovalReport: true }),
      citations: [
        "afp-category-a (หมวด A1–A19)",
        "afp-operational-circulars (ข้อ 3.0 ภาพรวมหมวด A)",
        "qp-af-003 (REV 02)",
      ],
      disclaimer: AFP_DISCLAIMER,
    };
  }

  if (/^A10(?:\.\d+)?$/.test(upper)) {
    return {
      found: true,
      category: upper,
      baseCategory: "A10",
      retired: true,
      replacedBy: "B9.2",
      scope:
        "หมวด A10 เดิมถูกยกเลิก/เว้นว่างแล้ว และถูกแทนที่ด้วยหมวด B9.2 (ค่าใช้จ่ายเกี่ยวกับพิธีกรรมทางศาสนา ผ่าน 5/10000 และแนบรูปถ่ายของไหว้หน้าศาล)",
      ...(hasAmount ? { amountThb } : {}),
      citations: [
        "afp-operational-circulars (ข้อ 3 หมวด B9.2 และข้อ 3.0 ภาพรวมหมวด A)",
        "afp-category-a (ตาราง A10 ยกเลิก → B9.2)",
      ],
      disclaimer: AFP_DISCLAIMER,
    };
  }

  const aMatch = /^A(1[1-9]|[1-9])(?:\.(\d+))?$/.exec(upper);
  if (aMatch) {
    const base = `A${aMatch[1]}`;
    const info = A_CATEGORY_DETAILS[base];
    const overCap = hasAmount && info.capThb !== null ? amountThb > info.capThb : undefined;
    return {
      found: true,
      category: upper,
      baseCategory: base,
      scope: info.scope,
      rates: info.rates,
      advanceAllowed: true,
      approvalReportRequired: false,
      eSignatureSupported: false,
      capThb: info.capThb,
      capBasis:
        info.capThb !== null
          ? `จำกัดวงเงินไม่เกิน ${info.capThb.toLocaleString("en-US")} บาท`
          : "ไม่ติดเพดานรวม 10,000 บาทต่อหมวดแบบหมวด B (ดูอัตรา/เงื่อนไขเฉพาะรายการ)",
      restrictions: info.restrictions,
      extraAdvanceDocuments: info.extraAdvanceDocuments,
      clearingDocuments: info.clearingDocuments,
      acceptedReceipts: info.acceptedReceipts,
      ...(hasAmount ? { amountThb, ...(overCap !== undefined ? { overCap } : {}) } : {}),
      ...(overCap
        ? {
            overCapWarning: `ยอดที่ระบุเกินเพดาน ${info.capThb.toLocaleString("en-US")} บาทของหมวด ${base} ต้องประสานงานการเงินและงานพัสดุ AFP`,
          }
        : {}),
      forms: formsForMode(fundingMode, { omitApprovalReport: true }),
      citations: [
        "afp-category-a (หมวด A1–A19)",
        "afp-operational-circulars (ข้อ 3.0 ภาพรวมหมวด A)",
        "qp-af-003 (REV 02)",
      ],
      disclaimer: AFP_DISCLAIMER,
    };
  }

  if (upper === "BV" || upper === "BV1" || upper === "BV2") {
    const overCap = hasAmount ? amountThb > 10_000 : undefined;
    return {
      found: true,
      category: upper,
      scope:
        upper === "BV1"
          ? "ค่าพาหนะรวมน้ำมันเชื้อเพลิง (จ้างเหมาพร้อมคนขับ/เช่า)"
          : upper === "BV2"
            ? "ค่าพาหนะไม่รวมน้ำมันเชื้อเพลิง (จ้างเหมาพร้อมคนขับ/เช่า)"
            : "ค่าจ้างเหมาพาหนะรวมน้ำมัน (BV1) และค่าเช่ารถไม่รวมน้ำมันเชื้อเพลิง (BV2)",
      effectiveDate: "2026-09-01",
      capThb: 10_000,
      capBasis:
        "ไม่เกิน 10,000 บาท/คนขับรถ/กิจกรรม (ดำเนินการผ่านการจัดซื้อจัดจ้างภาครัฐ ว.119)",
      eSignatureSupported: true,
      eSignatureNote:
        "รองรับการเพิ่มลายเซ็น E-Signature ใน STeP MIS แล้ว (เริ่มใช้งานจริงปีงบประมาณ 2570)",
      ...(hasAmount ? { amountThb, overCap } : {}),
      ...(overCap
        ? {
            overCapWarning:
              "ยอดที่ระบุเกินเพดาน 10,000 บาท/คนขับรถ/กิจกรรม ต้องดำเนินการผ่านกระบวนการจัดซื้อจัดจ้างของงานพัสดุ และห้ามใช้เงินยืม",
          }
        : {}),
      bvTravelReasonParts: BV_TRAVEL_REASON_PARTS,
      bvSentenceTemplate:
        "เพื่อ [รับ/ส่ง/อำนวยความสะดวกในการเดินทาง] [วิทยากร/บุคลากร/ผู้เข้าร่วมกิจกรรม] วันที่ [วันเดินทาง] จาก [ต้นทาง] ไปยัง [ปลายทาง] เพื่อ [ชื่อกิจกรรม/โครงการ/วัตถุประสงค์]",
      forms: formsForMode(fundingMode),
      citations: [
        "afp-operational-circulars (ข้อ 3 หมวด BV, ข้อ 4 การจ้างเหมารถตู้, ข้อ 7 E-Signature)",
        "afp-bv-travel-reason (ประกาศงานพัสดุ 20 พ.ย. 2569)",
        "qp-af-003 (REV 02)",
      ],
      disclaimer: AFP_DISCLAIMER,
    };
  }

  const bMatch = /^B(1[0-2]|[1-9])(?:\.(\d+))?$/.exec(upper);
  if (bMatch) {
    const base = `B${bMatch[1]}`;
    const info = B_CATEGORY_DETAILS[base];
    const overCap = hasAmount ? amountThb > 10_000 : undefined;
    return {
      found: true,
      category: upper,
      baseCategory: base,
      scope: info.scope,
      effectiveDate: "2026-07-01",
      capThb: 10_000,
      capBasis:
        "ผลรวมทุกรายการย่อยในหมวดเดียวกันไม่เกิน 10,000 บาทต่อหมวด (ไม่ใช่ต่อใบเสร็จ)",
      reportDeadlineWorkingDays: 3,
      reportDeadlineNote:
        "ต้องจัดทำรายงานขอความเห็นชอบภายใน 3 วันทำการ นับถัดจากวันที่ในใบเสร็จรับเงินผ่าน STeP MIS (กฎ 5 วันทำการเดิมก่อน 1 ก.ค. 2569 ล้าสมัยแล้ว)",
      eSignatureSupported: true,
      eSignatureNote:
        "รองรับ E-Signature ใน STeP MIS (เริ่มใช้งานจริงปีงบประมาณ 2570)",
      restrictions: info.restrictions,
      ...(hasAmount ? { amountThb, overCap } : {}),
      ...(overCap
        ? {
            overCapWarning:
              "ยอดรวมเกินเพดาน 10,000 บาทต่อหมวดย่อย ส่วนเกินเบิกไม่ได้ และงานจ้างหรือบริการที่เกิน 10,000 บาทต้องผ่านงานพัสดุ ห้ามใช้เงินยืม",
          }
        : {}),
      forms: formsForMode(fundingMode),
      citations: [
        "afp-operational-circulars (ข้อ 3.1 หมวด B, ข้อ 7 E-Signature)",
        "qp-af-003 (REV 02)",
      ],
      disclaimer: AFP_DISCLAIMER,
    };
  }

  if (upper === "EMERGENCY" || raw === "ฉุกเฉิน" || raw === "หมวดฉุกเฉิน") {
    const overCap = hasAmount ? amountThb > 10_000 : undefined;
    return {
      found: true,
      category: "emergency",
      scope:
        "หมวดฉุกเฉิน (ระเบียบข้อ 79 วรรค 2) — แยกต่างหากจากหมวด B ใช้เมื่อไม่ดำเนินการทันทีจะเกิดความเสียหาย",
      conditionsRequired: [
        "1. มีความจำเป็นเร่งด่วน",
        "2. เกิดขึ้นโดยไม่ได้คาดการณ์ไว้ล่วงหน้า",
        "3. ไม่สามารถดำเนินการได้ทันในระยะเวลาปกติ",
        "ต้องได้รับความเห็นชอบจากหัวหน้าทีมหรือผู้บริหารทีมก่อนดำเนินการทุกครั้ง",
      ],
      capThb: 10_000,
      capBasis: "วงเงินไม่เกิน 10,000 บาท",
      reportDeadlineWorkingDays: 5,
      reportDeadlineNote: "รายงานขอความเห็นชอบภายใน 5 วันทำการ",
      ...(hasAmount ? { amountThb, overCap } : {}),
      ...(overCap
        ? {
            overCapWarning:
              "ยอดเกินเพดาน 10,000 บาท สำหรับหมวดฉุกเฉิน ต้องประสานงานพัสดุและAFP ทันที",
          }
        : {}),
      forms: formsForMode(fundingMode),
      citations: [
        "afp-operational-circulars (ข้อ 3.2 หมวดฉุกเฉิน)",
        "qp-af-003 (REV 02)",
      ],
      disclaimer: AFP_DISCLAIMER,
    };
  }

  if (upper === "C") {
    return {
      found: true,
      category: "C",
      scope:
        "หมวด C (งบวิจัย — ระเบียบข้อ 79 วรรค 2) ดำเนินการผ่านงานพัสดุเท่านั้น ห้ามใช้เงินยืม",
      coveredItems: [
        "1. งานจ้าง/บริการที่นอกเหนือตารางหมวด B และมูลค่าเกิน 10,000 บาท",
        "2. จัดซื้อครุภัณฑ์/สารเคมี",
        "3. ต้นแบบบรรจุภัณฑ์ / ออกแบบและผลิตผลิตภัณฑ์ต้นแบบ (ชิ้นงาน)",
        "4. ผลิตฉลากบรรจุภัณฑ์",
      ],
      capThb: null,
      advanceAllowed: false,
      ...(hasAmount ? { amountThb } : {}),
      warnings: [
        "ต้องดำเนินการผ่านงานพัสดุเท่านั้น ห้ามใช้เงินยืมโครงการ",
      ],
      citations: ["afp-operational-circulars (ข้อ 3.3 หมวด C)"],
      disclaimer: AFP_DISCLAIMER,
    };
  }

  return {
    found: false,
    category: raw,
    validCategories: ["A", "A1..A9", "A11..A19", "B1..B12", "BV", "BV1", "BV2", "emergency", "C"],
    disclaimer: AFP_DISCLAIMER,
  };
}

export function createStepCatalogTools({ rootDir }) {
  let cachedMis;
  let cachedDocs;

  async function loadMis() {
    if (!cachedMis) {
      const md = await readFile(
        join(rootDir, "docs/knowledge/mis-iso-document-register.md"),
        "utf8",
      );
      cachedMis = parseMisRegister(md);
    }
    return cachedMis;
  }

  async function loadDocs() {
    if (!cachedDocs) {
      const yaml = await readFile(
        join(rootDir, "manifest/documents.yaml"),
        "utf8",
      );
      cachedDocs = parseDocumentsYaml(yaml);
    }
    return cachedDocs;
  }

  return [
    {
      name: "step_mis_lookup",
      description:
        "ค้นหาทะเบียนเอกสารระบบคุณภาพ ISO ของ STeP (MIS register: QM, QP, WI, FM, SD, Master List) เพื่อดูเลขที่ REV วันที่บังคับใช้ และสถานะใช้อยู่/ยกเลิก (Look up controlled STeP MIS document codes, revisions, effective dates, and active/cancelled status)",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          code: { type: "string", maxLength: 40 },
          query: { type: "string", maxLength: 200 },
          team: { type: "string", maxLength: 40 },
          type: {
            type: "string",
            enum: ["Master List", "QM", "QP", "WI", "FM", "SD"],
          },
          activeOnly: { type: "boolean" },
          limit: { type: "integer", minimum: 1, maximum: 50 },
        },
      },
      handler: async (args) => {
        const reg = await loadMis();
        const codeFilter = args.code ? args.code.trim().toUpperCase() : "";
        const queryWords = args.query
          ? args.query.trim().toLowerCase().split(/\s+/).filter(Boolean)
          : [];
        const teamFilter = args.team ? args.team.trim().toLowerCase() : "";
        const limit = args.limit ?? 20;

        let matches = reg.entries.filter((entry) => {
          if (args.activeOnly && !entry.active) return false;
          if (args.type && !entry.type.startsWith(args.type)) return false;
          if (teamFilter && !entry.team.toLowerCase().includes(teamFilter)) {
            return false;
          }
          if (codeFilter && !entry.code.toUpperCase().includes(codeFilter)) {
            return false;
          }
          if (queryWords.length) {
            const haystack = `${entry.code} ${entry.title} ${entry.team} ${entry.type}`.toLowerCase();
            if (!queryWords.every((w) => haystack.includes(w))) return false;
          }
          return true;
        });

        if (codeFilter) {
          matches = [...matches].sort((a, b) => {
            const aExact = a.code.toUpperCase() === codeFilter ? 0 : 1;
            const bExact = b.code.toUpperCase() === codeFilter ? 0 : 1;
            return aExact - bExact;
          });
        }

        return {
          source: "docs/knowledge/mis-iso-document-register.md",
          fetchedAt: reg.fetchedAt,
          totalMatches: matches.length,
          entries: matches.slice(0, limit),
          disclaimer:
            "STeP MIS คือฉบับจริง หาก REV หรือสถานะในระบบ MIS ต่างจากทะเบียนนี้ให้ยึดข้อมูลใน STeP MIS เป็นหลัก",
        };
      },
    },
    {
      name: "step_afp_check_category",
      description:
        "ตรวจเกณฑ์หมวดค่าใช้จ่าย AFP (หมวด A A1–A19 ผ่านเงินยืมได้เลย พร้อมอัตราอาหาร/วิทยากร/กรรมการ/นักศึกษา/เดินทาง, หมวด B1–B12, BV, BV1, BV2, ฉุกเฉิน, C), เพดาน, กำหนดส่งรายงาน 3/5 วันทำการ, แบบฟอร์มตามกรณียืม/เคลียร์/สำรองจ่าย และเหตุผล 5 ส่วนหมวด BV (Check AFP expense category rules, caps, deadlines, and required forms)",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["category"],
        properties: {
          category: { type: "string", maxLength: 30 },
          amountThb: { type: "number", minimum: 0, maximum: 100_000_000 },
          fundingMode: {
            type: "string",
            enum: ["advance", "clearing", "reserve"],
          },
        },
      },
      handler: async (args) => checkAfpCategory(args),
    },
    {
      name: "step_doc_catalog",
      description:
        "ค้นหารายการเอกสารองค์กรที่ลงทะเบียนและเปิดอ่านได้ใน STeP (manifest/documents.yaml) ตามทีมหรือคำค้น (Search registered public/active STeP organization documents by keyword or owner team)",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          query: { type: "string", maxLength: 200 },
          owner: { type: "string", maxLength: 40 },
          limit: { type: "integer", minimum: 1, maximum: 50 },
        },
      },
      handler: async (args) => {
        const docs = await loadDocs();
        const ownerFilter = args.owner ? args.owner.trim().toLowerCase() : "";
        const queryWords = args.query
          ? args.query.trim().toLowerCase().split(/\s+/).filter(Boolean)
          : [];
        const limit = args.limit ?? 20;

        const matches = docs.filter((doc) => {
          if (ownerFilter && doc.owner.toLowerCase() !== ownerFilter) {
            return false;
          }
          if (queryWords.length) {
            const haystack = [
              doc.id,
              doc.title,
              doc.owner,
              doc.type,
              ...doc.keywords,
            ]
              .join(" ")
              .toLowerCase();
            if (!queryWords.every((w) => haystack.includes(w))) return false;
          }
          return true;
        });

        return {
          source: "manifest/documents.yaml",
          totalMatches: matches.length,
          documents: matches.slice(0, limit),
        };
      },
    },
  ];
}
