/**
 * The paths of a file or folder that a context menu offers (issue #35)
 */

import { findRevealFolderId, type RevealFolder } from './reveal-path';

export interface ItemPaths {
  /** From the open folder that holds it, with `/` as in a link */
  relative?: string;
  /** As the system writes it. Only for what is on the computer */
  absolute?: string;
}

const DIRECTORY_LISTING = /[/\\]?\[Directory Index\]$/;
const isAbsolute = (path: string): boolean => /^([a-z]:)?[/\\]/i.test(path);

/**
 * What can be copied and shown of a path in the file tree or a tab. `folderId` is the open folder
 * it was found in; a tab can outlive that one.
 */
export function getItemPaths(itemPath: string, folders: RevealFolder[], folderId?: string | null): ItemPaths {
  if (itemPath.startsWith('diagram://')) return {};
  const path = itemPath.replace(DIRECTORY_LISTING, '');

  // A file of a connected repository has its path in there, and is not on the computer
  const own = folders.find((folder) => folder.id === folderId);
  if (own?.type === 'repository' || !isAbsolute(path)) {
    return path ? { relative: path.replace(/\\/g, '/').replace(/^\/+/, '') } : {};
  }

  const isWindows = /^([a-z]:|\\\\|\/\/)/i.test(path);
  const absolute = isWindows ? path.replace(/\//g, '\\') : path;
  const holder = folders.find((folder) => folder.id === findRevealFolderId(folders, folderId ?? '', path));
  if (!holder) return { absolute };
  const relative = path.slice(holder.path.replace(/[/\\]+$/, '').length).replace(/\\/g, '/').replace(/^\/+/, '');
  return { relative, absolute };
}
