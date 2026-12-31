/**
 * Rules for the images in a document (issue #34)
 */

const IMAGE_TYPES = new Map(Object.entries({
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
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
  if (getImageType(name) === type) return name;
  const extension = [...IMAGE_TYPES].find(([, value]) => value === type)?.[0];
  return `${name || 'image'}${extension ? `.${extension}` : ''}`;
}
