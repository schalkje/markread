/**
 * The addresses in the source of a Mermaid diagram (issue #36)
 *
 * Mermaid cleans an address before it draws the link. That also decodes it, so that
 * `C%23.md` becomes `C#.md`, and takes `\r` and `\n` out of a path such as `docs\readme.md`.
 */

import { sanitizeUrl } from '@braintree/sanitize-url'; // What Mermaid cleans addresses with

/** `&#35;` and the like: Mermaid decodes these for the author, so its address is the right one */
const HTML_ENTITY = /&(#\w+|newline|tab);/i;

/**
 * The address as the author wrote it, for each address that Mermaid changes. One that can stand
 * for several written addresses is left out.
 */
export function getWrittenAddresses(code: string): Map<string, string> {
  const written = new Map<string, Set<string>>();
  // In quotes, or after the @ in a sequence diagram: `link Alice: Name @ address`
  for (const match of code.matchAll(/"([^"\r\n]+)"|@[ \t]+(\S+)/g)) {
    const address = (match[1] ?? match[2]).trim();
    if (!address || HTML_ENTITY.test(address)) continue;
    const cleaned = sanitizeUrl(address);
    written.set(cleaned, (written.get(cleaned) ?? new Set()).add(address));
  }

  const result = new Map<string, string>();
  for (const [cleaned, addresses] of written) {
    const [address] = addresses;
    if (addresses.size === 1 && address !== cleaned) result.set(cleaned, address);
  }
  return result;
}
