/**
 * The links in an SVG image (issue #34)
 *
 * An SVG in a document is an `<img>`: it looks right and cannot do anything, but its links cannot
 * be clicked either. Over the image comes an invisible copy with only shapes, text and links,
 * which catches the mouse on the links. The copy comes from a file that anyone can have made, so
 * whatever can run, load or reach outside the image is left out.
 */

import createDOMPurify from 'dompurify';
import { listenForLinks, type LinkSource } from './follow-link';

/** Larger ones stay an image without links, to keep the page fast */
const MAX_LENGTH = 5 * 1024 * 1024;

const SVG = 'http://www.w3.org/2000/svg';

const TAGS = [
  'svg', 'g', 'a', 'defs', 'symbol', 'use', 'style',
  'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path', 'text', 'tspan',
];

const ATTRIBUTES = [
  'id', 'class', 'style', 'href', 'xlink:href', 'target', 'transform', 'viewBox', 'preserveAspectRatio',
  'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'dx', 'dy', 'width', 'height', 'd', 'points',
  'stroke-width', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'dominant-baseline',
  'letter-spacing', 'textLength', 'lengthAdjust', 'display', 'visibility', 'xml:space',
];

/** CSS that can load something, or that hides such text behind an escape */
const LOAD = /\\|@import|\b(url|src|image|image-set|cross-fade|element)\s*\(/i;

/** An address in the SVG itself, such as that of a gradient, loads nothing */
const LOCAL = /url\(\s*(['"]?)#[^'"()\\]*\1\s*\)/gi;
const loads = (css: string): boolean => LOAD.test(css.replace(LOCAL, ' '));

const purify = createDOMPurify(window);
purify.addHook('uponSanitizeElement', (node, data) => {
  if (data.tagName === 'style' && loads(node.textContent ?? '')) node.parentNode?.removeChild(node);
});
purify.addHook('uponSanitizeAttribute', (node, data) => {
  const isLink = data.attrName === 'href' || data.attrName === 'xlink:href';
  if (isLink && node.nodeName.toLowerCase() === 'use') data.keepAttr = data.attrValue.trim().startsWith('#');
  if (!isLink && loads(data.attrValue)) data.keepAttr = false;
  if (data.attrName === 'target' && data.attrValue === '_blank') data.forceKeepAttr = true;
});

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

  // A picture in a link can be clicked where it is; the picture itself is not needed
  for (const image of Array.from(drawing.getElementsByTagNameNS(SVG, 'image'))) {
    const area = drawing.createElementNS(SVG, 'rect');
    for (const name of ['id', 'class', 'style', 'x', 'y', 'width', 'height', 'transform']) {
      const value = image.getAttribute(name);
      if (value !== null) area.setAttribute(name, value);
    }
    image.replaceWith(area);
  }

  const clean = purify.sanitize(new XMLSerializer().serializeToString(root), {
    ALLOWED_TAGS: TAGS,
    ALLOWED_ATTR: ATTRIBUTES,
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
  copy.setAttribute('style', [
    copy.getAttribute('style') ?? '',
    ...[
    'display: block', 'position: absolute', 'left: 0', 'top: 0', 'width: 100%', 'height: 100%',
    'min-width: 0', 'min-height: 0', 'max-width: none', 'max-height: none', 'margin: 0', 'padding: 0', 'transform: none',
    ].map((rule) => `${rule} !important`),
  ].join('; '));
  return copy;
}

/**
 * Put the copy in `container`, which has the size of the image, and follow its links. Gives the
 * function that stops it.
 */
export function addLinkCopy(
  container: HTMLElement,
  copy: SVGSVGElement,
  source: LinkSource,
  onHover: (address: string | null) => void
): () => void {
  // The styles of the SVG reach everything inside this element and nothing outside it
  const frame = document.createElement('div');
  frame.className = 'svg-links';
  frame.style.cssText = 'position: absolute; inset: 0; overflow: hidden; contain: strict; opacity: 0; pointer-events: none;';
  const host = document.createElement('div');
  frame.append(host);
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  // An image does not take the font of the page. The mouse is only for links, also for a shape in a
  // link that is drawn elsewhere in the file (`<use>`): that takes it from the link.
  style.textContent = ':host { all: initial; position: absolute; inset: 0; pointer-events: none; } '
    + '* { pointer-events: inherit !important; cursor: inherit !important; } '
    + 'a { pointer-events: visible !important; cursor: pointer !important; }';
  shadow.append(copy, style);
  container.append(frame);

  const stop = listenForLinks(shadow, source, onHover);
  return () => {
    stop();
    frame.remove();
  };
}
