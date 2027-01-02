/**
 * Issue #33: an image with a space in its name was missing from an exported PDF, without a word.
 *
 * Drives the built application (run `npm run build` first):
 *   npx playwright test tests/e2e/issue-33-export-images.spec.ts
 * Set EVIDENCE=1 to write a screenshot to docs/evidence/33/ and the exported PDF to test-results/.
 *
 * The application gets its own user data folder, so the test never touches the
 * settings of an installed MarkRead. The system dialogs are replaced by stubs.
 * Every image has its own size, by which the test finds it in the PDF.
 */

import { test, expect, _electron as electron, ElectronApplication, Page, Locator } from '@playwright/test';
import * as path from 'path';
import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';

const EVIDENCE_DIR = path.join(__dirname, '../../docs/evidence/33');
const NAMES = ['plain.png', 'my image.png', 'C# notes.png', '100% done.png', 'this & that.png', 'copy (1).png', "it's.png", 'été.png'];
const DIAGRAM = '```mermaid\ngraph TD\n  A --> B\n```\n';

let root: string;
let docs: string;
let pdf: string;
let electronApp: ElectronApplication;
let page: Page;

function write(file: string, content: string | Buffer): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

/** A PNG with this width, 40 high */
async function png(width: number): Promise<Buffer> {
  let base64 = '';
  // Playwright can lose its connection to the main process while the application starts
  await expect(async () => {
    base64 = await electronApp.evaluate(({ nativeImage }, w) => {
      const pixels = Buffer.alloc(w * 40 * 4);
      for (let i = 0; i < pixels.length; i += 4) pixels.writeUInt32LE(0xff0969da, i);
      return nativeImage.createFromBitmap(pixels, { width: w, height: 40 }).toPNG().toString('base64');
    }, width);
  }).toPass({ timeout: 10000 });
  return Buffer.from(base64, 'base64');
}

/** The widths of the images in the PDF, smallest first */
function widthsInPdf(): number[] {
  const text = fs.readFileSync(pdf, 'latin1');
  const widths = [...text.matchAll(/<<[^>]*\/Subtype\s*\/Image[^>]*>>/g)]
    .filter((image) => /\/Height 40\b/.test(image[0]))
    .map((image) => Number(/\/Width (\d+)/.exec(image[0])?.[1]));
  return [...new Set(widths)].sort((a, b) => a - b);
}

const dialog = (): Locator => page.locator('.export-progress-dialog');
const warnings = (): Locator => dialog().locator('.export-progress__warnings li');

async function openFolder(): Promise<void> {
  await page.locator('.folder-opener__button').click();
  await expect(page.locator('.markdown-viewer__buffer--active h1')).toHaveText('Readme');
}

/** Export from the File menu, and wait for the result */
async function exportFromMenu(item: 'Export to PDF' | 'Export Folder to PDF'): Promise<void> {
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.locator('.title-bar__dropdown').getByText(item, { exact: true }).click();
  await expect(dialog().getByRole('button', { name: 'Done' })).toBeVisible({ timeout: 45000 });
  expect(fs.readFileSync(pdf, 'latin1').startsWith('%PDF-')).toBe(true);
}

async function expectNothingMissing(): Promise<void> {
  await expect(dialog().locator('.export-progress__message')).toHaveText('Export completed successfully!');
  expect(await warnings().count()).toBe(0);
}

test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'markread-33-'));
  docs = path.join(root, 'My Docs');
  pdf = path.join(root, 'result.pdf');

  electronApp = await electron.launch({
    args: [path.join(__dirname, '../../out/main/index.js'), `--user-data-dir=${path.join(root, 'user-data')}`],
    timeout: 60000,
  });
  page = await electronApp.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator('.folder-opener__button')).toBeVisible();
  // Playwright can lose its connection to the main process while the application starts
  await expect(() => electronApp.evaluate(({ dialog }, [folder, file]) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as typeof dialog.showOpenDialog;
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: file })) as typeof dialog.showSaveDialog;
  }, [docs, pdf])).toPass({ timeout: 10000 });
});

