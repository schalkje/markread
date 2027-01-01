/**
 * Issue #40: Home stays on screen when a tab is activated.
 *
 * Drives the built application (run `npm run build` first):
 *   npx playwright test tests/e2e/issue-40-home.spec.ts
 *
 * The application has its own user data folder.
 */

import { test, expect, _electron as electron, ElectronApplication, Page, Locator } from '@playwright/test';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';

let root: string;
let folderA: string;
let folderB: string;
let electronApp: ElectronApplication;
let page: Page;

function write(file: string, content: string): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

const row = (filePath: string): Locator => page.locator('.file-tree').getByTitle(filePath, { exact: true });
const tabs = (): Locator => page.locator('.tab-bar__tabs .tab:not(.tab--home)');
const home = (): Locator => page.locator('.welcome');

/** The document is in sight, and its tab is the only one that looks active */
async function expectDocument(title: string): Promise<void> {
  await expect(page.locator('.markdown-viewer__buffer--active h1')).toHaveText(title);
  await expect(page.locator('.markdown-viewer__buffer--active h1')).toBeVisible();
  await expect(home()).toHaveCount(0);
  await expect(page.locator('.tab-bar .tab--active')).toHaveCount(1);
  await expect(page.locator('.tab--home.tab--active')).toHaveCount(0);
}

async function goHome(): Promise<void> {
  await page.locator('.tab--home').click();
  await expect(home()).toBeVisible();
}

async function openFolder(folderPath: string, trigger: () => Promise<void>): Promise<void> {
  // Now and then Playwright loses its connection to the main process while the application starts
  await expect(async () => {
    await electronApp.evaluate(({ dialog }, p) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [p] })) as typeof dialog.showOpenDialog;
    }, folderPath);
  }).toPass({ timeout: 10000 });
  await trigger();
  await expect(page.locator('.folder-switcher__name')).toContainText(path.basename(folderPath));
}

async function chooseFolder(name: string): Promise<void> {
  await page.locator('.folder-switcher__button').click();
  await page.locator('.folder-switcher__dropdown .folder-switcher__item', { hasText: name }).click();
}

async function reveal(tab: Locator): Promise<void> {
  await tab.click({ button: 'right' });
  await page.getByTestId('tab-context-menu-reveal-in-sidebar').click();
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

// Folder A with the tab "Readme A", folder B with the tab "Readme B"
test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'markread-40-'));
  folderA = path.join(root, 'Folder A');
  folderB = path.join(root, 'Folder B');
  write(path.join(folderA, 'README.md'), '# Readme A\n');
  write(path.join(folderA, 'other.md'), '# Other A\n');
  write(path.join(folderB, 'README.md'), '# Readme B\n');
  write(path.join(folderB, 'sub', 'deep.md'), '# Deep B\n');

  electronApp = await electron.launch({
    args: [path.join(__dirname, '../../out/main/index.js'), `--user-data-dir=${path.join(root, 'user-data')}`],
    timeout: 60000,
  });
  page = await electronApp.firstWindow();
  await expect(page.locator('.folder-opener__button')).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });
  await openFolder(folderA, () => page.locator('.folder-opener__button').click());
  await expectDocument('Readme A');
  await openFolder(folderB, async () => {
    await page.locator('.folder-switcher__button').click();
    await page.locator('.folder-switcher__add', { hasText: 'Open Folder' }).click();
  });
  await expectDocument('Readme B');
});

test.afterEach(async () => {
  // Now and then the application does not close: stop it then
  const stop = setTimeout(() => electronApp?.process().kill(), 5000);
  await electronApp?.close();
  clearTimeout(stop);
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test('AC1, AC3: a folder chosen on Home shows its tab, and then a file from the tree shows in it', async () => {
  await goHome();
  await chooseFolder('Folder A');
  await expectDocument('Readme A');

  await goHome();
  await chooseFolder('Folder A'); // The folder that is active already
  await expectDocument('Readme A');

  await row(path.join(folderA, 'other.md')).click();
  await expectDocument('Other A');
  await expect(tabs()).toHaveCount(2);
});

test('AC2: the shortcuts for tabs show the tab they activate', async () => {
  for (const [keys, title] of [['Control+Tab', 'Readme A'], ['Control+Shift+Tab', 'Readme B'], ['Control+2', 'Readme B'], ['Control+1', 'Readme A']]) {
    await goHome();
    await page.keyboard.press(keys);
    await expectDocument(title);
  }
});

test('AC4: closing every tab after a reveal shows Home', async () => {
  await reveal(tabs().first());
  await expectDocument('Readme A');
  await page.keyboard.press('Control+w');
  await expect(tabs()).toHaveCount(1);
  await page.keyboard.press('Control+w');
  await expect(tabs()).toHaveCount(0);
  await expect(home()).toBeVisible();
});

test('AC4: a waiting reveal is dropped when another tab is chosen', async () => {
  const deep = path.join(folderB, 'sub', 'deep.md');
  await row(path.join(folderB, 'sub')).click();
  await row(deep).click();
  await expectDocument('Deep B');
  await tabs().first().click();
  await expect(row(path.join(folderA, 'other.md'))).toBeVisible();

  await slowDownTree(folderB, 1500);
  await reveal(tabs().last());
  await tabs().first().click();
  await expectDocument('Readme A');
  await page.waitForTimeout(2000); // longer than the tree takes
  await expectDocument('Readme A');
  await expect(page.locator('.folder-switcher__name')).toContainText('Folder A');
});

test('AC4: a file chosen in the tree opens in a tab when none is active', async () => {
  await goHome();
  await row(path.join(folderB, 'sub')).click();
  await row(path.join(folderB, 'sub', 'deep.md')).click();
  await expectDocument('Deep B');
  await expect(tabs()).toHaveCount(3);
});
