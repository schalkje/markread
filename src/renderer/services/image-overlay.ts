/**
 * The buttons on an image and the links in an SVG, while the mouse is over it (issue #34)
 *
 * They are in an element of their own, beside the document. So the document itself does not
 * change, and neither does what is exported or printed.
 */

import { hasRoomForButtons, pathOfMdFileUrl } from '@shared/utils/images';
import { createButtonBarHTML } from '../components/DiagramHoverButtons';
import type { LinkSource } from './follow-link';
import { copyImage, openImageInTab, readSvgText, saveImage } from './image-actions';
import { addLinkCopy, createLinkCopy } from './svg-links';

const SHOW_DELAY = 200;
const HIDE_DELAY = 500;

/** What the bar with buttons needs above an image */
const BAR_HEIGHT = 48;
/** An image that is less high is mostly covered by the bar */
const SMALL = 120;

/** An image that is not found or fails gets a drawing in its place, with this mark */
export const markAsMissing = (image: HTMLImageElement): void => { image.dataset.missing = 'true'; };

interface Box { left: number; top: number; width: number; height: number }

/** Where the picture itself is on the screen, without the border and padding of its element */
function boxOf(image: HTMLImageElement): Box {
  const outer = image.getBoundingClientRect();
  const scale = image.offsetWidth ? outer.width / image.offsetWidth : 1;
  const style = getComputedStyle(image);
  const px = (value: string) => (parseFloat(value) || 0) * scale;
  const left = px(style.borderLeftWidth) + px(style.paddingLeft);
  const top = px(style.borderTopWidth) + px(style.paddingTop);
  return {
    left: outer.left + left,
    top: outer.top + top,
    width: outer.width - left - px(style.borderRightWidth) - px(style.paddingRight),
    height: outer.height - top - px(style.borderBottomWidth) - px(style.paddingBottom),
  };
}

/** The boxes around an image that can hide a part of it, such as one that scrolls */
function boxesAround(image: HTMLElement, container: HTMLElement): HTMLElement[] {
  const boxes: HTMLElement[] = [];
  for (let element = image.parentElement; element && element !== container; element = element.parentElement) {
    const { display, overflowX, overflowY } = getComputedStyle(element);
    if (!/^(inline|contents)$/.test(display) && (overflowX !== 'visible' || overflowY !== 'visible')) boxes.push(element);
  }
  return boxes;
}