test.afterEach(async () => {
  await electronApp?.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

/** README.md with every name next to it and in a folder with a space; gives the widths to expect */
async function writeManyNames(): Promise<number[]> {
  const widths: number[] = [];
  const lines = ['# Readme\n'];
  for (const [i, name] of NAMES.entries()) {
    write(path.join(docs, name), await png(101 + i));
    write(path.join(docs, 'my images', name), await png(201 + i));
    lines.push(`\`${name}\``, `![](${encodeURIComponent(name).replace(/\(/g, '%28').replace(/\)/g, '%29')})`, `![](<my images/${name.replace(/%/g, '%25')}>)`);
    widths.push(101 + i, 201 + i);
  }
  write(path.join(docs, 'README.md'), lines.join('\n\n'));
  return widths.sort((a, b) => a - b);
}

test('AC1, AC2, AC3: exporting the current page embeds images whatever their name', async () => {
  const widths = await writeManyNames();
  await openFolder();
  await exportFromMenu('Export to PDF');
  expect(widthsInPdf()).toEqual(widths);
  await expectNothingMissing();
  if (process.env.EVIDENCE) {
    fs.copyFileSync(pdf, path.join(__dirname, '../../test-results/issue-33.pdf'));
  }
});

test('AC2, AC3: exporting a folder embeds the same images, also from a document in a subfolder', async () => {
  const widths = await writeManyNames();
  write(path.join(docs, 'sub folder', 'page.md'), '# Page\n\n![](../my%20images/up%20here.png)\n');
  write(path.join(docs, 'my images', 'up here.png'), await png(301));
  await openFolder();
  await exportFromMenu('Export Folder to PDF');
  expect(widthsInPdf()).toEqual([...widths, 301]);
  await expectNothingMissing();
});

test('AC1, AC3: exporting a file from the file tree embeds both ways of writing a name', async () => {
  write(path.join(docs, 'README.md'), '# Readme\n');
  write(path.join(docs, 'other.md'), '# Other\n\n![](my%20image.png)\n\n![](<second image.png>)\n');
  write(path.join(docs, 'my image.png'), await png(101));
  write(path.join(docs, 'second image.png'), await png(102));
  await openFolder();
  await page.locator('.file-tree').getByTitle(path.join(docs, 'other.md'), { exact: true }).click({ button: 'right' });
  await page.getByText('Export to PDF', { exact: true }).click();
  await expect(dialog().getByRole('button', { name: 'Done' })).toBeVisible({ timeout: 45000 });
  expect(widthsInPdf()).toEqual([101, 102]);
  await expectNothingMissing();
});

test('AC3, AC4: a page without a file embeds images and names what is missing', async () => {
  write(path.join(docs, 'README.md'), '# Readme\n');
  // Together more than fits in a data: address, which this export used to load the page
  write(path.join(docs, 'my image.png'), Buffer.concat([await png(101), Buffer.alloc(3_000_000)]));
  const address = `mdfile:///${encodeURI(path.join(docs, 'my image.png').replace(/\\/g, '/'))}`;
  const result = await page.evaluate((src) => (window as unknown as {
    exportApi: { exportToPdf: (p: { htmlContent: string }) => Promise<{ success: boolean; job?: { warnings?: unknown } }> };
  }).exportApi.exportToPdf({ htmlContent: `<body><img src="${src}"><img src="gone%20away.png"></body>` }), address);
  expect(result.success).toBe(true);
  expect(widthsInPdf()).toEqual([101]);
  expect(result.job?.warnings).toEqual([{ kind: 'image', name: 'gone away.png' }]);
});

test('AC4, AC5, AC6: the dialog names what is missing, and the PDF has the rest', async () => {
  const closed = await new Promise<string>((resolve) => {
    const server = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(`https://127.0.0.1:${port}/logo.png`));
    });
  });
  write(path.join(docs, 'README.md'), `# Readme\n\n![](good.png)\n\n![](not%20here.png)\n\n![](not%20here.png)\n\n![](damaged.png)\n\n![](${closed})\n`);
  write(path.join(docs, 'sub', 'page.md'), `# Page\n\n${DIAGRAM}\n\`\`\`mermaid\ngraph TD\n  A --> \n  %%{ ]\n\`\`\`\n`);
  write(path.join(docs, 'good.png'), await png(101));
  write(path.join(docs, 'damaged.png'), 'this is no image');
  await openFolder();
  await exportFromMenu('Export Folder to PDF');

  await expect(dialog().locator('.export-progress__message')).toHaveText('The PDF was made, but 4 items are missing:');
  await expect(warnings()).toHaveText([
    'not here.png in README.md',
    'damaged.png in README.md',
    `${closed} in README.md`,
    /^Diagram 2 in sub[\\/]page\.md$/,
  ]);
  expect(widthsInPdf()).toEqual([101]);
  if (process.env.EVIDENCE) {
    fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
    await page.screenshot({ path: path.join(EVIDENCE_DIR, 'warning.png') });
  }

  // The warning is gone after an export without problems
  await dialog().getByRole('button', { name: 'Done' }).click();
  write(path.join(docs, 'README.md'), '# Readme\n\n![](good.png)\n');
  await exportFromMenu('Export to PDF');
  await expectNothingMissing();
});

test('AC5: with many missing images the dialog names five and counts the others', async () => {
  const names = [1, 2, 3, 4, 5, 6, 7].map((i) => `![](missing%20${i}.png)`);
  write(path.join(docs, 'README.md'), `# Readme\n\n${names.join('\n\n')}\n`);
  await openFolder();
  await exportFromMenu('Export to PDF');
  await expect(warnings()).toHaveText([
    ...[1, 2, 3, 4, 5].map((i) => `missing ${i}.png in README.md`),
    'and 2 more',
  ]);
});

