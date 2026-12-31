/**
 * Unit Tests: images in a PDF export (issue #33)
 *
 * The HTML comes from markdown-it, as in the export, because its encoding of
 * image addresses is what went wrong.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import path from 'path';
import fs from 'fs';
import os from 'os';
import MarkdownIt from 'markdown-it';
import { embedImages, toWarnings } from '../../../src/main/services/export/export-content';
import { toMdFileUrl } from '../../../src/shared/utils/link-paths';

const md = new MarkdownIt({ html: true, linkify: true, typographer: true });
const NAMES = ['plain.png', 'my image.png', 'C# notes.png', '100% done.png', 'this & that.png', 'copy (1).png', "it's.png", 'été.png'];

let root: string;
let documentPath: string;

/** What a file with this content looks like in the page */
const data = (content: string, mime = 'image/png') => `src="data:${mime};base64,${Buffer.from(content).toString('base64')}"`;
const embed = (markdown: string) => embedImages(md.render(markdown), { documentPath });

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'markread-export-'));
  documentPath = path.join(root, 'doc.md');
  fs.mkdirSync(path.join(root, 'my images'));
  for (const name of NAMES) {
    fs.writeFileSync(path.join(root, name), name);
    fs.writeFileSync(path.join(root, 'my images', name), `sub ${name}`);
  }
  fs.writeFileSync(path.join(root, 'a%20b.png'), 'literal');
  fs.writeFileSync(path.join(root, 'drawing.svg'), '<svg/>');
});

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('embedImages', () => {
  it.each(NAMES)('embeds %s, written with encoding and between angle brackets', async (name) => {
    expect(await embed(`![](${encodeURIComponent(name).replace(/\(/g, '%28').replace(/\)/g, '%29')})`)).toContain(data(name));
    expect(await embed(`![](<${name.replace(/%/g, '%25')}>)`)).toContain(data(name));
    expect(await embed(`![](<my images/${name.replace(/%/g, '%25')}>)`)).toContain(data(`sub ${name}`));
  });

  it('embeds a file whose name really has %20 in it', async () => {
    expect(await embed('![](a%20b.png)')).toContain(data('literal'));
  });

  it('embeds images with a complete address, also without a document', async () => {
    const file = path.join(root, 'C# notes.png');
    expect(await embedImages(`<img src="${toMdFileUrl(file)}">`, 'page')).toContain(data('C# notes.png'));
    expect(await embedImages(`<img src="${toMdFileUrl(file).replace('mdfile:', 'file:')}">`, 'page')).toContain(data('C# notes.png'));
  });

  it('reads the src of an HTML tag, whatever else the tag has', async () => {
    const html = `<p><img alt="a > b src=other.png" SRC='my image.png' width=20><img src=plain.png></p>`;
    const result = await embedImages(html, { documentPath });
    expect(result).toContain(data('my image.png'));
    expect(result).toContain(data('plain.png'));
    expect(result).toContain('width=20');
    expect(result.match(/<img /g)).toHaveLength(2);
  });

  it('reads a tag with a loose quote as a browser does', async () => {
    for (const html of [`<img src="plain.png" alt=User's>`, '<img src="plain.png" alt="27" screen">', '<img/src=plain.png>']) {
      const result = await embedImages(`<p>${html}</p><img src='my image.png'>`, { documentPath });
      expect(result).toContain(data('plain.png'));
      expect(result).toContain(data('my image.png'));
    }
  });

  it('leaves the text of an image tag alone where it is no tag', async () => {
    for (const html of [
      '<a title="use <img src=plain.png>">x</a>',
      '<!-- <img src="plain.png"> -->',
      '<textarea><img src="plain.png"></textarea>',
      '<style>/* <img src="plain.png"> */</style>',
    ]) {
      const result = await embedImages(`${html}<IMG src="my image.png">`, { documentPath });
      expect(result.startsWith(html)).toBe(true);
      expect(result.slice(html.length)).toContain(data('my image.png'));
    }
  });

  it('leaves alone what is no complete image tag', async () => {
    for (const html of ['<img src="plain.png"', '<imgs src="plain.png">', '<img>', '<img src="">']) {
      expect(await embedImages(html, { documentPath })).toBe(html);
    }
  });

  it('embeds a file: address with a loose # or ?', async () => {
    const address = `file:///${path.join(root, 'C# notes.png').replace(/\\/g, '/')}`;
    expect(await embedImages(`<img src="${address}">`, { documentPath })).toContain(data('C# notes.png'));
  });

  // The server name "." is this computer, which gives a network path without a network
  it.runIf(process.platform === 'win32')('embeds an image on a network share', async () => {
    const share = `//./${path.join(root, 'my image.png').replace(/\\/g, '/')}`;
    for (const src of [share, encodeURI(share), `file:${share}`, `file:///${share}`]) {
      expect(await embedImages(`<img src="${src}">`, { documentPath })).toContain(data('my image.png'));
    }
  });

  it('gives an SVG its own type', async () => {
    expect(await embed('![](drawing.svg)')).toContain(data('<svg/>', 'image/svg+xml'));
  });

  it('keeps an image that is not there, with its name as the reader knows it', async () => {
    expect(await embed('![](not%20here.png)')).toContain('data-export-name="not here.png" src="not%20here.png"');
    expect(await embed('![](<my images>)')).toContain('data-export-name="my images"');
    expect(await embedImages('<img src="my image.png">', 'page')).toContain('src="my image.png"');
  });

  it('embeds an image with two dots in its name or folder', async () => {
    fs.mkdirSync(path.join(root, 'notes..old'));
    fs.writeFileSync(path.join(root, 'notes..old', 'v1..v2.png'), 'dots');
    expect(await embed('![](notes..old/v1..v2.png)')).toContain(data('dots'));
  });

  it('does not put a file of this computer in a page of a repository', async () => {
    const file = path.join(root, 'plain.png');
    for (const src of [toMdFileUrl(file), toMdFileUrl(file).replace('mdfile:', 'file:'), file, 'plain.png']) {
      const result = await embedImages(`<img src="${src}">`, 'repository');
      expect(result).not.toContain('base64');
      expect(result).toContain('data-export-name=');
    }
  });

  it('understands every character reference, and keeps an address it does not replace', async () => {
    expect(await embedImages('<img src="&eacute;t&#233;.png">', { documentPath })).toContain(data('été.png'));
    expect(await embedImages('<img src="this &#x26; that.png">', { documentPath })).toContain(data('this & that.png'));
    expect(await embedImages(String.raw`<img src=".\my images\plain.png">`, { documentPath })).toContain(data('sub plain.png'));
    const remote = 'src="https://example.com/a?b=1&#38;c=2"';
    const result = await embedImages(`<img ${remote}>`, { documentPath });
    expect(result).toContain(remote);
    expect(result.match(/ src=/g)).toHaveLength(1);
  });

  it('leaves the address of an image on the internet as it is', async () => {
    expect(await embed('![](https://example.com/a%20b.png?x=1&y=2)')).toContain(
      '<img loading="lazy" data-export-name="https://example.com/a%20b.png?x=1&amp;y=2" src="https://example.com/a%20b.png?x=1&amp;y=2"');
  });

  it('changes nothing else', async () => {
    const html = md.render('# Title\n\n`<img src="my image.png">` and $& $1\n');
    expect(await embedImages(html, { documentPath })).toBe(html);
  });
});

describe('toWarnings', () => {
  it('names each item once per document, in the order of the documents', () => {
    const image = (name: string, document: number | null) => ({ kind: 'image' as const, name, document });
    expect(toWarnings([
      image('a.png', 1),
      image('a.png', 0),
      image('a.png', 1),
      { kind: 'diagram', name: 'Diagram 2', document: 0 },
    ], ['one.md', 'sub/two.md'])).toEqual([
      { kind: 'image', name: 'a.png', document: 'one.md' },
      { kind: 'diagram', name: 'Diagram 2', document: 'one.md' },
      { kind: 'image', name: 'a.png', document: 'sub/two.md' },
    ]);
    expect(toWarnings([image('a.png', null)], [])).toEqual([{ kind: 'image', name: 'a.png', document: undefined }]);
    expect(toWarnings([], ['one.md'])).toEqual([]);
  });
});
