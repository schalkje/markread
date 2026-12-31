/**
 * The hidden window an export makes its PDF from. Its page has documents that others
 * may have written, so it cannot load files of this computer or go to another page.
 */

import { BrowserWindow } from 'electron';
import type { ExportWarning } from '../../../shared/types/export';
import { FIND_MISSING_SCRIPT, toWarnings } from './export-content';

const crashes = new WeakMap<BrowserWindow, Promise<never>>();

export function createExportWindow(): BrowserWindow {
  const window = new BrowserWindow({
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      offscreen: true,
      webSecurity: true, // Images are inlined as base64 data: URIs (see embedImages)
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
 * The policy for the head of the page: images as data or from https, and only the
 * scripts with this nonce, or none.
 */
export function pagePolicy(nonce?: string): string {
  const scripts = nonce ? `'nonce-${nonce}'` : "'none'";
  return `<meta http-equiv="Content-Security-Policy" content="img-src data: https:; script-src ${scripts}">`;
}

/**
 * Wait for something the page does, and fail when the page crashes, also when it did
 * before. Without this the export would wait forever: a crashed page never answers.
 */
export function whilePageLives<T>(window: BrowserWindow, work: Promise<T>): Promise<T> {
  return Promise.race([work, crashes.get(window)!]);
}

/** What does not show in the page; `documents` has the path of each section */
export async function findMissing(window: BrowserWindow, documents: string[]): Promise<ExportWarning[]> {
  return toWarnings(await whilePageLives(window, window.webContents.executeJavaScript(FIND_MISSING_SCRIPT)), documents);
}
