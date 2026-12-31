/**
 * Images and diagrams in a PDF export (issue #33): puts the image files in the
 * HTML, and finds out what does not show in the page the PDF is made from.
 * Free of Electron imports so it can be unit tested.
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import type { ExportWarning } from '../../../shared/types/export';
import MarkdownIt from 'markdown-it';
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

// How a browser reads a tag: a quote only has a meaning right after the equals sign
const IMAGE_START = /<img(?=[\s/>])/gi;
const ATTRIBUTE = /[\s/]*(=?[^\s/>=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*)))?/y;
const TAG_END = /[\s/]*>/y;

const { unescapeAll } = new MarkdownIt().utils;

/** Only the entities: unescapeAll would also take the backslashes out of a path */
const unescapeHtml = (text: string) =>
  text.replace(/&(?:#x[\da-f]+|#\d+|\w+);/gi, (entity) => unescapeAll(entity));

const escapeAttribute = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The path in a `file:` or `mdfile:` address, also of a network share and with a loose # or ? */
const pathOfUrl = (url: string) =>
  decodeLinkPath(url.replace(/^\w+:/, ''))
    .replace(/^\/*(?=[a-z]:)/i, '')
    .replace(/^\/{3}(?!\/)/, '/')
    .replace(/^\/{4,}/, '//');

/** The file of an image, or null when it is not on this computer or does not exist */
async function findImageFile(src: string, documentPath: string | null): Promise<string | null> {
  const isUrl = /^(mdfile|file):/i.test(src);
  if (!isUrl && !documentPath) return null;
  // The address as it is comes second, for a file whose name really has %20 in it
  for (const name of isUrl ? [pathOfUrl(src)] : [decodeLinkPath(src), src]) {
    const file = path.resolve(path.dirname(documentPath ?? ''), name);
    if (await fs.stat(file).then((stats) => stats.isFile(), () => false)) return file;
  }
  return null;
}

/**
 * Where the HTML comes from. The images of a repository are not on this computer, and its
 * documents are written by others: they must not get a file of this computer into the page.
 */
export type ImageSource = { documentPath: string } | 'page' | 'repository';

/**
 * Put the file of every image in the HTML as data, because the page that becomes the PDF
 * may not load files. Every image is marked with its name, for `FIND_MISSING_SCRIPT`.
 * In a page without a document, only images with a complete address are found.
 */
export async function embedImages(html: string, source: ImageSource): Promise<string> {
  const parts: Array<string | Promise<string>> = [];
  let end = 0;
  for (const { index } of html.matchAll(IMAGE_START)) {
    if (index < end) continue;
    const tag = readTag(html, index);
    if (!tag) continue;
    parts.push(html.slice(end, index), embedImage(tag, source));
    end = index + tag.text.length;
  }
  parts.push(html.slice(end));
  return (await Promise.all(parts)).join('');
}

interface ImageTag {
  text: string;
  attributes: Map<string, string>;
}

/** The image tag that starts here, or null when it does not end */
function readTag(html: string, start: number): ImageTag | null {
  const attributes = new Map<string, string>();
  let position = start + '<img'.length;
  for (;;) {
    ATTRIBUTE.lastIndex = position;
    const match = ATTRIBUTE.exec(html);
    if (!match) break;
    const name = match[1].toLowerCase();
    // When an attribute occurs twice, the first one counts
    if (!attributes.has(name)) attributes.set(name, unescapeHtml(match[2] ?? match[3] ?? match[4] ?? ''));
    position = ATTRIBUTE.lastIndex;
  }
  TAG_END.lastIndex = position;
  return TAG_END.test(html) ? { text: html.slice(start, TAG_END.lastIndex), attributes } : null;
}

async function embedImage({ text, attributes }: ImageTag, source: ImageSource): Promise<string> {
  const src = attributes.get('src')?.trim();
  if (!src) return text;

  let name = decodeLinkPath(src);
  let added = '';
  if (/^data:/i.test(src)) {
    name = attributes.get('alt') || 'Embedded image';
  } else if (/^https?:/i.test(src)) {
    name = src;
    added = ' loading="lazy"'; // A slow site does not hold up the page; FIND_MISSING_SCRIPT loads it
  } else if (source !== 'repository') {
    try {
      const file = await findImageFile(src, source === 'page' ? null : source.documentPath);
      if (file) {
        const mime = MIME_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
        added = ` src="data:${mime};base64,${(await fs.readFile(file)).toString('base64')}"`;
      }
    } catch {
      // It stays as it is and does not show, which FIND_MISSING_SCRIPT reports
    }
  }
  // These come first, so that they count instead of the ones in the tag
  return `<img${added} data-export-name="${escapeAttribute(name)}"` + text.slice('<img'.length);
}

/** Something that does not show: `document` is the number of its section, or null without sections */
export interface MissingItem {
  kind: ExportWarning['kind'];
  name: string;
  document: number | null;
}

/**
 * Runs in the page the PDF is made from, and gives a `MissingItem[]`. It looks at what shows,
 * so it finds an image that is missing, damaged or cannot be downloaded alike. It waits
 * for images until none has finished loading for ten seconds.
 */
export const FIND_MISSING_SCRIPT = `(async () => {
  const documentOf = (element) => {
    const section = element.closest('.document-section');
    return section ? Number(section.id.replace('doc-', '')) : null;
  };
  const images = [...document.querySelectorAll('img[data-export-name]')];
  images.forEach((image) => { image.loading = 'eager'; });
  let loading = images.length;
  let lastFinished = Date.now();
  while (loading > 0 && Date.now() - lastFinished < 10000) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    const left = images.filter((image) => !image.complete).length;
    if (left < loading) lastFinished = Date.now();
    loading = left;
  }
  const missing = images.filter((image) => !image.complete || image.naturalWidth === 0)
    .map((image) => ({ kind: 'image', name: image.dataset.exportName, document: documentOf(image) }));

  const counts = new Map();
  document.querySelectorAll('pre.mermaid').forEach((diagram) => {
    const number = documentOf(diagram);
    counts.set(number, (counts.get(number) ?? 0) + 1);
    const drawing = diagram.querySelector('svg');
    if (!drawing || drawing.getAttribute('aria-roledescription') === 'error') {
      missing.push({ kind: 'diagram', name: 'Diagram ' + counts.get(number), document: number });
    }
  });
  return missing;
})()`;

/** The warnings for the user, once per name and document, in the order of the documents */
export function toWarnings(missing: MissingItem[], documents: string[]): ExportWarning[] {
  const warnings = new Map<string, ExportWarning>();
  for (const { kind, name, document } of [...missing].sort((a, b) => (a.document ?? 0) - (b.document ?? 0))) {
    warnings.set(`${document}|${kind}|${name}`, {
      kind,
      name,
      document: document === null ? undefined : documents[document],
    });
  }
  return [...warnings.values()];
}
