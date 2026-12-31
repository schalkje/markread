/**
 * The links in an SVG image (issue #34)
 *
 * An SVG in a document is an `<img>`: it looks right and cannot do anything, but its links cannot
 * be clicked either. Over the image comes an invisible copy, which catches the mouse.
 *
 * The rule for the copy: it behaves as the SVG does when a browser opens it, so what a click hits is
 * what the reader sees there. All that decides on shape, paint and place stays. The file can come
 * from anyone, so whatever can run, load or reach outside the image is left out.
 */

import createDOMPurify from 'dompurify';
import { listenForLinks, type LinkSource } from './follow-link';

/** Larger ones stay an image without links, to keep the page fast */
const MAX_LENGTH = 5 * 1024 * 1024;
const MAX_ELEMENTS = 10000;

const SVG = 'http://www.w3.org/2000/svg';
const XLINK = 'http://www.w3.org/1999/xlink';

const XML = 'http://www.w3.org/XML/1998/namespace';

const TAGS: readonly string[] = [
  'svg', 'g', 'a', 'defs', 'symbol', 'use', 'style', 'switch',
  'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path', 'text', 'tspan', 'textPath',
  'clipPath', 'mask', 'marker', 'pattern', 'linearGradient', 'radialGradient', 'stop',
];

/**
 * A picture can be clicked where it is, without the picture itself. HTML is left out, but a `<switch>`
 * has to see that it was there, or it draws what is meant for a browser without HTML.
 */
const STAND_IN = new Map([['image', 'rect'], ['foreignObject', 'g']]);

/** What DOMPurify does not know of the attributes for drawing */
const MORE_ATTRIBUTES: readonly string[] = [
  'cursor', 'dominant-baseline', 'font', 'glyph-orientation-horizontal', 'glyph-orientation-vertical', 'marker',
  'pointer-events', 'requiredExtensions', 'side', 'spacing', 'target', 'text-overflow', 'unicode-bidi',
  'vector-effect', 'white-space',
];

