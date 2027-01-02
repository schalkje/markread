/**
 * Whether a picture really is on the clipboard (issue #69). Chromium reports no error when Windows
 * refuses the clipboard, for example while the screen is locked or another program holds it.
 */

/** The part of an Electron NativeImage that is needed */
export interface Picture {
  getSize(): { width: number; height: number };
  resize(options: { width: number; height: number }): Picture;
  toBitmap(): Buffer;
}

/** Comparing more pixels than this takes too much memory */
const MAX_PIXELS = 4_000_000;
const ATTEMPTS = 6;
const PAUSE_MS = 100;

/** Compares size and colours. Pixels that can be seen through are left out: not every format keeps them. */
export function isSamePicture(copied: Picture, found: Picture): boolean {
  const { width, height } = copied.getSize();
  const size = found.getSize();
  if (!width || !height || size.width !== width || size.height !== height) return false;

  const scale = Math.sqrt(MAX_PIXELS / (width * height));
  const bitmapOf = (picture: Picture) => (scale >= 1 ? picture : picture.resize({
    width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)),
  })).toBitmap();
  const a = bitmapOf(copied);
  const b = bitmapOf(found);
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i + 3] !== 255) continue;
    for (let j = i; j < i + 3; j++) if (Math.abs(a[j] - b[j]) > 2) return false;
  }
  return true;
}

/** Looks a few times, as a program that keeps a history of the clipboard can hold it for a moment */
export async function isOnClipboard(copied: Picture, readClipboard: () => Picture): Promise<boolean> {
  for (let attempt = 1; ; attempt++) {
    if (isSamePicture(copied, readClipboard())) return true;
    if (attempt === ATTEMPTS) return false;
    await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
  }
}
