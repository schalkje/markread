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
    let placed = '';
    const place = () => {
      const box = boxOf(image);
      const area = container.getBoundingClientRect();
      const css = `left: ${box.left - area.left - container.clientLeft + container.scrollLeft}px; `
        + `top: ${box.top - area.top - container.clientTop + container.scrollTop}px; `
        + `width: ${box.width}px; height: ${box.height}px;`;
      if (css !== placed) overlay.style.cssText = placed = css;
      overlay.classList.toggle('image-overlay--narrow', box.width < 220);
      // Not over the links of an SVG when there is room beside it, and always in sight
      const isAbove = hasLinks && box.top - area.top >= BAR_HEIGHT;
      const isBelow = hasLinks && !isAbove && area.bottom - box.top - box.height >= BAR_HEIGHT;
      overlay.classList.toggle('image-overlay--above', isAbove);
      overlay.classList.toggle('image-overlay--below', isBelow);
      if (bar) {
        const beside = isAbove || isBelow;
        const areaRight = area.left + container.clientLeft + container.clientWidth;
        bar.style.top = beside ? '' : `${Math.max(0, area.top - box.top) + 8}px`;
        bar.style.right = box.width < 220 ? '' : `${Math.max(0, box.left + box.width - areaRight) + (beside ? 0 : 8)}px`;
      }
      if (!image.isConnected) hide();
      else frame = requestAnimationFrame(place);
    };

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
    getCopy(image, src).then((copy) => {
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
    } else if (image && image.complete && image.naturalWidth > 0 && !image.dataset.missing) {
      show(image);
    } else {
      hideSoon();
    }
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
  container.addEventListener('mouseleave', hideSoon);
  return () => {
    container.removeEventListener('load', handleLoad, true);
    window.removeEventListener('image:refresh', refresh);
    container.removeEventListener('mousemove', handleMouseMove);
    container.removeEventListener('mouseleave', hideSoon);
    hide();
  };
}
