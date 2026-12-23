import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { WorkService, type Harness } from '../electron/service';
import { Store } from '../electron/store';
import { fixStrayWords, strayPrompt, strayWords, wantsOtherLanguage } from '../electron/stray-script';
import type { Connection } from '../src/types';

const words = (text: string, given = '') => strayWords(text, given).map(w => w.word);
const answer = 'ตารางด้านล่างมีคอลัมน์週สำหรับติดตามงาน และตรวจ профильของโปสเตอร์ก่อนส่งพิมพ์ทุกครั้ง';

test('words in another script inside Thai text are found; quotations, code and other-language content are not', () => {
  assert.deepEqual(words(answer), ['週', 'профиль']);
  assert.deepEqual(words(answer, 'หัวตารางเดิมใช้ 週'), ['профиль'], 'the source has the word');
  assert.deepEqual(
    words(
      '**Программная модель времени (สมมติ):** เริ่มวางแผนที่วันประชุม และคำขอที่ตรงกับ తెలుగు ในแผนงานของทีมที่รับผิดชอบโครงการนี้ตลอดทั้งปีงบประมาณ และรายงานผลให้ผู้บริหารทราบทุกเดือน',
    ),
    ['Программная модель времени', 'తెలుగు'],
  );
  // A vowel sign can come first, and a Thai tone mark after the slip belongs to the Thai word ("ต้อง").
  assert.deepEqual(words('คำขอ\u0c3e\u0c30้องให้สร้างตารางหลักฐานประกอบการตรวจ'), ['\u0c3e\u0c30']);
  assert.deepEqual(words('ค่าเฉลี่ย μ และ Σ ของแบบสอบถาม STeP ใช้ β = 0.5 ตามคู่มือ'), []);
  assert.deepEqual(words('แบรนด์เสียวหมี่ (小米) เข้าร่วมงานแสดงสินค้าที่เชียงใหม่ในปีนี้'), []);
  assert.deepEqual(words('ใช้คำสั่งนี้เพื่อพิมพ์ข้อความทดสอบบนหน้าจอ\n```\nprint("привет")\n```'), []);
  assert.deepEqual(words('你好，欢迎来到清迈 แปลว่า สวัสดี'), []);
  assert.deepEqual(words('No Thai here but one 週 word'), []);
  for (const request of ['ช่วยแปลข้อความนี้', 'เขียนคำทักทายเป็นภาษาญี่ปุ่น', 'translate this', 'a Chinese greeting'])
    assert.ok(wantsOtherLanguage(request), request);
  assert.ok(!wantsOtherLanguage('ร่างบันทึกข้อความขออนุมัติจัดอบรม'));
});

test('only the marked words change, and a reply that is not a plain word changes nothing', () => {
  const found = strayWords(answer, '');
  assert.match(strayPrompt(answer, found), /คอลัมน์⟦週⟧สำหรับ/);
  const reply = (thai: unknown[]) => JSON.stringify({ words: thai.map((value, i) => ({ n: i + 1, thai: value })) });
  assert.deepEqual(fixStrayWords(answer, found, '```json\n' + reply(['สัปดาห์', 'โปรไฟล์']) + '\n```'), {
    text: 'ตารางด้านล่างมีคอลัมน์สัปดาห์สำหรับติดตามงาน และตรวจ โปรไฟล์ของโปสเตอร์ก่อนส่งพิมพ์ทุกครั้ง',
    fixed: 2,
  });
  assert.equal(fixStrayWords(answer, found, reply(['สัปดาห์'])).text, answer.replace('週', 'สัปดาห์'));
  assert.equal(fixStrayWords(answer, found, reply(['', 'โปรไฟล์'])).text, answer.replace('週', '').replace('профиль', 'โปรไฟล์'));
  for (const bad of [
    'ไม่ใช่ JSON',
    'null',
    '{}',
    '{"words":5}',
    '{"words":[null]}',
    reply(['週', '週']),
    reply(['สัปดาห์ที่ 3', '๓']),
    reply(['ก\nข', '**ก**']),
    reply(['ก'.repeat(41), 7]),
  ])
    assert.deepEqual(fixStrayWords(answer, found, bad), { text: answer, fixed: 0 }, bad);
});

async function chat(request: string, reply: (prompt: string, system: string) => string, tool?: string) {
  const store = new Store(':memory:');
  store.put('connection', 'c', { id: 'c', provider: 'openai', mode: 'api', model: 'synthetic', ready: true } as Connection);
  store.put('settings', 'main', { workspace: tmpdir() });
  const session = store.create('c', 'cc');
  const systems: string[] = [];
  const harness: Harness = {
    root: tmpdir(),
    route: async () => ({ routingContract: { mode: 'GENERAL', authority: { status: 'ALLOW' }, mandatoryReferences: [] } }),
    contextPolicy: () => ({ history: 'ignore', carryover: false, resume: false }),
    privacy: t => ({ action: 'pass', redactedText: t, findings: [] }),
    skillMetadata: async () => null,
    documentPrivacy: async () => null,
    nextOutput: async () => null,
    toolLoop: () => true,
    tools: async () => ({
      enabled: () => true,
      check: async () => {},
      readOnly: () => true,
      outgoing: async t => t,
      execute: async () => tool || '',
    }),
  };
  const service = new WorkService(
    store,
    harness,
    async () => ({
      context: { cwd: tmpdir(), env: {} },
      adapter: {
        run: async (prompt, _connection, context) => {
          systems.push(context.system || '');
          return reply(prompt, context.system || '');
        },
      },
    }),
    () => {},
  );
  try {
    await service.run(session.id, request, '', true, undefined, 'chat');
    const saved = store.session(session.id);
    return { text: saved.messages.at(-1)?.text, status: saved.status, calls: systems.length, trace: saved.runs?.at(-1) };
  } finally {
    store.close();
  }
}
const correcting = (system: string) => system.startsWith('You correct Thai office writing');

test('a chat answer goes out with the Thai words, for one small extra call', async () => {
  const run = await chat('สรุปแผนติดตามงาน', (_prompt, system) =>
    correcting(system) ? '{"words":[{"n":1,"thai":"สัปดาห์"},{"n":2,"thai":"โปรไฟล์"}]}' : answer,
  );
  assert.equal(run.text, answer.replace('週', 'สัปดาห์').replace('профиль', 'โปรไฟล์'));
  assert.equal(run.calls, 2);
  assert.deepEqual(
    run.trace?.steps.at(-1)?.providerCalls?.map(c => [c.kind, c.outcome]),
    [
      ['answer', 'completed'],
      ['check', 'completed'],
    ],
  );
});

test('the answer is never lost to the correction, and no call is made when the words belong there', async () => {
  const failed = await chat('สรุปแผนติดตามงาน', (_prompt, system) => {
    if (correcting(system)) throw new Error('PROVIDER_QUOTA');
    return answer;
  });
  assert.equal(failed.text, answer);
  assert.equal(failed.status, 'review');
  for (const request of ['สรุปแผนติดตามงานเป็นภาษาจีนปนไทย', 'สรุปตารางที่มีหัวข้อ 週 และ профиль']) {
    const run = await chat(request, () => answer);
    assert.equal(run.text, answer);
    assert.equal(run.calls, 1, request);
  }
  let turn = 0;
  const quoted = await chat(
    'สรุปเอกสารนี้',
    () => (++turn === 1 ? '```step-tool\n{"tool":"reference","input":"synthetic"}\n```' : answer),
    'หัวตาราง: 週, профиль',
  );
  assert.equal(quoted.text, answer);
  assert.equal(quoted.calls, 2);
});
