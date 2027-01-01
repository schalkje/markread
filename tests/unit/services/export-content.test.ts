/**
 * Unit Tests: images in a PDF export (issue #33)
 *
 * The addresses come from markdown-it, as in the export, because its encoding
 * is what went wrong. How the page lists its images is tested in
 * tests/e2e/issue-33-export-images.spec.ts, as only a browser can do that.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import path from 'path';
import fs from 'fs';
import os from 'os';
import MarkdownIt from 'markdown-it';
import { ImageReader, setImageScript, type ImageSource, toWarnings } from '../../../src/main/services/export/export-content';
import { toMdFileUrl } from '../../../src/shared/utils/link-paths';
import { rememberOpened } from '../../../src/main/services/network-access';

const md = new MarkdownIt({ html: true, linkify: true, typographer: true });
const NAMES = ['plain.png', 'my image.png', 'C# notes.png', '100% done.png', 'this & that.png', 'copy (1).png', "it's.png", 'été.png'];

let root: string;
let source: { documentPath: string };

/** What a file with this content looks like in the page */
const data = (content: string, mime = 'image/png') => `data:${mime};base64,${Buffer.from(content).toString('base64')}`;
/** The address markdown-it gives an image */
const srcOf = (markdown: string) => md.parseInline(markdown, {})[0].children![0].attrGet('src')!;
const readImage = (src: string, from: ImageSource) => new ImageReader().read(src, from);
const read = (markdown: string) => readImage(srcOf(markdown), source);
const slashes = (file: string) => file.replace(/\\/g, '/');

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'markread-export-'));
  source = { documentPath: path.join(root, 'doc.md') };
  fs.mkdirSync(path.join(root, 'my images'));
  fs.mkdirSync(path.join(root, 'notes..old'));
  for (const name of NAMES) {
    fs.writeFileSync(path.join(root, name), name);
    fs.writeFileSync(path.join(root, 'my images', name), `sub ${name}`);
  }
  fs.writeFileSync(path.join(root, 'a%20b.png'), 'literal');
  fs.writeFileSync(path.join(root, 'drawing.svg'), '<svg/>');
  fs.writeFileSync(path.join(root, 'notes..old', 'v1..v2.png'), 'dots');
});

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('ImageReader', () => {
  it.each(NAMES)('reads %s, written with encoding and between angle brackets', async (name) => {
    expect(await read(`![](${encodeURIComponent(name).replace(/\(/g, '%28').replace(/\)/g, '%29')})`)).toBe(data(name));
    expect(await read(`![](<${name.replace(/%/g, '%25')}>)`)).toBe(data(name));
    expect(await read(`![](<my images/${name.replace(/%/g, '%25')}>)`)).toBe(data(`sub ${name}`));
  });

  it('reads a file whose name really has %20 in it, or two dots', async () => {
    expect(await read('![](a%20b.png)')).toBe(data('literal'));
    expect(await read('![](notes..old/v1..v2.png)')).toBe(data('dots'));
  });

  it('reads a complete address, also with a loose # or ? and without a document', async () => {
    const file = path.join(root, 'C# notes.png');
    for (const src of [toMdFileUrl(file), toMdFileUrl(file).replace('mdfile:', 'file:'), `file:///${slashes(file)}`]) {
      expect(await readImage(src, source)).toBe(data('C# notes.png'));
      expect(await readImage(src, 'page')).toBe(data('C# notes.png'));
    }
    expect(await readImage('plain.png', 'page')).toBeNull();
  });

  // The server name "." is this computer, which gives a network path without a network
  it.runIf(process.platform === 'win32')('reads an image on a network share', async () => {
    const share = `//./${slashes(path.join(root, 'my image.png'))}`;
    for (const src of [share, encodeURI(share), `file:${share}`, `file:///${share}`]) {
      expect(await readImage(src, source)).toBe(data('my image.png'));
    }
  });

  it('gives an SVG its own type', async () => {
    expect(await read('![](drawing.svg)')).toBe(data('<svg/>', 'image/svg+xml'));
  });

  it('reads nothing for an image that is not there or not on this computer', async () => {
    for (const src of ['not%20here.png', 'my%20images', 'https://example.com/plain.png', data('x')]) {
      expect(await readImage(src, source)).toBeNull();
    }
  });

  it('leaves out a file that is too large for the page', async () => {
    const file = path.join(root, 'recording.mp4');
    fs.writeFileSync(file, '');
    fs.truncateSync(file, 500 * 1024 * 1024);
    expect(await readImage('recording.mp4', source)).toBeNull();
  });

  it('never reads a file of this computer for a repository', async () => {
    const file = path.join(root, 'plain.png');
    for (const src of [toMdFileUrl(file), toMdFileUrl(file).replace('mdfile:', 'file:'), file, 'plain.png']) {
      expect(await readImage(src, 'repository')).toBeNull();
    }
  });
});

describe('ImageReader with a computer in the network that does not answer', () => {
  it.runIf(process.platform === 'win32')('waits for that computer once, and reads the other files', async () => {
    const asked: string[] = [];
    const reader = new ImageReader(50, (file) => {
      asked.push(file);
      return file.startsWith('\\\\silent') ? new Promise(() => { /* never answers */ }) : Promise.resolve('data:');
    });
    const from = { documentPath: 'C:\\docs\\doc.md' };
    expect(await reader.read('//nas/share/a.png', from)).toBeNull(); // The reader opened nothing there
    expect(asked).toEqual([]);
    await rememberOpened('//silent/badge');
    await rememberOpened('//nas/share');
    expect(await reader.read('//silent/badge/1.svg', from)).toBeNull();
    expect(await reader.read('//SILENT/badge/2%20b.svg', from)).toBeNull();
    expect(await reader.read('//nas/share/a.png', from)).toBe('data:');
    expect(await reader.read('a.png', from)).toBe('data:');
    expect(asked).toEqual(['\\\\silent\\badge\\1.svg', '\\\\nas\\share\\a.png', 'C:\\docs\\a.png']);
  });
});

describe('setImageScript', () => {
  it('gives the image exactly this address', () => {
    const image = { src: '' };
    const address = `data:"'\\ </script>`;
    new Function('window', setImageScript(1, address))({ exportImages: [null, { image }] });
    expect(image.src).toBe(address);
  });
});

describe('toWarnings', () => {
  const image = (src: string, document: number | null, alt?: string) => ({ kind: 'image' as const, src, alt, document });

  it('names each item once per document, in the order of the documents', () => {
    expect(toWarnings([
      image('a.png', 1),
      image('a.png', 0),
      image('a.png', 1),
      { kind: 'diagram', src: 'Diagram 2', document: 0 },
    ], ['one.md', 'sub/two.md'])).toEqual([
      { kind: 'image', name: 'a.png', document: 'one.md' },
      { kind: 'diagram', name: 'Diagram 2', document: 'one.md' },
      { kind: 'image', name: 'a.png', document: 'sub/two.md' },
    ]);
    expect(toWarnings([image('a.png', null)], [])).toEqual([{ kind: 'image', name: 'a.png', document: undefined }]);
    expect(toWarnings([], ['one.md'])).toEqual([]);
  });

  it('names an image as the reader knows it', () => {
    const names = toWarnings([
      image('not%20here.png', 0),
      image('https://example.com/a%20b.png', 0),
      image(data('x'), 0, 'Logo'),
      image(data('y'), 0),
    ], ['one.md']).map(({ name }) => name);
    expect(names).toEqual(['not here.png', 'https://example.com/a%20b.png', 'Logo', 'Embedded image']);
  });
});