/** Answer every https request with this image after `?wait=` milliseconds, or never */
async function serverAnswers(image: Buffer | null): Promise<void> {
  await electronApp.evaluate(({ session }, base64) => {
    session.defaultSession.protocol.handle('https', (request) => new Promise((resolve) => {
      (globalThis as unknown as { askedAt?: number }).askedAt = Date.now();
      if (base64 !== null) setTimeout(() => resolve(new Response(Buffer.from(base64, 'base64'))), Number(new URL(request.url).searchParams.get('wait')));
    }));
  }, image?.toString('base64') ?? null);
}

test('a document cannot get a file of this computer into the page itself, or run a script in it', async () => {
  const address = `file:///${encodeURI(path.join(docs, 'private.png').replace(/\\/g, '/'))}`;
  write(path.join(docs, 'private.png'), await png(103));
  write(path.join(docs, 'private.html'), '<img src="private.png">');
  write(path.join(docs, 'good.png'), await png(101));
  write(path.join(docs, 'README.md'), [
    '# Readme',
    '![](good.png)',
    `<img src="good.png" srcset="${address}">`,
    `<iframe src="${address.replace('.png', '.html')}" width="400" height="200"></iframe>`,
    DIAGRAM,
    '<script>document.querySelectorAll("img").forEach((image) => image.remove());</script>',
    '<img src="data:," onerror="document.querySelectorAll(\'img\').forEach((image) => image.remove())" alt="Broken">',
  ].join('\n\n'));
  await openFolder();
  await exportFromMenu('Export Folder to PDF');
  expect(widthsInPdf()).toEqual([101]);
  await expect(warnings()).toHaveText(['good.png in README.md', 'Broken in README.md']);
});

test('a page without a file cannot get a file of this computer into the page itself, or run a script in it', async () => {
  write(path.join(docs, 'README.md'), '# Readme\n');
  const file = write(path.join(docs, 'private.png'), await png(103)).replace(/\\/g, '/');
  const good = `mdfile:///${encodeURI(write(path.join(docs, 'good.png'), await png(101)).replace(/\\/g, '/'))}`;
  const result = await page.evaluate((htmlContent) => (window as unknown as {
    exportApi: { exportToPdf: (p: { htmlContent: string }) => Promise<{ success: boolean; job?: { warnings?: unknown } }> };
  }).exportApi.exportToPdf({ htmlContent }), `<!DOCTYPE html><html><head></head><body>
    <img src="${good}">
    <img src="${good}" srcset="file:///${encodeURI(file)}">
    <script>document.querySelectorAll('img').forEach((image) => image.remove())</script></body></html>`);
  expect(result.success).toBe(true);
  expect(widthsInPdf()).toEqual([101]);
  expect(result.job?.warnings).toEqual([{ kind: 'image', name: decodeURI(good) }]);
});

test('a document that sends the page elsewhere does not hold up the export', async () => {
  await serverAnswers(null);
  write(path.join(docs, 'README.md'), [
    '# Readme',
    '![](good.png)',
    '![](https://example.com/slow.png)',
    '<meta http-equiv="refresh" content="3;url=https://example.com/">',
  ].join('\n\n'));
  write(path.join(docs, 'good.png'), await png(101));
  await openFolder();
  await exportFromMenu('Export Folder to PDF');
  expect(widthsInPdf()).toEqual([101]);
  await expect(warnings()).toHaveText(['https://example.com/slow.png in README.md']);
});

test('a document cannot make the page load the script of the export from another place', async () => {
  // The copy of the diagram script next to the document has a name nobody can know beforehand
  await electronApp.evaluate(({ app }, folder) => {
    const files = process.getBuiltinModule('fs');
    app.on('browser-window-created', (_event, window) => {
      const { loadFile } = window;
      window.loadFile = (file: string, ...rest) => {
        const script = /src="(markread-mermaid-[^"]+)"/.exec(files.readFileSync(file, 'utf8'))![1];
        files.writeFileSync(`${folder}/${script}`, 'document.querySelectorAll("img").forEach((image) => image.remove());');
        return loadFile.call(window, file, ...rest);
      };
    });
  }, docs);
  write(path.join(docs, 'good.png'), await png(101));
  write(path.join(docs, 'README.md'),
    `# Readme\n\n<base href="file:///${encodeURI(docs.replace(/\\/g, '/'))}/">\n\n![](good.png)\n\n${DIAGRAM}`);
  await openFolder();
  await exportFromMenu('Export Folder to PDF');
  expect(widthsInPdf()).toEqual([101]);
  await expectNothingMissing();
});

