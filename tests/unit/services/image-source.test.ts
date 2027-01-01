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

  it('looks at the bytes when the name or the server does not tell', async () => {
    const png = Buffer.from('89504e470d0a1a0a0000', 'hex');
    const store = async () => new Response(png, { headers: { 'content-type': 'binary/octet-stream' } });
    expect(await readImage('https://a.test/photo.png', store)).toEqual({ bytes: png, type: 'image/png' });
    const plain = async () => new Response(png, { headers: { 'content-type': 'text/plain' } });
    expect((await readImage('https://a.test/photo.png', plain)).type).toBe('image/png');
    const folder = mkdtempSync(join(tmpdir(), 'markread-34-'));
    writeFileSync(join(folder, 'photo'), Buffer.from('ffd8ffe0', 'hex'));
    writeFileSync(join(folder, 'secret.txt'), 'password');
    expect((await readImage(toMdFileUrl(join(folder, 'photo')), noWeb)).type).toBe('image/jpeg');
    await expect(readImage(toMdFileUrl(join(folder, 'secret.txt')), noWeb)).rejects.toThrow('not an image');
    await expect(readImage('https://a.test/a.png', async () => new Response('page'))).rejects.toThrow('not an image');
  });

  it('refuses what is not an image', async () => {
    const page = async () => new Response('x', { headers: { 'content-type': 'text/html' } });
    const missing = async () => new Response('x', { status: 404, headers: { 'content-type': 'image/png' } });
    await expect(readImage('https://a.test/a.png', page)).rejects.toThrow('not an image');
    await expect(readImage('https://a.test/a.png', missing)).rejects.toThrow('404');
    for (const src of [
      'C:\\secret.png', 'http://a.test/a.png', 'data:text/html,x',
    ]) await expect(readImage(src, noWeb)).rejects.toThrow('not an image');
    expect(noWeb).not.toHaveBeenCalled();
  });
});

it.runIf(process.platform === 'win32')('refuses an image on another computer in the network', async () => {
  for (const src of ['file://blocked.invalid/share/a.png', 'mdfile:///%2F%2Fblocked.invalid/share/a.png', 'mdfile:///%5C%5Cblocked.invalid/share/a.png']) {
    await expect(readImage(src, () => Promise.reject(new Error('not from the web')))).rejects.toThrow('another computer');
  }
});
