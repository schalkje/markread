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
import { execFileSync } from 'child_process';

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

async function fileMenu(item: 'Open File' | 'Open Folder' | 'Close Folder' | 'Close All'): Promise<void> {
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.locator('.title-bar__dropdown').getByText(item, { exact: true }).click();
}

/** Close every tab, and with them the folders, which leaves Home */
async function closeAllTabs(): Promise<void> {
  for (let left = await tabs().count(); left > 0; left--) {
    await tabs().first().hover();
    await page.getByTestId('tab-close').first().click();
    await expect(tabs()).toHaveCount(left - 1);
  }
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
  write(path.join(folderA, 'README.md'), '# Readme A\n\n[To B](../Folder%20B/other.md)\n');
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

/** Replace the answer of one call to the main process for one path */
async function mainAnswers(channel: string, key: string, value: string | number, answer: { delayMs?: number; error?: string }): Promise<void> {
  await electronApp.evaluate(({ ipcMain }, { channel, key, value, answer }) => {
    type Handler = (event: unknown, payload: Record<string, unknown>) => Promise<unknown>;
    const original = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers.get(channel)!;
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (event, payload) => {
      const { answersAsUsual } = globalThis as unknown as { answersAsUsual?: boolean };
      if (payload[key] === value && !answersAsUsual) {
        if (answer.delayMs) await new Promise((resolve) => setTimeout(resolve, answer.delayMs));
        if (answer.error) return { success: false, error: answer.error };
      }
      return original(event, payload);
    });
  }, { channel, key, value, answer });
}

/** Undo every `mainAnswers` */
const mainAnswersAsUsual = () =>
  electronApp.evaluate(() => { (globalThis as unknown as { answersAsUsual?: boolean }).answersAsUsual = true; });

const inTree = (file: string): Locator => page.locator('.file-tree').getByTitle(file, { exact: true });

test('AC6: a file that is open from its folder is activated', async () => {
  await dialogReturns(folderB);
  await fileMenu('Open Folder');
  await expectFolderBOpen();

  await dialogReturns(path.join(folderA, 'README.md'));
  await fileMenu('Open File');
  await expect(heading()).toHaveText('Readme A');
  await expect(tabs()).toHaveCount(2);
  await expect(folderName()).toContainText('Folder A');
});

test('AC6: a folder opened from the recent items is not opened again', async () => {
  await dialogReturns(folderB);
  await fileMenu('Open Folder');
  await expectFolderBOpen();
  await closeAllTabs();
  await page.locator('.item-card', { hasText: 'Folder B' }).click();
  await expect(heading()).toHaveText('Readme B');

  await fileMenu('Open Folder');
  await page.waitForTimeout(500);
  await expect(tabs()).toHaveCount(1);
  expect(await openFolderNames()).toEqual(['Folder B']);
});

/** Folders A and B are open, and B is active. The only tab of A followed a link to B, and moved there. */
async function folderAWithoutTabs(): Promise<void> {
  await dialogReturns(folderB);
  await fileMenu('Open Folder');
  await expectFolderBOpen();
  await tabs().first().click();
  await page.locator('.markdown-viewer__buffer--active a', { hasText: 'To B' }).click();
  await expect(heading()).toHaveText('Other B');
  await activeTab().click({ button: 'right' });
  await page.getByTestId('tab-context-menu-reveal-in-sidebar').click();
  await expect(folderName()).toContainText('Folder B');
}

test('AC6: a folder that is open without tabs gets one tab', async () => {
  await folderAWithoutTabs();

  await dialogReturns(folderA);
  await fileMenu('Open Folder');
  await expect(heading()).toHaveText('Readme A');
  await page.waitForTimeout(500);
  await expect(tabs()).toHaveCount(3);
});

test('AC6: opening an open folder again moves it to the top of the recent items', async () => {
  await dialogReturns(folderB);
  await fileMenu('Open Folder');
  await expectFolderBOpen();
  await dialogReturns(folderA);
  await fileMenu('Open Folder');
  await expect(heading()).toHaveText('Readme A');
  await page.locator('.tab--home').click();
  await expect(page.locator('.item-card', { hasText: 'Folder' }).first()).toContainText('Folder A');
});

test('AC1: a folder whose first document is empty opens', async () => {
  const empty = path.join(root, 'Folder Empty');
  write(path.join(empty, 'README.md'), '');
  await dialogReturns(empty);
  await fileMenu('Open Folder');
  await expect(tabs()).toHaveCount(2);
  await expect(folderName()).toContainText('Folder Empty');
});