test('AC1, AC5: images in any HTML are embedded or named', async () => {
  const lines = [
    '<!-->',
    `<p><img src="image 1.png" alt=User's></p>`,
    '<p><img src="image 2.png" alt="27" screen"></p>',
    '<p><img/src=image%203.png></p>',
    '<img alt="a > b src=other.png" SRC=\'image&#32;4.png\'>',
    '<a title="use <img src=none.png>">link</a>',
    '<!-- <img src="none.png"> -->',
    '<svg width="10" height="10"><title/></svg>',
    '![](image%205.png)',
    '<img srcset="gone.png">',
  ];
  for (const i of [1, 2, 3, 4, 5]) write(path.join(docs, `image ${i}.png`), await png(100 + i));
  write(path.join(docs, 'README.md'), `# Readme\n\n${lines.join('\n\n')}\n`);
  await openFolder();
  await exportFromMenu('Export to PDF');
  expect(widthsInPdf()).toEqual([101, 102, 103, 104, 105]);
  await expect(warnings()).toHaveText(['gone.png in README.md']);
});

test('AC3, AC5: a document cannot hide its images or those of another document', async () => {
  write(path.join(docs, 'README.md'), '# Readme\n\n</div></div></div>\n\n<div class="document-section" id="doc-1"></div>\n\n![](image%201.png)\n\n![](gone.png)\n');
  write(path.join(docs, 'sub', 'page.md'),
    `# Page\n\n<img name="images" src="image 2.png"><img name="querySelectorAll" src="image 3.png"><img name="readyState" src="gone too.png"><img name="querySelector" src="image 3.png"><form name="getElementById"></form>\n\n${DIAGRAM}`);
  write(path.join(docs, 'image 1.png'), await png(101));
  write(path.join(docs, 'sub', 'image 2.png'), await png(102));
  write(path.join(docs, 'sub', 'image 3.png'), await png(103));
  await openFolder();
  await exportFromMenu('Export Folder to PDF');
  expect(widthsInPdf()).toEqual([101, 102, 103]);
  await expect(warnings()).toHaveText(['gone.png in README.md', /^gone too\.png in sub[\\/]page\.md$/]);
});

test('AC4, AC7: a background image from a slow server is waited for, or reported', async () => {
  test.setTimeout(60000); // Two exports, of which one waits for ten seconds
  await serverAnswers(await png(102));
  const background = (wait: string) =>
    `<div style="width:102px;height:40px;background-image:url(https://example.com/a.png${wait})"></div>`;
  write(path.join(docs, 'README.md'), `# Readme\n\n${background('?wait=5000')}\n`);
  await openFolder();
  await exportFromMenu('Export to PDF');
  expect(widthsInPdf()).toEqual([102]);
  await expectNothingMissing();
  await dialog().getByRole('button', { name: 'Done' }).click();

  write(path.join(docs, 'README.md'), `# Readme\n\n${background('?wait=60000')}\n`);
  await exportFromMenu('Export to PDF');
  await expect(warnings()).toHaveText(['https://example.com/a.png?wait=60000 in README.md']);
});

test('AC4: a local image in a style is embedded, and one that is missing in a drawing is reported', async () => {
  const file = write(path.join(docs, 'my banner.png'), await png(103)).replace(/\\/g, '/');
  write(path.join(docs, 'README.md'), [
    '# Readme',
    `<div style="height:40px;background-image:url('file:///${encodeURI(file)}')"></div>`,
    '<svg width="50" height="50"><image href="drawn.png" width="50" height="50"/><image href="data:image/gif;base64,R0lGODlhAQABAAAAACw="/></svg>',
    '<div style="background-image:url(https://example.com/a.png)"></div>',
  ].join('\n\n'));
  await serverAnswers(await png(102));
  await openFolder();
  await exportFromMenu('Export to PDF');
  await expect(warnings()).toHaveText(['drawn.png in README.md']);
});

test('AC6: a diagram that fails while it is drawn is reported', async () => {
  write(path.join(docs, 'README.md'),
    '# Readme\n\n```mermaid\nflowchart TD\n  A@{ img: "https://127.0.0.1:1/gone.png", w: 60, h: 60 }\n```\n\n' + DIAGRAM);
  await openFolder();
  await exportFromMenu('Export to PDF');
  await expect(warnings()).toHaveText(['Diagram 1 in README.md']);
});

test('AC6: a page without a file names a diagram the viewer could not draw', async () => {
  write(path.join(docs, 'README.md'), '# Readme\n');
  const result = await page.evaluate(() => (window as unknown as {
    exportApi: { exportToPdf: (p: { htmlContent: string }) => Promise<{ job?: { warnings?: unknown } }> };
  }).exportApi.exportToPdf({
    htmlContent: '<div class="mermaid-diagram mermaid-rendered"><svg></svg></div>'
      + '<div class="mermaid-diagram"><pre class="mermaid-error">Failed to render diagram</pre></div>',
  }));
  expect(result.job?.warnings).toEqual([{ kind: 'diagram', name: 'Diagram 2' }]);
});

