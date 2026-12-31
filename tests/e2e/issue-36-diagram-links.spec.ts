/**
 * Issue #36: a link in a Mermaid diagram opened a web page inside MarkRead.
 *
 * Drives the built application (run `npm run build` first):
 *   npx playwright test tests/e2e/issue-36-diagram-links.spec.ts
 * Set EVIDENCE=1 to write screenshots to docs/evidence/36/.
 *
 * The application gets its own user data folder, so the test never touches the settings of an
 * installed MarkRead. The folder dialog and the browser are replaced by stubs.
 */

import { test, expect, _electron as electron, ElectronApplication, Page, Locator } from '@playwright/test';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';

const EVIDENCE_DIR = path.join(__dirname, '../../docs/evidence/36');
const ADDRESS = 'https://example.com/a/page?with=query#part';
const FILLER = 'Some text.\n\n'.repeat(60);

const README = `# Readme

\`\`\`mermaid
flowchart LR
  stage[Stage] --> tab[Tab] --> here[Here] --> web[Web]
  click stage "docs/lifecycle.md#2-refine" "Refine stage"
  click tab "docs/lifecycle.md#2-refine" "In a new tab" _blank
  click here "#below"
  web --> folder[Folder]
  click web "${ADDRESS}" _blank
  click folder "notes/"
  folder --> sharp[Sharp]
  click sharp "docs/C%23%20notes.md#two"
  sharp --> back[Backslash]
  click back "docs\\readme.md"
\`\`\`

\`\`\`mermaid
stateDiagram-v2
  Draft --> Final
  click Draft href "docs/lifecycle.md"
\`\`\`

[Text link](https://example.com/text)

[Folder](notes)

[Text document](docs/lifecycle.md#2-refine)

${FILLER}
## Below

${FILLER}`;

let root: string;
let docs: string;
let electronApp: ElectronApplication;
let page: Page;

function write(file: string, content: string): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

const viewer = (): Locator => page.locator('.markdown-viewer__buffer--active');
const tabs = (): Locator => page.locator('.tab-bar__tabs .tab:not(.tab--home)');
const node = (name: string): Locator => viewer().locator('.mermaid-diagram svg a').filter({ hasText: name });
const question = (): Locator => page.getByRole('alertdialog');

async function start(): Promise<void> {
  electronApp = await electron.launch({
    args: [path.join(__dirname, '../../out/main/index.js'), `--user-data-dir=${path.join(root, 'user-data')}`],
    timeout: 60000,
  });
  page = await electronApp.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.setViewportSize({ width: 1280, height: 800 });
  // Playwright can lose its connection to the main process while the application starts
  await expect(() => electronApp.evaluate(({ dialog, shell }, folder) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as typeof dialog.showOpenDialog;
    const opened: string[] = [];
    (globalThis as unknown as { opened: string[] }).opened = opened;
    shell.openExternal = async (url) => { opened.push(url); };
  }, docs)).toPass({ timeout: 10000 });
}

async function openFolder(): Promise<void> {
  await page.locator('.folder-opener__button').click();
  await expect(viewer().locator('h1')).toHaveText('Readme');
  await expect(node('Web')).toBeVisible();
}

const openedInBrowser = () =>
  electronApp.evaluate(() => (globalThis as unknown as { opened: string[] }).opened);
const windowCount = () => electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);

async function expectAtTop(heading: string): Promise<void> {
  const distance = async () => {
    const box = await viewer().getByRole('heading', { name: heading, exact: true }).boundingBox();
    const area = await viewer().boundingBox();
    return box && area ? Math.abs(box.y - area.y) : Infinity;
  };
  await expect.poll(distance).toBeLessThan(60);
}

/** Something that must not happen: give it time, and then look once */
const settle = () => page.waitForTimeout(700);

/** The mouse enters the diagram on a link, which may not keep its buttons away */
async function openDiagramInTab(): Promise<void> {
  await expect(node('Draft')).toBeVisible();
  await settle();
  const diagram = viewer().locator('.mermaid-diagram').first();
  await node('Here').hover();
  await diagram.locator('[data-action="open-tab"]').click();
}

