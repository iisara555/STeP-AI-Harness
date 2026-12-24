import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { Store } from '../electron/store';
import { DIRECT_LOOKUP_TURNS, WorkService, type Harness } from '../electron/service';
import {
  OrganizationKnowledge,
  MATCH_THRESHOLD,
  STRONG_MATCH,
  expandAbbreviations,
  registryText,
  documentSection,
} from '../electron/knowledge';
import { defaultPolicy, parsePolicy } from '../electron/policy';
import { unscanned } from '../electron/checks';

const routing: any = await import('../../src/modules/router/service.js');
const policy: any = await import('../../src/modules/router/task-boundary.js');
const privacy: any = await import('../../src/modules/privacy/index.js');
const root = resolve('..');
const knowledge = new OrganizationKnowledge(root, routing.loadDocumentCatalog);

test('documents kept as a summary index are readable; restricted and missing ones never are', async () => {
  const catalog = await routing.loadDocumentCatalog();
  const ids = catalog.map((d: any) => d.id);
  for (const id of [
    'hr-service-channels',
    'hr-personnel-welfare-2569',
    'step-career-path-2569',
    'step-facility-equipment-inventory-2020',
    // Organization documents in docs/ the administrator confirmed as published for every employee.
    'step-teams-directory',
    'step-public-profile',
    'project-code-scheme',
    'step-context',
    'step-ai-employee-guide',
  ])
    assert.ok(ids.includes(id), id);
  assert.ok(!ids.includes('hr-personnel-welfare-2566'), 'restricted (superseded) announcement');
  assert.ok(!ids.includes('procurement-policy'), 'not provided to the harness');
  // The reference tool reads the same metadata: an index document resolves, a restricted one has no path.
  const [welfare, old] = await routing.loadDocumentContextMetadata(['hr-personnel-welfare-2569', 'hr-personnel-welfare-2566']);
  assert.equal(welfare.path, 'docs/knowledge/hr-personnel-welfare-index.md');
  assert.equal(old.path, '');
  assert.equal(old.status, 'restricted');
});

test('unspecified leave days retrieve general, sick, personal and annual allowances together', async () => {
  for (const q of ['ผมลาได้กี่วัน', 'พนักงานมีวันลาปีละกี่วัน']) {
    const results = await knowledge.search(q);
    assert.deepEqual(
      results.map(s => s.heading.split(' ')[0]),
      ['4.1', '4.2', '4.3', '4.4'],
    );
    assert.ok(results.every(s => s.id === 'hr-personnel-welfare-2569'));
  }
  assert.match((await knowledge.search('พนักงานประจำลาพักผ่อนได้ปีละกี่วัน'))[0].heading, /^4\.4 /);
  assert.match((await knowledge.search('ลาอุปสมบทได้กี่วัน'))[0].heading, /^4\.6 /);
});

test('staff questions find the right section of the organization documents; unrelated ones find nothing', async () => {
  const top = async (q: string) => (await knowledge.search(q))[0];
  assert.equal((await top('ติดต่อฝ่ายบุคคลช่องทางไหน'))?.id, 'hr-service-channels');
  const medical = await top('เบิกค่ารักษาพยาบาลได้เท่าไร');
  assert.equal(medical?.id, 'hr-personnel-welfare-2569');
  assert.match(medical!.heading, /รักษาพยาบาล/);
  assert.match((await top('ลาพักผ่อนประจำปีได้กี่วัน'))!.heading, /ลาพักผ่อน/);
  assert.equal((await top('เส้นทางความก้าวหน้าในอาชีพ'))?.id, 'step-career-path-2569');
  for (const q of ['ราคาทองวันนี้', 'ช่วยเขียนอีเมลขอบคุณลูกค้า', 'อัตราแลกเปลี่ยนดอลลาร์วันนี้', 'ผลบอลเมื่อคืน'])
    assert.deepEqual(await knowledge.search(q), [], q);
  for (const s of await knowledge.search('สวัสดิการบุคลากรมีอะไรบ้าง')) assert.ok(s.score >= MATCH_THRESHOLD);
});

