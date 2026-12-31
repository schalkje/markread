/**
 * Locate a file in a loaded file tree (issue #37, Reveal in Sidebar).
 */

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

function normalizeSeparators(path: string): string {
  return path.replace(/\\/g, '/');
}

/**
 * Find a file in the tree and the folders that must be expanded to show it.
 * Paths match regardless of their separators. Returns null when the file is
 * not in the tree, for example because its folder is excluded.
 */
export function findRevealTarget(tree: RevealTreeNode[], filePath: string): RevealTarget | null {
  const wanted = normalizeSeparators(filePath);

  const search = (nodes: RevealTreeNode[], parents: string[]): RevealTarget | null => {
    for (const node of nodes) {
      if (node.type === 'file') {
        if (normalizeSeparators(node.path) === wanted) return { path: node.path, parents };
      } else if (node.children && wanted.startsWith(`${normalizeSeparators(node.path)}/`)) {
        const found = search(node.children, [...parents, node.path]);
        if (found) return found;
      }
    }
    return null;
  };

  return search(tree, []);
}
