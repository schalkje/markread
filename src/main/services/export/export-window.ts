/**
 * The hidden window an export makes its PDF from. Its page has documents that others
 * may have written, so it cannot load files of this computer or go to another page.
 */

import { createHash } from 'crypto';
import { BrowserWindow } from 'electron';
import type { ExportWarning } from '../../../shared/types/export';
import {
  addFileScript,
  FIND_MISSING_SCRIPT,
  ImageReader,
  listImagesScript,
  nextImagesScript,
  showImageScript,
  toWarnings,
  type ImageSource,
  type MissingItem,
  type PageImage,
} from './export-content';

const crashes = new WeakMap<BrowserWindow, Promise<never>>();

export function createExportWindow(): BrowserWindow {
  const window = new BrowserWindow({
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      offscreen: true,
      webSecurity: true, // The page gets the files of its images from loadExportPage
    },
  });
  // A script that runs in a page never ends when the page is replaced
  window.webContents.on('will-navigate', (event) => event.preventDefault());

  const crash = new Promise<never>((_resolve, reject) => {
    window.webContents.once('render-process-gone', () => reject(new Error('The export page stopped working.')));
  });
  crash.catch(() => { /* handled by whoever waits for the page */ });
  crashes.set(window, crash);
  return window;
}

/**
 * The policy for the head of the page: images as data, from https or given to the page, and only the
 * scripts with this nonce, or none. A document cannot change where the page finds them.
 */
export function pagePolicy(nonce?: string): string {
  const scripts = nonce ? `'nonce-${nonce}'` : "'none'";
  const policy = "default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data: blob: https:; "
    + `script-src ${scripts}; base-uri 'none'`;
  return `<meta http-equiv="Content-Security-Policy" content="${policy}">`;
}

/**
 * Wait for something the page does, and fail when the page crashes, also when it did
 * before. Without this the export would wait forever: a crashed page never answers.
 */
export function whilePageLives<T>(window: BrowserWindow, work: Promise<T>): Promise<T> {
  return Promise.race([work, crashes.get(window)!]);
}

/** Run a script in the page. The one of webContents itself waits until all images are loaded. */
export function runInPage<T>(window: BrowserWindow, script: string): Promise<T> {
  return whilePageLives(window, window.webContents.mainFrame.executeJavaScript(script) as Promise<T>);
}

/**
 * Load the page, and put the files of its images in it, which it may not load itself.
 * The browser says which images there are, so nothing has to read HTML the way it does.
 * Gives a function that does the same for the images that came in the page since, as Mermaid
 * may still be drawing, and says whether there were any.
 */
export async function loadExportPage(
  window: BrowserWindow,
  htmlPath: string,
  sourceOf: (document: number | null) => ImageSource,
  sectionMark = ''
): Promise<() => Promise<boolean>> {
  // Not until everything is loaded: an image on a slow site would hold up the export
  await whilePageLives(window, new Promise<void>((resolve, reject) => {
    window.webContents.once('dom-ready', () => resolve());
    window.loadFile(htmlPath).catch(reject);
  }));
  await runInPage(window, listImagesScript(sectionMark));
  const reader = new ImageReader();
  // A file that is used more than once is in the page, and in the PDF, once
  const files = new Map<string, number>();
  const giveFile = async (data: string | null): Promise<number | null> => {
    if (data === null) return null;
    const hash = createHash('sha256').update(data).digest('base64');
    if (!files.has(hash)) {
      await runInPage(window, addFileScript(data));
      files.set(hash, files.size);
    }
    return files.get(hash)!;
  };
  let done = 0;
  const embedImages = async () => {
    const before = done;
    let images: PageImage[];
    do {
      images = await runInPage<PageImage[]>(window, nextImagesScript(done));
      for (const { src, document, waits } of images) {
        const file = await giveFile(await reader.read(src, sourceOf(document)));
        if (file !== null || waits) await runInPage(window, showImageScript(done, file));
        done++;
      }
    } while (images.length > 0);
    return done > before;
  };
  await embedImages();
  return embedImages;
}

/** What does not show in the page; `documents` has the path of each section */
export async function findMissing(window: BrowserWindow, documents: string[]): Promise<ExportWarning[]> {
  return toWarnings(await runInPage<MissingItem[]>(window, FIND_MISSING_SCRIPT), documents);
}