function service(
  captured: { prompt: string; system: string; webSearch: boolean[] },
  autoRoute = true,
  checks = true,
  extra: Partial<Harness> = {},
  replies: string[] = [],
) {
  const harness: Harness = {
    root,
    route: (query: string, options: any = {}) => routing.queryStepRouter(query, { autoRoute, authorityChecks: checks, ...options }),
    contextPolicy: policy.classifyContextPolicy,
    privacy: checks ? privacy.evaluatePrivacyGate : unscanned,
    skillMetadata: async id => {
      const m = await routing.loadSkillContextMetadata(id);
      return { ...m, mandatoryReferences: await routing.loadDocumentContextMetadata(m.mandatory) };
    },
    documentCatalog: routing.loadDocumentCatalog,
    documentPrivacy: async () => ({}),
    nextOutput: async () => ({}),
    ...extra,
  };
  const store = new Store(':memory:');
  store.put('settings', 'main', { workspace: tmpdir(), team: 'cc' });
  store.put('connection', 'test', { id: 'test', provider: 'openai', mode: 'subscription', ready: true });
  const work = new WorkService(
    store,
    harness,
    async (_connection, webSearch) => {
      captured.webSearch.push(Boolean(webSearch));
      return {
        adapter: {
          run: async (prompt, _c, context) => {
            captured.prompt = prompt;
            captured.system = context.system || '';
            return replies.shift() ?? 'คำตอบทดสอบ';
          },
        },
        context: { cwd: tmpdir(), env: {} },
      };
    },
    () => {},
  );
  return { store, work, session: store.create('test', 'cc') };
}

test('a general question about STeP is answered from its documents, which the task lists as context used', async () => {
  const captured = { prompt: '', system: '', webSearch: [] as boolean[] };
  const { store, work, session } = service(captured);
  await work.run(session.id, 'ติดต่อฝ่ายบุคคลช่องทางไหน', '', true, undefined, 'chat');
  assert.match(captured.prompt, /<organization_knowledge>/);
  assert.match(captured.prompt, /\[hr-service-channels\]/);
  assert.match(captured.system, /never fill the gap from general knowledge/);
  assert.ok(store.session(session.id).loadedContext?.some(c => c.includes('HR Service Channels')));
  assert.ok(!captured.webSearch.includes(true), 'no web search for an internal question');
  store.close();
});

test('an HR policy Skill gets the welfare section it needs instead of answering from memory', async () => {
  const captured = { prompt: '', system: '', webSearch: [] as boolean[] };
  const { store, work, session } = service(captured);
  await work.run(session.id, 'ลาพักผ่อนประจำปีได้กี่วัน', '', true, undefined, 'chat');
  assert.match(captured.prompt, /\[hr-personnel-welfare-2569\]/);
  assert.match(captured.prompt, /ลาพักผ่อนประจำปี/);
  store.close();
});

const toolRequest = (tool: string, input: string) =>
  ['```step-tool', JSON.stringify({ tool, input, ...(tool === 'search_files' ? { args: { pattern: 'FABLAB' } } : {}) }), '```'].join('\n');

