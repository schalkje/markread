/**
 * Issue #68: Retry did nothing when a file could not be read.
 *
 * Drives the built application (run `npm run build` first):
 *   npx playwright test tests/e2e/issue-68-retry-reading.spec.ts
 *
 * The application gets its own user data folder. Reading a file is made to fail in the main process,
 * as it does on a network drive that is away for a moment.
 */

import { test, expect, ElectronApplication, Page, Locator } from '@playwright/test';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { startApp, stopApp } from './app';

let root: string;
let folder: string;
let electronApp: ElectronApplication;
let page: Page;

const shown = (): Locator => page.locator('.markdown-viewer__buffer--active');
const heading = (): Locator => shown().locator('h1');
const errorScreen = (): Locator => page.locator('.markdown-viewer__error');
const retry = () => page.getByRole('button', { name: 'Retry' }).click();
const inTree = (name: string): Locator => page.locator('.file-tree').getByTitle(path.join(folder, name), { exact: true });

type State = { unreadable: string | null; reads: string[] };

/** From now on this file cannot be read; null for none */
const makeUnreadable = (name: string | null) => electronApp.evaluate((_api, name) => {
  (globalThis as unknown as State).unreadable = name;
}, name);

/** How often reading this file was tried */
const reads = (name: string) => electronApp.evaluate((_api, name) =>
  (globalThis as unknown as State).reads.filter((file) => file.endsWith(name)).length, name);

test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'markread-68-'));
  folder = path.join(root, 'Folder');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'README.md'), '# Readme\n\n[To other](other.md)\n\n[To third](third.md)\n');
  fs.writeFileSync(path.join(folder, 'third.md'), '# Third\n');
  fs.writeFileSync(path.join(folder, 'other.md'), '# Other\n\nunmistakable\n');
  ({ electronApp, page } = await startApp(root));
  await expect(page.locator('.folder-opener__button')).toBeVisible();
  await electronApp.evaluate(({ dialog, ipcMain }, chosen) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog;
    const state = Object.assign(globalThis as unknown as State, { unreadable: null, reads: [] });
    type Handler = (event: unknown, payload: { filePath: string }) => Promise<unknown>;
    const original = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers.get('file:read')!;
    ipcMain.removeHandler('file:read');
    ipcMain.handle('file:read', async (event, payload) => {
      state.reads.push(payload.filePath);
      if (state.unreadable && payload.filePath.endsWith(state.unreadable)) return { success: false, error: 'The drive is away' };
      return original(event, payload);
    });
  }, folder);
  await page.locator('.folder-opener__button').click();
  await expect(heading()).toHaveText('Readme');
});

test.afterEach(async () => {
  await stopApp(electronApp);
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const ways: [string, () => Promise<void>][] = [
  ['from the sidebar', () => inTree('other.md').click()],
  ['from a link, in a new tab', () => shown().getByText('To other').click({ modifiers: ['Control'] })],
  ['from a search', async () => {
    await page.locator('.sidebar').getByText('Search', { exact: true }).click();
    await page.getByPlaceholder(/Search across all files/).fill('unmistakable');
    await page.keyboard.press('Enter');
    await page.locator('.search-results__list').getByText('unmistakable').first().click();
  }],
];
for (const [way, open] of ways) {
  test(`AC1, AC2: Retry reads a file again that was opened ${way}`, async () => {
    await makeUnreadable('other.md');
    await open();
    await expect(errorScreen()).toBeVisible();
    for (let i = 0; i < 2; i++) {
      const before = await reads('other.md');
      await retry();
      await expect.poll(() => reads('other.md')).toBe(before + 1);
      await expect(errorScreen()).toBeVisible();
    }

    await makeUnreadable(null);
    await retry();
    await expect(errorScreen()).toHaveCount(0);
    await expect(heading()).toHaveText('Other');
    await expect(page.locator('.tab--active:not(.tab--home)')).toContainText('other');
  });
}

test('after the error of one file, another one opens, and its own Retry is used', async () => {
  await makeUnreadable('other.md');
  await inTree('other.md').click();
  await expect(errorScreen()).toBeVisible();
  await inTree('README.md').click();
  await expect(errorScreen()).toHaveCount(0);
  await expect(heading()).toHaveText('Readme');

  await makeUnreadable('third.md');
  await shown().getByText('To third').click({ modifiers: ['Control'] });
  await expect(errorScreen()).toBeVisible();
  await makeUnreadable(null);
  await retry();
  await expect(heading()).toHaveText('Third');
});
