/**
 * What the address of a link points to (issue #36)
 */

import { splitHrefFragment } from './link-fragments';
import { decodeLinkPath } from './link-paths';

export type LinkTarget =
  /** A heading in the same document, or its top when `fragment` is null */
  | { kind: 'heading'; fragment: string | null }
  /** A web page, for the browser. `url` is the address as the browser gets it. */
  | { kind: 'external'; url: string }
  /** A file or folder; `path` is still percent-encoded, as written */
  | { kind: 'file'; path: string; fragment: string | null }
  /** Any other scheme, such as `mailto:` or `javascript:` */
  | { kind: 'unsupported' };

// One letter before the colon is a Windows drive
const SCHEME = /^([a-z][a-z0-9+.-]+):/i;

// The host in `//host/path`, also written with backslashes
const hostOf = (path: string): string | undefined => /^[\\/]{2}([^\\/]+)/.exec(path)?.[1].toLowerCase();

function external(address: string): LinkTarget {
  try {
    return { kind: 'external', url: new URL(address).href };
  } catch {
    return { kind: 'unsupported' };
  }
}

/** `documentPath` is the document the link is in */
export function getLinkTarget(href: string, documentPath?: string): LinkTarget {
  const address = href.trim();
  const scheme = SCHEME.exec(address)?.[1].toLowerCase();

  if (scheme === 'http' || scheme === 'https') return external(address);
  if (scheme) return { kind: 'unsupported' };

  const { path, fragment } = splitHrefFragment(address);

  // `//host/path` is a web address, as in a browser. Only for a document on that same computer
  // in the network it is a file.
  const host = hostOf(decodeLinkPath(path));
  if (host && host !== hostOf(documentPath ?? '')) {
    // `//./` and `//?/` name devices of Windows
    if (host === '.' || host === '?') return { kind: 'unsupported' };
    return external(address.replace(/^(?:%2f|%5c|[\\/]){2}/i, 'https://'));
  }

  return path === '' ? { kind: 'heading', fragment } : { kind: 'file', path, fragment };
}
