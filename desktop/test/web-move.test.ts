import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { MemoryEntry, Session } from '../src/types';
import { webMoveFile } from '../electron/web-move';
const privacy: any = await import('../../src/modules/privacy/index.js');
const scan = privacy.evaluatePrivacyGate;

// "ย้ายไปใช้บนเว็บ": one file with a person's chats, memories and own Skills, read by STeP web's
// web/src/desktop-move.ts. Synthetic people and text.
const at = '2026-12-01T03:00:00.000Z';
const session = (over: Partial<Session> = {}): Session => ({
  id: '11111111-1111-4111-8111-111111111111',
  title: 'ชื่องานสัมมนา',
  project: '',
  team: 'cc',
  connectionId: 'claude',
  messages: [
    { role: 'user', text: 'ช่วยคิดชื่องานสัมมนา', at },
    { role: 'status', text: 'กำลังทำงาน', at },
    { role: 'assistant', text: 'กล้วยไม้พันดาว', at, feedback: 'good', ms: 900, docSources: ['คู่มือ'] },
  ],
  draft: '',
  revision: 0,
  versions: [],
  proposals: [],
  originalQuery: '',
  answers: [],
  clarification: false,
  status: 'idle',
  updatedAt: at,
  sources: [],
  ...over,
});
const memory = (over: Partial<MemoryEntry> = {}): MemoryEntry => ({
  schema_version: 1,
  id: '22222222-2222-4222-8222-222222222222',
  name: 'สไตล์การเขียน',
  text: 'ใช้ภาษาทางการ',
  type: 'user',
  scope: 'private',
  importance: 0.7,
  ttl_days: 0,
  created_at: at,
  updated_at: at,
  source: 'user-confirmed',
  ...over,
});
const move = (input: Partial<Parameters<typeof webMoveFile>[0]>) => webMoveFile({ sessions: [], memories: [], skills: [], ...input }, scan);

test('a chat goes with what a person reads in it and nothing about how it ran', () => {
  const file = move({
    sessions: [session({ pinned: true, chatNotes: [{ text: 'ผู้อ่านเป็นนักศึกษา', at }], lastRun: { secret: 'x' } as any })],
  });
  assert.deepEqual(file, {
    format: 'step-desktop-move',
    version: 1,
    chats: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        title: 'ชื่องานสัมมนา',
        pinned: true,
        updatedAt: at,
        messages: [
          { role: 'user', text: 'ช่วยคิดชื่องานสัมมนา', at },
          { role: 'assistant', text: 'กล้วยไม้พันดาว', at, feedback: 'good' },
        ],
        notes: ['ผู้อ่านเป็นนักศึกษา'],
      },
    ],
    memories: [],
    skills: [],
  });
});

test('empty tasks and the hidden tasks of a coordinated run are left out', () => {
  const file = move({
    sessions: [session({ messages: [] }), session({ subtask: true }), session({ messages: [{ role: 'status', text: 'x', at }] })],
  });
  assert.deepEqual(file.chats, []);
});

test('the current draft goes, or the last one the AI proposed when none was accepted', () => {
  const proposal = (text: string) => ({ id: 'p', text, baseRevision: 0, sources: [], at });
  const drafts = move({
    sessions: [
      session({ draft: '# บันทึกข้อความ', proposals: [proposal('ใหม่กว่า')], documentTool: 'memo', documentVariant: 'internal' }),
      session({ proposals: [proposal('ร่างแรก'), proposal('ร่างล่าสุด')] }),
      session({ messages: [], draft: 'ร่างที่ไม่มีแชต' }),
    ],
  }).chats.map(c => c.draft);
  assert.deepEqual(drafts, [
    { text: '# บันทึกข้อความ', documentTool: 'memo', documentVariant: 'internal' },
    { text: 'ร่างล่าสุด' },
    { text: 'ร่างที่ไม่มีแชต' },
  ]);
});

test('identifiers and credentials in chat text and notes never reach the file', () => {
  const file = JSON.stringify(
    move({
      sessions: [
        session({
          title: 'ติดต่อ 081-234-5678',
          messages: [{ role: 'user', text: 'เลขบัตรประชาชน 1-1017-00230-70-8 ของผู้สมัครสมมติ', at }],
          chatNotes: [{ text: 'โทร 081-234-5678', at }],
          draft: 'password: hunter2hunter2',
        }),
      ],
    }),
  );
  assert.doesNotMatch(file, /00230|234-5678|hunter2/);
});

test('memories keep their kind and expiry; expired and team ones stay', () => {
  const { memories } = move({
    memories: [
      memory({ ttl_days: 30 }),
      memory({ name: 'โครงการ', type: 'project', scope: 'project' }),
      memory({ name: 'ของทีม', scope: 'team' }),
      memory({ name: 'เก่า', expired: true }),
    ],
  });
  assert.deepEqual(memories, [
    { title: 'สไตล์การเขียน', body: 'ใช้ภาษาทางการ', kind: 'preference', created_at: at, expires_at: '2026-12-31T03:00:00.000Z' },
    { title: 'โครงการ', body: 'ใช้ภาษาทางการ', kind: 'project', created_at: at, expires_at: null },
  ]);
});

test('each own Skill goes as one named file', () => {
  assert.deepEqual(move({ skills: [{ id: 'tidy-notes', text: '# จัดบันทึก' }] }).skills, [{ name: 'tidy-notes.md', text: '# จัดบันทึก' }]);
});
