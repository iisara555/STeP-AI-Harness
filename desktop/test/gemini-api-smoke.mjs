// Gemini API key from Settings: pressing "connect" must test the key and finish ready or with a clear error, never
// sit untested. Runs the bundled Gemini CLI against a local fake Gemini API; no Google account, key or quota is used.
import { _electron as electron, expect } from '@playwright/test';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { routeFixtureOcr } from './receipt-ocr-fixture.mjs';

let mode = 'quota';
let ocrReady = false;
const chatTurns = [];
const selectionTurns = [];
const DELIVERABLE = 'อ่านร่างนี้ให้หน่อย มีตรงไหนงง ข้อมูลตกหล่น หรือบอกไม่เหมือนกันบ้าง';
const DELIVERABLE_ANSWER = 'ร่างนี้อ่านเข้าใจง่าย และไม่พบข้อมูลที่ขัดกัน';
const cachedPrefixes = new Map();
const cachedRequests = [];
const receiptReply = {
  fields: {
    merchant: { value: 'ร้านตัวอย่าง จำกัด', evidence: 'ร้านตัวอย่าง จำกัด' },
    date: { value: '2 ต.ค. 2569', evidence: 'วันที่ 2 ต.ค. 2569' },
    total: {
      value: '๑๐๗.๐๐',
      evidence: 'ยอดสุทธิ ๑๐๗.๐๐',
      is_handwritten: true,
      confidence: 0.7,
      needs_review: true,
      region: { page: 1, x: 0.5, y: 0.7, width: 0.4, height: 0.15 },
    },
    vat: { value: '7.00', evidence: 'ภาษีมูลค่าเพิ่ม 7.00' },
  },
  buyerTaxId: '',
  merchantAddress: 'ที่อยู่สังเคราะห์สำหรับทดสอบ',
  amountInWords: 'หนึ่งร้อยเจ็ดบาทถ้วน',
  signatures: {
    receiver: {
      status: 'absent',
      evidence: 'ช่องผู้รับเงินว่าง',
      confidence: 0.9,
      region: { page: 1, x: 0.1, y: 0.85, width: 0.5, height: 0.1 },
    },
  },
  documentType: 'cash_bill',
  features: { handwritten: true, receiverSigned: false, itemsListed: true },
  notes: 'ตัวเลขยอดสุทธิจางเล็กน้อย',
  items: [{ description: 'สินค้าสังเคราะห์', quantity: '2', unitPrice: '50.00', amount: '100.00' }],
};
const prompts = [];
let slowTest = false;
const server = createServer((req, res) => {
  let body = '';
  req.on('data', d => (body += d));
  req.on('end', () => {
    if (mode === 'expired') {
      res.writeHead(401, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: { code: 401, message: 'API key expired', status: 'UNAUTHENTICATED' } }));
    }
    if (mode === 'quota') {
      res.writeHead(429, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: { code: 429, message: 'Quota exceeded, limit: 0', status: 'RESOURCE_EXHAUSTED' } }));
    }
    const reply = text => ({
      candidates: [{ content: { parts: [{ text }], role: 'model' }, finishReason: 'STOP', index: 0 }],
      usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 1, totalTokenCount: 6 },
    });
    if (req.url.endsWith('/cachedContents')) {
      const request = JSON.parse(body);
      assert.equal(request.contents, undefined, 'cache creation contains no user/task text');
      assert.equal(request.ttl, '300s');
      const name = 'cachedContents/synthetic' + cachedPrefixes.size;
      cachedPrefixes.set(name, request.systemInstruction);
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ name }));
    }
    if (req.url.includes('streamGenerateContent')) {
      prompts.push(body);
      // The receipt page's vision reading: answer with the JSON the receipt prompt asks for.
      let text = body.includes('You read Thai and English receipts') ? JSON.stringify(receiptReply) : 'OK';
      // A chat question: the first turn asks for the reference tool, the next answers from its result.
      const request = JSON.parse(body);
      if (request.cachedContent) {
        assert.ok(cachedPrefixes.has(request.cachedContent));
        assert.equal(request.systemInstruction, undefined);
        assert.equal(request.tools, undefined);
        cachedRequests.push(request);
      }
      const said = (request.contents || []).map(c => (c.parts || []).map(p => p.text || '').join('')).join('\n');
      // Gemini CLI adds its own user-turn framing around the host's JSON input.
      const selecting = /"sourceTruncated"\s*:\s*(?:true|false)/.test(said);
      if (selecting) {
        selectionTurns.push(request);
        text = JSON.stringify({ skillId: null, reason: 'Gemini conversation fixture' });
      } else if (said.includes(DELIVERABLE)) {
        text = DELIVERABLE_ANSWER;
      } else if (said.includes('ผอ.วิน คือใคร')) {
        chatTurns.push({
          contents: request.contents.length,
          last: request.contents
            .at(-1)
            .parts.map(p => p.text || '')
            .join(''),
        });
        text = said.includes('<tool_results>')
          ? 'ผอ. STeP คือ รศ.ดร.ปิติวัฒน์ วัฒนชัย (จากเอกสาร step-executive-board)'
          : '```step-tool\n{"tool":"reference","input":"step-executive-board"}\n```';
      }
      // The receipt reading answers slowly, so the test can switch pages while it is still running.
      const send = () => {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const data = reply(text);
        if (request.cachedContent) data.usageMetadata.cachedContentTokenCount = 3;
        res.end('data: ' + JSON.stringify(data) + '\r\n\r\n');
      };
      const slow = body.includes('You read Thai and English receipts') || (slowTest && body.includes('Reply with exactly OK'));
      return void (slow ? setTimeout(send, 2500) : send());
    }
    // The CLI's model router asks a small model which model to use before the real request.
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(reply('{"reasoning":"short","model_choice":"flash"}')));
  });
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const ocrServer = createServer((_req, res) => {
  res.writeHead(ocrReady ? 200 : 503).end(JSON.stringify({ ok: ocrReady, service: 'STeP Local Thai OCR' }));
});
ocrServer.listen(0, '127.0.0.1');
await once(ocrServer, 'listening');