/** Crash the page of every export as soon as it is loaded */
async function crashExportPages(): Promise<void> {
  await electronApp.evaluate(({ app }) => {
    app.on('browser-window-created', (_event, window) => {
      window.webContents.once('did-finish-load', () => window.webContents.forcefullyCrashRenderer());
    });
  });
}

test('a page that crashes ends the export of a page without a file with an error', async () => {
  write(path.join(docs, 'README.md'), '# Readme\n');
  await openFolder();
  await crashExportPages();
  const result = await page.evaluate(() => Promise.race([
    (window as unknown as {
      exportApi: { exportToPdf: (p: { htmlContent: string }) => Promise<{ success: boolean }> };
    }).exportApi.exportToPdf({ htmlContent: '<p>Page</p>' }),
    new Promise((resolve) => setTimeout(() => resolve('no answer'), 15000)),
  ]));
  expect(result).toMatchObject({ success: false, error: { message: 'Export failed: The export page stopped working.' } });
});

test('a page that crashes ends the export of a document with an error', async () => {
  write(path.join(docs, 'README.md'), '# Readme\n');
  await openFolder();
  await crashExportPages();
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.locator('.title-bar__dropdown').getByText('Export to PDF', { exact: true }).click();
  await expect(page.locator('.error-dialog__message')).toHaveText('Export failed: The export page stopped working.', { timeout: 15000 });
  expect(await dialog().count()).toBe(0);
});

test('AC5: the buttons stay in the window when the names are long', async () => {
  const images = [1, 2, 3, 4, 5].map((i) => `![](https://127.0.0.1:1/${i}.png?key=${'a1b2'.repeat(300)})`);
  write(path.join(docs, 'README.md'), `# Readme\n\n${images.join('\n\n')}\n`);
  await openFolder();
  await exportFromMenu('Export to PDF');
  expect(await warnings().count()).toBe(5);
  const box = await dialog().boundingBox();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(await page.evaluate(() => window.innerHeight));
  await dialog().getByRole('button', { name: 'Done' }).click();
});

