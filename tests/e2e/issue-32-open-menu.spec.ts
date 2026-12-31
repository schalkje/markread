/**
 * Issue #32: Open Folder and Open File in the File menu did nothing unless Home was showing.
 *
 * Drives the built application (run `npm run build` first):
 *   npx playwright test tests/e2e/issue-32-open-menu.spec.ts
 * Set EVIDENCE=1 to write a screenshot to docs/evidence/32/.
 *
 * The application gets its own user data folder, so the test never touches the
 * settings of an installed MarkRead. The system dialog is replaced by a stub.
 */

import { test, expect, _electron as electron, ElectronApplication, Page, Locator } from '@playwright/test';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';

const EVIDENCE_DIR = path.join(__dirname, '../../docs/evidence/32');

let root: string;
let folderA: string;
let folderB: string;
let looseFile: string;
let electronApp: ElectronApplication;
let page: Page;

function write(file: string, content: string): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

/** What the system dialog returns from now on; null is a cancelled dialog */
async function dialogReturns(chosen: string | null): Promise<void> {
  // Playwright can lose its connection to the main process while the application starts
  await expect(() => electronApp.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = (async () => {
      const g = globalThis as unknown as { dialogsShown?: number };
      g.dialogsShown = (g.dialogsShown ?? 0) + 1;
      return { canceled: p === null, filePaths: p === null ? [] : [p] };
    }) as typeof dialog.showOpenDialog;
  }, chosen)).toPass({ timeout: 10000 });
}

const dialogsShown = () =>
  electronApp.evaluate(() => (globalThis as unknown as { dialogsShown?: number }).dialogsShown ?? 0);

const tabs = (): Locator => page.locator('.tab-bar__tabs .tab:not(.tab--home)');
const activeTab = (): Locator => page.locator('.tab-bar__tabs .tab--active:not(.tab--home)');
const heading = (): Locator => page.locator('.markdown-viewer__buffer--active h1');
const folderName = (): Locator => page.locator('.folder-switcher__name');

async function fileMenu(item: 'Open File' | 'Open Folder'): Promise<void> {
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.locator('.title-bar__dropdown').getByText(item, { exact: true }).click();
}

async function openFolderNames(): Promise<string[]> {
  await page.locator('.folder-switcher__button').click();
  const names = await page.locator('[data-testid^="folder-item-folder-"] .folder-switcher__item-name').allInnerTexts();
  await page.locator('.folder-switcher__button').click();
  return names;
}

test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'markread-32-'));
  folderA = path.join(root, 'Folder A');
  folderB = path.join(root, 'Folder B');
  write(path.join(folderA, 'README.md'), '# Readme A\n');
  write(path.join(folderB, 'README.md'), '# Readme B\n');
  write(path.join(folderB, 'other.md'), '# Other B\n');
  looseFile = write(path.join(root, 'loose', 'single.md'), '# Single\n');

  electronApp = await electron.launch({
    args: [path.join(__dirname, '../../out/main/index.js'), `--user-data-dir=${path.join(root, 'user-data')}`],
    timeout: 60000,
  });
  page = await electronApp.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.setViewportSize({ width: 1280, height: 800 });

  // Start with a document showing, which is where the menu did nothing
  await expect(page.locator('.folder-opener__button')).toBeVisible();
  await dialogReturns(folderA);
  await page.locator('.folder-opener__button').click();
  await expect(heading()).toHaveText('Readme A');
  await expect(page.locator('.folder-opener__button')).toHaveCount(0);
});

