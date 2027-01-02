/**
 * Issue #81: a button for the outline, which stays away where there is nothing to list.
 *
 * Drives the built application (run `npm run build` first):
 *   npx playwright test tests/e2e/outline-button.spec.ts
 *
 * With EVIDENCE=1 it also saves the screenshots in docs/evidence/issue-81/.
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
const outline = (): Locator => page.locator('.outline-panel');
const button = (): Locator => page.locator('.tab-bar').getByRole('button', { name: 'Outline', exact: true });
const inTree = (name: string): Locator => page.locator('.file-tree').getByTitle(path.join(folder, name), { exact: true });
const press = (keys: string) => page.keyboard.press(keys);

async function open(name: string, title: string): Promise<void> {
  await inTree(name).click();
  await expect(heading()).toHaveText(title);
}

async function shot(name: string): Promise<void> {
  if (!process.env.EVIDENCE) return;
  const target = path.join(__dirname, '../../docs/evidence/issue-81');
  fs.mkdirSync(target, { recursive: true });
  await page.mouse.move(600, 600);
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(target, `${name}.png`) });
}

async function start(): Promise<void> {
  ({ electronApp, page } = await startApp(root));
  await electronApp.evaluate(({ dialog }, chosen) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog;
  }, folder);
  await page.locator('.folder-opener__button').click();
  await expect(heading()).toHaveText('Readme');
}

const sections = (title: string) =>
  `# ${title}\n\n${[1, 2, 3, 4, 5, 6].map((n) => `## ${title} part ${n}\n\n${'Some text to read. '.repeat(40)}\n`).join('\n')}`;

test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'markread-81-'));
  folder = path.join(root, 'Folder');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'README.md'), sections('Readme'));
  fs.writeFileSync(path.join(folder, 'other.md'), sections('Other'));
  fs.writeFileSync(path.join(folder, 'short.md'), '# Short\n\nOne heading.\n');
  fs.writeFileSync(path.join(folder, 'notes.md'), `Notes\n\n${`${'Some words to read. '.repeat(40)}\n\n`.repeat(60)}`);
  fs.writeFileSync(path.join(folder, 'long.md'), sections('Long').repeat(6));
  fs.writeFileSync(path.join(folder, 'gone.md'), sections('Gone'));
  fs.writeFileSync(path.join(folder, 'diagram.md'), '# Diagram\n\n```mermaid\ngraph TD\n  A --> B\n```\n\n## More\n');
  await start();
});

test.afterEach(async () => {
  await stopApp(electronApp);
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test('AC1: the button shows and hides the outline, and stays in its place', async () => {
  await expect(outline()).toHaveCount(0);
  await expect(button()).toHaveAttribute('aria-pressed', 'false');
  await shot('hidden');
  const place = (await button().boundingBox())!;
  const clickThere = () => page.mouse.click(place.x + place.width / 2, place.y + place.height / 2);

  await clickThere();
  await expect(outline()).toBeVisible();
  await expect(button()).toHaveAttribute('aria-pressed', 'true');
  expect(await button().boundingBox()).toEqual(place);
  await shot('shown');

  await clickThere();
  await expect(outline()).toHaveCount(0);
  await expect(button()).toHaveAttribute('aria-pressed', 'false');

  await press('Control+Alt+o');
  await expect(button()).toHaveAttribute('aria-pressed', 'true');
  await outline().getByRole('button', { name: 'Close outline' }).click();
  await expect(button()).toHaveAttribute('aria-pressed', 'false');
});

test('AC2: the outline is away where there is nothing to list, and returns', async () => {
  await button().click();
  await expect(outline()).toBeVisible();

  await open('short.md', 'Short');
  await expect(outline()).toHaveCount(0);
  await shot('unavailable');
  await open('other.md', 'Other');
  await expect(outline().getByText('Other part 3')).toBeVisible();

  await page.locator('.tab--home').click();
  await expect(outline()).toHaveCount(0);
  await page.locator('.tab', { hasText: 'other' }).click();
  await expect(outline().getByText('Other part 3')).toBeVisible();

  await open('diagram.md', 'Diagram');
  await expect(outline()).toBeVisible();
  await shown().locator('.mermaid-diagram').hover();
  await shown().locator('.mermaid-diagram [data-action="open-tab"]').click();
  await expect(page.locator('.diagram-tab-view')).toBeVisible();
  await expect(outline()).toHaveCount(0);
  await expect(button()).toHaveAttribute('aria-disabled', 'true');
  await page.locator('.tab', { hasText: 'diagram' }).first().click();
  await expect(outline()).toBeVisible();

  await electronApp.evaluate(({ ipcMain }) => {
    type Handler = (event: unknown, payload: { filePath: string }) => Promise<unknown>;
    const original = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers.get('file:read')!;
    ipcMain.removeHandler('file:read');
    ipcMain.handle('file:read', async (event, payload) =>
      payload.filePath.endsWith('gone.md') ? { success: false, error: 'The drive is away' } : original(event, payload));
  });
  await inTree('gone.md').click();
  await expect(page.locator('.markdown-viewer__error')).toBeVisible();
  await expect(outline()).toHaveCount(0);

  // The choice is kept, also while the outline is away
  await page.waitForTimeout(700);
  await stopApp(electronApp);
  await start();
  await expect(outline().getByText('Readme part 3')).toBeVisible();
});

test('AC3: where there is nothing to list, the button says why and the choice stays', async () => {
  await button().click();
  await open('short.md', 'Short');
  await expect(button()).toHaveAttribute('aria-disabled', 'true');
  await expect(button()).toHaveAttribute('title', /too few headings/);
  await expect(button()).toHaveAttribute('aria-pressed', 'false');

  for (const use of [() => button().click({ force: true }), () => press('Control+Alt+o'), () => press('Control+g')]) {
    await use();
    await expect(page.locator('.toast').last()).toContainText('too few headings');
    await expect(outline()).toHaveCount(0);
    await page.locator('.toast').last().getByRole('button').click();
    await expect(page.locator('.toast')).toHaveCount(0);
  }
  await open('other.md', 'Other');
  await expect(outline()).toBeVisible();

  await button().click();
  await open('short.md', 'Short');
  await press('Control+Alt+o');
  await open('README.md', 'Readme');
  await expect(outline()).toHaveCount(0);
});

test('AC4: on the left, one shortcut shows the outline with the sidebar', async () => {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('outline:toggle-position')));
  await button().click();
  await expect(page.locator('.sidebar .outline-panel')).toBeVisible();
  await page.getByTitle('Toggle Sidebar').click();
  await expect(outline()).toHaveCount(0);
  await expect(button()).toHaveAttribute('aria-pressed', 'false');

  await press('Control+Alt+o');
  await expect(page.locator('.sidebar .outline-panel')).toBeVisible();
  await press('Control+Alt+o');
  await expect(outline()).toHaveCount(0);
  await expect(page.locator('.sidebar')).toBeVisible();
});

test('AC5: the outline stays while documents change, and does not take the focus', async () => {
  await press('Control+g');
  await expect(page.locator('.outline-panel__filter-input')).toBeFocused();
  await page.evaluate(() => {
    const seen = ((window as unknown as { gone: number }).gone = 0);
    new MutationObserver(() => {
      if (!document.querySelector('.outline-panel')) (window as unknown as { gone: number }).gone++;
    }).observe(document.body, { childList: true, subtree: true });
    return seen;
  });
  const timesGone = () => page.evaluate(() => (window as unknown as { gone: number }).gone);
  await open('other.md', 'Other');
  await open('README.md', 'Readme');
  await open('other.md', 'Other');
  await expect(outline().getByText('Other part 3')).toBeVisible();
  expect(await timesGone()).toBe(0);

  await open('short.md', 'Short');
  await expect(outline()).toHaveCount(0);
  await open('other.md', 'Other');
  await expect(outline()).toBeVisible();
  await page.waitForTimeout(200);
  await expect(page.locator('.outline-panel__filter-input')).not.toBeFocused();
});

test('AC5: a tab keeps its reading position when the outline comes and goes', async () => {
  const position = () => shown().evaluate((element) => Math.round(element.scrollTop));
  const show = async (name: string, top?: number) => {
    await page.locator('.tab', { hasText: name }).click();
    await expect(outline()).toHaveCount(name === 'long' ? 1 : 0);
    await page.waitForTimeout(1500); // The page is drawn and its position restored
    if (top === undefined) return;
    await shown().evaluate((element, top) => { element.scrollTop = top; }, top);
    await page.waitForTimeout(300);
  };
  await button().click();
  for (const name of ['notes', 'long']) {
    await page.evaluate((filePath) => {
      window.dispatchEvent(new CustomEvent('open-file-in-new-tab', { detail: { filePath } }));
    }, path.join(folder, `${name}.md`));
    await expect(page.locator('.tab', { hasText: name })).toHaveCount(1);
  }
  await show('notes', 3000);
  await show('long', 1500);
  await show('notes');
  expect(await position()).toBe(3000);
  await show('long');
  expect(await position()).toBe(1500);
  await show('notes');
  expect(await position()).toBe(3000);
});
