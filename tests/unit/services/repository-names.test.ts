import { expect, it } from 'vitest';
import { removeUnsafeNames } from '../../../src/main/services/git/repository-names';
import type { TreeNode } from '../../../src/shared/types/repository';

const file = (path: string) => ({ path, type: 'file', size: 0, sha: '', isMarkdown: true }) as TreeNode;
const folder = (path: string, children: TreeNode[]) => ({ ...file(path), type: 'directory', children }) as TreeNode;

it('leaves out files of a repository that Windows reads as another path', () => {
  const tree = [
    file('README.md'),
    file('\\\\server\\share\\a.md'),
    file('//server/share/a.md'),
    file('C:\\a.md'),
    file('c:a.md'),
    folder('docs', [file('docs/a: b.md'), file('docs/..\\..\\a.md')]),
  ];
  expect(removeUnsafeNames(tree)).toEqual([file('README.md'), folder('docs', [file('docs/a: b.md')])]);
});
