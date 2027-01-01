/**
 * Issue #35: copy the relative or absolute path, and open in Windows Explorer, from the context menus.
 *
 * Drives the built application (run `npm run build` first):
 *   npx playwright test tests/e2e/issue-35-path-menus.spec.ts
 * Set EVIDENCE=1 to write screenshots to docs/evidence/35/.
 *
 * The application has its own user data folder. Stand-ins record what is copied and what Windows
 * Explorer would show, so the tests change no clipboard and open no window.
 */

import { test, expect, _electron as electron, ElectronApplication, Page, Locator } from '@playwright/test';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';

const EVIDENCE_DIR = path.join(__dirname, '../../docs/evidence/35');
const RELATIVE = 'context-menu-copy-relative-path';
const ABSOLUTE = 'context-menu-copy-absolute-path';
const SHOW = 'context-menu-show-in-file-manager';

let root: string;
let docs: string;
let guide: string;
let page1: string;
let outside: string;
let electronApp: ElectronApplication;
let page: Page;

function write(file: string, content: string): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

const row = (filePath: string): Locator => page.locator('.file-tree').getByTitle(filePath, { exact: true });
const tab = (name: string): Locator => page.locator('.tab-bar__tabs .tab:not(.tab--home)').filter({ hasText: name });
const entry = (id: string): Locator => page.getByTestId(id);

async function choose(item: Locator, id: string): Promise<void> {
  await item.click({ button: 'right' });
  await entry(id).click();
  await expect(entry(id)).toHaveCount(0); // the menu is gone
}
const copied = () => page.evaluate(() => (window as unknown as { copied: string[] }).copied);
const shown = () => electronApp.evaluate(() => (globalThis as unknown as { shown: string[] }).shown);

async function openInNewTab(filePath: string): Promise<void> {
  await page.evaluate((p) => {
    window.dispatchEvent(new CustomEvent('open-file-in-new-tab', { detail: { filePath: p } }));
  }, filePath);
  await expect(tab(path.basename(filePath, '.md'))).toHaveCount(1);
}

async function shot(name: string): Promise<void> {
  if (!process.env.EVIDENCE) return;
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE_DIR, `${name}.png`) });
}

test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'markread-35-'));
  docs = path.join(root, 'My docs');
  guide = path.join(docs, 'the guide');
  write(path.join(docs, 'README.md'), '# Readme\n\n```mermaid\nflowchart LR\n  A --> B\n```\n');
  page1 = write(path.join(guide, 'page one.md'), '# Page one\n');
  outside = write(path.join(root, 'elsewhere', 'outside.md'), '# Outside\n');

  electronApp = await electron.launch({
    args: [path.join(__dirname, '../../out/main/index.js'), `--user-data-dir=${path.join(root, 'user-data')}`],
    timeout: 60000,
  });
  page = await electronApp.firstWindow();
  await expect(page.locator('.folder-opener__button')).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });
  // Now and then Playwright loses its connection to the main process while the application starts
  await expect(async () => {
    await electronApp.evaluate(({ dialog, shell }, folder) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as typeof dialog.showOpenDialog;
      const list: string[] = [];
      (globalThis as unknown as { shown: string[] }).shown = list;
      shell.showItemInFolder = (p: string) => void list.push(p);
    }, docs);
  }).toPass({ timeout: 10000 });
  await page.evaluate(() => {
    const list: string[] = [];
    (window as unknown as { copied: string[] }).copied = list;
    navigator.clipboard.writeText = async (text: string) => void list.push(text);
  });
  await page.locator('.folder-opener__button').click();
  await row(guide).click();
  await expect(row(page1)).toBeVisible();
});

