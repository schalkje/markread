/**
 * Read an image that a document shows, for copying and saving it (issue #34)
 */

import { readFile } from 'fs/promises';
import { resolve } from 'path';
import { fileURLToPath } from 'url';
import { mayOpen } from './network-access';
import { detectImageType, getImageType, pathOfMdFileUrl } from '../../shared/utils/images';

const MAX_SIZE = 100 * 1024 * 1024;

export interface ImageData {
  bytes: Buffer;
  type: string;
}

/** The bytes of the text in a `data:` address. A browser accepts a % that starts no code. */
const decodeBytes = (text: string): Buffer => Buffer.concat(text.split(/((?:%[0-9a-f]{2})+)/i)
  .map((part, i) => (i % 2 ? Buffer.from(part.replace(/%/g, ''), 'hex') : Buffer.from(part))));

function withDetectedType(bytes: Buffer): ImageData {
  const type = detectImageType(bytes);
  if (!type) throw new Error('This is not an image');
  return { bytes, type };
}

/** Not every server tells the size beforehand, so stop when there is too much */
async function readBody(response: Response): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  for (let part = await reader?.read(); part && !part.done; part = await reader?.read()) {
    size += part.value.length;
    if (size > MAX_SIZE) {
      await reader?.cancel();
      throw new Error('The image is too large');
    }
    chunks.push(part.value);
  }
  return Buffer.concat(chunks);
}

/** `src` is the address of the image in the page. `fetchUrl` gets one from the web. */
export async function readImage(src: string, fetchUrl: (url: string) => Promise<Response>): Promise<ImageData> {
  if (/^data:/i.test(src)) {
    const [, type, base64, data] = /^data:([^;,]*)[^,]*?(;base64)?,(.*)$/is.exec(src) ?? [];
    if (!type?.toLowerCase().startsWith('image/')) throw new Error('This is not an image');
    const bytes = decodeBytes(data);
    return { bytes: base64 ? Buffer.from(bytes.toString('latin1'), 'base64') : bytes, type: type.toLowerCase() };
  }

  if (/^https:/i.test(src)) {
    const response = await fetchUrl(src);
    if (!response.ok) throw new Error(`The image could not be loaded (${response.status})`);
    const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (type.startsWith('image/')) return { bytes: await readBody(response), type };
    // Not every server knows the type of its files, and a browser shows them anyway
    return withDetectedType(await readBody(response));
  }

  const givenPath = /^file:/i.test(src) ? fileURLToPath(src) : pathOfMdFileUrl(src);
  if (!givenPath) throw new Error('This is not an image');
  const filePath = resolve(givenPath);
  if (!await mayOpen(filePath)) throw new Error('The image is on another computer in the network');
  const type = getImageType(filePath);
  const bytes = await readFile(filePath);
  return type ? { bytes, type } : withDetectedType(bytes);
}
