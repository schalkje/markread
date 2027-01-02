/**
 * Issue #83: zooming goes on from the zoom level that the window has.
 *
 * Drives the built application (run `npm run build` first):
 *   npx playwright test tests/e2e/window-zoom.spec.ts
 */

import { test, expect, ElectronApplication, Page } from '@playwright/test';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { startApp, stopApp } from './app';

let root: string;
let electronApp: ElectronApplication;
let page: Page;

/** The levels of all windows, as each of them says */
const levels = () => electronApp.evaluate(({ BrowserWindow }) =>
  BrowserWindow.getAllWindows().map((window) => Math.round(window.webContents.getZoomFactor() * 100)));

async function press(keys: string, level: number, on = page): Promise<void> {
  await on.keyboard.press(keys);
  await expect.poll(async () => [...new Set(await levels())]).toEqual([level]);
}

async function restart(): Promise<void> {
  await stopApp(electronApp);
  ({ electronApp, page } = await startApp(root));
}

test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'markread-83-'));
  ({ electronApp, page } = await startApp(root));
});

test.afterEach(async () => {
  await stopApp(electronApp);
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test('AC1: zooming goes on from the level of before the restart', async () => {
  expect(await levels()).toEqual([100]);
  await press('Control+Alt+=', 110);
  await press('Control+Alt+=', 120);

  await restart();
  expect(await levels()).toEqual([120]);
  await press('Control+Alt+=', 130);

  await restart();
  await press('Control+Alt+-', 120);
  await press('Control+Alt+0', 100);

  await restart();
  expect(await levels()).toEqual([100]);
});

test('AC2: zooming in a second window goes on from the level that both have', async () => {
  await press('Control+Alt+=', 110);
  await press('Control+Alt+=', 120);

  const opened = electronApp.waitForEvent('window');
  await page.evaluate(() => window.electronAPI.window.createNew({}));
  const second = await opened;
  await expect(second.getByRole('heading', { name: 'Welcome to MarkRead' })).toBeVisible();
  expect(await levels()).toEqual([120, 120]);

  await press('Control+Alt+=', 130, second);
  await press('Control+Alt+=', 140);
});
