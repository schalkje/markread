/**
 * The hidden window an export makes its PDF from. Its page has documents that others
 * may have written, so it cannot load files of this computer or go to another page.
 */

import { BrowserWindow } from 'electron';
import type { ExportWarning } from '../../../shared/types/export';
import { FIND_MISSING_SCRIPT, toWarnings } from './export-content';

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

/** What does not show in the page; `documents` has the path of each section */
export async function findMissing(window: BrowserWindow, documents: string[]): Promise<ExportWarning[]> {
  const gone = new Promise<never>((_resolve, reject) => {
    window.webContents.once('render-process-gone', () => reject(new Error('The export page stopped working')));
  });
  return toWarnings(await Promise.race([window.webContents.executeJavaScript(FIND_MISSING_SCRIPT), gone]), documents);
}
