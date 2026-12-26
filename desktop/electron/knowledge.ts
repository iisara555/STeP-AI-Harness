import { lstat, readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { estimateTextTokens } from '../../src/modules/context-budget/index.js';
import { inferIntentFromText } from '../../src/modules/router/context-scanner.js';

export type CatalogEntry = {
  id: string;
  title: string;
  path: string;
  owner?: string;
  status?: string;
  authority?: string;
  verification?: string;
  keywords?: string[];
};
export type KnowledgeSection = { id: string; title: string; path: string; heading: string; text: string; score: number };
/** A registered document as the AI sees it in the knowledge registry: what it is about and which sections it has. */
export type RegistryEntry = CatalogEntry & { summary: string; sections: string[] };
type Section = Omit<KnowledgeSection, 'score'> & {
  headGrams: Set<string>;
  bodyGrams: Set<string>;
  topicWords: Set<string>;
  headWords: Set<string>;
  roleCodes: string[];
  procedureCopy: boolean;
};

// Thai has no spaces between words, so documents and questions are compared as character trigrams.
const normalize = (text: string) => text.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
function trigrams(text: string) {
  const value = normalize(text),
    grams = new Set<string>();
  for (let i = 0; i + 3 <= value.length; i++) grams.add(value.slice(i, i + 3));
  return grams;
}
const share = (query: string[], grams: Set<string>) => query.filter(g => grams.has(g)).length / Math.max(query.length, 1);

// Native Thai word segmentation is used only as a relevance guard: common question words and a shared place
// name cannot by themselves establish the topic. Trigrams still rank Thai phrases and registered synonyms.
const wordSegmenter = new Intl.Segmenter('th', { granularity: 'word' });
const QUESTION_WORDS = new Set([
  'อะไร',
  'ไหม',
  'อย่างไร',
  'กี่',
  'ไหน',
  'ช่วย',
  'ขอ',
  'แนะนำ',
  'ทำ',
  'มี',
  'ได้',
  'ของ',
  'ที่',
  'เป็น',
  'กับ',
  'ใน',
  'ต้อง',
  'ยัง',
  'แล้ว',
  'บ้าง',
  'นี้',
  'หรือ',
  'ให้',
  'เท่าไร',
  'เท่าไหร่',
  'คือ',
  'ใคร',
  'หน่อย',
  // The word segmenter splits เท่าไหร่ into เท่า + ไหร่ and บาทละ into บาท + ละ; the pieces are question words too.
  'เท่า',
  'ไหร่',
  'ละ',
]);
export function topicWords(text: string) {
  return new Set(
    [...wordSegmenter.segment(text.toLowerCase())]
      .filter(word => word.isWordLike && word.segment.length > 1 && !QUESTION_WORDS.has(word.segment))
      .map(word => word.segment),
  );
}
/** Only codes in an actual role table count as duty evidence; form titles mentioning duties do not. */
function roleCodes(text: string) {
  let roleTable = false;
  const codes: string[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim().startsWith('|') || !line.trim().endsWith('|')) {
      roleTable = false;
      continue;
    }
    const cells = line
      .split('|')
      .slice(1, -1)
      .map(cell => cell.replace(/\*\*|`/g, '').trim());
    if (cells.some(cell => /หน้าที่|ขอบเขตบริการ|ความรับผิดชอบ/.test(cell))) {
      // A data cell mentioning duties must not turn an ordinary form register into a role table.
      if (/^(ทีม|หน่วยงาน|team|unit)$/i.test(cells[0])) {
        roleTable = true;
        continue;
      }
    }
    const code = cells[0] || '';
    if (roleTable && /^[a-z][a-z0-9]*(?:[ -][a-z0-9]+)*$/i.test(code)) codes.push(code);
  }
  return codes;
}
function requestedRole(question: string, codes: string[]) {
  return codes.some(code => new RegExp(`(^|[^a-z0-9_-])${code.replace(/ /g, '\\s+')}($|[^a-z0-9_-])`, 'i').test(question));
}

// Thai title abbreviations as people type them ("ผอ.วิน คือใคร"), spelled out the way the documents write them.
// Each needs its dot or a following space, so ordinary words that start the same way (ผอม, หนัง) are left alone.
const ABBREVIATIONS: [RegExp, string][] = [
  [/รอง\s*ผอ(?:\.|\s|$)/g, 'รองผู้อำนวยการ '],
  [/ผช\.?\s*ผอ(?:\.|\s|$)/g, 'ผู้ช่วยผู้อำนวยการ '],
  [/ผอ(?:\.|\s|$)/g, 'ผู้อำนวยการ '],
  [/ผจก(?:\.|\s|$)/g, 'ผู้จัดการ '],
  [/จนท(?:\.|\s|$)/g, 'เจ้าหน้าที่ '],
  [/หน\.\s*ทีม/g, 'หัวหน้าทีม'],
];
/** The question with its abbreviations spelled out, kept beside the original so both forms can match. */
export function expandAbbreviations(text: string) {
  let expanded = text;
  for (const [pattern, full] of ABBREVIATIONS) expanded = expanded.replace(pattern, full);
  return expanded === text ? text : text + '\n' + expanded;
}

/** Below this a question is about something the organization documents do not cover (tested on staff questions). */
export const MATCH_THRESHOLD = 0.3;
/** A match this strong answers from the documents alone; weaker matches still allow a public web search afterwards. */
export const STRONG_MATCH = 0.5;
const FACTUAL_QUESTION =
  /กี่(?:วัน|เดือน|ปี|บาท|คน|โมง|ครั้ง|ข้อ)|เท่า(?:ไหร่|ไร)|อะไร|ใคร|ที่ไหน|เมื่อ(?:ไหร่|ไร)|(?:อย่างไร|ยังไง)|ไหม|หรือไม่|\b(?:what|which|when|where|who|how (?:many|much|long|often))\b/i;
const PERSONAL_WORKSPACE_REQUEST =
  /(?:วันนี้|พรุ่งนี้|มะรืน|สัปดาห์นี้|สัปดาห์หน้า|อาทิตย์นี้|อาทิตย์หน้า).{0,16}(?:มีนัด|มีประชุม|งานค้าง|ต้องทำอะไร|ตารางนัด|ตารางประชุม)|ปฏิทิน|นัดหมาย|ตารางนัด|งานค้าง|รายการงาน|อีเมล|กล่องจดหมาย|จดหมายเข้า|กูเกิล\s*(?:ชีต|ด็อก|ไดรฟ์|สไลด์|ฟอร์ม)|กูเกิ้ล\s*(?:ชีต|ด็อก|ไดรฟ์|สไลด์|ฟอร์ม)|สเปรดชีต|ชีตนี้|\b(?:calendar|gmail|inbox|google\s*(?:drive|docs?|sheets?|slides?|tasks?|meet)|my\s+(?:meetings?|appointments?|tasks?|emails?))\b/i;
const EXTENDED_REQUEST =
  /(?:ช่วย|ขอให้|กรุณา)\s*(?:ร่าง|เขียน|จัดทำ|สร้าง|แก้|วิเคราะห์|เทียบ|เปรียบเทียบ|คำนวณ|ตรวจสอบ|เปิด|ส่ง)|(?:และ|แล้ว|พร้อม)\s*(?:ร่าง|เขียน|จัดทำ|สร้าง|แก้|ลงชื่อ|อนุมัติ|ส่ง)|ค้น(?:เว็บ|(?:ให้)?ละเอียด|ทั้งหมด|เชิงลึก|เพิ่มเติม)|ค้น(?:หา)?\s*(?:ใน|จาก)\s*(?:เว็บ|ไฟล์|โฟลเดอร์|พื้นที่ทำงาน)|จากไฟล์|ในโฟลเดอร์|เว็บไซต์|พิกัด|เส้นทาง(?:ไป|มา)|ข่าวล่าสุด|ข่าวประชาสัมพันธ์|ประกาศล่าสุด|กิจกรรม.{0,12}(?:เดือนนี้|สัปดาห์นี้|วันนี้|ช่วงนี้|ล่าสุด)|(?:เดือนนี้|สัปดาห์นี้|วันนี้|ช่วงนี้|ล่าสุด).{0,12}กิจกรรม|รับสมัคร(?:งาน|พนักงาน|ทุน|โครงการ)?|https?:\/\/|\b(?:draft|write|create|analy[sz]e|compare|research|scan|search the web|workspace|file|folder)\b/i;

/** A short standalone question can be answered from registered evidence. Complex requests keep the normal tools. */
export function isDirectKnowledgeQuestion(value: string) {
  const text = value.trim();
  return (
    text.length <= 160 &&
    !/[\r\n]/.test(text) &&
    !/^(?:แล้ว|ถ้าอย่างนั้น|กรณีนี้|what about\b|and if\b)/i.test(text) &&
    FACTUAL_QUESTION.test(text) &&
    !PERSONAL_WORKSPACE_REQUEST.test(text) &&
    !EXTENDED_REQUEST.test(text) &&
    ['unknown', 'hr-entitlement', 'afp-operations', 'triage'].includes(inferIntentFromText(text))
  );
}
const HISTORY_HEADING = /^(?:\d+\.\s*)?ประวัติการ(?:แก้ไข|เปลี่ยนแปลง)/;
const REVISION_QUESTION = /รุ่นล่าสุด|รุ่นปัจจุบัน|ฉบับล่าสุด|ฉบับปัจจุบัน|ใช้ฉบับไหน|\brev\b|มีผลวันไหน|วันที่บังคับใช้/i;
/** A message that starts a new subject in the same chat. */
const TOPIC_CHANGE = /^(?:ขอ\s*)?(?:ถาม\s*)?(?:อีก\s*เรื่อง|เปลี่ยน\s*เรื่อง|เรื่อง\s*อื่น|อีก\s*คำถาม|คำถาม\s*ใหม่)/;
const MAX_SECTIONS = 4,
  MAX_CHARS = 9000,
  SECTION_CHARS = 4000;
/**
 * A matched document this short is sent whole instead of as excerpts. Keyword search often finds the right document but
 * the wrong section ("หยุดพักร้อน" matched 2.2 and 3.13, not 4.4 ลาพักผ่อนประจำปี), and the AI then spent two more rounds
 * on outline and section (A1 baseline 2026-11-01). Most registered documents are below this; the quality manual and
 * the MIS register are not and keep excerpts.
 */
export const WHOLE_DOCUMENT_CHARS = 24_000;
/** Heading of a document given whole, so the prompt and the answer check can tell it from an excerpt. */
export const WHOLE_DOCUMENT = 'ทั้งฉบับ';

function indexSections(entry: CatalogEntry, body: string): Section[] {
  const sections: Section[] = [];
  const provenance = snapshotContext(body);
  for (const part of body.split(/\n(?=#{1,3} )/)) {
    const heading = /^#{1,3} (.+)/.exec(part)?.[1]?.trim() || entry.title;
    sections.push({
      id: entry.id,
      title: entry.title,
      path: entry.path,
      heading,
      text: provenance + part.trim(),
      // Registered keywords are the words staff actually ask with ("ล่วงหน้ากี่วัน" for Lead Time), so they
      // count like a heading in every section of their document.
      headGrams: trigrams([entry.title, heading, ...(entry.keywords || [])].join(' ')),
      bodyGrams: trigrams(part.slice(0, 20000)),
      topicWords: topicWords([entry.title, heading, ...(entry.keywords || []), part.slice(0, 20000)].join(' ')),
      headWords: topicWords([entry.title, heading, ...(entry.keywords || [])].join(' ')),
      // A boosted answer must contain its evidence within the excerpt sent to the model.
      roleCodes: roleCodes((provenance + part.trim()).slice(0, SECTION_CHARS)),
      procedureCopy: entry.authority === 'controlled-document' && /^text-from-step-mis-pdf/.test(entry.verification || ''),
    });
  }
  return sections;
}

type IndexedDocument = { version: string; metadata: string; body: string; sections: Section[] };
type KnowledgeIndex = { sections: Section[]; documents: Map<string, IndexedDocument> };

/**
 * Finds the organization's own registered documents that answer a question, so the assistant reads them before it
 * searches the web or answers from general knowledge. Local only: documents are read from the harness, never sent
 * anywhere by this class.
 */
export class OrganizationKnowledge {
  private index?: { revision: string; pending: Promise<KnowledgeIndex> };
  constructor(
    private root: string | (() => string),
    private catalog: () => Promise<CatalogEntry[]>,
    private bundledRoot?: string,
  ) {}
  private resolveActiveRoot() {
    return typeof this.root === 'function' ? this.root() : this.root;
  }
  private resolveFallbackRoot() {
    return this.bundledRoot || this.resolveActiveRoot();
  }
  /** Resolve a registered document path safely: docs/knowledge/* prefers the active overlay pack; bundled rules/guides stay on bundledRoot. */
  private async resolveDocumentFile(entryPath: string, activeRoot: string, fallbackRoot: string): Promise<string | undefined> {
    const candidates = entryPath.startsWith('docs/knowledge/')
      ? activeRoot === fallbackRoot
        ? [activeRoot]
        : [activeRoot, fallbackRoot]
      : [fallbackRoot];
    for (const base of candidates) {
      const full = resolve(base, entryPath);
      const rel = relative(base, full);
      if (rel.startsWith('..') || isAbsolute(rel)) continue;
      const linkInfo = await lstat(full).catch(() => undefined);
      if (!linkInfo || linkInfo.isSymbolicLink() || !linkInfo.isFile()) continue;
      const [realBase, realFile] = await Promise.all([realpath(base).catch(() => ''), realpath(full).catch(() => '')]);
      if (!realBase || !realFile) continue;
      const realRel = relative(realBase, realFile);
      if (realRel.startsWith('..') || isAbsolute(realRel)) continue;
      return realFile;
    }
    return undefined;
  }
  async entries() {
    const activeRoot = this.resolveActiveRoot();
    const fallbackRoot = this.resolveFallbackRoot();
    return (await this.catalog().catch(() => [])).filter(entry => {
      if (!entry.path || ['restricted', 'superseded', 'archived', 'withdrawn', 'not-provided'].includes(entry.status || '')) return false;
      const base = entry.path.startsWith('docs/knowledge/') ? activeRoot : fallbackRoot;
      const rel = relative(base, resolve(base, entry.path));
      return !rel.startsWith('..') && !isAbsolute(rel);
    });
  }
  private async load() {
    const activeRoot = this.resolveActiveRoot();
    const fallbackRoot = this.resolveFallbackRoot();
    const entries = await this.entries();
    const resolved = await Promise.all(
      entries.map(async entry => {
        const filePath = await this.resolveDocumentFile(entry.path, activeRoot, fallbackRoot);
        const info = filePath ? await stat(filePath, { bigint: true }).catch(() => undefined) : undefined;
        return {
          entry,
          filePath,
          version: info ? `${filePath}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}` : 'missing',
        };
      }),
    );
    const revision = JSON.stringify([activeRoot, fallbackRoot, resolved.map(r => [r.entry, r.version])]);
    if (this.index?.revision === revision) return this.index.pending;
    const previous = this.index?.pending;
    const pending = (async (): Promise<KnowledgeIndex> => {
      const prior = await previous?.catch(() => undefined);
      const documents = new Map<string, IndexedDocument>();
      const all: Section[] = [];
      for (const { entry, filePath, version } of resolved) {
        const cached = prior?.documents.get(entry.path);
        const metadata = JSON.stringify(entry);
        let document: IndexedDocument;
        if (cached && cached.version === version && cached.metadata === metadata && (cached.body || !filePath)) {
          document = cached;
        } else {
          const body = filePath ? await readFile(filePath, 'utf8').catch(() => '') : '';
          // A pack refresh replaces even byte-identical files. Reuse their processed sections after verifying the new contents.
          const sections = cached && cached.metadata === metadata && cached.body === body ? cached.sections : indexSections(entry, body);
          document = { version, metadata, body, sections };
        }
        documents.set(entry.path, document);
        for (const section of document.sections) all.push(section);
      }
      return { sections: all, documents };
    })();
    this.index = { revision, pending };
    void pending.catch(() => {
      if (this.index?.pending === pending) this.index = undefined;
    });
    return pending;
  }
  /**
   * The STeP knowledge registry: every readable registered document with a one-line summary and its section headings,
   * scanned from the files themselves. Like the Skill registry, the AI sees what each document covers without reading
   * them all, then opens the one it needs with the reference tool.
   */
  async registry(): Promise<RegistryEntry[]> {
    const { sections } = await this.load();
    const entries = await this.entries();
    return entries
      .map(entry => {
        const own = sections.filter(s => s.id === entry.id && s.path === entry.path);
        if (!own.length) return undefined;
        const summary = documentSummary(own[0].text);
        const headings = own.slice(1).map(s => clip(s.heading, 90));
        return { ...entry, summary, sections: headings.slice(0, REGISTRY_SECTIONS) };
      })
      .filter((e): e is RegistryEntry => Boolean(e));
  }
  /** The best-matching sections, strongest first; empty when the documents do not cover the question. */
  async search(question: string): Promise<KnowledgeSection[]> {
    const expanded = expandAbbreviations(question);
    const query = [...trigrams(expanded)];
    const words = [...topicWords(expanded)];
    // A recommendation needs its requested subject, not just a matching place name later in the sentence.
    const recommendation = /^(?:ช่วย|ขอ)?\s*แนะนำ\s*(.+?)(?=\s*(?:ใน|แถว|จังหวัด)|$)/.exec(question)?.[1];
    const subject = recommendation ? [...topicWords(recommendation)] : [];
    const roleQuestion = /หน้าที่|ดูแลงาน|รับผิดชอบ|ทำอะไร|ทำงานอะไร/.test(question);
    // A question about a named team ("ทีม CC") needs a section that mentions that team.
    const identifiers = roleQuestion
      ? (question.toLowerCase().match(/[a-z][a-z0-9]*/g) || []).filter(id => !['team', 'unit'].includes(id))
      : [...question.toLowerCase().matchAll(/ทีม\s*([a-z][a-z0-9]*)/g)].map(match => match[1]);
    // Revision-history tables mention most topics of their document, so they only lead when the question is about changes.
    const historyQuestion = /แก้ไข|เปลี่ยน|ประวัติ|rev|ฉบับ|รุ่น/i.test(question);
    // Procedure texts converted from STeP MIS are copies; which revision is in force comes from the registers.
    const revisionQuestion = REVISION_QUESTION.test(question);
    // An unspecified leave allowance needs the general rules and the ordinary leave categories together.
    const broadLeave =
      !/[\r\n]/.test(question) &&
      /(?:ลา(?:งาน|หยุด)?(?:ได้|ปีละ|ได้ปีละ|ได้ทั้งหมด)?|(?:มี)?วันลา(?:ได้|ปีละ|ทั้งหมด)?|สิทธิ(?:์)?(?:การ)?ลา(?:ได้)?)[ ]*(?:กี่วัน|เท่าไหร่|เท่าไร)/.test(
        question,
      ) &&
      !/ป่วย|ลากิจ|พักผ่อน|พักร้อน|คลอด|คู่สมรส|อุปสมบท|บวช|ฮัจญ์|ปฏิบัติธรรม|เตรียมพล|ทหาร|ล่วงหน้า|คงเหลือ|เหลือ|สะสม/.test(question);
    if (query.length < 2) return [];
    const numbers = [...new Set(question.toUpperCase().match(/\b(?:QM|QP|WI|FM|SD)-[A-Z0-9]{2,8}-\d{1,6}\b/g) || [])];
    const exact = (text: string, number: string) => new RegExp(`\\b${number}\\b`, 'i').test(text);
    const scored = (await this.load()).sections
      .filter(section => !numbers.length || numbers.some(number => exact(section.text, number)))
      .map(section => ({
        section,
        // A table row for the requested identifier outranks generic mentions and historic explanations.
        score:
          broadLeave && section.id === 'hr-personnel-welfare-2569' && /^4\.[1-4]\s/.test(section.heading)
            ? 1
            : numbers.length
              ? numbers.reduce(
                  (sum, number) =>
                    sum + (new RegExp(`^\\|\\s*${number}\\s*\\|`, 'im').test(section.text) ? 1 : exact(section.text, number) ? 0.8 : 0),
                  0,
                ) / numbers.length
              : roleQuestion && requestedRole(question, section.roleCodes)
                ? 0.85
                : (words.length && share(words, section.topicWords) < 0.5) ||
                    // Long procedure copies mention much in passing; their title, heading or keywords must carry the topic.
                    (section.procedureCopy && words.length && !words.some(word => section.headWords.has(word))) ||
                    (subject.length && !subject.every(word => section.topicWords.has(word))) ||
                    (identifiers.length && !identifiers.some(id => section.topicWords.has(id)))
                  ? 0
                  : (0.6 * share(query, section.headGrams) + 0.4 * share(query, section.bodyGrams)) *
                    (!historyQuestion && HISTORY_HEADING.test(section.heading) ? 0.8 : 1) *
                    (revisionQuestion && section.procedureCopy ? 0.7 : 1),
      }))
      .sort((a, b) => b.score - a.score);
    const best = scored[0]?.score || 0;
    if (best < MATCH_THRESHOLD) return [];
    const picked: KnowledgeSection[] = [];
    let chars = 0;
    for (const { section, score } of scored) {
      if (picked.length >= MAX_SECTIONS || score < Math.max(MATCH_THRESHOLD, best * 0.75)) break;
      const text = section.text.length > SECTION_CHARS ? section.text.slice(0, SECTION_CHARS) + '\n…' : section.text;
      if (chars + text.length > MAX_CHARS) continue;
      chars += text.length;
      picked.push({
        id: section.id,
        title: section.title,
        path: section.path,
        heading: section.heading,
        text,
        score: Math.round(score * 100) / 100,
      });
    }
    return picked;
  }
  /**
   * The search for one chat turn: the first request and the new message together, so a follow-up such as "แล้วลาป่วยล่ะ"
   * keeps its topic. A message that says it changes the subject ("อีกเรื่อง FABLAB มีเครื่องอะไรบ้าง") is searched alone
   * (A1 baseline 2026-11-01: that follow-up searched with "ลาพักร้อน…" and found nothing). Searching any follow-up alone
   * when the pair finds nothing is wrong: "ขอสั้นกว่านี้" alone matched the career-path document.
   */
  async searchTurn(earlier: string | undefined, latest: string): Promise<KnowledgeSection[]> {
    const own = latest.trim();
    if (!earlier?.trim() || earlier.trim() === own || TOPIC_CHANGE.test(own)) return this.search(own || earlier || '');
    return this.search([earlier.trim(), own].join('\n'));
  }
  /**
   * The search result as the answer should read it: the leading document whole when it is short and fits `maxTokens`,
   * followed by the other documents' excerpts. The ranking and scores stay those of `search`.
   */
  async whole(sections: KnowledgeSection[], maxTokens: number): Promise<KnowledgeSection[]> {
    const lead = sections[0];
    if (!lead) return sections;
    const { documents } = await this.load();
    const text = documents.get(lead.path)?.body.trim();
    if (!text || text.length > WHOLE_DOCUMENT_CHARS || estimateTextTokens(text).estimatedTokens > maxTokens) return sections;
    return [{ ...lead, heading: WHOLE_DOCUMENT, text }, ...sections.filter(s => s.id !== lead.id || s.path !== lead.path)];
  }
}

/** A document title short enough for the one-line status under a running answer. */
export const shortTitle = (title: string, max = 60) => (title.length > max ? title.slice(0, max - 1).trimEnd() + '…' : title);

/** Prompt text for the matched sections, each labelled with its registered document so answers can cite it. */
export function knowledgeText(sections: KnowledgeSection[]) {
  return sections.map(s => `[${s.id}] ${s.title}\n§ ${s.heading}\n${s.text}`).join('\n\n---\n\n');
}

/** What the answer check may read. Beyond this the longest documents are cut, never dropped. */
export const ANSWER_EVIDENCE_CHARS = 40_000;
/** Marks an excerpt the host shortened, so the checker does not call its missing part unsupported. */
export const EVIDENCE_CUT = '[ตัดส่วนที่เหลือ]';
/** Labels an outline: what the headings themselves say counts, what stands under them was not read. */
export const EVIDENCE_HEADINGS = '[เฉพาะชื่อหัวข้อ]';
/** Labels a search hit: only the matching lines were seen, not the section around them. */
export const EVIDENCE_SNIPPET = '[เฉพาะข้อความที่ค้นพบ]';
type EvidencePart = { id: string; heads: string[]; text: string };
/** Splits the budget: short parts stay whole, what they leave over is shared by the long ones. */
function evidenceShares(parts: EvidencePart[], limit: number) {
  let left = limit;
  const share = new Map<EvidencePart, number>();
  [...parts]
    .sort((x, y) => x.text.length - y.text.length)
    .forEach((part, i, all) => {
      const size = Math.min(part.text.length, Math.floor(left / (all.length - i)));
      share.set(part, size);
      left -= size;
    });
  return share;
}
/**
 * Everything the answer could have drawn on, for the answer check: the excerpts given with the question and what the AI
 * opened itself with `reference`. `reads` are the results as they went to the AI, after the privacy scan. A search result
 * (`matches`, as the web's reference search returns) counts for its snippets, labelled as such; `registered`, when
 * given, keeps only hits on registered documents.
 */
export function answerEvidence(
  given: KnowledgeSection[],
  reads: string[],
  limit = ANSWER_EVIDENCE_CHARS,
  registered?: (id: string) => boolean,
) {
  const raw: { id: string; head: string; text: string }[] = given.map(s => ({
    id: s.id,
    head: `[${s.id}] ${s.title}\n§ ${s.heading}`,
    text: s.text.trim(),
  }));
  for (const read of reads) {
    let value: any;
    try {
      value = JSON.parse(read);
    } catch {
      // Masking can leave text that is no longer JSON: it is still what the AI read.
      value = { text: read };
    }
    // Search hits: each snippet is evidence of what it says, with its document and heading (review 2026-12-26 B6).
    if (value && typeof value.text !== 'string' && Array.isArray(value.matches)) {
      for (const match of value.matches) {
        if (!match || typeof match.id !== 'string' || !match.id || typeof match.snippet !== 'string' || !match.snippet.trim()) continue;
        if (registered && !registered(match.id)) continue;
        const heading = [typeof match.heading === 'string' ? match.heading : '', EVIDENCE_SNIPPET].filter(Boolean).join(', ');
        raw.push({
          id: match.id,
          head: `[${match.id}] ${typeof match.title === 'string' ? match.title : ''}\n§ ${heading}`,
          text: match.snippet.trim(),
        });
      }
      continue;
    }
    // An outline is evidence of its headings: without it a correct "ข้อ 3.4 การตรวจรับพัสดุ" was called not found (nearly all of
    // the 14 false warnings in the live check of 2026-12-26). The catalog names documents only and supports no statement.
    const headings = value?.id && typeof value.text !== 'string' && Array.isArray(value.sections);
    if (headings) value = { id: value.id, title: value.title, section: EVIDENCE_HEADINGS, text: value.sections.join('\n') };
    if (typeof value?.text !== 'string' || !value.text.trim()) continue;
    const heading = [value.section, ...(Array.isArray(value.sections) ? value.sections : [])].filter(h => typeof h === 'string').join(', ');
    const id = typeof value.id === 'string' ? value.id : '';
    raw.push({ id, head: `[${id}] ${value.title || ''}${heading ? `\n§ ${heading}` : ''}`, text: value.text.trim() });
  }
  // The same text from two documents is kept once with both sources named, never under the first one only.
  const parts: EvidencePart[] = [];
  for (const part of raw) {
    if (!part.text) continue;
    const same = parts.find(p => p.text === part.text);
    if (same) {
      if (!same.heads.includes(part.head)) same.heads.push(part.head);
    } else parts.push({ id: part.id, heads: [part.head], text: part.text });
  }
  // A passage inside a longer copy from the same document is dropped only while the copy still holds it after the cut:
  // a short section at the end of a long document survives when the long copy is cut before it.
  const covers = (outer: EvidencePart, inner: EvidencePart) =>
    outer !== inner && outer.id === inner.id && outer.text.length > inner.text.length && outer.text.includes(inner.text);
  let kept = parts.filter(part => !parts.some(other => covers(other, part)));
  let share = evidenceShares(kept, limit);
  for (let round = 0; round < parts.length; round++) {
    const back = parts.filter(
      part => !kept.includes(part) && !kept.some(other => covers(other, part) && other.text.slice(0, share.get(other)).includes(part.text)),
    );
    if (!back.length) break;
    kept = parts.filter(part => kept.includes(part) || back.includes(part));
    share = evidenceShares(kept, limit);
  }
  return kept
    .map(part => {
      const size = share.get(part)!;
      return `${part.heads.join('\n')}\n${size < part.text.length ? `${part.text.slice(0, size).trimEnd()}\n${EVIDENCE_CUT}` : part.text}`;
    })
    .join('\n\n---\n\n');
}

const REGISTRY_SECTIONS = 16;
const clip = (text: string, max: number) => (text.length > max ? text.slice(0, max - 1).trimEnd() + '…' : text);
/** MIS rows are snapshots; preserve their capture date even when only a matching team section is sent. */
function snapshotContext(text: string) {
  const date = /^\*\*ดึงข้อมูลเมื่อ:\*\*\s*(\d{4}-\d{2}-\d{2})/m.exec(text)?.[1];
  return date && /STeP MIS/.test(text)
    ? `ข้อมูลจาก STeP MIS ณ ${date} (ภาพข้อมูล ณ วันที่ดึง; ถ้า REV หรือวันที่ต่างจากฉบับจริง ให้ยึด MIS และเปิดฉบับปัจจุบันจาก MIS)\n\n`
    : '';
}
/** The first plain sentence of a document: its purpose, without the title, metadata lines, tables or Markdown marks. */
function documentSummary(intro: string) {
  const line = intro
    .split('\n')
    .slice(1)
    .map(l => l.trim())
    .find(l => l && !/^(#|\||>|-{3}|\*\*[^*]+:\*\*|<!--)/.test(l));
  return clip((line || '').replace(/\*\*|`|\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/^[-*] /, ''), 200);
}

/** One bounded line per document. Section outlines are fetched on demand with reference(args.action=outline). */
export function registryText(entries: RegistryEntry[]) {
  return entries
    .map(e => `- ${e.id} | ${clip(e.title.replace(/\s+/g, ' '), 110)} | ${clip(e.summary.replace(/\s+/g, ' '), 140)}`)
    .join('\n');
}

export function documentHeadings(text: string) {
  return [...text.matchAll(/^#{1,3} (.+)$/gm)].map(match => clip(match[1].trim(), 160)).slice(0, 100);
}

/** One section of a document by its heading (exact, then partial match); undefined when none matches. */
export function documentSection(text: string, wanted: string) {
  const parts = text.split(/\n(?=#{1,3} )/);
  const want = normalize(wanted);
  if (!want) return undefined;
  const heading = (part: string) => normalize(/^#{1,3} (.+)/.exec(part)?.[1] || '');
  const found =
    parts.find(p => heading(p) === want) || parts.find(p => heading(p) && (heading(p).includes(want) || want.includes(heading(p))));
  return found ? snapshotContext(text) + found : undefined;
}
