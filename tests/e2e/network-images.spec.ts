/**
 * An image of a document on another computer in the network is not loaded.
 *
 * Drives the built application (run `npm run build` first):
 *   npx playwright test tests/e2e/network-images.spec.ts
 *
 * The name blocked.invalid can never exist, so no computer is asked for anything.
 */

import { test, expect, _electron as electron, ElectronApplication, Page } from '@playwright/test';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';

test.skip(process.platform !== 'win32', 'network paths of Windows');

const SHARE = 'blocked.invalid/share';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

let root: string;
let electronApp: ElectronApplication;
let page: Page;

test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'markread-net-'));
  fs.writeFileSync(path.join(root, 'local.png'), PNG);
  fs.writeFileSync(path.join(root, 'local bg.png'), PNG);
  fs.writeFileSync(path.join(root, 'README.md'), [
    '# Readme',
    '![local](local.png)',
    `![markdown](//${SHARE}/markdown.png)`,
    `<img alt="html" src="\\\\${SHARE}/html.png">`,
    `<div style="background-image: url(file://${SHARE}/style.png)">A box</div>`,
  ].join('\n\n'));

  electronApp = await electron.launch({
    args: [path.join(__dirname, '../../out/main/index.js'), `--user-data-dir=${path.join(root, 'user-data')}`],
    timeout: 60000,
  });
  page = await electronApp.firstWindow();
  await expect(page.locator('.folder-opener__button')).toBeVisible();
  // Now and then Playwright loses its connection to the main process while the application starts
  await expect(async () => {
    await electronApp.evaluate(({ dialog, session }, folder) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as typeof dialog.showOpenDialog;
      const failed: string[] = [];
      (globalThis as unknown as { failed: string[] }).failed = failed;
      session.defaultSession.webRequest.onErrorOccurred(({ url, error }) => void failed.push(`${url} ${error}`));
    }, root);
  }).toPass({ timeout: 10000 });
  await page.locator('.folder-opener__button').click();
  await expect(page.locator('.markdown-viewer__buffer--active h1')).toHaveText('Readme');
});

test.afterEach(async () => {
  // Now and then the application does not close: stop it then
  const stop = setTimeout(() => electronApp?.process().kill(), 5000);
  await electronApp?.close();
  clearTimeout(stop);
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test('the page asks for no image in the network, and says so', async () => {
  const content = page.locator('.markdown-viewer__buffer--active');
  await expect(content.getByAltText('local', { exact: true })).toHaveJSProperty('naturalWidth', 1);
  await expect(content.getByAltText('Image on another computer in the network, not loaded')).toHaveCount(2);

  const failed = () => electronApp.evaluate(() =>
    (globalThis as unknown as { failed: string[] }).failed.filter((line) => line.includes('blocked.invalid')));
  await expect.poll(async () => (await failed()).join('\n')).toContain('style.png');
  for (const line of await failed()) expect(line).toContain('ERR_BLOCKED_BY_CLIENT');
  for (const name of ['markdown', 'html', 'style']) expect((await failed()).join('\n')).toContain(`${name}.png`);
});

test('no other way in: an mdfile address, looking up an image, and copying one', async () => {
  const status = (url: string) => electronApp.evaluate(async ({ session }, address) =>
    (await session.defaultSession.fetch(address)).status, url);
  expect(await status(`mdfile:///%2F%2F${SHARE}/a.png`)).toBe(403);
  expect(await status(`mdfile:///%5C%5C${SHARE}/a.png`)).toBe(403);
  // These become a path in the network only when `..` is worked out
  expect(await status(`mdfile:///%5C%5C%3F%5C%5CC:%5C..%5C${SHARE}/a.png`)).toBe(403);
  expect(await status(`mdfile:///%5C%5C.%5C%5CC:%5C..%5C..%5CUNC%5C${SHARE}/a.png`)).toBe(403);
  expect(await status(`mdfile:///${encodeURI(path.join(root, 'local bg.png').replace(/\\/g, '/'))}`)).toBe(200);

  // Windows opens `linked.` as `linked`, so a link could hide behind the dot
  fs.symlinkSync(root, path.join(root, 'linked'), 'junction');
  const linked = (name: string) => `mdfile:///${encodeURI(path.join(root, name, 'local.png').replace(/\\/g, '/'))}`;
  expect(await status(linked('linked'))).toBe(200);
  expect(await status(linked('linked.'))).toBe(403);

  // The window would follow a shortcut of Windows
  const shortcut = path.join(root, 'shortcut.lnk');
  await electronApp.evaluate(({ shell }, [link, target]) => shell.writeShortcutLink(link, { target }), [shortcut, path.join(root, 'local.png')]);
  expect(fs.existsSync(shortcut)).toBe(true);
  expect(await status(`mdfile:///${encodeURI(shortcut.replace(/\\/g, '/'))}`)).toBe(403);

  const result = await page.evaluate(({ basePath, relativePath }) =>
    (window as unknown as { electronAPI: { file: { resolvePath: (p: unknown) => Promise<unknown> } } })
      .electronAPI.file.resolvePath({ basePath, relativePath }), { basePath: path.join(root, 'README.md'), relativePath: `//${SHARE}/a.png` });
  expect(result).toMatchObject({ success: false, isRefused: true });

  // What the copy and save buttons of an image use
  const copied = await page.evaluate((src) =>
    (window as unknown as { exportApi: { readImage: (p: unknown) => Promise<unknown> } }).exportApi.readImage({ src }),
  `file://${SHARE}/a.png`);
  expect(copied).toMatchObject({ success: false, error: expect.stringContaining('another computer in the network') });
});

// These names are this computer itself, and the share does not exist
test('a computer that the reader opened something from may be used', async () => {
  const lookUp = (host: string) => page.evaluate((payload) =>
    (window as unknown as { electronAPI: { file: { resolvePath: (p: unknown) => Promise<unknown> } } })
      .electronAPI.file.resolvePath(payload), { basePath: path.join(root, 'README.md'), relativePath: `//${host}/no-such-share/a.png` });
  const open = (method: string, payload: unknown) => page.evaluate(([name, data]) =>
    (window as unknown as { electronAPI: { file: Record<string, (p: unknown) => Promise<unknown>> } })
      .electronAPI.file[name as string](data), [method, payload]);

  const ways: [string, string, string][] = [
    ['localhost', 'read', 'filePath'], ['127.0.0.1', 'getFolderTree', 'folderPath'], ['127.0.0.2', 'getDirectoryListing', 'directoryPath'],
  ];
  for (const [host, method, name] of ways) {
    expect(await lookUp(host)).toMatchObject({ isRefused: true });
    await open(method, { includeHidden: false, [name]: `//${host}/no-such-share/docs` });
    expect(await lookUp(host)).toMatchObject({ success: true, exists: false });
  }
});
