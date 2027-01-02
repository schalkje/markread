/**
 * Copy, save or open an image of a document (issue #34)
 */

import { getImageName, getImageType, isSvgFile, pathOfMdFileUrl } from '@shared/utils/images';
import { getClipboardService } from './ClipboardService';
import { MAX_LENGTH } from './svg-links';

/** The largest side of a picture that is made of an image */
const MAX_SIDE = 8192;

interface Size {
  width: number;
  height: number;
}

export async function readImage(src: string): Promise<string> {
  const result = await window.exportApi.readImage({ src });
  if (!result.success || !result.dataUrl) throw new Error(result.error || 'The image could not be read');
  return result.dataUrl;
}

/** The text of an SVG. Chromium draws one in UTF-8 or UTF-16, and no other. */
function readText(dataUrl: string): string {
  const data = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
  const bytes = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) bytes[i] = data.charCodeAt(i);
  const mark = `${bytes[0]} ${bytes[1]}`;
  return new TextDecoder(mark === '255 254' ? 'utf-16le' : mark === '254 255' ? 'utf-16be' : 'utf-8').decode(bytes);
}

/**
 * An SVG can have other colours for a dark screen. On the white background of a copy it needs those
 * for a light one.
 */
function withLightColours(dataUrl: string): string {
  const text = readText(dataUrl);
  if (!/color-scheme|light-dark\(/i.test(text)) return dataUrl;

  const drawing = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = drawing.documentElement;
  if (root.localName !== 'svg' || drawing.getElementsByTagName('parsererror').length > 0) return dataUrl;
  root.setAttribute('style', `${root.getAttribute('style') ?? ''}; color-scheme: only light !important`);
  const light = new XMLSerializer().serializeToString(root)
    .replace(/\(\s*prefers-color-scheme\s*:\s*dark\s*\)/gi, '(max-width: 0px)')
    .replace(/\(\s*prefers-color-scheme\s*:\s*light\s*\)/gi, '(min-width: 0px)');
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(light)}`;
}

/** `shown` is the size on the page, which an SVG is drawn at */
async function drawAsPng(dataUrl: string, shown: Size): Promise<{ blob: Blob; size: Size }> {
  const isSvg = dataUrl.startsWith('data:image/svg+xml');
  const image = new Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error('The image could not be drawn'));
    image.src = isSvg ? withLightColours(dataUrl) : dataUrl;
  });

  const size = isSvg
    ? { width: shown.width * 2, height: shown.height * 2 }
    : { width: image.naturalWidth, height: image.naturalHeight };
  const scale = Math.min(1, MAX_SIDE / Math.max(size.width, size.height));

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(size.width * scale));
  canvas.height = Math.max(1, Math.round(size.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('The image could not be drawn');
  if (isSvg) {
    // White as for a diagram: dark lines on nothing cannot be read in a dark application
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('The image could not be drawn');
  return { blob, size: { width: canvas.width, height: canvas.height } };
}

export async function copyImage(src: string, shown: Size): Promise<void> {
  const { blob, size } = await drawAsPng(await readImage(src), shown);
  await getClipboardService().copyImage({
    formats: [{ mimeType: 'image/png', data: blob }],
    timestamp: new Date(),
    imageBlob: blob,
    format: 'png',
    dimensions: size,
  });
}

/** Gives false when the reader cancelled */
export async function saveImage(src: string, shown: Size): Promise<boolean> {
  const dataUrl = await readImage(src);
  let pngDataBase64: string | undefined;
  if (dataUrl.startsWith('data:image/svg+xml')) {
    try {
      const { blob } = await drawAsPng(dataUrl, shown);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      pngDataBase64 = btoa(binary);
    } catch (err) {
      console.error('An SVG can only be saved as it is:', err);
    }
  }
  const result = await window.exportApi.saveImage({ src, pngDataBase64 });
  if (result.cancelled) return false;
  if (!result.success) throw new Error(result.error || 'The image could not be saved');
  return true;
}

/** Show an image in its own tab; AppLayout listens */
export function openImageInTab(src: string, folderId?: string | null): void {
  const name = pathOfMdFileUrl(src) ?? src;
  const type = getImageType(name.split(/[?#]/)[0]) ?? '';
  window.dispatchEvent(new CustomEvent('image:open-tab', {
    detail: { src, title: getImageName(src, type), folderId },
  }));
}

/** The text of an SVG file on this computer, or null for any other image */
export async function readSvgText(src: string): Promise<string | null> {
  const filePath = pathOfMdFileUrl(src);
  return filePath && isSvgFile(filePath) ? svgTextOf(src, await readImage(src)) : null;
}

/** The same, for an image that was read already */
export function svgTextOf(src: string, dataUrl: string): string | null {
  const filePath = pathOfMdFileUrl(src);
  if (!filePath || !isSvgFile(filePath)) return null;
  // This is done for every image that loads. Base64 takes four characters for three bytes
  return dataUrl.length * 0.75 > MAX_LENGTH + 100 ? null : readText(dataUrl);
}
