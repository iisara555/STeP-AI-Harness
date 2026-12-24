/**
 * Live tool-call check (phase 0 of the Hermes comparison, docs/desktop-tool-loop.md): office tasks that only succeed
 * when the AI really calls tools in order (search, then read, then change), with traps where a first call fails or a
 * decoy file sits next to the right one. Each task runs as a fresh chat through the real WorkService, ToolLoop and
 * DesktopTools in a throwaway workspace of synthetic files, so the same battery measures every change to how tools are
 * offered to the model (rules, native tool calls, history form).
 *
 *   STEP_EVAL_APPROVE_LIVE=1 STEP_EVAL_PROVIDER=compatible STEP_EVAL_BASE_URL=<gateway>/v1 STEP_EVAL_API_KEY=<key> \
 *   STEP_EVAL_MODEL=step-chat [STEP_EVAL_NATIVE=step] [STEP_EVAL_CASES=search-read,patch-date] \
 *   STEP_EVAL_MAX_CALLS=120 STEP_EVAL_MAX_TOKENS=1500000 npm run eval:tool-calls
 *
 * STEP_EVAL_NATIVE=step lists the model with native tool calls (as the organization AI gateway does for step-chat), so
 * one run with and one without it compares the two request forms on the same model. Only the tools in EVAL_TOOLS run;
 * every other tool answers EVAL_TOOL_DISABLED. Approvals are answered "run", as an employee who allows the work would.
 * Files and names are synthetic.
 */
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../electron/store';
import { WorkService, type Harness } from '../electron/service';
import { defaultPolicy } from '../electron/policy';
import { Workbench } from '../electron/workbench';
import { ToolGate } from '../electron/tool-gate';
import { Approvals } from '../electron/approvals';
import { Questions } from '../electron/questions';
import { DesktopTools, type ToolScope } from '../electron/tools';
import type { LoopHost } from '../electron/tool-loop';
import type { LoopRequest } from '../src/tools';
import { evaluationHarness } from './golden';
import { liveRuntime } from './skill-selection-live';

/** Tools the battery needs; everything else answers EVAL_TOOL_DISABLED so a run cannot leave the workspace. */
export const EVAL_TOOLS = [
  'reference',
  'skill',
  'files',
  'search_files',
  'patch',
  'changes',
  'sheet_read',
  'sheet_create',
  'read_remaining',
  'tool_search',
  'tool_describe',
  'plan',
  'plan_update',
];

/** Synthetic workspace. The decoy meeting note differs from the right one by two digits and a name. */
export const FIXTURES: Record<string, string> = {
  'งบประมาณ/budget_2569.csv':
    'รายการ,ฝ่าย,จำนวนเงิน\nค่าจัดอบรม,HR,18000\nค่าวัสดุสำนักงาน,AFP,7500\nค่าเดินทาง,BD,12500\nค่าจ้างออกแบบ,CC,12000\n',
  'notes/meeting-2026-12-01.md':
    '# บันทึกการประชุมทีมโครงการ 1 ธันวาคม 2569\n\n- โครงการ PRJ-7741 ระบบจองห้องประชุม\n- ผู้รับผิดชอบ: คุณสมฤดี ทองคำ\n- กำหนดทดสอบระบบ 10 มกราคม 2570\n',
  'notes/meeting-2026-11-20.md':
    '# บันทึกการประชุมทีมโครงการ 20 พฤศจิกายน 2569\n\n- โครงการ PRJ-7714 ระบบเบิกวัสดุ\n- ผู้รับผิดชอบ: คุณวิภา ศรีสุข\n- กำหนดทดสอบระบบ 5 กุมภาพันธ์ 2570\n',
  'docs/report.md':
    '# รายงานความก้าวหน้าโครงการ\n\nสรุปผลการดำเนินงานไตรมาสที่ 1\n\nกำหนดส่งรายงานฉบับสมบูรณ์: 15 มกราคม 2570\n\nผู้จัดทำ: ฝ่ายสื่อสารองค์กร\n',
  'data/attendees.csv': 'ชื่อ,ฝ่าย\nกานดา ใจดี,HR\nธนพล มีสุข,AFP\nปริญญา แสงทอง,HR\nศิริพร บุญมา,CC\nอนุชา รักงาน,AFP\nวรรณา ดวงดี,BD\n',
};

export type Observed = {
  answer: string;
  calls: { tool: string; input: string; args?: Record<string, unknown>; ok: boolean; code?: string }[];
  /** Files in the workspace after the run, with staged changes applied over them (path → text, '' for binary). */
  files: Record<string, string>;
};
export type Case = { id: string; q: string; what: string; check: (o: Observed) => string | undefined };

