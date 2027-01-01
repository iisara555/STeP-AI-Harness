// Settings › ความเป็นส่วนตัว › "ย้ายไปใช้บนเว็บ": one file with the chats, memories and own Skills on this computer, for
// STeP web to read. Synthetic people and text; the save dialog is answered by the test.
import { _electron as electron, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installSkillText } from '../../src/modules/packs/index.js';

const home = await mkdtemp(join(tmpdir(), 'step-web-move-'));
const workspace = join(home, 'work');
await mkdir(workspace);
const at = '2026-12-01T03:00:00.000Z';
const terms = /TERMS_VERSION = '([^']+)'/.exec(await readFile('src/terms-version.ts', 'utf8'))[1];
const db = new DatabaseSync(join(home, 'workspace.sqlite'));
db.exec('CREATE TABLE records(kind TEXT NOT NULL,id TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(kind,id))');
const put = (kind, id, value) => db.prepare('INSERT INTO records VALUES(?,?,?)').run(kind, id, JSON.stringify(value));
put('settings', 'main', {
  team: 'cc',
  userName: 'Synthetic user',
  assistant: 'STeP Mate',
  workspace,
  theme: 'light',
  onboarding: true,
  whatsNewSeen: '999.0.0',
  tourDone: true,
  termsVersion: terms,
});
const chatId = '11111111-1111-4111-8111-111111111111';
put('session', chatId, {
  id: chatId,
  title: 'ชื่องานสัมมนา',
  project: '',
  team: 'cc',
  connectionId: '',
  messages: [
    { role: 'user', text: 'ช่วยคิดชื่องานสัมมนา', at },
    { role: 'assistant', text: 'กล้วยไม้พันดาว', at },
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
});
db.close();
installSkillText(workspace, '---\nname: tidy-notes\ndescription: ใช้เมื่อต้องจัดบันทึกให้สั้น\n---\n\n# จัดบันทึก\n\nสรุปเป็นสองข้อ\n');

const env = { ...process.env, STEP_DESKTOP_TEST_HOME: home, STEP_DISABLE_UPDATES: '1' };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: ['--force-prefers-reduced-motion', '.'], env, timeout: 45000 });
try {
  await expect.poll(() => app.windows().some(w => w.url().includes('renderer/index.html')), { timeout: 45000 }).toBe(true);
  const page = app.windows().find(w => w.url().includes('renderer/index.html'));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() =>
    window.step.call('memorySave', {
      name: 'สไตล์การเขียน',
      text: 'ใช้ภาษาทางการ',
      type: 'user',
      scope: 'private',
      importance: 0.7,
      ttl_days: 0,
    }),
  );
  const target = join(home, 'step-web.json');
  const answer = filePath =>
    app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: !filePath, filePath });
    }, filePath);

  await page.getByRole('button', { name: 'การตั้งค่า', exact: true }).click();
  await page.getByRole('tab', { name: 'ความเป็นส่วนตัว', exact: true }).click();
  const button = page.getByRole('button', { name: 'ย้ายไปใช้บนเว็บ', exact: true });
  const saved = page.locator('.web-move [role=status]');

  await answer('');
  await button.click();
  await expect(button).toBeEnabled();
  await expect(saved).toHaveCount(0);

  await answer(target);
  await button.click();
  await expect(saved).toContainText('แชต 1 ความจำ 1 Skill 1');
  await expect(saved).toContainText(target);
  if (process.env.STEP_SCREENSHOTS) {
    await button.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(process.env.STEP_SCREENSHOTS, 'web-move.png') });
  }
  const file = JSON.parse(await readFile(target, 'utf8'));
  assert.equal(file.format, 'step-desktop-move');
  assert.deepEqual(
    file.chats.map(c => [c.id, c.title, c.messages.map(m => m.text)]),
    [[chatId, 'ชื่องานสัมมนา', ['ช่วยคิดชื่องานสัมมนา', 'กล้วยไม้พันดาว']]],
  );
  assert.deepEqual(
    file.memories.map(m => [m.title, m.body, m.kind]),
    [['สไตล์การเขียน', 'ใช้ภาษาทางการ', 'preference']],
  );
  assert.deepEqual(
    file.skills.map(s => s.name),
    ['tidy-notes.md'],
  );
  if (process.platform !== 'win32') assert.equal((await stat(target)).mode & 0o777, 0o600, 'only this person can read the file');
  if (process.env.STEP_KEEP_MOVE_FILE) await writeFile(process.env.STEP_KEEP_MOVE_FILE, JSON.stringify(file));
  console.log('Web move smoke passed: cancel saves nothing; chats, memories and own Skills are saved in one private file.');
} finally {
  await app.close();
  await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