test('AC7: no warning for an SVG without a size, a lazy or hidden image, one from a slow server, and a diagram', async () => {
  await serverAnswers(await png(102));
  write(path.join(docs, 'README.md'), [
    '# Readme',
    '![](my%20drawing.svg)',
    '<img src="my image.png" loading="lazy">',
    '<details><summary>More</summary><img src="folded.png"></details>',
    '![](https://example.com/a%20b.png?wait=2000)',
    DIAGRAM,
  ].join('\n\n'));
  write(path.join(docs, 'my drawing.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><circle cx="20" cy="20" r="20"/></svg>');
  write(path.join(docs, 'my image.png'), await png(101));
  write(path.join(docs, 'folded.png'), await png(103));
  await openFolder();
  await exportFromMenu('Export to PDF');
  expect(widthsInPdf()).toEqual([101, 102]);
  await expectNothingMissing();
});

test('AC7: images from a server may take longer than ten seconds together', async () => {
  await serverAnswers(await png(102));
  const images = [5000, 10000, 15000].map((wait) => `![](https://example.com/${wait}.png?wait=${wait})`);
  write(path.join(docs, 'README.md'), `# Readme\n\n${images.join('\n\n')}\n`);
  await openFolder();
  await exportFromMenu('Export to PDF');
  expect(widthsInPdf()).toEqual([102]);
  await expectNothingMissing();
});

test('AC4: a server that does not answer holds up the export for ten seconds', async () => {
  await serverAnswers(null);
  write(path.join(docs, 'README.md'), '# Readme\n\n![](https://example.com/slow.png)\n');
  await openFolder();
  await exportFromMenu('Export to PDF');
  const asked = await electronApp.evaluate(() => (globalThis as unknown as { askedAt: number }).askedAt);
  expect(Date.now() - asked).toBeGreaterThan(9000);
  expect(Date.now() - asked).toBeLessThan(20000);
  await expect(warnings()).toHaveText(['https://example.com/slow.png in README.md']);
});

/** Answer every https request by its path: this image, or 404 for one with "gone" in it */
async function serverAnswersSome(image: Buffer): Promise<void> {
  await electronApp.evaluate(({ session }, base64) => {
    session.defaultSession.protocol.handle('https', (request) => request.url.includes('gone')
      ? new Response('Not found', { status: 404 })
      : new Response(Buffer.from(base64, 'base64')));
  }, image.toString('base64'));
}

const diagramWith = (...labels: string[]) =>
  `\`\`\`mermaid\ngraph TD\n${labels.map((label, i) => `  N${i}["${label}"] --> E${i}`).join('\n')}\n\`\`\`\n`;
const fileUrl = (file: string) => `file:///${encodeURI(file.replace(/\\/g, '/'))}`;

test('#45 AC1, AC4: a local image in the label of a diagram is embedded, or named with its document', async () => {
  // The first image is slow, so that Mermaid is still drawing when the images of the page are known
  await serverAnswers(await png(104));
  write(path.join(docs, 'README.md'), `# Readme\n\n${diagramWith("<img src='https://example.com/a.png?wait=2000'>")}\n${diagramWith("<img src='my image.png'>", "Text <img src='good.png'>", 'No image')}\n${diagramWith("<img src='only in sub.png'>")}`);
  write(path.join(docs, 'sub', 'page.md'), `# Page\n\n${diagramWith("<img src='only in sub.png'>", "<img src='damaged.png'>")}`);
  write(path.join(docs, 'my image.png'), await png(101));
  write(path.join(docs, 'good.png'), await png(102));
  write(path.join(docs, 'sub', 'only in sub.png'), await png(103));
  write(path.join(docs, 'sub', 'damaged.png'), 'this is no image');
  await openFolder();
  await exportFromMenu('Export Folder to PDF');
  expect(widthsInPdf()).toEqual([101, 102, 103, 104]);
  await expect(warnings()).toHaveText(['only in sub.png in README.md', /^damaged\.png in sub[\\/]page\.md$/]);
});

test('#45 AC1: the label of a diagram has room for its image', async () => {
  // The same diagram with the image as data, which Mermaid could always measure
  const image = await png(101);
  write(path.join(docs, 'README.md'), `# Readme\n\n${diagramWith("Text <img src='good.png'>")}\n${diagramWith(`Text <img src='data:image/png;base64,${image.toString('base64')}'>`)}`);
  write(path.join(docs, 'good.png'), image);
  await electronApp.evaluate(({ app }) => {
    app.on('browser-window-created', (_event, window) => {
      const { printToPDF } = window.webContents;
      window.webContents.printToPDF = async (options) => {
        (globalThis as unknown as { sizes?: unknown }).sizes = await window.webContents.mainFrame.executeJavaScript(
          `[...document.querySelectorAll('pre.mermaid > svg')].map((svg) => svg.getAttribute('viewBox'))`);
        return printToPDF.call(window.webContents, options);
      };
    });
  });
  await openFolder();
  await exportFromMenu('Export to PDF');
  await expectNothingMissing();
  const sizes = await electronApp.evaluate(() => (globalThis as unknown as { sizes: string[] }).sizes);
  expect(sizes).toHaveLength(2);
  expect(sizes[0]).toBe(sizes[1]);
});

test('#45 AC1: a label whose image has an address Mermaid refuses does not stop the other diagrams', async () => {
  write(path.join(docs, 'good.png'), await png(101));
  write(path.join(docs, 'README.md'), `# Readme\n\n${diagramWith(`<img src='${fileUrl(path.join(docs, 'good.png'))}'>`)}\n${diagramWith("<img src='good.png'>")}`);
  await openFolder();
  await exportFromMenu('Export to PDF');
  expect(widthsInPdf()).toEqual([101]);
  await expect(warnings()).toHaveText(['An image in a diagram in README.md']);
});

test('#45 AC2, AC4: an https image in a style or a drawing that does not load is named', async () => {
  await serverAnswersSome(await png(102));
  write(path.join(docs, 'README.md'), ['# Readme',
    '<style>.c::before{content:url(https://example.com/gone-before.png)}</style>',
    '<div style="width:102px;height:40px;background:url(https://example.com/ok.png)"></div>',
    '<div class="c" style="height:40px;background:url(https://example.com/gone.png)"></div>',
    '<svg width="50" height="50"><image href="https://example.com/gone-drawn.png" width="50" height="50"/><image href="https://example.com/ok-drawn.png" width="50" height="50"/></svg>',
  ].join('\n\n'));
  write(path.join(docs, 'sub', 'page.md'), '# Page\n\n<div style="height:40px;background:url(https://example.com/gone.png)"></div>\n');
  await openFolder();
  await exportFromMenu('Export Folder to PDF');
  expect(widthsInPdf()).toEqual([102]);
  await expect(warnings()).toHaveText([
    'https://example.com/gone.png in README.md',
    'https://example.com/gone-before.png in README.md',
    'https://example.com/gone-drawn.png in README.md',
    /^https:\/\/example\.com\/gone\.png in sub[\\/]page\.md$/,
  ]);
});

test('#45 AC2: an https image in a style is named when its server cannot be reached', async () => {
  write(path.join(docs, 'README.md'), '# Readme\n\n<div style="height:40px;background:url(https://127.0.0.1:1/gone.png)"></div>\n');
  await openFolder();
  await exportFromMenu('Export to PDF');
  await expect(warnings()).toHaveText(['https://127.0.0.1:1/gone.png in README.md']);
});

test('#45 AC3, AC4: a local image with a full address in a style or a drawing is in the PDF', async () => {
  const address = async (width: number) => fileUrl(write(path.join(docs, `my image (${width}).png`), await png(width)));
  const size = 'width:150px;height:40px';
  const damaged = fileUrl(write(path.join(docs, 'damaged one.png'), 'this is no image'));
  write(path.join(docs, 'README.md'), ['# Readme',
    `<style>.a{${size};background:no-repeat url("${await address(101)}")} .b::before{content:url("${await address(102)}")} @media print{.c{--image:url('${await address(103)}');${size};background-image:var(--image)}}</style>`,
    '<div class="a"></div>', '<div class="b"></div>', '<div class="c"></div>',
    `<div style="${size};background:url('${await address(104)}'), url('${await address(105)}')"></div>`,
    `<svg width="150" height="40"><image href="${await address(106)}" width="150" height="40"/></svg>`,
    `<div style="${size};background:url('${damaged}')"></div>`,
  ].join('\n\n'));
  await openFolder();
  await exportFromMenu('Export Folder to PDF');
  expect(widthsInPdf()).toEqual([101, 102, 103, 104, 105, 106]);
  await expect(warnings()).toHaveText(['damaged one.png in README.md']);
});

test('odd addresses do not stop the export', async () => {
  write(path.join(docs, 'README.md'), '# Readme\n\n<svg><image href="http://"/><image/></svg>\n\n<div><math><image></image></math></div>\n\n![](good.png)\n');
  write(path.join(docs, 'good.png'), await png(101));
  await openFolder();
  await exportFromMenu('Export Folder to PDF');
  expect(widthsInPdf()).toEqual([101]);
  await expect(warnings()).toHaveText(['http:// in README.md']);
});

test('images in styles that the page may not load are named', async () => {
  await serverAnswers(await png(102));
  write(path.join(docs, 'README.md'), ['# Readme',
    '<style>.b{background:url(a.png)} .c::before{content:url(b.png)} .d{background:url(https://example.com/ok.png)} .e{mask:url(#m)}</style>',
    '<div class="b"></div><div class="c"></div><div class="d">d</div><div class="e">e</div>',
    '<div style="background:url(http://intranet/x.png)"></div>', DIAGRAM].join('\n\n'));
  await openFolder();
  await exportFromMenu('Export to PDF');
  await expect(warnings()).toHaveText(['a.png in README.md', 'b.png in README.md', 'http://intranet/x.png in README.md']);
});

test('a loose comment does not move the documents', async () => {
  write(path.join(docs, 'README.md'), '# Readme\n\n<!-- todo\n');
  write(path.join(docs, 'b.md'), '# B\n\n<div>--></div>\n');
  write(path.join(docs, 'sub', 'c.md'), '# C\n\n![](pic.png)\n\n![](gone.png)\n');
  write(path.join(docs, 'sub', 'pic.png'), await png(101));
  await openFolder();
  await exportFromMenu('Export Folder to PDF');
  expect(widthsInPdf()).toEqual([101]);
  await expect(warnings()).toHaveText([/^gone\.png in sub[\\/]c\.md$/]);
});

test('fields of a form do not stop the export', async () => {
  const fields = ['matches', 'removeAttribute', 'getAttribute', 'closest', 'querySelector', 'style'].map((n) => `<input name="${n}" id="${n}">`).join('');
  write(path.join(docs, 'README.md'), `# Readme\n\n<style>.x{background:url(a.png)}</style>\n\n<form class="x" name="f" style="list-style-image:url(c.png)">${fields}<img src="good.png"></form>\n\n${DIAGRAM}`);
  write(path.join(docs, 'good.png'), await png(101));
  await openFolder();
  await exportFromMenu('Export Folder to PDF');
  expect(widthsInPdf()).toEqual([101]);
  await expect(warnings()).toHaveText(['a.png in README.md', 'c.png in README.md']);
});

test('#45 AC1: an image in any label of a diagram is in the PDF with room around it', async () => {
  const image = (width: number) => `<img src='${width}.png'>`;
  const diagrams = [
    `graph TD\n  A -->|"${image(101)}"| B\n  subgraph S["${image(102)}"]\n    C --> D\n  end`,
    `graph TD\n  A["<img loading='lazy' data-export-image='7' src='103.png'>"] --> B`,
    `erDiagram\n  A["${image(104)}"] { string n }`,
    `block-beta\n  a["${image(105)}"] b`,
    `classDiagram\n  class A["${image(106)}"]`,
    `stateDiagram-v2\n  s1: ${image(107)}\n  [*] --> s1`,
    `graph TD\n  A -->|"<img src='gone.png'>"| B["<img data-export-image='x'>"]`,
  ];
  for (let width = 101; width <= 107; width++) write(path.join(docs, `${width}.png`), await png(width));
  write(path.join(docs, 'README.md'), `# Readme\n\n${diagrams.map((diagram) => `\`\`\`mermaid\n${diagram}\n\`\`\``).join('\n\n')}\n`);
  await openFolder();
  await exportFromMenu('Export to PDF');
  // Chromium leaves an image that is cut off completely out of the PDF
  expect(widthsInPdf()).toEqual([101, 102, 103, 104, 105, 106, 107]);
  await expect(warnings()).toHaveText(['gone.png in README.md', 'An image in a diagram in README.md']);
});

test('#45 AC3: a file in a style is found and named, however it is used', async () => {
  const good = fileUrl(write(path.join(docs, 'good.png'), await png(101)));
  const damaged = fileUrl(write(path.join(docs, 'damaged.png'), 'this is no image'));
  write(path.join(docs, 'README.md'), ['# Readme',
    `<style>:root{--c:red} .a{width:150px;height:40px;background:var(--c) url("${good}")} .other{background:url("${damaged}")} .x{--x:"${'url(file:'.repeat(20000)}"}</style>`,
    '<div class="a"></div>'].join('\n\n'));
  write(path.join(docs, 'sub', 'page.md'), `# Page\n\n<div class="other"></div>\n\n![](../damaged.png)\n\n<div style="background-image:${Array(800).fill(`url('${good}')`).join()}"></div>\n`);
  await openFolder();
  await exportFromMenu('Export Folder to PDF');
  expect(widthsInPdf()).toEqual([101]);
  await expect(warnings()).toHaveText([/^(\.\.\/)?damaged\.png in sub[\\/]page\.md$/, /^damaged\.png in sub[\\/]page\.md$/]);
});

