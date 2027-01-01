/**
 * Issue #43: a folder that fails to load, but stays open because a document of it was opened in
 * the meantime, left the sidebar without an active folder.
 *
 * Drives the built application (run `npm run build` first):
 *   npx playwright test tests/e2e/issue-43-active-folder.spec.ts
 *
 * The application gets its own user data folder. The system dialog and the slow disk are stubs.
 */

import { test, expect, _electron as electron, ElectronApplication, Page, Locator } from '@playwright/test';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';

let root: string;
let electronApp: ElectronApplication;
let page: Page;

const heading = (): Locator => page.locator('.markdown-viewer__buffer--active h1');
const folderName = (): Locator => page.locator('.folder-switcher__name');
const inTree = (file: string): Locator => page.locator('.file-tree').getByTitle(file, { exact: true });

/** Make a folder with two documents, and choose it in the dialog from now on */
async function chooseNext(name: string): Promise<string> {
  const folder = path.join(root, name);
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'README.md'), `# Readme of ${name}\n`);
  fs.writeFileSync(path.join(folder, 'other.md'), `# Other of ${name}\n`);
  // Playwright can lose its connection to the main process while the application starts
  await expect(() => electronApp.evaluate(({ dialog }, chosen) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog;
  }, folder)).toPass({ timeout: 10000 });
  return folder;
}

/** Looking for the first document of a folder (`maxDepth` 5) waits, and then fails; its tree loads as usual */
async function makeOpeningFail(): Promise<void> {
  await electronApp.evaluate(({ ipcMain }) => {
    type Handler = (event: unknown, payload: { maxDepth?: number }) => Promise<unknown>;
    const original = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers.get('file:getFolderTree')!;
    ipcMain.removeHandler('file:getFolderTree');
    ipcMain.handle('file:getFolderTree', async (event, payload) => {
      if (payload.maxDepth !== 5) return original(event, payload);
      await new Promise<void>((resolve) => { (globalThis as unknown as { failNow: () => void }).failNow = resolve; });
      return { success: false, error: 'EBUSY' };
    });
  });
}

/** Open a document from the tree of a folder that is still loading, go to Home, and let loading fail */
async function openDocumentAndFail(folder: string): Promise<void> {
  await inTree(path.join(folder, 'other.md')).click();
  await expect(heading()).toHaveText(`Other of ${path.basename(folder)}`);
  await page.locator('.tab--home').click();
  await expect(page.locator('.folder-opener__button')).toBeVisible();
  await electronApp.evaluate(() => (globalThis as unknown as { failNow: () => void }).failNow());
  await expect(page.locator('.toast--error')).toContainText('EBUSY');
}

test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'markread-43-'));
  electronApp = await electron.launch({
    args: [path.join(__dirname, '../../out/main/index.js'), `--user-data-dir=${path.join(root, 'user-data')}`],
    timeout: 60000,
  });
  page = await electronApp.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator('.folder-opener__button')).toBeVisible();
});

test.afterEach(async () => {
  await electronApp?.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test('AC1: a folder that stays open after a failure is active when no folder was', async () => {
  const folder = await chooseNext('Folder A');
  await makeOpeningFail();
  await page.locator('.folder-opener__button').click();
  await openDocumentAndFail(folder);

  await expect(folderName()).toContainText('Folder A');
  await expect(inTree(path.join(folder, 'README.md'))).toBeVisible();
});

test('AC2: the folder that was active before is active again', async () => {
  const before = await chooseNext('Folder A');
  await page.locator('.folder-opener__button').click();
  await expect(heading()).toHaveText('Readme of Folder A');
  await page.locator('.tab--home').click();

  const folder = await chooseNext('Folder B');
  await makeOpeningFail();
  await page.locator('.folder-opener__button').click();
  await openDocumentAndFail(folder);

  await expect(folderName()).toContainText('Folder A');
  await expect(inTree(path.join(before, 'README.md'))).toBeVisible();
});
