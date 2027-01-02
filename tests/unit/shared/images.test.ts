import { describe, expect, it } from 'vitest';
import {
  detectImageType, getImageName, getImageType, hasRoomForButtons, isSvgFile, pathOfMdFileUrl,
} from '../../../src/shared/utils/images';
import { toMdFileUrl } from '../../../src/shared/utils/link-paths';

describe('images', () => {
  it('knows an image by its name', () => {
    expect(getImageType('C:\\docs\\A B.PNG')).toBe('image/png');
    expect(getImageType('photo.jfif')).toBe('image/jpeg');
    expect(getImageType('a.svg')).toBe('image/svg+xml');
    for (const name of ['a.md', 'svg', 'a.svg.md', 'a.constructor', '']) expect(getImageType(name)).toBeUndefined();
    expect(isSvgFile('A.SVG')).toBe(true);
    expect(isSvgFile('svg')).toBe(false);
  });

  it.each([
    ['89504e470d0a1a0a', 'image/png'], ['ffd8ffe0', 'image/jpeg'], ['474946383961', 'image/gif'],
    ['524946460000000057454250', 'image/webp'], ['0000001c6674797061766966', 'image/avif'], ['424d00', 'image/bmp'],
    ['00000100', 'image/x-icon'], ['3c68746d6c3e', undefined], ['', undefined],
  ])('knows an image by its first bytes %s', (hex, type) => {
    expect(detectImageType(Buffer.from(hex, 'hex'))).toBe(type);
  });

  it('has buttons from 100 by 60', () => {
    expect(hasRoomForButtons(100, 60)).toBe(true);
    expect(hasRoomForButtons(99, 60)).toBe(false);
    expect(hasRoomForButtons(100, 59)).toBe(false);
  });

  it.each(['C:\\My Docs\\C# 100%.svg', '\\\\nas\\share\\a?.png'])('finds the path in the address of %s', (path) => {
    expect(pathOfMdFileUrl(toMdFileUrl(path))).toBe(path.replace(/\\/g, '/'));
  });

  it('gives no path for another address', () => {
    for (const src of ['https://a.test/a.svg', 'data:image/png;base64,AA', 'mdfile:///%']) expect(pathOfMdFileUrl(src)).toBeNull();
  });

  it.each([
    ['mdfile:///C:/My%20Docs/A%20%23b.png', 'image/png', 'A #b.png'],
    ['https://a.test/x/photo.jpg?size=2#top', 'image/jpeg', 'photo.jpg'],
    ['https://a.test/badge/build', 'image/svg+xml', 'build.svg'],
    ['https://a.test/a%2F..%2Fb%3A.png', 'image/png', 'a_.._b_.png'],
    ['https://a.test/', 'image/gif', 'image.gif'],
    ['https://a.test/photo', 'image/jpg', 'photo.jpg'],
    ['https://a.test/icon', 'image/vnd.microsoft.icon', 'icon.ico'],
    ['https://a.test/photo', 'image/x-unknown', 'photo'],
    ['data:image/png;base64,AA/BB', 'image/png', 'image.png'],
  ])('saves %s under a name that fits', (src, type, name) => {
    expect(getImageName(src, type)).toBe(name);
  });

  it.each([
    [`https://a.test/svg/${'x'.repeat(400)}`, 'image/svg+xml', `${'x'.repeat(116)}.svg`],
    [`https://a.test/${'x'.repeat(400)}.JPEG`, 'image/jpeg', `${'x'.repeat(115)}.JPEG`],
    [`https://a.test/${'x'.repeat(115)}%20.y${'z'.repeat(200)}`, 'image/png', `${'x'.repeat(115)}.png`],
    [`https://a.test/${'😀'.repeat(100)}.png`, 'image/png', `${'😀'.repeat(58)}.png`],
    [`https://a.test/${'x'.repeat(116)}.png`, 'image/png', `${'x'.repeat(116)}.png`],
    [`https://a.test/${'x'.repeat(400)}`, 'image/x-unknown', 'x'.repeat(120)],
  ])('shortens a long name (issue #49)', (src, type, name) => {
    expect(getImageName(src, type)).toBe(name);
  });
});
