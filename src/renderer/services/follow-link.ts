/**
 * Following the links of a document (issue #36)
 *
 * The one place that decides what a click on a link does, for the text of a document, for the
 * diagrams in it and for a diagram in its own tab. The window itself never follows a link: see
 * window-manager.ts.
 */

import { generateDirectoryListingMarkdown } from '@shared/utils/directory-listing';
import { isSvgFile } from '@shared/utils/images';
import { isSameFilePath } from '@shared/utils/link-fragments';
import { learnDifferentFiles } from './different-files';
import { decodeLinkPath, toMdFileUrl } from '@shared/utils/link-paths';
import { getLinkTarget } from '@shared/utils/link-target';
import { useSettingsStore } from '../stores/settings';
import { openImageInTab } from './image-actions';

/** Asks before an external link opens; ExternalLinkPrompt listens. The detail is `{ url }`. */
export const CONFIRM_EXTERNAL_LINK = 'external-link:confirm';

/** A press that moves the mouse further than this drags, and does not follow a link */
const DRAG_DISTANCE = 5;

export interface LinkSource {
  /** The document the link is in; relative addresses start from its folder */
  documentPath?: string;
  /** The file with the link when that is another one, such as an SVG: addresses start there */
  linkBase?: string;
  /** Title for the "Back to" link of a folder listing */
  documentTitle: () => string;
  /** Show a heading of the document itself, or its top for null */
  showHeading: (fragment: string | null) => void;
  /**
   * Open a document in the tab the link is in. Without it everything opens in a new tab, so that
   * what the tab shows stays open.
   */
  openDocument?: (filePath: string, fragment: string | null) => void;
  /** The open folder for new tabs; undefined is the active one */
  folderId?: string | null;
}

type Destination = 'here' | 'new-tab' | 'new-window';

/**
 * The link at this place in the page. Mermaid writes `xlink:href`, HTML `href`. For an address
 * that Mermaid changed, `data-written-href` has the one in the source of the diagram.
 */
function findLink(target: EventTarget | null): { href: string; newTab: boolean } | null {
  const element = target instanceof Element ? target.closest('a') : null;
  const href = (element instanceof SVGElement && element.getAttribute('data-written-href'))
    || (element?.getAttribute('href') ?? element?.getAttribute('xlink:href'));
  if (!element || !href) return null;
  // Class and state diagrams get `_blank` from Mermaid itself, so only a flowchart tells what the
  // author asked for
  const isWritten = !!element.closest('svg[aria-roledescription^="flowchart"]')
    || element.getRootNode() instanceof ShadowRoot; // An SVG image, see svg-links.ts
  return { href, newTab: isWritten && element.getAttribute('target') === '_blank' };
}

/** Open an external link in the browser, after a question unless the reader turned that off */
function openExternalLink(url: string): void {
  if (useSettingsStore.getState().settings.behavior.confirmExternalLinks) {
    window.dispatchEvent(new CustomEvent(CONFIRM_EXTERNAL_LINK, { detail: { url } }));
  } else {
    void openInBrowser(url);
  }
}

export async function openInBrowser(url: string): Promise<void> {
  try {
    const result = await window.electronAPI.shell.openExternal(url);
    if (!result?.success) console.error('Failed to open external link:', result?.error);
  } catch (err) {
    console.error('Failed to open external link:', err);
  }
}

async function showFolder(directoryPath: string, newTab: boolean, source: LinkSource): Promise<void> {
  const listing = await window.electronAPI.file.getDirectoryListing({ directoryPath });
  if (!listing?.success || !listing.items) return;

  // Links are relative to the folder being shown; destinations are percent-encoded so names
  // with spaces stay clickable (issue #23)
  const content = generateDirectoryListingMarkdown({
    dirName: directoryPath.split(/[/\\]/).pop() || 'Directory',
    items: listing.items.map((item: { name: string; title?: string; isDirectory?: boolean }) => ({
      name: item.name,
      title: item.title,
      isDirectory: !!item.isDirectory,
    })),
    backLinkTitle: source.documentTitle(),
  });

  // The name of a file that does not exist makes links in the listing start from the folder
  window.dispatchEvent(new CustomEvent('show-directory-listing', {
    detail: {
      directoryPath,
      content,
      virtualPath: `${directoryPath}/[Directory Index]`,
      newTab,
      folderId: source.folderId,
    },
  }));
}

export function openInNewTab(filePath: string, fragment: string | null, folderId?: string | null): void {
  window.dispatchEvent(new CustomEvent('open-file-in-new-tab', { detail: { filePath, fragment, folderId } }));
}

