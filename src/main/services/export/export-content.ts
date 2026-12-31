/**
 * Images and diagrams in a PDF export (issue #33): the scripts that ask the page the
 * PDF is made from about them, and what to do with the answers.
 * Free of Electron imports so it can be unit tested.
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import type { ExportWarning } from '../../../shared/types/export';
import { decodeLinkPath } from '../../../shared/utils/link-paths';

const MIME_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
};

/**
 * Where an image is used. The images of a repository are not on this computer, and its
 * documents are written by others: they must not get a file of this computer into the page.
 */
export type ImageSource = { documentPath: string } | 'page' | 'repository';

/** The path in a `file:` or `mdfile:` address, also of a network share and with a loose # or ? */
const pathOfUrl = (url: string) =>
  decodeLinkPath(url.replace(/^\w+:/, ''))
    .replace(/^\/*(?=[a-z]:)/i, '')
    .replace(/^\/{3}(?!\/)/, '/')
    .replace(/^\/{4,}/, '//');

/** The paths an image can have on this computer; without a document only a complete address has one */
function possibleFiles(src: string, source: ImageSource): string[] {
  if (source === 'repository' || /^(data|https?):/i.test(src)) return [];
  if (/^(mdfile|file):/i.test(src)) return [path.resolve(pathOfUrl(src))];
  if (source === 'page') return [];
  // The address as it is comes second, for a file whose name really has %20 in it
  return [decodeLinkPath(src), src].map((name) => path.resolve(path.dirname(source.documentPath), name));
}

/** The file of an image as a data: address, or null when there is none to read */
export async function readImage(src: string, source: ImageSource): Promise<string | null> {
  for (const file of possibleFiles(src, source)) {
    const content = await fs.readFile(file).catch(() => null);
    if (content) {
      const mime = MIME_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
      return `data:${mime};base64,${content.toString('base64')}`;
    }
  }
  return null;
}

/** An image in the page: `document` is the number of its section, or null without sections */
export interface PageImage {
  src: string;
  document: number | null;
}

const DOCUMENT_OF = `(element) => {
  const section = element.closest('.document-section[id^="doc-"]');
  return section ? Number(section.id.replace('doc-', '')) : null;
}`;

/** Runs in the page, and gives a `PageImage[]`. The page keeps the list for the scripts below. */
export const LIST_IMAGES_SCRIPT = `(() => {
  const documentOf = ${DOCUMENT_OF};
  window.exportImages = [...document.images]
    .map((image) => ({
      image,
      src: (image.getAttribute('src') || image.getAttribute('srcset') || '').trim(),
      document: documentOf(image),
    }))
    .filter(({ src }) => src);
  return window.exportImages.map(({ src, document }) => ({ src, document }));
})()`;

/** Shows this address in the image with this number in the list */
export const setImageScript = (index: number, address: string) =>
  `window.exportImages[${index}].image.src = ${JSON.stringify(address)}; undefined`;

/** Something that does not show in the page */
export interface MissingItem {
  kind: ExportWarning['kind'];
  /** The address of an image, or the name of a diagram */
  src: string;
  alt?: string;
  document: number | null;
}

/**
 * Runs in the page, and gives a `MissingItem[]`. It looks at what shows, so it finds an
 * image that is missing, damaged or cannot be downloaded alike. It waits for images until
 * none has finished loading for ten seconds, and then gives up on the others.
 */
export const FIND_MISSING_SCRIPT = `(async () => {
  const documentOf = ${DOCUMENT_OF};
  const images = window.exportImages;
  images.forEach(({ image }) => { image.loading = 'eager'; });
  let loading = images.length;
  let lastFinished = Date.now();
  while (loading > 0 && Date.now() - lastFinished < 10000) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    const left = images.filter(({ image }) => !image.complete).length;
    if (left < loading) lastFinished = Date.now();
    loading = left;
  }
  const missing = images
    .filter(({ image }) => !image.complete || image.naturalWidth === 0)
    .map(({ image, src, document }) => ({ kind: 'image', src, alt: image.alt, document }));
  if (loading > 0) window.stop();

  const counts = new Map();
  document.querySelectorAll('pre.mermaid').forEach((diagram) => {
    const number = documentOf(diagram);
    counts.set(number, (counts.get(number) ?? 0) + 1);
    const drawing = diagram.querySelector('svg');
    if (!drawing || drawing.getAttribute('aria-roledescription') === 'error') {
      missing.push({ kind: 'diagram', src: 'Diagram ' + counts.get(number), document: number });
    }
  });
  return missing;
})()`;

/** The name of a missing item as the reader knows it */
function nameOf({ src, alt }: MissingItem): string {
  if (/^data:/i.test(src)) return alt || 'Embedded image';
  return /^https?:/i.test(src) ? src : decodeLinkPath(src);
}

/** The warnings for the user, once per name and document, in the order of the documents */
export function toWarnings(missing: MissingItem[], documents: string[]): ExportWarning[] {
  const warnings = new Map<string, ExportWarning>();
  for (const item of [...missing].sort((a, b) => (a.document ?? 0) - (b.document ?? 0))) {
    const name = nameOf(item);
    warnings.set(`${item.document}|${item.kind}|${name}`, {
      kind: item.kind,
      name,
      document: item.document === null ? undefined : documents[item.document],
    });
  }
  return [...warnings.values()];
}
