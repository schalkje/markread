/**
 * The addresses in the source of a Mermaid diagram (issue #36)
 *
 * Mermaid cleans an address before it draws the link. That also decodes it, so that
 * `C%23.md` becomes `C#.md`, and takes `\r` and `\n` out of a path such as `docs\readme.md`.
 */

import { sanitizeUrl } from '@braintree/sanitize-url'; // What Mermaid cleans addresses with

/** `&#35;` and the like: Mermaid decodes these for the author, so its address is the right one */
const HTML_ENTITY = /&(#\w+|newline|tab);/i;

/** Every place in a diagram where an address can be. Other text, such as a label, does not count. */
const ADDRESSES = [
  // Flowchart, class, state and Gantt: `click A "address"`, `click A call show() href "address"`
  /(?:^|;)[ \t]*click[ \t]+[^\s"]+[ \t]+(?:(?:call\b.*?[ \t])?href[ \t]+)?"([^"\r\n]+)"/gm,
  // Class: `link A "address"`
  /(?:^|;)[ \t]*link[ \t]+[^\s"]+[ \t]+"([^"\r\n]+)"/gm,
  // Sequence: `link Alice: Name @ address`
  /(?:^|;)[ \t]*link[ \t]+[^:\r\n]+:[^@\r\n]*@[ \t]*(\S+)/gm,
  // C4: `Person(a, "Name", $link="address")`
  /\$link[ \t]*=[ \t]*"([^"\r\n]+)"/g,
];

/** Sequence: `links Alice: {"Name": "address"}` */
const LINKS = /(?:^|;)[ \t]*links[ \t]+[^:\r\n]+:[ \t]*(\{[^\r\n]*\})/gm;

function findAddresses(code: string): string[] {
  const found = ADDRESSES.flatMap((place) => [...code.matchAll(place)].map((match) => match[1]));
  for (const match of code.matchAll(LINKS)) {
    try {
      found.push(...Object.values(JSON.parse(match[1])).filter((value) => typeof value === 'string'));
    } catch {
      // Mermaid does not draw these links either
    }
  }
  return found.map((address) => address.trim());
}

/**
 * The address as the author wrote it, for each address that Mermaid changes. One that can stand
 * for several written addresses is left out.
 */
export function getWrittenAddresses(code: string): Map<string, string> {
  const written = new Map<string, Set<string>>();
  for (const address of findAddresses(code)) {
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
