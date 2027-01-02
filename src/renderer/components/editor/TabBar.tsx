/**
 * TabBar Component
 * Tasks: T060, T063a-T063f, T063m-T063o
 *
 * Displays open tabs with:
 * - Tab titles and close buttons
 * - Active tab highlighting
 * - Click to switch tabs
 * - Horizontal scroll with navigation buttons (T063a-T063b)
 * - Context menu (T063c)
 * - Visual folder distinction (T063e-T063f)
 * - Drag and drop reordering (T063m)
 */

import React, { useState, useRef, useEffect } from 'react';
import { useTabsStore } from '../../stores/tabs';
import { useFoldersStore } from '../../stores/folders';
import { findRevealFolderId } from '../../../shared/utils/reveal-path';
import { isSameFilePath } from '../../../shared/utils/link-fragments';
import { learnDifferentFiles } from '../../services/different-files';
import { getItemPaths } from '@shared/utils/file-paths';
import { TabContextMenu } from './TabContextMenu';
import type { Tab } from '@shared/types/entities';
import './TabBar.css';
import type { OutlineVisibility } from '../../hooks/useOutlineVisibility';

export interface TabBarProps {
  /** Callback when a tab is clicked */
  onTabClick?: (tabId: string) => void;
  /** Callback when a tab close button is clicked */
  onTabClose?: (tabId: string) => void;
  /** Callback when home tab is clicked */
  onHomeClick?: () => void;
  /** Whether the home view is currently active */
  isHomeActive?: boolean;
  /** Whether the outline shows, for its button (issue #81) */
  outline: OutlineVisibility;
}

/**
 * T060, T063a-T063f, T063m: Enhanced TabBar component
 */
