/**
 * Issue #37: "Reveal in Sidebar" crashed the application (React error #185).
 *
 * Drives the built application (run `npm run build` first):
 *   npx playwright test tests/e2e/issue-37-reveal.spec.ts
 * Set EVIDENCE=1 to write screenshots to docs/evidence/37/.
 *
 * The application gets its own user data folder, so the test never touches the
 * settings of an installed MarkRead.
 */

import { test, expect, _electron as electron, ElectronApplication, Page, Locator } from '@playwright/test';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';

const EVIDENCE_DIR = path.join(__dirname, '../../docs/evidence/37');

let root: string;
let folderA: string;
let folderB: string;
let nestedFile: string;
let excludedFile: string;
let secondFile: string;
let electronApp: ElectronApplication;
let page: Page;
let consoleLog: string[] = [];

function write(file: string, content: string): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

/** The tree row of a path, compared as text so that backslashes need no escaping */
function row(filePath: string): Locator {
  return page.locator('.file-tree').getByTitle(filePath, { exact: true });
}

function tab(fileName: string): Locator {
  return page.locator('.tab-bar__tabs .tab:not(.tab--home)').filter({ hasText: fileName });
}

async function openFolder(folderPath: string, trigger: () => Promise<void>): Promise<void> {
  await electronApp.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [p] })) as typeof dialog.showOpenDialog;
  }, folderPath);
  await trigger();
  await expect(page.locator('.folder-switcher__name')).toContainText(path.basename(folderPath));
}

async function openInNewTab(filePath: string): Promise<void> {
  await page.evaluate((p) => {
    window.dispatchEvent(new CustomEvent('open-file-in-new-tab', { detail: { filePath: p } }));
  }, filePath);
  await expect(tab(path.basename(filePath, '.md'))).toHaveCount(1);
}

async function reveal(fileName: string): Promise<void> {
  await tab(fileName).click({ button: 'right' });
  await page.getByTestId('tab-context-menu-reveal-in-sidebar').click();
}

async function expectNoCrash(): Promise<void> {
  await expect(page.getByTestId('tab-bar')).toBeVisible();
  const updateLoops = consoleLog.filter((l) => /error #185|Maximum update depth/i.test(l));
  expect(updateLoops).toEqual([]);
}

async function shot(name: string): Promise<void> {
  if (!process.env.EVIDENCE) return;
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.waitForTimeout(600); // let the smooth scroll finish
  await page.screenshot({ path: path.join(EVIDENCE_DIR, `${name}.png`) });
}

test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'markread-37-'));
  folderA = path.join(root, 'Folder A');
  folderB = path.join(root, 'Folder B');
  write(path.join(folderA, 'README.md'), '# Readme A\n\n[To B](../Folder%20B/sub/second-page.md)\n');
  write(path.join(folderA, 'aaa', 'kept.md'), '# Kept\n');
  // Enough files to push the revealed one out of view. Files sort before folders.
  for (let i = 1; i <= 60; i++) {
    write(path.join(folderA, `file-${String(i).padStart(2, '0')}.md`), `# File ${i}\n`);
  }
  nestedFile = write(path.join(folderA, "zz it's nested", 'deep folder', 'target-page.md'), '# Target\n');
  excludedFile = write(path.join(folderA, 'node_modules', 'pkg', 'excluded-page.md'), '# Excluded\n');
  write(path.join(folderB, 'README.md'), '# Readme B\n');
  secondFile = write(path.join(folderB, 'sub', 'second-page.md'), '# Second\n');

  consoleLog = [];
  electronApp = await electron.launch({
    args: [path.join(__dirname, '../../out/main/index.js'), `--user-data-dir=${path.join(root, 'user-data')}`],
    timeout: 60000,
  });
  const userData = await electronApp.evaluate(({ app }) => app.getPath('userData'));
  expect(path.basename(userData)).toBe('user-data');

  page = await electronApp.firstWindow();
  page.on('console', (msg) => consoleLog.push(msg.text()));
  page.on('pageerror', (err) => consoleLog.push(err.message));
  await page.waitForLoadState('domcontentloaded');
  await page.setViewportSize({ width: 1280, height: 800 });
  await openFolder(folderA, () => page.locator('.folder-opener__button').click());
  await expect(row(path.join(folderA, 'README.md'))).toBeVisible();
});

