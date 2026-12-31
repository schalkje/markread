/**
 * What the address of a link points to (issue #36)
 */

import { splitHrefFragment } from './link-fragments';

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

export function getLinkTarget(href: string): LinkTarget {
  const address = href.trim();
  const scheme = SCHEME.exec(address)?.[1].toLowerCase();

  if (scheme === 'http' || scheme === 'https') {
    try {
      return { kind: 'external', url: new URL(address).href };
    } catch {
      return { kind: 'unsupported' };
    }
  }
  if (scheme) return { kind: 'unsupported' };

  const { path, fragment } = splitHrefFragment(address);
  return path === '' ? { kind: 'heading', fragment } : { kind: 'file', path, fragment };
}