async function screenshot(name: string): Promise<void> {
  if (!process.env.EVIDENCE) return;
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE_DIR, name) });
}

test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'markread-36-'));
  docs = path.join(root, 'My Docs');
  write(path.join(docs, 'README.md'), README);
  write(path.join(docs, 'notes', 'one.md'), '# One\n');
  write(path.join(docs, 'docs', 'C# notes.md'), `# Sharp\n\n${FILLER}\n## Two\n\n${FILLER}`);
  write(path.join(docs, 'docs', 'readme.md'), '# Inner\n');
  write(path.join(docs, 'docs', 'lifecycle.md'), `# Lifecycle\n\n${FILLER}\n## 2. Refine\n\n${FILLER}`);
  // Settings as an earlier version stored them, without a choice of the reader
  write(path.join(root, 'user-data', 'settings.json'),
    JSON.stringify({ settings: { behavior: { externalLinksBehavior: 'browser' } } }));
  await start();
});

test.afterEach(async () => {
  await electronApp?.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test('AC1: a diagram link opens the document at its heading, in the same tab', async () => {
  await openFolder();
  await node('Stage').click();
  await expect(viewer().locator('h1')).toHaveText('Lifecycle');
  await expectAtTop('2. Refine');
  await expect(tabs()).toHaveCount(1);
  expect(await windowCount()).toBe(1);
  await screenshot('opened-from-diagram.png');
});

for (const [how, name, options] of [
  ['_blank', 'Tab', {}],
  ['Ctrl', 'Stage', { modifiers: ['Control'] }],
  ['the middle button', 'Stage', { button: 'middle' }],
] as const) {
  test(`AC2: a diagram link with ${how} opens a new tab`, async () => {
    await openFolder();
    await node(name).click(options as Parameters<Locator['click']>[0]);
    await expect(tabs()).toHaveCount(2);
    await expect(viewer().locator('h1')).toHaveText('Lifecycle');
    await expectAtTop('2. Refine');
    expect(await windowCount()).toBe(1);
  });
}

test('AC2: Ctrl on a link in the text opens a new tab at the heading', async () => {
  await openFolder();
  await viewer().getByRole('link', { name: 'Text document' }).click({ modifiers: ['Control'] });
  await expect(tabs()).toHaveCount(2);
  await expect(viewer().locator('h1')).toHaveText('Lifecycle');
  await expectAtTop('2. Refine');
});

test('AC1, AC4: an address in a diagram counts as it is written, also in its own tab', async () => {
  await openFolder();
  await openDiagramInTab();
  const link = page.locator('.diagram-tab-view svg a').filter({ hasText: 'Sharp' });
  await link.click();
  await expect(viewer().locator('h1')).toHaveText('Sharp');
  await expectAtTop('Two');
  await tabs().first().click();
  await expect(viewer().locator('h1')).toHaveText('Readme');
  await node('Backslash').click();
  await expect(viewer().locator('h1')).toHaveText('Inner');
});

test('AC2: a state diagram link opens in the same tab, although Mermaid gives it _blank', async () => {
  await openFolder();
  await node('Draft').click();
  await expect(viewer().locator('h1')).toHaveText('Lifecycle');
  expect(await tabs().count()).toBe(1);
});

test('AC2: a folder opens in the same tab, and with Ctrl in a new one', async () => {
  await openFolder();
  await viewer().getByRole('link', { name: 'Folder' }).click({ modifiers: ['Control'] });
  await expect(tabs()).toHaveCount(2);
  await expect(viewer().getByRole('link', { name: 'one' }).first()).toBeVisible();
  await expect(page.locator('.tab--active:not(.tab--home)')).toContainText('notes/');
  await tabs().first().click();
  await expect(viewer().locator('h1')).toHaveText('Readme');
  await node('Folder').click();
  await expect(viewer().getByRole('link', { name: 'one' }).first()).toBeVisible();
  await expect(tabs()).toHaveCount(2);
});

test('AC2: a link that needs a new tab says so when there are too many', async () => {
  await openFolder();
  await page.evaluate((folder) => {
    for (let i = 1; i < 50; i++) {
      window.dispatchEvent(new CustomEvent('open-file-in-new-tab', { detail: { filePath: `${folder}\\${i}.md` } }));
    }
  }, docs);
  await expect(tabs()).toHaveCount(50);
  await tabs().first().click();
  await expect(viewer().locator('h1')).toHaveText('Readme');
  const message = page.getByText('Cannot open more than 50 tabs');
  for (const link of [node('Tab'), viewer().getByRole('link', { name: 'Folder' })]) {
    await link.click({ modifiers: ['Control'] });
    await expect(message).toBeVisible();
    await expect(message).toHaveCount(0, { timeout: 10000 });
  }
});

test('a link works when the page is drawn again while the button is down', async () => {
  await openFolder();
  const link = viewer().getByRole('link', { name: 'Text document' });
  await link.hover();
  await settle();
  await page.mouse.down();
  await viewer().evaluate((element) => { element.scrollTop += 3; });
  await settle();
  expect(await page.locator('.markdown-viewer__link-preview').count()).toBe(1);
  await page.mouse.up();
  await expect(viewer().locator('h1')).toHaveText('Lifecycle');
});

test('AC3: a diagram link to a heading in the same document scrolls to it', async () => {
  await openFolder();
  await node('Here').click();
  await expectAtTop('Below');
  await expect(tabs()).toHaveCount(1);
});

test('AC4, AC8: links work in the separate tab of a diagram, and dragging follows none', async () => {
  await openFolder();
  await openDiagramInTab();
  const link = (name: string) => page.locator('.diagram-tab-view svg a').filter({ hasText: name });
  await expect(link('Stage')).toBeVisible();
  await expect(tabs()).toHaveCount(2);
  await settle(); // The diagram is fitted to the window just after it is shown

  const box = (await link('Stage').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator('.markdown-viewer__link-preview')).toContainText('docs/lifecycle.md#2-refine');
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2 + 40, { steps: 5 });
  await page.mouse.up();
  await settle();
  await expect(tabs()).toHaveCount(2);
  expect((await link('Stage').boundingBox())!.x - box.x).toBeGreaterThan(60);

  await link('Stage').click();
  await expect(tabs()).toHaveCount(3);
  await expect(viewer().locator('h1')).toHaveText('Lifecycle');
  await expectAtTop('2. Refine');
});

test('AC4, AC5: a heading and an external link work in the separate tab of a diagram', async () => {
  await openFolder();
  await openDiagramInTab();
  await settle();
  const link = (name: string) => page.locator('.diagram-tab-view svg a').filter({ hasText: name });
  await link('Web').click();
  await expect(question()).toContainText(ADDRESS);
  await question().getByRole('button', { name: 'Cancel' }).click();

  await link('Here').click();
  await expect(viewer().locator('h1')).toHaveText('Readme');
  await expectAtTop('Below');
  await expect(tabs()).toHaveCount(2);

  // A folder opens beside the diagram as well
  await tabs().last().click();
  await link('Folder').click();
  await expect(tabs()).toHaveCount(3);
  await expect(viewer().getByRole('link', { name: 'one' }).first()).toBeVisible();
  await tabs().nth(1).click();
  await expect(link('Folder')).toBeVisible();
});

// The tab of a diagram belongs to the folder of its document since issue #34
test('AC4: a diagram keeps its folder open, and opens documents in it, when its document is closed', async () => {
  await openFolder();
  await openDiagramInTab();
  await expect(tabs()).toHaveCount(2);
  await tabs().first().hover();
  await tabs().first().getByTestId('tab-close').click();
  await expect(tabs()).toHaveCount(1);
  await tabs().first().click(); // Home stays on the screen until then (#40)
  await page.locator('.diagram-tab-view svg a').filter({ hasText: 'Stage' }).click();
  await expect(viewer().locator('h1')).toHaveText('Lifecycle');
  await expect(page.locator('.sidebar').getByText('README.md', { exact: true })).toBeVisible();
  await expect(page.getByText('Direct File Mode')).toHaveCount(0);
});

test('AC5: a double click on an external link leaves the question on the screen', async () => {
  await openFolder();
  // With the time a person takes, so that the question is there at the second click
  await viewer().getByRole('link', { name: 'Text link' }).hover();
  await page.mouse.down();
  await page.mouse.up();
  await expect(question()).toBeVisible();
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await settle();
  expect(await question().count()).toBe(1);
  await page.mouse.click(5, 400); // Beside the dialog
  await expect(question()).toHaveCount(0);
  expect(await openedInBrowser()).toEqual([]);
});

test('AC5: Enter held on an external link does not answer the question', async () => {
  await openFolder();
  await viewer().getByRole('link', { name: 'Text link' }).focus();
  await page.keyboard.down('Enter');
  await expect(question()).toBeVisible();
  await settle();
  await page.keyboard.down('Enter'); // A repeat, because it was not released
  await settle();
  expect(await openedInBrowser()).toEqual([]);
  expect(await question().count()).toBe(1);
  await page.keyboard.up('Enter');
  await page.keyboard.press('Enter');
  await expect.poll(openedInBrowser).toHaveLength(1);
});

test('AC5: an external link opens in the browser after a question', async () => {
  await openFolder();
  await node('Web').click();
  await expect(question()).toContainText(ADDRESS);
  await screenshot('question.png');
  await question().getByRole('button', { name: 'Cancel' }).click();
  await expect(question()).toHaveCount(0);

  await viewer().getByRole('link', { name: 'Text link' }).click();
  await expect(question()).toContainText('https://example.com/text');
  await page.keyboard.press('Escape');
  await expect(question()).toHaveCount(0);
  await settle();
  expect(await openedInBrowser()).toEqual([]);

  await node('Web').click();
  await question().getByRole('button', { name: 'Open', exact: true }).click();
  await expect(question()).toHaveCount(0);
  await expect.poll(openedInBrowser).toEqual([ADDRESS]);
  expect(await windowCount()).toBe(1);
});

test('AC6: "Don\'t ask again" holds after a restart, until the setting is turned on', async () => {
  await openFolder();
  await node('Web').click();
  await question().getByLabel("Don't ask again").check();
  await question().getByRole('button', { name: 'Open', exact: true }).click();
  await expect.poll(openedInBrowser).toHaveLength(1);
  await node('Web').click();
  await expect.poll(openedInBrowser).toHaveLength(2);

  await electronApp.close();
  await start();
  await openFolder();
  await node('Web').click();
  await expect.poll(openedInBrowser).toHaveLength(1);
  expect(await question().count()).toBe(0);

  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.locator('.title-bar__dropdown').getByText('Settings', { exact: true }).click();
  await page.getByText('Behavior', { exact: true }).first().click();
  const setting = page.getByLabel('Ask before opening external links');
  await expect(setting).not.toBeChecked();
  await setting.check();
  await page.getByTestId('settings-window').getByRole('button', { name: 'Save' }).click();
  await page.keyboard.press('Escape');
  await node('Web').click();
  await expect(question()).toBeVisible();
  expect(await openedInBrowser()).toHaveLength(1);
});

test('AC6: "Don\'t ask again" saves only that choice', async () => {
  const file = path.join(root, 'user-data', 'settings.json');
  await openFolder();
  // Saved by another window after this one read the settings
  write(file, JSON.stringify({ settings: { appearance: { contentFontSize: 23 } } }));
  await node('Web').click();
  await question().getByLabel("Don't ask again").check();
  await question().getByRole('button', { name: 'Open', exact: true }).click();
  const stored = () => JSON.parse(fs.readFileSync(file, 'utf-8')).settings;
  await expect.poll(() => stored().behavior?.confirmExternalLinks).toBe(false);
  expect(stored().appearance.contentFontSize).toBe(23);
});

test('AC6: settings that cannot be read are not replaced by the defaults', async () => {
  const file = path.join(root, 'user-data', 'settings.json');
  await openFolder();
  write(file, JSON.stringify({ settings: { appearance: { contentFontSize: 23 } } }));
  await node('Web').click();
  await question().getByLabel("Don't ask again").check();
  await electronApp.evaluate(() => {
    const fs = (process as any).getBuiltinModule('fs');
    const read = fs.readFileSync;
    (globalThis as any).refused = 0;
    fs.readFileSync = (name: any, ...rest: any[]) => {
      if (String(name).endsWith('settings.json') && !(globalThis as any).refused) {
        (globalThis as any).refused = 1;
        throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
      }
      return read(name, ...rest);
    };
  });
  await question().getByRole('button', { name: 'Open', exact: true }).click();
  await expect.poll(openedInBrowser).toHaveLength(1);
  await settle(); await settle();
  expect(await electronApp.evaluate(() => (globalThis as any).refused)).toBe(1);
  expect(JSON.parse(fs.readFileSync(file, 'utf-8')).settings.appearance.contentFontSize).toBe(23);
});

test('AC7: nothing in a document makes the window show another page or open a window', async () => {
  write(path.join(docs, 'other.html'), '<h1>Other</h1>');
  await openFolder();
  const application = page.url();

  const tryEverything = async (target: Page) => {
    for (const attempt of [
      "window.open('https://example.com/')",
      "window.open('other.html')",
      "(location.href = 'https://example.com/')",
      "(location.href = 'mdfile:///C:/')",
      `(() => { const f = document.createElement('form'); f.action = 'https://example.com/'; document.body.append(f); f.submit(); })()`,
      `(() => { const a = document.createElement('a'); a.href = 'https://example.com/'; a.target = '_blank'; document.body.append(a); a.click(); })()`,
      `(() => { const a = document.createElement('a'); a.href = 'https://example.com/'; document.body.append(a); a.click(); })()`,
    ]) {
      await target.evaluate(`void ${attempt}`).catch(() => undefined); // Leaving the page ends the call
      await target.waitForTimeout(200);
      expect(target.url().split('#')[0], attempt).toBe(application);
    }
  };
  // With Shift a document opens in a second window of MarkRead, which has the same protection
  const second = electronApp.waitForEvent('window');
  await node('Stage').click({ modifiers: ['Shift'] });
  const secondPage = await second;
  await secondPage.waitForLoadState('domcontentloaded');

  await node('Web').click({ modifiers: ['Shift'] });
  await expect(question()).toContainText(ADDRESS);
  await question().getByRole('button', { name: 'Cancel' }).click();
  await node('Web').click({ button: 'middle' });
  await expect(question()).toContainText(ADDRESS);
  expect(await windowCount()).toBe(2);

  // Last: Playwright waits for a navigation that was refused, so a click after it can hang
  await tryEverything(page);
  await tryEverything(secondPage);
  expect(await windowCount()).toBe(2);
  expect(await openedInBrowser()).toEqual([]);
});

test('AC7: the page of the application can still be loaded again', async () => {
  await expect(page.locator('.folder-opener__button')).toBeVisible();
  await page.evaluate(() => { (window as unknown as { before: boolean }).before = true; });
  await page.evaluate(() => location.reload());
  await expect.poll(() => page.evaluate(() => 'before' in window).catch(() => true)).toBe(false);
  await expect(page.locator('.folder-opener__button')).toBeVisible();
});

test('AC8: the address of a diagram link shows while the mouse is over it', async () => {
  await openFolder();
  const preview = page.locator('.markdown-viewer__link-preview');
  await node('Stage').hover();
  await expect(preview).toContainText('docs/lifecycle.md#2-refine');
  await viewer().locator('h1').hover();
  await expect(preview).toHaveCount(0);
});