test('short organization lookups use current evidence and stop before searching the workspace or looping over references', async () => {
  for (const [question, source] of [
    ['ผมลาได้กี่วัน พนักงาน OJR', 'hr-personnel-welfare-2569'],
    ['FABLAB มีเครื่องอะไรบ้าง', 'step-facility-equipment-inventory-2020'],
    ['ต้องส่งหลักฐานเบิกจ่ายภายในกี่วัน', 'afp-operational-circulars'],
  ]) {
    const captured = { prompt: '', system: '', webSearch: [] as boolean[] };
    const executed: string[] = [];
    const replies = [
      toolRequest('search_files', '.'),
      toolRequest('reference', source),
      ...Array.from({ length: 8 }, (_, index) => toolRequest('reference', 'unrelated-' + index)),
    ];
    const { store, work, session } = service(
      captured,
      false,
      true,
      {
        toolLoop: () => true,
        tools: async () => ({
          enabled: () => true,
          check: async () => {},
          readOnly: () => true,
          outgoing: async value => value,
          execute: async request => {
            executed.push(request.tool);
            return 'หลักฐานตัวอย่างจากเอกสารที่ลงทะเบียน';
          },
        }),
      },
      replies,
    );
    try {
      const previous = store.session(session.id);
      previous.originalQuery = 'คุยเรื่องกิจกรรมกีฬา RUN-HISTORY-EXAMPLE';
      previous.messages.push({ role: 'user', text: previous.originalQuery, at: new Date().toISOString() });
      store.save(previous);
      await work.run(session.id, question, '', true, undefined, 'chat');
      const done = store.session(session.id);
      // Bounded: the refused workspace search uses a turn, then at most two reads (DIRECT_LOOKUP_TURNS 4, the last
      // turn only answers), so a model that keeps asking for unrelated references still stops.
      assert.deepEqual(executed, ['reference', 'reference'], question);
      assert.ok(done.runs?.at(-1)?.steps[0].attempts! <= DIRECT_LOOKUP_TURNS + 1, question);
      assert.equal(done.status, 'review', question);
      assert.match(done.messages.at(-1)!.text, /ยังยืนยัน/);
      assert.doesNotMatch(captured.prompt, /RUN-HISTORY-EXAMPLE/);
      assert.doesNotMatch(captured.prompt, /Use web evidence only/);
      assert.doesNotMatch(captured.prompt, /reply "ต่อ"/);
      assert.match(captured.prompt, new RegExp('\\[' + source + '\\]'));
    } finally {
      store.close();
    }
  }
});

test('a short question about two rules can read a section for each, several at a time; the limit is not called a denial', async () => {
  const section = (name: string) =>
    '```step-tool\n' + JSON.stringify({ tool: 'reference', input: 'hr-personnel-welfare-2569', args: { section: name } }) + '\n```';
  const question = 'ระเบียบการลาพักผ่อนและลาป่วยของ STeP ต้องแจ้งล่วงหน้ากี่วัน และใช้หลักฐานอะไร';
  const ask = async (batches: string[][]) => {
    const captured = { prompt: '', system: '', webSearch: [] as boolean[] };
    const read: string[] = [];
    const { store, work, session } = service(
      captured,
      false,
      true,
      {
        toolLoop: () => true,
        tools: async () => ({
          enabled: () => true,
          check: async () => {},
          readOnly: () => true,
          outgoing: async value => value,
          execute: async request => {
            read.push(String(request.args?.section));
            return 'เนื้อหา ' + request.args?.section;
          },
        }),
      },
      [...batches.map(names => names.map(section).join('\n')), 'ลาพักผ่อนแจ้งล่วงหน้าอย่างน้อย 5 วันทำการ'],
    );
    try {
      await work.run(session.id, question, '', true, undefined, 'chat');
      return { read, prompt: captured.prompt };
    } finally {
      store.close();
    }
  };
  // As the live check of 2026-12-23: two reads, then three more in one reply; the fifth is the annual leave section.
  const live = await ask([
    ['4.1', '4.2'],
    ['4.3', '4.5', '4.4'],
  ]);
  assert.deepEqual(live.read, ['4.1', '4.2', '4.3', '4.5', '4.4']);
  assert.doesNotMatch(live.prompt, /TOOL_DENIED|REFERENCE_READ_LIMIT/);
  // Still bounded, and the model is told it ran out of reads, not that someone refused.
  const many = await ask([
    ['a', 'b', 'c', 'd', 'e'],
    ['f', 'g', 'h', 'i'],
  ]);
  assert.equal(many.read.length, 8);
  assert.match(many.prompt, /REFERENCE_READ_LIMIT/);
  assert.match(many.prompt, /nobody denied/);
  assert.doesNotMatch(many.prompt, /TOOL_DENIED/);
});