test('AC1: another dialog can be opened while a folder is still loading', async () => {
  await mainAnswers('file:getFolderTree', 'folderPath', folderB, { delayMs: 3000 });
  await dialogReturns(folderB);
  await fileMenu('Open Folder');
  await fileMenu('Open Folder'); // The same folder again, while it loads
  await dialogReturns(looseFile);
  await fileMenu('Open File');
  await expect(heading()).toHaveText('Single', { timeout: 2000 });

  await expect(heading()).toHaveText('Readme B', { timeout: 10000 });
  await page.waitForTimeout(500);
  await expect(tabs()).toHaveCount(3);
});

test('AC7: a folder whose first document cannot be read gives an error message and stays usable', async () => {
  await mainAnswers('file:read', 'filePath', path.join(folderB, 'README.md'), { error: 'EBUSY' });
  await dialogReturns(folderB);
  await fileMenu('Open Folder');
  await expect(page.locator('.toast--error')).toContainText('EBUSY');
  await expect(folderName()).toContainText('Folder B');
  await expect(page.locator('.markdown-viewer__buffer--active')).toContainText('README.md could not be opened');

  await page.locator('.file-tree').getByTitle(path.join(folderB, 'other.md'), { exact: true }).click();
  await expect(heading()).toHaveText('Other B');
  await expect(tabs()).toHaveCount(2);
});

test('AC7: a folder that may not be read gives an error message', async () => {
  test.skip(process.platform !== 'win32', 'uses icacls');
  const user = os.userInfo().username;
  execFileSync('icacls', [folderB, '/deny', `${user}:(RD)`]);
  try {
    await dialogReturns(folderB);
    await fileMenu('Open Folder');
    await expect(page.locator('.toast--error')).toContainText('Folder cannot be read');
    expect(await openFolderNames()).toEqual(['Folder A']);
  } finally {
    execFileSync('icacls', [folderB, '/remove:d', user]);
  }
});

test('AC7: a recent folder that may not be read gives an error message', async () => {
  test.skip(process.platform !== 'win32', 'uses icacls');
  await dialogReturns(folderB);
  await fileMenu('Open Folder');
  await expectFolderBOpen();
  await closeAllTabs();

  const user = os.userInfo().username;
  execFileSync('icacls', [folderB, '/deny', `${user}:(RD)`]);
  try {
    await page.locator('.item-card', { hasText: 'Folder B' }).click();
    await expect(page.locator('.toast--error')).toContainText('Folder cannot be read');
    await expect(page.locator('.folder-switcher')).toHaveCount(0);
  } finally {
    execFileSync('icacls', [folderB, '/remove:d', user]);
  }
});

test('AC6: opening a file again shows its new text', async () => {
  await dialogReturns(looseFile);
  await fileMenu('Open File');
  await expectLooseFileOpen();
  await tabs().first().click();
  await expect(heading()).toHaveText('Readme A');

  fs.writeFileSync(looseFile, '# Changed\n');
  await page.waitForTimeout(1500); // Automatic reload only looks at the file that is showing
  await fileMenu('Open File');
  await expect(heading()).toHaveText('Changed');
  await expect(tabs()).toHaveCount(2);
});

test('AC6: an open file is shown when its tab is active behind Home', async () => {
  await dialogReturns(looseFile);
  await fileMenu('Open File');
  await expectLooseFileOpen();
  await fileMenu('Close Folder');
  await expect(page.locator('.file-opener__button')).toBeVisible();

  await fileMenu('Open File');
  await expect(heading()).toHaveText('Single');
  await expect(page.locator('.file-opener__button')).toHaveCount(0);
});

test('Open Folder for This File uses the folder that is open from the recent items', async () => {
  await dialogReturns(folderB);
  await fileMenu('Open Folder');
  await expectFolderBOpen();
  await closeAllTabs();
  await page.locator('.item-card', { hasText: 'Folder B' }).click();
  await expect(heading()).toHaveText('Readme B');

  await dialogReturns(path.join(folderB, 'other.md'));
  await fileMenu('Open File');
  await expect(heading()).toHaveText('Other B');
  await page.locator('.sidebar-open-folder-button').click();
  await expect(activeTab().locator('.tab__folder-indicator')).toHaveAttribute('title', 'Folder B');
  await expect(folderName()).toContainText('Folder B');
  await expect(page.locator('.file-tree').getByTitle(path.join(folderB, 'other.md'), { exact: true })).toBeVisible();
  expect(await openFolderNames()).toEqual(['Folder B']);
});

