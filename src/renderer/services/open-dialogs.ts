/**
 * Choosing a folder or file to open (issue #32)
 *
 * The one place that shows the system dialog and checks what was chosen. It does not depend on
 * which page is visible, so the menu, the shortcuts, Home and the folder switcher all use it.
 * Adding the folder and showing the document are left to the caller.
 */

import type { Folder } from '@shared/types/entities';
import { isSameFilePath } from '@shared/utils/link-fragments';
import { useFoldersStore } from '../stores/folders';

export type PickResult<T> =
  | { status: 'picked'; value: T }
  | { status: 'cancelled' }
  | { status: 'failed'; message: string };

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
export async function watchFolder(folderPath: string): Promise<void> {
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

/** The open local folder with this path, or undefined */
export function findOpenFolder(folderPath: string): Folder | undefined {
  return useFoldersStore.getState().folders
    .find((f) => f.type === 'local' && isSameFilePath(f.path, folderPath));
}

/** A new local folder, which the caller adds to the store */
export function createLocalFolder(folderPath: string): Folder {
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

/**
 * Let the user choose a folder that can be read, and give its path.
 * `onDialogClosed` is called before the folder is checked, which can take long.
 */
export async function pickFolder(onDialogClosed: () => void): Promise<PickResult<string>> {
  try {
    const dialog = await window.electronAPI.file.openFolderDialog({});
    onDialogClosed();
    if (!dialog?.success) return failed('Cannot show the folder dialog', dialog?.error);

    const folderPath: string | undefined = dialog.folderPath;
    if (!folderPath) return CANCELLED;

    const tree = await window.electronAPI.file.getFolderTree({ folderPath, includeHidden: false, maxDepth: 1 });
    if (!tree?.success) return failed('Cannot open the folder', tree?.error);

    return { status: 'picked', value: folderPath };
  } catch (err) {
    return failed('Cannot open the folder', err);
  }
}

/** Let the user choose a markdown file, and read it. `onDialogClosed` is called before reading. */
export async function pickFile(onDialogClosed: () => void): Promise<PickResult<PickedFile>> {
  try {
    const dialog = await window.electronAPI.file.openFileDialog({
      filters: [{ name: 'Markdown Files', extensions: ['md', 'markdown'] }],
      multiSelect: false,
    });
    onDialogClosed();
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