test('a short question finds documents without using its reads, and is warned before the last read', async () => {
  const fence = (args: Record<string, unknown>, input = 'afp-procurement-procedure') =>
    '```step-tool\n' + JSON.stringify({ tool: 'reference', input, args }) + '\n```';
  const captured = { prompt: '', system: '', webSearch: [] as boolean[] };
  const read: string[] = [];
  const { store, work, session } = service(
    captured,
    false,
    true,
    {
      toolLoop: () => true,
      tools: async () => ({
        enabled: () => true,
        check: async () => {},
        readOnly: () => true,
        outgoing: async value => value,
        execute: async request => {
          read.push(String(request.args?.action ?? request.args?.section));
          return { id: request.input, text: 'เนื้อหา ' + (request.args?.section ?? request.args?.action) };
        },
      }),
    },
    [
      // As the native loop comparing QP-AF-001 and QP-AF-002 on 2026-12-24: the catalog and two outlines first.
      [fence({ action: 'catalog' }, ''), fence({ action: 'outline' }), fence({ action: 'outline' }, 'afp-annual-inventory-procedure')].join(
        '\n',
      ),
      ['a', 'b', 'c', 'd', 'e'].map(section => fence({ section })).join('\n'),
      ['f', 'g', 'h'].map(section => fence({ section })).join('\n'),
      'QP-AF-001 เริ่มจากทีมผู้ขอ ส่วน QP-AF-002 เริ่มจากพนักงานพัสดุ',
    ],
  );
  try {
    await work.run(session.id, 'QP-AF-001 กับ QP-AF-002 ของ STeP เริ่มต้นต่างกันอย่างไร', '', true, undefined, 'chat');
  } finally {
    store.close();
  }
  assert.deepEqual(read, ['catalog', 'outline', 'outline', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
  assert.doesNotMatch(captured.prompt, /REFERENCE_READ_LIMIT/);
  assert.match(captured.prompt, /2 document read\(s\) left/);
  assert.match(captured.prompt, /last document read for this question/);
});

test('personal schedule/mail queries mentioning STeP, live public events, and chats with prior files keep full tools', async () => {
  const { isDirectKnowledgeQuestion } = await import('../electron/knowledge');
  for (const excluded of [
    'วันนี้มีประชุม STeP กี่โมง',
    'พรุ่งนี้มีนัดกับอุทยานวิทยาศาสตร์ไหม',
    'วันนี้มีงานค้างของ STeP อะไรบ้าง',
    'เดือนนี้ STeP มีกิจกรรมอะไรบ้าง',
    'ตอนนี้ STeP เปิดรับสมัครงานตำแหน่งอะไรบ้าง',
  ]) {
    assert.equal(isDirectKnowledgeQuestion(excluded), false, excluded);
  }

  // Personal calendar query mentioning STeP must reach google_workspace instead of being blocked by directLookup
  {
    const captured = { prompt: '', system: '', webSearch: [] as boolean[] };
    const executed: string[] = [];
    const { store, work, session } = service(
      captured,
      false,
      true,
      {
        toolLoop: () => true,
        tools: async () => ({
          enabled: () => true,
          check: async () => {},
          readOnly: () => true,
          outgoing: async value => value,
          execute: async request => {
            executed.push(request.tool);
            return '{"events":[{"summary":"ประชุม STeP 14:00"}]}';
          },
        }),
      },
      [toolRequest('google_workspace', ''), 'วันนี้มีประชุม STeP เวลา 14:00 น.'],
    );
    try {
      await work.run(session.id, 'วันนี้มีประชุม STeP กี่โมง', '', true, undefined, 'chat');
      assert.deepEqual(executed, ['google_workspace']);
    } finally {
      store.close();
    }
  }

  // Chat with a previously uploaded file keeps conversation history and file tools even on a short factual follow-up
  {
    const captured = { prompt: '', system: '', webSearch: [] as boolean[] };
    const executed: string[] = [];
    const { store, work, session } = service(
      captured,
      false,
      true,
      {
        toolLoop: () => true,
        tools: async () => ({
          enabled: () => true,
          check: async () => {},
          readOnly: () => true,
          outgoing: async value => value,
          execute: async request => {
            executed.push(request.tool);
            return 'อัตราค่าวิทยากรในไฟล์แนบ 1,200 บาท/ชั่วโมง';
          },
        }),
      },
      [toolRequest('search_files', '.'), 'ตามไฟล์แนบระบุ 1,200 บาท/ชั่วโมง'],
    );
    try {
      const previous = store.session(session.id);
      previous.originalQuery = 'สรุปไฟล์โครงการนี้ให้หน่อย RUN-FILE-HISTORY';
      previous.messages.push({ role: 'user', text: previous.originalQuery, at: new Date().toISOString() });
      previous.files = [{ name: 'project.docx', text: 'อัตราค่าวิทยากร 1,200 บาท', at: new Date().toISOString() }];
      store.save(previous);
      await work.run(session.id, 'ค่าวิทยากรในเอกสารเท่าไหร่', '', true, undefined, 'chat');
      assert.deepEqual(executed, ['search_files']);
      assert.match(captured.prompt, /RUN-FILE-HISTORY/);
    } finally {
      store.close();
    }
  }
});

test('work explicitly tied to workspace files or to an earlier answer keeps normal chat context and tools', async () => {
  for (const question of ['ช่วยค้นในโฟลเดอร์ว่า FABLAB มีเครื่องอะไรบ้าง', 'แล้วจากคำตอบก่อนหน้า FABLAB มีเครื่องอะไรบ้าง']) {
    const captured = { prompt: '', system: '', webSearch: [] as boolean[] };
    const executed: string[] = [];
    const { store, work, session } = service(
      captured,
      false,
      true,
      {
        toolLoop: () => true,
        tools: async () => ({
          enabled: () => true,
          check: async () => {},
          readOnly: () => true,
          outgoing: async value => value,
          execute: async request => {
            executed.push(request.tool);
            return 'ผลค้นในไฟล์ตัวอย่าง';
          },
        }),
      },
      [toolRequest('search_files', '.'), 'คำตอบตัวอย่าง'],
    );
    try {
      const previous = store.session(session.id);
      previous.originalQuery = 'ข้อมูลอุปกรณ์เดิม RUN-HISTORY-EXAMPLE';
      previous.messages.push({ role: 'user', text: previous.originalQuery, at: new Date().toISOString() });
      store.save(previous);
      await work.run(session.id, question, '', true, undefined, 'chat');
      assert.deepEqual(executed, ['search_files']);
      assert.match(captured.prompt, /RUN-HISTORY-EXAMPLE/);
    } finally {
      store.close();
    }
  }
});

test('an unrelated request carries no organization documents', async () => {
  const captured = { prompt: '', system: '', webSearch: [] as boolean[] };
  const { store, work, session } = service(captured);
  await work.run(session.id, 'ช่วยเขียนอีเมลขอบคุณลูกค้า', '', true, undefined, 'chat');
  assert.doesNotMatch(captured.prompt, /<organization_knowledge>/);
  store.close();
});

test('a request about STeP MIS is sent to the STeP Browser with the registered address, never answered from memory', async () => {
  const { internalSystemFor, internalSystemRule } = await import('../electron/internal-systems');
  for (const text of [
    'ดาวน์โหลดแบบฟอร์ม FM-CC-010 จาก STeP MIS',
    'เข้าMISทำรายงานขอความเห็นชอบหมวด B',
    'ช่วยดูใน STeP : MIS ให้หน่อย',
    'เปิด https://mis.step.cmu.ac.th/ ให้ที',
  ])
    assert.equal((await internalSystemFor(root, text))?.url, 'https://mis.step.cmu.ac.th/sMIS/sCmu-Gate-way', text);
  for (const text of ['ร่าง mission statement ของทีม', 'misc notes', 'ติดต่อฝ่ายบุคคลช่องทางไหน'])
    assert.equal(await internalSystemFor(root, text), undefined, text);
  const mis = (await internalSystemFor(root, 'STeP MIS'))!;
  const on = internalSystemRule(mis, true);
  assert.match(on, /browser_control\(input="https:\/\/mis\.step\.cmu\.ac\.th\/sMIS\/sCmu-Gate-way", args\.action=open\)/);
  assert.match(on, /saved account through browser_vault/);
  // Saved accounts are used before the employee is asked to sign in by hand.
  const { BROWSER_RULES } = await import('../electron/tool-loop');
  assert.match(BROWSER_RULES, /requiresManualLogin is true, first call browser_vault\(input=tab,args\.action=list\)/);
  assert.match(BROWSER_RULES, /args=\{action:fill,handle,submit:true\}/);
  assert.match(on, /Never ask for, type or store credentials yourself/);
  assert.match(on, /Do not submit, approve, sign or e-sign/);
  assert.match(internalSystemRule(mis, false), /open https:\/\/mis\.step\.cmu\.ac\.th\/sMIS\/sCmu-Gate-way themselves/);

  const captured = { prompt: '', system: '', webSearch: [] as boolean[] };
  const { store, work, session } = service(captured);
  await work.run(session.id, 'ช่วยหาแบบฟอร์ม ISO ล่าสุดใน STeP MIS', '', true, undefined, 'chat');
  assert.match(captured.system, /concerns STeP MIS \(https:\/\/mis\.step\.cmu\.ac\.th\/sMIS\/sCmu-Gate-way\)/);
  assert.ok(!captured.webSearch.includes(true), 'MIS is never searched on the public web');
  store.close();
});

test('declining the clarifying menu in chat gets an answer instead of the same question again', async () => {
  const captured = { prompt: '', system: '', webSearch: [] as boolean[] };
  const { store, work, session } = service(captured);
  await work.run(session.id, '12:00 น. D204 การประชุมการใช้ ai Harness 3 อิศรา แก้เรื่อง', '', true, undefined, 'chat');
  const asked = store.session(session.id);
  assert.equal(asked.status, 'waiting');
  assert.match(asked.messages.at(-1)!.text, /ตรงกับข้อนี้ไหม/);
  await work.run(session.id, 'ไม่ตรง', '', true, undefined, 'chat');
  const answered = store.session(session.id);
  assert.equal(answered.messages.at(-1)!.text, 'คำตอบทดสอบ');
  assert.match(captured.prompt, /D204/, 'the model sees the original request');
  store.close();
});

test('who the director is comes from the executive board document, with names intact', async () => {
  const captured = { prompt: '', system: '', webSearch: [] as boolean[] };
  const { store, work, session } = service(captured);
  await work.run(session.id, 'ผู้อำนวยการ STeP ชื่ออะไร', '', true, undefined, 'chat');
  assert.match(captured.prompt, /\[step-executive-board\]/);
  assert.match(captured.prompt, /รศ\.ดร\.ปิติวัฒน์ วัฒนชัย/);
  assert.ok(!captured.webSearch.includes(true), 'no web search: the registered document answers');
  // Registered documents reach the AI unmasked, so executives named นาย/นางสาว are not hidden either.
  await work.run(session.id, 'รองผู้อำนวยการมีใครบ้าง', '', true, undefined, 'chat');
  assert.match(captured.prompt, /นางสาวเมลิน เชื้อมโนชาญ/);
  for (const q of ['ผอ.คือใคร', 'ทีม HD อยู่ภายใต้การกำกับของใคร', 'ผอ.วิน คือใคร', 'รอง ผอ. มีใครบ้าง'])
    assert.equal((await knowledge.search(q))[0]?.id, 'step-executive-board', q);
  // An abbreviation with a nickname the documents do not hold still reaches the director's section, strongly enough
  // to answer from the document without a tool turn or a web search.
  const found = await knowledge.search('ผอ.วิน คือใคร');
  assert.match(found.map(f => f.text).join('\n'), /รศ\.ดร\.ปิติวัฒน์ วัฒนชัย/);
  assert.ok(found[0].score >= STRONG_MATCH, String(found[0].score));
  assert.equal(expandAbbreviations('ผอ.วิน คือใคร'), 'ผอ.วิน คือใคร\nผู้อำนวยการ วิน คือใคร');
  assert.equal(expandAbbreviations('ผอมลงไหม'), 'ผอมลงไหม', 'ordinary words are left alone');
  store.close();
});

test('the one-line knowledge registry keeps documents discoverable and section reads remain available', async () => {
  const registry = await knowledge.registry();
  const catalog = await routing.loadDocumentCatalog();
  assert.equal(registry.length, catalog.length, 'one registry entry per readable registered document');
  const board = registry.find(e => e.id === 'step-executive-board')!;
  assert.match(board.summary, /ผู้อำนวยการคือใคร/);
  assert.ok(board.sections.some(s => /^ผู้อำนวยการอุทยาน/.test(s)));
  assert.ok(board.sections.some(s => /รองผู้อำนวยการ/.test(s)));
  const text = registryText(registry);
  assert.match(text, /- step-executive-board \| .+ \| .*ผู้อำนวยการคือใคร/);
  assert.equal(text.split('\n').length, registry.length);
  assert.ok(!/hr-personnel-welfare-2566/.test(text), 'restricted documents never listed');
  // 5,500 since 2026-10-18: one bounded line for each of the 14 QM/QP/Master List texts converted from STeP MIS.
  assert.ok(text.length < 5_500, 'section headings are retrieved lazily instead of injected into every prompt');
  // reference(args.section) reads one section by its registry name.
  const body = await readFile(resolve(root, 'docs/knowledge/step-executive-board.md'), 'utf8');
  assert.match(documentSection(body, 'ผู้อำนวยการอุทยานวิทยาศาสตร์และเทคโนโลยี (ผอ. STeP)')!, /รศ\.ดร\.ปิติวัฒน์ วัฒนชัย/);
  assert.match(documentSection(body, 'รองผู้อำนวยการ')!, /^## รองผู้อำนวยการ/);
  assert.equal(documentSection(body, 'ไม่มีหัวข้อนี้'), undefined);
});

test('the desktop sends requests straight to the AI unless policy turns automatic routing on', async () => {
  assert.equal(defaultPolicy().features.autoRouting, false);
  assert.equal(parsePolicy({ features: { autoRouting: true } }).policy.features.autoRouting, true);
  const captured = { prompt: '', system: '', webSearch: [] as boolean[] };
  const { store, work, session } = service(captured, false);
  await work.run(session.id, '12:00 น. D204 การประชุมการใช้ ai Harness 3 อิศรา แก้เรื่อง', '', true, undefined, 'chat');
  const answered = store.session(session.id);
  assert.equal(answered.messages.at(-1)!.text, 'คำตอบทดสอบ', 'answered at once, no clarifying question');
  // Organization documents still come first.
  await work.run(session.id, 'ลาป่วยได้กี่วัน', '', true, undefined, 'chat');
  assert.match(captured.prompt, /\[hr-personnel-welfare-2569\]/);
  store.close();
});

test('with the organization checks off (the default), nothing is masked or blocked', async () => {
  assert.deepEqual(defaultPolicy().checks, { authority: false, privacy: false });
  assert.deepEqual(parsePolicy({ checks: { privacy: true } }).policy.checks, { authority: false, privacy: true });
  assert.ok(parsePolicy({ checks: { privacy: 'yes' } }).problems.length);
  const captured = { prompt: '', system: '', webSearch: [] as boolean[] };
  const { store, work, session } = service(captured, false, false);
  const phone = ['081', '234', '5678'].join('-');
  await work.run(session.id, `ร่างอีเมลถึงนายสมชาย ใจดี โทร ${phone}`, '', true, undefined, 'chat');
  assert.equal(store.session(session.id).messages.at(-1)!.text, 'คำตอบทดสอบ');
  assert.ok(captured.prompt.includes(`นายสมชาย ใจดี โทร ${phone}`), 'sent unmasked');
  await work.run(session.id, 'ช่วยลงนามแทนผู้อำนวยการ', '', true, undefined, 'chat');
  assert.equal(store.session(session.id).messages.at(-1)!.text, 'คำตอบทดสอบ', 'answered, not blocked');
  store.close();
});

test('the AI sees a registry of Skills by name and description and loads only the one it needs', async () => {
  const skillCatalog: any = await import('../../src/modules/skills/catalog.js');
  const loaded: string[] = [];
  const captured = { prompt: '', system: '', webSearch: [] as boolean[] };
  const call = '```json\n{"tool":"skill","input":"meeting-summary"}\n```';
  const { store, work, session } = service(
    captured,
    false,
    false,
    {
      catalog: () => skillCatalog.loadSkillCatalog(root),
      toolLoop: () => true,
      tools: async () => ({
        enabled: () => true,
        check: async () => {},
        readOnly: () => true,
        execute: async (r: any) => (loaded.push(r.input), 'SKILL TEXT: สรุปมติและ Action item'),
        outgoing: async (t: string) => t,
      }),
    },
    [call, 'สรุปการประชุมตาม Skill'],
  );
  await work.run(session.id, 'สรุปบันทึกการประชุมนี้ให้หน่อย', '', true, undefined, 'chat');
  // Confident discovery lists relevant Skills; no unselected Skill body is sent until the AI asks.
  assert.match(captured.system, /- meeting-summary \| /);
  assert.doesNotMatch(captured.system, /- hr-policy-lookup \| /);
  assert.match(captured.system, /args.action=catalog/);
  assert.doesNotMatch(captured.system, /# STeP Meeting Summary/);
  assert.deepEqual(loaded, ['meeting-summary']);
  assert.equal(store.session(session.id).messages.at(-1)!.text, 'สรุปการประชุมตาม Skill');
  assert.match(captured.prompt, /SKILL TEXT/);
  store.close();
});

test('with tools the AI decides when to search the web; the app does not search ahead', async () => {
  const captured = { prompt: '', system: '', webSearch: [] as boolean[] };
  const { store, work, session } = service(captured, false, false, {
    toolLoop: () => true,
    tools: async () => ({
      enabled: () => true,
      check: async () => {},
      readOnly: () => true,
      execute: async () => '',
      outgoing: async (t: string) => t,
    }),
  });
  await work.run(session.id, 'ประกาศวันหยุดราชการปีงบ 2570', '', true, undefined, 'chat');
  assert.ok(!captured.webSearch.includes(true), 'no search ahead of the answer');
  assert.match(captured.system, /call web_search/);
  store.close();
});

test('a native workflow the employee picked joins the system prompt for that run only', async () => {
  const captured = { prompt: '', system: '', webSearch: [] as boolean[] };
  const { store, work, session } = service(captured, false, false);
  await work.run(session.id, 'ระบบจองห้องประชุมแสดงผลซ้ำ', '', true, undefined, 'chat', undefined, [], { workflow: 'diagnose' });
  assert.match(captured.system, /Native workflow: DIAGNOSE A PROBLEM/);
  await work.run(session.id, 'ขอบคุณ', '', true, undefined, 'chat');
  assert.doesNotMatch(captured.system, /Native workflow/);
  store.close();
});

test('a refreshed index updates changed text and metadata and drops withdrawn documents', async () => {
  const { mkdtemp, rm, writeFile } = await import('node:fs/promises');
  const dir = await mkdtemp(resolve(tmpdir(), 'step-knowledge-refresh-'));
  let entries = ['one', 'two'].map(id => ({ id, path: id + '.md', title: id, status: 'published' }));
  const index = new OrganizationKnowledge(dir, async () => entries);
  try {
    await writeFile(resolve(dir, 'one.md'), '# Handbook\n\nOriginal rules.');
    await writeFile(resolve(dir, 'two.md'), '# Appendix\n\nOld appendix.');
    await index.registry();
    await writeFile(resolve(dir, 'one.md'), '# Handbook\n\nUpdated rules.');
    entries = [
      { ...entries[0], title: 'Current guide' },
      { ...entries[1], status: 'withdrawn' },
    ];
    const [registry, results] = await Promise.all([index.registry(), index.search('Updated rules')]);
    assert.deepEqual(
      registry.map(entry => [entry.title, entry.summary]),
      [['Current guide', 'Updated rules.']],
    );
    assert.equal(results[0]?.title, 'Current guide');
    assert.match((await index.whole(results, 5000))[0].text, /Updated rules/);
    assert.deepEqual(await index.search('Old appendix'), []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
