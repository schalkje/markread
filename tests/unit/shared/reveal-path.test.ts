import { describe, it, expect } from 'vitest';
import { findRevealTarget, type RevealTreeNode } from '../../../src/shared/utils/reveal-path';

const file = (path: string): RevealTreeNode => ({ path, type: 'file' });
const dir = (path: string, ...children: RevealTreeNode[]): RevealTreeNode => ({ path, type: 'directory', children });

const windowsTree = [
  file('C:\\docs\\README.md'),
  dir('C:\\docs\\guide', file('C:\\docs\\guide\\a.md')),
  dir(
    "C:\\docs\\guide it's",
    dir("C:\\docs\\guide it's\\deep folder", file("C:\\docs\\guide it's\\deep folder\\b.md"))
  ),
];

describe('findRevealTarget', () => {
  it('gives all parent folders of a nested file, outermost first', () => {
    expect(findRevealTarget(windowsTree, "C:\\docs\\guide it's\\deep folder\\b.md")).toEqual({
      path: "C:\\docs\\guide it's\\deep folder\\b.md",
      parents: ["C:\\docs\\guide it's", "C:\\docs\\guide it's\\deep folder"],
    });
  });

  it('gives no parents for a file at the top level', () => {
    expect(findRevealTarget(windowsTree, 'C:\\docs\\README.md')).toEqual({ path: 'C:\\docs\\README.md', parents: [] });
  });

  it('matches regardless of separators and returns the paths of the tree', () => {
    expect(findRevealTarget(windowsTree, 'C:/docs/guide/a.md')).toEqual({
      path: 'C:\\docs\\guide\\a.md',
      parents: ['C:\\docs\\guide'],
    });
  });

  it('works for the relative paths of a repository tree', () => {
    const tree = [dir('docs', dir('docs/api', file('docs/api/x.md')))];
    expect(findRevealTarget(tree, 'docs/api/x.md')).toEqual({ path: 'docs/api/x.md', parents: ['docs', 'docs/api'] });
  });

  it('returns null for a file that is not in the tree, an empty tree and a folder', () => {
    expect(findRevealTarget(windowsTree, 'C:\\docs\\node_modules\\x.md')).toBeNull();
    expect(findRevealTarget([], 'C:\\docs\\README.md')).toBeNull();
    expect(findRevealTarget(windowsTree, 'C:\\docs\\guide')).toBeNull();
  });
});
