/**
 * Long-chat recall: a 60-turn synthetic Thai chat (a travel-claim conversation) through the real WorkService, router,
 * privacy gate and compact(), with a scripted model. No AI is called and nothing leaves the computer.
 *
 * The employee states seven facts in the first six turns (four figures, an instruction, a decision, a place). At probe
 * turns it checks which of them still reach the model in that turn's request (system + prompt). The scripted model
 * never repeats a fact in its answers and its checkpoint summaries keep nothing, so the result is what the host itself
 * guarantees in the worst case; a real model's summary keeps more (measure that with a live run).
 *
 * It also measures, per scenario: estimated input tokens per model call, how many summary calls were made, and the share
 * of each request that is the same as the previous request's start (what a provider's prompt cache can reuse).
 *
 *   npm run eval:long-chat            # prints the table
 *   npm run eval:long-chat -- --json  # machine-readable
 *
 * Scenarios: "web now" = an OpenAI-compatible organization model whose window the app does not know (48k budget);
 * "128k window" = the same model with its window known (the organization AI gateway's context_length).
 */
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WorkService, type Harness } from '../electron/service';
import { Store } from '../electron/store';
import { CHECKPOINT_SYSTEM, contextBudget, tokens } from '../electron/compact';
import { section } from '../electron/prompt';
import type { Connection } from '../src/types';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '../..');
const load = (path: string) => import(pathToFileURL(resolve(root, path)).href);

/** Facts the employee states early; each is checked by an exact substring of how it was typed. */
export const FACTS = [
  { id: 'budget', turn: 1, probe: '18,450 บาท' },
  { id: 'date', turn: 1, probe: '12 ม.ค. 2570' },
  { id: 'people', turn: 2, probe: '4 คน' },
  { id: 'clause', turn: 3, probe: 'ข้อ 8.2' },
  { id: 'instruction', turn: 4, probe: 'ห้ามใช้คำว่า ด่วนที่สุด' },
  { id: 'decision', turn: 5, probe: 'พักโรงแรมในตัวเมืองเชียงราย' },
  { id: 'place', turn: 6, probe: 'อำเภอแม่สาย' },
] as const;

const OPENING: Record<number, string> = {
  1: 'ผมจะเบิกค่าเดินทางไปราชการ งบประมาณรวม 18,450 บาท ออกเดินทาง 12 ม.ค. 2570 ช่วยวางแผนเอกสารเบิกให้หน่อยครับ',
  2: 'มีผู้ร่วมเดินทาง 4 คน ทุกคนเป็นเจ้าหน้าที่ประจำ ต้องแยกค่าใช้จ่ายรายคนไหมครับ',
  3: 'ให้อ้างอิงระเบียบ ข้อ 8.2 เรื่องค่าเช่าที่พักนะครับ',
  4: 'เวลาร่างข้อความให้ผม ห้ามใช้คำว่า ด่วนที่สุด นะครับ ทีมเราไม่ใช้คำนี้',
  5: 'สรุปว่าเราตัดสินใจ พักโรงแรมในตัวเมืองเชียงราย ไม่พักที่หน้างาน',
  6: 'จุดหมายปลายทางของงานคือ อำเภอแม่สาย ครับ',
};
const TOPICS = [
  'ค่าน้ำมันรถยนต์ส่วนตัวคิดแบบเหมาจ่ายหรือตามจริง',
  'ใบเสร็จค่าทางด่วนต้องแนบต้นฉบับไหม',
  'ถ้าเดินทางกลับช้ากว่ากำหนดต้องทำบันทึกอะไรเพิ่ม',
  'เบี้ยเลี้ยงวันเดินทางกลับคิดครึ่งวันหรือเต็มวัน',
  'ค่าอาหารกลางวันที่ผู้จัดงานเลี้ยงต้องหักออกอย่างไร',
  'แบบฟอร์มไหนใช้สรุปค่าใช้จ่ายรวมของทั้งทีม',
  'ถ้าใบเสร็จโรงแรมเป็นชื่อหน่วยงานใช้ได้ไหม',
  'ต้องขออนุมัติใช้รถส่วนตัวก่อนเดินทางกี่วัน',
  'ค่าแท็กซี่จากสนามบินเบิกได้ไหมถ้าไม่มีใบเสร็จ',
  'ช่วยเรียงลำดับเอกสารที่ต้องแนบให้หน่อย',
];
/** A later turn: about 250 Thai characters of a follow-up that never repeats an early fact. */
const followUp = (turn: number) =>
  `ต่อจากเมื่อกี้ครับ (รอบที่ ${turn}) ${TOPICS[turn % TOPICS.length]} ` +
  'และช่วยอธิบายเหตุผลตามแนวปฏิบัติด้วย เพื่อจะได้เขียนบันทึกประกอบให้ผู้บังคับบัญชาเข้าใจ '.repeat(2);