test.afterEach(async () => {
  await electronApp?.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

async function expectFolderBOpen(): Promise<void> {
  await expect(folderName()).toContainText('Folder B');
  await expect(heading()).toHaveText('Readme B');
  await expect(page.locator('.file-tree').getByTitle(path.join(folderB, 'other.md'), { exact: true })).toBeVisible();
  await expect(tabs()).toHaveCount(2);
}

async function expectLooseFileOpen(): Promise<void> {
  await expect(heading()).toHaveText('Single');
  await expect(tabs()).toHaveCount(2);
  await expect(activeTab()).toContainText('single');
  await expect(folderName()).toContainText('Direct File');
}

test('AC1: File > Open Folder opens a folder while a document is showing', async () => {
  await dialogReturns(folderB);
  await fileMenu('Open Folder');
  await expectFolderBOpen();
  if (process.env.EVIDENCE) {
    fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
    await page.screenshot({ path: path.join(EVIDENCE_DIR, 'opened-folder-from-menu.png') });
  }
});

test('AC2: File > Open File opens one new, active tab while a folder is active', async () => {
  await dialogReturns(looseFile);
  await fileMenu('Open File');
  await expectLooseFileOpen();
});

test('AC3: the shortcuts open a folder and a file', async () => {
  await dialogReturns(looseFile);
  await page.keyboard.press('Control+o');
  await expectLooseFileOpen();

  await dialogReturns(folderB);
  await page.keyboard.press('Control+Shift+O');
  await expect(folderName()).toContainText('Folder B');
  await expect(heading()).toHaveText('Readme B');
  await expect(tabs()).toHaveCount(3);
  expect(await dialogsShown()).toBe(3); // folder A, and one per shortcut
});

test('AC4: Home and the folder switcher still open a folder and a file', async () => {
  await dialogReturns(folderB);
  await page.locator('.folder-switcher__button').click();
  await page.locator('.folder-switcher__add', { hasText: 'Open Folder' }).click();
  await expectFolderBOpen();

  await page.locator('.tab--home').click();
  await dialogReturns(looseFile);
  await page.locator('.file-opener__button').click();
  await expect(heading()).toHaveText('Single');
  await expect(tabs()).toHaveCount(3);
});

test('AC5: a cancelled dialog changes nothing', async () => {
  await dialogReturns(null);
  const before = await dialogsShown();
  await fileMenu('Open Folder');
  await expect.poll(dialogsShown).toBe(before + 1);
  await fileMenu('Open File');
  await expect.poll(dialogsShown).toBe(before + 2);

  await expect(heading()).toHaveText('Readme A');
  await expect(tabs()).toHaveCount(1);
  await expect(page.locator('.toast')).toHaveCount(0);
  expect(await openFolderNames()).toEqual(['Folder A']);
});

test('AC6: a folder or file that is already open is activated', async () => {
  await dialogReturns(looseFile);
  await fileMenu('Open File');
  await expectLooseFileOpen();

  await dialogReturns(folderA);
  await fileMenu('Open Folder');
  await expect(folderName()).toContainText('Folder A');
  await expect(heading()).toHaveText('Readme A');
  await expect(tabs()).toHaveCount(2);
  expect(await openFolderNames()).toEqual(['Folder A']);

  await dialogReturns(looseFile);
  await fileMenu('Open File');
  await expectLooseFileOpen();

  // Also from Home, which has to make place for the document
  await page.locator('.tab--home').click();
  await dialogReturns(folderA);
  await fileMenu('Open Folder');
  await expect(heading()).toHaveText('Readme A');
  await expect(tabs()).toHaveCount(2);
});

test('AC7: a folder or file that cannot be opened gives an error message', async () => {
  await dialogReturns(path.join(root, 'gone'));
  await fileMenu('Open Folder');
  await expect(page.locator('.toast--error')).toContainText('Cannot open the folder');
  await expect(page.locator('.toast')).toHaveCount(0, { timeout: 10000 });

  await dialogReturns(path.join(root, 'gone.md'));
  await fileMenu('Open File');
  await expect(page.locator('.toast--error')).toContainText('Cannot open the file');

  await expect(heading()).toHaveText('Readme A');
  await expect(tabs()).toHaveCount(1);
  expect(await openFolderNames()).toEqual(['Folder A']);
});
