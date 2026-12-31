import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { describe, expect, it, vi } from 'vitest';
import { readImage } from '../../../src/main/services/image-source';
import { toMdFileUrl } from '../../../src/shared/utils/link-paths';

const noWeb = vi.fn(async () => { throw new Error('not expected'); });

describe('readImage', () => {
  it('reads a file by both kinds of address', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'markread-34-')), 'A #b.png');
    writeFileSync(file, 'bytes');
    for (const src of [toMdFileUrl(file), pathToFileURL(file).href]) {
      expect(await readImage(src, noWeb)).toEqual({ bytes: Buffer.from('bytes'), type: 'image/png' });
    }
  });

  it('reads an image in the address itself', async () => {
    expect(await readImage('data:image/gif;base64,QUI=', noWeb)).toEqual({ bytes: Buffer.from('AB'), type: 'image/gif' });
    expect(await readImage('data:image/svg+xml;charset=utf-8,%3Csvg/%3E', noWeb))
      .toEqual({ bytes: Buffer.from('<svg/>'), type: 'image/svg+xml' });
  });

  it('keeps a % that starts no code, as a browser does', async () => {
    expect((await readImage("data:image/svg+xml;utf8,<svg width='100%' id='%C3%A9é'/>", noWeb)).bytes.toString())
      .toBe("<svg width='100%' id='éé'/>");
  });

  it('stops when a server that tells no size sends too much', async () => {
    let sent = 0;
    const endless = async () => new Response(new ReadableStream({
      pull(controller) {
        sent += 1;
        controller.enqueue(new Uint8Array(10 * 1024 * 1024));
      },
    }), { headers: { 'content-type': 'image/png' } });
    await expect(readImage('https://a.test/a.png', endless)).rejects.toThrow('too large');
    expect(sent).toBeLessThan(15);
  });

  it('reads one from the web', async () => {
    const web = async () => new Response('x', { headers: { 'content-type': 'image/svg+xml; charset=utf-8' } });
    expect(await readImage('https://a.test/a', web)).toEqual({ bytes: Buffer.from('x'), type: 'image/svg+xml' });
  });

  it('refuses what is not an image', async () => {
    const page = async () => new Response('x', { headers: { 'content-type': 'text/html' } });
    const missing = async () => new Response('x', { status: 404, headers: { 'content-type': 'image/png' } });
    await expect(readImage('https://a.test/a.png', page)).rejects.toThrow('not an image');
    await expect(readImage('https://a.test/a.png', missing)).rejects.toThrow('404');
    for (const src of [
      'mdfile:///C:/Users/me/secret.txt', 'file:///C:/secret.txt', 'C:\\secret.png', 'http://a.test/a.png', 'data:text/html,x',
    ]) await expect(readImage(src, noWeb)).rejects.toThrow('not an image');
    expect(noWeb).not.toHaveBeenCalled();
  });
});
