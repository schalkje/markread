/**
 * Issue #69: "Copied as PNG" also showed when Windows had refused the clipboard.
 *
 * Drives the built application (run `npm run build` first):
 *   npx playwright test tests/e2e/issue-69-copy-message.spec.ts
 *
 * The clipboard is replaced by a stand-in, so that the tests do not take what the user copied. Only
 * with REAL_CLIPBOARD=1 the last test uses the clipboard of the computer, and replaces what is on it.
 */

import { test, expect, ElectronApplication, Page, Locator } from '@playwright/test';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { startApp, stopApp } from './app';

const DIAGRAM = '# Readme\n\n```mermaid\ngraph TD\n  A[Start] --> B[End]\n```\n\n![A picture](picture.png)\n';

let root: string;
let electronApp: ElectronApplication;
let page: Page;

const viewer = (): Locator => page.locator('.markdown-viewer__buffer--active');
const toast = (): Locator => page.locator('.toast').last();
type Stand = { png: string | null };

/** What Windows does with a picture that is copied */
async function standIn(works: boolean): Promise<void> {
  await page.exposeFunction('keepPicture', (png: string) => electronApp.evaluate((_api, png) => {
    (globalThis as unknown as Stand).png = png;
  }, works ? png : null));
  await page.evaluate((works) => {
    navigator.clipboard.write = async ([item]) => {
      if (!works) return;
      const bytes = new Uint8Array(await (await item.getType('image/png')).arrayBuffer());
      await (window as unknown as { keepPicture: (png: string) => Promise<void> })
        .keepPicture(btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join('')));
    };
  }, works);
}

async function copy(what: 'diagram' | 'image'): Promise<void> {
  const target = what === 'diagram' ? viewer().locator('.mermaid-diagram') : viewer().getByAltText('A picture');
  await target.scrollIntoViewIfNeeded();
  await target.hover();
  const buttons = what === 'diagram' ? viewer().locator('.mermaid-diagram') : page.locator('.image-overlay');
  await buttons.locator('[data-action="copy-png"]').click();
}

test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'markread-69-'));
  const docs = path.join(root, 'docs');
  fs.mkdirSync(docs);
  fs.writeFileSync(path.join(docs, 'README.md'), DIAGRAM);
  ({ electronApp, page } = await startApp(root));
  await expect(page.locator('.folder-opener__button')).toBeVisible();
  const png = await electronApp.evaluate(({ dialog, clipboard, nativeImage }, { docs, isReal }) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [docs] })) as typeof dialog.showOpenDialog;
    const state = Object.assign(globalThis as unknown as Stand, { png: null });
    if (!isReal) {
      clipboard.readImage = () => (state.png ? nativeImage.createFromBuffer(Buffer.from(state.png, 'base64')) : nativeImage.createEmpty());
    }
    // Colours that run, and one part that can be seen through
    const pixels = Buffer.alloc(300 * 200 * 4);
    for (let i = 0; i < pixels.length; i += 4) {
      const alpha = i % 1200 < 400 ? 120 : 255;
      pixels.set([(i >> 4) % alpha, (i >> 8) % alpha, 60, alpha], i);
    }
    return nativeImage.createFromBitmap(pixels, { width: 300, height: 200 }).toPNG().toString('base64');
  }, { docs, isReal: !!process.env.REAL_CLIPBOARD });
  fs.writeFileSync(path.join(docs, 'picture.png'), Buffer.from(png, 'base64'));
  await page.locator('.folder-opener__button').click();
  await expect(viewer().locator('.mermaid-diagram svg').first()).toBeVisible();
  await expect.poll(() => viewer().getByAltText('A picture').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(300);
  await page.waitForTimeout(700);
});

test.afterEach(async () => {
  await stopApp(electronApp);
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

for (const what of ['diagram', 'image'] as const) {
  test(`AC1: copying the ${what} says so when Windows refuses the clipboard`, async () => {
    test.skip(!!process.env.REAL_CLIPBOARD);
    await standIn(false);
    await copy(what);
    await expect(toast()).toContainText('could not be copied');
    await expect(page.getByText('Copied as PNG')).toHaveCount(0);
  });

  test(`AC2: copying the ${what} says so when it is on the clipboard`, async () => {
    test.skip(!!process.env.REAL_CLIPBOARD);
    await standIn(true);
    await copy(what);
    await expect(toast()).toContainText('Copied as PNG');
  });

  test(`AC2: with a real clipboard, the ${what} is on it`, async () => {
    test.skip(!process.env.REAL_CLIPBOARD, 'Replaces what the user copied');
    await electronApp.evaluate(({ clipboard }) => clipboard.clear());
    await copy(what);
    await expect(toast()).toContainText('Copied as PNG');
    expect(await electronApp.evaluate(({ clipboard }) => clipboard.readImage().isEmpty())).toBe(false);
  });
}
