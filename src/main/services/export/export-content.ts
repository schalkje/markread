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

/** A larger file, such as a video, does not fit in the page and would stop the export */
const MAX_IMAGE_SIZE = 100 * 1024 * 1024;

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
    try {
      if ((await fs.stat(file)).size > MAX_IMAGE_SIZE) continue;
      const mime = MIME_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
      return `data:${mime};base64,${(await fs.readFile(file)).toString('base64')}`;
    } catch {
      // Not there or not readable: the page does not show it, which FIND_MISSING_SCRIPT reports
    }
  }
  return null;
}

/** An image in the page: `document` is the number of its section, or null without sections */
export interface PageImage {
  src: string;
  document: number | null;
}

/**
 * Has to run in the page before any other script: an element such as `<img name="images">`
 * hides `document.images` from scripts, whatever the name, and a document can have those.
 */
export const REMOVE_NAMES_SCRIPT = `
  for (const element of Document.prototype.querySelectorAll.call(document, 'img, form, iframe, embed, object')) {
    element.removeAttribute('name');
    if (element.matches('object')) element.removeAttribute('id');
  }`;

/**
 * Functions for the scripts below. An element belongs to the last section that starts
 * before it: a loose closing tag in a document can end its section early.
 */
const PAGE_FUNCTIONS = `
  const isLoaded = () => document.readyState === 'complete';
  const findInDocuments = (selector) => {
    const sections = '.document-section[id^="doc-"]';
    const found = [];
    let current = null;
    for (const element of document.querySelectorAll(sections + ',' + selector)) {
      if (element.matches(sections)) current = Number(element.id.replace('doc-', ''));
      else found.push({ element, document: current });
    }
    return found;
  };`;

/** Runs in the page, and gives a `PageImage[]`. The page keeps the list for the scripts below. */
export const LIST_IMAGES_SCRIPT = `(() => {${REMOVE_NAMES_SCRIPT}${PAGE_FUNCTIONS}
  window.exportImages = findInDocuments('img')
    .map(({ element, document }) => ({
      image: element,
      src: (element.getAttribute('src') || element.getAttribute('srcset') || '').trim(),
      document,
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
export const FIND_MISSING_SCRIPT = `(async () => {${PAGE_FUNCTIONS}
  const images = window.exportImages;
  images.forEach(({ image }) => { image.loading = 'eager'; });
  // The page itself counts too: it is loaded when the images in its styles are
  const countLoading = () => images.filter(({ image }) => !image.complete).length + (isLoaded() ? 0 : 1);
  let loading = countLoading();
  let lastFinished = Date.now();
  while (loading > 0 && Date.now() - lastFinished < 10000) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    const left = countLoading();
    if (left < loading) lastFinished = Date.now();
    loading = left;
  }
  const missing = images
    .filter(({ image }) => !image.complete || image.naturalWidth === 0)
    .map(({ image, src, document }) => ({ kind: 'image', src, alt: image.alt, document }));
  if (!isLoaded() && images.every(({ image }) => image.complete)) {
    missing.push({ kind: 'image', src: 'A background image', document: null });
  }
  if (loading > 0) window.stop();

  // The export draws its diagrams in pre.mermaid; a page without a file has those of the viewer
  const counts = new Map();
  findInDocuments('pre.mermaid, .mermaid-diagram').forEach(({ element, document }) => {
    counts.set(document, (counts.get(document) ?? 0) + 1);
    const drawing = element.querySelector('svg');
    if (!drawing || drawing.getAttribute('aria-roledescription') === 'error' || element.querySelector('.mermaid-error')) {
      missing.push({ kind: 'diagram', src: 'Diagram ' + counts.get(document), document });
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
