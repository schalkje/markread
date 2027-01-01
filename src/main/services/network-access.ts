/**
 * Which computers in the network a document may make MarkRead read from.
 *
 * Windows signs in to a computer when it opens a path on it. A document can name any path, for
 * example as the address of an image, so only computers that the reader opened something from
 * are read.
 */

import { fileURLToPath } from 'url';

const openedHosts = new Set<string>();

/**
 * The computer a complete path is on, or null for this one. `\\?\` and `\\.\` name devices:
 * of those only a drive is on this computer for certain.
 */
export function networkHostOf(filePath: string): string | null {
  const parts = filePath.replace(/\//g, '\\').match(/^\\\\+([^\\]*)\\*([^\\]*)\\*([^\\]*)/);
  if (!parts) return null;
  const [, host, second, third] = parts;
  if (host !== '?' && host !== '.') return host.toLowerCase();
  if (/^[a-z]:$/i.test(second)) return null;
  return (/^unc$/i.test(second) && third ? third : host).toLowerCase();
}

/** The reader opened this file or folder, so the documents there can use the files next to them */
export function rememberOpened(filePath: string): void {
  const host = networkHostOf(filePath);
  if (host && host !== '?' && host !== '.') openedHosts.add(host);
}

/** Ask this before touching a path that a document names; also looking whether it exists signs in */
export function mayRead(filePath: string, documentPath?: string): boolean {
  const host = networkHostOf(filePath);
  if (!host) return true;
  return openedHosts.has(host) || (host !== '?' && host !== '.' && !!documentPath && networkHostOf(documentPath) === host);
}

/** The same for a `file:` address that the window wants to load */
export function mayLoadFileUrl(url: string): boolean {
  try {
    const { host, pathname } = new URL(url);
    // Also with the slashes written as %2F or %5C, which fileURLToPath refuses
    if (!host && !/^\/*(%2f|%5c|\/|\\)/i.test(pathname.slice(1))) return true;
    return mayRead(host ? `\\\\${host}\\` : fileURLToPath(url));
  } catch {
    return false;
  }
}
