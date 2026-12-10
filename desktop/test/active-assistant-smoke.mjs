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
                  generatedAt: '2026-12-08T01:30:00Z',
                  dateLabel: 'อ. 8 ธ.ค.',
                  headline: 'สรุปเช้าวันนี้ · ประชุมวันนี้ 1 รายการ',
                  meetingsToday: [],
                  unreadImportantEmails: [],
                  dueTasks: [],
                  sourcesUsed: ['calendar'],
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
        case 'activeAssistantDismiss':
          actions.push([method, input]);
          dismissed = true;
          return state();
        default:
          throw new Error(`Unexpected synthetic IPC: ${method}`);
      }
    });
  }, snapshot);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(shortcut).toBeVisible();
  const shortcutBox = await shortcut.locator('.assistant-mascot-rig').boundingBox();
  assert.ok(shortcutBox && shortcutBox.width >= 20 && shortcutBox.height >= 14, 'live mascot rig has visible size');
  await expect(shortcut.locator('svg.assistant-mascot-rig')).toHaveCount(1);
  await expect(shortcut.locator('.assistant-mascot-stage img')).toHaveCount(0);
  assert.equal(await shortcut.evaluate(button => button.previousElementSibling?.textContent?.trim()), 'เริ่มงานใหม่');
  const composer = page.locator('textarea').first();
  await composer.fill('ร่างเดิม');
  await shortcut.click();
  await expect(assistant.getByText('พักอยู่')).toBeVisible();
  // Manual ear-wiggle button is gone; ear animation starts automatically and respects reduced motion.
  await expect(assistant.getByRole('button', { name: 'กระดิกหู' })).toHaveCount(0);
  await expect(assistant.locator('svg.assistant-mascot-rig')).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const body = assistant.locator('[data-part="body"]');
  await expect(body).toHaveAttribute('transform', 'translate(130 199) rotate(0) scale(1 1) translate(-130 -199)');
  await expect(assistant.locator('.assistant-mascot-stage img')).toHaveCount(0);
  await assistant.getByRole('button', { name: 'อนุญาตให้อ่านปฏิทินทุกวัน' }).click();
  await expect(shortcut.locator('.assistant-count-pill')).toHaveText('1');
  await assistant.getByRole('button', { name: 'ตรวจตอนนี้เลย' }).click();
  await expect(assistant.getByText('สรุปเช้าวันนี้ · ประชุมวันนี้ 1 รายการ')).toBeVisible();
  await expect(assistant.getByText('ดูร่างที่เตรียมไว้')).toBeVisible();
  await expect(assistant.getByText('ประชุมสังเคราะห์', { exact: true })).toBeVisible();
  await assistant.getByRole('button', { name: 'ร่างคำขอให้ช่วยต่อ' }).click();
  await expect(composer).toHaveValue(/^ร่างเดิม[\s\S]*ประชุมสังเคราะห์/);
  await shortcut.click();
  await assistant.getByRole('tab', { name: 'งานอัตโนมัติ' }).click();
  await assistant.getByRole('switch', { name: 'คัดกรองอีเมลที่ควรตอบกลับ' }).click();
  await assistant.getByRole('tab', { name: /กล่องงาน/ }).click();
  await assistant.getByRole('button', { name: 'ซ่อน', exact: true }).click();
  await expect(assistant.getByText('ประชุมสังเคราะห์', { exact: false })).toHaveCount(0);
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
  assert.deepEqual(await app.evaluate(() => globalThis.activeAssistantActions), [
    ['activeAssistantSetEnabled', { enabled: true }],
    ['activeAssistantRun'],
    ['activeAssistantSetEnabled', { enabled: true, automations: { 'gmail-triage': false } }],
    ['activeAssistantDismiss', { id: 'a'.repeat(32) }],
    ['activeAssistantSetEnabled', { enabled: false }],
  ]);
  console.log('Active assistant smoke passed: auto-wiggle, badge, runNow, automations, draft, dismiss and pause.');
} finally {
  await app?.close();
  await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
