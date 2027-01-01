/**
 * Issue #47: the error screen of a document that could not be drawn stayed when another document
 * was opened, and its Retry button gave an empty page.
 *
 * Drives the built application (run `npm run build` first):
 *   npx playwright test tests/e2e/issue-47-render-error.spec.ts
 *
 * The application gets its own user data folder.
 */

import { test, expect, _electron as electron, ElectronApplication, Page, Locator } from '@playwright/test';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';

const BROKEN = '<div class="mermaid-diagram" data-mermaid-code="%"></div>\n';
const LONG = `# Long\n\n\`\`\`mermaid\ngraph LR\n  A --> B\n\`\`\`\n\n${
  Array.from({ length: 60 }, (_, i) => `## Part ${i}\n\nSome text.\n`).join('\n')}`;

let root: string;
let folder: string;
let electronApp: ElectronApplication;
let page: Page;

const shown = (): Locator => page.locator('.markdown-viewer__buffer--active');
const heading = (): Locator => shown().locator('h1');
const errorScreen = (): Locator => page.getByText('Failed to Render Markdown');
const open = (name: string) => page.locator('.file-tree').getByTitle(path.join(folder, name), { exact: true }).click();

test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'markread-47-'));
  folder = path.join(root, 'Folder');
  fs.mkdirSync(folder);
  const write = (name: string, text: string) => fs.writeFileSync(path.join(folder, name), text);
  write('README.md', '# Readme\n\n[To other](other.md)\n\n[To part 40](long.md#part-40)\n');
  write('long.md', LONG);
  write('other.md', '# Other\n\n[To readme](README.md)\n\n```mermaid\ngraph LR\n  A --> B\n```\n');
  write('bad.md', `# Bad\n\n${BROKEN}`);

  electronApp = await electron.launch({
    args: [path.join(__dirname, '../../out/main/index.js'), `--user-data-dir=${path.join(root, 'user-data')}`],
    timeout: 60000,
  });
  page = await electronApp.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator('.folder-opener__button')).toBeVisible();
  // Playwright can lose its connection to the main process while the application starts
  await expect(() => electronApp.evaluate(({ dialog }, chosen) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog;
  }, folder)).toPass({ timeout: 10000 });
  await page.locator('.folder-opener__button').click();
  await expect(heading()).toHaveText('Readme');
});

test.afterEach(async () => {
  await electronApp?.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

/** Links and the buttons of a diagram work in `other.md`, which is showing */
async function expectOtherToWork(): Promise<void> {
  await expect(shown().locator('.mermaid-diagram svg').first()).toBeVisible();
  await shown().locator('.mermaid-diagram').hover();
  await shown().locator('.mermaid-diagram [data-action="open-tab"]').click();
  await expect(page.locator('.tab-bar__tabs .tab:not(.tab--home)')).toHaveCount(2);
  await page.locator('.tab-bar__tabs .tab:not(.tab--home)').first().click();
  await expect(heading()).toHaveText('Other');
  await shown().getByText('To readme').click();
  await expect(heading()).toHaveText('Readme');
  await expect(errorScreen()).toHaveCount(0);
}

test('AC1, AC3: another document opens from the error screen, and works', async () => {
  // Documents are drawn in two elements in turn; an extra one makes the second round use the other
  for (const next of ['README.md', 'other.md']) {
    await open('bad.md');
    await expect(errorScreen()).toBeVisible();
    await expect(page.getByText('URI malformed')).toBeVisible();
    await open(next);
    await expect(errorScreen()).toHaveCount(0);
    await expect(heading()).toHaveText(next === 'other.md' ? 'Other' : 'Readme');
    if (next === 'README.md') {
      await open('long.md');
      await expect(heading()).toHaveText('Long');
    }
  }
  await expectOtherToWork();
});

test('AC2, AC3: Retry draws the document again, or shows the error screen again', async () => {
  await breakDiagrams();
  await open('other.md');
  await expect(page.getByText('broken for the test')).toBeVisible();
  const retry = page.getByRole('button', { name: 'Retry' });
  for (let i = 0; i < 2; i++) {
    await retry.click();
    await page.waitForTimeout(500);
    await expect(errorScreen()).toBeVisible();
  }

  await repairDiagrams();
  await retry.click();
  await expect(errorScreen()).toHaveCount(0);
  await expect(heading()).toHaveText('Other');
  await expectOtherToWork();
});

test('Retry shows the heading of the link that was followed, and the scrollbar', async () => {
  await breakDiagrams();
  await shown().getByText('To part 40').click();
  await expect(errorScreen()).toBeVisible();
  await page.waitForTimeout(500);
  await repairDiagrams();
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(shown().getByRole('heading', { name: 'Part 40' })).toBeInViewport();
  await expect(page.locator('.custom-scrollbar--vertical')).toBeVisible();
});

test('a document that is broken and corrected on disk keeps its scroll position', async () => {
  await open('long.md');
  await expect(heading()).toHaveText('Long');
  await shown().evaluate((element) => { element.scrollTop = 1500; });
  await page.waitForTimeout(500);
  fs.writeFileSync(path.join(folder, 'long.md'), `${LONG}\n${BROKEN}`);
  await expect(errorScreen()).toBeVisible({ timeout: 10000 });
  await page.waitForTimeout(500);
  fs.writeFileSync(path.join(folder, 'long.md'), `${LONG}\nThe end.\n`);
  await expect(shown().getByText('The end.')).toBeAttached({ timeout: 10000 });
  await expect.poll(() => shown().evaluate((element) => Math.round(element.scrollTop))).toBe(1500);
  await expect(page.locator('.custom-scrollbar--vertical')).toBeVisible();
});

/** Drawing a diagram fails until `repairDiagrams` */
async function breakDiagrams(): Promise<void> {
  await page.evaluate(() => {
    const decode = window.decodeURIComponent;
    const state = window as unknown as { isBroken: boolean };
    state.isBroken = true;
    window.decodeURIComponent = (text) => {
      if (state.isBroken && text.includes('graph')) throw new Error('broken for the test');
      return decode(text);
    };
  });
}

const repairDiagrams = () =>
  page.evaluate(() => { (window as unknown as { isBroken: boolean }).isBroken = false; });

test('a document that is corrected on disk takes the place of its error screen', async () => {
  await open('bad.md');
  await expect(errorScreen()).toBeVisible();
  await expect(page.locator('.outline-panel').getByText('Bad')).toHaveCount(0);
  fs.writeFileSync(path.join(folder, 'bad.md'), '# Good\n');
  await expect(heading()).toHaveText('Good', { timeout: 10000 });
  await expect(errorScreen()).toHaveCount(0);
});
