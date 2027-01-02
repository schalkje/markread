/**
 * Whether two paths that differ only in upper and lower case are two things (issue #42).
 * On most Windows drives they never are. On a WSL share, or in a folder that Windows made
 * case-sensitive, a folder can hold both names.
 */

import { readdir } from 'fs/promises';
import * as path from 'path';
import { mayOpen } from './network-access';

/**
 * True when a folder on the way holds both names. Comparing the files themselves would follow
 * links, and not every network drive gives a file a number that stays the same.
 */
export async function areDifferentFiles(a: string, b: string): Promise<boolean> {
  const first = path.resolve(a);
  const second = path.resolve(b);
  if (first === second || first.toLowerCase() !== second.toLowerCase()) return first !== second;

  const { root } = path.parse(first);
  const names = first.slice(root.length).split(path.sep);
  const others = second.slice(root.length).split(path.sep);
  let folder = root;
  for (const [index, name] of names.entries()) {
    if (name !== others[index]) {
      if (!await mayOpen(folder)) return false;
      const entries = await readdir(folder).catch((): string[] => []);
      if (entries.includes(name) && entries.includes(others[index])) return true;
    }
    folder = path.join(folder, name);
  }
  return false;
}
