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
  /** Mermaid waits for this image, so it has to hear that there is no file too */
  waits: boolean;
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
 * Has to run in the page before Mermaid draws. Mermaid measures most labels when their images have
 * loaded or failed, so a local image in a label has to wait for its file: until `showImageScript`
 * gives it an address, it has none and says that it is not complete. Mermaid then puts a copy of
 * the drawing in the page without the addresses it does not know. The mark on an image, which no
 * document can know, says which one it was.
 *
 * Mermaid does not wait for images in some labels, such as those of arrows, and then cuts them off.
 * `redrawDiagrams` draws such a diagram again with the sizes that are known by then.
 */
export const HOLD_DIAGRAM_IMAGES_SCRIPT = `
  window.exportImages = [];
  const diagrams = new Map([...document.querySelectorAll('pre.mermaid')].map((diagram) => [diagram, diagram.innerHTML]));
  const known = new Map();
  const markStart = Math.random().toString(36).slice(2) + ':';
  window.exportHeldImage = (image) => {
    const mark = image.getAttribute('data-export-image') || '';
    return mark.startsWith(markStart) ? window.exportImages[mark.slice(markStart.length)] : undefined;
  };

  const holdImages = (diagram) => {
    for (const image of diagram.querySelectorAll('img')) {
      image.loading = 'eager'; // Mermaid waits for it, also when it is not in view
      const src = (image.getAttribute('src') || '').trim();
      const held = window.exportHeldImage(image);
      const before = known.get(diagram)?.get(src);
      if (held) {
        if (!src) held.addCopy(image);
      } else if (before) {
        image.setAttribute('data-export-image', before.mark);
        image.src = before.address;
        if (before.width) {
          image.style.aspectRatio = before.width + '/' + before.height;
          // Not wider than Mermaid lets a text be, or the rest of the diagram becomes too small to read
          if (!['width', 'height'].some((side) => image.hasAttribute(side) || image.style[side])) {
            image.style.width = Math.min(before.width, 200) + 'px';
          }
          // The export keeps images within the element around them, which here gets its size from the image
          image.style.maxWidth ||= 'none';
        }
      } else if (src && !/^(data|https?|blob):/i.test(src)) {
        const copies = [image];
        image.setAttribute('data-export-image', markStart + window.exportImages.length);
        image.removeAttribute('src');
        Object.defineProperty(image, 'complete', { value: false, configurable: true });
        const entry = {
          src,
          diagram,
          show: (address) => {
            delete image.complete;
            entry.shown = address ?? src;
            copies.forEach((copy) => { copy.src = entry.shown; });
          },
          addCopy: (copy) => {
            if (entry.shown) copy.src = entry.shown;
            else if (!copies.includes(copy)) copies.push(copy);
          },
        };
        image.addEventListener = (...listener) => {
          entry.isWaitedFor = true;
          EventTarget.prototype.addEventListener.apply(image, listener);
        };
        window.exportImages.push(entry);
      }
    }
  };
  for (const diagram of diagrams.keys()) {
    new MutationObserver(() => holdImages(diagram)).observe(diagram, { childList: true, subtree: true });
  }
  // Some labels are measured at once, before the observer hears of them
  const html = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
  Object.defineProperty(Element.prototype, 'innerHTML', { ...html, set(value) {
    html.set.call(this, value);
    const diagram = known.size > 0 && Element.prototype.closest.call(this, 'pre.mermaid');
    if (known.has(diagram)) holdImages(diagram);
  } });

  window.redrawDiagrams = async () => {
    const imagesOf = (diagram) => [...diagram.querySelectorAll('img')].filter(window.exportHeldImage);
    const held = new Set(window.exportImages.map((image) => image.diagram));
    for (const diagram of diagrams.keys()) {
      if (!held.has(diagram)) continue;
      while (imagesOf(diagram).some((image) => !image.hasAttribute('src') || !image.complete)) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const isCutOff = imagesOf(diagram).some((image) => {
        if (image.naturalWidth === 0) return false;
        if (!window.exportHeldImage(image).isWaitedFor) return true;
        const room = image.closest('foreignObject')?.getBoundingClientRect();
        const size = image.getBoundingClientRect();
        return room && (size.width > room.width + 1 || size.height > room.height + 1);
      });
      if (!isCutOff) continue;
      known.set(diagram, new Map(imagesOf(diagram).map((image) => {
        const { src, shown } = window.exportHeldImage(image);
        return [src, { mark: image.getAttribute('data-export-image'), address: shown, width: image.naturalWidth, height: image.naturalHeight }];
      })));
      const drawing = [...diagram.childNodes];
      try {
        diagram.innerHTML = diagrams.get(diagram);
        diagram.removeAttribute('data-processed');
        await mermaid.run({ nodes: [diagram] });
      } catch {
        diagram.replaceChildren(...drawing);
      }
    }
  };`;

/**
 * The addresses in a style. A text that only looks like an address is found as a whole, and has no
 * groups. The text between quotes is not matched one character at a time, which fails for megabytes.
 */
