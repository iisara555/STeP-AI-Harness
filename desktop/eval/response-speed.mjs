// Run from desktop/ with Node 24 and --import tsx. The argument is a baseline checkout of the same
// revision with its desktop dependencies installed. Both arms use the same corpus and router.
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Store } from '../electron/store.ts';
import { createSkillCatalog } from '../../src/modules/skills/catalog.js';
import * as routing from '../../src/modules/router/service.js';
import { classifyContextPolicy } from '../../src/modules/router/task-boundary.js';
import { evaluatePrivacyGate } from '../../src/modules/privacy/index.js';

if (!process.argv[2]) throw new Error('Pass the path to the baseline checkout.');
const root = resolve('..');
const roots = [resolve(process.argv[2]), root];
assert.notEqual(roots[0], root, 'Use a separate checkout for the baseline.');
const { questions } = JSON.parse(await readFile('eval/knowledge-questions.json', 'utf8'));
const overlay = await mkdtemp(join(tmpdir(), 'step-response-speed-'));
const arms = [];
const results = new Map();
const rounds = 60;

async function pair(label, iteration, run) {
  const outputs = [];
  for (const i of iteration % 2 ? [1, 0] : [0, 1]) {
    const start = performance.now();
    outputs[i] = await run(arms[i], i);
    const ms = performance.now() - start;
    if (!results.has(label)) results.set(label, [[], []]);
    results.get(label)[i].push(ms);
  }
  assert.deepEqual(outputs[1], outputs[0], label + ' baseline and candidate must agree');
  return outputs[0];
}

function makeService(WorkService, catalog) {
  const store = new Store(':memory:');
  store.put('settings', 'main', { workspace: overlay, team: 'cc' });
  store.put('connection', 'bench', { id: 'bench', provider: 'openai', mode: 'subscription', ready: true });
  const harness = {
    root,
    knowledgeRoot: () => overlay,
    route: (q, options) => routing.queryStepRouter(q, { autoRoute: false, authorityChecks: true, ...options }),
    contextPolicy: classifyContextPolicy,
    privacy: evaluatePrivacyGate,
    catalog,
    documentCatalog: routing.loadDocumentCatalog,
    documentPrivacy: async () => ({}),
    skillMetadata: async id => {
      const skill = await routing.loadSkillContextMetadata(id);
      return { ...skill, mandatoryReferences: await routing.loadDocumentContextMetadata(skill.mandatory) };
    },
    nextOutput: async () => ({}),
  };
  let calls = [];
  const answer = 'คำตอบจำลองสำหรับวัดเวลาของแอป';
  const work = new WorkService(
    store,
    harness,
    async () => ({
      context: { cwd: overlay, env: {} },
      adapter: {
        run: async (prompt, _connection, context) => {
          calls.push([prompt, context.system]);
          context.emit(answer);
          return answer;
        },
      },
    }),
    () => {},
  );
  return {
    work,
    store,
    async turn(q) {
      calls = [];
      const session = store.create('bench', 'cc');
      await work.run(session.id, q, '', true, undefined, 'chat');
      assert.ok(calls.length, 'Model call missing for ' + q);
      assert.equal(store.session(session.id).messages.at(-1).text, answer);
      return calls;
    },
  };
}

try {
  await cp(join(root, 'docs/knowledge'), join(overlay, 'docs/knowledge'), { recursive: true });
  for (const path of roots) {
    const load = name => import(pathToFileURL(join(path, 'desktop/electron', name + '.ts')).href);
    const { OrganizationKnowledge } = await load('knowledge');
    const { WorkService } = await load('service');
    const catalog = createSkillCatalog(root);
    const knowledge = new OrganizationKnowledge(overlay, routing.loadDocumentCatalog, root);
    arms.push({ knowledge, catalog, ...makeService(WorkService, catalog) });
  }
  const init = await pair('cold registry (one observation)', 0, a => a.knowledge.registry());
  for (const arm of arms) await arm.work.warmUp();
  const cases = ['ติดต่อฝ่ายบุคคลช่องทางไหน', 'FABLAB มีเครื่องอะไรบ้าง', 'ระเบียบการเงินฉบับไหนใช้ก่อน'];
  for (const q of cases) await pair('warm-up (exclude)', 0, a => a.turn(q));
  const path = join(overlay, 'docs/knowledge/step-public-profile.md');
  const body = await readFile(path, 'utf8');
  for (let i = 0; i < rounds; i++) {
    await pair('registry pair only', i, async (a, index) => {
      if (index) return Promise.all([a.knowledge.registry(), a.catalog()]);
      return [await a.knowledge.registry(), await a.catalog()];
    });
    await pair('warm WorkService turn', i, a => a.turn(cases[i % cases.length]));
    await writeFile(path, body + '\n\n## Benchmark revision\nSynthetic revision ' + i + '\n');
    await pair('first WorkService turn after one edit', i, a => a.turn(cases[i % cases.length]));
    await pair('index refresh after one edit', i, a => a.knowledge.registry());
  }
  for (let i = 0; i < 12; i++) {
    const pack = join(overlay, 'docs/knowledge');
    await rm(pack, { recursive: true });
    await cp(join(root, 'docs/knowledge'), pack, { recursive: true });
    await writeFile(path, body + '\n\n## Benchmark revision\nNew pack revision ' + i + '\n');
    await pair('first WorkService turn after pack replacement', i, a => a.turn(cases[i % cases.length]));
  }
  let matched = 0;
  for (const [i, { q, doc }] of questions.entries()) {
    const found = await pair('search corpus', i, a => a.knowledge.search(q));
    if (doc === 'none' ? !found.length : [doc].flat().includes(found[0]?.id)) matched++;
  }
  const stats = values => {
    const sorted = [...values].sort((a, b) => a - b);
    const pct = q => Number(sorted[Math.ceil(q * sorted.length) - 1].toFixed(2));
    return { n: sorted.length, p50: pct(0.5), p95: pct(0.95) };
  };
  console.log(
    JSON.stringify(
      {
        documents: init.length,
        matched,
        corpusSize: questions.length,
        milliseconds: Object.fromEntries([...results].map(([label, samples]) => [label, samples.map(stats)])),
      },
      null,
      2,
    ),
  );
} finally {
  for (const arm of arms) arm.store.close();
  await rm(overlay, { recursive: true, force: true });
}
