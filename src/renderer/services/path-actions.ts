/**
 * Copy a path, or show it in the file manager of the system (issue #35)
 */

import { getItemPaths } from '@shared/utils/file-paths';
import { useFoldersStore } from '../stores/folders';
import { useTabsStore } from '../stores/tabs';

const showMessage = (message: string, type: 'success' | 'error' | 'info') =>
  window.dispatchEvent(new CustomEvent('app:message', { detail: { message, type } }));

export const SHOW_IN_FILE_MANAGER = navigator.platform.startsWith('Win')
  ? 'Open in Windows Explorer'
  : 'Show in File Manager';

export async function copyPath(path: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(path);
    showMessage(`Copied: ${path}`, 'success');
  } catch (error) {
    showMessage(`Copy failed: ${error instanceof Error ? error.message : error}`, 'error');
  }
}

/** The file manager opens with the file or folder selected */
export async function showInFileManager(path: string): Promise<void> {
  const result = await window.exportApi?.revealExportedFile(path);
  if (!result?.success) showMessage(result?.error || 'The file could not be shown', 'error');
}

/** For the command and its shortcut. A diagram or a file of a connected repository is not on the computer */
export function showActiveFileInFileManager(): void {
  const { activeTabId, tabs } = useTabsStore.getState();
  const tab = activeTabId ? tabs.get(activeTabId) : undefined;
  if (!tab) return;
  const { absolute } = getItemPaths(tab.filePath, useFoldersStore.getState().folders, tab.folderId);
  if (absolute) void showInFileManager(absolute);
  else showMessage('This tab has no file on this computer', 'info');
}
