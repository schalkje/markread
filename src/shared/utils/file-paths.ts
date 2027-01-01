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

// The name that a tab gives to the page of a folder itself
const FOLDER_PAGE = /[/\\]?\[(Directory Index|Folder Overview)\]$/;
const WINDOWS_PATH = /^([a-z]:([/\\]|$)|\\\\|\/\/)/i;

/**
 * What can be copied and shown of a path in the file tree or a tab. `folderId` is the open folder
 * it was found in; a tab can outlive that one.
 */
export function getItemPaths(itemPath: string, folders: RevealFolder[], folderId?: string | null): ItemPaths {
  if (itemPath.startsWith('diagram://')) return {};
  const path = itemPath.replace(FOLDER_PAGE, '');

  // A file of a connected repository has its path in there, and is not on the computer. A tab of a
  // repository can hold a file from the computer too.
  const isWindows = WINDOWS_PATH.test(path);
  const inRepository = folders.some((folder) => folder.id === folderId && folder.type === 'repository');
  if (!isWindows && (inRepository || !path.startsWith('/'))) {
    return path ? { relative: path.replace(/\\/g, '/').replace(/^\/+/, '') } : {};
  }

  const absolute = isWindows ? path.replace(/\//g, '\\').replace(/^[a-z]:$/i, '$&\\') : path;
  const local = folders.filter((folder) => folder.type === 'local');
  const holder = local.find((folder) => folder.id === findRevealFolderId(local, folderId ?? '', path));
  if (!holder) return { absolute };
  const relative = path.slice(holder.path.replace(/[/\\]+$/, '').length).replace(/\\/g, '/').replace(/^\/+/, '');
  return { relative, absolute };
}
