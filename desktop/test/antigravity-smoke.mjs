// Real renderer/preload/host/native-stream boundary with a synthetic runtime; no account or quota.
import { _electron as electron, expect } from '@playwright/test';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { routeFixtureOcr } from './receipt-ocr-fixture.mjs';

// A PDF whose pages have no text layer, like a scanned document.
function blankPdf(count) {
  const objects = ['', '<< /Type /Catalog /Pages 2 0 R >>'];
  objects[2] = `<< /Type /Pages /Kids [${Array.from({ length: count }, (_, i) => `${3 + i * 2} 0 R`).join(' ')}] /Count ${count} >>`;
  for (let i = 0; i < count; i++) {
    objects[3 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${4 + i * 2} 0 R >>`;
    objects[4 + i * 2] = '<< /Length 0 >>\nstream\n\nendstream';
  }
  let out = '%PDF-1.4\n';
  const offsets = [];
  for (let n = 1; n < objects.length; n++) {
    offsets[n] = out.length;
    out += `${n} 0 obj\n${objects[n]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n${offsets
    .slice(1)
    .map(o => `${String(o).padStart(10, '0')} 00000 n \n`)
    .join('')}trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
const home = await mkdtemp(join(tmpdir(), 'step-antigravity-smoke-'));
// Antigravity can read receipt images now; this smoke keeps the OCR-text receipt flow covered by turning receipt image
// reading off in policy (receipt-status.test.ts covers the image-capable mode).
await writeFile(join(home, 'desktop-policy.json'), JSON.stringify({ receiptLocalOnly: false, features: { receiptVision: false } }));
const executable = join(home, 'agy.mjs');
const marker = join(home, 'unsafe');
const calls = join(home, 'calls');
const ocrPrompt = join(home, 'ocr-prompt.json');
const ocrHold = join(home, 'hold-ocr-response');
let ocrServer;
await writeFile(
  executable,
  `
import fs from 'node:fs';import {createInterface} from 'node:readline';
const args=process.argv.slice(2),marker=${JSON.stringify(marker)},calls=${JSON.stringify(calls)},ocrPrompt=${JSON.stringify(ocrPrompt)},ocrHold=${JSON.stringify(ocrHold)};
if(args[0]==='--version'){console.log('1.2.14');process.exit(0);}
if(args[0]==='models'){console.log('gemini-3.8-flash-medium\\tGemini fixture');process.exit(0);}
const send=x=>console.log(JSON.stringify(x));
send({event:'init',conversation_id:'fixture',init:{cwd:process.cwd(),agent:'step-draft',model:'gemini-3.8-flash-medium',permission_mode:fs.existsSync(marker)?'always-proceed':'strict',tools:['run_command','view_file','finish']}});
createInterface({input:process.stdin}).on('line',line=>{
fs.appendFileSync(calls,'prompt\\n');
const prompt=JSON.parse(line).message.content;
let response='OK';
if(prompt.includes('strict OCR reconciliation')){
 const input=JSON.parse(prompt.split('Input:\\n').at(-1));fs.writeFileSync(ocrPrompt,JSON.stringify(input));
 response=JSON.stringify({decisions:Object.fromEntries(input.fields.map(f=>[f.field,{choice:(f.field==='merchant'?f.candidates.find(c=>c.engine==='easyocr'):f.candidates[0])?.token||'UNMAPPED',reason:'synthetic OCR evidence'}]))});
}
const finish=()=>send({event:'result',result:{status:'SUCCESS',conversation_id:'fixture',num_turns:1,response,usage:{input_tokens:2,output_tokens:1,total_tokens:3}}});
if(prompt.includes('strict OCR reconciliation')&&fs.existsSync(ocrHold)){const wait=setInterval(()=>{if(!fs.existsSync(ocrHold)){clearInterval(wait);finish();}},20);}else finish();
});
`,
);
const env = { ...process.env, STEP_DESKTOP_TEST_HOME: home };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: ['.'], env, timeout: 45000 });
try {
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.getByRole('button', { name: 'ข้าม ตั้งค่าทีหลัง' }).click();
  await page.getByRole('button', { name: 'การตั้งค่า', exact: true }).click();
  await page.getByRole('tab', { name: 'เชื่อมต่อ AI' }).click();
  // Employees find Antigravity among the services, not only in the administrators' form.
  await page.getByRole('radio', { name: /Gemini ผ่าน Antigravity/ }).click();
  await page.getByText('ตัวเลือก Antigravity', { exact: true }).click();
  assert.equal(await page.getByLabel('โมเดล', { exact: true }).inputValue(), 'gemini-3.8-flash-medium');
  assert.equal(await page.getByLabel(/API key/).count(), 0);
  await expect(page.getByRole('button', { name: 'วิธีติดตั้งและลงชื่อเข้าใช้ Antigravity' })).toBeVisible();
  await page.getByRole('button', { name: 'ตั้งค่าขั้นสูงสำหรับผู้ดูแล' }).click();
  await page.getByRole('combobox', { name: /ผู้ให้บริการ/ }).selectOption('antigravity');
  assert.equal(await page.getByRole('combobox', { name: /วิธีเชื่อมต่อ/ }).inputValue(), 'subscription');
  assert.equal(await page.getByLabel('API key', { exact: true }).count(), 0);
  assert.equal(await page.getByLabel(/Google Cloud Project ID/).count(), 0);
  assert.equal(await page.getByLabel('โมเดล Gemini').inputValue(), 'gemini-3.8-flash-medium');
  await expect(page.getByText(/ปิดเครื่องมือของ Antigravity ทั้งหมด/)).toBeVisible();
  // Save this test connection directly so the real one-click UI cannot install/sign in to a provider.
  await page.evaluate(() =>
    window.step.call('connection', { provider: 'antigravity', mode: 'subscription', model: 'gemini-3.8-flash-medium' }),
  );
  const snapshot = await page.evaluate(() => window.step.call('snapshot'));
  const connection = snapshot.connections.find(c => c.provider === 'antigravity');
  assert.ok(connection && !connection.ready && connection.model === 'gemini-3.8-flash-medium');
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, executable);
  await page.evaluate(id => window.step.call('runtime', { id }), connection.id);
  const ready = await page.evaluate(id => window.step.call('connect', { id }), connection.id);
  assert.equal(ready.ready, true);
  assert.equal(ready.signedIn, true);
  assert.equal(ready.models.length, 1);
  assert.equal((await readFile(calls, 'utf8')).trim(), 'prompt');
  await writeFile(marker, '1');
  const stopped = await page.evaluate(id => window.step.call('connect', { id }), connection.id);
  assert.equal(stopped.ready, false);
  assert.equal(stopped.signedIn, undefined);
  assert.match(stopped.note, /ANTIGRAVITY_POLICY_UNCONFIRMED/);
  assert.equal((await readFile(calls, 'utf8')).trim(), 'prompt', 'unsafe init must not transmit another request');
  for (const input of [
    { provider: 'antigravity', mode: 'api', model: 'gemini-test' },
    { provider: 'antigravity', mode: 'subscription', model: 'claude-other' },
    { provider: 'gemini', mode: 'subscription', model: '' },
  ]) {
    const code = await page.evaluate(async input => {
      try {
        await window.step.call('connection', input);
        return 'ALLOWED';
      } catch (error) {
        return error.message;
      }
    }, input);
    assert.match(code, /INVALID_CONNECTION|GEMINI_PERSONAL_DISCONTINUED/);
  }
  // A newly started OCR keeps the receipt page's text mode for Antigravity and automatically requests token mapping.
  await rm(marker);
  assert.equal((await page.evaluate(id => window.step.call('connect', { id }), connection.id)).ready, true);
  // Antigravity takes pictures through its per-request MCP image tool, so a scanned PDF becomes page pictures for it
  // like for the other image-capable connections (no local OCR needed).
  const scan = join(home, 'scanned-tor.pdf');
  await writeFile(scan, blankPdf(2));
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, scan);
  const task = await page.evaluate(connectionId => window.step.call('create', { connectionId }), connection.id);
  const scanned = await page.evaluate(id => window.step.call('attach', { id }), task.id);
  assert.equal(scanned.usable, true, JSON.stringify(scanned));
  assert.equal(scanned.vision, true);
  // A picture picked with the general attach button goes as the picture too, not as local OCR text.
  const photo = join(home, 'photo.png');
  await writeFile(
    photo,
    Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhS0AAAAASUVORK5CYII=', 'base64'),
  );
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, photo);
  const picture = await page.evaluate(id => window.step.call('attach', { id }), task.id);
  assert.equal(picture.usable, true, JSON.stringify(picture));
  assert.equal(picture.vision, true);
  const folder = join(home, 'ocr'),
    python = process.platform === 'win32' ? join(folder, '.venv', 'Scripts', 'python.exe') : join(folder, '.venv', 'bin', 'python');
  await mkdir(dirname(python), { recursive: true });
  await mkdir(join(folder, 'web'), { recursive: true });
  await writeFile(python, 'not executed: the fixture service becomes ready during startup');
  await writeFile(join(folder, 'app.py'), '# synthetic fixture');
  await writeFile(join(folder, 'web', 'receipt-review.js'), '// synthetic fixture');
  const receipt = join(home, 'synthetic-receipt.png');
  await writeFile(
    receipt,
    Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhS0AAAAASUVORK5CYII=', 'base64'),
  );
  const texts = [
    'บิลเงินสด CASH SALE',
    'ผู้ขาย',
    'ร้านอ่านผิด',
    'เล่มที่ BOOK NO. 003',
    'เลขที่ BILL NO. 042',
    'วันที่ DATE',
    '๔ พ.ย. ๒๕๖๙',
    'นามลูกค้า NAME',
    'บริษัท ผู้ซื้อสมมติ จำกัด',
    'รายการ DESCRIPTION',
    'หน่วย UNIT',
    'จำนวนเงิน AMOUNT',
    '1',
    'ค่าเครื่องดื่ม',
    '147.00',
    'รวมเงิน 147.00',
  ];
  let warming = false,
    healthRequests = 0;
  ocrServer = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/api/health') {
      const ready = warming && ++healthRequests >= 2;
      res.statusCode = ready ? 200 : 503;
      return res.end(JSON.stringify({ ok: ready, service: 'STeP Local Thai OCR', crosscheck_installed: true }));
    }
    req.resume();
    req.on('end', () =>
      res.end(
        JSON.stringify({
          ok: true,
          result: {
            text: texts.join('\n'),
            summary: { needs_review: 1 },
            pages: [
              {
                page: 1,
                source: 'ocr',
                lines: texts.map(text => ({
                  text,
                  confidence: 0.98,
                  ...(text === 'ร้านอ่านผิด'
                    ? {
                        crosscheck_candidate: 'ร้านตัวอย่างถูกต้อง',
                        crosscheck_status: 'disagree',
                        crosscheck_confidence: 0.96,
                        needs_review: true,
                      }
                    : {}),
                })),
              },
            ],
          },
        }),
      ),
    );
  });
  await new Promise((resolve, reject) => {
    ocrServer.once('error', reject);
    ocrServer.listen(0, '127.0.0.1', resolve);
  });
  await routeFixtureOcr(app, ocrServer);
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  }, folder);
  const initial = await page.evaluate(connectionId => window.step.call('ocrFolder', { connectionId }), connection.id);
  assert.equal(initial.vision, false);
  assert.equal(initial.textOnly, true);
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    globalThis.receiptDialogs = [];
    dialog.showMessageBox = async (_window, options) => {
      globalThis.receiptDialogs.push(options.title);
      return { response: 1 };
    };
  }, receipt);
  warming = true;
  await page.reload();
  await page.getByRole('button', { name: /ผู้ช่วยเบิกจ่าย/ }).click();
  await page
    .getByText('ตอนนี้ AI ไม่ได้อ่านภาพใบเสร็จ (นโยบายองค์กรหรือ AI ที่เลือกยังไม่รองรับ) AI ช่วยจัดข้อความจาก OCR เข้าฟอร์มเท่านั้น')
    .waitFor();
  await page.getByText('OCR ในเครื่องพร้อมใช้', { exact: false }).waitFor();
  const started = await page.evaluate(connectionId => window.step.call('ocrStart', { connectionId }), connection.id);
  assert.equal(started.textOnly, true);
  assert.equal(started.vision, false);
  await page.getByRole('button', { name: 'เลือกใบเสร็จ' }).click();
  await page.locator('.receipt-all-fields > summary').click();
  await expect(page.getByRole('heading', { name: 'ตรวจ/แก้ข้อมูลที่อ่านได้', exact: true })).toBeVisible();
  await expect(page.getByLabel('ผู้ออกใบเสร็จ / ร้านค้า')).toHaveValue('ร้านตัวอย่างถูกต้อง');
  await expect(page.getByLabel('เลขที่ใบเสร็จ', { exact: true })).toHaveValue('เล่ม 003 เลขที่ 042');
  await expect(page.getByLabel(/^วันที่/)).toHaveValue('04/11/2569');
  await expect(page.getByLabel('รายการค่าใช้จ่าย', { exact: true })).toHaveValue('ค่าเครื่องดื่ม');
  assert.equal(await page.getByLabel(/ตรวจทั้งหมดเทียบกับต้นฉบับแล้ว/).isChecked(), false);
  const prompt = JSON.parse(await readFile(ocrPrompt, 'utf8'));
  assert.ok(prompt.fields.some(field => field.field === 'expenseDescription'));
  assert.doesNotMatch(JSON.stringify(prompt), /data:image|inlineData/);
  const denied = await page.evaluate(
    connectionId =>
      window.step.call('receiptVision', { connectionId }).then(
        () => 'ALLOWED',
        e => String(e),
      ),
    connection.id,
  );
  assert.match(denied, /VISION_DISABLED/);
  assert.deepEqual(await app.evaluate(() => globalThis.receiptDialogs), ['ให้ AI ช่วยกรองผล OCR']);
  // Re-run the OCR text filter on the same receipt, preserving corrections made before and during the read.
  await rm(ocrPrompt);
  await writeFile(ocrHold, 'hold');
  await page.getByLabel('ผู้ออกใบเสร็จ / ร้านค้า').fill('ร้านที่คนแก้แล้ว');
  await page.getByRole('button', { name: 'ให้ AI อ่านใหม่', exact: true }).click();
  await expect
    .poll(async () =>
      readFile(ocrPrompt, 'utf8').then(
        () => true,
        () => false,
      ),
    )
    .toBe(true);
  assert.doesNotMatch(await readFile(ocrPrompt, 'utf8'), /ร้านที่คนแก้แล้ว|data:image|inlineData/);
  await page.getByLabel('รายการค่าใช้จ่าย', { exact: true }).fill('รายการที่คนแก้แล้ว');
  await rm(ocrHold);
  await expect(page.getByRole('button', { name: 'เลือกใบเสร็จ', exact: true })).toBeEnabled();
  await expect(page.getByLabel('ผู้ออกใบเสร็จ / ร้านค้า')).toHaveValue('ร้านที่คนแก้แล้ว');
  await expect(page.getByLabel('รายการค่าใช้จ่าย', { exact: true })).toHaveValue('รายการที่คนแก้แล้ว');
  const disconnected = await page.evaluate(id => window.step.call('disconnect', { id }), connection.id);
  assert.equal(disconnected.ready, false);
  assert.match(disconnected.note, /บัญชี Google ใน Antigravity ยังลงชื่ออยู่/);
  assert.deepEqual(errors, []);
  console.log('Antigravity renderer/IPC/native-stream smoke passed; no live account or quota used.');
} finally {
  await app.close();
  if (ocrServer) await new Promise(resolve => ocrServer.close(resolve));
  assert.equal(dirname(resolve(home)), resolve(tmpdir()));
  assert.ok(home.startsWith(join(resolve(tmpdir()), 'step-antigravity-smoke-')));
  await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
