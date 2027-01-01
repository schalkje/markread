// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { createLinkCopy } from '../../../src/renderer/services/svg-links';

const size = { width: 300, height: 150 };
const svg = (content: string, attributes = 'viewBox="0 0 10 10"') =>
  `<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ${attributes}>${content}</svg>`;
const copyOf = (content: string, attributes?: string) => createLinkCopy(svg(content, attributes), size)?.outerHTML ?? null;
const LINK = '<a href="a.md"><rect width="5" height="5"/></a>';

describe('createLinkCopy', () => {
  it('keeps shapes and both kinds of link', () => {
    const copy = createLinkCopy(svg(`<g transform="scale(2)">${LINK}</g><a xlink:href="b.md#c" target="_blank"><text x="1">B</text></a>`), size)!;
    const links = [...copy.querySelectorAll('a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['a.md', 'b.md#c']);
    expect(links[1].getAttribute('target')).toBe('_blank');
    expect(copy.querySelector('g')?.getAttribute('transform')).toBe('scale(2)');
  });

  it('makes no copy without links, of something else, or of a very large file', () => {
    expect(copyOf('<rect width="5" height="5"/>')).toBeNull();
    expect(createLinkCopy('<html><a href="a.md">x</a></html>', size)).toBeNull();
    expect(createLinkCopy('\u0089PNG', size)).toBeNull();
    expect(createLinkCopy(`${svg(LINK)}<`, size)).toBeNull();
    expect(copyOf(LINK + '<g/>'.repeat(10000))).toBeNull();
    expect(copyOf(`${LINK}<!--${'x'.repeat(5 * 1024 * 1024)}-->`)).toBeNull();
  });

  it('makes no copy when the styles depend on the size of the image, or the parts have no end', () => {
    expect(copyOf(`<style>text { font-size: 5vw }</style>${LINK}`)).toBeNull();
    expect(copyOf(`<style media="(max-width: 700px)">a { display: none }</style>${LINK}`)).toBeNull();
    expect(copyOf(`<rect x="calc(10vw + 5px)"/>${LINK}`)).toBeNull();
    expect(copyOf(LINK, 'viewBox="0 0 9 9" style="font-size: 3vw"')).toBeNull();
    expect(copyOf(LINK, 'viewBox="0 0 9 9" width="100vw"')).not.toBeNull();
    expect(copyOf(`<style>@font-face { font-family: f; src: url(data:font/woff2;base64,AA5Vh+3vb/) }</style>${LINK}`)).not.toBeNull();
    expect(copyOf(`<g id="5vh" class="a 5vw"/>${LINK}`)).not.toBeNull();
    // The diagram that draw.io adds, and notes of other programs
    expect(copyOf(LINK, 'viewBox="0 0 9 9" style="font-size: 20px" content="a 5Vh+3vb/ 2rem" xmlns:n="urn:n" n:width="5vw"')).not.toBeNull();
    expect(copyOf(`<defs><g id="p">${LINK}</g></defs><use href="#p" x="10" y="5px"/>`)).not.toBeNull();
    expect(copyOf(`<defs><g id="p">${LINK}</g></defs><use href="#p" x="50%"/>`)).toBeNull();
    expect(copyOf(`<rect width="50vw"/>${LINK}`)).toBeNull();
    expect(copyOf(`<text style="font-size: 5vw">T</text>${LINK}`)).toBeNull();
    expect(copyOf(`<style>@media screen { a { width: 5px } }</style>${LINK}`)).not.toBeNull();
    expect(copyOf(`<g id="a">${LINK}<use href="#b"/></g><g id="b"><use href="#a"/></g>`)).toBeNull();
  });

  it('makes no copy when something moves, or the whole is moved', () => {
    expect(copyOf(`<a href="a.md"><rect width="5"><animate attributeName="x" to="9" dur="1s"/></rect></a>`)).toBeNull();
    expect(copyOf(`<a href="a.md"><animateTransform attributeName="transform" to="9" dur="1s"/><rect width="5"/></a>`)).toBeNull();
    // As in every drawing that Mermaid exports
    expect(copyOf(`<style>@keyframes dash { to { stroke-dashoffset: 0 } } .edge { animation: dash 50s linear }</style>${LINK}`)).not.toBeNull();
    for (const attribute of ['transform="translate(9 9)"', 'style="padding: 20px"', 'style="transform: scale(2)"']) {
      expect(copyOf(LINK, `viewBox="0 0 9 9" ${attribute}`)).toBeNull();
    }
    expect(copyOf(LINK, 'viewBox="0 0 9 9" style="margin: 0; padding: 0px; max-width: 90px"')).not.toBeNull();
  });

  it('makes no copy when `rem` is another size there', () => {
    const link = '<a href="a.md"><rect width="5rem" height="5"/></a>';
    expect(copyOf(link, 'viewBox="0 0 9 9" style="font-size: 20px"')).toBeNull();
    expect(copyOf(link, 'viewBox="0 0 9 9" style="font-size: 16px"')).not.toBeNull();
    expect(copyOf(LINK, 'viewBox="0 0 9 9" style="font-size: 20px"')).not.toBeNull();
  });

  // Whether the styles find the same is in the end-to-end tests: jsdom does not read them here
  it('keeps the attributes that a style can look at', () => {
    const copy = copyOf(`<a data-hidden="1" aria-hidden="true" data-svg-original="7" href="b.md"><rect/></a>${LINK}`);
    expect(copy).toContain('data-hidden="1"');
    expect(copy).toContain('aria-hidden="true"');
    expect(copy).not.toContain('data-svg-original');
  });

  it('takes no long time for a text that is made for that', () => {
    const start = performance.now();
    for (const css of ['@media '.repeat(100000), 'url('.repeat(200000), '"'.repeat(200001)]) copyOf(`<style>${css}</style>${LINK}`);
    copyOf(`<defs><g id="p">${LINK}</g></defs><use href="#p" x="${'1'.repeat(200000)}z"/>`);
    expect(performance.now() - start).toBeLessThan(3000);
  });

  it('takes no long time for many parts, and finds the links in parts of parts', () => {
    const many = `<defs><g id="big">${'<g/>'.repeat(2000)}</g><g id="p">${LINK}</g><g id="q"><use href="#p"/></g></defs>`;
    const start = performance.now();
    const copy = createLinkCopy(svg(many + '<use href="#big"/>'.repeat(1500) + '<use href="#p"/>'.repeat(150) + '<use href="#q"/>'), size)!;
    expect(performance.now() - start).toBeLessThan(8000);
    expect(copy.querySelectorAll('svg > g a')).toHaveLength(151);
  });

  it('has the coordinates of the image', () => {
    expect(createLinkCopy(svg(LINK, 'width="300" height="150"'), size)?.getAttribute('viewBox')).toBe('0 0 300 150');
    // A browser does not scale these with the image
    expect(createLinkCopy(svg(LINK, 'width="300"'), size)).toBeNull();
    expect(createLinkCopy(svg(LINK, 'width="100%" height="100%"'), size)).toBeNull();
    const copy = createLinkCopy(svg(LINK, 'viewBox="1 2 3 4" width="9" style="position: fixed" class="x"'), size)!;
    expect(copy.getAttribute('viewBox')).toBe('1 2 3 4');
    expect(copy.style.position).toBe('absolute');
    expect(copy.hasAttribute('width')).toBe(false);
  });

  it('keeps the place of a picture from elsewhere, without the picture', () => {
    const copy = createLinkCopy(svg('<a href="a.md"><image href="https://x.test/p.png" x="1" y="2" width="3" height="4"/></a>'), size)!;
    expect(copy.querySelector('image')?.getAttribute('href')).toMatch(/^data:/);
    expect(copy.querySelector('a image')?.getAttribute('width')).toBe('3');
    expect(copy.outerHTML).not.toContain('x.test');
  });

  it.each([
    ['a script', '<script>alert(1)</script>', 'alert'],
    ['a handler', '<rect onclick="alert(1)" onload="alert(1)" width="1"/>', 'alert'],
    ['HTML', '<foreignObject><iframe xmlns="http://www.w3.org/1999/xhtml" src="https://x.test"/></foreignObject>', 'x.test'],
    ['an animation that changes a link', '<a href="b.md"><animate attributeName="href" to="javascript:alert(1)"/><set attributeName="href" to="x.test"/></a>', 'alert'],
    ['a shape from outside', '<use href="https://x.test/a.svg#b"/><use xlink:href="//x.test/a.svg#b"/>', 'x.test'],
    ['a picture', '<image href="https://x.test/a.png"/><feImage href="https://x.test/a.png"/>', 'x.test'],
    ['a paint from outside', '<rect width="1" fill="url(https://x.test/a.svg#b)" filter="url(https://x.test/a.svg#b)"/>', 'x.test'],
    ['a style that loads', '<style>rect { background: url(https://x.test/a) }</style>', 'x.test'],
    ['an import', '<style>@import "https://x.test/a.css";</style>', 'x.test'],
    ['an image set', '<style>rect { background: image-set("https://x.test/a" 1x) }</style>', 'x.test'],
    ['an escape', '<style>rect { background: \\75rl(https://x.test/a) }</style>', 'x.test'],
    ['a style on a shape', '<rect width="1" style="background: URL (https://x.test/a)"/>', 'x.test'],
    ['a stylesheet', '<link xmlns="http://www.w3.org/1999/xhtml" rel="stylesheet" href="https://x.test/a.css"/>', 'x.test'],
    ['a script address', '<a href="javascript:alert(1)"><rect width="1"/></a><a xlink:href=" java&#10;script:alert(1)"><rect width="1"/></a>', 'alert'],
  ])('leaves out %s', (_name, content, trace) => {
    const copy = copyOf(content + LINK);
    expect(copy).toContain('a.md');
    expect(copy).not.toContain(trace);
  });

  it('leaves out what it does not know, with what is in it', () => {
    for (const name of ['unknown', 'filter', 'metadata', 'title']) {
      const copy = createLinkCopy(svg(`<a href="a.md"><${name}><g><circle r="9"/></g></${name}><rect width="5"/></a>`), size)!;
      expect(copy.querySelector('circle'), name).toBeNull();
      expect(copy.querySelectorAll('a > rect')).toHaveLength(1);
    }
    expect(copyOf('<a href="a.md"><switch><foreignObject>x.test</foreignObject><text>T</text></switch></a>')).toMatch(/<switch><g><\/g><text>T/);
  });

  it('knows links and shapes by what they are, whatever their prefix', () => {
    const copy = createLinkCopy('<s:svg xmlns:s="http://www.w3.org/2000/svg" xmlns:l="http://www.w3.org/1999/xlink" viewBox="0 0 9 9">'
      + '<s:a l:href="a.md"><s:rect width="5"/></s:a><a href="no.md"/></s:svg>', size)!;
    expect([...copy.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['a.md']);
    expect(copy.querySelector('a > rect')).not.toBeNull();
  });

  it('keeps all that decides on shape, paint and place', () => {
    const copy = copyOf('<g transform="rotate(90)" transform-origin="9 9" clip-path="url(#c)" pointer-events="none"><a href="C:/a.md">'
      + '<path d="M0 0H9V9" fill="none" stroke="url(#g)" vector-effect="non-scaling-stroke"/><text xml:space="preserve" word-spacing="3">  A'
      + '<textPath href="#p" startOffset="5">B</textPath><textPath href="https://x.test/a#p">C</textPath></text></a></g>'
      + '<style media="print">a { display: none }</style><style>:root { font: 9px serif }</style>');
    for (const part of ['transform-origin="9 9"', 'clip-path="url(#c)"', 'pointer-events="none"', 'href="C:/a.md"', 'fill="none"',
      'stroke="url(#g)"', 'vector-effect', 'xml:space="preserve"', 'word-spacing', '>  A', '<textPath href="#p" startOffset="5">',
      'media="print"', '[data-svg-root] { font: 9px serif }', 'data-svg-root=""']) expect(copy).toContain(part);
    expect(copy).not.toContain('x.test');
  });

  it('does not reach the element around it', () => {
    expect(copyOf(`<style>:host { left: 9px } :HOST(.x), :host-context(a) { left: 9px }</style>${LINK}`)).not.toMatch(/:host/i);
  });

  it('keeps a style that uses a gradient of the SVG itself', () => {
    const copy = copyOf(`<style>.bg { fill: url(#g) } .off { display: none; fill: url( "#g" ) }</style>${LINK}`);
    expect(copy).toContain('display: none');
    expect(copyOf(`<style>.a { fill: url(#g)url(https://x.test/a) }</style>${LINK}`)).not.toContain('x.test');
    expect(copyOf(`<style>.a { fill: xurl(#g)url(https://x.test/a) }</style>${LINK}`)).not.toContain('x.test');
  });

  it('keeps a style that only draws, and a shape from the file itself', () => {
    const copy = copyOf(`<style>text { font-size: 9px }</style><defs><rect id="r" width="1"/></defs><a href="a.md"><use href="#r"/></a>`);
    expect(copy).toContain('font-size: 9px');
    expect(copy).toContain('href="#r"');
  });
});