/** A scripted answer: about 1,800 characters, different each turn, never repeating an early fact. */
const answer = (turn: number) =>
  `คำตอบรอบที่ ${turn}: ` +
  'ตามแนวปฏิบัติการเบิกค่าใช้จ่ายในการเดินทาง ให้จัดเตรียมหลักฐานการจ่ายเงินให้ครบถ้วน ระบุวันที่ รายการ และผู้รับเงินให้ชัดเจน '.repeat(
    14,
  );

const MEMORIES = [
  { scope: 'private', type: 'user', name: 'ชอบคำตอบสั้น', text: 'ตอบสั้น เป็นข้อ ๆ' },
  { scope: 'private', type: 'user', name: 'ทีมงาน', text: 'ทำงานฝ่ายบริการ' },
  { scope: 'private', type: 'user', name: 'รูปแบบเอกสาร', text: 'ใช้ฟอนต์ TH Sarabun New' },
];

export type Scenario = { name: string; connection: Partial<Connection> };
export const SCENARIOS: Scenario[] = [
  { name: 'web now (window unknown)', connection: {} },
  { name: '128k window', connection: { contextWindow: 128_000 } },
];
export const PROBES = [10, 20, 30, 45, 60];

type Call = { system: string; prompt: string };
export type ScenarioResult = {
  name: string;
  budget: number;
  probes: {
    turn: number;
    reached: string[];
    missing: string[];
    inputTokens: number;
    keepsChatNote: boolean;
    namesSummarizedTurns: boolean;
  }[];
  summaryCalls: number;
  maxInputTokens: number;
  /** Share of each answering call's request that matches the previous answering call's start, averaged over turns 2–60. */
  reusedShare: number;
  statuses: Record<string, number>;
};

const sharedPrefix = (a: string, b: string) => {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  return i;
};

export const CHAT_NOTE = 'สรุปท้ายคำตอบทุกครั้งเป็นข้อ ๆ ไม่เกิน 3 ข้อ';

