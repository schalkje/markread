import { describe, it, expect, vi } from 'vitest';
import { isOnClipboard, isSamePicture, type Picture } from '../../../src/main/services/clipboard-check';

/** A picture of one colour, in the order blue, green, red, alpha */
const picture = (width: number, height: number, pixel = [10, 20, 30, 255]): Picture => ({
  getSize: () => ({ width, height }),
  resize: (size) => picture(size.width, size.height, pixel),
  toBitmap: () => Buffer.alloc(width * height * 4, Buffer.from(pixel)),
});
const nothing = picture(0, 0);

describe('isSamePicture (issue #69)', () => {
  it('knows the picture again, also after rounding of colours', () => {
    expect(isSamePicture(picture(4, 3), picture(4, 3))).toBe(true);
    expect(isSamePicture(picture(4, 3), picture(4, 3, [12, 18, 31, 255]))).toBe(true);
  });

  it('tells another picture and an empty clipboard apart', () => {
    expect(isSamePicture(picture(4, 3), picture(3, 4))).toBe(false);
    expect(isSamePicture(picture(4, 3), picture(4, 3, [10, 20, 90, 255]))).toBe(false);
    expect(isSamePicture(picture(4, 3), nothing)).toBe(false);
    expect(isSamePicture(nothing, nothing)).toBe(false);
  });

  it('leaves out what can be seen through', () => {
    expect(isSamePicture(picture(4, 3, [1, 2, 3, 100]), picture(4, 3, [0, 0, 0, 255]))).toBe(true);
  });

  it('compares a very large picture in a smaller size', () => {
    expect(isSamePicture(picture(4000, 2000), picture(4000, 2000))).toBe(true);
    expect(isSamePicture(picture(4000, 2000), picture(4000, 2000, [99, 20, 30, 255]))).toBe(false);
  });
});

describe('isOnClipboard (issue #69)', () => {
  it('waits for a clipboard that another program holds for a moment', async () => {
    const read = vi.fn(() => nothing).mockReturnValueOnce(nothing).mockReturnValueOnce(picture(4, 3));
    expect(await isOnClipboard(picture(4, 3), read)).toBe(true);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('gives up when the picture does not come', async () => {
    expect(await isOnClipboard(picture(4, 3), () => nothing)).toBe(false);
  });
});