test.afterEach(async () => {
  // Now and then the application does not close: stop it then
  const stop = setTimeout(() => electronApp?.process().kill(), 5000);
  await electronApp?.close();
  clearTimeout(stop);
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test('AC1, AC2, AC3, AC7: the menu of a file and of a folder in the tree', async () => {
  await row(page1).click({ button: 'right' });
  await expect(entry(RELATIVE)).toBeVisible();
  await shot('file-menu');
  await page.keyboard.press('Escape');

  await choose(row(page1), RELATIVE);
  await expect(page.getByText('Copied: the guide/page one.md')).toBeVisible();
  await choose(row(guide), RELATIVE);
  await choose(row(page1), ABSOLUTE);
  await choose(row(guide), ABSOLUTE);
  expect(await copied()).toEqual(['the guide/page one.md', 'the guide', page1, guide]);

  await choose(row(page1), SHOW);
  await choose(row(guide), SHOW);
  await expect.poll(shown).toEqual([page1, guide]);
});

test('AC4: the menu of a tab', async () => {
  await openInNewTab(page1);
  await tab('page one').click({ button: 'right' });
  await expect(entry(RELATIVE)).toBeVisible();
  await shot('tab-menu');
  await page.keyboard.press('Escape');

  await choose(tab('page one'), RELATIVE);
  await choose(tab('page one'), ABSOLUTE);
  expect(await copied()).toEqual(['the guide/page one.md', page1]);
  await choose(tab('page one'), SHOW);
  await expect.poll(shown).toEqual([page1]);
});

test('AC5, AC6: a file outside the folders, and the tab of a diagram', async () => {
  await openInNewTab(outside);
  await tab('outside').click({ button: 'right' });
  await expect(entry(ABSOLUTE)).toBeVisible();
  await expect(entry(SHOW)).toBeVisible();
  await expect(entry(RELATIVE)).toHaveCount(0);
  await page.keyboard.press('Escape');

  await row(path.join(docs, 'README.md')).click();
  const diagram = page.locator('.markdown-viewer .mermaid, .markdown-viewer [class*="mermaid"]').filter({ has: page.locator('svg') }).first();
  await diagram.hover();
  await page.locator('button', { hasText: 'Tab' }).first().click();
  const diagramTab = page.locator('.tab-bar__tabs .tab--active');
  await expect(page.locator('.diagram-tab-view').first()).toBeVisible();
  await diagramTab.click({ button: 'right' });
  await expect(page.getByTestId('tab-context-menu')).toBeVisible();
  for (const id of [RELATIVE, ABSOLUTE, SHOW]) await expect(entry(id)).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.keyboard.press('Control+Alt+r');
  await expect(page.getByText('This tab has no file on this computer')).toBeVisible();
  expect(await shown()).toEqual([]);
});

test('AC6, AC7: the shortcut shows the file of the active tab, and a file that is gone gives a message', async () => {
  await openInNewTab(page1);
  await tab('page one').click();
  await page.keyboard.press('Control+Alt+r');
  await expect.poll(shown).toEqual([page1]);

  await page.keyboard.press('F1');
  await expect(page.getByText('Reveal in File Explorer')).toBeVisible();
  await page.keyboard.press('Escape');

  fs.rmSync(page1);
  await page.keyboard.press('Control+Alt+r');
  await expect(page.getByText(`File not found: ${page1}`)).toBeVisible();
  expect(await shown()).toEqual([page1]);
});

test('AC8: the whole menu is in the window', async () => {
  // Low, and narrow enough for the tab to be near the right edge
  await openInNewTab(page1);
  await page.setViewportSize({ width: 620, height: 340 });
  const inWindow = async (menu: Locator) => {
    const box = (await menu.boundingBox())!;
    const size = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(size.width);
    expect(box.y + box.height).toBeLessThanOrEqual(size.height);
  };
  await row(page1).click({ button: 'right' });
  await inWindow(page.getByTestId('file-tree-context-menu'));
  await shot('menu-in-low-window');
  await page.keyboard.press('Escape');
  await tab('page one').dispatchEvent('contextmenu', { button: 2, clientX: 610, clientY: 330 });
  await inWindow(page.getByTestId('tab-context-menu'));
  await page.keyboard.press('Escape');

  // Lower than the menu, as with a large zoom of the application: the last entry can be scrolled to
  await page.setViewportSize({ width: 620, height: 200 });
  await tab('page one').dispatchEvent('contextmenu', { button: 2, clientX: 300, clientY: 50 });
  await inWindow(page.getByTestId('tab-context-menu'));
  await entry(SHOW).click();
  await expect.poll(shown).toEqual([page1]);
  // A click fails when the title bar lies over the entry
  await tab('page one').dispatchEvent('contextmenu', { button: 2, clientX: 300, clientY: 50 });
  await page.getByTestId('tab-context-menu-close').click({ timeout: 3000 });
  await expect(tab('page one')).toHaveCount(0);
  await row(page1).dispatchEvent('contextmenu', { button: 2, clientX: 100, clientY: 150 });
  await inWindow(page.getByTestId('file-tree-context-menu'));
  await page.getByTestId('file-context-menu-open-new-tab').click({ timeout: 3000 });
  await expect(tab('page one')).toHaveCount(1);
  await row(page1).dispatchEvent('contextmenu', { button: 2, clientX: 100, clientY: 150 });
  await page.getByTestId('file-context-menu-open').click({ timeout: 3000 });
  await expect(page.getByTestId('file-tree-context-menu')).toHaveCount(0);
});

test('AC7: a long path stays in the message', async () => {
  const long = write(path.join(docs, `${'longname'.repeat(14)}.md`), '# Long\n');
  await openInNewTab(long);
  await choose(page.locator('.tab-bar__tabs .tab').last(), ABSOLUTE);
  const close = page.locator('.toast__close');
  await expect(close).toBeVisible();
  const [box, toast] = [(await close.boundingBox())!, (await page.locator('.toast').boundingBox())!];
  expect(box.x + box.width).toBeLessThanOrEqual(toast.x + toast.width);
  expect(toast.x + toast.width).toBeLessThanOrEqual(1280);
});
