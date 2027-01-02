/**
 * Keeps files and folders apart whose names differ only in upper and lower case (issue #42).
 * `isSameFilePath` cannot look at the disk, so this has to be asked before a path is compared
 * with what is open.
 */

import { isSameFilePath, rememberDifferentFiles } from '@shared/utils/link-fragments';
import { useFoldersStore } from '../stores/folders';
import { useTabsStore } from '../stores/tabs';

const trimmed = (path: string) => path.replace(/[\\/]+$/, '');
const slashes = (path: string) => path.replace(/\\/g, '/');

/** Find out which open files and folders are another one than this path, also as a folder above it */
export async function learnDifferentFiles(filePath: string, others: (string | null | undefined)[] = []): Promise<void> {
  const open = [
    ...others,
    ...Array.from(useTabsStore.getState().tabs.values(), (tab) => tab.filePath),
    ...useFoldersStore.getState().folders.filter((folder) => folder.type === 'local').map((folder) => folder.path),
  ];
  const pairs = new Map<string, [string, string]>();
  for (const other of open) {
    if (!other) continue;
    const length = Math.min(trimmed(other).length, trimmed(filePath).length);
    const pair: [string, string] = [filePath.slice(0, length), other.slice(0, length)];
    if (slashes(pair[0]) !== slashes(pair[1]) && isSameFilePath(...pair)) pairs.set(pair.join('|'), pair);
  }
  await Promise.all([...pairs.values()].map(async ([a, b]) => {
    const result = await window.electronAPI?.file?.areDifferent?.({ a, b })?.catch(() => null);
    if (result?.different) rememberDifferentFiles(a, b);
  }));
}
