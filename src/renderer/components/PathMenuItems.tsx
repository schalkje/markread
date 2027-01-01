/**
 * The entries of a context menu for the path of a file or folder (issue #35)
 */

import React from 'react';
import type { ItemPaths } from '@shared/utils/file-paths';
import { copyPath, SHOW_IN_FILE_MANAGER, showInFileManager } from '../services/path-actions';

interface PathMenuItemsProps {
  paths: ItemPaths;
  /** The first part of the class names of the menu, which has its own styles */
  menuClass: string;
  onHide: () => void;
}

/** An entry that cannot work is left out; without any, nothing is shown */
export const PathMenuItems: React.FC<PathMenuItemsProps> = ({ paths: { relative, absolute }, menuClass, onHide }) => {
  const entries = [
    relative && { id: 'copy-relative-path', icon: '🔗', label: 'Copy Relative Path', run: () => copyPath(relative) },
    absolute && { id: 'copy-absolute-path', icon: '📋', label: 'Copy Absolute Path', run: () => copyPath(absolute) },
    absolute && { id: 'show-in-file-manager', icon: '🗂️', label: SHOW_IN_FILE_MANAGER, run: () => showInFileManager(absolute) },
  ];
  return (
    <>
      {entries.map((entry) => entry && (
        <button
          key={entry.id}
          type="button"
          className={`${menuClass}__item`}
          data-testid={`context-menu-${entry.id}`}
          onClick={() => {
            void entry.run();
            onHide();
          }}
        >
          <span className={`${menuClass}__icon`}>{entry.icon}</span>
          <span className={`${menuClass}__label`}>{entry.label}</span>
        </button>
      ))}
    </>
  );
};