test.afterEach(async () => {
  await electronApp?.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test('AC1, AC2, AC4: reveals a nested file without crashing and keeps other folders expanded', async () => {
  await row(path.join(folderA, 'aaa')).click();
  await expect(row(path.join(folderA, 'aaa', 'kept.md'))).toHaveCount(1);
  await openInNewTab(nestedFile);

  await reveal('target-page');
  await page.waitForTimeout(1000); // the crash came within the 500 ms the request used to live
  await expectNoCrash();
  await expect(row(nestedFile)).toBeInViewport();
  await expect(row(nestedFile)).toHaveClass(/file-tree-item--selected/);
  await expect(row(path.join(folderA, 'aaa', 'kept.md'))).toHaveCount(1);
  await shot('revealed-nested-file');
});

test('AC3: reveals a file of another open folder', async () => {
  await openFolder(folderB, async () => {
    await page.locator('.folder-switcher__button').click();
    await page.locator('.folder-switcher__add', { hasText: 'Open Folder' }).click();
  });
  await expect(row(path.join(folderB, 'README.md'))).toBeVisible();
  await openInNewTab(secondFile);

  // Make a tab of folder A the active one, then reveal the tab of folder B
  await tab('README').first().click();
  await expect(page.locator('.folder-switcher__name')).toContainText('Folder A');
  await expect(row(path.join(folderA, 'README.md'))).toBeVisible();

  await reveal('second-page');
  await expect(page.locator('.folder-switcher__name')).toContainText('Folder B');
  await expect(row(secondFile)).toBeInViewport();
  await expect(row(secondFile)).toHaveClass(/file-tree-item--selected/);
  await page.waitForTimeout(1000);
  await expect(page.locator('.folder-switcher__name')).toContainText('Folder B');
  await expectNoCrash();
  await shot('revealed-in-other-folder');
});

test('AC5: revealing the same file again works after collapsing its folder', async () => {
  await openInNewTab(nestedFile);
  await reveal('target-page');
  await expect(row(nestedFile)).toBeInViewport();

  await row(path.join(folderA, "zz it's nested")).click();
  await expect(row(nestedFile)).toHaveCount(0);
  await row(path.join(folderA, 'README.md')).scrollIntoViewIfNeeded();

  await reveal('target-page');
  await expect(row(nestedFile)).toBeInViewport();
  await expect(row(nestedFile)).toHaveClass(/file-tree-item--selected/);
  await expectNoCrash();
});

test('AC6: a file that is not in the tree leaves the application working', async () => {
  await openInNewTab(excludedFile);
  await reveal('excluded-page');
  await page.waitForTimeout(1000);
  await expectNoCrash();
  await expect(row(excludedFile)).toHaveCount(0);

  await openInNewTab(nestedFile);
  await reveal('target-page');
  await expect(row(nestedFile)).toBeInViewport();
});

async function openFolderB(): Promise<void> {
  await openFolder(folderB, async () => {
    await page.locator('.folder-switcher__button').click();
    await page.locator('.folder-switcher__add', { hasText: 'Open Folder' }).click();
  });
  await expect(row(path.join(folderB, 'README.md'))).toBeVisible();
}

/** Make loading the tree of one folder take longer, like a large folder or a repository */
async function slowDownTree(folderPath: string, delayMs: number): Promise<void> {
  await electronApp.evaluate(({ ipcMain }, { folderPath, delayMs }) => {
    const channel = 'file:getFolderTree';
    type Handler = (event: unknown, payload: { folderPath: string }) => Promise<unknown>;
    const original = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers.get(channel)!;
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (event, payload) => {
      if (payload.folderPath === folderPath) await new Promise((resolve) => setTimeout(resolve, delayMs));
      return original(event, payload);
    });
  }, { folderPath, delayMs });
}

test('AC2: reveals a tab whose path differs from the disk in case only', async () => {
  test.skip(process.platform !== 'win32', 'case-insensitive file system');
  await openInNewTab(path.join(folderA, "ZZ It's nested", 'Deep folder', 'target-page.md'));
  await reveal('target-page');
  await expect(row(nestedFile)).toBeInViewport();
  await expect(row(nestedFile)).toHaveClass(/file-tree-item--selected/);
});

test('AC3: reveals a file of another open folder that was reached from the active folder', async () => {
  await openFolderB();
  await tab('README').first().click();
  await expect(page.locator('.folder-switcher__name')).toContainText('Folder A');
  await openInNewTab(secondFile); // what Ctrl+click on a link does: the tab gets folder A

  await reveal('second-page');
  await expect(page.locator('.folder-switcher__name')).toContainText('Folder B');
  await expect(row(secondFile)).toBeInViewport();
  await page.waitForTimeout(500);
  await expect(page.locator('.folder-switcher__name')).toContainText('Folder B');
  await expectNoCrash();
});

test('AC4: a reveal while another folder is still loading keeps the expanded folders', async () => {
  await row(path.join(folderA, 'aaa')).click();
  await openInNewTab(nestedFile);
  await openFolderB();
  await tab('target-page').click();
  await expect(row(path.join(folderA, 'README.md'))).toBeVisible();

  await slowDownTree(folderB, 3000);
  await tab('README').last().click();
  await expect(page.locator('.folder-switcher__name')).toContainText('Folder B');
  await reveal('target-page');
  await expect(row(nestedFile)).toBeInViewport();
  await expect(row(path.join(folderA, 'aaa', 'kept.md'))).toHaveCount(1);
});

test('a reveal the user moved away from does not happen later', async () => {
  await openFolderB();
  await openInNewTab(secondFile);
  await tab('README').first().click();
  await expect(row(path.join(folderA, 'README.md'))).toBeVisible();

  await slowDownTree(folderB, 1500);
  await reveal('second-page');
  await expect(page.locator('.folder-switcher__name')).toContainText('Folder B');
  await tab('README').first().click();
  await expect(page.locator('.folder-switcher__name')).toContainText('Folder A');

  await tab('README').last().click();
  await expect(row(path.join(folderB, 'README.md'))).toBeVisible();
  await page.waitForTimeout(500);
  await expect(row(path.join(folderB, 'sub'))).toHaveCount(1);
  await expect(row(secondFile)).toHaveCount(0);
});

test('a revealed tab that moved to another folder is not replaced by a new tab', async () => {
  await openFolderB();
  await tab('README').first().click();
  await expect(page.locator('.folder-switcher__name')).toContainText('Folder A');
  // The only tab of folder A navigates to a page of folder B
  await page.locator('.markdown-viewer__buffer--active a', { hasText: 'To B' }).click();
  await expect(page.locator('.markdown-viewer__buffer--active h1')).toHaveText('Second');
  await reveal('second-page');
  await expect(page.locator('.folder-switcher__name')).toContainText('Folder B');
  await expect(row(secondFile)).toBeInViewport();

  // Folder A has no tabs now, so selecting it opens its first document again
  await page.locator('.folder-switcher__button').click();
  await page.locator('.folder-switcher__dropdown .folder-switcher__item', { hasText: 'Folder A' }).click();
  await expect(page.locator('.markdown-viewer__buffer--active h1')).toHaveText('Readme A');
  await expect(tab('README')).toHaveCount(2);
  await expect(tab('second-page')).toHaveCount(1);
});

test('AC3: reveals a tab whose own folder was closed in another open folder', async () => {
  const inner = path.join(folderA, "zz it's nested");
  await openFolder(inner, async () => {
    await page.locator('.folder-switcher__button').click();
    await page.locator('.folder-switcher__add', { hasText: 'Open Folder' }).click();
  });
  await expect(tab('target-page')).toHaveCount(1);
  await page.locator('.folder-switcher__button').click();
  await page.locator('.folder-switcher__dropdown .folder-switcher__item', { hasText: "zz it's nested" })
    .locator('.folder-switcher__close').click();
  await expect(page.locator('.folder-switcher__name')).toContainText('Folder A');
  await expect(tab('target-page')).toHaveCount(1);

  await reveal('target-page');
  await expect(row(nestedFile)).toBeInViewport();
  await expect(row(nestedFile)).toHaveClass(/file-tree-item--selected/);
});
