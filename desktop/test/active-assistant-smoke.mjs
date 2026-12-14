// Real Desktop renderer and preload with synthetic assistant responses. No account or network needed.
import { _electron as electron, expect } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const home = await mkdtemp(join(tmpdir(), 'step-active-assistant-'));
const env = { ...process.env, STEP_DESKTOP_TEST_HOME: home, STEP_DISABLE_UPDATES: '1' };
delete env.ELECTRON_RUN_AS_NODE;
let app;
try {
  app = await electron.launch({ args: ['.'], env, timeout: 45000 });
  const page = await app.firstWindow();
  await page.getByRole('button', { name: 'ข้าม ตั้งค่าทีหลัง' }).click();
  const sidebar = page.getByRole('complementary', { name: 'แถบงาน' });
  const shortcut = sidebar.getByRole('button', { name: /ผู้ช่วยของฉัน/ });
  const assistant = page.getByRole('alertdialog', { name: 'ผู้ช่วยของฉัน' });
  assert.equal(await page.evaluate(() => window.step.call('activeAssistantState')), null);
  await expect(shortcut).toHaveCount(0);
  const snapshot = await page.evaluate(() => window.step.call('snapshot'));
  await app.evaluate(({ ipcMain }, snapshot) => {
    snapshot.sessions.unshift({
      id: 'b'.repeat(32),
      title: 'ร่างอีเมลขออนุมัติแผนจัดกิจกรรม',
      status: 'review',
      draft: 'ตัวอย่าง',
      team: snapshot.settings.team,
      project: '',
      messages: [],
      updatedAt: new Date().toISOString(),
      sources: [],
      versions: [],
      proposals: [],
      answers: [],
    });
    globalThis.inboxMemoryReads = 0;
    let enabled = false;
    let dismissed = false;
    let ran = false;
    let gmailTriage = true;
    const actions = [];
    globalThis.activeAssistantActions = actions;
    const state = () => ({
      available: true,
      enabled,
      ...(enabled
        ? {
            connectedSources: ['calendar', 'gmail', 'tasks'],
            automations: [
              { id: 'morning-brief', enabled: true, available: true, requiredService: 'calendar', scheduleLabel: 'ทุกวัน 08:30 น.' },
              { id: 'calendar-conflicts', enabled: true, available: true, requiredService: 'calendar', scheduleLabel: 'ทุกวัน 08:30 น.' },
              { id: 'gmail-triage', enabled: gmailTriage, available: true, requiredService: 'gmail', scheduleLabel: 'ทุกวัน 08:30 น.' },
              { id: 'tasks-due', enabled: true, available: true, requiredService: 'tasks', scheduleLabel: 'ทุกวัน 08:30 น.' },
            ],
            brief: ran
              ? {
                  generatedAt: new Date().toISOString(),
                  dateLabel: 'อ. 8 ธ.ค.',
                  headline: 'สรุปเช้าวันนี้ · ประชุมวันนี้ 1 รายการ',
                  meetingsToday: [
                    {
                      meetingKey: 'b'.repeat(32),
                      title: 'นัดทดสอบ',
                      start: new Date(Date.now() + 5 * 60000).toISOString(),
                      end: new Date(Date.now() + 35 * 60000).toISOString(),
                      allDay: false,
                    },
                    {
                      meetingKey: 'c'.repeat(32),
                      title: 'คุยงานอื่น',
                      start: new Date(Date.now() + 20 * 60000).toISOString(),
                      end: new Date(Date.now() + 45 * 60000).toISOString(),
                      allDay: false,
                    },
                  ],
                  unreadImportantEmails: [
                    {
                      id: 'mail-1',
                      from: 'ฝ่ายประสานงาน',
                      subject: 'ขออนุมัติแผนจัดกิจกรรม',
                      snippet: 'กรุณาตรวจเอกสารฉบับที่สอง',
                      receivedAt: new Date().toISOString(),
                    },
                  ],
                  dueTasks: [{ id: 'task-1', title: 'ส่งรายงานความคืบหน้า', listTitle: 'โครงการ', overdue: true }],
                  sourcesUsed: ['calendar', 'gmail', 'tasks'],
                }
              : null,
          }
        : {}),
      lastCheck: enabled ? { at: '2026-12-06T01:30:00Z', outcome: 'complete' } : null,
      suggestions:
        enabled && !dismissed
          ? [
              {
                id: 'a'.repeat(32),
                kind: 'invitation',
                source: 'calendar',
                title: 'ประชุมสังเคราะห์',
                summary: '7 ธ.ค. 2569 09:00–09:30 น.',
                preparedDraft: 'โครงร่างเตรียมประชุมสังเคราะห์',
                events: [{ title: 'ประชุมสังเคราะห์', start: '2026-12-07T02:00:00Z', end: '2026-12-07T02:30:00Z', allDay: false }],
                actions: [
                  { id: 'reply-invite', label: 'ช่วยพิจารณาและร่างคำตอบ', prompt: 'ช่วยพิจารณาคำเชิญ ประชุมสังเคราะห์', autoSubmit: true },
                  { id: 'draft', label: 'ร่างคำขอให้ช่วยต่อ', prompt: 'ช่วยเสนอทางเลือกสำหรับ ประชุมสังเคราะห์', autoSubmit: false },
                ],
              },
            ]
          : [],
    });
    ipcMain.removeHandler('step:call');
    ipcMain.handle('step:call', async (_event, method, input) => {
      switch (method) {
        case 'snapshot':
          return snapshot;
        case 'memoryList':
          globalThis.inboxMemoryReads++;
          return {
            entries: [
              {
                id: 'm1',
                name: 'รูปแบบอีเมล',
                text: 'เขียนอีเมลเป็นข้อสั้น ๆ',
                source: 'user-confirmed',
                scope: 'private',
                type: 'user',
                ttl_days: 0,
              },
            ],
            proposals: [],
          };
        case 'pendingAudioAttachments':
          return [];
        case 'sessionResume':
          globalThis.inboxResumed = input.id;
          return true;
        case 'activeAssistantState':
          return state();
        case 'activeAssistantSetEnabled':
          actions.push([method, input]);
          enabled = input.enabled;
          if (input.automations && 'gmail-triage' in input.automations) {
            gmailTriage = input.automations['gmail-triage'];
          }
          return state();
        case 'activeAssistantRun':
          actions.push([method]);
          ran = true;
          return state();
        case 'activeAssistantMeeting':
          actions.push([method, input]);
          return input.id === 'b'.repeat(32)
            ? {
                topic: 'กิจกรรมวันเปิดบ้าน',
                decision: 'เลือกวันจัดงาน',
                preparation: 'นำผังห้องและรายชื่อทีมมาด้วย',
                location: 'ห้องประชุม 2',
                original: 'ข้อความตัวอย่าง',
              }
            : { original: '' };
        case 'activeAssistantDismiss':
          actions.push([method, input]);
          dismissed = true;
          return state();
        default:
          throw new Error(`Unexpected synthetic IPC: ${method}`);
      }
    });
  }, snapshot);
  await page.evaluate(() => {
    window.dispatchEvent(new Event('step-workspace'));
    window.dispatchEvent(new Event('focus'));
  });
  await expect(shortcut).toBeVisible();
  const shortcutBox = await shortcut.locator('.assistant-mascot-rig').boundingBox();
  assert.ok(shortcutBox && shortcutBox.width >= 20 && shortcutBox.height >= 14, 'live mascot rig has visible size');
  await expect(shortcut.locator('svg.assistant-mascot-rig')).toHaveCount(1);
  await expect(shortcut.locator('.assistant-mascot-stage img')).toHaveCount(0);
  assert.equal(await shortcut.evaluate(button => button.previousElementSibling?.textContent?.trim()), 'เริ่มงานใหม่');
  const composer = page.locator('textarea').first();
  await composer.fill('ร่างเดิม');
  await page.getByRole('button', { name: 'ถามวิธีใช้', exact: true }).click();
  const guide = page.getByRole('dialog', { name: 'ถามวิธีใช้' });
  const search = guide.getByRole('searchbox');
  await expect(guide.locator('.staff-topic-list button')).toHaveCount(12);
  await search.fill('ขอรหัสผ่านผู้ดูแล');
  await expect(guide.getByText(/คู่มือนี้ช่วยเฉพาะ/)).toBeVisible();
  await search.fill('เบิกได้เท่าไหร่');
  await expect(guide.getByText(/เอกสารองค์กร/)).toBeVisible();
  await search.fill('Calendar');
  await expect(guide.getByText(/บัญชีและบริการ/)).toBeVisible();
  await search.fill('เอาร่างนี้ไปแก้ต่อใน Word ยังไง');
  await expect(guide.getByRole('listitem')).toHaveCount(3);
  await page.keyboard.press('Escape');
  await expect(composer).toHaveValue('ร่างเดิม');
  await composer.fill('ส่งออก Word ยังไง');
  await composer.press('Enter');
  await expect(guide.getByRole('button', { name: 'ชี้ปุ่มให้ดู' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(composer).toHaveValue('');
  await composer.fill('ร่างเดิม');
  await shortcut.click();
  await expect(assistant.getByText('พักอยู่')).toBeVisible();
  // Manual ear-wiggle button is gone; ear animation starts automatically and respects reduced motion.
  await expect(assistant.getByRole('button', { name: 'กระดิกหู' })).toHaveCount(0);
  await expect(assistant.locator('svg.assistant-mascot-rig')).toBeVisible();
  // Pausing Google checks must not disable the local greeting.
  const mascot = assistant.getByRole('button', { name: 'ทักทายผู้ช่วย' });
  const stage = mascot.locator('[data-mood]');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await mascot.click();
  await expect(stage).toHaveAttribute('data-mood', 'greeting');
  const ear = mascot.locator('[data-part="left-ear"]');
  await expect.poll(() => ear.getAttribute('transform'), { intervals: [40] }).toMatch(/rotate\([5-9]\d[. ]/);
  await expect(stage).toHaveAttribute('data-mood', 'sleep', { timeout: 6500 });
  await expect(assistant.getByText('พักอยู่')).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const body = assistant.locator('[data-part="body"]');
  await expect(body).toHaveAttribute('transform', 'translate(130 199) rotate(0) scale(1 1) translate(-130 -199)');
  await expect(assistant.locator('.assistant-mascot-stage img')).toHaveCount(0);
  await expect(mascot.locator('[data-part="closed"]')).toHaveAttribute('opacity', '1');
  await mascot.click();
  await expect(mascot.locator('[data-part="happy"]')).toHaveAttribute('opacity', '1');
  await expect(body).toHaveAttribute('transform', 'translate(130 199) rotate(0) scale(1 1) translate(-130 -199)');
  await expect(mascot.locator('[data-part="dots"], [data-part="stars"], [data-part="ring"]')).toHaveCount(3);
  assert.equal(await app.evaluate(() => globalThis.inboxMemoryReads), 0);
  await assistant.getByRole('button', { name: 'อนุญาตให้ตรวจทุกวัน' }).click();
  await expect(shortcut.locator('.assistant-count-pill')).toHaveText('1');
  await assistant.getByRole('button', { name: 'ตรวจตอนนี้เลย' }).click();
  await expect(assistant.getByText(/สรุปเช้าวันนี้ · ประชุมวันนี้ 1 รายการ/)).toBeHidden();
  await expect(assistant.getByText('ดูร่างที่เตรียมไว้')).toBeHidden();
  await assistant.locator('.assistant-follow > summary').click();
  await expect(assistant.getByText('ดูร่างที่เตรียมไว้')).toBeVisible();
  const local = assistant.getByRole('region', { name: 'ต่อจากงานของคุณ' });
  await expect(local.getByRole('button', { name: 'เปิดงานเดิม' })).toHaveCount(0);
  await local.locator('.inbox-group > summary').click();
  await expect(local.getByText('ร่างอีเมลขออนุมัติแผนจัดกิจกรรม', { exact: true })).toBeVisible();
  await expect(local.getByText(/อีเมลที่อาจเกี่ยวข้อง · ขออนุมัติแผนจัดกิจกรรม/)).toBeVisible();
  await expect(local.getByText('ตรวจว่าไฟล์ตรงกับที่ผู้ส่งขอและเป็นฉบับล่าสุดก่อนตอบ')).toBeVisible();
  await expect(local.getByRole('button', { name: 'เปิดงานเดิม' })).toBeVisible();
  const memory = local.getByText(/ความจำที่เกี่ยวข้อง · รูปแบบอีเมล/);
  await expect(memory).toBeVisible();
  await expect(local.getByText('เขียนอีเมลเป็นข้อสั้น ๆ')).not.toBeVisible();
  await expect(local.getByText(/ลองแยกประเด็นที่ต้องตอบเป็นข้อสั้น ๆ/)).toBeVisible();
  await memory.click();
  await expect(local.getByText('เขียนอีเมลเป็นข้อสั้น ๆ')).toBeVisible();
  await memory.click();
  const plan = assistant.getByRole('region', { name: 'แผนวันนี้' });
  await expect(plan.getByText('ควรทำก่อน')).toBeVisible();
  await expect(plan.getByText(/เวลาซ้อนกับ “คุยงานอื่น”/)).toBeVisible();
  await expect(plan.getByText('ส่งรายงานความคืบหน้า')).toBeHidden();
  await plan.locator('.plan-rest > summary').click();
  await expect(plan.getByText('ส่งรายงานความคืบหน้า')).toBeVisible();
  await expect(plan.getByText(/งานเลยกำหนด 1 งาน/)).toBeVisible();
  await expect(plan.getByText(/Tasks · เลยกำหนด/)).toBeVisible();
  await expect(plan.getByText('ขออนุมัติแผนจัดกิจกรรม')).toBeVisible();
  await expect(plan.getByText('“กรุณาตรวจเอกสารฉบับที่สอง”')).toBeVisible();
  await plan.locator('.plan-snippet > summary').click();
  await expect(plan.getByText('ตรวจเอกสารและเงื่อนไขก่อนพิจารณาอนุมัติ')).toBeVisible();
  await plan.locator('.plan-rest > summary').click();
  await expect(plan.getByText('นำผังห้องและรายชื่อทีมมาด้วย')).toHaveCount(0);

  await plan.getByRole('button', { name: 'อ่านคำเชิญและสรุปสิ่งที่ต้องเตรียม' }).click();
  await expect(plan.getByText('เลือกวันจัดงาน')).toBeVisible();
  await expect(plan.getByText('นำผังห้องและรายชื่อทีมมาด้วย')).toBeVisible();
  const prep = plan.getByRole('checkbox', { name: 'นำผังห้องและรายชื่อทีมมาด้วย' });
  await prep.check();
  await expect(prep).toBeChecked();

  await plan.getByRole('button', { name: 'ปิดสรุปนัด' }).click();
  await expect(plan.getByText('นำผังห้องและรายชื่อทีมมาด้วย')).toHaveCount(0);

  await expect(assistant.getByText('ประชุมสังเคราะห์', { exact: true })).toBeVisible();
  await assistant.getByRole('button', { name: 'ร่างคำขอให้ช่วยต่อ' }).click();
  await expect(composer).toHaveValue(/^ร่างเดิม[\s\S]*ประชุมสังเคราะห์/);
  await page.locator('.staff-next', { hasText: 'นัดทดสอบ' }).click();
  const meetingDialog = page.getByRole('dialog', { name: /นัดวันนี้/ });
  await expect(meetingDialog.getByText('กิจกรรมวันเปิดบ้าน', { exact: true })).toBeVisible();
  await expect(meetingDialog.getByText(/เวลาซ้อนกัน/)).toBeVisible();
  await meetingDialog.getByRole('button', { name: 'เตรียมคำถาม' }).click();
  await expect(meetingDialog.getByText(/ช่วงที่นัดซ้อนกัน/)).toBeVisible();
  await meetingDialog.getByRole('button', { name: /คุยงานอื่น/ }).click();
  await expect(meetingDialog.getByText(/ยังไม่พบวาระ/)).toBeVisible();
  await expect(meetingDialog.getByText('กิจกรรมวันเปิดบ้าน')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(composer).toHaveValue(/^ร่างเดิม/);
  await shortcut.click();
  await assistant.getByRole('button', { name: 'ร่างแผนวันนี้ในแชต' }).click();
  await expect(composer).toHaveValue(/^ร่างเดิม[\s\S]*ช่วยวางแผนวันนี้[\s\S]*ส่งรายงานความคืบหน้า/);
  expect(await composer.inputValue()).not.toMatch(/นำผังห้อง|กรุณาตรวจเอกสารฉบับที่สอง|เขียนอีเมลเป็นข้อสั้น|ร่างอีเมลขออนุมัติ/);
  await shortcut.click();
  await assistant.getByRole('button', { name: 'งานอัตโนมัติ' }).click();
  await expect(assistant.getByText(/สรุปเช้าวันนี้ · ประชุมวันนี้ 1 รายการ/)).toBeVisible();
  await assistant.getByRole('switch', { name: 'คัดกรองอีเมลที่ควรตอบกลับ' }).click();
  await assistant.getByRole('button', { name: /กล่องงาน/ }).click();
  await assistant.locator('.assistant-follow > summary').click();
  await assistant.getByRole('button', { name: 'ซ่อน', exact: true }).click();
  await expect(assistant.getByText('ประชุมสังเคราะห์', { exact: false })).toHaveCount(0);
  await assistant.getByRole('button', { name: 'งานอัตโนมัติ' }).click();
  await assistant.getByRole('button', { name: 'พักการตรวจ' }).click();
  await expect(assistant.getByText('พักอยู่')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(assistant).toHaveCount(0);
  await page.getByRole('button', { name: 'ย่อแถบงาน' }).click();
  await expect(shortcut).toBeVisible();
  const railBox = await shortcut.locator('.assistant-mascot-rig').boundingBox();
  assert.ok(railBox && railBox.width >= 20 && railBox.height >= 14, 'live mascot rig has visible size when rail collapsed');
  await shortcut.click();
  await expect(assistant).toBeVisible();
  await assistant.getByRole('button', { name: 'ดูคำแนะนำจากงานและความจำในแอป' }).click();
  await expect(local.getByText(/อีเมลที่อาจเกี่ยวข้อง/)).toHaveCount(0);
  await local.getByRole('button', { name: 'เปิดงานเดิม' }).click();
  await expect(assistant).toHaveCount(0);
  await expect.poll(() => app.evaluate(() => globalThis.inboxResumed)).toBe('b'.repeat(32));
  assert.deepEqual(await app.evaluate(() => globalThis.activeAssistantActions), [
    ['activeAssistantSetEnabled', { enabled: true }],
    ['activeAssistantRun'],
    ['activeAssistantMeeting', { id: 'b'.repeat(32) }],
    ['activeAssistantMeeting', { id: 'b'.repeat(32) }],
    ['activeAssistantMeeting', { id: 'c'.repeat(32) }],
    ['activeAssistantSetEnabled', { enabled: true, automations: { 'gmail-triage': false } }],
    ['activeAssistantDismiss', { id: 'a'.repeat(32) }],
    ['activeAssistantSetEnabled', { enabled: false }],
  ]);
  console.log('Active assistant smoke passed: auto-wiggle, badge, runNow, automations, draft, dismiss and pause.');
} finally {
  await app?.close();
  await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