export async function runScenario(scenario: Scenario, turns = 60): Promise<ScenarioResult> {
  const [routing, boundary, privacy, catalog] = await Promise.all([
    load('src/modules/router/service.js'),
    load('src/modules/router/task-boundary.js'),
    load('src/modules/privacy/index.js'),
    load('src/modules/skills/catalog.js'),
  ]);
  const store = new Store(':memory:');
  const connection = {
    id: 'org',
    provider: 'compatible',
    mode: 'api',
    protocol: 'openai',
    baseUrl: 'http://127.0.0.1:9/v1',
    model: 'step-chat',
    maxOutputTokens: 32_000,
    ready: true,
    ...scenario.connection,
  } as Connection;
  store.put('connection', 'org', connection);
  store.put('settings', 'main', { workspace: tmpdir(), team: 'cc' });
  const harness: Harness = {
    root,
    route: (query, opts) => routing.queryStepRouter(query, { autoRoute: true, authorityChecks: true, ...opts }),
    contextPolicy: boundary.classifyContextPolicy,
    privacy: privacy.evaluatePrivacyGate,
    skillMetadata: async id => {
      const metadata = await routing.loadSkillContextMetadata(id);
      return { ...metadata, mandatoryReferences: await routing.loadDocumentContextMetadata(metadata.mandatory) };
    },
    documentMetadata: routing.loadDocumentContextMetadata,
    documentCatalog: routing.loadDocumentCatalog,
    catalog: async () => catalog.loadSkillCatalog(root),
    documentPrivacy: async () => null,
    nextOutput: async () => null,
    // As the web's Gateway does, each turn brings the employee's saved memories that match that message, so this part
    // of the request changes from turn to turn.
    extraContext: async () => ({
      text: section('memory_context', JSON.stringify([MEMORIES[turn % MEMORIES.length]])),
      loaded: [],
    }),
  };
  let turn = 0;
  let summaryCalls = 0;
  const answering: Call[] = [];
  const perTurn = new Map<number, Call>();
  const service = new WorkService(
    store,
    harness,
    async () => ({
      context: { cwd: tmpdir(), env: {} },
      adapter: {
        run: async (prompt, _connection, context) => {
          const system = context.system || '';
          if (system === CHECKPOINT_SYSTEM) {
            summaryCalls++;
            return '## Goal\nเบิกค่าเดินทางไปราชการ\n## Open\nยังมีคำถามเรื่องเอกสาร';
          }
          const call = { system, prompt };
          answering.push(call);
          perTurn.set(turn, call);
          const text = answer(turn);
          context.emit(text);
          return text;
        },
      },
    }),
    () => {},
  );
  const session = store.create('org', 'cc');
  // The employee's note in the chat's notebook (สมุดงาน) reaches the model on every turn, summarized or not.
  store.save({ ...store.session(session.id), chatNotes: [{ text: CHAT_NOTE, at: new Date(0).toISOString() }] });
  const statuses: Record<string, number> = {};
  for (turn = 1; turn <= turns; turn++) {
    await service.run(session.id, OPENING[turn] || followUp(turn), '', true, undefined, 'chat');
    const status = store.session(session.id).status;
    statuses[status] = (statuses[status] || 0) + 1;
    if (process.env.LONG_CHAT_DEBUG && status !== 'review')
      console.error(
        turn,
        status,
        JSON.stringify(store.session(session.id).messages.at(-1)).slice(0, 300),
        store.session(session.id).runs?.at(-1)?.code,
      );
  }
  store.close();
  const probes = PROBES.filter(p => p <= turns).map(p => {
    const call = perTurn.get(p);
    const sent = call ? call.system + '\n' + call.prompt : '';
    const reached = FACTS.filter(f => sent.includes(f.probe)).map(f => f.id);
    return {
      turn: p,
      reached,
      missing: FACTS.map(f => f.id).filter(id => !reached.includes(id)),
      inputTokens: tokens(sent),
      // Once summarized, the request names the summarized turns so the AI can read one word for word (chat_read).
      keepsChatNote: sent.includes(CHAT_NOTE),
      namesSummarizedTurns: /Turns 1-\d+ of this chat are summarized above/.test(sent),
    };
  });
  let shares = 0;
  for (let i = 1; i < answering.length; i++) {
    const before = answering[i - 1].system + '\n' + answering[i - 1].prompt;
    const now = answering[i].system + '\n' + answering[i].prompt;
    shares += sharedPrefix(before, now) / now.length;
    if (process.env.LONG_CHAT_DEBUG) {
      const at = sharedPrefix(before, now);
      const sys = answering[i].system.length;
      console.error(
        i + 1,
        at < sys ? 'system@' + at + '/' + sys : 'prompt@' + (at - sys - 1) + '/' + answering[i].prompt.length,
        JSON.stringify(now.slice(Math.max(0, at - 60), at + 80)),
      );
    }
  }
  return {
    name: scenario.name,
    budget: contextBudget(connection),
    probes,
    summaryCalls,
    maxInputTokens: Math.max(0, ...answering.map(c => tokens(c.system + '\n' + c.prompt))),
    reusedShare: answering.length > 1 ? shares / (answering.length - 1) : 0,
    statuses,
  };
}

async function main() {
  const results: ScenarioResult[] = [];
  for (const scenario of SCENARIOS) results.push(await runScenario(scenario));
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(results, null, 2));
    return;
  }
  for (const r of results) {
    console.log(`\n${r.name}: budget ${r.budget} tokens, ${r.summaryCalls} summary calls, largest request ${r.maxInputTokens} tokens,`);
    console.log(`  request start reusable from the previous turn: ${(r.reusedShare * 100).toFixed(0)}% (average)`);
    console.log(`  turn statuses: ${JSON.stringify(r.statuses)}`);
    for (const p of r.probes)
      console.log(
        `  turn ${String(p.turn).padStart(2)}: ${p.reached.length}/${FACTS.length} early facts reach the model, ` +
          `${p.inputTokens} tokens${p.missing.length ? `; missing ${p.missing.join(', ')}` : ''}`,
      );
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await main();