const home = await mkdtemp(join(tmpdir(), 'step-gemini-api-'));
await writeFile(join(home, 'desktop-policy.json'), JSON.stringify({ receiptLocalOnly: false }));
const env = {
  ...process.env,
  STEP_DESKTOP_TEST_HOME: home,
  STEP_TEST_GEMINI_BASE_URL: `http://127.0.0.1:${server.address().port}`,
};
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: ['.'], env, timeout: 45000 });
try {
  await routeFixtureOcr(app, ocrServer);
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.getByRole('button', { name: 'ข้าม ตั้งค่าทีหลัง' }).click();
  await page.getByRole('dialog', { name: 'ตั้งค่าเริ่มต้น STeP Desktop' }).waitFor({ state: 'detached' });
  // CI runners may have no OS keychain; this stands in for it so the key can be stored.
  await app.evaluate(({ safeStorage }) => {
    safeStorage.isEncryptionAvailable = () => true;
    safeStorage.getSelectedStorageBackend = () => 'gnome_libsecret';
    safeStorage.encryptString = s => Buffer.from('k' + s);
    safeStorage.decryptString = b => b.toString().slice(1);
  });
  const gemini = async () => (await page.evaluate(() => window.step.call('snapshot'))).connections.filter(c => c.provider === 'gemini');
  const connect = async () => {
    const add = page.getByText('เพิ่มบัญชี AI', { exact: true });
    if ((await add.count()) && !(await page.getByRole('radio', { name: /^Gemini(?! ผ่าน)/ }).isVisible())) await add.click();
    await page.getByRole('radio', { name: /^Gemini(?! ผ่าน)/ }).click();
    await page.getByLabel('Gemini API key').fill('synthetic-gemini-key-for-smoke');
    await page.getByRole('button', { name: 'เชื่อมต่อ Gemini', exact: true }).click();
  };
  await page.keyboard.press('ControlOrMeta+,');
  await page.getByRole('tab', { name: 'เชื่อมต่อ AI' }).click();

  // An exhausted free-tier key ends with a clear quota message instead of an untested connection.
  await connect();
  await expect.poll(async () => (await gemini())[0]?.note || '', { timeout: 60000 }).toContain('PROVIDER_QUOTA');
  assert.equal((await gemini())[0].ready, false);

  // A working key is tested right away and becomes ready. Closing Settings while the test runs keeps it going, and
  // reopening shows it still connecting rather than offering to start again.
  mode = 'ok';
  slowTest = true;
  await connect();
  await page.locator('.ai-connection-status').filter({ hasText: 'กำลังเชื่อมต่อและทดสอบ…' }).waitFor();
  await page.getByRole('button', { name: /ศูนย์รวม Skill/ }).click();
  await page.getByRole('tab', { name: 'เชื่อมต่อ AI' }).waitFor({ state: 'hidden' });
  await page.keyboard.press('ControlOrMeta+,');
  await page.getByRole('tab', { name: 'เชื่อมต่อ AI' }).click();
  await page.locator('.ai-connection-status').filter({ hasText: 'กำลังเชื่อมต่อและทดสอบ…' }).waitFor();
  await expect.poll(async () => (await gemini()).some(c => c.ready), { timeout: 60000 }).toBe(true);
  slowTest = false;
  assert.ok(
    prompts.some(p => p.includes('Reply with exactly OK')),
    'the connection test reached the Gemini API',
  );

  const receiptProfile = (await gemini()).find(connection => connection.ready);
  const receiptModel = receiptProfile.models.find(model => /^gemini-/.test(model.id));
  assert.ok(receiptModel, 'the account exposes a concrete image model');
  await page.evaluate(({ id, model }) => window.step.call('connectionModel', { id, model }), {
    id: receiptProfile.id,
    model: receiptModel.id,
  });

  // Receipt extraction uses native Gemini REST, independently of chat and without a local OCR install.
  // Cancellation sends no image; remembered consent is bound to the account, key, model and policy.
  await page.keyboard.press('Escape');
  const receipt = join(home, 'receipt.png');
  const png = await app.evaluate(({ nativeImage }) =>
    nativeImage
      .createFromBitmap(Buffer.alloc(64 * 64 * 4, 0xff), { width: 64, height: 64 })
      .toPNG()
      .toString('base64'),
  );
  await writeFile(receipt, Buffer.from(png, 'base64'));
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    globalThis.receiptConsents = 0;
    dialog.showMessageBox = async () => (globalThis.receiptConsents++, { response: 1 });
  }, receipt);
  await page.getByRole('button', { name: /ผู้ช่วยเบิกจ่าย/ }).click();
  await expect(page.getByText('AI อ่านภาพได้เมื่อคุณยินยอม ส่งต่อในแชตจะส่งเฉพาะข้อความที่ตรวจแล้ว')).toBeVisible();
  await expect(page.getByRole('button', { name: 'เลือกใบเสร็จ' })).toBeEnabled();
  const beforeReceipt = prompts.length;
  await page.getByRole('button', { name: 'เลือกใบเสร็จ' }).click();
  const consent = page.getByRole('alertdialog', { name: 'ส่งใบเสร็จให้ Google AI (Gemini API)' });
  await consent.waitFor();
  assert.equal(prompts.length, beforeReceipt, 'images wait for consent');
  await expect(consent).toContainText('generativelanguage.googleapis.com');
  await consent.getByRole('button', { name: 'ยกเลิก', exact: true }).click();
  await expect(page.getByRole('button', { name: 'เลือกใบเสร็จ' })).toBeEnabled();
  assert.equal(prompts.length, beforeReceipt, 'cancelled consent sends nothing');
  await page.getByRole('button', { name: 'เลือกใบเสร็จ' }).click();
  await consent.waitFor();
  const ocrProfile = (await gemini()).find(connection => connection.ready);
  const anotherModel = ocrProfile.models.find(model => model.id !== ocrProfile.model && /^gemini-/.test(model.id));
  assert.ok(anotherModel, 'fixture has another valid model');
  await page.evaluate(({ id, model }) => window.step.call('connectionModel', { id, model }), { id: ocrProfile.id, model: anotherModel.id });
  await consent.getByRole('button', { name: 'อนุญาตครั้งนี้', exact: true }).click();
  await expect(page.getByRole('button', { name: 'เลือกใบเสร็จ' })).toBeEnabled();
  assert.equal(prompts.length, beforeReceipt, 'a changed model invalidates the pending consent');
  await page.evaluate(({ id, model }) => window.step.call('connectionModel', { id, model }), ocrProfile);
  await page.getByRole('button', { name: 'เลือกใบเสร็จ' }).click();
  await consent.getByRole('checkbox').check();
  await consent.getByRole('button', { name: 'จำการอนุญาตในโฟลเดอร์นี้', exact: true }).click();
  // Switching to another page while the receipt is read keeps the work: the sidebar shows it running, and the result
  // is there on return.
  await page.getByText('receipt.png', { exact: true }).waitFor();
  await page.getByRole('button', { name: /ศูนย์รวม Skill/ }).click();
  await page.getByLabel('กำลังตรวจใบเสร็จอยู่').waitFor();
  await page.getByRole('button', { name: /ผู้ช่วยเบิกจ่าย/ }).click();
  await page.locator('.receipt-all-fields > summary').click();
  await page.locator('.receipt-guidance > summary').click();
  await expect(page.getByRole('heading', { name: 'ตรวจ/แก้ข้อมูลที่อ่านได้', exact: true })).toBeVisible();
  await expect(page.getByLabel('ยอดรวมที่ชำระ')).toHaveValue('107.00', { timeout: 60000 });
  assert.equal(await page.getByLabel('ผู้ออกใบเสร็จ / ร้านค้า').inputValue(), 'ร้านตัวอย่าง จำกัด');
  await page.getByText('AI ฝากตรวจ: ตัวเลขยอดสุทธิจางเล็กน้อย').waitFor();
  assert.ok((await page.locator('.receipt-field.uncertain').count()) >= 3, 'AI-read fields remain highlighted for source comparison');
  const confirmAll = page.getByLabel(/ตรวจทั้งหมดเทียบกับต้นฉบับแล้ว/);
  assert.equal(await confirmAll.isChecked(), false, 'nothing is confirmed for the person');
  await expect(page.getByLabel('ที่อยู่ผู้รับเงิน / ร้าน', { exact: true })).toHaveValue(receiptReply.merchantAddress);
  await expect(page.getByLabel('จำนวนเงินตัวอักษร', { exact: true })).toHaveValue(receiptReply.amountInWords);
  const signature = page.getByLabel('ลายเซ็นผู้รับเงิน', { exact: true });
  await expect(signature).toHaveValue('absent');
  await signature.focus();
  await page.getByText('ภาพขยายช่อง ลายเซ็นผู้รับเงิน · ตำแหน่งจาก AI โปรดเทียบต้นฉบับ').waitFor();
  await page.getByText('ดูองค์ประกอบพื้นฐานใบเสร็จ', { exact: true }).click();
  await expect(page.getByRole('region', { name: 'องค์ประกอบพื้นฐานใบเสร็จ' })).toContainText('ใบเสร็จยังขาดองค์ประกอบ');
  await page.getByLabel('ยอดรวมที่ชำระ').focus();
  await expect(page.locator('.receipt-preview-frame')).toHaveClass(/field-focused/);
  assert.equal(await page.locator('.receipt-preview').evaluate(image => image.style.width), '250%');
  assert.equal(await page.locator('.receipt-preview').evaluate(image => image.style.transform), 'translate(-50%, -70%)');
  await page.getByText('ภาพขยายช่อง ยอดรวมที่ชำระ · ตำแหน่งจาก AI โปรดเทียบต้นฉบับ').waitFor();
  await expect(page.locator('#rf-total').locator('..')).toHaveClass(/uncertain/);
  // Technical self-reported confidence is retained as raw evidence, outside the minimal employee UI.
  await expect(page.getByText('ความมั่นใจที่ AI รายงาน: 70% · ไม่ใช่ความแม่นยำที่วัด')).toHaveCount(0);
  await page.getByRole('cell', { name: 'สินค้าสังเคราะห์', exact: true }).waitFor();
  assert.equal(await app.evaluate(() => globalThis.receiptConsents), 0, 'Gemini receipt consent stays in the app');
  // The AI's document type and what it saw drive the checklist; the AFP clearing set shows while the category is open.
  assert.equal(await page.getByLabel('ประเภทเอกสาร', { exact: true }).inputValue(), 'cash_bill');
  // The correction appears directly in the minimal review.
  await page.getByRole('region', { name: 'ข้อมูลที่ต้องตรวจ' }).getByText('ยังไม่เห็นลายมือชื่อผู้รับเงิน', { exact: false }).waitFor();
  // Conditional AFP rules remain in the saved draft without crowding the employee page.
  const reviewPath = join(home, 'synthetic-vision-review.json');
  await app.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  }, reviewPath);
  const savedReview = async () => {
    await page.getByRole('button', { name: 'บันทึกผลตรวจเก็บไว้' }).click();
    return await expect
      .poll(async () => {
        try {
          return JSON.parse(await readFile(reviewPath, 'utf8'));
        } catch {
          return null;
        }
      })
      .not.toBeNull()
      .then(async () => JSON.parse(await readFile(reviewPath, 'utf8')));
  };
  const initialReview = await savedReview();
  assert.equal(initialReview.vision_check.fields.total.confidence, 0.7);
  assert.equal(initialReview.vision_check.provenance, 'EXTRACTED_UNVERIFIED');
  assert.ok(
    initialReview.compliance.items.some(item => item.text.includes('ถ้าเบิกหมวด B: ชุดเคลียร์เงิน')),
    'unknown category retains conditional AFP evidence',
  );
  await page.getByText('เพิ่มวัตถุประสงค์หรือแก้หมวด (ถ้าจำเป็น)', { exact: true }).click();
  await page.getByLabel('หมวดที่จะเบิก', { exact: true }).selectOption('other');
  assert.equal(await page.getByText('ชุดเคลียร์เงิน', { exact: false }).count(), 0);
  // Enter in a field moves to the next one; one confirmation then covers every field.
  await page.getByLabel('ภาษีมูลค่าเพิ่ม').press('Enter');
  await expect(page.getByLabel('ยอดรวมที่ชำระ')).toBeFocused();
  await confirmAll.check();
  await signature.selectOption('present');
  assert.equal(await confirmAll.isChecked(), false, 'correcting signature presence revokes the one confirmation');
  await expect(page.getByRole('region', { name: 'องค์ประกอบพื้นฐานใบเสร็จ' })).toContainText('พบองค์ประกอบพื้นฐานครบ');
  await confirmAll.check();
  await expect(page.getByRole('region', { name: 'องค์ประกอบพื้นฐานใบเสร็จ' })).toContainText('ครบองค์ประกอบพื้นฐานที่ตรวจ');
  // The confirmation survives a trip to Settings and back.
  await page
    .getByRole('button', { name: /ตั้งค่า/ })
    .first()
    .click();
  await page.getByRole('button', { name: /ผู้ช่วยเบิกจ่าย/ }).click();
  assert.equal(await confirmAll.isChecked(), true);
  assert.equal(await page.getByLabel('ยอดรวมที่ชำระ').inputValue(), '107.00');
  const ocrUsage = (await savedReview()).vision_check.ocr_usage;
  assert.equal(ocrUsage.requests, 1);
  assert.deepEqual(ocrUsage.tokens, { input: 5, output: 1, total: 6 });
  const visionRequest = prompts.find(p => p.includes('You read Thai and English receipts'));
  assert.ok(visionRequest && /"inlineData"|"inline_data"/.test(visionRequest), 'the receipt went to the model as an image');
  assert.ok(JSON.parse(visionRequest).generationConfig.responseJsonSchema, 'native REST constrains receipt output');
  assert.equal(cachedPrefixes.size, 0, 'receipt images never create an explicit server cache');
  const imageParts = JSON.parse(visionRequest)
    .contents.flatMap(c => c.parts)
    .filter(part => part.inlineData || part.inline_data);
  assert.equal(imageParts.length, 4, 'a full page and three detail crops use the same image consent');
  const sizes = await app.evaluate(
    ({ nativeImage }, data) => data.map(encoded => nativeImage.createFromBuffer(Buffer.from(encoded, 'base64')).getSize()),
    imageParts.map(part => (part.inlineData || part.inline_data).data),
  );
  assert.deepEqual(sizes[0], { width: 64, height: 64 });
  assert.ok(
    sizes.slice(1).every(size => size.width === 64 && size.height < 64),
    'detail images are actual crops, not full-image duplicates',
  );
  assert.ok(visionRequest.includes('detail of page 1') && visionRequest.includes('full page 1'));
  await page.getByLabel('ยอดรวมที่ชำระ').fill('108.00');
  assert.equal(await confirmAll.isChecked(), false, 'editing after final confirmation revokes it');

  // Chat with tools on Gemini: the reference turn and the answer turn share one Gemini CLI conversation, so the second
  // request carries the first exchange plus only the new tool results, not the whole prompt again.
  await page.getByRole('button', { name: 'เริ่มงานใหม่' }).first().click();
  await page.locator('.composer textarea').fill('ผอ.วิน คือใคร');
  await page.keyboard.press('Enter');
  // The usage terms appear on the first send on this computer; wait for them, or for the answer if they do not.
  const terms = page.getByText('ฉันอ่านและรับทราบข้อตกลงการใช้งาน');
  const answer = page.getByText('รศ.ดร.ปิติวัฒน์ วัฒนชัย (จากเอกสาร step-executive-board)');
  await terms.or(answer).first().waitFor({ timeout: 60000 });
  if (await terms.isVisible()) {
    await terms.click();
    await page.getByRole('button', { name: 'รับทราบและส่ง' }).click();
  }
  await page.getByText('รศ.ดร.ปิติวัฒน์ วัฒนชัย (จากเอกสาร step-executive-board)').waitFor({ timeout: 90000 });
  assert.equal(chatTurns.length, 2, JSON.stringify(chatTurns.map(t => t.contents)));
  // A plain organization knowledge question skips the extra Skill selection call.
  assert.equal(selectionTurns.length, 0, 'knowledge questions skip Skill selection');
  assert.equal(chatTurns[0].contents, 1);
  assert.ok(chatTurns[1].contents >= 3, 'the second turn continues the same conversation');
  assert.ok(chatTurns[1].last.includes('<tool_results>') && !chatTurns[1].last.includes('<routing_contract>'), 'only the new part is sent');

  // A request for a deliverable still asks the model to choose a Skill, in a separate request without tools.
  await page.getByRole('button', { name: 'เริ่มงานใหม่' }).first().click();
  await page.locator('.composer textarea').fill(DELIVERABLE);
  await page.keyboard.press('Enter');
  await page.getByText(DELIVERABLE_ANSWER).waitFor({ timeout: 90000 });
  assert.equal(selectionTurns.length, 1, 'a deliverable request still runs Skill selection');
  assert.ok(
    (selectionTurns[0].tools || []).every(tool => !tool.functionDeclarations?.length),
    'selection is a separate tool-free request',
  );

  // PDF receipt reads use the selected snapshot, and never silently omit a fourth page.
  const pdf = join(home, 'synthetic-receipt.pdf');
  const pdfFixture = async count =>
    Buffer.from(
      await app.evaluate(async ({ BrowserWindow }, count) => {
        const fixture = new BrowserWindow({
          show: false,
          webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
        });
        try {
          const html =
            '<style>@page{margin:0}.page{height:200mm;break-after:page}.page:last-child{break-after:auto}</style>' +
            Array.from({ length: count }, (_, i) => `<div class="page">SYNTHETIC RECEIPT PAGE ${i + 1}</div>`).join('');
          await fixture.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
          return (await fixture.webContents.printToPDF({ pageSize: 'A4' })).toString('base64');
        } finally {
          fixture.destroy();
        }
      }, count),
      'base64',
    );
  await writeFile(pdf, await pdfFixture(3));
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, pdf);
  const connectionId = (await gemini()).find(c => c.ready).id;
  await page.evaluate(connectionId => window.step.call('ocrRead', { connectionId }), connectionId);
  await writeFile(pdf, await pdfFixture(4));
  const pdfReading = await page.evaluate(connectionId => window.step.call('receiptVision', { connectionId }), connectionId);
  assert.equal(pdfReading.pagePreviews.length, 3, 'changing a path cannot replace the consented snapshot');
  await page.evaluate(connectionId => window.step.call('ocrRead', { connectionId }), connectionId);
  const beforeLongPdf = prompts.length;
  const tooLong = await page.evaluate(async connectionId => {
    try {
      await window.step.call('receiptVision', { connectionId });
      return 'unexpected success';
    } catch (error) {
      return error.message;
    }
  }, connectionId);
  assert.ok(tooLong.includes('RECEIPT_VISION_PAGE_LIMIT'), tooLong);
  assert.equal(prompts.length, beforeLongPdf, 'incomplete PDF input is rejected before a provider call');
  // Every OCR lifecycle result must retain Gemini's image capability, not just ocrStatus.
  ocrReady = true;
  const started = await page.evaluate(connectionId => window.step.call('ocrStart', { connectionId }), connectionId);
  assert.equal(started.vision, true);
  assert.equal(started.textOnly, false);
  assert.equal(started.installing, false);
  await app.evaluate(({ dialog }) => {
    dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
  });
  const canceled = await page.evaluate(connectionId => window.step.call('ocrFolder', { connectionId }), connectionId);
  assert.equal(canceled.vision, true);
  assert.equal(canceled.textOnly, false);

  // The managed opt-in goes through real routing, IPC and the native HTTP adapter.
  const cacheModel = (await gemini()).find(c => c.id === connectionId).models.find(m => /^gemini-/.test(m.id)).id;
  await writeFile(
    join(home, 'desktop-policy.json'),
    JSON.stringify({ receiptLocalOnly: true, modelLimits: { [cacheModel]: { promptCaching: 'gemini-explicit', maxOutputTokens: 1024 } } }),
  );
  // Wait for this policy version, returning receipts to local mode while enabling ordinary chat caching.
  await expect
    .poll(async () => (await page.evaluate(() => window.step.call('ocrStatus'))).localOnly, {
      timeout: 15000,
    })
    .toBe(true);
  await page.evaluate(({ id, model }) => window.step.call('connectionModel', { id, model }), { id: connectionId, model: cacheModel });
  const cacheCalls = [];
  for (const text of ['แปลเป็นอังกฤษ: วันนี้อากาศดี', 'แปลเป็นอังกฤษ: พรุ่งนี้อากาศดี']) {
    const session = await page.evaluate(connectionId => window.step.call('create', { connectionId }), connectionId);
    await page.evaluate(({ id, text }) => window.step.call('send', { id, text, mode: 'chat', autoImage: false }), { id: session.id, text });
    await expect
      .poll(async () => (await page.evaluate(() => window.step.call('snapshot'))).sessions.find(s => s.id === session.id)?.status, {
        timeout: 30000,
      })
      .toBe('review');
    const completed = (await page.evaluate(() => window.step.call('snapshot'))).sessions.find(s => s.id === session.id);
    const step = completed.runs.at(-1).steps[0];
    assert.equal(step.contextScope, 'text');
    cacheCalls.push(step.providerCalls[0]);
  }
  assert.equal(cachedPrefixes.size, 1, 'separate supplied-text tasks reuse the same governed prefix');
  assert.equal(cachedRequests.length, 2);
  assert.deepEqual(
    cacheCalls.map(c => c.transport.cacheStatus),
    ['created', 'reused'],
  );
  assert.ok(cacheCalls.every(c => c.usage.input === 5 && c.usage.cachedInput === 3 && c.usage.total === 6));

  // A chat that finds the key or sign-in no longer accepted flips the account out of "ready", so
  // Settings and the composer offer the fix instead of a stale ready state that fails every task.
  mode = 'expired';
  const expiredSession = await page.evaluate(connectionId => window.step.call('create', { connectionId }), connectionId);
  await page.evaluate(({ id }) => window.step.call('send', { id, text: 'แปลเป็นอังกฤษ: ขอบคุณ', mode: 'chat', autoImage: false }), {
    id: expiredSession.id,
  });
  await expect.poll(async () => (await gemini()).find(c => c.id === connectionId)?.problem, { timeout: 30000 }).toBe('LOGIN_REQUIRED');
  assert.equal((await gemini()).find(c => c.id === connectionId).ready, false);
  mode = 'ok';
  assert.deepEqual(errors, []);
  console.log(
    'Gemini API key smoke passed: Settings, quota, native receipt images, cancelled/stale consent, retained CLI tool turns and managed native HTTP prefix cache creation/reuse with trace usage.',
  );
} finally {
  await app.close().catch(() => {});
  await new Promise(resolve => ocrServer.close(resolve));
  server.close();
  await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}
