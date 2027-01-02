/**
 * Zooming, dragging and scrolling a document.
 *
 * Drives the built application (run `npm run build` first):
 *   npx playwright test tests/e2e/navigation.spec.ts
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

/** The size in which the document is drawn, as a percentage */
const size = (): Promise<number> => shown().locator('.markdown-viewer__content').evaluate((content) =>
  Math.round(new DOMMatrix(getComputedStyle(content).transform).a * 100));
const place = (): Promise<{ left: number; top: number }> => shown().evaluate((buffer) =>
  ({ left: buffer.scrollLeft, top: buffer.scrollTop }));
const top = async (): Promise<number> => (await place()).top;

/** Waits until scrolling has ended for a while: a key pressed sooner can be lost (issue #87) */
async function settle(): Promise<void> {
  for (let last = NaN, now = await top(), same = 0; same < 4; last = now, now = await top()) {
    same = now === last ? same + 1 : 0;
    await page.waitForTimeout(100);
  }
}

async function press(keys: string, expected: number): Promise<void> {
  await page.keyboard.press(keys);
  await expect.poll(size).toBe(expected);
}

/** Drags the document from the middle of the viewer */
async function drag(dx: number, dy: number): Promise<void> {
  const box = (await page.locator('.markdown-viewer').boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 5 });
  await page.mouse.up();
}

test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'markread-e2e-'));
  folder = path.join(root, 'Folder');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'README.md'),
    `# Readme\n\n${`## Section\n\n${'Some words to read. '.repeat(20)}\n\n`.repeat(50)}`);
  ({ electronApp, page } = await startApp(root));
  await electronApp.evaluate(({ dialog }, chosen) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog;
  }, folder);
  await page.locator('.folder-opener__button').click();
  await expect(shown().locator('h1')).toHaveText('Readme');
});

test.afterEach(async () => {
  await stopApp(electronApp);
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test('Ctrl+= and Ctrl+- change the size of the document by 10%, and Ctrl+0 resets it', async () => {
  expect(await size()).toBe(100);
  await press('Control+=', 110);
  await press('Control+=', 120);
  await press('Control+-', 110);
  await press('Control+0', 100);
  await press('Control+-', 90);
});

test('the size of a document stays between 10% and 2000%', async () => {
  for (let level = 90; level >= 10; level -= 10) await press('Control+-', level);
  await page.keyboard.press('Control+-');
  await press('Control+=', 20); // From 10, so the step before did nothing

  await page.keyboard.press('Control+0');
  for (let step = 0; step < 195; step++) await page.keyboard.press('Control+=');
  await expect.poll(size).toBe(2000);
  await press('Control+-', 1990);
});

test('a document that is zoomed in can be dragged', async () => {
  await press('Control+=', 110);
  await press('Control+=', 120);
  await shown().evaluate((buffer) => buffer.scrollTo(0, 500));
  await settle();
  const before = await place();

  await drag(-60, -150);
  expect(await place()).toEqual({ left: before.left + 60, top: before.top + 150 });
  await drag(0, 100);
  expect(await top()).toBe(before.top + 50);
});

test('at 100% dragging does not move the document', async () => {
  await shown().evaluate((buffer) => buffer.scrollTo(0, 500));
  await settle();
  await drag(-60, -150);
  expect(await place()).toEqual({ left: 0, top: 500 });
});

test('Page Down, Page Up, End and Home scroll the document', async () => {
  await shown().click();
  await page.keyboard.press('PageDown');
  await expect.poll(top).toBeGreaterThan(300);
  await settle();
  await page.keyboard.press('PageUp');
  await expect.poll(top).toBe(0);
  await settle();
  await page.keyboard.press('End');
  await expect.poll(() => shown().evaluate((buffer) =>
    buffer.scrollHeight - buffer.clientHeight - buffer.scrollTop)).toBeLessThan(2);
  await settle();
  await page.keyboard.press('Home');
  await expect.poll(top).toBe(0);
});
