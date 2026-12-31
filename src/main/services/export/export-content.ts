/**
 * Images and diagrams in a PDF export (issue #33): puts the image files in the
 * HTML, and finds out what does not show in the page the PDF is made from.
 * Free of Electron imports so it can be unit tested.
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import { fileURLToPath } from 'url';
import type { ExportWarning } from '../../../shared/types/export';
import { decodeLinkPath } from '../../../shared/utils/link-paths';
import { resolveLinkPath } from '../path-resolver';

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

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" };

const IMAGE = /<img\b(?:"[^"]*"|'[^']*'|[^"'>])*>/gi;
const ATTRIBUTE = /([^\s="'>/]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?/g;

const unescapeHtml = (text: string) =>
  text.replace(/&(amp|lt|gt|quot|apos|#39);/g, (_match, name: string) => ENTITIES[name]);

const escapeAttribute = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The file of an image, or null when it is not on this computer or does not exist */
async function findImageFile(src: string, documentPath: string | null): Promise<string | null> {
  try {
    if (/^mdfile:/i.test(src)) return fileURLToPath(src.replace(/^mdfile:/i, 'file:'));
    if (/^file:/i.test(src)) return fileURLToPath(src);
  } catch {
    return null;
  }
  if (!documentPath) return null;
  const resolved = await resolveLinkPath(documentPath, src);
  return resolved.exists && !resolved.isDirectory ? resolved.absolutePath ?? null : null;
}

/**
 * Put the file of every image in the HTML as data, because the page that becomes the PDF
 * may not load files. Every image is marked with its name, for `FIND_MISSING_SCRIPT`.
 * Without `documentPath`, only images with a complete address are found.
 */
export async function embedImages(html: string, documentPath: string | null): Promise<string> {
  const parts: Array<string | Promise<string>> = [];
  let end = 0;
  for (const match of html.matchAll(IMAGE)) {
    parts.push(html.slice(end, match.index), embedImage(match[0], documentPath));
    end = match.index + match[0].length;
  }
  parts.push(html.slice(end));
  return (await Promise.all(parts)).join('');
}

/** The text of an attribute, or null when the tag does not have it */
function readAttribute(tag: string, name: string): string | null {
  for (const [, key, value = ''] of tag.slice('<img'.length).matchAll(ATTRIBUTE)) {
    if (key.toLowerCase() === name) return unescapeHtml(value.replace(/^(["'])(.*)\1$/s, '$2'));
  }
  return null;
}

async function embedImage(tag: string, documentPath: string | null): Promise<string> {
  const src = readAttribute(tag, 'src')?.trim();
  if (!src) return tag;

  let name = decodeLinkPath(src);
  let address = src;
  let loading = 'eager';
  if (/^data:/i.test(src)) {
    name = readAttribute(tag, 'alt') || 'Embedded image';
  } else if (/^(https?:)?\/\//i.test(src)) {
    name = src;
    loading = 'lazy'; // A slow site does not hold up the page; FIND_MISSING_SCRIPT loads it
  } else {
    try {
      const file = await findImageFile(src, documentPath);
      if (file) {
        const mime = MIME_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
        address = `data:${mime};base64,${(await fs.readFile(file)).toString('base64')}`;
      }
    } catch {
      // It stays as it is and does not show, which FIND_MISSING_SCRIPT reports
    }
  }
  // When an attribute occurs twice, the first one counts
  return `<img src="${escapeAttribute(address)}" loading="${loading}" data-export-name="${escapeAttribute(name)}"`
    + tag.slice('<img'.length);
}

/** Something that does not show: `document` is the number of its section, or null without sections */
export interface MissingItem {
  kind: ExportWarning['kind'];
  name: string;
  document: number | null;
}

/**
 * Runs in the page the PDF is made from, and gives a `MissingItem[]`. It looks at what shows,
 * so it finds an image that is missing, damaged or cannot be downloaded alike. An image gets
 * ten seconds to load.
 */
export const FIND_MISSING_SCRIPT = `(async () => {
  const documentOf = (element) => {
    const section = element.closest('.document-section');
    return section ? Number(section.id.replace('doc-', '')) : null;
  };
  const images = [...document.querySelectorAll('img[data-export-name]')];
  images.forEach((image) => { image.loading = 'eager'; });
  const end = Date.now() + 10000;
  do {
    await new Promise((resolve) => setTimeout(resolve, 100));
  } while (Date.now() < end && !images.every((image) => image.complete));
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
