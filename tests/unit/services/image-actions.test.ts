// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readSvgText } from '../../../src/renderer/services/image-actions';

const give = (content: string | Buffer) => {
  const dataUrl = `data:image/svg+xml;base64,${Buffer.from(content).toString('base64')}`;
  (window as any).exportApi = { readImage: async () => ({ success: true, dataUrl }) };
};

describe('readSvgText', () => {
  afterEach(() => vi.restoreAllMocks());

  it('reads UTF-8 and UTF-16', async () => {
    give('<svg>\u00e9</svg>');
    expect(await readSvgText('mdfile:///C:/a/b.svg')).toBe('<svg>\u00e9</svg>');
    give(Buffer.from('\ufeff<svg>\u00e9</svg>', 'utf16le'));
    expect(await readSvgText('mdfile:///C:/a/b.svg')).toBe('<svg>\u00e9</svg>');
  });

  it('does not decode a file that is too large for links', async () => {
    const decode = vi.spyOn(globalThis, 'atob');
    give(Buffer.alloc(6 * 1024 * 1024, 'x'));
    expect(await readSvgText('mdfile:///C:/a/b.svg')).toBeNull();
    expect(decode).not.toHaveBeenCalled();
    give(Buffer.alloc(5 * 1024 * 1024, 'x'));
    expect(await readSvgText('mdfile:///C:/a/b.svg')).toHaveLength(5 * 1024 * 1024);
  });
});
