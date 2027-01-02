/**
 * Home: the recent files and folders, and the favorites.
 *
 * Drives the built application (run `npm run build` first):
 *   npx playwright test tests/e2e/home-recents-favorites.spec.ts
 *
 * The application has its own user data folder, so that the lists start empty.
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

const column = (number: number): Locator => page.locator('.category-list').nth(number);
const files = (): Locator => column(0);
const names = (list: Locator): Locator => list.locator('.item-name');
const recents = (): Locator => names(files().locator('.recents-list'));
const favorites = (): Locator => names(files().locator('.favorites-list'));
const card = (name: string): Locator => page.locator('.item-card').filter({ has: page.getByText(name, { exact: true }) });

const button = (name: string, label: string): Locator => card(name).locator('button').and(page.getByTitle(label, { exact: true }));

async function goHome(): Promise<void> {
  await page.locator('.tab--home').click();
  await expect(page.getByRole('heading', { name: 'Welcome to MarkRead' })).toBeVisible();
}

/** Opens a file or folder with its button on Home, and goes back */
async function open(what: 'file' | 'folder', chosen: string, title: string): Promise<void> {
  await electronApp.evaluate(({ dialog }, answer) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [answer] })) as typeof dialog.showOpenDialog;
  }, chosen);
  await page.locator(`.${what}-opener__button`).click();
  await expect(page.locator('.markdown-viewer__buffer--active h1')).toHaveText(title);
  await goHome();
}

const file = (name: string): string => path.join(folder, name);

test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'markread-e2e-'));
  folder = path.join(root, 'Folder');
  fs.mkdirSync(folder);
  fs.writeFileSync(file('README.md'), '# Readme\n');
  for (const name of ['one', 'two']) fs.writeFileSync(file(`${name}.md`), `# Title of ${name}\n`);
  ({ electronApp, page } = await startApp(root));
});

test.afterEach(async () => {
  await stopApp(electronApp);
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test('a new reader gets the buttons to open something, and empty lists', async () => {
  await expect(page.getByText('Open a markdown file or folder to get started')).toBeVisible();
  await expect(files().locator('.file-opener__button')).toBeVisible();
  await expect(column(1).locator('.folder-opener__button')).toBeVisible();
  await expect(page.locator('.item-card')).toHaveCount(0);
});

test('what was opened is in its list, the last one first, also after a restart', async () => {
  await open('file', file('one.md'), 'Title of one');
  await open('file', file('two.md'), 'Title of two');
  await open('folder', folder, 'Readme');
  const expectLists = async () => {
    await expect(recents()).toHaveText(['two.md', 'one.md']);
    await expect(names(column(1))).toHaveText(['Folder']);
  };
  await expectLists();

  await stopApp(electronApp);
  ({ electronApp, page } = await startApp(root));
  await expectLists();

  await card('one.md').click();
  await expect(page.locator('.markdown-viewer__buffer--active h1')).toHaveText('Title of one');
  await goHome();
  await expect(recents()).toHaveText(['one.md', 'two.md']);
});

test('the star moves a file to the favorites and back', async () => {
  await open('file', file('one.md'), 'Title of one');
  await open('file', file('two.md'), 'Title of two');
  await expect(files().locator('.section-divider')).toHaveCount(0);

  await button('one.md', 'Add to favorites').click();
  await expect(favorites()).toHaveText(['one.md']);
  await expect(recents()).toHaveText(['two.md']);
  await expect(files().locator('.section-divider')).toBeVisible();

  await stopApp(electronApp);
  ({ electronApp, page } = await startApp(root));
  await expect(favorites()).toHaveText(['one.md']);

  await button('one.md', 'Remove from favorites').click();
  await expect(files().locator('.favorites-list')).toHaveCount(0);
  await expect(recents()).toHaveText(['two.md', 'one.md']);
});

test('the cross takes a file off the list', async () => {
  await open('file', file('one.md'), 'Title of one');
  await open('file', file('two.md'), 'Title of two');
  await button('one.md', 'Remove from list').click();
  await expect(recents()).toHaveText(['two.md']);
});

test('a file that is gone gives a question, and leaves the list when the reader wants that', async () => {
  await open('file', file('one.md'), 'Title of one');
  fs.rmSync(file('one.md'));
  await card('one.md').click();
  await expect(page.getByText('Cannot open file "one.md"')).toBeVisible();
  await page.locator('.confirm-dialog__button--primary').click();
  await expect(page.locator('.item-card')).toHaveCount(0);
});
