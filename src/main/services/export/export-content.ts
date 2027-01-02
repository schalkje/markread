/**
 * Images and diagrams in a PDF export (issue #33): the scripts that ask the page the
 * PDF is made from about them, and what to do with the answers.
 * Free of Electron imports so it can be unit tested.
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import type { ExportWarning } from '../../../shared/types/export';
import { decodeLinkPath } from '../../../shared/utils/link-paths';
import { mayOpen, mayRead } from '../network-access';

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

/** The file as a data: address; `onAnswer` is called when the disk or the network has found it */
async function readAsData(file: string, onAnswer?: () => void): Promise<string | null> {
  try {
    if (!await mayOpen(file)) return null;
    const { size } = await fs.stat(file);
    onAnswer?.();
    if (size > MAX_IMAGE_SIZE) return null;
    const mime = MIME_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
    return `data:${mime};base64,${(await fs.readFile(file)).toString('base64')}`;
  } catch {
    return null; // Not there or not readable: the page does not show it, which FIND_MISSING_SCRIPT reports
  }
}

/** Reads the files of the images of one export */
export class ImageReader {
  /** Computers in the network that did not answer: they are not asked again for every image */
  private silentHosts = new Set<string>();

  constructor(private timeout = 10000, private readFile = readAsData) {}

  /** The file of an image as a data: address, or null when there is none to read */
  async read(src: string, source: ImageSource): Promise<string | null> {
    for (const file of new Set(possibleFiles(src, source))) {
      if (!mayRead(file)) continue;
      const host = /^[\\/]{2}([^\\/]+)/.exec(file)?.[1].toLowerCase();
      const data = host ? await this.readFromHost(file, host) : await this.readFile(file);
      if (data) return data;
    }
    return null;
  }