test('AC6: a folder that only shows its overview is read again', async () => {
  const readme = path.join(folderB, 'README.md');
  fs.rmSync(path.join(folderB, 'other.md'));
  fs.rmSync(readme);
  await dialogReturns(folderB);
  await fileMenu('Open Folder');
  await expect(page.locator('.markdown-viewer__buffer--active')).toContainText('This folder is empty');

  write(readme, '# Readme B\n');
  await fileMenu('Open Folder');
  await expect(heading()).toHaveText('Readme B');
  await expect(tabs()).toHaveCount(2); // The document replaces the overview
  expect(await openFolderNames()).toEqual(['Folder A', 'Folder B']);
});

test('AC6: an earlier error makes place for the document', async () => {
  const other = path.join(folderB, 'other.md');
  await dialogReturns(folderB);
  await fileMenu('Open Folder');
  await expectFolderBOpen();
  await mainAnswers('file:read', 'filePath', other, { error: 'EBUSY' });
  await page.locator('.file-tree').getByTitle(other, { exact: true }).click();
  await expect(page.getByText('Failed to load file')).toBeVisible();

  await dialogReturns(path.join(folderB, 'README.md'));
  await fileMenu('Open File');
  await expect(page.getByText('Failed to load file')).toHaveCount(0);
  await expect(heading()).toHaveText('Readme B');
});

test('AC6: a tab whose file could not be loaded never shows another document', async () => {
  const other = path.join(folderB, 'other.md');
  await dialogReturns(folderB);
  await fileMenu('Open Folder');
  await expectFolderBOpen();
  await mainAnswers('file:read', 'filePath', other, { error: 'EBUSY' });
  await inTree(other).click({ modifiers: ['Control'] });
  await expect(tabs()).toHaveCount(3);
  await tabs().filter({ hasText: 'other' }).click();
  await expect(page.getByText('EBUSY')).toBeVisible();
  const readmeB = tabs().nth(1);
  await readmeB.hover();
  await readmeB.getByTestId('tab-close').click();
  await expect(tabs()).toHaveCount(2);
  await expect(activeTab()).toContainText('other');

  await mainAnswers('file:read', 'filePath', other, { delayMs: 3000 });
  await fileMenu('Open Folder');
  await expect(page.getByText('EBUSY')).toHaveCount(0);
  await page.waitForTimeout(1000); // The file is still being read
  await expect(page.locator('.markdown-viewer h1', { hasText: 'Readme B' })).toHaveCount(0);
  await expect(page.getByText('EBUSY')).toBeVisible();

  await mainAnswersAsUsual();
  await fileMenu('Open Folder');
  await expect(heading()).toHaveText('Other B');
});

test('AC6: a document opened while its folder is read again stays open', async () => {
  const other = path.join(folderB, 'other.md');
  await mainAnswers('file:read', 'filePath', path.join(folderB, 'README.md'), { error: 'EBUSY' });
  await dialogReturns(folderB);
  await fileMenu('Open Folder');
  await expect(page.locator('.markdown-viewer__buffer--active')).toContainText('README.md could not be opened');
  await mainAnswers('file:getFolderTree', 'folderPath', folderB, { delayMs: 1500 });
  // The stub for README.md is the older one, so it is lifted while the folder is being read
  await fileMenu('Open Folder');
  await page.waitForTimeout(1700);
  await inTree(other).click();
  await expect(heading()).toHaveText('Other B');
  await mainAnswersAsUsual();
  await expect(heading()).toHaveText('Readme B', { timeout: 10000 });
  await expect(tabs()).toHaveCount(3);
  await expect(tabs().filter({ hasText: 'other' })).toHaveCount(1);
});

test('AC7: an error message is not lost when an earlier one fades out', async () => {
  await mainAnswers('file:read', 'filePath', looseFile, { error: 'EBUSY' });
  await dialogReturns(looseFile);
  await fileMenu('Open File');
  await expect(page.locator('.toast--error')).toContainText('EBUSY');

  await page.locator('.toast__close').click();
  await page.keyboard.press('Control+o');
  await page.waitForTimeout(800);
  await expect(page.locator('.toast--error.toast--visible')).toContainText('EBUSY');
});

test('AC6: a file that was emptied does not keep its old text', async () => {
  await dialogReturns(looseFile);
  await fileMenu('Open File');
  await expectLooseFileOpen();

  fs.writeFileSync(looseFile, '');
  await page.waitForTimeout(1500); // Automatic reload leaves the text of an emptied file
  await expect(heading()).toHaveText('Single');
  await fileMenu('Open File');
  await expect(page.locator('.markdown-viewer h1', { hasText: 'Single' })).toHaveCount(0);
  await expect(activeTab()).toContainText('single');
});

