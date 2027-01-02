/**
 * Issue #34: links in SVG images, and buttons on every image.
 *
 * Needs a build (`npm run build`). The tests do not depend on each other and can run side by side
 * (`--workers=2 --fully-parallel`). With EVIDENCE=1 they also write the screenshots.
 */

import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const EVIDENCE_DIR = path.join(__dirname, '../../docs/evidence/34');
const PICTURE = path.join(__dirname, '../../docs/evidence/36/question.png'); // 1280 by 800
const DOT = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const FILLER = 'Some text.\n\n'.repeat(60);

// The colours come from a style, which a page of text would lose
const DRAWING = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="600" height="200" viewBox="0 0 600 200">
<style>.box { fill: #bfdbfe; stroke: #1d4ed8; stroke-width: 2px } text { font: 20px sans-serif }</style>
<a href="../docs/C%23%20notes.md#two"><rect class="box" x="10" y="10" width="170" height="80"/><text x="40" y="55">Notes</text></a>
<a xlink:href="other.svg"><rect class="box" x="210" y="10" width="170" height="80"/><text x="240" y="55">Other</text></a>
<a href="https://example.com/a?b=1"><rect class="box" x="410" y="10" width="170" height="80"/><text x="440" y="55">Web</text></a>
<rect class="box" x="10" y="110" width="570" height="80"/>
</svg>`;
const NOTES = { x: 95, y: 50 };
const OTHER = { x: 295, y: 50 };
const WEB = { x: 495, y: 50 };
const NO_LINK = { x: 300, y: 150 };

const README = `# Readme

![A drawing](images/drawing.svg)

[The drawing](images/drawing.svg)

${FILLER}`;

let root: string;
let docs: string;
let electronApp: ElectronApplication;
let page: Page;

function write(file: string, content: string | Buffer): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

const viewer = (): Locator => page.locator('.markdown-viewer__buffer--active');
const tabs = (): Locator => page.locator('.tab-bar__tabs .tab:not(.tab--home)');
const image = (alt: string): Locator => viewer().getByAltText(alt, { exact: true });
const button = (action: string): Locator => page.locator(`.image-overlay [data-action="${action}"]`);
const preview = (): Locator => page.locator('.markdown-viewer__link-preview');
const tabImage = (): Locator => page.locator('.diagram-tab-view img');
const toast = (): Locator => page.getByRole('alert');

/** Something that must not happen: give it time, and then look once */
const settle = () => page.waitForTimeout(700);

/** Open the folder; `document` takes the place of the README */
async function openFolder(document = README): Promise<void> {
  write(path.join(docs, 'README.md'), document);
  await page.locator('.folder-opener__button').click();
  await expect(viewer().locator('h1')).toHaveText('Readme');
}

/** The mouse goes to a place in the picture, which is given in its own coordinates */
async function moveTo(picture: Locator, place: { x: number; y: number }): Promise<void> {
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBeTruthy();
  await picture.scrollIntoViewIfNeeded();
  const box = (await picture.boundingBox())!;
  const natural = await picture.evaluate((img: HTMLImageElement) => ({ width: img.naturalWidth, height: img.naturalHeight }));
  const to = { x: box.x + (place.x / natural.width) * box.width, y: box.y + (place.y / natural.height) * box.height };
  await page.mouse.move(to.x - 3, to.y);
  await expect(page.locator('.image-overlay').or(page.locator('.diagram-tab-view')), String(picture)).toBeAttached();
  await settle();
  await page.mouse.move(to.x, to.y);
}

async function click(options?: { button?: 'middle'; key?: string }): Promise<void> {
  if (options?.key) await page.keyboard.down(options.key);
  await page.mouse.down({ button: options?.button });
  await page.mouse.up({ button: options?.button });
  if (options?.key) await page.keyboard.up(options.key);
}

async function expectAtTop(heading: string): Promise<void> {
  await expect.poll(async () => {
    const box = await viewer().getByRole('heading', { name: heading, exact: true }).boundingBox();
    const area = await viewer().boundingBox();
    return box && area ? Math.abs(box.y - area.y) : Infinity;
  }).toBeLessThan(60);
}

const openedInBrowser = () => electronApp.evaluate(() => (globalThis as unknown as { opened: string[] }).opened);
const requests = () => electronApp.evaluate(() => (globalThis as unknown as { requests: string[] }).requests);
/** The next save dialog gives this file, or is cancelled for null. Gives what the dialog was asked. */
const saveTo = (file: string | null) => electronApp.evaluate(({ dialog }, filePath) => {
  dialog.showSaveDialog = (async (_window: unknown, options: unknown) => {
    (globalThis as any).asked = options;
    return filePath ? { canceled: false, filePath } : { canceled: true, filePath: '' };
  }) as unknown as typeof dialog.showSaveDialog;
}, file);
const asked = () => electronApp.evaluate(() => (globalThis as any).asked);

/** The colour on the screen at a place in the picture */
async function colourAt(picture: Locator, place: { x: number; y: number }): Promise<number[]> {
  const box = (await picture.boundingBox())!;
  const natural = await picture.evaluate((img: HTMLImageElement) => ({ width: img.naturalWidth, height: img.naturalHeight }));
  const shot = await page.screenshot({
    clip: {
      x: box.x + (place.x / natural.width) * box.width, y: box.y + (place.y / natural.height) * box.height, width: 1, height: 1,
    },
  });
  return electronApp.evaluate(({ nativeImage }, base64) => {
    const [b, g, r] = nativeImage.createFromBuffer(Buffer.from(base64, 'base64')).toBitmap();
    return [r, g, b];
  }, shot.toString('base64'));
}

async function screenshot(name: string): Promise<void> {
  if (!process.env.EVIDENCE) return;
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE_DIR, name) });
}

test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'markread-34-'));
  docs = path.join(root, 'My Docs');
  write(path.join(docs, 'images', 'drawing.svg'), DRAWING);
  write(path.join(docs, 'images', 'other.svg'), DRAWING.replace('#bfdbfe', '#bbf7d0'));
  write(path.join(docs, 'images', 'picture 1.png'), fs.readFileSync(PICTURE));
  write(path.join(docs, 'docs', 'C# notes.md'), `# Sharp\n\n${FILLER}\n## Two\n\n${FILLER}`);

  electronApp = await electron.launch({
    args: [path.join(__dirname, '../../out/main/index.js'), `--user-data-dir=${path.join(root, 'user-data')}`],
    timeout: 60000,
  });
  page = await electronApp.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.setViewportSize({ width: 1280, height: 800 });
  // Playwright can lose its connection to the main process while the application starts
  await expect(() => electronApp.evaluate(({ dialog, session, shell }, { folder, picture }) => {
    const state = globalThis as any;
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as typeof dialog.showOpenDialog;
    state.opened = [];
    shell.openExternal = async (url) => { state.opened.push(url); };
    if (state.requests) return;
    state.requests = [];
    // The web: one picture, and a list of what is asked for
    session.defaultSession.protocol.handle('https', (request) => {
      state.requests.push(request.url);
      return new Response(Buffer.from(picture, 'base64'), { headers: { 'content-type': 'image/png' } });
    });
  }, { folder: docs, picture: fs.readFileSync(PICTURE).toString('base64') })).toPass({ timeout: 10000 });
});