  private async readFromHost(file: string, host: string): Promise<string | null> {
    if (this.silentHosts.has(host)) return null;
    let timer: NodeJS.Timeout | undefined;
    const silence = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        this.silentHosts.add(host);
        resolve(null);
      }, this.timeout);
    });
    // Only the answer has a time limit: a large file may take longer
    const answered = () => clearTimeout(timer);
    return Promise.race([this.readFile(file, answered), silence]).finally(answered);
  }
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
    Element.prototype.removeAttribute.call(element, 'name');
    if (element instanceof HTMLObjectElement) Element.prototype.removeAttribute.call(element, 'id');
  }`;

/**
 * For the scripts below. An element belongs to the last section that starts before it: a
 * loose closing tag in a document can end its section early. A field in a form hides a
 * function of that form in the same way, so `matches` comes from the prototype.
 */
const FIND_IN_DOCUMENTS = `
  const matches = (element, selector) => Element.prototype.matches.call(element, selector);
  const findInDocuments = (selector) => {
    const found = [];
    let current = null;
    for (const element of document.querySelectorAll('.document-section,' + selector)) {
      if (window.exportSections.has(element)) current = window.exportSections.get(element);
      else if (matches(element, selector)) found.push({ element, document: current });
    }
    return found;
  };`;

/**
 * Has to run in the page before Mermaid draws. Mermaid measures a label when its images have
 * loaded or failed, so a local image in a label has to wait for its file: until `showImageScript`
 * gives it an address, it has none and says that it is not complete.
 */
export const HOLD_DIAGRAM_IMAGES_SCRIPT = `
  window.exportImages = [];
  new MutationObserver(() => {
    for (const image of document.querySelectorAll('pre.mermaid img[src]:not([data-export-asked])')) {
      const src = image.getAttribute('src').trim();
      if (!src || /^(data|https?):/i.test(src)) continue;
      // Mermaid copies the finished drawing, and keeps this mark
      image.setAttribute('data-export-asked', '');
      image.removeAttribute('src');
      Object.defineProperty(image, 'complete', { value: false, configurable: true });
      const show = (address) => {
        delete image.complete;
        image.src = address ?? src;
      };
      window.exportImages.push({ element: image, src, show });
    }
  }).observe(document.documentElement, { childList: true, subtree: true });`;

/**
 * Runs in the page, and adds the images of its documents to the list. The sections of the
 * export have this mark, which no document can know, and their number: their place in the page
 * is not enough, as a loose comment in a document can hide a section.
 */
export const listImagesScript = (sectionMark: string) => `(() => {${REMOVE_NAMES_SCRIPT}
  window.exportSections = new Map(
    [...document.querySelectorAll('[data-export-section^="${sectionMark}:"]')]
      .map((section) => [section, Number(section.dataset.exportSection.split(':')[1])])
  );${FIND_IN_DOCUMENTS}
  // What the page shows instead of an address of a document, to know it by that address again
  window.exportNames = new Map();
  window.exportImages ??= [];
  const add = (element, src, show) => window.exportImages.push({ element, src, show: (data) => data && show(data) });

  for (const { element } of findInDocuments('img')) {
    const src = (element.getAttribute('src') || element.getAttribute('srcset') || '').trim();
    if (src) add(element, src, (data) => { element.src = data; });
  }
  for (const { element } of findInDocuments('image')) {
    const src = (element.getAttribute('href') || element.getAttribute('xlink:href') || '').trim();
    if (src) add(element, src, (data) => element.setAttribute('href', data));
  }

  // Styles as they are written, so that their order stays as it is. A relative address in them has no file.
  const addStyle = (element, style) => {
    for (const property of style) {
      for (const [whole, , src] of style.getPropertyValue(property).matchAll(/url\\(\\s*(["']?)((?:md)?file:.*?)\\1\\s*\\)/gi)) {
        add(element, src, (data) => style.setProperty(
          property,
          style.getPropertyValue(property).split(whole).join('url("' + data + '")'),
          style.getPropertyPriority(property)
        ));
      }
    }
  };
  const addRules = (element, rules) => {
    for (const rule of rules) {
      if (rule.style && !(rule instanceof CSSFontFaceRule)) addStyle(element, rule.style);
      if (rule.cssRules) addRules(element, rule.cssRules);
    }
  };
  for (const { element } of findInDocuments('style')) if (element.sheet) addRules(element, element.sheet.cssRules);
  for (const { element } of findInDocuments('[style*="url(" i]')) {
    // From the prototype, like matches
    const type = [HTMLElement, SVGElement, MathMLElement].find((each) => element instanceof each);
    if (type) addStyle(element, Object.getOwnPropertyDescriptor(type.prototype, 'style').get.call(element));
  }
})()`;

/**
 * Runs in the page, and gives a `PageImage[]`: the images in the list from this number on. It
 * waits a moment for the first one while Mermaid is drawing.
 */
export const nextImagesScript = (from: number) => `(async () => {
  for (let i = 0; i < 20 && window.exportImages.length <= ${from} && window.__mermaidReady === false; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return window.exportImages.slice(${from}).map((image) => {
    image.document = null;
    for (const [section, number] of window.exportSections) {
      if (section.compareDocumentPosition(image.element) & Node.DOCUMENT_POSITION_FOLLOWING) image.document = number;
    }
    return { src: image.src, document: image.document };
  });
})()`;

/** Shows this address in the image with this number in the list; null when its file cannot be read */
export const showImageScript = (index: number, address: string | null) => `(() => {
  const { src, document, show } = window.exportImages[${index}];
  const address = ${JSON.stringify(address)};
  if (address) {
    if (!window.exportNames.has(document)) window.exportNames.set(document, new Map());
    const names = window.exportNames.get(document);
    names.set(address, (names.get(address) ?? new Set()).add(src));
  }
  show(address);
})()`;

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
export const FIND_MISSING_SCRIPT = `(async () => {${FIND_IN_DOCUMENTS}
  const isLoaded = () => document.readyState === 'complete';
  const namesOf = (address, document) => [...(window.exportNames.get(document)?.get(address) ?? [])];
  const missing = [];
  // A complete address of a file in a style or a drawing is long, and only its name helps
  const addMissing = (address, document) => {
    missing.push({ kind: 'image', src: /^(md)?file:/i.test(address) ? address.split('/').pop() : address, document });
  };

  const images = findInDocuments('img')
    .map(({ element, document }) => ({
      image: element,
      src: (element.getAttribute('src') || element.getAttribute('srcset') || '').trim(),
      alt: element.alt,
      document,
    }))
    .filter(({ src }) => src);
  images.forEach(({ image }) => { image.loading = 'eager'; });

  // Images in styles and drawings. The policy of the page blocks all but data: and https:. Of those
  // the page does not say whether they loaded, so they are loaded as an image too.
  const properties = ['backgroundImage', 'borderImageSource', 'listStyleImage', 'maskImage', 'content'];
  const addressesOf = (element) => {
    if (matches(element, 'image')) return [(element.getAttribute('href') || element.getAttribute('xlink:href') || '').trim()];
    return ['', '::before', '::after'].flatMap((part) => {
      const style = getComputedStyle(element, part);
      return properties.flatMap((property) =>
        [...(style[property] || '').matchAll(/url\\("([^"]*)"\\)/g)].map((match) => match[1]));
    });
  };
  const copies = new Map();
  const hasStyles = [...document.querySelectorAll('style')].some((style) => /url\\(/i.test(style.textContent));
  findInDocuments(hasStyles ? '*' : '[style*="url(" i], image').forEach(({ element, document }) => {
    for (const address of addressesOf(element)) {
      if (!address || address.startsWith('#') || address.startsWith(location.href + '#')) continue;
      const names = namesOf(address, document);
      if (/^https:/i.test(address) || names.length > 0) {
        if (!copies.has(address)) copies.set(address, Object.assign(new Image(), { src: address }));
        images.push({ image: copies.get(address), src: address, document, isCopy: true });
      } else if (!/^data:/i.test(address)) {
        addMissing(address, document);
      }
    }
  });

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
  for (const { image, src, alt, document, isCopy } of images) {
    if (image.complete && image.naturalWidth > 0) continue;
    const names = namesOf(src, document);
    for (const name of names.length > 0 ? names : [src]) {
      if (isCopy) addMissing(name, document);
      else missing.push({ kind: 'image', src: name, alt, document });
    }
  }
  // Mermaid takes the address from an image when it does not trust it
  findInDocuments('pre.mermaid img:not([src]):not([srcset])').forEach(({ element, document }) => {
    missing.push({ kind: 'image', src: element.alt || 'An image in a diagram', document });
  });
  if (!isLoaded() && images.every(({ image }) => image.complete)) {
    missing.push({ kind: 'image', src: 'A background image', document: null });
  }
  if (loading > 0) window.stop();

  // The export draws its diagrams in pre.mermaid; a page without a file has those of the viewer
  const counts = new Map();
  findInDocuments('pre.mermaid, .mermaid-diagram').forEach(({ element, document }) => {
    counts.set(document, (counts.get(document) ?? 0) + 1);
    // Deeper in pre.mermaid is a drawing that was not finished
    const drawing = element.querySelector(matches(element, 'pre') ? ':scope > svg' : 'svg');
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