/** The part of the picture that the boxes around it show */
function visiblePart(box: Box, boxes: HTMLElement[]): Box {
  let { left, top } = box;
  let right = left + box.width;
  let bottom = top + box.height;
  for (const element of boxes) {
    const outer = element.getBoundingClientRect();
    const scale = element.offsetWidth ? outer.width / element.offsetWidth : 1;
    const innerLeft = outer.left + element.clientLeft * scale;
    const innerTop = outer.top + element.clientTop * scale;
    left = Math.max(left, innerLeft);
    top = Math.max(top, innerTop);
    right = Math.min(right, innerLeft + element.clientWidth * scale);
    bottom = Math.min(bottom, innerTop + element.clientHeight * scale);
  }
  return { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

/** Whether the document shows the image upright, and not turned or mirrored */
function isUpright(image: HTMLElement, container: HTMLElement): boolean {
  for (let element: HTMLElement | null = image; element && element !== container; element = element.parentElement) {
    const { transform, rotate, scale } = getComputedStyle(element);
    if (![rotate, scale].every((value) => !value || value === 'none')) return false;
    if (!transform || transform === 'none') continue;
    const { a, b, c, d, is2D } = new DOMMatrix(transform);
    if (!is2D || b !== 0 || c !== 0 || a <= 0 || d <= 0) return false;
  }
  return true;
}

// Read when an image loads, so that the links fit what it shows, also when the file changes after that
const copies = new WeakMap<HTMLImageElement, { src: string; text: Promise<string | null>; copy?: Promise<SVGSVGElement | null> }>();
const read = (image: HTMLImageElement) => {
  const src = image.currentSrc || image.src;
  const text = readSvgText(src);
  text.catch(() => undefined); // Shown when the links are needed
  const entry = { src, text };
  copies.set(image, entry);
  return entry;
};
const getCopy = (image: HTMLImageElement, src: string) => {
  const known = copies.get(image);
  const entry: NonNullable<typeof known> = known?.src === src ? known : read(image);
  // Made at the first use: a page can have many images that nobody looks at
  entry.copy ??= entry.text.then((text) => (text
    ? createLinkCopy(text, { width: image.naturalWidth, height: image.naturalHeight })
    : null));
  return entry.copy;
};

/** Listen in a part of the page that scrolls. Gives the function that stops it. */
export function listenForImages(
  container: HTMLElement,
  source: LinkSource,
  onHover: (address: string | null) => void,
  onDone: (action: string, error?: string) => void
): () => void {
  const handleLoad = (e: Event) => {
    if (e.target instanceof HTMLImageElement) read(e.target);
  };

  let current: { image: HTMLImageElement; overlay: HTMLElement; remove: () => void } | null = null;
  let hideTimer: ReturnType<typeof setTimeout> | undefined;

  const hide = () => {
    clearTimeout(hideTimer);
    hideTimer = undefined;
    current?.remove();
    current = null;
  };

  const show = (image: HTMLImageElement) => {
    hide();
    const overlay = document.createElement('div');
    overlay.className = 'image-overlay';
    container.append(overlay);

    const { paddingLeft, paddingRight, paddingTop, paddingBottom } = getComputedStyle(image);
    const shown = {
      width: image.clientWidth - (parseFloat(paddingLeft) || 0) - (parseFloat(paddingRight) || 0),
      height: image.clientHeight - (parseFloat(paddingTop) || 0) - (parseFloat(paddingBottom) || 0),
    };
    let bar: HTMLElement | null = null;
    if (hasRoomForButtons(shown.width, shown.height)) {
      overlay.insertAdjacentHTML('beforeend', createButtonBarHTML(false));
      bar = overlay.querySelector<HTMLElement>('.diagram-actions');
    }
    const showTimer = setTimeout(() => bar?.classList.add('diagram-actions--visible'), SHOW_DELAY);

    bar?.addEventListener('click', (e) => {
      const action = (e.target as Element).closest<HTMLElement>('[data-action]')?.dataset.action;
      const src = image.currentSrc || image.src;
      const run = async () => {
        if (action === 'copy-png') await copyImage(src, shown);
        else if (action === 'open-tab') openImageInTab(src, source.folderId);
        else if (action !== 'download' || !await saveImage(src, shown)) return;
        onDone(action === 'download' ? 'save-image' : action);
      };
      run().catch((err) => onDone(action ?? '', err instanceof Error ? err.message : 'Action failed'));
    });

    // The page can scroll, zoom or change under the mouse
    let frame = 0;
    let hasLinks = false;
    const inLink = !!image.closest('a[href]');
    let placed = '';
    const boxes = boxesAround(image, container);
    const place = () => {
      const picture = boxOf(image);
      const box = visiblePart(picture, boxes);
      const area = container.getBoundingClientRect();
      const css = `left: ${box.left - area.left - container.clientLeft + container.scrollLeft}px; `
        + `top: ${box.top - area.top - container.clientTop + container.scrollTop}px; `
        + `width: ${box.width}px; height: ${box.height}px; `
        // Where the whole picture is, for its links
        + `--picture-left: ${picture.left - box.left}px; --picture-top: ${picture.top - box.top}px; `
        + `--picture-width: ${picture.width}px; --picture-height: ${picture.height}px;`;
      if (css !== placed) overlay.style.cssText = placed = css;
      overlay.classList.toggle('image-overlay--narrow', box.width < 220);
      // Not over the links of an SVG when there is room beside it, and always in sight
      // Nor over a small image, or one in a link, where a click on a button would be a surprise
      const isBeside = hasLinks || inLink || box.height < SMALL;
      const isAbove = isBeside && box.top - area.top >= BAR_HEIGHT;
      const isBelow = isBeside && !isAbove && area.bottom - box.top - box.height >= BAR_HEIGHT;
      overlay.classList.toggle('image-overlay--above', isAbove);
      overlay.classList.toggle('image-overlay--below', isBelow);
      if (bar) {
        const beside = isAbove || isBelow;
        const areaRight = area.left + container.clientLeft + container.clientWidth;
        bar.style.top = beside ? '' : `${Math.max(0, area.top - box.top) + 8}px`;
        // From the left of a narrow image, but not past the right edge of the page
        bar.style.left = box.width < 220 ? `${Math.min(0, areaRight - box.left - bar.offsetWidth - 4)}px` : '';
        bar.style.right = box.width < 220 ? '' : `${Math.max(0, box.left + box.width - areaRight) + (beside ? 0 : 8)}px`;
      }
      if (!image.isConnected) hide();
      else frame = requestAnimationFrame(place);
    };

    // The links are not inside the box that scrolls
    overlay.addEventListener('wheel', (e) => {
      if (e.ctrlKey) return;
      const size = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      const [x, y] = e.shiftKey && !e.deltaX ? [e.deltaY * size, 0] : [e.deltaX * size, e.deltaY * size];
      for (const element of boxes) {
        const before = [element.scrollLeft, element.scrollTop];
        element.scrollBy({ left: x, top: y, behavior: 'instant' });
        if (element.scrollLeft !== before[0] || element.scrollTop !== before[1]) {
          e.preventDefault();
          return;
        }
      }
    }, { passive: false });

    let removeLinks: (() => void) | undefined;
    const entry = {
      image,
      overlay,
      remove: () => {
        clearTimeout(showTimer);
        cancelAnimationFrame(frame);
        removeLinks?.();
        overlay.remove();
      },
    };
    current = entry;
    place();

    const src = image.currentSrc || image.src;
    // With another fit, the picture does not fill its element, and the links would not turn with it
    const isFilled = getComputedStyle(image).objectFit === 'fill' && isUpright(image, container);
    (isFilled ? getCopy(image, src) : Promise.resolve(null)).then((copy) => {
      if (copy && current === entry) {
        removeLinks = addLinkCopy(
          overlay, copy, { ...source, linkBase: pathOfMdFileUrl(src) ?? undefined }, onHover, image
        );
        hasLinks = true;
      }
    }).catch((err) => console.error('The links of an image could not be read:', err));
  };

  // Not `mouseover`: the image can finish loading while the mouse is on it
  const handleMouseMove = (e: MouseEvent) => {
    const target = e.target as Element;
    const image = target instanceof HTMLImageElement ? target : null;
    if (current && (image === current.image || current.overlay.contains(target))) {
      clearTimeout(hideTimer);
      hideTimer = undefined;
    } else if (e.buttons === 0 && image && image.complete && image.naturalWidth > 0 && !image.dataset.missing) {
      show(image);
    } else {
      hideSoon();
    }
  };
  // Text that is being selected must not run on into the buttons and links
  const handleMouseDown = (e: MouseEvent) => {
    if (current && e.target !== current.image && !current.overlay.contains(e.target as Element)) hide();
  };
  const hideSoon = () => {
    if (current && hideTimer === undefined) hideTimer = setTimeout(hide, HIDE_DELAY);
  };

  // A file can have changed: read the images again
  const refresh = () => {
    for (const image of container.querySelectorAll('img')) {
      copies.delete(image);
      if (pathOfMdFileUrl(image.src)) image.src = `${image.src}`;
    }
    hide();
  };

  container.addEventListener('load', handleLoad, true); // This event does not bubble
  for (const image of container.querySelectorAll('img')) {
    if (image.complete && !copies.has(image)) read(image);
  }
  window.addEventListener('image:refresh', refresh);
  container.addEventListener('mousemove', handleMouseMove);
  container.addEventListener('mousedown', handleMouseDown);
  container.addEventListener('mouseleave', hideSoon);
  return () => {
    container.removeEventListener('load', handleLoad, true);
    window.removeEventListener('image:refresh', refresh);
    container.removeEventListener('mousemove', handleMouseMove);
    container.removeEventListener('mousedown', handleMouseDown);
    container.removeEventListener('mouseleave', hideSoon);
    hide();
  };
}