test.afterEach(async () => {
  // Now and then the application does not close, also without an image: stop it then
  const stop = setTimeout(() => electronApp?.process().kill(), 5000);
  await electronApp?.close();
  clearTimeout(stop);
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

test('AC1: the address of a link in an SVG shows while the mouse is over it', async () => {
  await openFolder();
  await moveTo(image('A drawing'), NOTES);
  await expect(preview()).toContainText('../docs/C# notes.md#two');
  await moveTo(image('A drawing'), OTHER);
  await expect(preview()).toContainText('other.svg');
  await moveTo(image('A drawing'), NO_LINK);
  await expect(preview()).toHaveCount(0);
  await click();
  await settle();
  await expect(viewer().locator('h1')).toHaveText('Readme');
});

test('AC2: a click opens the document at its heading, from the folder of the SVG', async () => {
  await openFolder();
  await moveTo(image('A drawing'), NOTES);
  await click();
  await expect(viewer().locator('h1')).toHaveText('Sharp');
  await expectAtTop('Two');
  await expect(tabs()).toHaveCount(1);
});

for (const [how, options] of [['Ctrl', { key: 'Control' }], ['the middle button', { button: 'middle' }]] as const) {
  test(`AC2: a click with ${how} opens a new tab`, async () => {
    await openFolder();
    await moveTo(image('A drawing'), NOTES);
    await click(options);
    await expect(tabs()).toHaveCount(2);
    await expect(viewer().locator('h1')).toHaveText('Sharp');
    await expectAtTop('Two');
  });
}

test('AC2: an external link asks first', async () => {
  await openFolder();
  await moveTo(image('A drawing'), WEB);
  await click();
  await expect(page.getByRole('alertdialog')).toContainText('https://example.com/a?b=1');
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect.poll(openedInBrowser).toEqual(['https://example.com/a?b=1']);
});

test('AC2: links are in the right place after scrolling, zooming and in a small size', async () => {
  await openFolder(`# Readme\n\n${FILLER}\n<img src="images/drawing.svg" alt="Small" width="300">\n\n${FILLER}`);
  await moveTo(image('Small'), OTHER);
  await expect(preview()).toContainText('other.svg');
  await page.keyboard.down('Control');
  for (let i = 0; i < 3; i++) await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await settle();
  await moveTo(image('Small'), WEB);
  await expect(preview()).toContainText('example.com');
  await moveTo(image('Small'), NOTES);
  await expect(preview()).toContainText('notes.md');
});

test('AC3: images of every kind have the buttons, and a diagram keeps its own', async () => {
  for (const name of ['a.jpg', 'a.gif', 'a.webp']) write(path.join(docs, name), GIF); // The content decides what it is
  await openFolder(`# Readme

![A drawing](images/drawing.svg)

<img src="images/picture 1.png" alt="png" width="300">

<img src="a.jpg" alt="jpg" width="200" height="100"> <img src="a.gif" alt="gif" width="200" height="100">

<img src="a.webp" alt="webp" width="200" height="100"> <img src="https://web.test/a" alt="web" width="300">

\`\`\`mermaid
flowchart LR
  Start --> End
\`\`\`
`);
  for (const alt of ['A drawing', 'png', 'jpg', 'gif', 'webp', 'web']) {
    await moveTo(image(alt), await image(alt).evaluate((img: HTMLImageElement) => ({ x: img.naturalWidth / 2, y: img.naturalHeight * 0.75 })));
    await expect(button('copy-png'), alt).toBeVisible();
    await expect(button('download')).toBeVisible();
    await expect(button('open-tab')).toBeVisible();
    await expect(button('copy-code')).toHaveCount(0);
    if (alt === 'A drawing') await screenshot('buttons.png');
  }
  await viewer().locator('.mermaid-diagram').hover();
  await expect(viewer().locator('.mermaid-diagram [data-action="copy-code"]')).toBeVisible();
  await expect(page.locator('.image-overlay')).toHaveCount(0);
});

test('AC4: an image is copied in its own size, and an SVG as it looks', async () => {
  await openFolder('# Readme\n\n![A drawing](images/drawing.svg)\n\n<img src="images/picture 1.png" alt="png" width="300">\n');
  const copied = () => electronApp.evaluate(({ clipboard }) => {
    const picture = clipboard.readImage();
    const { width, height } = picture.getSize();
    const at = (x: number, y: number) => {
      const i = (y * width + x) * 4;
      const [b, g, r] = picture.toBitmap().subarray(i, i + 3);
      return [r, g, b];
    };
    return { width, height, colour: width === 1200 ? at(60, 60) : null, empty: width === 1200 ? at(400, 100) : null };
  });
  await electronApp.evaluate(({ clipboard }) => clipboard.clear());
  await moveTo(image('A drawing'), NO_LINK);
  await button('copy-png').click();
  await expect(toast()).toContainText('Copied as PNG');
  expect(await copied()).toEqual({ width: 1200, height: 400, colour: [191, 219, 254], empty: [255, 255, 255] });

  await moveTo(image('png'), { x: 640, y: 700 });
  await button('copy-png').click();
  await expect.poll(async () => (await copied()).width).toBe(1280);
});

test('AC4: Save writes the original file, and an SVG as a picture when asked', async () => {
  await openFolder('# Readme\n\n![A drawing](images/drawing.svg)\n\n<img src="images/picture 1.png" alt="png" width="300">\n\n<img src="https://web.test/photo" alt="web" width="300">\n');
  const out = path.join(root, 'saved');
  fs.mkdirSync(out);

  await moveTo(image('png'), { x: 640, y: 700 });
  await saveTo(path.join(out, 'a.png'));
  await button('download').click();
  await expect(toast()).toContainText('Image saved');
  expect(await asked()).toMatchObject({ defaultPath: 'picture 1.png', filters: [{ extensions: ['png'] }] });
  expect(fs.readFileSync(path.join(out, 'a.png')).equals(fs.readFileSync(PICTURE))).toBe(true);

  await moveTo(image('A drawing'), NO_LINK);
  await saveTo(path.join(out, 'a.svg'));
  await button('download').click();
  await expect.poll(() => fs.existsSync(path.join(out, 'a.svg'))).toBe(true);
  expect(await asked()).toMatchObject({ defaultPath: 'drawing.svg', filters: [{ extensions: ['svg'] }, { extensions: ['png'] }] });
  expect(fs.readFileSync(path.join(out, 'a.svg'), 'utf-8')).toBe(DRAWING);

  await saveTo(path.join(out, 'b.png'));
  await button('download').click();
  await expect.poll(() => fs.existsSync(path.join(out, 'b.png'))).toBe(true);
  expect([...fs.readFileSync(path.join(out, 'b.png')).subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);

  await moveTo(image('web'), { x: 640, y: 700 });
  await saveTo(path.join(out, 'web.png'));
  await button('download').click();
  await expect.poll(() => fs.existsSync(path.join(out, 'web.png'))).toBe(true);
  expect(await asked()).toMatchObject({ defaultPath: 'photo.png' });
  expect(fs.readFileSync(path.join(out, 'web.png')).equals(fs.readFileSync(PICTURE))).toBe(true);
});

test('AC4: a file that is gone gives a message, and cancelling gives none', async () => {
  await openFolder();
  await moveTo(image('A drawing'), NO_LINK);
  await saveTo(null);
  await button('download').click();
  await settle();
  expect(await toast().count()).toBe(0);
  fs.rmSync(path.join(docs, 'images', 'drawing.svg'));
  await button('download').click();
  await expect(toast()).toContainText('ENOENT');
});

test('AC5: an SVG in its own tab can be zoomed and dragged, and its links open beside it', async () => {
  await openFolder();
  await moveTo(image('A drawing'), NO_LINK);
  await button('open-tab').click();
  await expect(tabImage()).toBeVisible();
  await expect(tabs()).toHaveCount(2);
  await expect(page.locator('.tab--active')).toContainText('drawing.svg');
  await moveTo(tabImage(), NOTES);
  await expect(preview()).toContainText('notes.md');

  // Dragging from a link moves the drawing, and follows nothing
  const before = (await tabImage().boundingBox())!;
  await page.mouse.down();
  await page.mouse.move(700, 400, { steps: 5 });
  await page.mouse.up();
  await settle();
  const after = (await tabImage().boundingBox())!;
  expect(Math.abs(after.x - before.x) + Math.abs(after.y - before.y)).toBeGreaterThan(20);
  await expect(tabs()).toHaveCount(2);

  await page.keyboard.down('Control');
  await page.mouse.wheel(0, 100);
  await page.keyboard.up('Control');
  await expect.poll(async () => (await tabImage().boundingBox())!.width).toBeLessThan(before.width);

  await moveTo(tabImage(), NOTES);
  await click();
  await expect(tabs()).toHaveCount(3);
  await expect(viewer().locator('h1')).toHaveText('Sharp');
  await expectAtTop('Two');
});

test('AC5: a picture opens in its own tab, once', async () => {
  await openFolder('# Readme\n\n![png](<images/picture 1.png>)\n\n<img src="https://web.test/photo.png" alt="web" width="300">\n');
  for (const [alt, title, count] of [['png', 'picture 1.png', 2], ['web', 'photo.png', 3], ['png', 'picture 1.png', 3]] as const) {
    await moveTo(image(alt), { x: 640, y: 400 });
    await button('open-tab').click();
    await expect(tabImage()).toBeVisible();
    await expect(tabs()).toHaveCount(count);
    await expect(page.locator('.tab--active')).toContainText(title);
    await expect.poll(async () => (await tabImage().boundingBox())!.width).toBeLessThanOrEqual(1030); // It fits
    const box = (await tabImage().boundingBox())!;
    expect(box.width / box.height).toBeCloseTo(1.6, 1);
    await tabs().first().click();
    await expect(viewer().locator('h1')).toHaveText('Readme');
  }
});

test('AC6: a link to an SVG file shows the drawing, with its colours and links', async () => {
  await openFolder(`${README}\n`);
  await viewer().getByRole('link', { name: 'The drawing' }).click();
  await expect(tabImage()).toBeVisible();
  await expect(page.locator('.tab--active')).toContainText('drawing.svg');
  await settle();
  expect(await colourAt(tabImage(), { x: 25, y: 25 })).toEqual([191, 219, 254]);
  await screenshot('opened-svg.png');

  // A link from there to another SVG, which fills the tab as well
  await moveTo(tabImage(), OTHER);
  await click();
  await expect(page.locator('.tab--active')).toContainText('other.svg');
  await settle();
  expect(await colourAt(tabImage(), { x: 25, y: 25 })).toEqual([187, 247, 208]);
  expect((await tabImage().boundingBox())!.width).toBeGreaterThan(900);

  await tabs().first().click();
  await expect(viewer().locator('h1')).toHaveText('Readme');
});

test('AC6: an image that is a link opens it, its buttons do not, and its own links go first', async () => {
  await openFolder('# Readme\n\n[![A drawing](images/drawing.svg)](images/other.svg)\n');
  await moveTo(image('A drawing'), NO_LINK);
  await saveTo(null);
  await button('download').click();
  await settle();
  expect(await tabs().count()).toBe(1);
  await moveTo(image('A drawing'), NO_LINK);
  await click();
  await expect(page.locator('.tab--active')).toContainText('other.svg');
  await tabs().first().click();
  await moveTo(image('A drawing'), NOTES);
  await click();
  await expect(viewer().locator('h1')).toHaveText('Sharp');
});

test('AC6: a link to an SVG that is not there says so', async () => {
  await openFolder('# Readme\n\n[Gone](images/gone.svg)\n');
  await viewer().getByRole('link', { name: 'Gone' }).click();
  await expect(page.getByText('This image could not be shown')).toBeVisible();
});

test('AC6: an SVG without a size of its own fills the tab', async () => {
  write(path.join(docs, 'images', 'sizeless.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="#bfdbfe"/></svg>');
  await openFolder('# Readme\n\n[Sizeless](images/sizeless.svg)\n');
  await viewer().getByRole('link', { name: 'Sizeless' }).click();
  await expect.poll(async () => (await tabImage().boundingBox())?.height ?? 0).toBeGreaterThan(400);
});

test('AC6: the file tree stays while a drawing of the folder is shown', async () => {
  await openFolder();
  await viewer().getByRole('link', { name: 'The drawing' }).click();
  await expect(tabImage()).toBeVisible();
  await expect(page.locator('.sidebar').getByText('README.md', { exact: true })).toBeVisible();
  await expect(page.getByText('Direct File Mode')).toHaveCount(0);
});

test('AC6: refreshing shows a drawing that was changed, and opening it again does too', async () => {
  await openFolder();
  const open = () => viewer().getByRole('link', { name: 'The drawing' }).click();
  await open();
  await expect(tabImage()).toBeVisible();
  await settle();
  expect(await colourAt(tabImage(), { x: 25, y: 25 })).toEqual([191, 219, 254]);
  write(path.join(docs, 'images', 'drawing.svg'), DRAWING.replace('#bfdbfe', '#bbf7d0'));
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('menu:refresh')));
  await expect.poll(() => colourAt(tabImage(), { x: 25, y: 25 })).toEqual([187, 247, 208]);

  await tabs().first().click();
  await expect(viewer().locator('h1')).toHaveText('Readme');
  write(path.join(docs, 'images', 'drawing.svg'), DRAWING.replace('#bfdbfe', '#fecaca'));
  await open();
  await expect(tabImage()).toBeVisible();
  await expect.poll(() => colourAt(tabImage(), { x: 25, y: 25 })).toEqual([254, 202, 202]);
});

test('AC6: a duplicate of the tab shows the drawing as well', async () => {
  await openFolder();
  await viewer().getByRole('link', { name: 'The drawing' }).click();
  await expect(tabImage()).toBeVisible();
  await page.locator('.tab--active').click({ button: 'right' });
  await page.getByText(/^Duplicate/).click();
  await expect(tabs()).toHaveCount(3);
  await expect(page.locator('.tab--active')).toContainText('(Copy)');
  await expect(tabImage()).toBeVisible();
});

test('AC2: a link to a place in the SVG itself leaves the document where it is', async () => {
  write(path.join(docs, 'images', 'local.svg'), DRAWING.replace('../docs/C%23%20notes.md#two', '#end'));
  await openFolder(`# Readme\n\n![Local](images/local.svg)\n\n${FILLER}\n## End\n\n${FILLER}`);
  const before = await image('Local').boundingBox();
  await moveTo(image('Local'), NOTES);
  await expect(preview()).toContainText('#end');
  await click();
  await settle();
  expect(await image('Local').boundingBox()).toEqual(before);
});

test('AC1: the address of a link in the text stays after leaving an SVG', async () => {
  await openFolder();
  await moveTo(image('A drawing'), NOTES);
  await expect(preview()).toContainText('notes.md');
  await viewer().getByRole('link', { name: 'The drawing' }).hover();
  await settle();
  await expect(page.locator('.image-overlay')).toHaveCount(0);
  expect(await preview().allInnerTexts()).toEqual([expect.stringContaining('images/drawing.svg')]);
});

test('AC5: at the maximum number of tabs, the Tab button says why there is no new one', async () => {
  await openFolder();
  await page.evaluate(() => {
    for (let i = 0; i < 49; i++) {
      window.dispatchEvent(new CustomEvent('diagram:open-tab', { detail: { svgContent: '<svg/>', heading: `D${i}` } }));
    }
  });
  await tabs().first().click();
  await expect(viewer().locator('h1')).toHaveText('Readme');
  await moveTo(image('A drawing'), NO_LINK);
  await button('open-tab').click();
  await settle();
  await expect(toast()).toContainText('50');
});

test('AC1: links around a shape from elsewhere in the file, and around all of a text, can be clicked', async () => {
  write(path.join(docs, 'images', 'parts.svg'), `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200" viewBox="0 0 600 200" style="font: 40px sans-serif">
<defs><rect id="r" width="100" height="80"/></defs><symbol id="s"><rect width="100" height="80"/></symbol>
<a href="rect.md"><use href="#r" x="10" y="10"/></a><a href="symbol.md"><use href="#s" x="200" y="10"/></a>
<use href="#r" x="400" y="10"/><a href="text.md"><text x="10" y="160">Open the guide</text></a></svg>`);
  await openFolder('# Readme\n\n![Parts](images/parts.svg)\n');
  for (const [x, y, address] of [[50, 50, 'rect.md'], [250, 50, 'symbol.md'], [240, 148, 'text.md']] as const) {
    await moveTo(image('Parts'), { x, y });
    await expect(preview()).toContainText(address);
  }
  await moveTo(image('Parts'), { x: 450, y: 50 });
  await expect(preview()).toHaveCount(0);
});

// What a click hits in the image is what it hits when a browser opens the SVG by itself
const FONT = fs.readFileSync(path.join(__dirname, '../../node_modules/katex/dist/fonts/KaTeX_Typewriter-Regular.woff2')).toString('base64');
const LINK_CASES: Record<string, string> = {
  'an outline over another link': '<a href="a.md"><rect x="110" y="15" width="160" height="60"/></a><a href="b.md"><path d="M10 10 H500 V180" fill="none" stroke="black" stroke-width="4"/></a>',
  'a shape on top of a link': '<a href="a.md"><rect width="400" height="180"/></a><rect x="100" y="50" width="100" height="80" fill="red"/><rect x="250" y="50" width="100" height="80" fill="none" stroke="red"/>',
  'a note for other programs': '<a href="a.md"><rect width="100" height="50"/></a><switch><foreignObject width="1" height="1"/><a href="help.md"><rect y="100" width="600" height="100"/></a></switch>',
  'a turned group': '<g transform="rotate(45)" transform-origin="300 100"><a href="a.md"><rect x="200" y="90" width="200" height="20"/></a></g>',
  'a style for printing': '<style media="print">a { display: none }</style><a href="a.md"><rect width="300" height="100"/></a>',
  'spaces, a curve and a font of the root': '<style>:root { font: 40px sans-serif }</style><path id="p" d="M20 150 H500" fill="none"/><a href="a.md"><text xml:space="preserve" x="10" y="50">        Guide</text></a><a href="b.md"><text><textPath href="#p">Along the line</textPath></text></a>',
  'a mask and a clip': '<a href="a.md"><mask id="m"><rect width="600" height="200" fill="white"/></mask><rect width="50" height="50" mask="url(#m)"/></a><clipPath id="c"><rect x="300" width="50" height="200"/></clipPath><a href="b.md"><rect x="200" width="300" height="200" clip-path="url(#c)"/></a>',
  'shapes used from the file': '<defs><rect id="r" width="100" height="80"/></defs><a href="a.md"><use href="#r" x="50" y="20"/></a><use href="#r" x="100" y="60"/>',
  'a class with an escape in its style': '<style>.\\31 a { display: none }</style><a href="a.md"><rect width="300" height="200"/></a><a class="1a" href="hidden.md"><rect width="300" height="200"/></a>',
  'a style for the element around it': '<style>:host { width: 1200px !important; right: auto !important } :h\\6fst { left: 99px !important }</style><a href="a.md"><rect width="300" height="100"/></a>',
  'a picture without a size': `<a href="a.md"><image href="data:image/png;base64,${fs.readFileSync(PICTURE).toString('base64')}" x="100" y="50" transform="scale(0.2)"/></a>`,
  'a font in the SVG': `<style>@font-face { font-family: "Own"; src: url(data:font/woff2;base64,${FONT}) } .own { font: 30px Own, serif }</style>`
    + '<a href="a.md"><text class="own" x="5" y="40">Open WWW iii the guide</text></a><a href="b.md"><text font-family="\'Own\', serif" font-size="30" x="5" y="100">Open WWW iii the guide</text></a>'
    + '<a href="c.md"><text style="font-family: own; font-size: 30px" x="5" y="160">Open WWW iii the guide</text></a>',
  'a style that looks at data': '<style>[data-hidden] { display: none } [aria-label="b"] { transform: translate(200px, 0) }</style><a data-hidden="1" href="h.md"><rect width="600" height="200"/></a><a href="a.md"><rect aria-label="b" width="150" height="80"/></a>',
  'lines that move and a style under the mouse': '<style>@keyframes dash { to { stroke-dashoffset: 9 } } path { animation: dash 2s infinite; stroke-dasharray: 5 } a:hover rect { transform: translate(300px, 0) }</style><path d="M0 190H600" stroke="red"/><a href="a.md"><rect width="150" height="150"/></a>',
  'a picture from elsewhere': '<style>rect { fill: none }</style><a href="a.md"><image href="https://evil.test/p.png" x="100" y="20" width="200" height="100"/></a>',
  'mouse switched off': '<a href="a.md" pointer-events="none"><rect width="200" height="200"/></a><a href="b.md"><rect x="100" width="50" height="50" style="pointer-events: all" fill="none"/></a>',
};
test('AC1: a link is where a browser has it', async () => {
  test.setTimeout(90000); // Many drawings
  const names = Object.keys(LINK_CASES);
  const source = (name: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200">${LINK_CASES[name]}</svg>`;
  names.forEach((name, i) => write(path.join(docs, 'images', `case-${i}.svg`), source(name)));
  await openFolder(`# Readme\n\n${names.map((name, i) => `![${name}](images/case-${i}.svg)`).join('\n\n')}\n`);

  for (const [i, name] of names.entries()) {
    // Every 20 pixels, the link under the mouse: '' for none
    const expected = await electronApp.evaluate(async ({ BrowserWindow }, file) => {
      const window = new BrowserWindow({ show: false, width: 700, height: 300 });
      await window.loadFile(file);
      const found = await window.webContents.executeJavaScript(`(async () => { const found = [];
        document.querySelector('text')?.getBBox(); await document.fonts.ready;
        for (let y = 5; y < 200; y += 20) for (let x = 5; x < 600; x += 20) {
          found.push(document.elementFromPoint(x, y)?.closest('a')?.getAttribute('href') ?? '');
        } return found; })()`);
      window.destroy();
      return found as string[];
    }, path.join(docs, 'images', `case-${i}.svg`));
    expect(new Set(expected).size, name).toBeGreaterThan(1);

    await moveTo(image(name), { x: 5, y: 100 });
    await expect(page.locator('.svg-links')).toBeAttached();
    await page.evaluate(() => document.fonts.ready);
    const actual = await page.evaluate(() => {
      const host = document.querySelector('.svg-links > div')!;
      const box = host.getBoundingClientRect();
      const found: string[] = [];
      for (let y = 5; y < 200; y += 20) for (let x = 5; x < 600; x += 20) {
        found.push(host.shadowRoot!.elementFromPoint(box.x + x, box.y + y)?.closest('a')?.getAttribute('href') ?? '');
      }
      return found;
    });
    expect(actual, name).toEqual(expected);
  }
});

test('AC1: a font in the SVG does not take its other styles from the links', async () => {
  write(path.join(docs, 'images', 'styled.svg'), `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200">
<style>@font-face { font-family: x; src: url(data:font/woff2;base64,AA) } @media screen { .off { display: none }
.moved { background: url(https://evil.test/a); transform: translate(300px, 0) } }</style>
<a href="hidden.md" class="off"><rect width="600" height="200"/></a>
<a href="moved.md" class="moved"><rect x="10" y="10" width="100" height="80"/></a></svg>`);
  await openFolder('# Readme\n\n![Styled](images/styled.svg)\n');
  await moveTo(image('Styled'), { x: 350, y: 50 });
  await expect(preview()).toContainText('moved.md');
  await moveTo(image('Styled'), { x: 50, y: 50 });
  await expect(preview()).toHaveCount(0);
  expect(await requests()).toEqual([]);
});

test('AC1: the links stay those of the picture that is shown, until a refresh', async () => {
  await openFolder();
  await moveTo(image('A drawing'), NOTES);
  await expect(preview()).toContainText('notes.md');
  write(path.join(docs, 'images', 'drawing.svg'), DRAWING.replace('../docs/C%23%20notes.md#two', 'new.md'));
  await viewer().locator('h1').hover();
  await expect(page.locator('.image-overlay')).toHaveCount(0);
  await moveTo(image('A drawing'), NOTES);
  await expect(preview()).toContainText('notes.md');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('menu:refresh')));
  await settle();
  await viewer().locator('h1').hover();
  await moveTo(image('A drawing'), NOTES);
  await expect(preview()).toContainText('new.md');
});

test('AC1: a file that changes before the mouse was on the image does not change the links yet', async () => {
  await openFolder();
  await expect.poll(() => image('A drawing').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(600);
  await settle();
  write(path.join(docs, 'images', 'drawing.svg'), DRAWING.replace('../docs/C%23%20notes.md#two', 'new.md'));
  await moveTo(image('A drawing'), NOTES);
  await expect(preview()).toContainText('notes.md');
});

test('AC3: the buttons are in sight on an image that is higher than the window', async () => {
  write(path.join(docs, 'images', 'high.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="3000"><a href="a.md"><rect width="50" height="3000"/></a></svg>');
  write(path.join(docs, 'images', 'high-plain.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="3000"><rect width="50" height="3000"/></svg>');
  await openFolder('# Readme\n\n![Links](images/high.svg)\n\n![Plain](images/high-plain.svg)\n');
  for (const alt of ['Links', 'Plain']) {
    await image(alt).evaluate((img) => {
      img.scrollIntoView({ block: 'center' });
    });
    await settle();
    const box = (await image(alt).boundingBox())!;
    await page.mouse.move(box.x + 200, 400);
    await page.mouse.move(box.x + 203, 400);
    await expect(button('open-tab')).toBeInViewport();
    await settle();
    await expect(button('open-tab')).toBeInViewport();
  }
});

test('AC4: an SVG with colours for a dark screen is readable as PNG', async () => {
  const dark = {
    media: '<style>rect { fill: #000 } @media (prefers-color-scheme: dark) { rect { fill: #fff } }</style><rect width="400" height="200"/>',
    scheme: '<style>:root { color-scheme: light dark } rect { fill: light-dark(#000, #fff) }</style><rect width="400" height="200"/>',
  };
  for (const [name, content] of Object.entries(dark)) {
    write(path.join(docs, 'images', `${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200">${content}</svg>`);
  }
  await openFolder('# Readme\n\n![media](images/media.svg)\n\n![scheme](images/scheme.svg)\n');
  await page.emulateMedia({ colorScheme: null }); // Playwright makes every page light
  await electronApp.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark'; });
  await expect.poll(() => page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(true);
  for (const name of Object.keys(dark)) {
    const file = path.join(root, `${name}.png`);
    await saveTo(file);
    await moveTo(image(name), { x: 200, y: 150 });
    await button('download').click();
    await expect.poll(() => fs.existsSync(file)).toBe(true);
    const colour = await electronApp.evaluate(({ nativeImage }, png) =>
      [...nativeImage.createFromPath(png).toBitmap().subarray(0, 3)], file);
    expect(colour, name).toEqual([0, 0, 0]);
  }
});

test('AC5: a drawing that is open from another folder does not take the reader there', async () => {
  const second = path.join(root, 'Second');
  write(path.join(second, 'README.md'), '# Second\n\n[Shared](../My%20Docs/images/drawing.svg)\n');
  await openFolder();
  await viewer().getByRole('link', { name: 'The drawing' }).click();
  await expect(tabImage()).toBeVisible();
  await electronApp.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as typeof dialog.showOpenDialog;
  }, second);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('menu:open-folder')));
  await expect(viewer().locator('h1')).toHaveText('Second');
  await viewer().getByRole('link', { name: 'Shared' }).click();
  await expect(tabImage()).toBeVisible();
  await settle();
  await expect(page.locator('[class*="folder-switcher"]').first()).toContainText('Second');
});

test('AC1: a link inside a part that is used elsewhere in the SVG can be clicked', async () => {
  write(path.join(docs, 'images', 'symbol.svg'), `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200">
<symbol id="s" viewBox="0 0 10 10"><a href="symbol.md"><rect width="5" height="10"/></a><rect x="5" width="5" height="10"/></symbol>
<defs><g id="g"><a href="group.md"><rect width="50" height="50"/></a></g></defs>
<use href="#s" x="100" y="50" width="100" height="100"/><use href="#g" x="150" transform="translate(200 100)"/></svg>`);
  await openFolder('# Readme\n\n![Symbol](images/symbol.svg)\n');
  for (const [x, y, address] of [[125, 100, 'symbol.md'], [375, 125, 'group.md']] as const) {
    await moveTo(image('Symbol'), { x, y });
    await expect(preview()).toContainText(address);
  }
  await moveTo(image('Symbol'), { x: 175, y: 100 });
  await expect(preview()).toHaveCount(0);
});

test('AC1: a link inside a part that is moved and turned can be clicked', async () => {
  write(path.join(docs, 'images', 'turned.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200"><defs><g id="b"><a href="a.md"><rect width="100" height="80"/></a></g></defs><use href="#b" x="200" y="50" style="transform: rotate(10deg)"/></svg>');
  await openFolder('# Readme\n\n![turned](images/turned.svg)\n');
  await moveTo(image('turned'), { x: 230, y: 132 });
  await expect(preview()).toContainText('a.md');
});

test('AC1: a link inside a part that is moved by a style for its id can be clicked', async () => {
  write(path.join(docs, 'images', 'styled.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200"><style>#part { transform: translate(300px, 0) } #place { transform: translate(0, 60px) }</style><defs><g id="part"><a href="a.md"><rect width="100" height="80"/></a></g></defs><use id="place" href="#part"/></svg>');
  await openFolder('# Readme\n\n![styled](images/styled.svg)\n');
  await moveTo(image('styled'), { x: 350, y: 120 });
  await expect(preview()).toContainText('a.md');
});

test('AC1: links work in a diagram that Mermaid drew', async () => {
  await openFolder('# Readme\n\n```mermaid\nflowchart LR\n  one["The first one"] --> two["The second"]\n  click one "a.md"\n  click two "b.md"\n```\n');
  const drawn = viewer().locator('svg[id^="mermaid"], .mermaid svg').first();
  await expect(drawn.locator('a')).toHaveCount(2);
  const text = await drawn.evaluate((svg) => {
    const { width, height } = svg.getBoundingClientRect();
    const copy = svg.cloneNode(true) as Element;
    copy.setAttribute('width', `${width}`);
    copy.setAttribute('height', `${height}`);
    return new XMLSerializer().serializeToString(copy);
  });
  expect(text).toContain('@keyframes');
  write(path.join(docs, 'images', 'mermaid.svg'), text);
  await page.reload();
  await openFolder('# Readme\n\n![drawn](images/mermaid.svg)\n');
  await settle(); // The page is drawn twice after it is loaded again
  const box = await image('drawn').evaluate((img: HTMLImageElement) => ({ width: img.naturalWidth, height: img.naturalHeight }));
  await moveTo(image('drawn'), { x: box.width * 0.2, y: box.height / 2 });
  await expect(preview()).toContainText('a.md');
  await moveTo(image('drawn'), { x: box.width * 0.85, y: box.height / 2 });
  await expect(preview()).toContainText('b.md');
});

test('AC1: an image has no links when their place is not sure', async () => {
  test.setTimeout(90000); // Many drawings
  const link = '<a href="a.md"><rect x="100" y="20" width="100" height="100"/></a>';
  write(path.join(docs, 'images', 'fit.svg'), `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200">${link}</svg>`);
  write(path.join(docs, 'images', 'no-size.svg'), `<svg xmlns="http://www.w3.org/2000/svg">${link}</svg>`);
  const other: Record<string, string> = {
    moves: `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200"><style>@keyframes m { to { transform: translateX(300px) } } a { animation: m 4s infinite alternate }</style>${link}</svg>`,
    moved: `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200" transform="translate(100 20)">${link}</svg>`,
    counts: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200"><style>rect:nth-child(2) { transform: translate(300px, 0) }</style><a href="a.md"><title>t</title><rect width="150" height="80"/></a></svg>',
    'moved by a style': `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200"><style>svg { padding: 20px }</style>${link}</svg>`,
    'style for a use': `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200"><style>g > use { transform: scale(2) }</style><defs><g id="p">${link}</g></defs><g><use href="#p"/></g></svg>`,
    'another size': `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200"><style>@media (max-width: 700px) { a { display: none } }</style>${link}</svg>`,
    'another font size': `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200" style="font-size: 3vw">${link}</svg>`,
    'place by a style': `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200"><style>.u { x: 300px }</style><defs><g id="p">${link}</g></defs><use href="#p" class="u"/></svg>`,
    'left out': '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200"><style>@media screen { [onclick] { display: none } }</style><a onclick="x()" href="a.md"><rect width="600" height="200"/></a></svg>',
    'rem by a style': '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200"><style>:root { font-size: 20px }</style><a href="a.md"><rect x="5rem" y="2rem" width="10rem" height="4rem"/></a></svg>',
    rem: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200" style="font-size: 20px"><a href="a.md"><rect x="5rem" y="2rem" width="10rem" height="4rem"/></a></svg>',
  };
  for (const [name, text] of Object.entries(other)) write(path.join(docs, 'images', `${name.replaceAll(' ', '-')}.svg`), text);
  const others = Object.keys(other).map((name) => `![${name}](images/${name.replaceAll(' ', '-')}.svg)\n\n`).join('');
  await openFolder('# Readme\n\n' + others + '<img alt="mirrored" src="images/fit.svg" style="transform: scaleX(-1)">\n\n<img alt="fit" src="images/fit.svg" style="width: 300px; height: 300px; object-fit: cover">\n\n<img alt="no size" src="images/no-size.svg" width="600">\n\n![plain](images/fit.svg)\n');
  for (const alt of [...Object.keys(other), 'mirrored', 'fit', 'no size']) {
    await moveTo(image(alt), { x: 150, y: 70 });
    await settle();
    await expect(page.locator('.image-overlay')).toBeAttached();
    await expect(page.locator('.svg-links'), alt).toHaveCount(0);
  }
  await moveTo(image('plain'), { x: 150, y: 70 });
  await expect(preview()).toContainText('a.md');
});

test('AC1: an SVG in a box that scrolls stays inside it', async () => {
  write(path.join(docs, 'images', 'tall.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="900"><a href="top.md"><rect width="400" height="100"/></a><a href="low.md"><rect y="300" width="400" height="600"/></a></svg>');
  await openFolder('# Readme\n\n<div class="box" style="overflow: auto; height: 200px"><img alt="tall" src="images/tall.svg"></div>\n\n[below](below.md)\n');
  await expect.poll(() => image('tall').evaluate((img: HTMLImageElement) => img.naturalHeight)).toBe(900);
  const box = (await viewer().locator('.box').boundingBox())!;
  await page.mouse.move(box.x + 50, box.y + 50);
  await expect(page.locator('.svg-links')).toBeAttached();
  await settle();
  await page.mouse.move(box.x + 53, box.y + 50);
  await expect(preview()).toContainText('top.md');

  // Straight on to the text below, where the hidden part of the picture would be
  const below = (await viewer().getByText('below', { exact: true }).boundingBox())!;
  await page.mouse.move(below.x + 5, below.y + 5);
  await expect(preview()).toContainText('below.md');

  await page.mouse.move(box.x + 50, box.y + 50);
  await settle();
  await page.mouse.wheel(0, 300);
  // Playwright reports the wheel in the pixels of the screen, which can be twice as many
  await expect.poll(() => viewer().locator('.box').evaluate((element) => element.scrollTop)).toBeGreaterThanOrEqual(300);
  await page.mouse.move(box.x + 53, box.y + 50);
  await expect(preview()).toContainText('low.md');
});

test('AC1, AC3: selecting text across an image selects only that text', async () => {
  await openFolder('# Readme\n\nThe beginning\n\n![A drawing](images/drawing.svg)\n\nThe end\n');
  await expect.poll(() => image('A drawing').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(600);
  const from = (await viewer().getByText('The beginning').boundingBox())!;
  const to = (await image('A drawing').boundingBox())!;
  const selected = () => page.evaluate(() => getSelection()!.toString());
  // The second time the buttons are there when it starts
  for (const before of [from, to]) {
    await page.mouse.move(before.x + 40, before.y + 10);
    await settle();
    await page.mouse.move(from.x + 2, from.y + 8);
    await page.mouse.down();
    await page.mouse.move(to.x + 100, to.y + 60, { steps: 5 });
    await settle();
    await page.mouse.move(to.x + 110, to.y + 90, { steps: 5 });
    const text = await selected();
    await page.mouse.up();
    expect(text).toContain('The beginning');
    expect(text).not.toMatch(/The end|PNG/);
    await page.mouse.click(from.x + 2, from.y + 8);
  }
});

test('AC1: the address in an SVG in UTF-16 is read as it is', async () => {
  const text = '<?xml version="1.0" encoding="UTF-16"?><svg xmlns="http://www.w3.org/2000/svg" width="400" height="100"><a href="r\u00e9sum\u00e9.md"><rect width="400" height="100"/></a></svg>';
  write(path.join(docs, 'images', 'wide.svg'), Buffer.from(`\ufeff${text}`, 'utf16le'));
  await openFolder('# Readme\n\n![wide](images/wide.svg)\n');
  await moveTo(image('wide'), { x: 200, y: 50 });
  await expect(preview()).toContainText('r\u00e9sum\u00e9.md');
});

test('AC3: the buttons of a wide image are in sight when the page is zoomed in', async () => {
  await openFolder('# Readme\n\n![png](<images/picture 1.png>)\n');
  await image('png').hover();
  await page.keyboard.down('Control');
  for (let i = 0; i < 10; i++) await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await expect.poll(async () => (await image('png').boundingBox())!.width).toBeGreaterThan(1500);
  await page.mouse.move(500, 400);
  await page.mouse.move(503, 400);
  await expect(button('open-tab')).toBeInViewport();
});

test('AC3: the buttons are not over a small image or one in a link', async () => {
  write(path.join(docs, 'images', 'logo.png'), fs.readFileSync(PICTURE));
  await openFolder(`# Readme\n\n${FILLER.slice(0, 120)}<img alt="logo" src="images/logo.png" width="150" height="60">\n\n${FILLER.slice(0, 120)}[<img alt="linked" src="images/logo.png" width="400">](docs/C%23%20notes.md)\n\n${FILLER}`);
  for (const alt of ['logo', 'linked']) {
    await moveTo(image(alt), { x: 640, y: 200 });
    await expect(button('open-tab')).toBeVisible();
    const bar = (await page.locator('.image-overlay .diagram-actions').boundingBox())!;
    const box = (await image(alt).boundingBox())!;
    expect(bar.y + bar.height <= box.y || bar.y >= box.y + box.height, alt).toBe(true);
  }
});

test('AC3: the buttons of a narrow image at the right edge are in sight', async () => {
  write(path.join(docs, 'images', 'logo.png'), fs.readFileSync(PICTURE));
  await openFolder(`# Readme\n\n<img alt="logo" src="images/logo.png" align="right" width="120">\n\n${FILLER}`);
  await moveTo(image('logo'), { x: 600, y: 400 });
  await expect(button('open-tab')).toBeVisible();
  const bar = (await page.locator('.image-overlay .diagram-actions').boundingBox())!;
  const area = await viewer().evaluate((element) => ({ right: element.getBoundingClientRect().left + element.clientWidth, more: element.scrollWidth - element.clientWidth }));
  expect(bar.x + bar.width).toBeLessThanOrEqual(area.right);
  expect(area.more).toBe(0);
});

test('AC4: an SVG with space around it keeps its shape as PNG', async () => {
  await openFolder('# Readme\n\n<img src="images/drawing.svg" alt="padded" width="400" style="padding: 20px; box-sizing: content-box">\n');
  const padding = await image('padded').evaluate((img) => getComputedStyle(img).paddingLeft);
  expect(padding).toBe('20px');
  const file = path.join(root, 'padded.png');
  await saveTo(file);
  await moveTo(image('padded'), NO_LINK);
  await button('download').click();
  await expect.poll(() => fs.existsSync(file)).toBe(true);
  const size = await electronApp.evaluate(({ nativeImage }, png) => nativeImage.createFromPath(png).getSize(), file);
  expect(size.width / size.height).toBeCloseTo(3, 1);
});

test('AC4: an SVG that cannot be drawn as PNG can still be saved', async () => {
  await openFolder();
  await page.evaluate(() => { HTMLCanvasElement.prototype.toBlob = (done) => done(null); });
  const file = path.join(root, 'saved.svg');
  await saveTo(file);
  await moveTo(image('A drawing'), NO_LINK);
  await button('download').click();
  await expect.poll(() => fs.existsSync(file)).toBe(true);
  expect(fs.readFileSync(file, 'utf-8')).toBe(DRAWING);
});

test('AC1: after a refresh, a changed SVG in the document shows as it is now', async () => {
  await openFolder();
  await moveTo(image('A drawing'), NOTES);
  expect(await colourAt(image('A drawing'), { x: 25, y: 25 })).toEqual([191, 219, 254]);
  write(path.join(docs, 'images', 'drawing.svg'), DRAWING.replace('#bfdbfe', '#bbf7d0'));
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('menu:refresh')));
  // The page is drawn again, and has no image for a moment
  await expect(async () => {
    expect(await colourAt(image('A drawing'), { x: 25, y: 25 })).toEqual([187, 247, 208]);
  }).toPass({ timeout: 5000 });
});

test('AC6: choosing a file in the tree from the tab of a drawing keeps the tree', async () => {
  await openFolder();
  await viewer().getByRole('link', { name: 'The drawing' }).click();
  await expect(tabImage()).toBeVisible();
  const file = page.locator('.sidebar').getByText('README.md', { exact: true });
  await file.click();
  await expect(viewer().locator('h1')).toHaveText('Readme');
  await settle();
  await expect(file).toBeVisible();
  await expect(page.getByText('Direct File Mode')).toHaveCount(0);
});

test('AC5: going back to a drawing gives its tab the name of the drawing again', async () => {
  await openFolder();
  await viewer().getByRole('link', { name: 'The drawing' }).click();
  await expect(tabImage()).toBeVisible();
  await page.locator('.sidebar').getByText('README.md', { exact: true }).click();
  await expect(viewer().locator('h1')).toHaveText('Readme');
  await settle();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(tabImage()).toBeVisible();
  await expect(page.locator('.tab--active')).toContainText('drawing.svg');
});

test('AC6: with two folders open, the tab of a drawing shows the folder it came from', async () => {
  const second = path.join(root, 'Second');
  write(path.join(second, 'README.md'), '# Second\n');
  write(path.join(second, 'only-second.md'), '# Only\n');
  await openFolder();
  await viewer().getByRole('link', { name: 'The drawing' }).click();
  await expect(tabImage()).toBeVisible();
  const switcher = page.locator('[class*="folder-switcher"]').first();
  await expect(switcher).toContainText('My Docs');

  await electronApp.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as typeof dialog.showOpenDialog;
  }, second);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('menu:open-folder')));
  await expect(viewer().locator('h1')).toHaveText('Second');
  await tabs().filter({ hasText: 'drawing.svg' }).click();
  await expect(tabImage()).toBeVisible();
  await expect(switcher).toContainText('My Docs');
  await expect(page.locator('.sidebar').getByText('docs', { exact: true })).toBeVisible();
  await expect(page.locator('.sidebar').getByText('only-second.md')).toHaveCount(0);
});

