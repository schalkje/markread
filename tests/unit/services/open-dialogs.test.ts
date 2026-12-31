import { describe, it, expect, beforeEach, vi } from 'vitest';
import { pickFile, pickFolder } from '../../../src/renderer/services/open-dialogs';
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

const folders = () => useFoldersStore.getState().folders;

describe('pickFolder', () => {
  it('adds the chosen folder, makes it active and watches it', async () => {
    file.openFolderDialog.mockResolvedValue({ success: true, folderPath: 'C:\\docs\\Guide' });
    const result = await pickFolder();
    expect(folders()).toHaveLength(1);
    expect(folders()[0]).toMatchObject({ path: 'C:\\docs\\Guide', displayName: 'Guide', type: 'local' });
    expect(result).toEqual({
      status: 'picked',
      value: { folderId: folders()[0].id, folderPath: 'C:\\docs\\Guide', wasOpen: false },
    });
    expect(useFoldersStore.getState().activeFolderId).toBe(folders()[0].id);
    expect(file.watchFolder).toHaveBeenCalledTimes(1);
  });

  it('goes to a folder that is already open, without a second entry or watcher', async () => {
    file.openFolderDialog.mockResolvedValue({ success: true, folderPath: '/docs' });
    await pickFolder();
    const result = await pickFolder();
    expect(result).toMatchObject({ status: 'picked', value: { wasOpen: true, folderId: folders()[0].id } });
    expect(folders()).toHaveLength(1);
    expect(file.watchFolder).toHaveBeenCalledTimes(1);
  });

  it('changes nothing when the dialog is cancelled', async () => {
    file.openFolderDialog.mockResolvedValue({ success: true, folderPath: undefined });
    expect(await pickFolder()).toEqual({ status: 'cancelled' });
    expect(folders()).toEqual([]);
  });

  it('reports a folder that cannot be read, and does not add it', async () => {
    file.openFolderDialog.mockResolvedValue({ success: true, folderPath: '/gone' });
    file.getFolderTree.mockResolvedValue({ success: false, error: 'Folder not found' });
    expect(await pickFolder()).toEqual({ status: 'failed', message: 'Cannot open the folder: Folder not found' });
    expect(folders()).toEqual([]);
  });

  it('reports a dialog that fails', async () => {
    file.openFolderDialog.mockResolvedValue({ success: false, error: 'no display' });
    expect(await pickFolder()).toEqual({ status: 'failed', message: 'Cannot show the folder dialog: no display' });
  });

  it('opens a folder that cannot be watched', async () => {
    file.openFolderDialog.mockResolvedValue({ success: true, folderPath: '/docs' });
    file.watchFolder.mockRejectedValue(new Error('too many files'));
    expect(await pickFolder()).toMatchObject({ status: 'picked' });
  });
});

describe('pickFile', () => {
  it('reads the chosen file and watches the folder it is in', async () => {
    file.openFileDialog.mockResolvedValue({ success: true, filePaths: ['C:\\docs\\a.md'] });
    file.read.mockResolvedValue({ success: true, content: '' });
    expect(await pickFile()).toEqual({ status: 'picked', value: { filePath: 'C:\\docs\\a.md', content: '' } });
    expect(file.watchFolder).toHaveBeenCalledWith(expect.objectContaining({ folderPath: 'C:\\docs' }));
  });

  it('reads nothing when the dialog is cancelled', async () => {
    file.openFileDialog.mockResolvedValue({ success: true, filePaths: [] });
    expect(await pickFile()).toEqual({ status: 'cancelled' });
    expect(file.read).not.toHaveBeenCalled();
  });

  it('reports a file that cannot be read', async () => {
    file.openFileDialog.mockResolvedValue({ success: true, filePaths: ['/gone.md'] });
    file.read.mockResolvedValue({ success: false, error: 'ENOENT' });
    expect(await pickFile()).toEqual({ status: 'failed', message: 'Cannot open the file: ENOENT' });
  });

  it('reports a call that throws', async () => {
    file.openFileDialog.mockRejectedValue(new Error('no handler'));
    expect(await pickFile()).toEqual({ status: 'failed', message: 'Cannot open the file: no handler' });
  });
});
