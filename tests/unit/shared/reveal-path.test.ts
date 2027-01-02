import { describe, it, expect } from 'vitest';
import { findRevealFolderId, findRevealTarget, type RevealFolder, type RevealTreeNode } from '../../../src/shared/utils/reveal-path';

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

  it('ignores case for Windows paths only', () => {
    expect(findRevealTarget(windowsTree, 'c:\\Docs\\Guide\\A.md')).toEqual({
      path: 'C:\\docs\\guide\\a.md',
      parents: ['C:\\docs\\guide'],
    });
    const tree = [dir('/docs/guide', file('/docs/guide/a.md'))];
    expect(findRevealTarget(tree, '/docs/Guide/a.md')).toBeNull();
  });

  it('takes the file with exactly this name when a folder holds both (issue #42)', () => {
    const tree = [file('C:\\docs\\README.md'), file('C:\\docs\\Readme.md')];
    expect(findRevealTarget(tree, 'C:/docs/Readme.md')?.path).toBe('C:\\docs\\Readme.md');
  });

  it('returns null for a file that is not in the tree, an empty tree and a folder', () => {
    expect(findRevealTarget(windowsTree, 'C:\\docs\\node_modules\\x.md')).toBeNull();
    expect(findRevealTarget([], 'C:\\docs\\README.md')).toBeNull();
    expect(findRevealTarget(windowsTree, 'C:\\docs\\guide')).toBeNull();
  });
});

describe('findRevealFolderId', () => {
  const folders: RevealFolder[] = [
    { id: 'a', path: 'C:\\work\\A', type: 'local' },
    { id: 'b', path: 'C:\\work\\B', type: 'local' },
    { id: 'b-sub', path: 'C:\\work\\B\\sub', type: 'local' },
    { id: 'repo', path: 'https://example.com/repo', type: 'repository' },
  ];

  it('keeps the folder of the tab when the file is in it', () => {
    expect(findRevealFolderId(folders, 'b', 'C:\\work\\B\\sub\\x.md')).toBe('b');
  });

  it('finds the innermost open folder that holds the file', () => {
    expect(findRevealFolderId(folders, 'a', 'C:\\work\\B\\x.md')).toBe('b');
    expect(findRevealFolderId(folders, 'a', 'c:/work/b/Sub/x.md')).toBe('b-sub');
  });

  it('finds a folder for a tab whose own folder was closed', () => {
    expect(findRevealFolderId(folders, 'closed', 'C:\\work\\B\\x.md')).toBe('b');
  });

  it('keeps the repository of a repository tab', () => {
    expect(findRevealFolderId(folders, 'repo', 'docs/x.md')).toBe('repo');
  });

  it('gives null when no open folder holds the file', () => {
    expect(findRevealFolderId(folders, 'a', 'C:\\work\\B2\\x.md')).toBeNull();
    expect(findRevealFolderId(folders, 'closed', 'C:\\other\\x.md')).toBeNull();
  });
});
