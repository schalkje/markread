/**
 * Tabs: opening, switching and closing them.
 *
 * Drives the built application (run `npm run build` first):
 *   npx playwright test tests/e2e/tabs.spec.ts
 *
 * The application has its own user data folder.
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
const tabs = (): Locator => page.locator('.tab-bar__tabs .tab:not(.tab--home)');
const inTree = (name: string): Locator => page.locator('.file-tree').getByTitle(path.join(folder, name), { exact: true });

async function expectTabs(...names: string[]): Promise<void> {
  await expect(tabs().locator('.tab__title')).toHaveText(names.map((name) => new RegExp(`^${name}(\\.md)?$`)));
}

/** The document is in sight, and its tab is the active one */
async function expectActive(name: string): Promise<void> {
  await expect(page.locator('.tab-bar .tab--active')).toHaveAttribute('title', path.join(folder, `${name}.md`));
  await expect(shown().locator('h1')).toHaveText(name === 'README' ? 'Readme' : `Title of ${name}`);
}

test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'markread-e2e-'));
  folder = path.join(root, 'Folder');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'README.md'), '# Readme\n');
  for (const name of ['one', 'two']) fs.writeFileSync(path.join(folder, `${name}.md`), `# Title of ${name}\n`);
  ({ electronApp, page } = await startApp(root));
  await electronApp.evaluate(({ dialog }, chosen) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog;
  }, folder);
  await page.locator('.folder-opener__button').click();
  await expect(shown().locator('h1')).toHaveText('Readme');
  for (const name of ['one', 'two']) {
    await inTree(`${name}.md`).click({ modifiers: ['Control'] });
    await expectActive(name);
  }
});

test.afterEach(async () => {
  await stopApp(electronApp);
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test('each file has its own tab, with the name of the file', async () => {
  await expectTabs('README', 'one', 'two');
});

test('Ctrl+Tab and Ctrl+Shift+Tab go to the next and the previous tab, and around', async () => {
  await page.keyboard.press('Control+Shift+Tab');
  await expectActive('one');
  await page.keyboard.press('Control+Tab');
  await expectActive('two');
  await page.keyboard.press('Control+Tab');
  await expectActive('README');
  await page.keyboard.press('Control+Shift+Tab');
  await expectActive('two');
});

test('Ctrl+1, Ctrl+2 and Ctrl+3 go to the tab with that number', async () => {
  for (const [number, name] of [[1, 'README'], [3, 'two'], [2, 'one']] as const) {
    await page.keyboard.press(`Control+${number}`);
    await expectActive(name);
  }
});

test('Ctrl+W closes the active tab', async () => {
  await page.keyboard.press('Control+2');
  await expectActive('one');
  await page.keyboard.press('Control+w');
  await expectTabs('README', 'two');
});

test('the button on a tab closes that tab, and the active one stays', async () => {
  const first = tabs().first();
  await first.hover();
  await first.getByTestId('tab-close').click();
  await expectTabs('one', 'two');
  await expectActive('two');
});

test('Alt+Left at the start of the history leaves the document', async () => {
  await page.keyboard.press('Alt+ArrowLeft');
  // A step that does work, so that the one before has had its time
  await page.keyboard.press('Control+1');
  await expectActive('README');
  await page.keyboard.press('Control+3');
  await expectActive('two');
});
