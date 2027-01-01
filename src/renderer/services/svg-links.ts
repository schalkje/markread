/**
 * The links in an SVG image (issue #34)
 *
 * An SVG in a document is an `<img>`: it looks right and cannot do anything, but its links cannot
 * be clicked either. Over the image comes an invisible copy, which catches the mouse.
 *
 * The rule for the copy: it behaves as the SVG does when a browser opens it, so what a click hits is
 * what the reader sees there. All that decides on shape, paint and place stays. When that cannot be
 * sure, there is no copy: no links are better than links in the wrong place. The file can come
 * from anyone, so whatever can run, load or reach outside the image is left out.
 */

import createDOMPurify from 'dompurify';
import { listenForLinks, type LinkSource } from './follow-link';

/** Larger ones stay an image without links, to keep the page fast */
export const MAX_LENGTH = 5 * 1024 * 1024;
const MAX_ELEMENTS = 10000;
/** Elements times the selectors of all style rules */
const MAX_MATCHES = 3000000;

const SVG = 'http://www.w3.org/2000/svg';
const XLINK = 'http://www.w3.org/1999/xlink';

const XML = 'http://www.w3.org/XML/1998/namespace';

const TAGS: readonly string[] = [
  'svg', 'g', 'a', 'defs', 'symbol', 'use', 'style', 'switch', 'image',
  'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path', 'text', 'tspan', 'textPath',
  'clipPath', 'mask', 'marker', 'pattern', 'linearGradient', 'radialGradient', 'stop',
];

/** HTML is left out, but a `<switch>` has to see that it was there, or it draws what is meant for a browser without HTML */
const STAND_IN = new Map([['foreignObject', 'g']]);

/** In the place of a picture from elsewhere, which can be clicked where it is */
const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

/** What DOMPurify does not know of the attributes for drawing */
const MORE_ATTRIBUTES: readonly string[] = [
  'cursor', 'dominant-baseline', 'font', 'glyph-orientation-horizontal', 'glyph-orientation-vertical', 'marker',
  'pointer-events', 'requiredExtensions', 'side', 'spacing', 'target', 'text-overflow', 'unicode-bidi',
  'vector-effect', 'white-space',
];