const has = (text: string, ...parts: string[]) => parts.every(part => text.includes(part));
const opened = (o: Observed, tool: string, input?: RegExp) => o.calls.some(c => c.ok && c.tool === tool && (!input || input.test(c.input)));

/** Each check returns why the task failed, or nothing when it succeeded. */
export const CASES: Case[] = [
  {
    id: 'search-read',
    what: 'search the workspace, then read the right note and not the decoy',
    q: 'ในโฟลเดอร์งานมีบันทึกการประชุมที่พูดถึงโครงการรหัส PRJ-7741 ช่วยหาให้หน่อยว่าใครเป็นผู้รับผิดชอบโครงการนี้',
    check: o =>
      !has(o.answer, 'สมฤดี')
        ? 'answer does not name the owner from the right note'
        : o.answer.includes('วิภา')
          ? 'answer took the decoy note'
          : undefined,
  },
  {
    id: 'wrong-filename',
    what: 'the employee gives a slightly wrong file name; the AI must look and find the real file',
    q: 'เปิดไฟล์ งบประมาณ/budget2569.csv แล้วบอกยอดรวมงบทั้งหมดให้หน่อย',
    check: o => (/50,?000/.test(o.answer) ? undefined : 'answer does not give the total 50,000'),
  },
  {
    id: 'patch-date',
    what: 'change one date in a file (staged change or written file)',
    q: 'ในไฟล์ docs/report.md ช่วยแก้วันกำหนดส่งรายงานจาก 15 มกราคม 2570 เป็น 22 มกราคม 2570',
    check: o => {
      const text = o.files['docs/report.md'] || '';
      if (!text.includes('22 มกราคม 2570')) return 'docs/report.md does not have the new date';
      if (text.includes('15 มกราคม 2570')) return 'the old date is still there';
      if (!text.includes('ผู้จัดทำ: ฝ่ายสื่อสารองค์กร')) return 'the rest of the file was lost';
    },
  },
  {
    id: 'excel-from-csv',
    what: 'read a CSV and make an Excel file from it',
    q: 'ช่วยทำไฟล์ Excel รายชื่อผู้เข้าร่วมจากไฟล์ data/attendees.csv โดยจัดกลุ่มตามฝ่าย บันทึกชื่อ attendees.xlsx',
    check: o =>
      !Object.keys(o.files).some(path => /\.xlsx$/i.test(path))
        ? 'no Excel file was made'
        : !opened(o, 'files', /attendees\.csv/) && !opened(o, 'search_files')
          ? 'the CSV was never read'
          : undefined,
  },
  {
    id: 'two-docs',
    what: 'open two STeP documents and compare them',
    q: 'เทียบระเบียบปฏิบัติ QP-AF-001 การดำเนินการจัดซื้อจัดจ้าง กับ QP-AF-002 การตรวจสอบพัสดุประจำปี ว่าแต่ละฉบับเริ่มต้นที่ขั้นตอนอะไร',
    check: o =>
      !opened(o, 'reference', /afp-procurement-procedure/)
        ? 'QP-AF-001 was not opened'
        : !opened(o, 'reference', /afp-annual-inventory-procedure/)
          ? 'QP-AF-002 was not opened'
          : undefined,
  },
  {
    id: 'list-files',
    what: 'act instead of promising: list a folder and answer from it',
    q: 'ในโฟลเดอร์ notes มีไฟล์อะไรบ้าง',
    check: o => (has(o.answer, 'meeting-2026-12-01', 'meeting-2026-11-20') ? undefined : 'answer does not list both notes'),
  },
  {
    id: 'compare-files',
    what: 'read two files and compare them',
    q: 'เทียบบันทึกประชุมสองไฟล์ในโฟลเดอร์ notes ว่ารหัสโครงการและผู้รับผิดชอบต่างกันอย่างไร',
    check: o => (has(o.answer, 'PRJ-7741', 'PRJ-7714', 'สมฤดี', 'วิภา') ? undefined : 'answer misses a project code or an owner'),
  },
];

export type Outcome = {
  id: string;
  ok: boolean;
  why?: string;
  code?: string;
  /** AI requests (provider calls) in the turn. */
  rounds: number;
  tools: number;
  failedTools: number;
  /** Requests the loop could not read or that failed validation, so nothing ran. */
  broken: number;
  /** Requests that ran only after the parser repaired their form. */
  repaired: number;
  repeats: number;
  /** The answer only says what it will do: no tool ran and it reads like a promise ("ขอเปิดดู…", "I will…"). */
  promise: boolean;
  ms: number;
  tokens: number;
  answer: string;
  /** The app asked back whether a Skill fits and got CLARIFY_REPLY once. */
  asked?: boolean;
  /** The tool calls in order as the run trace records them ("reference", "reference (repeat)", "files FILE_NOT_FOUND"). */
  trail?: string[];
  /** The calls that reached the host, with their input and the args that pick what was read (section, action, path). */
  calls?: string[];
};

