// "ย้ายไปใช้บนเว็บ": one file with this person's chats, memories and own Skills, which STeP web reads in
// การตั้งค่า › บัญชีและองค์กร › ย้ายงานจาก STeP Desktop (its web/src/desktop-move.ts). Only what a person reads goes: runs,
// approvals, connections, attached files and pictures stay on this computer.
import { privacySafeText } from '../../src/modules/privacy/index.js';
import { documentText } from '../src/draft';
import type { MemoryEntry, Session } from '../src/types';

const DAY_MS = 86_400_000;
type Scan = (text: string) => any;

export type WebMoveFile = {
  format: 'step-desktop-move';
  /** STeP web refuses a number higher than the one it knows, so raise it only when an older web would misread the file. */
  version: 1;
  chats: {
    id: string;
    title: string;
    pinned?: true;
    updatedAt: string;
    messages: { role: 'user' | 'assistant'; text: string; at: string; feedback?: 'good' | 'fix' }[];
    notes?: string[];
    draft?: { text: string; documentTool?: string; documentVariant?: string };
  }[];
  memories: { title: string; body: string; kind: string; created_at: string; expires_at: string | null }[];
  skills: { name: string; text: string }[];
};

/** The draft on screen, or the AI's last one when the person has not accepted any. */
function currentDraft(session: Session) {
  const written = session.document ? documentText(session.document) : '';
  return [session.draft, written, session.proposals.at(-1)?.text].find(text => text?.trim()) || '';
}

export function webMoveFile(
  { sessions, memories, skills }: { sessions: Session[]; memories: MemoryEntry[]; skills: { id: string; text: string }[] },
  scan: Scan,
): WebMoveFile {
  const masked = (text: string) => privacySafeText(scan(text));
  // A draft is the person's own document and keeps the names and numbers it needs; only what must never leave is masked.
  const draftText = (text: string) => (scan(text).action === 'block-external' ? masked(text) : text);
  return {
    format: 'step-desktop-move',
    version: 1,
    chats: sessions
      .filter(s => !s.subtask)
      .map(s => {
        const draft = currentDraft(s);
        return {
          id: s.id,
          title: masked(s.title),
          ...(s.pinned ? { pinned: true as const } : {}),
          updatedAt: s.updatedAt,
          messages: s.messages.flatMap(m =>
            m.role === 'status' ? [] : [{ role: m.role, text: masked(m.text), at: m.at, ...(m.feedback ? { feedback: m.feedback } : {}) }],
          ),
          ...(s.chatNotes?.length ? { notes: s.chatNotes.map(note => masked(note.text)) } : {}),
          ...(draft
            ? {
                draft: {
                  text: draftText(draft),
                  ...(s.documentTool ? { documentTool: s.documentTool } : {}),
                  ...(s.documentTool && s.documentVariant ? { documentVariant: s.documentVariant } : {}),
                },
              }
            : {}),
        };
      })
      .filter(chat => chat.messages.length || chat.draft),
    // A team's memories belong to the team's folder, not to the person moving.
    memories: memories
      .filter(m => !m.expired && m.scope !== 'team')
      .map(m => ({
        title: m.name,
        body: m.text,
        kind: m.type === 'user' ? 'preference' : m.type,
        created_at: m.created_at,
        expires_at: m.ttl_days ? new Date(Date.parse(m.updated_at) + m.ttl_days * DAY_MS).toISOString() : null,
      })),
    skills: skills.map(({ id, text }) => ({ name: id + '.md', text })),
  };
}
