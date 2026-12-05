import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChatNotes, chatDocuments } from '../src/chat-notes';
import type { Message } from '../src/types';

// The chat's notebook (สมุดงาน), phase 3 of the long-chat plan: notes the AI keeps to for the whole chat.
const messages: Message[] = [
  { role: 'user', text: 'เบิกค่าเดินทาง', at: '' },
  { role: 'assistant', text: 'ตอบ', at: '', docSources: ['ระเบียบค่าเดินทาง', 'แบบฟอร์ม BV'] },
  { role: 'assistant', text: 'ตอบอีก', at: '', docSources: ['ระเบียบค่าเดินทาง'] },
];

test('the notebook lists each STeP document the chat used once, oldest first', () => {
  assert.deepEqual(chatDocuments({ messages }), ['ระเบียบค่าเดินทาง', 'แบบฟอร์ม BV']);
  assert.deepEqual(chatDocuments({ messages: [] }), []);
});

test('the notebook button shows how many notes the chat has and starts closed', () => {
  const save = async () => [];
  const none = renderToStaticMarkup(createElement(ChatNotes, { session: { id: 's', messages }, save }));
  assert.match(none, /aria-expanded="false"/);
  assert.doesNotMatch(none, /chat-notes-count/);
  assert.doesNotMatch(none, /role="dialog"/);
  const two = renderToStaticMarkup(
    createElement(ChatNotes, {
      session: {
        id: 's',
        messages,
        chatNotes: [
          { text: 'งบไม่เกิน 18,450 บาท', at: '' },
          { text: 'ไม่ใช้คำว่า ด่วนที่สุด', at: '' },
        ],
      },
      save,
    }),
  );
  assert.match(two, /<span class="chat-notes-count">2<\/span>/);
});