test('AC4: the save dialog belongs to the window with the image', async () => {
  await openFolder();
  await moveTo(image('A drawing'), NO_LINK);
  await electronApp.evaluate(({ dialog, BrowserWindow }) => {
    // The window that asks is not the first one
    BrowserWindow.fromWebContents = () => ({ marker: 'asking window' }) as unknown as Electron.BrowserWindow;
    dialog.showSaveDialog = (async (parent: unknown) => {
      (globalThis as any).asked = parent;
      return { canceled: true, filePath: '' };
    }) as unknown as typeof dialog.showSaveDialog;
  });
  await button('download').click();
  await expect.poll(asked).toEqual({ marker: 'asking window' });
});

test('AC5: the folder of a document can be opened from the tab of its image', async () => {
  await electronApp.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [file] })) as typeof dialog.showOpenDialog;
  }, path.join(docs, 'README.md'));
  write(path.join(docs, 'README.md'), README);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('menu:open-file')));
  await expect(viewer().locator('h1')).toHaveText('Readme');
  await moveTo(image('A drawing'), NO_LINK);
  await button('open-tab').click();
  await expect(tabImage()).toBeVisible();
  await page.getByRole('button', { name: /Open Folder for This/ }).click();
  await expect(page.locator('.sidebar').getByText('docs', { exact: true })).toBeVisible();
  await expect(page.getByText('Direct File Mode')).toHaveCount(0);
});

