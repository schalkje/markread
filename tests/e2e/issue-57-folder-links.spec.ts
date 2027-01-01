/**
 * Changes on disk in an open folder, and links in it (issue #57).
 *
 * Drives the built application (run `npm run build` first):
 *   npx playwright test tests/e2e/issue-57-folder-links.spec.ts
 */

import { test, expect, _electron as electron, ElectronApplication, Page } from '@playwright/test';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';

test.skip(process.platform !== 'win32', 'junctions of Windows');

let root: string;
let real: string; // The folder itself
let electronApp: ElectronApplication;
let page: Page;

const write = (name: string, text: string) => fs.writeFileSync(path.join(real, name), text);
const heading = () => page.locator('.markdown-viewer__buffer--active h1');

/** The events since the last call, as `add sub\a.md`, each once and sorted */
const events = (folder: string) => page.evaluate((prefix) => [...new Set(
  (window as unknown as { events: { eventType: string; filePath: string }[] }).events
    .map(({ eventType, filePath }) => `${eventType} ${filePath.startsWith(prefix) ? filePath.slice(prefix.length) : filePath}`))].sort(),
`${folder}\\`);
const clear = () => page.evaluate(() => { (window as unknown as { events: unknown[] }).events = []; });

/** What happens on disk, and the events that it gives */
async function expectEvents(folder: string, action: () => void, expected: string[]): Promise<void> {
  await clear();
  action();
  await expect.poll(() => events(folder), { timeout: 8000 }).toEqual([...expected].sort());
  await page.waitForTimeout(1800); // And nothing more, also from a slow watcher
  expect(await events(folder)).toEqual([...expected].sort());
}

async function open(folder: string): Promise<void> {
  await expect(async () => {
    await electronApp.evaluate(({ dialog }, chosen) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog;
    }, folder);
  }).toPass({ timeout: 10000 });
  await page.locator('.folder-opener__button').click();
  await expect(heading()).toHaveText('Readme');
  await page.evaluate(() => {
    const target = window as unknown as { events: unknown[] };
    target.events = [];
    window.addEventListener('file:changed', (e) => target.events.push((e as CustomEvent).detail));
  });
  await page.waitForTimeout(1500); // The watcher starts
}

test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'markread-57-'));
  real = path.join(root, 'docs');
  for (const folder of ['docs', 'docs/sub', 'docs/node_modules', 'outside']) fs.mkdirSync(path.join(root, folder));
  write('README.md', '# Readme\n');
  write('sub/a.md', '# A\n');
  write('sub/b.md', '# B\n');
  electronApp = await electron.launch({
    args: [path.join(__dirname, '../../out/main/index.js'), `--user-data-dir=${path.join(root, 'user-data')}`],
    timeout: 60000,
  });
  page = await electronApp.firstWindow();
  await expect(page.locator('.folder-opener__button')).toBeVisible();
});

test.afterEach(async () => {
  // Now and then the application does not close: stop it then
  const stop = setTimeout(() => electronApp?.process().kill(), 5000);
  await electronApp?.close();
  clearTimeout(stop);
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

for (const kind of ['folder', 'link to a folder']) {
  test(`AC2: changes in a ${kind} are followed`, async () => {
    const folder = kind === 'folder' ? real : path.join(root, 'link');
    if (folder !== real) fs.symlinkSync(real, folder, 'junction');
    await open(folder);

    await expectEvents(folder, () => write('sub/a.md', '# A changed\n'), ['change sub\\a.md']);
    await expectEvents(folder, () => write('sub/new.md', '# New\n'), ['add sub\\new.md']);
    await expectEvents(folder, () => fs.rmSync(path.join(real, 'sub/new.md')), ['unlink sub\\new.md']);
    await expectEvents(folder, () => fs.renameSync(path.join(real, 'sub'), path.join(real, 'moved')),
      ['unlink sub\\a.md', 'unlink sub\\b.md', 'add moved\\a.md', 'add moved\\b.md']);
    await expectEvents(folder, () => write('moved/b.md', '# B changed\n'), ['change moved\\b.md']);
    await expectEvents(folder, () => fs.rmSync(path.join(real, 'moved'), { recursive: true }),
      ['unlink moved\\a.md', 'unlink moved\\b.md']);
    await expectEvents(folder, () => {
      write('notes.txt', 'text');
      write('node_modules/x.md', '# X\n');
    }, []);

    // As many editors save: through another file
    write('README.tmp', '# Saved\n');
    fs.renameSync(path.join(real, 'README.tmp'), path.join(real, 'README.md'));
    await expect(heading()).toHaveText('Saved', { timeout: 8000 });
  });
}

test('AC2: a folder with files that is moved into the folder gives its files', async () => {
  fs.mkdirSync(path.join(root, 'outside/deep/er'), { recursive: true });
  fs.writeFileSync(path.join(root, 'outside/deep/er/c.md'), '# C\n');
  await open(real);
  await expectEvents(real, () => fs.renameSync(path.join(root, 'outside/deep'), path.join(real, 'deep')), ['add deep\\er\\c.md']);
});

test('AC1: what is behind a link in the folder is not followed', async () => {
  fs.writeFileSync(path.join(root, 'outside/o.md'), '# O\n');
  fs.symlinkSync(path.join(root, 'outside'), path.join(real, 'linked'), 'junction');
  await open(real);
  await expectEvents(real, () => fs.writeFileSync(path.join(root, 'outside/o.md'), '# O changed\n'), []);
  await expectEvents(real, () => fs.symlinkSync(path.join(root, 'outside'), path.join(real, 'later'), 'junction'), []);
  await expectEvents(real, () => write('sub/a.md', '# A changed\n'), ['change sub\\a.md']);
});
