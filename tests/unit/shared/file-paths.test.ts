import { describe, expect, it } from 'vitest';
import { getItemPaths } from '@shared/utils/file-paths';

const docs = { id: 'docs', path: 'C:\\work\\docs', type: 'local' as const };
const nested = { id: 'nested', path: 'C:\\work\\docs\\guide', type: 'local' as const };
const repo = { id: 'repo', path: 'https://github.com/a/b', type: 'repository' as const };

describe('getItemPaths (issue #35)', () => {
  it('gives the path from the open folder with slashes, and the path as Windows writes it', () => {
    expect(getItemPaths('C:/work/docs/my guide\\a b.md', [docs], 'docs'))
      .toEqual({ relative: 'my guide/a b.md', absolute: 'C:\\work\\docs\\my guide\\a b.md' });
  });

  it('starts at the folder of the tab, and otherwise at the innermost folder that holds the file', () => {
    const file = 'c:\\Work\\docs\\guide\\a.md';
    expect(getItemPaths(file, [docs, nested], 'docs').relative).toBe('guide/a.md');
    expect(getItemPaths(file, [docs, nested], 'closed').relative).toBe('a.md');
  });

  it('has no relative path outside the open folders, also next to one with the same start', () => {
    expect(getItemPaths('C:\\work\\docs2\\a.md', [docs], 'docs')).toEqual({ absolute: 'C:\\work\\docs2\\a.md' });
    expect(getItemPaths('C:\\a.md', [], null)).toEqual({ absolute: 'C:\\a.md' });
  });

  it('works for a folder that is a whole drive, a network share, and other systems', () => {
    expect(getItemPaths('D:\\a\\b.md', [{ ...docs, path: 'D:\\' }], 'docs').relative).toBe('a/b.md');
    expect(getItemPaths('\\\\srv\\share\\x\\b.md', [{ ...docs, path: '\\\\srv\\share' }], 'docs'))
      .toEqual({ relative: 'x/b.md', absolute: '\\\\srv\\share\\x\\b.md' });
    expect(getItemPaths('/home/me/a.md', [{ ...docs, path: '/home/me' }], 'docs'))
      .toEqual({ relative: 'a.md', absolute: '/home/me/a.md' });
  });

  it('has only the relative path for a file of a repository', () => {
    expect(getItemPaths('guide/a.md', [repo], 'repo')).toEqual({ relative: 'guide/a.md' });
    expect(getItemPaths('/guide/a.md', [repo], 'repo')).toEqual({ relative: 'guide/a.md' });
    expect(getItemPaths('guide/a.md', [], 'closed')).toEqual({ relative: 'guide/a.md' });
  });

  it('knows a file from the computer in a tab of a repository', () => {
    const file = 'C:\\work\\docs\\a.md';
    expect(getItemPaths(file, [repo], 'repo')).toEqual({ absolute: file });
    expect(getItemPaths(file, [repo, docs], 'repo')).toEqual({ relative: 'a.md', absolute: file });
  });

  it('has nothing for a diagram, and the folder for the list of its files', () => {
    expect(getItemPaths('diagram://1/Flow', [docs], 'docs')).toEqual({});
    expect(getItemPaths('C:\\work\\docs\\guide/[Directory Index]', [docs], 'docs'))
      .toEqual({ relative: 'guide', absolute: 'C:\\work\\docs\\guide' });
    expect(getItemPaths('C:\\work\\docs/[Directory Index]', [docs], 'docs')).toEqual({ absolute: 'C:\\work\\docs' });
    expect(getItemPaths('C:\\work\\docs/[Folder Overview]', [docs], 'docs')).toEqual({ absolute: 'C:\\work\\docs' });
    expect(getItemPaths('D:/[Directory Index]', [docs], 'docs')).toEqual({ absolute: 'D:\\' });
  });
});