test('AC6: a folder that is opened again shows the new text of its document', async () => {
  await dialogReturns(folderB);
  await fileMenu('Open Folder');
  await expectFolderBOpen();
  await tabs().first().click();
  await expect(heading()).toHaveText('Readme A');

  write(path.join(folderB, 'README.md'), '# Changed B\n');
  await page.waitForTimeout(1500); // Automatic reload only looks at the file that is showing
  await fileMenu('Open Folder');
  await expect(heading()).toHaveText('Changed B');
  await expect(tabs()).toHaveCount(2);
});

test('AC6: a recent file that is opened again still follows changes on disk', async () => {
  await dialogReturns(looseFile);
  await fileMenu('Open File');
  await expectLooseFileOpen();
  await closeAllTabs();
  await page.locator('.item-card', { hasText: 'single' }).click();
  await expect(heading()).toHaveText('Single');
  await fileMenu('Open File');
  await expect(tabs()).toHaveCount(1);
  await page.waitForTimeout(1000); // The watcher starts

  write(looseFile, '# Changed\n');
  await expect(heading()).toHaveText('Changed', { timeout: 10000 });
});

test('AC7: at the tab limit a file or folder gives a message and is not shown', async () => {
  for (let i = 1; i < 50; i++) {
    const file = write(path.join(folderA, `page-${i}.md`), `# Page ${i}\n`);
    await page.evaluate((filePath) =>
      window.dispatchEvent(new CustomEvent('open-file-in-new-tab', { detail: { filePath } })), file);
  }
  await expect(tabs()).toHaveCount(50);
  await tabs().first().click();
  await expect(heading()).toHaveText('Readme A');

  await dialogReturns(looseFile);
  await fileMenu('Open File');
  await expect(page.locator('.toast--error')).toContainText('Cannot open more than 50 tabs');
  await expect(heading()).toHaveText('Readme A');

  await dialogReturns(folderB);
  await fileMenu('Open Folder');
  await expect(page.locator('.toast--error')).toContainText('Cannot open the folder: Cannot open more than 50 tabs');
  await expect(heading()).toHaveText('Readme A');
  await expect(folderName()).toContainText('Folder A');
  expect(await openFolderNames()).toEqual(['Folder A']);
});

test('AC7: a folder that is closed while it loads stays closed', async () => {
  await mainAnswers('file:getFolderTree', 'folderPath', folderB, { delayMs: 3000 });
  await dialogReturns(folderB);
  await fileMenu('Open Folder');
  await page.waitForTimeout(4500); // 3 seconds to check the folder, then 3 to load it
  await expect(tabs()).toHaveCount(1);
  await fileMenu('Close All');
  await expect(tabs()).toHaveCount(0);

  await page.waitForTimeout(4000);
  await expect(tabs()).toHaveCount(0);
  await expect(page.locator('.folder-opener__button')).toBeVisible();
});

test('AC7: a folder that was open stays open when it cannot be opened again', async () => {
  await folderAWithoutTabs();
  await mainAnswers('file:getFolderTree', 'maxDepth', 5, { error: 'EBUSY' }); // Reading it for its first document
  await dialogReturns(folderA);
  await fileMenu('Open Folder');
  await expect(page.locator('.toast--error')).toContainText('EBUSY');
  await expect(folderName()).toContainText('Folder B');
  await expect(heading()).toHaveText('Other B');
  expect(await openFolderNames()).toEqual(['Folder A', 'Folder B']);

  await page.locator('.toast__close').click();
  await expect(page.locator('.toast')).toHaveCount(0);
  await page.locator('.folder-switcher__button').click();
  await page.locator('.folder-switcher__item-name', { hasText: 'Folder A' }).click();
  await expect(page.locator('.toast--error')).toContainText('EBUSY');
  expect(await openFolderNames()).toEqual(['Folder A', 'Folder B']);
});

test('AC7: a folder that cannot be opened from Home leaves the active folder as it was', async () => {
  await dialogReturns(folderB);
  await fileMenu('Open Folder');
  await expectFolderBOpen();
  await page.locator('.tab--home').click();
  await expect(page.locator('.folder-opener__button')).toBeVisible();

  await mainAnswers('file:getFolderTree', 'maxDepth', 5, { error: 'EBUSY' });
  const folderC = path.join(root, 'Folder C');
  write(path.join(folderC, 'README.md'), '# Readme C\n');
  await dialogReturns(folderC);
  await fileMenu('Open Folder');
  await expect(page.locator('.toast--error')).toContainText('EBUSY');
  await expect(folderName()).toContainText('Folder B');
  expect(await openFolderNames()).toEqual(['Folder A', 'Folder B']);
});