test('#49: the links in the tab of a drawing stay those of the picture, also after its folder is opened', async () => {
  await expect(() => electronApp.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [file] })) as typeof dialog.showOpenDialog;
  }, path.join(docs, 'README.md'))).toPass({ timeout: 10000 });
  write(path.join(docs, 'README.md'), README);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('menu:open-file')));
  await expect(viewer().locator('h1')).toHaveText('Readme');
  await moveTo(image('A drawing'), NO_LINK);
  await button('open-tab').click();
  await expect(tabImage()).toBeVisible();
  await settle();
  await moveTo(tabImage(), NOTES);
  await expect(preview()).toContainText('notes.md');

  write(path.join(docs, 'images', 'drawing.svg'), DRAWING.replace('../docs/C%23%20notes.md#two', 'new.md'));
  await page.getByRole('button', { name: /Open Folder for This/ }).click();
  await expect(page.getByText('Direct File Mode')).toHaveCount(0);
  await settle();
  await moveTo(tabImage(), NOTES);
  await expect(preview()).toContainText('notes.md');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('menu:refresh')));
  await settle();
  await moveTo(tabImage(), NO_LINK);
  await moveTo(tabImage(), NOTES);
  await expect(preview()).toContainText('new.md');
});

test('AC5: an image from a document whose folder is closed opens on its own', async () => {
  await openFolder();
  await page.locator('.folder-switcher__button').click();
  await page.locator('.folder-switcher__close').click();
  await settle();
  await tabs().first().click();
  await expect(viewer().locator('h1')).toHaveText('Readme');
  await moveTo(image('A drawing'), NO_LINK);
  await button('open-tab').click();
  await expect(tabImage()).toBeVisible();
  await expect(page.getByRole('button', { name: /Open Folder for This/ })).toBeVisible();
});

