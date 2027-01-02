/**
 * Locate a file in a loaded file tree (issue #37, Reveal in Sidebar).
 */

import { isSameFilePath } from './link-fragments';

/** The part of a file tree node that is needed to locate a file */
export interface RevealTreeNode {
  path: string;
  type: 'file' | 'directory';
  children?: RevealTreeNode[];
}

export interface RevealTarget {
  /** Path of the file, exactly as the tree has it */
  path: string;
  /** Paths of all folders above the file, exactly as the tree has them, outermost first */
  parents: string[];
}

/** The part of an open folder that is needed to find the folder of a file */
export interface RevealFolder {
  id: string;
  path: string;
  type: 'local' | 'repository';
}

/** Whether a file lies in a folder, at any depth. Compares like `isSameFilePath`. */
function isInFolder(filePath: string, folderPath: string): boolean {
  const folderLength = folderPath.replace(/[/\\]+$/, '').length;
  return /[/\\]/.test(filePath.charAt(folderLength)) &&
    isSameFilePath(filePath.slice(0, folderLength), folderPath.slice(0, folderLength));
}

/**
 * The open folder whose tree shows a file, or null when no open folder does.
 * The folder of the tab is only a preference: a tab opened through a link keeps the
 * folder the link was in, and a tab can outlive its folder. Otherwise it is the
 * innermost open local folder that holds the file.
 */
export function findRevealFolderId(folders: RevealFolder[], tabFolderId: string, filePath: string): string | null {
  const own = folders.find((f) => f.id === tabFolderId);
  if (own && (own.type === 'repository' || isInFolder(filePath, own.path))) return own.id;

  const holders = folders
    .filter((f) => f.type === 'local' && isInFolder(filePath, f.path))
    .sort((a, b) => b.path.length - a.path.length);
  return holders[0]?.id ?? null;
}

/**
 * Find a file in the tree and the folders that must be expanded to show it.
 * Paths match regardless of their separators, and for Windows paths regardless of
 * case, because a link may spell a name differently from the disk. A file with exactly
 * this name goes first, as a folder can hold both (issue #42). Returns null
 * when the file is not in the tree, for example because its folder is excluded.
 */
export function findRevealTarget(tree: RevealTreeNode[], filePath: string): RevealTarget | null {
  const slashes = (path: string) => path.replace(/\\/g, '/');
  const search = (nodes: RevealTreeNode[], parents: string[], exactly: boolean): RevealTarget | null => {
    for (const node of nodes) {
      if (node.type === 'file') {
        if (exactly ? slashes(node.path) === slashes(filePath) : isSameFilePath(node.path, filePath)) {
          return { path: node.path, parents };
        }
      } else if (node.children && isInFolder(filePath, node.path)) {
        const found = search(node.children, [...parents, node.path], exactly);
        if (found) return found;
      }
    }
    return null;
  };

  return search(tree, [], true) ?? search(tree, [], false);
}
