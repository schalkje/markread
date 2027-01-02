/**
 * Issue #42: files and folders whose names differ only in upper and lower case were treated as one.
 *
 * Drives the built application (run `npm run build` first):
 *   npx playwright test tests/e2e/issue-42-case.spec.ts
 *
 * Windows can make a folder case-sensitive, as a WSL share is, so the tests need no share. The
 * application gets its own user data folder, and the system dialog is replaced by a stub.
 */

import { test, expect, _electron as electron, ElectronApplication, Page, Locator } from '@playwright/test';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { execFileSync } from 'child_process';

let root: string;
let electronApp: ElectronApplication;
let page: Page;

function write(file: string, content: string): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

/** A folder in which names that differ only in case are different. Only an empty one can become so. */
function caseSensitiveFolder(folder: string): string {
  fs.mkdirSync(folder, { recursive: true });
  if (process.platform === 'win32') execFileSync('fsutil.exe', ['file', 'setCaseSensitiveInfo', folder, 'enable']);
  return folder;
}

const tabs = (): Locator => page.locator('.tab-bar__tabs .tab:not(.tab--home)');
const heading = (): Locator => page.locator('.markdown-viewer__buffer--active h1');

async function open(item: 'Open File' | 'Open Folder', chosen: string): Promise<void> {
  // Playwright can lose its connection to the main process while the application starts
  await expect(() => electronApp.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [p] })) as typeof dialog.showOpenDialog;
  }, chosen)).toPass({ timeout: 10000 });
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.locator('.title-bar__dropdown').getByText(item, { exact: true }).click();
}

async function openFolderCount(): Promise<number> {
  await page.locator('.folder-switcher__button').click();
  const count = await page.locator('[data-testid^="folder-item-folder-"]').count();
  await page.locator('.folder-switcher__button').click();
  return count;
}

test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'markread-42-'));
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

test('AC1: a file whose name differs only in case gets its own tab and text', async () => {
  const folder = caseSensitiveFolder(path.join(root, 'docs'));
  const upper = write(path.join(folder, 'README.md'), '# Upper\n\n[To the other](Readme.md)\n');
  const mixed = write(path.join(folder, 'Readme.md'), '# Mixed\n');
  await open('Open File', upper);
  await expect(heading()).toHaveText('Upper');
  await open('Open File', mixed);
  await expect(heading()).toHaveText('Mixed');
  await expect(tabs()).toHaveCount(2);
  await open('Open File', upper);
  await expect(heading()).toHaveText('Upper');
  await expect(tabs()).toHaveCount(2);

  // A link is not one to the page itself either
  await page.locator('.markdown-viewer__buffer--active').getByText('To the other').click();
  await expect(heading()).toHaveText('Mixed');
});

test('AC1: a file that was renamed on disk is not the one that is open', async () => {
  const folder = caseSensitiveFolder(path.join(root, 'docs'));
  const upper = write(path.join(folder, 'README.md'), '# Upper\n');
  await open('Open File', upper);
  await expect(heading()).toHaveText('Upper');
  fs.rmSync(upper);
  await open('Open File', write(path.join(folder, 'Readme.md'), '# Mixed\n'));
  await expect(heading()).toHaveText('Mixed');
  await expect(tabs()).toHaveCount(2);
});

test('AC1: Reveal in Sidebar does not show another file for one that the tree leaves out', async () => {
  const folder = caseSensitiveFolder(path.join(root, 'work'));
  write(path.join(folder, 'README.md'), '# Start\n\n[Left out](node_modules/a.md)\n');
  write(path.join(folder, 'node_modules', 'a.md'), '# Left out\n');
  const other = write(path.join(folder, 'Node_modules', 'a.md'), '# Other\n');
  await open('Open Folder', folder);
  await page.locator('.markdown-viewer__buffer--active').getByText('Left out').click();
  await expect(heading()).toHaveText('Left out');
  const missing = page.waitForEvent('console', (message) => message.text().includes('File to reveal is not in the tree'));
  await tabs().first().click({ button: 'right' });
  await page.getByText('Reveal in Sidebar').click();
  await missing;
  await expect(page.locator('.file-tree').getByTitle(other, { exact: true })).toHaveCount(0);
});

test('AC2: two folders whose names differ only in case are both open', async () => {
  const parent = caseSensitiveFolder(path.join(root, 'work'));
  for (const name of ['Docs', 'docs']) write(path.join(parent, name, 'README.md'), `# In ${name}\n`);
  await open('Open Folder', path.join(parent, 'Docs'));
  await expect(heading()).toHaveText('In Docs');
  await open('Open Folder', path.join(parent, 'docs'));
  await expect(heading()).toHaveText('In docs');
  await expect(tabs()).toHaveCount(2);
  expect(await openFolderCount()).toBe(2);

  // Reveal in Sidebar shows the file in its own folder
  await tabs().first().click({ button: 'right' });
  await page.getByText('Reveal in Sidebar').click();
  await expect(heading()).toHaveText('In Docs');
  await expect(page.locator('.file-tree').getByTitle(path.join(parent, 'Docs', 'README.md'), { exact: true })).toBeVisible();
});

test('AC3: on an ordinary drive, another spelling goes to the open file and folder', async () => {
  const file = write(path.join(root, 'plain', 'README.md'), '# Plain\n\n[Here](readme.MD#end)\n\n## End\n');
  await open('Open Folder', path.dirname(file));
  await expect(heading()).toHaveText('Plain');
  await open('Open Folder', path.dirname(file).toUpperCase());
  await expect(tabs()).toHaveCount(1);
  expect(await openFolderCount()).toBe(1);
  await open('Open File', file.toUpperCase().replace(/\\/g, '/'));
  await expect(heading()).toHaveText('Plain');
  await expect(tabs()).toHaveCount(1);
  await page.locator('.markdown-viewer__buffer--active').getByText('Here').click();
  await expect(tabs()).toHaveCount(1);
  await expect(tabs().first()).toContainText('README.md');
});
