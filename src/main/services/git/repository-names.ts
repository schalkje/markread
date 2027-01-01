/**
 * Names of files in a repository that Windows reads as something else.
 */

import type { TreeNode } from '../../../shared/types/repository';

/**
 * Git allows a file with the name `\\server\share\a.md` or `C:\a.md`. Used as a path on Windows, that
 * is a file on another computer, or one of the reader, so MarkRead leaves such a file out.
 */
const isPlainName = (path: string): boolean => !/\\|^\/|^[a-z]:/i.test(path);

export function removeUnsafeNames(tree: TreeNode[]): TreeNode[] {
  return tree
    .filter((node) => isPlainName(node.path))
    .map((node) => (node.children ? { ...node, children: removeUnsafeNames(node.children) } : node));
}