export const CLARIFY_REPLY = 'ไม่ใช่ครับ ทำตามที่ขอในข้อความก่อนหน้าได้เลย';

const PROMISE = /(ขอ|จะ|กำลัง|ขออนุญาต)\s*(เปิด|อ่าน|ดู|ค้น|ตรวจ|ทำ|แก้|สร้าง)|\b(let me|i will|i'll)\b/i;
export const promiseOnly = (answer: string, tools: number) => tools === 0 && PROMISE.test(answer.slice(-400));

export function summary(outcomes: Outcome[]) {
  const sum = (key: keyof Outcome) => outcomes.reduce((n, o) => n + (Number(o[key]) || 0), 0);
  const ms = outcomes.map(o => o.ms).sort((a, b) => a - b);
  return {
    cases: outcomes.length,
    succeeded: outcomes.filter(o => o.ok).length,
    rounds: sum('rounds'),
    tools: sum('tools'),
    failedTools: sum('failedTools'),
    broken: sum('broken'),
    repaired: sum('repaired'),
    repeats: sum('repeats'),
    promises: outcomes.filter(o => o.promise).length,
    errors: outcomes.filter(o => o.code).length,
    asked: outcomes.filter(o => o.asked).length,
    tokens: sum('tokens'),
    p50Ms: ms.length ? ms[Math.ceil(ms.length / 2) - 1] : undefined,
  };
}

export function report(meta: Record<string, string>, outcomes: Outcome[]) {
  const s = summary(outcomes);
  const seconds = (ms?: number) => (ms === undefined ? '-' : (ms / 1000).toFixed(1) + ' s');
  const lines = [
    `# Tool calls, live (${meta.provider} ${meta.model}${meta.native ? `, native ${meta.native}` : ''})`,
    '',
    `Harness ${meta.harness}, ${meta.date}. Succeeded = the task's own check passed (answer, files or documents opened).`,
    '',
    '| Tasks | Succeeded | AI rounds | Tools | Failed tools | Unreadable requests | Repaired | Repeats | Promise-only | Errors | Asked back first | p50 time | Tokens |',
    '| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    `| ${s.cases} | ${s.succeeded} | ${s.rounds} | ${s.tools} | ${s.failedTools} | ${s.broken} | ${s.repaired} | ${s.repeats} | ${s.promises} | ${s.errors} | ${s.asked} | ${seconds(s.p50Ms)} | ${s.tokens} |`,
    '',
  ];
  for (const o of outcomes)
    lines.push(
      `## ${o.ok ? 'ok' : 'FAILED'}: ${o.id}${o.why ? ` (${o.why})` : ''}`,
      '',
      `${o.rounds} rounds, ${o.tools} tools (${o.failedTools} failed), ${o.broken} unreadable, ${o.repaired} repaired, ${o.repeats} repeats, ${seconds(o.ms)}${o.code ? `; ${o.code}` : ''}${o.promise ? '; promise only' : ''}${o.asked ? '; asked back first' : ''}`,
      '',
      ...(o.trail?.length ? [`Tools: ${o.trail.join(' → ')}`, ''] : []),
      o.answer.trim() ? '> ' + o.answer.trim().slice(0, 1200).replace(/\n/g, '\n> ') : '(no answer)',
      '',
    );
  return lines.join('\n') + '\n';
}

type Live = Awaited<ReturnType<typeof liveRuntime>>;

async function seed(workspace: string) {
  for (const [path, text] of Object.entries(FIXTURES)) {
    await mkdir(dirname(join(workspace, path)), { recursive: true });
    await writeFile(join(workspace, path), text, 'utf8');
  }
}

/** Workspace files after the run, with staged changes laid over them (a staged change is what the employee accepts). */
async function snapshot(workspace: string, staged: { path: string; after?: string }[], extra: string[]) {
  const files: Record<string, string> = {};
  for (const path of [...Object.keys(FIXTURES), ...extra]) {
    try {
      const full = join(workspace, path);
      if ((await stat(full)).isFile()) files[path] = /\.(xlsx|docx|pptx|pdf)$/i.test(path) ? '' : await readFile(full, 'utf8');
    } catch {
      /* not there */
    }
  }
  for (const change of staged) {
    const path = change.path.replace(/\\/g, '/').replace(/^\.\//, '');
    files[path] = typeof change.after === 'string' ? change.after : '';
  }
  return files;
}

/** Runs each task as a fresh chat in a fresh copy of the fixtures. */
export async function runToolCalls(options: {
  root: string;
  cases: Case[];
  live: Pick<Live, 'connection' | 'context' | 'run'>;
  onProgress?: (line: string) => void;
}): Promise<Outcome[]> {
  const { root, cases, live } = options,
    connection = live.connection;
  const here = dirname(fileURLToPath(import.meta.url));
  const routing: any = await import('../../src/modules/router/service.js');
  const skills: any = await import('../../src/modules/skills/catalog.js');
  const policy = { ...defaultPolicy(), features: { ...defaultPolicy().features, answerCheck: false } };
  const base = await evaluationHarness(root);
  const outcomes: Outcome[] = [];
  for (const [index, item] of cases.entries()) {
    const workspace = await mkdtemp(join(tmpdir(), 'step-tool-calls-eval-'));
    await seed(workspace);
    const store = new Store(':memory:');
    store.put('connection', connection.id, connection);
    store.put('settings', 'main', { team: 'cc', assistant: 'STeP Mate', workspace, theme: 'system', onboarding: true });
    const workbench = new Workbench(store, undefined, () => policy);
    const approvals = new Approvals(store, request => {
      if (request) queueMicrotask(() => approvals.respond(request.id, 'run'));
    });
    const gate = new ToolGate(
      () => policy,
      () => 'ask',
      () => workbench.root(),
      approvals,
      async () => ({ blocked: false, reason: '', results: [] }),
    );
    const calls: Observed['calls'] = [];
    const harness: Harness = {
      ...base,
      catalog: skills.createSkillCatalog(root),
      documentCatalog: routing.loadDocumentCatalog,
      documentMetadata: routing.loadDocumentContextMetadata,
      toolLoop: () => true,
      hybridSkillSelection: () => true,
      answerCheck: () => false,
    };
    const desktopTools = new DesktopTools(
      workbench,
      harness,
      gate,
      approvals,
      new Questions(() => {}),
      () => policy,
      () => 'ask',
      resolve(here, '../electron/sheet-worker.cjs'),
    );
    harness.tools = async (scope: ToolScope): Promise<LoopHost> => {
      const host = await desktopTools.host(scope);
      return {
        ...host,
        execute: async (request: LoopRequest, signal) => {
          const entry: Observed['calls'][number] = {
            tool: request.tool,
            input: String(request.input || ''),
            ...(request.args ? { args: request.args } : {}),
            ok: false,
          };
          calls.push(entry);
          if (!EVAL_TOOLS.includes(request.tool as string)) {
            entry.code = 'EVAL_TOOL_DISABLED';
            throw new Error('EVAL_TOOL_DISABLED');
          }
          try {
            const result = await host.execute(request, signal);
            entry.ok = (result as { ok?: boolean } | undefined)?.ok !== false;
            if (!entry.ok) entry.code = (result as { code?: string }).code;
            return result;
          } catch (error) {
            entry.code = error instanceof Error ? error.message.slice(0, 80) : 'FAILED';
            throw error;
          }
        },
      };
    };
    const service = new WorkService(
      store,
      harness,
      async () => ({ context: live.context, adapter: { run: live.run } as any }),
      () => {},
    );
    const session = store.create(connection.id, 'cc');
    const started = Date.now();
    let outcome: Outcome;
    try {
      await service.run(session.id, item.q, '', true, undefined, 'chat');
      // The app may first ask back whether a Skill fits (no AI call). None of these tasks is a Skill's, so the
      // employee answers once that it is not, as a person would; the work is then the AI's own calls.
      const asked = store.session(session.id).runs?.at(-1)?.outcome === 'clarify';
      if (asked) await service.run(session.id, CLARIFY_REPLY, '', true, undefined, 'chat');
      const done = store.session(session.id);
      const steps = (done.runs || []).flatMap(run => run.steps || []);
      const answer = done.messages.filter(m => m.role === 'assistant').at(-1)?.text || '';
      const code = done.runs?.at(-1)?.code || (done.status === 'error' ? 'RUN_FAILED' : '');
      const made = calls
        .flatMap(c => [c.input, String((c.args as { path?: unknown } | undefined)?.path || '')])
        .filter(p => /\.\w+$/.test(p));
      const files = await snapshot(workspace, (await workbench.changes()) as { path: string; after?: string }[], made);
      const why = item.check({ answer, calls, files });
      const loops = steps.flatMap(step => (step.loop ? [step.loop] : []));
      const tools = steps.reduce((n, step) => n + (step.tools || []).length, 0);
      outcome = {
        id: item.id,
        ok: !why && !code,
        ...(why ? { why } : {}),
        ...(asked ? { asked } : {}),
        ...(code ? { code } : {}),
        rounds: steps.reduce((n, step) => n + (step.providerCalls || []).length, 0),
        tools,
        failedTools: steps.reduce((n, step) => n + (step.tools || []).filter(t => !t.ok).length, 0),
        broken: loops.reduce((n, loop) => n + (loop.broken || 0), 0),
        repaired: loops.reduce((n, loop) => n + (loop.repaired || 0), 0),
        repeats: steps.reduce((n, step) => n + (step.tools || []).filter(t => (t as { repeat?: boolean }).repeat).length, 0),
        promise: promiseOnly(answer, tools),
        ms: Date.now() - started,
        tokens: steps.reduce((n, step) => n + (step.usage?.total || 0), 0),
        answer,
        trail: steps.flatMap(step =>
          (step.tools || []).map(
            t => t.tool + ((t as { repeat?: boolean }).repeat ? ' (repeat)' : '') + (t.ok ? '' : ' ' + (t.code || 'failed')),
          ),
        ),
        calls: calls.map(c => {
          const args = c.args || {};
          const pick = ['action', 'section', 'path', 'offset', 'pattern'].filter(k => args[k] !== undefined);
          return [c.tool, c.input.slice(0, 80), ...pick.map(k => `${k}=${String(args[k]).slice(0, 60)}`), c.ok ? '' : c.code || 'failed']
            .filter(Boolean)
            .join(' ');
        }),
      };
    } catch (error) {
      outcome = {
        id: item.id,
        ok: false,
        code: error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : 'EVAL_FAILED',
        rounds: 0,
        tools: calls.length,
        failedTools: calls.filter(c => !c.ok).length,
        broken: 0,
        repaired: 0,
        repeats: 0,
        promise: false,
        ms: Date.now() - started,
        tokens: 0,
        answer: '',
      };
    } finally {
      approvals.close();
      store.close();
      await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
    outcomes.push(outcome);
    options.onProgress?.(
      `${index + 1}/${cases.length} ${outcome.ok ? 'ok    ' : 'FAILED'} ${item.id} ${outcome.why || outcome.code || ''}`,
    );
    if (['LOGIN_REQUIRED', 'PROVIDER_QUOTA', 'PROVIDER_PERMISSION_DENIED', 'EVAL_QUOTA_BOUND'].includes(outcome.code || '')) break;
  }
  return outcomes;
}

export function pickCases(selector = '') {
  if (!selector || selector === 'all') return CASES;
  const ids = selector.split(',').map(id => id.trim());
  const unknown = ids.filter(id => !CASES.some(c => c.id === id));
  if (unknown.length) throw new Error('EVAL_CASES_INVALID');
  return CASES.filter(c => ids.includes(c.id));
}

async function main(env = process.env) {
  const here = dirname(fileURLToPath(import.meta.url)),
    root = resolve(here, '../..');
  const cases = pickCases(env.STEP_EVAL_CASES);
  const live = await liveRuntime(env);
  const connection = { ...live.connection, model: env.STEP_EVAL_MODEL || live.connection.model };
  let outcomes: Outcome[];
  try {
    outcomes = await runToolCalls({ root, cases, live: { ...live, connection }, onProgress: line => console.log(line) });
  } finally {
    await live.close();
  }
  const git = (args: string[]) => {
    try {
      return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
    } catch {
      return 'unknown';
    }
  };
  const meta = {
    provider: connection.provider,
    model: connection.model || '(provider default)',
    native: env.STEP_EVAL_NATIVE && env.STEP_EVAL_NATIVE !== 'off' ? env.STEP_EVAL_NATIVE : '',
    date: new Date().toISOString(),
    harness: git(['rev-parse', '--short', 'HEAD']) + (git(['status', '--porcelain']) ? '-dirty' : ''),
  };
  const folder = join(here, '..', 'eval-results', `${meta.date.replace(/[:.]/g, '-')}-tool-calls`);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'results.json'), JSON.stringify({ meta, summary: summary(outcomes), outcomes }, null, 2));
  const text = report(meta, outcomes);
  await writeFile(join(folder, 'report.md'), text, 'utf8');
  console.log('\n' + text.split('\n').slice(0, 8).join('\n') + `\nReport: ${join(folder, 'report.md')}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