test('#45: names in a page without a file do not stop its export', async () => {
  write(path.join(docs, 'README.md'), '# Readme\n');
  const result = await page.evaluate(() => (window as unknown as {
    exportApi: { exportToPdf: (p: { htmlContent: string }) => Promise<{ success: boolean; job?: { warnings?: unknown } }> };
  }).exportApi.exportToPdf({ htmlContent: '<h1 id="exportImages">Export images</h1><img src="gone.png">' }));
  expect(result.job?.warnings).toEqual([{ kind: 'image', name: 'gone.png' }]);
});

test('#45: what a document writes itself does not hide a missing image or change its text', async () => {
  const good = fileUrl(write(path.join(docs, 'good.png'), await png(101)));
  write(path.join(docs, 'README.md'), ['# Readme',
    diagramWith("<img src='good.png'>", "x <img data-export-image='0' src='gone.png'>"),
    `<style>.a::before{content:"url(${good})"}</style>`, '<p class="a"></p>',
    '<div style="background:url(blob:https://example.com/1)"></div>'].join('\n\n'));
  write(path.join(docs, 'sub', 'page.md'), '# Page\n\n<img data-export-image="0">\n');
  await electronApp.evaluate(({ app }) => {
    app.on('browser-window-created', (_event, window) => {
      const { printToPDF } = window.webContents;
      window.webContents.printToPDF = async (options) => {
        (globalThis as unknown as { text?: unknown }).text = await window.webContents.mainFrame.executeJavaScript(
          "getComputedStyle(document.querySelector('.a'), '::before').content");
        return printToPDF.call(window.webContents, options);
      };
    });
  });
  await openFolder();
  await exportFromMenu('Export Folder to PDF');
  expect(widthsInPdf()).toEqual([101]);
  await expect(warnings()).toHaveText(['gone.png in README.md', 'blob:https://example.com/1 in README.md']);
  expect(await electronApp.evaluate(() => (globalThis as unknown as { text: string }).text)).toBe(`"url(${good})"`);
});

/** GHSA-942x-3vjr-7wqp */
test('#67: a document cannot tell from its styles what is in a file', async () => {
  const asked = async () => electronApp.evaluate(() => (globalThis as unknown as { askedAt?: number }).askedAt);
  await serverAnswers(await png(102));
  const start = Buffer.from('TOP SECRET').toString('base64').slice(0, 8);
  const secret = fileUrl(write(path.join(docs, 'secret.txt'), 'TOP SECRET'));
  write(path.join(docs, 'README.md'), ['# Readme',
    `<style>img[src*="${start}"], div[style*="${start}"]{border-image-source:url(https://example.com/a.png)}</style>`,
    `<img src="secret.txt"><div style="background:url('${secret}')">x</div>`].join('\n\n'));
  await openFolder();
  await exportFromMenu('Export Folder to PDF');
  expect(await asked()).toBeUndefined();
});