const STYLE_URLS = new RegExp(
  String.raw`url\(\s*(?:"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)'|([^\s"'()]+))\s*\)`
  + String.raw`|"[^"\\]*(?:\\.[^"\\]*)*"|'[^'\\]*(?:\\.[^'\\]*)*'`,
  'gi'
);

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
  window.exportFiles = [];
  // By which address the documents know an image, and what a file in a style is called there
  window.exportSources = new WeakMap();
  window.exportStyleFiles = [];
  window.exportDiagrams = new Map(findInDocuments('pre.mermaid').map(({ element, document }) => [element, document]));
  // An element with this name as its id stands for the list when nothing held back images
  if (!Array.isArray(window.exportImages)) window.exportImages = [];

  const addElement = (element, document, src, show) => {
    if (!src) return;
    window.exportSources.set(element, src);
    window.exportImages.push({ src, document, show });
  };
  for (const { element, document } of findInDocuments('img')) {
    const src = (element.getAttribute('src') || element.getAttribute('srcset') || '').trim();
    addElement(element, document, src, (address) => { element.src = address; });
  }
  for (const { element, document } of findInDocuments('image')) {
    const src = (element.getAttribute('href') || element.getAttribute('xlink:href') || '').trim();
    addElement(element, document, src, (address) => element.setAttribute('href', address));
  }

  // Styles as they are written, so that their order stays as it is. A relative address in them has no file.
  const URLS = ${STYLE_URLS};
  const addStyle = (style, document) => {
    if (!/file:/i.test(style.cssText)) return;
    const files = new Set([...style.cssText.matchAll(URLS)]
      .map((match) => match[1] ?? match[2] ?? match[3])
      .filter((src) => /^(md)?file:/i.test(src ?? '')));
    for (const src of files) {
      window.exportImages.push({ src, document, show: (address) => {
        // A style can be for print only, and printing does not wait for images
        const image = Object.assign(new Image(), { src: address });
        window.exportStyleFiles.push({ address, src, document, image });
        style.cssText = style.cssText.replace(URLS, (whole, double, single, bare) =>
          (double ?? single ?? bare) === src ? 'url("' + address + '")' : whole);
      } });
    }
  };
  const addRules = (rules, document) => {
    for (const rule of rules) {
      if (rule.style && !(rule instanceof CSSFontFaceRule)) addStyle(rule.style, document);
      if (rule.cssRules) addRules(rule.cssRules, document);
    }
  };
  for (const { element, document } of findInDocuments('style')) if (element.sheet) addRules(element.sheet.cssRules, document);
  for (const { element, document } of findInDocuments('[style*="url(" i]')) {
    // From the prototype, like matches
    const type = [HTMLElement, SVGElement, MathMLElement].find((each) => element instanceof each);
    if (type) addStyle(Object.getOwnPropertyDescriptor(type.prototype, 'style').get.call(element), document);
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
  return window.exportImages.slice(${from}).map(({ src, document, diagram }) => (
    diagram ? { src, document: window.exportDiagrams.get(diagram) ?? null, waits: true } : { src, document, waits: false }
  ));
})()`;

/**
 * Gives the page a file, and that the next number. The page shows it by a `blob:` address, which
 * stays short however often it is used.
 */
export const addFileScript = (data: string) => `(() => {
  const [, type, content] = /^data:([^;]*);base64,(.*)$/.exec(${JSON.stringify(data)});
  const text = atob(content);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  window.exportFiles.push(URL.createObjectURL(new Blob([bytes], { type })));
})()`;

/** Shows the file with this number in the image with this number in the list; null when there is none */
export const showImageScript = (index: number, file: number | null) =>
  `window.exportImages[${index}].show(${file === null ? 'null' : `window.exportFiles[${file}]`}); undefined`;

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
  const missing = [];
  // The addresses by which this document knows a file in a style, or else the one the style is in
  const namesOf = (address, document) => {
    const files = window.exportStyleFiles.filter((file) => file.address === address);
    const own = files.filter((file) => file.document === document);
    return (own.length > 0 ? own : files.slice(0, 1)).map(({ src }) => src);
  };
  const sourceOf = (element) => window.exportSources.get(element)
    ?? window.exportHeldImage?.(element)?.src;
  // A complete address of a file in a style or a drawing is long, and only its name helps
  const addMissing = (address, document) => {
    missing.push({ kind: 'image', src: /^(md)?file:/i.test(address) ? address.split('/').pop() : address, document });
  };

  const images = findInDocuments('img')
    .map(({ element, document }) => ({
      image: element,
      src: sourceOf(element) ?? (element.getAttribute('src') || element.getAttribute('srcset') || '').trim(),
      alt: element.alt,
      document,
    }))
    .filter(({ src }) => src);
  images.forEach(({ image }) => { image.loading = 'eager'; });

  // Images in styles and drawings. The policy of the page blocks all but data:, blob: and https:.
  // The page does not say whether the last two loaded, so they are loaded as an image too.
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
      if (/^(https|blob):/i.test(address)) {
        if (!copies.has(address)) copies.set(address, Object.assign(new Image(), { src: address }));
        images.push({ image: copies.get(address), src: (matches(element, 'image') && sourceOf(element)) || address, document, isCopy: true });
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
    if (!isCopy) missing.push({ kind: 'image', src, alt, document });
    else [namesOf(src, document), [src]].find((names) => names.length > 0).forEach((name) => addMissing(name, document));
  }
  // Mermaid takes the address from an image when it does not trust it
  findInDocuments('pre.mermaid img:not([src]):not([srcset])').forEach(({ element, document }) => {
    if (sourceOf(element)) return;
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
