/**
 * Choosing a folder or file to open (issue #32)
 *
 * The one place that shows the system dialog and reads or registers what was chosen. It does not
 * depend on which page is visible, so the menu, the shortcuts, Home and the folder switcher all
 * use it. Showing the document is left to the caller.
 */

import type { Folder } from '@shared/types/entities';
import { useFoldersStore } from '../stores/folders';

export type PickResult<T> =
  | { status: 'picked'; value: T }
  | { status: 'cancelled' }
  | { status: 'failed'; message: string };

export interface PickedFolder {
  folderId: string;
  folderPath: string;
  /** The folder was open before; it is only made the active one */
  wasOpen: boolean;
}

export interface PickedFile {
  filePath: string;
  content: string;
}

const CANCELLED = { status: 'cancelled' } as const;

function failed(what: string, reason: unknown): { status: 'failed'; message: string } {
  const detail = reason instanceof Error ? reason.message : reason;
  return { status: 'failed', message: detail ? `${what}: ${detail}` : what };
}

/** Watch a folder for changes. A folder that cannot be watched still opens. */
async function watchFolder(folderPath: string): Promise<void> {
  try {
    const result = await window.electronAPI.file.watchFolder({
      folderPath,
      filePatterns: ['*.md', '*.markdown', '**/*.md', '**/*.markdown'],
      ignorePatterns: ['**/node_modules/**', '**/.git/**'],
      debounceMs: 300,
    });
    if (!result?.success) {
      console.error('[open-dialogs] Cannot watch folder:', folderPath, result?.error);
    }
  } catch (err) {
    console.error('[open-dialogs] Cannot watch folder:', folderPath, err);
  }
}

function createLocalFolder(folderPath: string): Folder {
  const now = Date.now();
  return {
    id: `folder-${now}`,
    path: folderPath,
    displayName: folderPath.split(/[\\/]/).filter(Boolean).pop() || folderPath,
    type: 'local',
    fileTreeState: {
      expandedDirectories: new Set<string>(),
      scrollPosition: 0,
      selectedPath: null,
    },
    activeFolderId: null,
    tabCollection: [],
    activeTabId: null,
    recentFiles: [],
    splitLayout: {
      rootPane: {
        id: 'pane-root',
        tabs: [],
        activeTabId: null,
        orientation: 'vertical',
        sizeRatio: 1.0,
        splitChildren: null,
      },
      layoutType: 'single',
    },
    createdAt: now,
    lastAccessedAt: now,
  };
}

/** Let the user choose a folder, and make it the active one */
export async function pickFolder(): Promise<PickResult<PickedFolder>> {
  try {
    const dialog = await window.electronAPI.file.openFolderDialog({});
    if (!dialog?.success) return failed('Cannot show the folder dialog', dialog?.error);

    const folderPath: string | undefined = dialog.folderPath;
    if (!folderPath) return CANCELLED;

    // Check first, so that a folder that cannot be read is not added
    const tree = await window.electronAPI.file.getFolderTree({ folderPath, includeHidden: false, maxDepth: 1 });
    if (!tree?.success) return failed('Cannot open the folder', tree?.error);

    const newFolder = createLocalFolder(folderPath);
    const folder = useFoldersStore.getState().addFolder(newFolder);
    const wasOpen = folder !== newFolder;
    if (!wasOpen) void watchFolder(folderPath);

    return { status: 'picked', value: { folderId: folder.id, folderPath, wasOpen } };
  } catch (err) {
    return failed('Cannot open the folder', err);
  }
}

/** Let the user choose a markdown file, and read it */
export async function pickFile(): Promise<PickResult<PickedFile>> {
  try {
    const dialog = await window.electronAPI.file.openFileDialog({
      filters: [{ name: 'Markdown Files', extensions: ['md', 'markdown'] }],
      multiSelect: false,
    });
    if (!dialog?.success) return failed('Cannot show the file dialog', dialog?.error);

    const filePath: string | undefined = dialog.filePaths?.[0];
    if (!filePath) return CANCELLED;

    const file = await window.electronAPI.file.read({ filePath });
    if (!file?.success) return failed('Cannot open the file', file?.error);

    const parent = filePath.replace(/[\\/][^\\/]*$/, '');
    if (parent && parent !== filePath) void watchFolder(parent);

    return { status: 'picked', value: { filePath, content: file.content ?? '' } };
  } catch (err) {
    return failed('Cannot open the file', err);
  }
}
