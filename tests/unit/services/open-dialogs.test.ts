import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createLocalFolder, findOpenFolder, pickFile, pickFolder, watchFolder } from '../../../src/renderer/services/open-dialogs';
import { useFoldersStore } from '../../../src/renderer/stores/folders';

const file = {
  openFolderDialog: vi.fn(),
  openFileDialog: vi.fn(),
  getFolderTree: vi.fn(),
  read: vi.fn(),
  watchFolder: vi.fn(),
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('window', { electronAPI: { file } });
  useFoldersStore.setState({ folders: [], activeFolderId: null });
  file.getFolderTree.mockResolvedValue({ success: true, tree: {} });
  file.watchFolder.mockResolvedValue({ success: true, watcherId: 'w' });
});

const closed = vi.fn();
const folders = () => useFoldersStore.getState().folders;

describe('pickFolder', () => {
  it('gives the chosen path, without adding the folder', async () => {
    file.openFolderDialog.mockResolvedValue({ success: true, folderPath: 'C:\\docs\\Guide' });
    expect(await pickFolder(closed)).toEqual({ status: 'picked', value: 'C:\\docs\\Guide' });
    expect(folders()).toEqual([]);
  });

  it('says that the dialog is closed before it checks the folder', async () => {
    file.openFolderDialog.mockResolvedValue({ success: true, folderPath: '/slow' });
    file.getFolderTree.mockImplementation(async () => {
      expect(closed).toHaveBeenCalledTimes(1);
      return { success: true, tree: {} };
    });
    expect(await pickFolder(closed)).toMatchObject({ status: 'picked' });
  });

  it('changes nothing when the dialog is cancelled', async () => {
    file.openFolderDialog.mockResolvedValue({ success: true, folderPath: undefined });
    expect(await pickFolder(closed)).toEqual({ status: 'cancelled' });
    expect(folders()).toEqual([]);
  });

  it('reports a folder that cannot be read, and does not add it', async () => {
    file.openFolderDialog.mockResolvedValue({ success: true, folderPath: '/gone' });
    file.getFolderTree.mockResolvedValue({ success: false, error: 'Folder not found' });
    expect(await pickFolder(closed)).toEqual({ status: 'failed', message: 'Cannot open the folder: Folder not found' });
    expect(folders()).toEqual([]);
  });

  it('reports a dialog that fails', async () => {
    file.openFolderDialog.mockResolvedValue({ success: false, error: 'no display' });
    expect(await pickFolder(closed)).toEqual({ status: 'failed', message: 'Cannot show the folder dialog: no display' });
  });
});

describe('pickFile', () => {
  it('reads the chosen file and watches the folder it is in', async () => {
    file.openFileDialog.mockResolvedValue({ success: true, filePaths: ['C:\\docs\\a.md'] });
    file.read.mockResolvedValue({ success: true, content: '' });
    expect(await pickFile(closed)).toEqual({ status: 'picked', value: { filePath: 'C:\\docs\\a.md', content: '' } });
    expect(file.watchFolder).toHaveBeenCalledWith(expect.objectContaining({ folderPath: 'C:\\docs' }));
  });

  it('reads nothing when the dialog is cancelled', async () => {
    file.openFileDialog.mockResolvedValue({ success: true, filePaths: [] });
    expect(await pickFile(closed)).toEqual({ status: 'cancelled' });
    expect(file.read).not.toHaveBeenCalled();
  });

  it('reports a file that cannot be read', async () => {
    file.openFileDialog.mockResolvedValue({ success: true, filePaths: ['/gone.md'] });
    file.read.mockResolvedValue({ success: false, error: 'ENOENT' });
    expect(await pickFile(closed)).toEqual({ status: 'failed', message: 'Cannot open the file: ENOENT' });
  });

  it('reports a call that throws', async () => {
    file.openFileDialog.mockRejectedValue(new Error('no handler'));
    expect(await pickFile(closed)).toEqual({ status: 'failed', message: 'Cannot open the file: no handler' });
  });
});

describe('watchFolder', () => {
  it('does not fail when a folder cannot be watched', async () => {
    file.watchFolder.mockRejectedValue(new Error('too many files'));
    await expect(watchFolder('/docs')).resolves.toBeUndefined();
  });
});

describe('findOpenFolder', () => {
  it('finds a folder whose path is written differently, and the store adds it once', () => {
    const open = createLocalFolder('c:/docs/Guide');
    expect(open).toMatchObject({ displayName: 'Guide', type: 'local' });
    expect(findOpenFolder('C:\\docs\\Guide')).toBeUndefined();

    useFoldersStore.getState().addFolder(open);
    expect(findOpenFolder('C:\\docs\\Guide')).toBe(open);
    expect(useFoldersStore.getState().addFolder({ ...open, id: 'other', path: 'C:\\docs\\Guide' })).toBe(open);
    expect(folders()).toHaveLength(1);
  });
});