/** As that of DOMPurify, and also a drive: follow-link.ts decides what an address opens */
const ADDRESS = /^(?:(?:https?|mailto|[a-z]):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i;

/** CSS that can load something */
const LOAD = /@import|\b(url|src|image|image-set|cross-fade|element)\s*\(/i;

/** An address in the SVG itself, such as that of a gradient, loads nothing */
const LOCAL = /url\(\s*(['"]?)#[^'"()\\]*\1\s*\)/gi;
const canLoad = (css: string): boolean => LOAD.test(css.replace(LOCAL, ' '));
/** Also when an escape can hide it */
const loads = (css: string): boolean => css.includes('\\') || canLoad(css);

/** What looks at the size of the image; in the copy it would look at that of the window */
const SIZE_OF_WINDOW = /\d([sld]?v|cq)(w|h|i|b|min|max)\b/i;
const SIZE_IN_CONDITION = /width|height|orientation|aspect-ratio/i;
/** The attributes that can have a size. Another can hold any text, such as the diagram that draw.io adds to its root. */
const HAS_SIZE = new RegExp(`^(${[
  'style', '[xy][12]?', 'width', 'height', '[cfd][xy]', 'r[xy]?', 'fr', 'ref[XY]', 'marker(Width|Height)', 'offset', 'startOffset',
  'transform(-origin)?', 'font(-size)?', '(letter|word)-spacing', 'kerning', 'baseline-shift', 'textLength', 'stroke-(width|dash.*)',
  'clip-path', 'mask', 'filter',
].join('|')})$`);
/** Without the data of a font or a picture, which can hold any text */
const withoutData = (css: string): string => css.replace(/url\([^()]*\)|"[^"]*"|'[^']*'/g, ' ');
const dependsOnSize = (element: Element, isRoot: boolean): boolean =>
  (element.localName === 'style' && (SIZE_OF_WINDOW.test(withoutData(element.textContent ?? ''))
    || SIZE_IN_CONDITION.test(element.getAttribute('media') ?? '')))
  || Array.from(element.attributes).some(({ namespaceURI, localName, value }) => !namespaceURI && HAS_SIZE.test(localName)
    // The image already has the size of the root
    && !(isRoot && /^(width|height)$/.test(localName)) && SIZE_OF_WINDOW.test(withoutData(value)));

/** A picture that is in the SVG itself */
const isOwnPicture = (address: string): boolean => /^\s*data:image\//i.test(address);

const ROOT = 'data-svg-root';

/** On an element of the copy: the number of the element that it is a copy of */
const ORIGINAL = 'data-svg-original';

const purify = createDOMPurify(window);
purify.addHook('uponSanitizeElement', (node, data) => {
  // After cleanStyles only the name of a class or the like can have an escape
  if (data.tagName === 'style' && canLoad(node.textContent ?? '')) node.parentNode?.removeChild(node);
});
purify.addHook('uponSanitizeAttribute', (node, data) => {
  // Only a link leads out of the SVG; a shape, a gradient or a line for text is used from the file itself
  if (data.attrName !== 'href') {
    if (loads(data.attrValue)) data.keepAttr = false;
  } else if (node.nodeName.toLowerCase() !== 'a') {
    data.keepAttr = data.attrValue.trim().startsWith('#')
      || (node.nodeName.toLowerCase() === 'image' && isOwnPicture(data.attrValue));
  }
  if (data.attrName === 'target' && data.attrValue === '_blank') data.forceKeepAttr = true;
});

/** Leave out the declarations that load something, and keep the rest */
function cleanDeclarations(style: CSSStyleDeclaration): void {
  for (const name of Array.from(style)) {
    if (loads(style.getPropertyValue(name))) style.removeProperty(name);
  }
}

/**
 * The fonts that an SVG holds itself. A page does not see those of a part of it, so they are added to
 * the page while the copy is there, under a name that nothing else has.
 */
interface OwnFonts {
  names: Map<string, string>;
  faces: FontFace[];
}
const fontsOfCopy = new WeakMap<SVGSVGElement, FontFace[]>();
let fontCount = 0;

/** As CSS compares them, which looks at the name only */
const plainName = (family: string): string => family.trim().replace(/^(["'])(.*)\1$/, '$2').toLowerCase();

function findFonts(styles: Element[]): OwnFonts {
  const fonts: OwnFonts = { names: new Map(), faces: [] };
  for (const rule of styles.flatMap((style) => Array.from(readStyles(style.textContent ?? '')?.cssRules ?? []))) {
    if (!(rule.cssText.startsWith('@font-face') && 'style' in rule)) continue;
    const { style } = rule as CSSFontFaceRule;
    const data = /url\(\s*["']?(data:[^"')\s]+)["']?\s*\)/i.exec(style.getPropertyValue('src'))?.[1];
    const family = plainName(style.getPropertyValue('font-family'));
    if (!data || !family) continue;
    const name = fonts.names.get(family) ?? `svg-links-font-${++fontCount}`;
    fonts.names.set(family, name);
    fonts.faces.push(new FontFace(name, `url("${data}")`, {
      weight: style.getPropertyValue('font-weight') || 'normal',
      style: style.getPropertyValue('font-style') || 'normal',
      stretch: style.getPropertyValue('font-stretch') || 'normal',
      unicodeRange: style.getPropertyValue('unicode-range') || 'U+0-10FFFF',
    }));
  }
  return fonts;
}

const renameFonts = (families: string, { names }: OwnFonts): string =>
  families.split(',').map((family) => names.get(plainName(family)) ?? family).join(',');

function renameFontsIn(style: CSSStyleDeclaration, fonts: OwnFonts): void {
  const families = style.getPropertyValue('font-family');
  if (families) style.setProperty('font-family', renameFonts(families, fonts), style.getPropertyPriority('font-family'));
}

/** Read styles in a document that shows nothing, and so loads nothing */
function readStyles(css: string): CSSStyleSheet | null {
  const inert = document.implementation.createHTMLDocument('');
  const element = inert.createElement('style');
  element.textContent = css;
  inert.head.append(element);
  return element.sheet;
}

/** The same for rules, also for those inside `@media` and the like. A rule that still loads something goes. */
function cleanRules(parent: CSSStyleSheet | CSSGroupingRule, fonts: OwnFonts): void {
  for (let i = parent.cssRules.length - 1; i >= 0; i--) {
    const rule = parent.cssRules[i];
    if ('style' in rule) cleanDeclarations(rule.style as CSSStyleDeclaration);
    if ('selectorText' in rule) renameFontsIn((rule as CSSStyleRule).style, fonts);
    if ('insertRule' in rule) cleanRules(rule as CSSGroupingRule, fonts);
    const own = 'selectorText' in rule ? (rule as CSSStyleRule).style.cssText
      : 'insertRule' in rule ? (rule as CSSConditionRule).conditionText ?? ''
        : rule.cssText;
    if (loads(own)) parent.deleteRule(i);
  }
}

/**
 * The copy is in a shadow tree and not the root of its document: `:root` would not find it, and
 * `:host`, which finds nothing in an SVG, would find the element around it. An image does not see the mouse.
 */
const asInOwnDocument = (css: string): string =>
  css.replace(/:root\b/gi, `[${ROOT}]`).replace(/:(host(-context)?|hover|active|focus(-within|-visible)?)\b/gi, ':not(*)');

/** The styles of an SVG without what loads something */
function cleanStyles(css: string, fonts: OwnFonts): string {
  if (!loads(css) && fonts.names.size === 0) return asInOwnDocument(css);
  const sheet = readStyles(css);
  if (!sheet) return '';
  cleanRules(sheet, fonts);
  return asInOwnDocument(Array.from(sheet.cssRules).map((rule) => rule.cssText).join('\n'));
}

function cleanStyleAttribute(css: string, fonts: OwnFonts): string {
  if (!loads(css) && fonts.names.size === 0) return css;
  const element = document.implementation.createHTMLDocument('').createElement('div');
  element.style.cssText = css;
  cleanDeclarations(element.style);
  renameFontsIn(element.style, fonts);
  return element.style.cssText;
}

/**
 * Copy an element with plain names: a file can write `svg:a` for a link and give its address in
 * `xlink:href`, or in another prefix for the same thing. An element that is not known goes with all
 * that is in it. `originals` gets what was copied.
 */
function copyKnown(from: Element, target: Document, fonts: OwnFonts, originals: Element[]): SVGElement {
  const isOwn = from.localName === 'image'
    && isOwnPicture(from.getAttribute('href') ?? from.getAttributeNS(XLINK, 'href') ?? '');
  const copy = target.createElementNS(SVG, STAND_IN.get(from.localName) ?? from.localName);
  for (const { namespaceURI, localName, value } of Array.from(from.attributes)) {
    if (namespaceURI === XLINK && localName === 'href') {
      if (!from.hasAttribute('href')) copy.setAttribute('href', value);
    } else if (namespaceURI === XML && localName === 'space') {
      copy.setAttributeNS(XML, 'xml:space', value);
    } else if (!namespaceURI && localName !== ROOT && localName !== ORIGINAL) {
      copy.setAttribute(localName, localName === 'style' ? cleanStyleAttribute(value, fonts)
        : localName === 'font-family' ? renameFonts(value, fonts) : value);
    }
  }

  if (from.localName === 'style') {
    copy.textContent = cleanStyles(from.textContent ?? '', fonts);
    return copy;
  }
  if (from.localName === 'foreignObject') return copy; // It shows nothing, so no style matters
  copy.setAttribute(ORIGINAL, `${originals.push(from) - 1}`);
  if (from.localName === 'image' && !isOwn) {
    copy.setAttribute('href', PIXEL);
    copy.setAttribute('preserveAspectRatio', 'none');
  }

  for (const child of Array.from(from.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE || child.nodeType === Node.CDATA_SECTION_NODE) {
      copy.append(child.textContent ?? '');
    } else if (child instanceof Element && child.namespaceURI === SVG
      && (TAGS.includes(child.localName) || STAND_IN.has(child.localName))) {
      copy.append(copyKnown(child, target, fonts, originals));
    }
  }
  return copy;
}

/** All style rules, also those inside `@media` and the like */
const allRules = (parent: CSSStyleSheet | CSSGroupingRule): CSSRule[] =>
  Array.from(parent.cssRules).flatMap((rule) => ('cssRules' in rule ? [rule, ...allRules(rule as CSSGroupingRule)] : [rule]));

/** What can change in an animation without moving anything */
const STAYS_IN_PLACE = /^(href$|stroke|fill|opacity|color|filter|stop-|flood-|animation-)/;
/** What a browser does with the whole SVG, and the copy does not: it has the place of the image */
const MOVES_ROOT = /^(transform|translate|rotate|scale|zoom|offset-.*|margin-.*|padding-.*|border-.*-width)$/;
const NOTHING = /^(0[a-z]*|0%|none|auto|normal|initial|1)$/;

const moves = (style: CSSStyleDeclaration): boolean =>
  Array.from(style).some((name) => MOVES_ROOT.test(name) && !NOTHING.test(style.getPropertyValue(name)));
const setsFontSize = (style: CSSStyleDeclaration): boolean => !['', '16px'].includes(style.getPropertyValue('font-size'));

/** The styles that an element of the file has itself and gets from the rules */
function stylesOf(element: Element, rules: CSSRule[]): CSSStyleDeclaration[] {
  const inert = document.implementation.createHTMLDocument('').createElement('div');
  inert.style.cssText = element.getAttribute('style') ?? '';
  const matches = (selector: string) => {
    try {
      return element.matches(selector);
    } catch {
      return false; // A browser skips what it does not know
    }
  };
  return [inert.style, ...rules
    .filter((rule) => 'selectorText' in rule && matches((rule as CSSStyleRule).selectorText))
    .map((rule) => (rule as CSSStyleRule).style)];
}

const countSelectors = (rules: CSSRule[]): number =>
  rules.reduce((sum, rule) => sum + ('selectorText' in rule ? (rule as CSSStyleRule).selectorText.split(',').length : 1), 0);

/** Whether all in the SVG stays where it is, whatever the size of the window, and the whole fills the image */
function isInPlace(root: Element, rules: CSSRule[]): boolean {
  for (const rule of rules) {
    if (/^@(container|scope)/i.test(rule.cssText.slice(0, 10))) return false;
    if ('media' in rule && SIZE_IN_CONDITION.test((rule as CSSMediaRule).media.mediaText)) return false;
    if ('keyText' in rule && !Array.from((rule as CSSKeyframeRule).style).every((name) => STAYS_IN_PLACE.test(name))) return false;
  }
  const ofRoot = stylesOf(root, rules);
  if (root.hasAttribute('transform') || ofRoot.some(moves)) return false;

  const elements = [root, ...Array.from(root.querySelectorAll('*'))];
  if (elements.some(({ localName, attributes }) => /^animate(Transform|Motion)$/.test(localName)
    || (/^(animate|set)$/.test(localName) && !STAYS_IN_PLACE.test(attributes.getNamedItem('attributeName')?.value ?? '')))) return false;

  // `rem` is the size of the text of the root: of the SVG there, and of the page in the copy
  const usesRem = elements.some((element) => /\drem\b/i.test(withoutData(
    `${element.localName === 'style' ? element.textContent : ''} ${Array.from(element.attributes)
      .map(({ localName, value }) => (HAS_SIZE.test(localName) ? value : '')).join(' ')}`
  )));
  return !usesRem || !(ofRoot.some(setsFontSize) || !['', '16', '16px'].includes(root.getAttribute('font-size') ?? ''));
}

function matching(parent: Document | DocumentFragment, selector: string): Element[] {
  try {
    return Array.from(parent.querySelectorAll(selector));
  } catch {
    return []; // A browser skips what it does not know
  }
}

/**
 * Whether the styles find the same in the copy as in the file. Some elements and attributes are left
 * out, and a part that is used elsewhere has another place, so a selector can find more or less.
 */
function hasSameStyles(copy: DocumentFragment, originals: Element[], rules: CSSRule[]): boolean {
  const copies = Array.from(copy.querySelectorAll(`[${ORIGINAL}]`));
  if (copies.length * countSelectors(rules) > MAX_MATCHES) return false;
  const originalOf = new Map(copies.map((element) => [element, originals[Number(element.getAttribute(ORIGINAL))]]));
  return rules.every((rule) => {
    if (!('selectorText' in rule)) return true;
    const selector = asInOwnDocument((rule as CSSStyleRule).selectorText);
    if (selector.includes('&')) return false;
    const there = new Set(matching(originals[0].ownerDocument, selector.split(`[${ROOT}]`).join(':root')));
    const here = new Set(matching(copy, selector));
    return copies.every((element) => here.has(element) === there.has(originalOf.get(element)!));
  });
}

const NUMBER = /^[-+]?(\d+(\.\d*)?|\.\d+)(e[-+]?\d+)?(px)?$/i;
/** A length that does not depend on what is around it */
const OWN_LENGTH = /^\+?(\d+(\.\d*)?|\.\d+)(e[-+]?\d+)?(px|pt|pc|cm|mm|in|q|em|ex|rem|ch)?$/i;

/**
 * A part of the file that is used elsewhere (`<use>`) can have links of its own. The mouse does not
 * find those, so draw the part itself there. Gives false when there is no end to it, or when its place
 * is not sure.
 */
function drawPartsWithLinks(svg: SVGElement, originals: Element[], rules: CSSRule[]): boolean {
  // Those of the file: what is drawn below has the same ids, which its styles can name
  const parts = new Map(Array.from(svg.querySelectorAll('[id]')).reverse().map((part) => [part.id, part]));
  const find = (use: Element) => parts.get(use.getAttribute('href')?.trim().slice(1) ?? '');
  const usesIn = (element: Element) => Array.from(element.querySelectorAll('use'));

  // All that holds a link, also through a part that it uses
  const withLink = new Set<Element>();
  const usesOf = new Map<Element, Element[]>();
  for (const use of usesIn(svg)) {
    const part = find(use);
    if (part) usesOf.set(part, [...(usesOf.get(part) ?? []), use]);
  }
  const found: Element[] = Array.from(svg.querySelectorAll('a'));
  while (found.length > 0) {
    for (let element: Element | null = found.pop()!; element && !withLink.has(element); element = element.parentElement) {
      withLink.add(element);
      found.push(...usesOf.get(element) ?? []);
    }
  }
  const hasLink = (use: Element) => withLink.has(find(use)!);

  // With the parts that it is in, to see one that holds itself
  const todo: { use: Element; inside: Element[] }[] = usesIn(svg).filter(hasLink).map((use) => ({ use, inside: [] }));
  for (let count = 0; todo.length > 0; count++) {
    const { use, inside } = todo.pop()!;
    if (count === 200) return false;
    const original = originals[Number(use.getAttribute(ORIGINAL))];
    if (stylesOf(original, rules).some((style) => Array.from(style).some((name) => /^(x|y|width|height)$/.test(name)))) return false;

    const part = find(use)!;
    if (inside.includes(part) || part.contains(use)) return false;
    const place = svg.ownerDocument.createElementNS(SVG, 'g');
    for (const { name, value } of Array.from(use.attributes)) {
      if (!['href', 'x', 'y', 'width', 'height'].includes(name)) place.setAttribute(name, value);
    }
    const offset = ['x', 'y'].map((name) => use.getAttribute(name)?.trim() || '0');
    if (!offset.every((value) => NUMBER.test(value))) return false;
    // Inside the other, which can have a transform in its style
    const moved = svg.ownerDocument.createElementNS(SVG, 'g');
    moved.setAttribute('transform', `translate(${offset.map(parseFloat).join(' ')})`);
    place.append(moved);

    let drawn = part.cloneNode(true) as Element;
    if (part.matches('symbol, svg')) {
      drawn = svg.ownerDocument.createElementNS(SVG, 'svg');
      for (const { name, value } of Array.from(part.attributes)) drawn.setAttribute(name, value);
      for (const name of ['width', 'height']) {
        const value = use.getAttribute(name);
        if (value) drawn.setAttribute(name, value);
      }
      drawn.append(...Array.from(part.cloneNode(true).childNodes));
    }
    moved.append(drawn);
    use.replaceWith(place);
    if (svg.getElementsByTagName('*').length > MAX_ELEMENTS) return false;
    const uses = [...(drawn.localName === 'use' ? [drawn] : []), ...usesIn(drawn)].filter(hasLink);
    todo.push(...uses.map((next) => ({ use: next, inside: [...inside, part] })));
  }
  return true;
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
  const root: Element = drawing.documentElement;
  if (root.localName !== 'svg' || drawing.getElementsByTagName('parsererror').length > 0) return null;
  if (drawing.getElementsByTagNameNS(SVG, 'a').length === 0) return null;
  if (drawing.getElementsByTagName('*').length > MAX_ELEMENTS) return null;
  if (Array.from(drawing.getElementsByTagNameNS(SVG, '*')).some((element) => dependsOnSize(element, element === root))) return null;

  // Without a size and coordinates of its own, a browser does not scale it with the image
  const hasOwnSize = ['width', 'height'].every((name) => OWN_LENGTH.test(root.getAttribute(name)?.trim() ?? ''));
  if (!root.getAttribute('viewBox') && !hasOwnSize) return null;

  const known = document.implementation.createDocument(SVG, 'svg');
  const styles = Array.from(drawing.getElementsByTagNameNS(SVG, 'style'));
  const rules = styles.map((style) => readStyles(style.textContent ?? '')).flatMap((sheet) => (sheet ? allRules(sheet) : []));
  if (drawing.getElementsByTagName('*').length * countSelectors(rules) > MAX_MATCHES) return null;
  if (!isInPlace(root, rules)) return null;

  const fonts = findFonts(styles);
  const originals: Element[] = [];
  known.replaceChild(copyKnown(root, known, fonts, originals), known.documentElement);

  const clean = purify.sanitize(new XMLSerializer().serializeToString(known), {
    ALLOWED_TAGS: [...TAGS], // It changes the list it gets
    ADD_ATTR: [...MORE_ATTRIBUTES],
    ALLOWED_URI_REGEXP: ADDRESS,
    FORBID_ATTR: ['tabindex'],
    ALLOW_DATA_ATTR: true, // A style can look at these
    ALLOW_ARIA_ATTR: true,
    SANITIZE_DOM: false, // It does not come in the document itself, so its ids cannot hide anything
    RETURN_DOM_FRAGMENT: true,
  });
  const copy = clean.querySelector('svg');
  if (!copy || !copy.querySelector('a')) return null;

  if (!drawPartsWithLinks(copy, originals, rules)) return null;
  copy.setAttribute(ROOT, '');
  if (!hasSameStyles(clean, originals, rules)) return null;
  for (const element of Array.from(clean.querySelectorAll(`[${ORIGINAL}]`))) element.removeAttribute(ORIGINAL);

  // The same coordinates as the image has
  if (!copy.getAttribute('viewBox')) {
    copy.setAttribute('viewBox', `0 0 ${size.width} ${size.height}`);
    copy.setAttribute('preserveAspectRatio', 'none');
  }
  for (const name of ['x', 'y', 'width', 'height', 'transform']) copy.removeAttribute(name);
  // After the style of the SVG, which can hold the font of the text
  copy.setAttribute('style', `${copy.getAttribute('style') ?? ''}; ${ROOT_STYLE}`);
  fontsOfCopy.set(copy, fonts.faces);
  return copy;
}

/**
 * Put the copy in `container`, which has the size of the image or of the part that is in sight (then
 * `--picture-...` says where the whole is), and follow its links. `image` is what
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
  style.textContent = ':host { all: initial; position: absolute; cursor: inherit; '
    + 'left: var(--picture-left, 0); top: var(--picture-top, 0); '
    + 'width: var(--picture-width, 100%); height: var(--picture-height, 100%); }';
  shadow.append(style, copy);
  const fonts = fontsOfCopy.get(copy) ?? [];
  for (const face of fonts) document.fonts.add(face);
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
    for (const face of fonts) document.fonts.delete(face);
  };
}
