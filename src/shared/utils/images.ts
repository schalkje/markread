/**
 * Rules for the images in a document (issue #34)
 */

const IMAGE_TYPES = new Map(Object.entries({
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jpe: 'image/jpeg',
  jfif: 'image/jpeg',
  pjpeg: 'image/jpeg',
  pjp: 'image/jpeg',
  gif: 'image/gif',
  apng: 'image/apng',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
}));

/** Other names that servers use */
const SAME_TYPE = new Map([['image/jpg', 'image/jpeg'], ['image/vnd.microsoft.icon', 'image/x-icon']]);

const extensionOf = (name: string): string => /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? '';

/** The type of an image file by its name, or undefined when it is no image */
export const getImageType = (name: string): string | undefined => IMAGE_TYPES.get(extensionOf(name));

export const isSvgFile = (name: string): boolean => extensionOf(name) === 'svg';

/** An icon or a badge has no room for buttons */
export const hasRoomForButtons = (width: number, height: number): boolean => width >= 100 && height >= 60;

/** The path of the file in an `mdfile:` address, see toMdFileUrl; null for another address */
export function pathOfMdFileUrl(src: string): string | null {
  if (!/^mdfile:/i.test(src)) return null;
  try {
    return decodeURIComponent(src.replace(/^mdfile:\/\/\/?/i, ''));
  } catch {
    return null;
  }
}

/** The type of an image by its first bytes, for one whose name or server does not tell */
export function detectImageType(bytes: Uint8Array): string | undefined {
  const text = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  const startsWith = (...values: number[]) => values.every((value, i) => bytes[i] === value);
  if (startsWith(0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (startsWith(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (/^GIF8[79]a$/.test(text(0, 6))) return 'image/gif';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'image/webp';
  if (/^ftypavi[fs]$/.test(text(4, 12))) return 'image/avif';
  if (text(0, 2) === 'BM') return 'image/bmp';
  if (startsWith(0, 0, 1, 0)) return 'image/x-icon';
  return undefined;
}

/** Windows allows 255 characters, and the address of an image can be much longer (issue #49) */
const MAX_NAME_LENGTH = 120;

/** The start of a name, without half a character or an end that Windows does not allow */
function shorten(name: string, length: number): string {
  return name.slice(0, length).replace(/[\ud800-\udbff]$/, '').replace(/[. ]+$/, '');
}

/** The name to save an image under, with an extension that fits its type */
export function getImageName(src: string, givenType: string): string {
  const type = SAME_TYPE.get(givenType) ?? givenType;
  const path = /^data:/i.test(src) ? '' : src.split(/[?#]/)[0];
  let name = path.split(/[/\\]/).pop() ?? '';
  try {
    name = decodeURIComponent(name);
  } catch {
    // Not encoded
  }
  // Characters that Windows does not allow in the name of a file
  // eslint-disable-next-line no-control-regex
  name = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '');
  let extension = '';
  if (getImageType(name) === type) {
    extension = name.slice(name.lastIndexOf('.'));
    name = name.slice(0, -extension.length);
  } else {
    const known = [...IMAGE_TYPES].find(([, value]) => value === type)?.[0];
    if (known) extension = `.${known}`;
    name ||= 'image';
  }
  return (name.length + extension.length > MAX_NAME_LENGTH ? shorten(name, MAX_NAME_LENGTH - extension.length) : name) + extension;
}