export const TabBar: React.FC<TabBarProps> = ({ onTabClick, onTabClose, onHomeClick, isHomeActive, outline }) => {
  const tabs = useTabsStore((state) => state.getAllTabs());
  const activeTabId = useTabsStore((state) => state.activeTabId);
  const setActiveTab = useTabsStore((state) => state.setActiveTab);
  const removeTab = useTabsStore((state) => state.removeTab);
  const reorderTab = useTabsStore((state) => state.reorderTab);
  const duplicateTab = useTabsStore((state) => state.duplicateTab);
  const moveTabToNewWindow = useTabsStore((state) => state.moveTabToNewWindow);
  const setTabFolder = useTabsStore((state) => state.setTabFolder);
  const tabCount = useTabsStore((state) => state.getTabCount());
  const canAddTab = useTabsStore((state) => state.canAddTab());

  const activeFolderId = useFoldersStore((state) => state.activeFolderId);
  const folders = useFoldersStore((state) => state.folders);

  // T063a: Scroll detection state
  const [showLeftNav, setShowLeftNav] = useState(false);
  const [showRightNav, setShowRightNav] = useState(false);
  const tabsContainerRef = useRef<HTMLDivElement>(null);

  // T063c: Context menu state
  const [contextMenu, setContextMenu] = useState<{
    tabId: string;
    x: number;
    y: number;
  } | null>(null);

  // T063m: Drag and drop state
  const [draggedTabId, setDraggedTabId] = useState<string | null>(null);
  const [dragOverTabId, setDragOverTabId] = useState<string | null>(null);

  // T063a: Check if scroll navigation is needed
  const checkScrollNavigation = () => {
    const container = tabsContainerRef.current;
    if (!container) return;

    const hasOverflow = container.scrollWidth > container.clientWidth;
    setShowLeftNav(hasOverflow && container.scrollLeft > 0);
    setShowRightNav(
      hasOverflow && container.scrollLeft < container.scrollWidth - container.clientWidth - 1
    );
  };

  useEffect(() => {
    checkScrollNavigation();
    const container = tabsContainerRef.current;
    if (!container) return;

    container.addEventListener('scroll', checkScrollNavigation);
    window.addEventListener('resize', checkScrollNavigation);

    return () => {
      container.removeEventListener('scroll', checkScrollNavigation);
      window.removeEventListener('resize', checkScrollNavigation);
    };
  }, [tabs.length]); // Only re-check when number of tabs changes, not when tab content changes

  // T063b: Scroll navigation handlers
  const scrollLeft = () => {
    const container = tabsContainerRef.current;
    if (!container) return;
    container.scrollBy({ left: -200, behavior: 'smooth' });
  };

  const scrollRight = () => {
    const container = tabsContainerRef.current;
    if (!container) return;
    container.scrollBy({ left: 200, behavior: 'smooth' });
  };

  const handleTabClick = (tabId: string) => {
    setActiveTab(tabId);
    onTabClick?.(tabId);
  };

  const handleTabClose = (e: React.MouseEvent, tabId: string) => {
    e.stopPropagation();
    removeTab(tabId);
    onTabClose?.(tabId);
  };

  // Issue #35: what the menu can copy and show
  const menuTab = contextMenu && tabs.find((t) => t.id === contextMenu.tabId);
  const menuPaths = menuTab?.filePath ? getItemPaths(menuTab.filePath, folders, menuTab.folderId) : {};

  // T063c: Context menu handlers
  const handleTabContextMenu = (e: React.MouseEvent, tabId: string) => {
    e.preventDefault();
    setContextMenu({ tabId, x: e.clientX, y: e.clientY });
  };

  const handleContextMenuClose = (tabId: string) => {
    removeTab(tabId);
    setContextMenu(null);
  };

  const handleContextMenuDuplicate = (tabId: string) => {
    duplicateTab?.(tabId);
    setContextMenu(null);
  };

  const handleContextMenuMoveToNewWindow = async (tabId: string) => {
    // T163f: Move tab to new window
    const success = await moveTabToNewWindow(tabId);
    if (!success) {
      console.error('Failed to move tab to new window');
    }
    setContextMenu(null);
  };

  const handleContextMenuRevealInSidebar = async (tabId: string) => {
    setContextMenu(null);
    const filePath = tabs.find(t => t.id === tabId)?.filePath;
    if (filePath) await learnDifferentFiles(filePath);
    // The tab can be closed or moved in the meantime
    const openTabs = useTabsStore.getState().getAllTabs();
    const { folders } = useFoldersStore.getState();
    const tab = openTabs.find(t => t.id === tabId);
    if (tab && tab.filePath) {
      // Reveal the file in the open folder that holds it, which is not always the folder
      // of the tab (issue #37). Without one, only the tab is activated.
      const folderId = tab.folderId ? findRevealFolderId(folders, tab.folderId, tab.filePath) : null;
      let revealTabId = tabId;
      if (folderId && folderId !== tab.folderId) {
        const tabInFolder = openTabs.find((t) => t.folderId === folderId && isSameFilePath(t.filePath, tab.filePath));
        if (tabInFolder) {
          revealTabId = tabInFolder.id;
        } else {
          setTabFolder(tabId, folderId);
        }
      }

      // The sidebar shows the folder of the active tab, so activate the tab first
      handleTabClick(revealTabId);

      // Dispatch event to reveal file in sidebar
      if (folderId) {
        window.dispatchEvent(new CustomEvent('reveal-in-sidebar', {
          detail: { filePath: tab.filePath, folderId }
        }));
      }
    }
  };

  // T063m: Drag and drop handlers
  const handleDragStart = (e: React.DragEvent, tabId: string) => {
    setDraggedTabId(tabId);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: React.DragEvent, tabId: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDragOverTabId(tabId);
  };

  const handleDragLeave = () => {
    setDragOverTabId(null);
  };

  const handleDrop = (e: React.DragEvent, targetTabId: string) => {
    e.preventDefault();
    if (draggedTabId && draggedTabId !== targetTabId) {
      const fromIndex = tabs.findIndex((t) => t.id === draggedTabId);
      const toIndex = tabs.findIndex((t) => t.id === targetTabId);
      if (fromIndex !== -1 && toIndex !== -1) {
        reorderTab?.(fromIndex, toIndex);
      }
    }
    setDraggedTabId(null);
    setDragOverTabId(null);
  };

  const handleDragEnd = () => {
    setDraggedTabId(null);
    setDragOverTabId(null);
  };

  const getTabTitle = (tab: Tab): string => {
    // Use tab.title if it exists (for directory listings and custom titles)
    if (tab.title) {
      return tab.title;
    }

    // Safety check for filePath
    if (!tab.filePath) {
      return 'Untitled';
    }

    // Handle directory index virtual paths
    if (tab.filePath.includes('[Directory Index]')) {
      // Extract the parent directory name
      const parts = tab.filePath.split(/[/\\]/);
      // Get the second-to-last part (the directory name before [Directory Index])
      const dirName = parts[parts.length - 2] || 'Directory';
      return `${dirName}/`;
    }

    // Extract filename from path and remove .md extension
    const fileName = tab.filePath.split(/[/\\]/).pop() || 'Untitled';
    return fileName.replace(/\.md$/i, '');
  };

  // T063e: Get folder color for visual distinction
  const getFolderColor = (folderId: string | null): string => {
    if (!folderId) return '#999';
    const folderIndex = folders.findIndex((f) => f.id === folderId);
    const colors = ['#0969da', '#1f883d', '#953800', '#8250df', '#d1242f'];
    return colors[folderIndex % colors.length] || '#999';
  };

  if (tabs.length === 0) {
    return (
      <div className="tab-bar tab-bar--empty" data-testid="tab-bar">
        <div className="tab-bar__empty-state">
          No tabs open. Open a file to get started.
        </div>
      </div>
    );
  }

  return (
    <div className="tab-bar" data-testid="tab-bar">
      {/* T063b: Left scroll button */}
      {showLeftNav && (
        <button
          className="tab-bar__nav tab-bar__nav--left"
          onClick={scrollLeft}
          aria-label="Scroll tabs left"
          data-testid="tab-nav-left"
        >
          ◀
        </button>
      )}

      <div className="tab-bar__tabs" ref={tabsContainerRef}>
        {/* Home tab - always visible when tabs exist */}
        <button
          className={`tab tab--home ${isHomeActive ? 'tab--active' : ''}`}
          onClick={() => onHomeClick?.()}
          aria-label="Home"
          title="Home"
          data-testid="tab-home"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
            <path d="M6.906.664a1.749 1.749 0 0 1 2.187 0l5.25 4.2c.415.332.657.835.657 1.367v7.019A1.75 1.75 0 0 1 13.25 15h-3.5a.75.75 0 0 1-.75-.75V9H7v5.25a.75.75 0 0 1-.75.75h-3.5A1.75 1.75 0 0 1 1 13.25V6.23c0-.531.242-1.034.657-1.366l5.25-4.2Zm1.25 1.171a.25.25 0 0 0-.312 0l-5.25 4.2a.25.25 0 0 0-.094.196v7.019c0 .138.112.25.25.25H5.5V8.25a.75.75 0 0 1 .75-.75h3.5a.75.75 0 0 1 .75.75v5.25h2.75a.25.25 0 0 0 .25-.25V6.23a.25.25 0 0 0-.094-.195Z" />
          </svg>
        </button>

        {tabs.map((tab, index) => {
          // T063f: Determine if tab is from active folder
          const isActiveFolder = tab.folderId === activeFolderId;
          const folderColor = getFolderColor(tab.folderId);

          return (
            <div
              key={tab.id}
              className={`tab ${tab.id === activeTabId ? 'tab--active' : ''} ${
                !isActiveFolder ? 'tab--inactive-folder' : ''
              } ${dragOverTabId === tab.id ? 'tab--drag-over' : ''}`}
              data-testid={`tab-${tab.id}`}
              onClick={() => handleTabClick(tab.id)}
              onContextMenu={(e) => handleTabContextMenu(e, tab.id)}
              draggable
              onDragStart={(e) => handleDragStart(e, tab.id)}
              onDragOver={(e) => handleDragOver(e, tab.id)}
              onDragLeave={handleDragLeave}
              onDrop={(e) => handleDrop(e, tab.id)}
              onDragEnd={handleDragEnd}
              title={tab.filePath}
              style={{
                '--folder-color': folderColor,
              } as React.CSSProperties}
            >
              {/* T063e: Folder indicator */}
              {tab.folderId && (
                <span
                  className="tab__folder-indicator"
                  style={{ backgroundColor: folderColor }}
                  title={folders.find((f) => f.id === tab.folderId)?.displayName}
                />
              )}

              {/* Diagram tab indicator */}
              {tab.filePath?.startsWith('diagram://') && (
                <span className="tab__diagram-icon" title="Mermaid diagram">
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
                    <path d="M2 2a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v1h2a2 2 0 0 1 2 2v1h1a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2v-1H5a2 2 0 0 1-2-2V9H2a2 2 0 0 1-2-2V2zm2-1a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1h2V5a2 2 0 0 1 2-2h1V2a1 1 0 0 0-1-1H4zm4 4a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1h2V8a2 2 0 0 1 2-2h1V5a1 1 0 0 0-1-1H8zm4 4a1 1 0 0 0-1 1v3a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1h-3z"/>
                  </svg>
                </span>
              )}

              {/* Direct file indicator */}
              {!tab.filePath?.startsWith('diagram://') && tab.isDirectFile && (
                <span className="tab__direct-file-icon" title="Direct file (not from folder)">
                  📄
                </span>
              )}

              <span className="tab__title">{getTabTitle(tab)}</span>

              {tab.isDirty && (
                <span className="tab__dirty-indicator" title="Modified">
                  ●
                </span>
              )}

              {/* Wrapper for overlapping close button and shortcut */}
              <div className="tab__actions">
                <button
                  type="button"
                  className="tab__close"
                  onClick={(e) => handleTabClose(e, tab.id)}
                  aria-label={`Close ${getTabTitle(tab)}`}
                  title="Close tab (Ctrl+W)"
                  data-testid="tab-close"
                >
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor">
                    <path d="M2.22 2.22a.75.75 0 0 1 1.06 0L6 4.94l2.72-2.72a.75.75 0 1 1 1.06 1.06L7.06 6l2.72 2.72a.75.75 0 1 1-1.06 1.06L6 7.06l-2.72 2.72a.75.75 0 0 1-1.06-1.06L4.94 6 2.22 3.28a.75.75 0 0 1 0-1.06z" />
                  </svg>
                </button>

                {index < 9 && (
                  <span className="tab__shortcut" title={`Ctrl+${index + 1}`}>
                    {index + 1}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* T063b: Right scroll button */}
      {showRightNav && (
        <button
          className="tab-bar__nav tab-bar__nav--right"
          onClick={scrollRight}
          aria-label="Scroll tabs right"
          data-testid="tab-nav-right"
        >
          ▶
        </button>
      )}

      {canAddTab.warning && (
        <div className="tab-bar__warning" title={canAddTab.warning}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
            <path d="M6.457 1.047c.659-1.234 2.427-1.234 3.086 0l6.082 11.378A1.75 1.75 0 0 1 14.082 15H1.918a1.75 1.75 0 0 1-1.543-2.575L6.457 1.047zM8 5a.75.75 0 0 1 .75.75v2.5a.75.75 0 0 1-1.5 0v-2.5A.75.75 0 0 1 8 5zm0 6a1 1 0 1 1 0-2 1 1 0 0 1 0 2z" />
          </svg>
          <span>{tabCount} tabs open</span>
        </div>
      )}

      {/* Stays clickable when there is no outline: the click says why */}
      <button
        type="button"
        className="tab-bar__outline"
        onClick={() => window.dispatchEvent(new CustomEvent('toggle-toc'))}
        aria-label="Outline"
        aria-pressed={outline.isVisible}
        aria-disabled={!!outline.unavailableReason}
        title={outline.unavailableReason ?? `${outline.isVisible ? 'Hide' : 'Show'} outline (Ctrl+Alt+O)`}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
          <path d="M2 3.5h.01M5 3.5h9M4.5 8h.01M7.5 8H14M4.5 12.5h.01M7.5 12.5H14" />
        </svg>
      </button>

      {/* T063c: Context menu */}
      {contextMenu && (
        <TabContextMenu
          tabId={contextMenu.tabId}
          paths={menuPaths}
          x={contextMenu.x}
          y={contextMenu.y}
          onClose={handleContextMenuClose}
          onDuplicate={handleContextMenuDuplicate}
          onMoveToNewWindow={handleContextMenuMoveToNewWindow}
          onRevealInSidebar={handleContextMenuRevealInSidebar}
          onHide={() => setContextMenu(null)}
        />
      )}
    </div>
  );
};

export default TabBar;
