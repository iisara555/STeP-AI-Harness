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
  const assistant = page.getByRole('region', { name: 'ผู้ช่วยของฉัน' });
  assert.equal(await page.evaluate(() => window.step.call('activeAssistantState')), null);
  await expect(assistant).toHaveCount(0);
  const snapshot = await page.evaluate(() => window.step.call('snapshot'));
  await app.evaluate(({ ipcMain }, snapshot) => {
    let enabled = false;
    let dismissed = false;
    const actions = [];
    globalThis.activeAssistantActions = actions;
    const state = () => ({
      available: true,
      enabled,
      lastCheck: enabled ? { at: '2026-12-06T01:30:00Z', outcome: 'complete' } : null,
      suggestions:
        enabled && !dismissed
          ? [
              {
                id: 'a'.repeat(32),
                kind: 'invitation',
                events: [{ title: 'ประชุมสังเคราะห์', start: '2026-12-07T02:00:00Z', end: '2026-12-07T02:30:00Z', allDay: false }],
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
  await expect(assistant.getByText('พักอยู่')).toBeVisible();
  await assistant.getByRole('button', { name: 'อนุญาตให้อ่านปฏิทินทุกวัน' }).click();
  await expect(assistant.getByText('ประชุมสังเคราะห์', { exact: false })).toBeVisible();
  const composer = page.locator('textarea').first();
  await composer.fill('ร่างเดิม');
  await assistant.getByRole('button', { name: 'ร่างคำขอให้ช่วยต่อ' }).click();
  await expect(composer).toHaveValue(/^ร่างเดิม[\s\S]*ประชุมสังเคราะห์/);
  await assistant.getByRole('button', { name: 'ซ่อน', exact: true }).click();
  await expect(assistant.getByText('ประชุมสังเคราะห์', { exact: false })).toHaveCount(0);
  await assistant.getByRole('button', { name: 'พักการตรวจปฏิทิน' }).click();
  await expect(assistant.getByText('พักอยู่')).toBeVisible();
  assert.deepEqual(await app.evaluate(() => globalThis.activeAssistantActions), [
    ['activeAssistantSetEnabled', { enabled: true }],
    ['activeAssistantDismiss', { id: 'a'.repeat(32) }],
    ['activeAssistantSetEnabled', { enabled: false }],
  ]);
  console.log('Active assistant smoke passed: default off, opt-in, draft, dismiss and pause.');
} finally {
  await app?.close();
  await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
