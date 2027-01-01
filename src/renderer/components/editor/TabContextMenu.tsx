/**
 * Tab Context Menu Component
 * Task: T063c
 *
 * Displays context menu for tabs with:
 * - Close
 * - Duplicate
 * - Move to New Window
 * - Copy the path, and show the file in the file manager (issue #35)
 */

import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { ItemPaths } from '@shared/utils/file-paths';
import { useMenuPosition } from '../../hooks/useMenuPosition';
import { PathMenuItems } from '../PathMenuItems';
import './TabContextMenu.css';

export interface TabContextMenuProps {
  /** Tab ID for this context menu */
  tabId: string;
  /** Issue #35: what can be copied and shown of the file of the tab */
  paths: ItemPaths;
  /** X position for menu */
  x: number;
  /** Y position for menu */
  y: number;
  /** Callback when close is clicked */
  onClose: (tabId: string) => void;
  /** Callback when duplicate is clicked */
  onDuplicate: (tabId: string) => void;
  /** Callback when move to new window is clicked */
  onMoveToNewWindow: (tabId: string) => void;
  /** Callback when reveal in sidebar is clicked */
  onRevealInSidebar?: (tabId: string) => void;
  /** Callback when menu should be hidden */
  onHide: () => void;
}

/**
 * T063c: Tab context menu with Close, Duplicate, Move to New Window (FR-013d)
 */
export const TabContextMenu: React.FC<TabContextMenuProps> = ({
  tabId,
  paths,
  x,
  y,
  onClose,
  onDuplicate,
  onMoveToNewWindow,
  onRevealInSidebar,
  onHide,
}) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const position = useMenuPosition(menuRef, x, y);

  // Close menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onHide();
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onHide();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [onHide]);

  const handleClose = () => {
    onClose(tabId);
    onHide();
  };

  const handleDuplicate = () => {
    onDuplicate(tabId);
    onHide();
  };

  const handleMoveToNewWindow = () => {
    onMoveToNewWindow(tabId);
    onHide();
  };

  const handleRevealInSidebar = () => {
    onRevealInSidebar?.(tabId);
    onHide();
  };

  // Over the whole page: inside the sidebar or the tab bar, the title bar would lie over it
  return createPortal(
    <div
      ref={menuRef}
      className="tab-context-menu"
      style={position}
      data-testid="tab-context-menu"
    >
      <button
        className="tab-context-menu__item"
        onClick={handleClose}
        data-testid="tab-context-menu-close"
      >
        <span className="tab-context-menu__icon">×</span>
        <span className="tab-context-menu__label">Close</span>
        <span className="tab-context-menu__shortcut">Ctrl+W</span>
      </button>

      <button
        className="tab-context-menu__item"
        onClick={handleDuplicate}
        data-testid="tab-context-menu-duplicate"
      >
        <span className="tab-context-menu__icon">📋</span>
        <span className="tab-context-menu__label">Duplicate</span>
      </button>

      <div className="tab-context-menu__divider" />

      {onRevealInSidebar && (
        <button
          type="button"
          className="tab-context-menu__item"
          onClick={handleRevealInSidebar}
          data-testid="tab-context-menu-reveal-in-sidebar"
        >
          <span className="tab-context-menu__icon">📍</span>
          <span className="tab-context-menu__label">Reveal in Sidebar</span>
        </button>
      )}

      <button
        className="tab-context-menu__item"
        onClick={handleMoveToNewWindow}
        data-testid="tab-context-menu-move-to-new-window"
      >
        <span className="tab-context-menu__icon">🗔</span>
        <span className="tab-context-menu__label">Move to New Window</span>
      </button>

      {(paths.relative || paths.absolute) && <div className="tab-context-menu__divider" />}
      <PathMenuItems paths={paths} menuClass="tab-context-menu" onHide={onHide} />
    </div>,
    document.body
  );
};

export default TabContextMenu;
