/**
 * Read an image that a document shows, for copying and saving it (issue #34)
 */

import { readFile } from 'fs/promises';
import { fileURLToPath } from 'url';
import { getImageType, pathOfMdFileUrl } from '../../shared/utils/images';

const MAX_SIZE = 100 * 1024 * 1024;

export interface ImageData {
  bytes: Buffer;
  type: string;
}

/** `src` is the address of the image in the page. `fetchUrl` gets one from the web. */
export async function readImage(src: string, fetchUrl: (url: string) => Promise<Response>): Promise<ImageData> {
  if (/^data:/i.test(src)) {
    const [, type, base64, data] = /^data:([^;,]*)[^,]*?(;base64)?,(.*)$/is.exec(src) ?? [];
    if (!type?.toLowerCase().startsWith('image/')) throw new Error('This is not an image');
    return { bytes: Buffer.from(decodeURIComponent(data), base64 ? 'base64' : 'utf-8'), type: type.toLowerCase() };
  }

  if (/^https:/i.test(src)) {
    const response = await fetchUrl(src);
    if (!response.ok) throw new Error(`The image could not be loaded (${response.status})`);
    const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!type.startsWith('image/')) throw new Error('This is not an image');
    if (Number(response.headers.get('content-length') ?? 0) > MAX_SIZE) throw new Error('The image is too large');
    return { bytes: Buffer.from(await response.arrayBuffer()), type };
  }

  const filePath = /^file:/i.test(src) ? fileURLToPath(src) : pathOfMdFileUrl(src);
  const type = filePath && getImageType(filePath);
  if (!filePath || !type) throw new Error('This is not an image');
  return { bytes: await readFile(filePath), type };
}