/** As that of DOMPurify, and also a drive: follow-link.ts decides what an address opens */
const ADDRESS = /^(?:(?:https?|mailto|[a-z]):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i;

/** CSS that can load something, or that hides such text behind an escape */
const LOAD = /\\|@import|\b(url|src|image|image-set|cross-fade|element)\s*\(/i;

/** An address in the SVG itself, such as that of a gradient, loads nothing */
const LOCAL = /url\(\s*(['"]?)#[^'"()\\]*\1\s*\)/gi;
const loads = (css: string): boolean => LOAD.test(css.replace(LOCAL, ' '));

const ROOT = 'data-svg-root';

const purify = createDOMPurify(window);
purify.addHook('uponSanitizeElement', (node, data) => {
  if (data.tagName === 'style' && loads(node.textContent ?? '')) node.parentNode?.removeChild(node);
});
purify.addHook('uponSanitizeAttribute', (node, data) => {
  // Only a link leads out of the SVG; a shape, a gradient or a line for text is used from the file itself
  if (data.attrName !== 'href') {
    if (loads(data.attrValue)) data.keepAttr = false;
  } else if (node.nodeName.toLowerCase() !== 'a') data.keepAttr = data.attrValue.trim().startsWith('#');
  if (data.attrName === 'target' && data.attrValue === '_blank') data.forceKeepAttr = true;
});

/** Leave out the declarations that load something, and keep the rest */
function cleanDeclarations(style: CSSStyleDeclaration): void {
  for (const name of Array.from(style)) {
    if (loads(style.getPropertyValue(name))) style.removeProperty(name);
  }
}

/** The same for rules, also for those inside `@media` and the like. A rule that still loads something goes. */
function cleanRules(parent: CSSStyleSheet | CSSGroupingRule): void {
  for (let i = parent.cssRules.length - 1; i >= 0; i--) {
    const rule = parent.cssRules[i];
    if ('style' in rule) cleanDeclarations(rule.style as CSSStyleDeclaration);
    if ('insertRule' in rule) cleanRules(rule as CSSGroupingRule);
    if (loads(rule.cssText)) parent.deleteRule(i);
  }
}

/** The styles of an SVG without what loads something. They are read in a document that shows nothing. */
function cleanStyles(css: string): string {
  // The copy is not the root of its document, so `:root` would not find it
  css = css.replace(/:root\b/gi, `[${ROOT}]`);
  if (!loads(css)) return css;
  const inert = document.implementation.createHTMLDocument('');
  const element = inert.createElement('style');
  element.textContent = css;
  inert.head.append(element);
  if (!element.sheet) return '';
  cleanRules(element.sheet);
  return Array.from(element.sheet.cssRules).map((rule) => rule.cssText).join('\n');
}

function cleanStyleAttribute(css: string): string {
  if (!loads(css)) return css;
  const element = document.implementation.createHTMLDocument('').createElement('div');
  element.style.cssText = css;
  cleanDeclarations(element.style);
  return element.style.cssText;
}

/**
 * Copy an element with plain names: a file can write `svg:a` for a link and give its address in
 * `xlink:href`, or in another prefix for the same thing. An element that is not known goes with all
 * that is in it.
 */
function copyKnown(from: Element, target: Document): SVGElement {
  const copy = target.createElementNS(SVG, STAND_IN.get(from.localName) ?? from.localName);
  for (const { namespaceURI, localName, value } of Array.from(from.attributes)) {
    if (namespaceURI === XLINK && localName === 'href') {
      if (!from.hasAttribute('href')) copy.setAttribute('href', value);
    } else if (namespaceURI === XML && localName === 'space') {
      copy.setAttributeNS(XML, 'xml:space', value);
    } else if (!namespaceURI) {
      copy.setAttribute(localName, localName === 'style' ? cleanStyleAttribute(value) : value);
    }
  }

  if (from.localName === 'style') {
    copy.textContent = cleanStyles(from.textContent ?? '');
    return copy;
  }
  if (from.localName === 'foreignObject') return copy;
  if (from.localName === 'image') {
    copy.removeAttribute('href');
    copy.setAttribute('style', `${copy.getAttribute('style') ?? ''}; fill: #000 !important`);
  }

  for (const child of Array.from(from.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE || child.nodeType === Node.CDATA_SECTION_NODE) {
      copy.append(child.textContent ?? '');
    } else if (child instanceof Element && child.namespaceURI === SVG
      && (TAGS.includes(child.localName) || STAND_IN.has(child.localName))) {
      copy.append(copyKnown(child, target));
    }
  }
  return copy;
}

const ROOT_STYLE = [
  'display: block', 'position: absolute', 'left: 0', 'top: 0', 'width: 100%', 'height: 100%',
  'min-width: 0', 'min-height: 0', 'max-width: none', 'max-height: none', 'margin: 0', 'padding: 0', 'transform: none',
].map((rule) => `${rule} !important`).join('; ');

/**
 * The copy for the links of an SVG, or null when it has none. `size` is that of the image, for an
 * SVG that does not name its own coordinates.
 */
export function createLinkCopy(source: string, size: { width: number; height: number }): SVGSVGElement | null {
  if (source.length > MAX_LENGTH) return null;
  const drawing = new DOMParser().parseFromString(source, 'image/svg+xml');
  const root = drawing.documentElement;
  if (root.localName !== 'svg' || drawing.getElementsByTagName('parsererror').length > 0) return null;
  if (drawing.getElementsByTagNameNS(SVG, 'a').length === 0) return null;
  if (drawing.getElementsByTagName('*').length > MAX_ELEMENTS) return null;

  const known = document.implementation.createDocument(SVG, 'svg');
  known.replaceChild(copyKnown(root, known), known.documentElement);

  const clean = purify.sanitize(new XMLSerializer().serializeToString(known), {
    ALLOWED_TAGS: [...TAGS], // It changes the list it gets
    ADD_ATTR: [...MORE_ATTRIBUTES],
    ALLOWED_URI_REGEXP: ADDRESS,
    FORBID_ATTR: ['tabindex'],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    SANITIZE_DOM: false, // It does not come in the document itself, so its ids cannot hide anything
    RETURN_DOM_FRAGMENT: true,
  });
  const copy = clean.querySelector('svg');
  if (!copy || !copy.querySelector('a')) return null;

  // The same coordinates as the image has
  if (!copy.getAttribute('viewBox')) {
    copy.setAttribute('viewBox', `0 0 ${size.width} ${size.height}`);
    copy.setAttribute('preserveAspectRatio', 'none');
  }
  for (const name of ['x', 'y', 'width', 'height', 'transform']) copy.removeAttribute(name);
  // After the style of the SVG, which can hold the font of the text
  copy.setAttribute('style', `${copy.getAttribute('style') ?? ''}; ${ROOT_STYLE}`);
  copy.setAttribute(ROOT, '');
  return copy;
}

/**
 * Put the copy in `container`, which has the size of the image, and follow its links. `image` is what
 * lies under it: that gets the mouse where the SVG has no link. Gives the function that stops it.
 */
export function addLinkCopy(
  container: HTMLElement,
  copy: SVGSVGElement,
  source: LinkSource,
  onHover: (address: string | null) => void,
  image?: HTMLElement
): () => void {
  // The styles of the SVG reach everything inside this element and nothing outside it
  const frame = document.createElement('div');
  frame.className = 'svg-links';
  frame.style.cssText = 'position: absolute; inset: 0; overflow: hidden; contain: strict; opacity: 0; pointer-events: none;';
  if (image) frame.style.cursor = getComputedStyle(image).cursor;
  const host = document.createElement('div');
  frame.append(host);
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  // An image does not take the font of the page
  style.textContent = ':host { all: initial; position: absolute; inset: 0; cursor: inherit; }';
  shadow.append(style, copy);
  container.append(frame);

  // An image can be in a link of the document
  const passOn = (e: Event) => {
    const inLink = e.composedPath().some((element) => element instanceof SVGAElement && element.hasAttribute('href'));
    if (!inLink) image?.dispatchEvent(new MouseEvent(e.type, e as MouseEvent));
  };
  for (const type of ['mouseover', 'mouseout', 'click', 'auxclick']) frame.addEventListener(type, passOn);

  const stop = listenForLinks(shadow, source, onHover);
  return () => {
    stop();
    frame.remove();
  };
}
