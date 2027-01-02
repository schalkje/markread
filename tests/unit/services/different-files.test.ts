import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { learnDifferentFiles } from '../../../src/renderer/services/different-files';
import { createLocalFolder } from '../../../src/renderer/services/open-dialogs';
import { useFoldersStore } from '../../../src/renderer/stores/folders';
import { isSameFilePath } from '../../../src/shared/utils/link-fragments';

const areDifferent = vi.fn();
beforeEach(() => {
  areDifferent.mockReset().mockResolvedValue({ success: true, different: true });
  vi.stubGlobal('window', { electronAPI: { file: { areDifferent } } });
});
afterEach(() => {
  useFoldersStore.setState({ folders: [], activeFolderId: null });
  vi.unstubAllGlobals();
});

describe('learnDifferentFiles (issue #42)', () => {
  it('asks only about open paths that differ in nothing but case', async () => {
    await learnDifferentFiles('C:\\one\\README.md', ['C:/one/README.md', 'C:\\one\\other.md', null]);
    expect(areDifferent).not.toHaveBeenCalled();
  });

  it('remembers that two files are different', async () => {
    await learnDifferentFiles('C:\\two\\README.md', ['C:\\two\\Readme.md']);
    expect(isSameFilePath('C:\\two\\README.md', 'C:/two/Readme.md')).toBe(false);
  });

  it('asks about the open folder above a file', async () => {
    useFoldersStore.setState({ folders: [createLocalFolder('C:\\three\\Docs')] });
    await learnDifferentFiles('C:\\three\\docs\\a.md');
    expect(areDifferent).toHaveBeenCalledWith({ a: 'C:\\three\\docs', b: 'C:\\three\\Docs' });
    expect(isSameFilePath('C:\\three\\docs\\a.md', 'C:\\three\\Docs\\a.md')).toBe(false);
  });

  it('keeps taking them for the same when they are, or when asking fails', async () => {
    areDifferent.mockResolvedValueOnce({ success: true, different: false }).mockRejectedValueOnce(new Error('gone'));
    for (let i = 0; i < 2; i++) await learnDifferentFiles('C:\\four\\README.md', ['C:\\four\\Readme.md']);
    expect(areDifferent).toHaveBeenCalledTimes(2);
    expect(isSameFilePath('C:\\four\\README.md', 'C:\\four\\Readme.md')).toBe(true);
  });
});