test('AC5: a drawing keeps its zoom while another one is shown', async () => {
  await openFolder(`${README}\n\n`);
  await viewer().getByRole('link', { name: 'The drawing' }).click();
  await expect(tabImage()).toBeVisible();
  await settle();
  await moveTo(tabImage(), OTHER);
  await click();
  await expect(page.locator('.tab--active')).toContainText('other.svg');
  await settle();
  await tabs().nth(1).click();
  await expect(page.locator('.tab--active')).toContainText('drawing.svg');
  await settle();
  const fitted = (await tabImage().boundingBox())!.width;
  await page.mouse.move(700, 400);
  await page.keyboard.down('Control');
  for (let i = 0; i < 5; i++) await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await settle();
  const zoomed = (await tabImage().boundingBox())!.width;
  expect(zoomed).toBeGreaterThan(fitted + 50);
  await tabs().nth(2).click();
  await expect(page.locator('.tab--active')).toContainText('other.svg');
  await settle();
  await tabs().nth(1).click();
  await expect(page.locator('.tab--active')).toContainText('drawing.svg');
  await settle();
  expect((await tabImage().boundingBox())!.width).toBeCloseTo(zoomed, 0);
});

test('AC7: an SVG runs nothing, loads nothing and changes nothing around it', async () => {
  write(path.join(docs, 'images', 'hostile.svg'), `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"
    width="600" height="200" viewBox="0 0 600 200" onload="document.title = 'run'">
<style>@import "https://evil.test/a.css"; * { cursor: wait }</style>
<style>:host { position: fixed !important; inset: 0 !important; width: 9999px !important; height: 9999px !important; z-index: 9999 !important }
  h1, .tab, button { display: none !important } a { position: fixed; inset: 0 }</style>
<style>rect { background: \\75rl(https://evil.test/b) } text { font-family: f } @font-face { font-family: f; src: url(https://evil.test/c) }</style>
<script>document.title = 'run'</script>
<image href="https://evil.test/d.png" width="10" height="10"/>
<use href="https://evil.test/e.svg#x"/>
<foreignObject width="600" height="200"><iframe xmlns="http://www.w3.org/1999/xhtml" src="https://evil.test/f"/><img xmlns="http://www.w3.org/1999/xhtml" src="x" onerror="document.title = 'run'"/></foreignObject>
<rect fill="url(https://evil.test/g.svg#x)" filter="url(https://evil.test/h.svg#x)" width="10" height="10"/>
<a href="javascript:document.title = 'run'"><rect x="10" y="10" width="170" height="80"/></a>
<a href="file:///C:/Windows/win.ini"><rect x="210" y="10" width="170" height="80"/></a>
<a href="../docs/C%23%20notes.md"><animate attributeName="href" to="https://evil.test/i"/><rect x="410" y="10" width="170" height="80" onclick="document.title = 'run'"/></a>
<a href="../docs/C%23%20notes.md"><path d="M -5000 -5000 H 5000 V 5000 H -5000 Z M -100 -100 V 700 H 700 V -100 Z"/></a>
</svg>`);
  await openFolder(`# Readme\n\n![Hostile](images/hostile.svg)\n\n[Below](images/other.svg)\n`);
  const title = await page.title();
  const heading = await viewer().locator('h1').boundingBox();
  await moveTo(image('Hostile'), { x: 95, y: 50 });
  await expect(page.locator('.svg-links')).toBeAttached();
  await settle();

  expect(await viewer().locator('h1').boundingBox()).toEqual(heading);
  expect(await page.locator('.svg-links').boundingBox()).toEqual(await image('Hostile').boundingBox());
  // Nothing of it catches the mouse outside the image
  const outside = await page.evaluate(() => {
    const box = document.querySelector('.svg-links')!.getBoundingClientRect();
    return [[box.left + 20, box.top - 20], [box.left + 20, box.bottom + 5], [box.right + 5, box.top + 20], [5, 5]]
      .map(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.image-overlay'));
  });
  expect(outside).toEqual([false, false, false, false]);

  for (const place of [{ x: 95, y: 50 }, { x: 295, y: 50 }]) {
    await moveTo(image('Hostile'), place);
    await click();
    await settle();
  }
  await expect(viewer().locator('h1')).toHaveText('Readme');
  expect(await tabs().count()).toBe(1);
  expect(await openedInBrowser()).toEqual([]);

  await button('open-tab').click();
  await expect(tabImage()).toBeVisible();
  await settle();
  await expect(tabs().first()).toBeVisible();
  expect(await requests()).toEqual([]);
  expect(await page.title()).toBe(title);
  expect(await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
});

test('AC7: an SVG with very many styles does not hold up the window', async () => {
  write(path.join(docs, 'images', 'many.svg'), `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200"><style>${'g b{}'.repeat(100000)}</style><a href="a.md"><rect width="600" height="200"/></a>${'<g/>'.repeat(9000)}</svg>`);
  await openFolder('# Readme\n\n![many](images/many.svg)\n');
  await expect.poll(() => image('many').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(600);
  const start = Date.now();
  await moveTo(image('many'), { x: 300, y: 100 });
  await expect(button('open-tab')).toBeVisible();
  await settle();
  await expect(page.locator('.svg-links')).toHaveCount(0);
  expect(Date.now() - start).toBeLessThan(8000);
});

test('AC8: a missing image and a small one have no buttons, and a small SVG still has its links', async () => {
  write(path.join(docs, 'images', 'dot.png'), DOT);
  await openFolder(`# Readme

![missing](images/gone.png)

<img src="images/dot.png" alt="icon" width="99" height="99">

<img src="images/drawing.svg" alt="badge" width="150">
`);
  for (const alt of ['icon', 'badge']) {
    await moveTo(image(alt), { x: alt === 'icon' ? 0.5 : NOTES.x, y: alt === 'icon' ? 0.5 : NOTES.y });
    await settle();
    expect(await button('open-tab').count(), alt).toBe(0);
  }
  await expect(preview()).toContainText('notes.md');
  await viewer().getByAltText('Image not found').hover();
  await settle();
  await settle();
  expect(await page.locator('.image-overlay').count()).toBe(0);
});

test('the buttons are not in the document, which is what an export takes', async () => {
  await openFolder();
  const html = () => page.locator('.markdown-viewer__buffer--active .markdown-viewer__content').innerHTML();
  const before = await html();
  await moveTo(image('A drawing'), NOTES);
  await expect(button('open-tab')).toBeVisible();
  expect(await html()).toBe(before);
  await viewer().locator('h1').hover();
  await expect(page.locator('.image-overlay')).toHaveCount(0);
});