async function followLink(href: string, destination: Destination, source: LinkSource): Promise<void> {
  const basePath = source.linkBase ?? source.documentPath;
  const target = getLinkTarget(href, basePath);

  if (target.kind === 'heading') {
    // In an SVG this is a place in the SVG, not in the document
    if (!source.linkBase) source.showHeading(target.fragment);
    return;
  }
  if (target.kind === 'external') return openExternalLink(target.url);
  if (target.kind === 'unsupported') {
    console.warn('MarkRead does not open this kind of link:', href);
    return;
  }
  if (!basePath) return;

  // A slash at the end asks for the listing of the folder, also when it has a README
  const asFolder = target.path.endsWith('/') && target.path !== '/';
  const result = await window.electronAPI.file.resolvePath({
    basePath,
    relativePath: asFolder ? target.path.slice(0, -1) : target.path,
  });
  if (!result?.success || !result.absolutePath) {
    console.warn(`Failed to resolve link: ${href}`, result?.error);
    return;
  }

  const filePath: string = result.absolutePath;
  await learnDifferentFiles(filePath, [source.documentPath]);
  const newTab = destination === 'new-tab' || (destination === 'here' && !source.openDocument);
  if (result.isDirectory || asFolder) {
    // With a README in the folder, the path is that of the README
    const directoryPath = result.isDirectory ? filePath : filePath.split(/[/\\]/).slice(0, -1).join('\\');
    return showFolder(directoryPath, newTab || !source.openDocument, source);
  }

  // An SVG is a drawing, not a text: it gets the view of a diagram, beside the document (issue #34).
  // That view is a tab, also with Shift: a new window can only open a text.
  if (isSvgFile(filePath)) return openImageInTab(toMdFileUrl(filePath), source.folderId);

  if (destination === 'new-window') {
    window.dispatchEvent(new CustomEvent('open-file-in-new-window', {
      detail: { filePath, fragment: target.fragment },
    }));
  } else if (newTab) {
    openInNewTab(filePath, target.fragment, source.folderId);
  } else if (source.documentPath && isSameFilePath(filePath, source.documentPath)) {
    // Issue #29: a link to the page itself does not load it again
    source.showHeading(target.fragment);
  } else {
    source.openDocument?.(filePath, target.fragment);
  }
}

/**
 * Follow the links in this part of the page, and tell which one the mouse is over.
 * Gives the function that stops it.
 */
export function listenForLinks(
  container: HTMLElement | ShadowRoot,
  source: LinkSource,
  onHover: (address: string | null) => void
): () => void {
  // Null when the press was not seen, for example because the page was drawn again after it
  let pressedAt: { x: number; y: number } | null = null;
  let isShowing = false;

  const handleMouseOver = (event: Event) => {
    const e = event as MouseEvent;
    const link = findLink(e.target);
    // The path as people read it: markdown-it percent-encodes addresses
    if (!link) return;
    isShowing = true;
    onHover(decodeLinkPath(link.href));
  };
  const handleMouseOut = (event: Event) => {
    const e = event as MouseEvent;
    if (!findLink(e.target)) return;
    isShowing = false;
    onHover(null);
  };
  const handleMouseDown = (event: Event) => {
    const e = event as MouseEvent;
    pressedAt = { x: e.clientX, y: e.clientY };
  };
  // The middle button gives `auxclick`, and so does the right one
  const handleClick = (event: Event) => {
    const e = event as MouseEvent;
    const link = findLink(e.target);
    if (!link || e.button > 1) return;
    e.preventDefault();

    // `detail` is 0 for a click with the keyboard
    const dragged = pressedAt && e.detail > 0
      && Math.hypot(e.clientX - pressedAt.x, e.clientY - pressedAt.y) > DRAG_DISTANCE;
    pressedAt = null;
    if (dragged) return;

    const newTab = link.newTab || e.ctrlKey || e.metaKey || e.button === 1;
    const destination = e.shiftKey ? 'new-window' : newTab ? 'new-tab' : 'here';
    followLink(link.href, destination, source).catch((err) => {
      console.error(`Error following link: ${link.href}`, err);
    });
  };

  container.addEventListener('mouseover', handleMouseOver);
  container.addEventListener('mouseout', handleMouseOut);
  // Before a handler that stops the event, such as the one that drags a diagram
  container.addEventListener('mousedown', handleMouseDown, true);
  container.addEventListener('click', handleClick);
  container.addEventListener('auxclick', handleClick);

  return () => {
    container.removeEventListener('mouseover', handleMouseOver);
    container.removeEventListener('mouseout', handleMouseOut);
    container.removeEventListener('mousedown', handleMouseDown, true);
    container.removeEventListener('click', handleClick);
    container.removeEventListener('auxclick', handleClick);
    if (isShowing) onHover(null); // Not the address of a link elsewhere
  };
}
