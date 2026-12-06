import { _electron as electron, expect } from '@playwright/test';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

// The chat's notebook (สมุดงาน), phase 3 of the long-chat plan: a note the employee adds from the composer footer is
// saved on the chat and reaches the AI with the next turn, inside <chat_notes>.
const home = await mkdtemp(join(tmpdir(), 'step-chat-notes-smoke-')),
  workspace = join(home, 'files'),
  promptFile = join(home, 'last-prompt.txt');
await mkdir(workspace);
await mkdir('release/qa', { recursive: true });
await writeFile(join(home, 'desktop-policy.json'), JSON.stringify({ features: { toolLoop: false } }));
const executable = join(home, 'codex.mjs');
await writeFile(
  executable,
  `import {createInterface} from 'node:readline';import {writeFileSync} from 'node:fs';
const send=x=>process.stdout.write(JSON.stringify(x)+'\\n');
createInterface({input:process.stdin}).on('line',line=>{const r=JSON.parse(line);if(r.id===undefined)return;
 const result=r.method==='thread/start'?{thread:{id:'thread'}}:r.method==='model/list'?{data:[{id:'synthetic-chat',displayName:'Synthetic Chat',isDefault:true}]}:{};
 send({id:r.id,result});if(r.method==='turn/start'){const prompt=r.params.input[0].text;writeFileSync(${JSON.stringify(promptFile)},prompt);
 setTimeout(()=>{send({method:'item/agentMessage/delta',params:{delta:'Answer received'}});send({method:'turn/completed',params:{turn:{status:'completed'}}});},120);}
});`,
);
const env = { ...process.env, STEP_DESKTOP_TEST_HOME: home };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: ['.'], env, timeout: 45000 });
const errors = [];
try {
  const page = await app.firstWindow();
  page.on('pageerror', e => errors.push(e.message));
  const waitComplete = async () => {
    for (let i = 0; i < 200; i++) {
      const data = await page.evaluate(() => window.step.call('snapshot'));
      const session = data.sessions[0];
      if (session?.status === 'review') return session;
      if (session?.status === 'error') throw new Error(JSON.stringify(session.messages));
      await new Promise(r => setTimeout(r, 50));
    }
    const last = (await page.evaluate(() => window.step.call('snapshot'))).sessions[0];
    throw new Error(
      'Synthetic provider did not complete: ' + JSON.stringify({ status: last?.status, messages: last?.messages }).slice(0, 600),
    );
  };
  await page.getByRole('button', { name: 'ข้าม ตั้งค่าทีหลัง' }).click();
  await page.getByRole('dialog', { name: 'ตั้งค่าเริ่มต้น STeP Desktop' }).waitFor({ state: 'detached' });
  await page.setViewportSize({ width: 1000, height: 760 });
  await app.evaluate(
    async ({ app }, data) => {
      const { DatabaseSync } = process.mainModule.require('node:sqlite');
      const db = new DatabaseSync(app.getPath('userData') + '/workspace.sqlite');
      const put = (kind, id, value) =>
        db
          .prepare('INSERT INTO records VALUES (?,?,?) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value')
          .run(kind, id, JSON.stringify(value));
      const s = JSON.parse(db.prepare("SELECT value FROM records WHERE kind='settings' AND id='main'").get().value);
      put('settings', 'main', { ...s, workspace: data.workspace, tourDone: true });
      put('connection', 'synthetic', {
        id: 'synthetic',
        provider: 'openai',
        mode: 'subscription',
        model: '',
        executable: data.executable,
        customRuntime: true,
        ready: true,
        note: 'Synthetic fixture',
        modelsAt: new Date().toISOString(),
      });
      db.close();
    },
    { workspace, executable },
  );
  await page.reload();
  const composer = page.locator('.composer textarea');
  await composer.waitFor();
  await expect(page.getByRole('button', { name: 'สมุดงาน' })).toHaveCount(0);
  await composer.fill('First message');
  await composer.press('Enter');
  const consent = page.getByRole('alertdialog', { name: 'ยืนยันการส่งข้อมูลให้ AI' });
  await consent.getByRole('checkbox', { name: 'ฉันอ่านและรับทราบข้อตกลงการใช้งาน' }).check();
  await consent.getByRole('button', { name: 'รับทราบและส่ง' }).click();
  await page.getByText('Answer received', { exact: true }).waitFor();
  await waitComplete();
  assert.doesNotMatch(await readFile(promptFile, 'utf8'), /<chat_notes>/, 'no notebook section before any note');

  const toggle = page.getByRole('button', { name: 'สมุดงาน' });
  await toggle.click();
  const panel = page.getByRole('dialog', { name: 'สมุดงานของแชตนี้' });
  await expect(panel).toBeVisible();
  await panel.getByRole('textbox', { name: 'บันทึกใหม่' }).fill('งบไม่เกิน 18,450 บาท');
  await panel.getByRole('button', { name: 'เพิ่ม' }).click();
  await expect(panel.getByText('งบไม่เกิน 18,450 บาท')).toBeVisible();
  await expect(toggle).toContainText('1');
  await page.screenshot({ path: 'release/qa/chat-notes.png' });
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();

  await composer.fill('Second message');
  await page.locator('.send').click();
  await expect(page.getByText('Answer received', { exact: true })).toHaveCount(2);
  await waitComplete();
  const prompt = await readFile(promptFile, 'utf8');
  assert.match(prompt, /<chat_notes>\n\["งบไม่เกิน 18,450 บาท"\]\n<\/chat_notes>/);
  assert.ok(prompt.indexOf('<chat_notes>') < prompt.indexOf('<current_message>'), 'notes come before the per-turn parts');

  await toggle.click();
  await page.getByRole('dialog', { name: 'สมุดงานของแชตนี้' }).getByRole('button', { name: 'ลบบันทึก' }).click();
  await expect(toggle).not.toContainText('1');
  const saved = (await page.evaluate(() => window.step.call('snapshot'))).sessions[0];
  assert.deepEqual(saved.chatNotes, []);
  assert.deepEqual(errors, []);
  console.log('chat notes smoke passed');
} finally {
  await app.close();
  await rm(home, { recursive: true, force: true });
}
