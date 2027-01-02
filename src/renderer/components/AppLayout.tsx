/**
 * AppLayout Component
 * Tasks: T016, T039
 *
 * Base layout with sidebar/content/toolbar structure
 * Integrates MarkdownViewer with tabs store
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useTabsStore } from '../stores/tabs';
import { useFoldersStore } from '../stores/folders';
import { createLocalFolder, findOpenFolder, pickFile, pickFolder, watchFolder, type PickResult } from '../services/open-dialogs';
import { useSettingsStore } from '../stores/settings';
import { recentsFavoritesService } from '../services/recents-favorites-service';
import { useRecentsFavorites } from '../hooks/useRecentsFavorites';
import { ItemType } from '@shared/types/recents-favorites';
import { MarkdownViewer } from './markdown/MarkdownViewer';
import { Home } from './Home';
import { FileTree, type RevealRequest } from './sidebar/FileTree';
import { HistoryPanel } from './sidebar/HistoryPanel';
import { FolderSwitcher } from './sidebar/FolderSwitcher';
import { TabBar } from './editor/TabBar';
import { Toast } from './common/Toast';
import { TitleBar } from './titlebar/TitleBar';
import { RepoConnectDialog } from './git/RepoConnectDialog';
import { useFileAutoReload, useFileWatcher } from '../hooks/useFileWatcher';
import type { Tab } from '@shared/types/entities';
import {
  registerHistoryShortcuts,
  unregisterHistoryShortcuts,
  registerTabShortcuts,
  unregisterTabShortcuts,
  registerContentZoomShortcuts,
  unregisterContentZoomShortcuts,
  registerGlobalZoomShortcuts,
  unregisterGlobalZoomShortcuts,
  registerFileShortcuts,
  unregisterFileShortcuts,
  registerHelpShortcuts,
  unregisterHelpShortcuts,
  registerSearchShortcuts,
  unregisterSearchShortcuts,
  registerRefreshShortcuts,
  unregisterRefreshShortcuts,
  registerOutlineShortcuts,
  unregisterOutlineShortcuts
} from '../services/keyboard-handler';
import { OutlinePanel } from './outline/OutlinePanel'; // Issue #25: outline side panel
import { useOutlineStore, OUTLINE_STACKED_MIN_HEIGHT } from '../stores/outline'; // Issue #25
import { useOutlineVisibility, type OutlineVisibility } from '../hooks/useOutlineVisibility';
import { ShortcutsReference } from './help/ShortcutsReference';
import { About } from './help/About';
import { SettingsWindow } from './settings/SettingsWindow';
import { ErrorDialog } from './ErrorDialog'; // T022: Import ErrorDialog
import { ConfirmDialog } from './common/ConfirmDialog'; // Confirmation for removing failed repos
import { ExternalLinkPrompt } from './common/ExternalLinkPrompt'; // Issue #36
import { ExportProgressDialog } from './ExportProgressDialog'; // T017: Import ExportProgressDialog
import { generateDirectoryListingMarkdown } from '@shared/utils/directory-listing'; // Issue #23
import { DiagramTabView } from './DiagramTabView'; // T039: Import DiagramTabView
import { CopyFormatPicker } from './CopyFormatPicker'; // T050: Import CopyFormatPicker
import { showActiveFileInFileManager } from '../services/path-actions';
import { CopyContextMenu } from './CopyContextMenu'; // T054: Import CopyContextMenu
import { useCopyShortcuts } from '../hooks/useCopyShortcuts'; // T051: Import useCopyShortcuts
import { getTextSelectionService } from '../services/TextSelectionService'; // T055: Import TextSelectionService
import { useExport } from '../hooks/useExport'; // T018: Import useExport hook
import { FindBar } from './search/FindBar'; // T008: Import FindBar component
import { SearchResults } from './search/SearchResults'; // T035: Import SearchResults component
import { useSearchStore } from '../stores/search'; // T009: Import search store
import {
  registerFileCommands,
  registerNavigationCommands,
  registerViewCommands,
  registerSearchCommands,
  registerApplicationCommands,
} from '../services/command-service';
import { ensureUniqueTabId, generateDirectFileTabId, generateFolderFileTabId, generateRepoFileTabId } from '../utils/tab-id';
import { findDefaultFile } from '@shared/constants/defaultFiles';
import { removeFromConnectionHistory } from '../utils/connection-history';
import type { Folder } from '@shared/types/entities';
import { isSameFilePath } from '@shared/utils/link-fragments';
import { learnDifferentFiles } from '../services/different-files';
import './AppLayout.css';

// T016: Base layout component with sidebar/content/toolbar structure
// T039: Integrated with Zustand tabs store
/**
 * The folder a new tab belongs to. A link in a diagram that has its own tab names the folder of
 * its document, which can be closed by now: then the file is opened on its own (issue #36).
 */
function folderForNewTab(folderId?: string | null): string | undefined {
  const { folders, activeFolderId } = useFoldersStore.getState();
  if (folderId === undefined) return activeFolderId || undefined;
  return folders.some((folder) => folder.id === folderId) ? folderId ?? undefined : undefined;
}

const AppLayout: React.FC = () => {
  const [showSidebar, setShowSidebar] = useState(true);
  const [currentFile, setCurrentFile] = useState<string | null>(null);
  const [currentContent, setCurrentContent] = useState<string>('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { tabs, activeTabId } = useTabsStore();
  const activeTab = activeTabId ? tabs.get(activeTabId) : null;
  const { folders, activeFolderId } = useFoldersStore();
  const folderExclusionPatterns = useSettingsStore((state) => state.settings.behavior.folderExclusionPatterns);
  const { addRecent, removeRecent, removeFavorite } = useRecentsFavorites();
  const [revealRequest, setRevealRequest] = useState<RevealRequest | null>(null); // File to reveal in sidebar
  const revealRequestIdRef = useRef(0);
  const handleRevealHandled = useCallback((requestId: number) => {
    setRevealRequest((current) => (current?.id === requestId ? null : current));
  }, []);

  // Sidebar view state: 'files', 'history', or 'search'
  const [sidebarView, setSidebarView] = useState<'files' | 'history' | 'search'>('files');

  // Issue #37: drop a reveal that is still waiting for its tree when the user moves on
  useEffect(() => {
    if (revealRequest && (
      activeTabId !== revealRequest.tabId ||
      activeFolderId !== revealRequest.folderId ||
      sidebarView !== 'files' ||
      !showSidebar
    )) {
      setRevealRequest(null);
    }
  }, [revealRequest, activeTabId, activeFolderId, sidebarView, showSidebar]);

  // Sidebar width state (resizable)
  const [sidebarWidth, setSidebarWidth] = useState(250);
  const minSidebarWidth = 150;
  const maxSidebarWidth = 600;

  // Home view state - tracks if home page is active
  const [showHome, setShowHome] = useState(false);

  // Issue #25: outline panel visibility (persisted) and docking side (setting)
  const outlinePosition = useSettingsStore((state) => state.settings.appearance.outlinePosition ?? 'right');
  const outlineRef = useRef<OutlineVisibility | null>(null); // For the shortcuts, which are registered once

  // Toast notification state
  type ToastMessage = { message: string; type: 'info' | 'warning' | 'error' | 'success' };
  const [toast, setShownToast] = useState<(ToastMessage & { id: number }) | null>(null);
  const lastToastIdRef = useRef(0);
  const failedFolderRef = useRef<string | null>(null); // The active folder, when it could not be opened
  // Each message has its own id, so one that fades out cannot take the next one with it (issue #32)
  const setToast = useCallback((message: ToastMessage) => {
    setShownToast({ ...message, id: ++lastToastIdRef.current });
  }, []);

  // Issue #35: a message from a service or a menu
  useEffect(() => {
    const handleMessage = (event: Event) => setToast((event as CustomEvent<ToastMessage>).detail);
    window.addEventListener('app:message', handleMessage);
    return () => window.removeEventListener('app:message', handleMessage);
  }, [setToast]);

  // Issue #32: the current open actions, for handlers that are registered once
  const openActionsRef = useRef({ openFile: async () => {}, openFolder: async () => {} });
  const isChoosingRef = useRef(false); // One system dialog at a time

  // Shortcuts reference state
  const [showShortcuts, setShowShortcuts] = useState(false);

  // About dialog state
  const [showAbout, setShowAbout] = useState(false);

  // Settings window state
  const [showSettings, setShowSettings] = useState(false);

  // Repository connect dialog state
  const [showRepoConnect, setShowRepoConnect] = useState(false);

  // Confirmation dialog state for removing failed repository branches
  const [repoRemoveConfirm, setRepoRemoveConfirm] = useState<{
    show: boolean;
    url: string;
    branch: string;
    displayName: string;
    errorMessage: string;
    folderId?: string;
  } | null>(null);

  // T009: Search bar visibility state
  const [isSearchBarVisible, setIsSearchBarVisible] = useState(false);

  // T043: Diagram tab data. The document and its folder are for the links in the diagram (issue #36).
  const diagramDataRef = useRef<Map<string, {
    svgContent: string; mermaidCode: string; imageSrc?: string; documentPath?: string; folderId?: string | null;
    isFitted?: boolean;
  }>>(new Map());
  // The address of the tab is diagram://<id>/<title>. A duplicate of the tab has the same one.
  const diagramOf = (filePath?: string | null) =>
    (filePath?.startsWith('diagram://') ? diagramDataRef.current.get(filePath.split('/')[2]) : undefined);

  // T055: Ref for the main content container (used by copy shortcuts)
  const mainContentRef = useRef<HTMLDivElement>(null);

  // T054: Context menu state for text selection copy
  const [showCopyContextMenu, setShowCopyContextMenu] = useState(false);
  const [contextMenuPosition, setContextMenuPosition] = useState({ x: 0, y: 0 });

  // T051-T053: Copy shortcuts hook
  const {
    showFormatPicker,
    pickerPosition,
    closeFormatPicker,
    copyAs,
  } = useCopyShortcuts({
    containerRef: mainContentRef,
    onCopySuccess: (format) => {
      const formatLabel = format === 'rich' ? 'Rich Text' : format === 'markdown' ? 'Markdown' : 'Plain Text';
      setToast({ message: `Copied as ${formatLabel}`, type: 'success' });
    },
    onCopyError: (error) => {
      setToast({ message: `Copy failed: ${error.message}`, type: 'error' });
    },
  });

  // T009: Access search store for find-in-page functionality
  const searchStore = useSearchStore();

  // T018: Export hook for PDF export with progress tracking
  const {
    showProgressDialog: showExportProgress,
    showErrorDialog: showExportError,
    currentError: exportError,
    progress: exportProgress,
    status: exportStatus,
    warnings: exportWarnings,
    exportCurrentPage,
    exportFolder,
    exportFile,
    cancelExport,
    dismissProgress: dismissExportProgress,
    dismissError: dismissExportError,
    retryExport,
    viewLogs: viewExportLogs,
    openExportedFile,
    revealExportedFile,
    destination: exportDestination,
  } = useExport();

  // Ref to track if content was manually set (to avoid double-loading)
  const contentLoadedManually = useRef(false);

  // Issue #68: Retry on the error screen. A file that failed to open from the sidebar or a search is
  // not the current one, so that is opened again; otherwise the current file is read again.
  const openAgainRef = useRef<(() => Promise<void>) | null>(null);
  const isOpeningAgainRef = useRef(false);
  const [readAttempt, setReadAttempt] = useState(0);

  // Ref to track which file is currently being loaded (prevents race conditions)
  const loadingFileRef = useRef<string | null>(null);

  // Ref to cache file content by filePath (prevents stale content from being passed to MarkdownViewer)
  const contentCacheRef = useRef<Map<string, string>>(new Map());

  // Stable zoom change handler (prevents wheel handler from re-registering constantly)
  const handleZoomChange = useCallback((newZoom: number) => {
    console.log('[AppLayout] handleZoomChange called:', { activeTabId, newZoom });
    if (activeTabId) {
      const { updateTabZoomLevel } = useTabsStore.getState();
      updateTabZoomLevel(activeTabId, newZoom);
    }
  }, [activeTabId]);

  // T011: Implement handleSearch callback for FindBar
  const handleSearch = useCallback((query: string, options: { caseSensitive: boolean; wholeWord: boolean; useRegex: boolean }) => {
    console.log('[AppLayout] handleSearch called:', { query, options, currentContent: currentContent?.length });

    if (!query || !currentContent) {
      return { currentIndex: 0, totalMatches: 0 };
    }

    try {
      let searchPattern: RegExp;

      if (options.useRegex) {
        // User provided regex pattern
        const flags = options.caseSensitive ? 'g' : 'gi';
        searchPattern = new RegExp(query, flags);
      } else {
        // Escape special regex characters for literal search
        const escapedQuery = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const pattern = options.wholeWord ? `\\b${escapedQuery}\\b` : escapedQuery;
        const flags = options.caseSensitive ? 'g' : 'gi';
        searchPattern = new RegExp(pattern, flags);
      }

      // Find all matches
      const matches = Array.from(currentContent.matchAll(searchPattern));

      console.log('[AppLayout] Search found matches:', matches.length);

      return {
        currentIndex: matches.length > 0 ? 0 : -1,
        totalMatches: matches.length
      };
    } catch (error) {
      console.error('[AppLayout] Search error:', error);
      return { currentIndex: 0, totalMatches: 0 };
    }
  }, [currentContent]);

  // T016: Handle find next match
  const handleFindNext = useCallback(() => {
    console.log('[AppLayout] handleFindNext called');
    const { findInPageCurrentIndex, findInPageTotalMatches } = searchStore;

    if (findInPageTotalMatches > 0) {
      const nextIndex = (findInPageCurrentIndex + 1) % findInPageTotalMatches;
      searchStore.setFindInPageResults(nextIndex, findInPageTotalMatches);
    }
  }, [searchStore]);

  // T016: Handle find previous match
  const handleFindPrevious = useCallback(() => {
    console.log('[AppLayout] handleFindPrevious called');
    const { findInPageCurrentIndex, findInPageTotalMatches } = searchStore;

    if (findInPageTotalMatches > 0) {
      const prevIndex = findInPageCurrentIndex === 0
        ? findInPageTotalMatches - 1
        : findInPageCurrentIndex - 1;
      searchStore.setFindInPageResults(prevIndex, findInPageTotalMatches);
    }
  }, [searchStore]);

  // T013: Handle closing FindBar
  const handleCloseFindBar = useCallback(() => {
    console.log('[AppLayout] handleCloseFindBar called');
    setIsSearchBarVisible(false);
    searchStore.clearFindInPage();
  }, [searchStore]);

  // T040: Handle multi-file search
  const handleSearchInFiles = useCallback(async (query: string) => {
    console.log('[AppLayout] handleSearchInFiles called:', query);

    if (!query.trim()) {
      return;
    }

    // Determine the folder or repository to search
    let folderPath: string | undefined;
    let repositoryId: string | undefined;
    let branch: string | undefined;
    let activeFolder: Folder | undefined;

    // Priority: active folder > tab's folder > direct file's folder
    if (activeFolderId) {
      activeFolder = folders.find(f => f.id === activeFolderId);
      folderPath = activeFolder?.path;
    } else if (activeTab && !activeTab.isDirectFile) {
      // Tab is from a folder
      const tabFolderId = activeTab.folderId;
      if (tabFolderId) {
        activeFolder = folders.find(f => f.id === tabFolderId);
        folderPath = activeFolder?.path;
      }
    } else if (currentFile) {
      // Direct file - use its parent directory
      const path = window.require('path');
      folderPath = path.dirname(currentFile);
    }

    if (!folderPath && !activeFolder) {
      setToast({
        message: 'No folder is open. Please open a folder to search files.',
        type: 'warning',
      });
      return;
    }

    // Check if this is a repository folder
    if (activeFolder?.type === 'repository') {
      repositoryId = activeFolder.repositoryId;
      branch = activeFolder.currentBranch;
      folderPath = undefined; // Clear folderPath for repository search
    }

    try {
      // T051, T052, T053, T056: Enhanced search with scope support
      const scope = searchStore.searchInFilesOptions.repositoryScope;
      let folderPaths: string[] | undefined;
      let folderScope: 'current' | 'allOpen' | 'allBranches' = 'current';

      // Determine search scope and collect folder paths
      if (scope === 'allRepos') {
        // T056: Search all open folders
        folderScope = 'allOpen';
        folderPaths = folders
          .filter(f => f.type === 'local' && f.path)
          .map(f => f.path!);

        if (folderPaths.length === 0) {
          setToast({
            message: 'No folders are open. Please open folders to search.',
            type: 'warning',
          });
          return;
        }

        console.log('[AppLayout] Multi-folder search across', folderPaths.length, 'folders');
      } else if (scope === 'allBranches') {
        // T053: Search all Git branches (worktrees)
        folderScope = 'allBranches';
        console.log('[AppLayout] Multi-branch search in', folderPath);
      } else {
        // Default: current folder
        folderScope = 'current';
      }

      // T041: Call IPC to start search (supports folder, repository, and multi-folder/branch)
      const response = await window.search.inFiles({
        query,
        folderPath,
        folderPaths,
        folderScope,
        repositoryId,
        branch,
        options: searchStore.searchInFilesOptions,
        maxResults: 1000,
      });

      if (!response.success) {
        console.error('[AppLayout] Search failed:', response.error);
        setToast({
          message: `Search failed: ${response.error}`,
          type: 'error',
        });
        return;
      }

      console.log('[AppLayout] Search started with ID:', response.searchId);

      // Initialize the search in the store
      searchStore.startSearch(response.searchId, query, 'inFiles');

      // Results will be updated via IPC events
    } catch (error: any) {
      console.error('[AppLayout] Search error:', error);
      setToast({
        message: `Search error: ${error.message}`,
        type: 'error',
      });
    }
  }, [activeFolderId, activeTab, currentFile, folders, searchStore, setToast]);

  // T042: Handle search cancellation
  const handleCancelSearch = useCallback(async () => {
    console.log('[AppLayout] handleCancelSearch called');

    const { activeSearch } = searchStore;
    if (!activeSearch || !activeSearch.isActive) {
      return;
    }

    try {
      await window.search.cancel(activeSearch.searchId);
      console.log('[AppLayout] Search cancelled');
    } catch (error: any) {
      console.error('[AppLayout] Cancel search error:', error);
    }
  }, [searchStore]);

  // T038: Handle search panel close
  const handleCloseSearchPanel = useCallback(() => {
    setSidebarView('files'); // Switch back to files view
    // Cancel search if active
    if (searchStore.activeSearch?.isActive) {
      handleCancelSearch();
    }
  }, [searchStore.activeSearch, handleCancelSearch]);

  // Handle sidebar resize
  const handleSidebarResize = useCallback((event: React.MouseEvent) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = sidebarWidth;

    const handleMouseMove = (e: MouseEvent) => {
      const deltaX = e.clientX - startX;
      const newWidth = Math.min(maxSidebarWidth, Math.max(minSidebarWidth, startWidth + deltaX));
      setSidebarWidth(newWidth);
    };

    const handleMouseUp = () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  }, [sidebarWidth, minSidebarWidth, maxSidebarWidth]);

  // Issue #25: resize the stacked outline (left position) by dragging the divider above it
  const handleOutlineDividerResize = useCallback((event: React.MouseEvent) => {
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = useOutlineStore.getState().sidebarOutlineHeight;
    const sidebarHeight = (event.currentTarget as HTMLElement).parentElement?.clientHeight ?? window.innerHeight;
    const maxHeight = Math.max(OUTLINE_STACKED_MIN_HEIGHT, sidebarHeight - 200);

    const handleMouseMove = (e: MouseEvent) => {
      const next = Math.min(maxHeight, Math.max(OUTLINE_STACKED_MIN_HEIGHT, startHeight - (e.clientY - startY)));
      useOutlineStore.getState().setSidebarOutlineHeight(next);
    };

    const handleMouseUp = () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  }, []);

  // T045, T046: Handle search result click with highlighting
  const handleSearchResultClick = useCallback(async (filePath: string, lineNumber: number, event: React.MouseEvent, folderInfo?: { repository?: string; branch?: string }) => {
    console.log('[AppLayout] Search result clicked:', filePath, lineNumber, 'ctrlKey:', event.ctrlKey || event.metaKey, 'folderInfo:', folderInfo);

    try {
      setError(null);
      setIsLoading(true);

      // Find the folder that contains this file
      const { folders: allFolders, setActiveFolder } = useFoldersStore.getState();
      let targetFolderId = activeFolderId;

      // Try to find the folder that contains this file
      const matchingFolder = allFolders.find(folder => {
        // Check if the file path starts with the folder path
        return filePath.startsWith(folder.path);
      });

      if (matchingFolder && matchingFolder.id !== activeFolderId) {
        // Switch to the folder that contains this file
        console.log('[AppLayout] Switching to folder:', matchingFolder.displayName, matchingFolder.id);
        setActiveFolder(matchingFolder.id);
        targetFolderId = matchingFolder.id;
      }

      // Read file content
      const response = await window.electronAPI.file.read({ filePath });

      if (!response.success) {
        throw new Error(response.error || 'Failed to read file');
      }

      const fileContent = response.content;
      setIsLoading(false);
      contentLoadedManually.current = true;

      // Get tab store state
      const { activeTabId: globalActiveTabId, tabs, addTab, setActiveTab, addHistoryEntry, updateTabZoomLevel } = useTabsStore.getState();

      // Find a tab that belongs to the target folder
      let activeTabId = globalActiveTabId;
      if (targetFolderId && targetFolderId !== activeFolderId) {
        // Look for tabs that belong to the target folder
        const folderTabs = Array.from(tabs.values()).filter(tab => tab.folderId === targetFolderId);

        if (folderTabs.length > 0) {
          // Use the first tab from the target folder
          activeTabId = folderTabs[0].id;
          setActiveTab(activeTabId);
          console.log('[AppLayout] Using existing tab from target folder:', activeTabId);
        } else {
          // No tabs for this folder, will create one below
          activeTabId = null;
          console.log('[AppLayout] No tabs found for target folder, will create new tab');
        }
      }

      // Check if Ctrl/Cmd is pressed for opening in new tab
      const openInNewTab = event.ctrlKey || event.metaKey;

      if (openInNewTab) {
        // Create a new tab for this file
        const fileName = filePath.split(/[/\\]/).pop() || 'Untitled';
        const newTabId = `search-result-${Date.now()}`;

        const newTab: Tab = {
          id: newTabId,
          filePath: filePath,
          title: fileName,
          folderId: targetFolderId || null,
          isDirectFile: !targetFolderId,
          scrollPosition: 0,
          scrollLeft: 0,
          zoomLevel: 100,
          searchState: null,
          modificationTimestamp: Date.now(),
          isDirty: false,
          renderCache: null,
          navigationHistory: [{
            filePath: filePath,
            scrollPosition: 0,
            scrollLeft: 0,
            zoomLevel: 100,
            timestamp: Date.now(),
          }],
          currentHistoryIndex: 0,
          forwardHistory: [],
          createdAt: Date.now(),
        };

        addTab(newTab);
        setActiveTab(newTabId);
        setShowHome(false);
        setCurrentFile(filePath);
        contentCacheRef.current.set(filePath, fileContent);
        setCurrentContent(fileContent);
      } else {
        // Navigate in current tab (or create one if none exists)
        if (!activeTabId) {
          // No active tab, create one
          const fileName = filePath.split(/[/\\]/).pop() || 'Untitled';
          const newTabId = `search-result-${Date.now()}`;

          const newTab: Tab = {
            id: newTabId,
            filePath: filePath,
            title: fileName,
            folderId: targetFolderId || null,
            isDirectFile: !targetFolderId,
            scrollPosition: 0,
            scrollLeft: 0,
            zoomLevel: 100,
            searchState: null,
            modificationTimestamp: Date.now(),
            isDirty: false,
            renderCache: null,
            navigationHistory: [{
              filePath: filePath,
              scrollPosition: 0,
              scrollLeft: 0,
              zoomLevel: 100,
              timestamp: Date.now(),
            }],
            currentHistoryIndex: 0,
            forwardHistory: [],
            createdAt: Date.now(),
          };

          addTab(newTab);
          setActiveTab(newTabId);
          setShowHome(false);
        } else {
          // Update existing tab
          const currentTab = tabs.get(activeTabId);

          if (currentTab && currentTab.filePath !== filePath) {
            // Save current file's state to history
            const viewer = document.querySelector('.markdown-viewer') as HTMLElement;
            const currentScrollTop = viewer?.scrollTop || currentTab.scrollPosition || 0;
            const currentScrollLeft = viewer?.scrollLeft || currentTab.scrollLeft || 0;
            addHistoryEntry(activeTabId, {
              filePath: currentTab.filePath,
              scrollPosition: currentScrollTop,
              scrollLeft: currentScrollLeft,
              zoomLevel: currentTab.zoomLevel || 100,
              timestamp: Date.now(),
            });

            // Add new file to history
            addHistoryEntry(activeTabId, {
              filePath: filePath,
              scrollPosition: 0,
              scrollLeft: 0,
              zoomLevel: 100,
              timestamp: Date.now(),
            });

            // Reset zoom for new file
            updateTabZoomLevel(activeTabId, 100);
          }

          // Get fresh tabs after history updates
          const { tabs: freshTabs } = useTabsStore.getState();
          const freshTab = freshTabs.get(activeTabId);

          // Update tab's file path and title
          if (freshTab) {
            const fileName = filePath.split(/[/\\]/).pop() || 'Untitled';
            const updatedTab: Tab = {
              ...freshTab,
              filePath: filePath,
              title: fileName,
              folderId: targetFolderId || freshTab.folderId,
              // Issue #29: a page opened fresh into the tab starts at the top-left
              ...(freshTab.filePath !== filePath ? { scrollPosition: 0, scrollLeft: 0, pendingFragment: null } : {}),
            };
            freshTabs.set(activeTabId, updatedTab);
            useTabsStore.setState({ tabs: new Map(freshTabs) });
          }
        }

        setCurrentFile(filePath);
        contentCacheRef.current.set(filePath, fileContent);
        setCurrentContent(fileContent);
      }

      // Activate FindBar with search query and highlighting
      const { activeSearch } = searchStore;
      if (activeSearch && activeSearch.query) {
        // Find the search result for this file
        const fileResult = activeSearch.results.find(r => r.filePath === filePath);
        let matchIndex = 0;

        if (fileResult) {
          // Find the index of the match with the clicked line number
          const matchIndexInFile = fileResult.matches.findIndex(m => m.lineNumber === lineNumber);
          if (matchIndexInFile >= 0) {
            matchIndex = matchIndexInFile;
          }
        }

        // Set all search state together after content is rendered
        // This prevents the effect from running with default currentIndex=0 before the correct index is set
        setTimeout(() => {
          // Set the search query in FindBar store
          searchStore.setFindInPageQuery(activeSearch.query);

          // Copy search options from multi-file search to in-page search
          searchStore.setFindInPageOptions({
            caseSensitive: searchStore.searchInFilesOptions.caseSensitive,
            wholeWord: searchStore.searchInFilesOptions.wholeWord,
            useRegex: searchStore.searchInFilesOptions.useRegex,
          });

          // Set the match index and total matches
          const totalMatches = fileResult?.matches.length || 0;
          searchStore.setFindInPageResults(matchIndex, totalMatches);

          // Open FindBar to show highlighting (after setting results)
          setIsSearchBarVisible(true);
        }, 100);
      }

    } catch (err: any) {
      console.error('Failed to open search result file:', err);
      openAgainRef.current = () => handleSearchResultClick(filePath, lineNumber, event, folderInfo);
      setError(err.message || 'Failed to open file');
      setIsLoading(false);
    }
  }, [searchStore, activeFolderId, setShowHome]);

  // Issue #25: outline panel wiring - persisted state, window events, keyboard shortcuts
  useEffect(() => {
    useOutlineStore.getState().initialize();
    // Settings were only loaded when the Settings window opened; the outline position and
    // depth (like every other persisted setting) have to apply at startup.
    useSettingsStore.getState().loadSettings();

    // A left-docked outline lives inside the sidebar, so showing it must also reveal the sidebar
    const showOutlinePanel = (): boolean => {
      const reason = outlineRef.current?.unavailableReason;
      if (reason) {
        setToast({ message: reason, type: 'info' });
        return false;
      }
      useOutlineStore.getState().setShowOutline(true);
      if ((useSettingsStore.getState().settings.appearance.outlinePosition ?? 'right') === 'left') {
        setShowSidebar(true);
      }
      return true;
    };
    const handleToggleOutline = () => {
      if (outlineRef.current?.isVisible) {
        useOutlineStore.getState().setShowOutline(false);
      } else {
        showOutlinePanel();
      }
    };
    const handleFocusOutlineFilter = () => {
      // Same gate as the command (hasActiveTab) and the View menu item
      if (!useTabsStore.getState().activeTabId) return;
      if (showOutlinePanel()) useOutlineStore.getState().requestFocusFilter();
    };
    const handleToggleOutlinePosition = () => {
      const { settings, updateAppearance, saveSettings } = useSettingsStore.getState();
      const next = (settings.appearance.outlinePosition ?? 'right') === 'right' ? 'left' : 'right';
      updateAppearance({ outlinePosition: next });
      saveSettings();
      if (next === 'left') {
        setShowSidebar(true); // the stacked outline lives inside the sidebar
      }
    };
    const handleToggleOutlineFollow = () => {
      useOutlineStore.getState().toggleFollowScroll();
    };
    // Alt+Left after an outline jump: same file, so only the scroll position changes
    const handleNavigateToHistoryForOutline = (event: Event) => {
      const entry = (event as CustomEvent).detail;
      const { scrollContainer, filePath } = useOutlineStore.getState();
      if (!entry || !scrollContainer || !filePath || entry.filePath !== filePath) return;
      scrollContainer.scrollTo({ top: entry.scrollPosition || 0, left: entry.scrollLeft || 0 });
    };

    window.addEventListener('toggle-toc', handleToggleOutline);
    window.addEventListener('outline:focus-filter', handleFocusOutlineFilter);
    window.addEventListener('outline:toggle-position', handleToggleOutlinePosition);
    window.addEventListener('outline:toggle-follow', handleToggleOutlineFollow);
    window.addEventListener('navigate-to-history', handleNavigateToHistoryForOutline);

    registerOutlineShortcuts({
      onToggleOutline: handleToggleOutline,
      onFocusOutlineFilter: handleFocusOutlineFilter,
    });

    return () => {
      window.removeEventListener('toggle-toc', handleToggleOutline);
      window.removeEventListener('outline:focus-filter', handleFocusOutlineFilter);
      window.removeEventListener('outline:toggle-position', handleToggleOutlinePosition);
      window.removeEventListener('outline:toggle-follow', handleToggleOutlineFollow);
      window.removeEventListener('navigate-to-history', handleNavigateToHistoryForOutline);
      unregisterOutlineShortcuts();
    };
  }, [setToast]);

  // Issue #25: forget per-tab outline collapse state once a tab is closed
  useEffect(() => {
    useOutlineStore.getState().pruneCollapsed(Array.from(tabs.keys()));
  }, [tabs]);

  // Listen for toggle-sidebar events from TitleBar
  useEffect(() => {
    const handleToggleSidebar = () => {
      setShowSidebar((prev) => !prev);
    };

    window.addEventListener('toggle-sidebar', handleToggleSidebar);
    return () => {
      window.removeEventListener('toggle-sidebar', handleToggleSidebar);
    };
  }, []);

  // Listen for show-history events from TitleBar
  useEffect(() => {
    const handleShowHistory = () => {
      setShowSidebar(true);
      setSidebarView('history');
    };

    window.addEventListener('show-history', handleShowHistory);
    return () => {
      window.removeEventListener('show-history', handleShowHistory);
    };
  }, []);

  // Handle repository branch already open event from FolderSwitcher
  useEffect(() => {
    const handleBranchAlreadyOpen = (event: CustomEvent) => {
      const { folderId, displayName } = event.detail;

      console.log('[AppLayout] Branch already open event received:', { folderId, displayName });

      // Find and activate the first tab for this folder
      const { tabs, setActiveTab } = useTabsStore.getState();
      const folderTabs = Array.from(tabs.values()).filter(tab => tab.folderId === folderId);

      if (folderTabs.length > 0) {
        // Activate the first tab
        setActiveTab(folderTabs[0].id);
        setCurrentFile(folderTabs[0].filePath);
        setShowHome(false);

        setToast({
          message: `${displayName} is already open. Switched to existing tab.`,
          type: 'info',
        });
      } else {
        // Folder exists but no tabs
        setToast({
          message: `${displayName} is already open. Folder activated.`,
          type: 'info',
        });
      }
    };

    window.addEventListener('repository:branch-already-open', handleBranchAlreadyOpen as EventListener);
    return () => {
      window.removeEventListener('repository:branch-already-open', handleBranchAlreadyOpen as EventListener);
    };
  }, [setCurrentFile, setShowHome, setToast]);

  // Handle repository branch opened event from FolderSwitcher
  useEffect(() => {
    const handleBranchOpened = async (event: CustomEvent<{ folderId: string; repositoryId: string; branchName: string }>) => {
      const { folderId, repositoryId, branchName } = event.detail;

      console.log('[AppLayout] Branch opened event received:', { folderId, repositoryId, branchName });

      // Get fresh folders from store (not stale from component state)
      const { folders: freshFolders } = useFoldersStore.getState();

      // Find the folder that was just created
      const folder = freshFolders.find(f => f.id === folderId);
      if (!folder || folder.type !== 'repository') {
        console.error('[AppLayout] Folder not found or not a repository:', folderId);
        console.error('[AppLayout] Available folders:', freshFolders.map(f => ({ id: f.id, type: f.type })));
        return;
      }

      console.log('[AppLayout] Found folder:', { id: folder.id, displayName: folder.displayName, currentBranch: folder.currentBranch });

      // Fetch the file tree and open the first markdown file
      try {
        console.log('[AppLayout] Fetching tree for new branch:', branchName);
        const treeResult = await window.git?.repo?.fetchTree({
          repositoryId: repositoryId,
          branch: branchName,
          markdownOnly: true,
        });

        console.log('[AppLayout] Tree fetch result:', {
          success: treeResult?.success,
          hasTree: !!treeResult?.data?.tree,
          treeLength: treeResult?.data?.tree?.length,
        });

        if (treeResult?.success && treeResult.data?.tree) {
          // Get default files settings for priority-based file opening
          const { settings } = useSettingsStore.getState();
          const defaultFilesToOpen = settings.behavior.defaultFilesToOpen;

          // Extract root-level markdown files from the tree
          // Root files are those without '/' in the path (at repository root)
          const rootFiles = treeResult.data.tree
            .filter((node: any) => node.type === ItemType.FILE && node.isMarkdown && !node.path.includes('/'))
            .map((node: any) => ({ name: node.path.split('/').pop() || node.path, path: node.path }));

          // Try to find a matching default file using priority list (case-insensitive)
          const matchedFilename = findDefaultFile(
            rootFiles.map((f: { name: string }) => f.name),
            defaultFilesToOpen
          );

          let firstFilePath: string | null = null;
          if (matchedFilename) {
            // Found a priority match in root
            const matchedFile = rootFiles.find(
              (f: { name: string; path: string }) => f.name.toLowerCase() === matchedFilename.toLowerCase()
            );
            firstFilePath = matchedFile?.path || null;
          }

          // Fallback: If no priority match, use BFS for first markdown file
          if (!firstFilePath) {
            const findFirstMarkdownFile = (nodes: any[]): string | null => {
              const queue = [...nodes];
              while (queue.length > 0) {
                const levelSize = queue.length;
                for (let i = 0; i < levelSize; i++) {
                  const node = queue.shift()!;
                  if (node.type === ItemType.FILE && node.isMarkdown) {
                    return node.path;
                  }
                  if (node.children) {
                    queue.push(...node.children);
                  }
                }
              }
              return null;
            };

            firstFilePath = findFirstMarkdownFile(treeResult.data.tree);
          }
          console.log('[AppLayout] First markdown file:', firstFilePath);

          if (firstFilePath) {
            // Fetch the first file's content
            const fileResult = await window.git?.repo?.fetchFile({
              repositoryId: repositoryId,
              filePath: firstFilePath,
              branch: branchName,
            });

            console.log('[AppLayout] File fetch result:', {
              success: fileResult?.success,
              hasData: !!fileResult?.data,
            });

            if (fileResult?.success && fileResult.data) {
              const { tabs, addTab, setActiveTab } = useTabsStore.getState();

              console.log('[AppLayout] Creating tab for new branch:', branchName);

              // Check ALL tabs for one matching this file in this repository folder context
              const existingTab = Array.from(tabs.values()).find(t =>
                t.filePath === firstFilePath && t.folderId === folderId
              );

              if (existingTab) {
                // Tab already exists, just set it as active
                setActiveTab(existingTab.id);
                console.log('[AppLayout] Reusing existing tab:', {
                  tabId: existingTab.id,
                  folderId: existingTab.folderId,
                  filePath: existingTab.filePath,
                });
              } else {
                // Generate deterministic tab ID for repo file
                const tabId = generateRepoFileTabId(repositoryId, branchName, firstFilePath);

                // Create a tab for this file
                const fileName = firstFilePath.split('/').pop() || 'Untitled';
                const newTab = {
                  id: tabId,
                  filePath: firstFilePath,
                  title: fileName,
                  scrollPosition: 0,
                  zoomLevel: 100,
                  searchState: null,
                  modificationTimestamp: Date.now(),
                  isDirty: false,
                  renderCache: null,
                  navigationHistory: [{
                    filePath: firstFilePath,
                    scrollPosition: 0,
                    scrollLeft: 0,
                    zoomLevel: 100,
                    timestamp: Date.now(),
                  }],
                  currentHistoryIndex: 0,
                  forwardHistory: [],
                  createdAt: Date.now(),
                  folderId: folderId,
                  isDirectFile: false,
                };

                addTab(newTab);
                setActiveTab(newTab.id);
                setShowHome(false); // Hide home page and show file viewer

                console.log('[AppLayout] Tab created:', {
                  tabId: newTab.id,
                  folderId: newTab.folderId,
                  filePath: newTab.filePath,
                });
              }

              // Set the file content
              setCurrentFile(firstFilePath);
              contentCacheRef.current.set(firstFilePath, fileResult.data.content);
              setCurrentContent(fileResult.data.content);
              setError(null);

              console.log('[AppLayout] File content set for new branch tab');
            }
          }
        }
      } catch (err) {
        console.error('[AppLayout] Error loading branch file:', err);
      }
    };

    window.addEventListener('repository:branch-opened', handleBranchOpened as unknown as EventListener);
    return () => {
      window.removeEventListener('repository:branch-opened', handleBranchOpened as unknown as EventListener);
    };
  }, [setCurrentFile, setCurrentContent, setError]);

  // Listen for show-files events from TitleBar
  useEffect(() => {
    const handleShowFiles = () => {
      setShowSidebar(true);
      setSidebarView('files');
    };

    window.addEventListener('show-files', handleShowFiles);
    return () => {
      window.removeEventListener('show-files', handleShowFiles);
    };
  }, []);

  // Listen for menu:shortcuts events from Help menu
  useEffect(() => {
    const handleShowShortcuts = () => {
      setShowShortcuts(true);
    };

    window.addEventListener('menu:shortcuts', handleShowShortcuts);
    return () => {
      window.removeEventListener('menu:shortcuts', handleShowShortcuts);
    };
  }, []);

  // Listen for menu:about events from Help menu
  useEffect(() => {
    const handleShowAbout = () => {
      setShowAbout(true);
    };

    window.addEventListener('menu:about', handleShowAbout);
    return () => {
      window.removeEventListener('menu:about', handleShowAbout);
    };
  }, []);

  // Listen for menu:settings events from File menu
  useEffect(() => {
    const handleShowSettings = () => {
      setShowSettings(true);
    };

    window.addEventListener('menu:settings', handleShowSettings);
    return () => {
      window.removeEventListener('menu:settings', handleShowSettings);
    };
  }, []);

  // Listen for connect-repository events from File Menu and Folder Switcher
  useEffect(() => {
    const handleConnectRepository = () => {
      setShowRepoConnect(true);
    };

    window.addEventListener('menu:connect-repository', handleConnectRepository);
    return () => {
      window.removeEventListener('menu:connect-repository', handleConnectRepository);
    };
  }, []);

  // T010: Register CTRL+F event listener for find-in-page
  useEffect(() => {
    const handleFindInPage = () => {
      console.log('[AppLayout] Find in page triggered (CTRL+F)');
      setIsSearchBarVisible(true);
    };

    window.addEventListener('menu:find', handleFindInPage);
    return () => {
      window.removeEventListener('menu:find', handleFindInPage);
    };
  }, []);

  // T037: Register CTRL+SHIFT+F event listener for find-in-files
  useEffect(() => {
    const handleFindInFiles = () => {
      console.log('[AppLayout] Find in files triggered (CTRL+SHIFT+F)');
      setShowSidebar(true); // Ensure sidebar is visible
      setSidebarView('search'); // Switch to search view
    };

    window.addEventListener('menu:find-in-files', handleFindInFiles);
    return () => {
      window.removeEventListener('menu:find-in-files', handleFindInFiles);
    };
  }, []);

  // Listen for menu:toggle-fullscreen events from View menu
  useEffect(() => {
    const handleToggleFullScreen = async () => {
      try {
        await window.electronAPI?.window.toggleFullScreen();
      } catch (error) {
        console.error('Failed to toggle fullscreen:', error);
      }
    };

    window.addEventListener('menu:toggle-fullscreen', handleToggleFullScreen);
    return () => {
      window.removeEventListener('menu:toggle-fullscreen', handleToggleFullScreen);
    };
  }, []);

  // T020: Listen for menu:export-pdf events to trigger PDF export
  useEffect(() => {
    const handleExportPdf = async () => {
      // Preferred path: when a markdown file is open, route through the
      // single-file export pipeline. This produces a cover page followed by
      // server-side rendered content (fixes empty-PDF caused by querying the
      // wrong dual-buffer in the renderer).
      const filePath = activeTab?.filePath || currentFile;
      if (filePath) {
        try {
          await exportFile(filePath);
        } catch (error) {
          console.error('[AppLayout] Single-file PDF export failed:', error);
          setToast({ message: 'PDF export failed', type: 'error' });
        }
        return;
      }

      // Fallback: no file path (e.g., diagram tab) — grab the active buffer's
      // rendered HTML and use the legacy raw-HTML export path.
      const viewerContent = document.querySelector(
        '.markdown-viewer__buffer--active .markdown-viewer__content'
      ) || document.querySelector('.markdown-viewer__content');
      if (!viewerContent) {
        setToast({ message: 'No document content to export', type: 'warning' });
        return;
      }

      // Get the rendered HTML and wrap in a full document
      const renderedHtml = viewerContent.innerHTML;

      const htmlDocument = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${activeTab?.title || 'Document'}</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;
      line-height: 1.6;
      color: #24292f;
      max-width: none;
      padding: 20px 40px;
      margin: 0;
    }
    img { max-width: 100%; }
    pre { background: #f6f8fa; padding: 16px; border-radius: 6px; overflow-x: auto; }
    code { font-family: 'Cascadia Code', Consolas, monospace; font-size: 85%; }
    table { border-collapse: collapse; width: 100%; }
    th, td { border: 1px solid #d0d7de; padding: 8px 12px; text-align: left; }
    th { background: #f6f8fa; font-weight: 600; }
    blockquote { border-left: 4px solid #d0d7de; margin: 0; padding: 0 16px; color: #57606a; }
    h1, h2, h3, h4, h5, h6 { margin-top: 24px; margin-bottom: 16px; font-weight: 600; line-height: 1.25; }
    h1 { font-size: 2em; padding-bottom: 0.3em; border-bottom: 1px solid #d8dee4; }
    h2 { font-size: 1.5em; padding-bottom: 0.3em; border-bottom: 1px solid #d8dee4; }
    hr { border: none; border-top: 1px solid #d8dee4; margin: 24px 0; }
    a { color: #0969da; text-decoration: none; }
    /* Mermaid diagrams: force dark text and light backgrounds for PDF */
    .mermaid-rendered text {
      fill: #24292f !important;
    }
    .mermaid-rendered .edgeLabel rect.background {
      fill: #ffffff !important;
      fill-opacity: 0.8 !important;
    }
    .mermaid-rendered .entityBox {
      fill: rgba(255, 255, 255, 0.85) !important;
      stroke: #d0d7de !important;
    }
    /* Container/callout styles */
    .markdown-container {
      margin: 16px 0;
      border-radius: 6px;
      border-left: 4px solid #d0d7de;
      overflow: hidden;
    }
    .markdown-container-title {
      padding: 8px 16px;
      font-weight: 600;
      font-size: 14px;
      border-bottom: 1px solid rgba(0, 0, 0, 0.05);
    }
    .markdown-container-content {
      padding: 12px 16px;
    }
    .markdown-container-content > *:last-child {
      margin-bottom: 0;
    }
    .markdown-container-info {
      border-left-color: #0969da;
      background: #e6f2ff;
    }
    .markdown-container-info .markdown-container-title {
      color: #0969da;
    }
    .markdown-container-warning {
      border-left-color: #bf8700;
      background: #fff8e6;
    }
    .markdown-container-warning .markdown-container-title {
      color: #bf8700;
    }
    .markdown-container-error {
      border-left-color: #cf222e;
      background: #ffebe9;
    }
    .markdown-container-error .markdown-container-title {
      color: #cf222e;
    }
    .markdown-container-success {
      border-left-color: #1a7f37;
      background: #dafbe1;
    }
    .markdown-container-success .markdown-container-title {
      color: #1a7f37;
    }
    .markdown-container-note {
      border-left-color: #8250df;
      background: #f6f0ff;
    }
    .markdown-container-note .markdown-container-title {
      color: #8250df;
    }
    /* Syntax highlighting (GitHub light theme) */
    .hljs { color: #24292e; background: #f6f8fa; }
    .hljs-doctag, .hljs-keyword, .hljs-meta .hljs-keyword,
    .hljs-template-tag, .hljs-template-variable, .hljs-type,
    .hljs-variable.language_ { color: #d73a49; }
    .hljs-title, .hljs-title.class_, .hljs-title.class_.inherited__,
    .hljs-title.function_ { color: #6f42c1; }
    .hljs-attr, .hljs-attribute, .hljs-literal, .hljs-meta,
    .hljs-number, .hljs-operator, .hljs-variable, .hljs-selector-attr,
    .hljs-selector-class, .hljs-selector-id { color: #005cc5; }
    .hljs-regexp, .hljs-string, .hljs-meta .hljs-string { color: #032f62; }
    .hljs-built_in, .hljs-symbol { color: #e36209; }
    .hljs-comment, .hljs-code, .hljs-formula { color: #6a737d; }
    .hljs-name, .hljs-quote, .hljs-selector-tag, .hljs-selector-pseudo { color: #22863a; }
    .hljs-subst { color: #24292e; }
    .hljs-section { color: #005cc5; font-weight: bold; }
    .hljs-bullet { color: #735c0f; }
    .hljs-emphasis { color: #24292e; font-style: italic; }
    .hljs-strong { color: #24292e; font-weight: bold; }
    .hljs-addition { color: #22863a; background-color: #f0fff4; }
    .hljs-deletion { color: #b31d28; background-color: #ffeef0; }
    .hljs-copy-button { display: none !important; }
    @media print {
      body { padding: 0; }
      pre { white-space: pre-wrap; word-wrap: break-word; }
      .mermaid-actions, .diagram-actions { display: none !important; }
    }
  </style>
</head>
<body>
  ${renderedHtml}
</body>
</html>`;

      // Derive default filename from current file path
      const defaultFilename = currentFile
        ? currentFile.replace(/\.[^.]+$/, '.pdf').split(/[/\\]/).pop()
        : 'document.pdf';

      await exportCurrentPage(htmlDocument, defaultFilename);
    };

    window.addEventListener('menu:export-pdf', handleExportPdf);
    return () => {
      window.removeEventListener('menu:export-pdf', handleExportPdf);
    };
  }, [activeTab, currentFile, exportCurrentPage, exportFile, setToast]);

  // T037: Listen for diagram action completion events (copy/download toasts)
  useEffect(() => {
    const handleDiagramAction = (e: Event) => {
      const { message, type } = (e as CustomEvent).detail;
      setToast({ message, type });
    };

    window.addEventListener('diagram:action-complete', handleDiagramAction);
    return () => {
      window.removeEventListener('diagram:action-complete', handleDiagramAction);
    };
  }, []);

  // T072: Listen for export-folder-to-pdf events from file tree context menu
  useEffect(() => {
    const handleExportFolder = async (e: Event) => {
      const { folderPath } = (e as CustomEvent).detail;
      if (folderPath) {
        // Get the active folder (root) to calculate relative path
        const { folders, activeFolderId } = useFoldersStore.getState();
        const activeFolder = activeFolderId ? folders.find(f => f.id === activeFolderId) : undefined;

        // Calculate subfolderPath and gitInfo based on folder type
        let subfolderPath: string | undefined;
        let gitInfo: { repoName?: string; repoUrl?: string; branch?: string } | undefined;

        if (activeFolder?.type === 'repository') {
          // For repository folders, folderPath is the virtual path from repo root
          // Use it directly as the subfolderPath
          subfolderPath = folderPath;

          // Extract git info from the repository folder
          gitInfo = {
            repoUrl: activeFolder.repositoryUrl,
            repoName: activeFolder.repositoryMetadata?.owner && activeFolder.repositoryMetadata?.name
              ? `${activeFolder.repositoryMetadata.owner}/${activeFolder.repositoryMetadata.name}`
              : activeFolder.displayName?.replace(/\s*\([^)]+\)\s*$/, ''),
            branch: activeFolder.currentBranch,
          };
        } else if (activeFolder && folderPath !== activeFolder.path && folderPath.startsWith(activeFolder.path)) {
          // For local folders, remove root path and leading separator to get relative path
          subfolderPath = folderPath.slice(activeFolder.path.length).replace(/^[/\\]+/, '');
        }

        // Title should be the name of the folder being exported, not the root folder
        const exportTitle = folderPath.split(/[/\\]/).pop() || 'Export';

        // Generate default filename based on folder type
        // Format: {rootName}-{folderName}-{YYYYMMDD}[-{branch}].pdf
        const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        const exportedFolderName = folderPath.split(/[/\\]/).pop() || 'export';
        let defaultFilename: string;

        // Build repository info if this is a repository export
        let repositoryInfo: {
          repositoryId: string;
          branch: string;
          provider: 'github' | 'azure';
          owner?: string;
          name?: string;
        } | undefined;

        if (activeFolder?.type === 'repository') {
          // For repos: repoName-folderName-date-branch.pdf
          const repoName = activeFolder.repositoryMetadata?.name || activeFolder.displayName?.replace(/\s*\([^)]+\)\s*$/, '') || 'repo';
          const branch = activeFolder.currentBranch || 'main';
          defaultFilename = `${repoName}-${exportedFolderName}-${dateStr}-${branch}.pdf`;

          // Determine provider from URL
          const isAzure = activeFolder.repositoryUrl?.includes('dev.azure.com') ||
                          activeFolder.repositoryUrl?.includes('visualstudio.com');

          repositoryInfo = {
            repositoryId: activeFolder.repositoryId!,
            branch,
            provider: isAzure ? 'azure' : 'github',
            owner: activeFolder.repositoryMetadata?.owner,
            name: activeFolder.repositoryMetadata?.name,
          };
        } else {
          // For local: rootFolderName-exportedFolderName-date.pdf
          const rootFolderName = activeFolder?.path?.split(/[/\\]/).pop() || 'folder';
          defaultFilename = `${rootFolderName}-${exportedFolderName}-${dateStr}.pdf`;
        }

        await exportFolder(folderPath, {
          subfolderPath,
          gitInfo,
          repositoryInfo,
          coverPage: {
            title: exportTitle,
          },
        }, defaultFilename);
      }
    };

    window.addEventListener('export-folder-to-pdf', handleExportFolder);
    return () => {
      window.removeEventListener('export-folder-to-pdf', handleExportFolder);
    };
  }, [exportFolder]);

  // Listen for menu:export-folder-pdf events from File menu
  useEffect(() => {
    const handleExportFolderFromMenu = async () => {
      // Get the active folder
      const { folders, activeFolderId } = useFoldersStore.getState();
      const activeFolder = activeFolderId ? folders.find(f => f.id === activeFolderId) : undefined;

      if (!activeFolder) {
        setToast({
          message: 'No folder is open. Please open a folder first.',
          type: 'warning',
        });
        return;
      }

      // Generate default filename and prepare export options
      const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');

      if (activeFolder.type === 'repository') {
        // For repository folders, export the whole repo
        const repoName = activeFolder.repositoryMetadata?.name || activeFolder.displayName?.replace(/\s*\([^)]+\)\s*$/, '') || 'repo';
        const branch = activeFolder.currentBranch || 'main';
        const defaultFilename = `${repoName}-${dateStr}-${branch}.pdf`;

        // Extract git info from the repository folder
        const gitInfo = {
          repoUrl: activeFolder.repositoryUrl,
          repoName: activeFolder.repositoryMetadata?.owner && activeFolder.repositoryMetadata?.name
            ? `${activeFolder.repositoryMetadata.owner}/${activeFolder.repositoryMetadata.name}`
            : activeFolder.displayName?.replace(/\s*\([^)]+\)\s*$/, ''),
          branch: activeFolder.currentBranch,
        };

        // Determine provider from URL
        const isAzure = activeFolder.repositoryUrl?.includes('dev.azure.com') ||
                        activeFolder.repositoryUrl?.includes('visualstudio.com');
        const provider = isAzure ? 'azure' : 'github';

        // Build repository info for the export service
        const repositoryInfo = {
          repositoryId: activeFolder.repositoryId!,
          branch,
          provider: provider as 'github' | 'azure',
          owner: activeFolder.repositoryMetadata?.owner,
          name: activeFolder.repositoryMetadata?.name,
        };

        // Use repository root path (virtual path '/')
        await exportFolder('/', {
          gitInfo,
          repositoryInfo,
          coverPage: {
            title: gitInfo.repoName || repoName,
          },
        }, defaultFilename);
      } else {
        // For local folders
        const rootFolderName = activeFolder.path.split(/[/\\]/).pop() || 'folder';
        const defaultFilename = `${rootFolderName}-${dateStr}.pdf`;

        await exportFolder(activeFolder.path, undefined, defaultFilename);
      }
    };

    window.addEventListener('menu:export-folder-pdf', handleExportFolderFromMenu);
    return () => {
      window.removeEventListener('menu:export-folder-pdf', handleExportFolderFromMenu);
    };
  }, [exportFolder, setToast]);

  // T077: Listen for export-file-to-pdf events from file tree context menu
  useEffect(() => {
    const handleExportFile = async (e: Event) => {
      const { filePath } = (e as CustomEvent).detail;
      if (filePath) {
        await exportFile(filePath);
      }
    };

    window.addEventListener('export-file-to-pdf', handleExportFile);
    return () => {
      window.removeEventListener('export-file-to-pdf', handleExportFile);
    };
  }, [exportFile]);

  // T042-T043: Listen for diagram:open-tab events to open diagrams in dedicated tabs
  useEffect(() => {
    const handleOpenDiagramTab = (e: Event) => {
      const { svgContent = '', mermaidCode = '', heading, src: imageSrc, title, folderId } = (e as CustomEvent).detail;
      if (!svgContent && !imageSrc) return;

      const { tabs, activeTabId: sourceTabId } = useTabsStore.getState();
      const source = sourceTabId ? tabs.get(sourceTabId) : undefined;
      // From the tab of a diagram or an image, the document is that of the tab
      const from = diagramOf(source?.filePath);
      // The tab belongs to the folder of its document, as a tab with a document does
      const ownFolderId: string | null = folderId ?? (from ? from.folderId : source?.folderId) ?? null;
      // That folder can have been closed while the document stayed open
      const tabFolderId = useFoldersStore.getState().folders.some((folder) => folder.id === ownFolderId) ? ownFolderId : null;

      const { addTab, canAddTab, setActiveTab } = useTabsStore.getState();
      if (imageSrc) {
        // Issue #34: an image that is open already in this folder is shown again
        const opened = [...useTabsStore.getState().tabs.values()].find((tab) =>
          diagramOf(tab.filePath)?.imageSrc === imageSrc && (tab.folderId ?? null) === tabFolderId);
        if (opened) {
          setActiveTab(opened.id);
          return;
        }
      }
      const { allowed, error: limitMessage } = canAddTab();
      if (!allowed) {
        setToast({ message: limitMessage ?? 'Too many tabs are open.', type: 'error' });
        return;
      }

      // Generate a unique tab ID for this diagram
      const diagramTabId = `diagram-${crypto.randomUUID()}`;

      // Store diagram data
      const tabTitle: string = title || heading || 'Diagram';
      diagramDataRef.current.set(diagramTabId, {
        svgContent,
        mermaidCode,
        imageSrc,
        documentPath: from ? from.documentPath : source?.filePath,
        folderId: tabFolderId,
      });

      // Create a new tab for the diagram
      addTab({
        id: diagramTabId,
        filePath: `diagram://${diagramTabId}/${tabTitle.replace(/[/\\]/g, '-')}`,
        title: tabTitle,
        scrollPosition: 0,
        zoomLevel: 100,
        searchState: null,
        modificationTimestamp: Date.now(),
        isDirty: false,
        renderCache: null,
        navigationHistory: [],
        currentHistoryIndex: -1,
        forwardHistory: [],
        createdAt: Date.now(),
        folderId: tabFolderId,
        isDirectFile: !tabFolderId,
      });
    };

    window.addEventListener('diagram:open-tab', handleOpenDiagramTab);
    window.addEventListener('image:open-tab', handleOpenDiagramTab);
    return () => {
      window.removeEventListener('diagram:open-tab', handleOpenDiagramTab);
      window.removeEventListener('image:open-tab', handleOpenDiagramTab);
    };
  }, []);

  // T041-T044: Wire up IPC event listeners for multi-file search
  useEffect(() => {
    console.log('[AppLayout] Registering search IPC event listeners');

    // T041: Individual search results
    const unsubscribeResult = window.search.onResult((event) => {
      console.log('[AppLayout] Search result:', event);
      searchStore.addSearchResult(event.searchId, event.result);
    });

    // T041: Progress updates
    const unsubscribeProgress = window.search.onProgress((event) => {
      console.log('[AppLayout] Search progress:', event);
      searchStore.updateSearchProgress(
        event.searchId,
        event.filesSearched,
        event.totalFiles,
        event.resultsFound
      );
    });

    // T043: Search completion
    const unsubscribeComplete = window.search.onComplete((event) => {
      console.log('[AppLayout] Search complete:', event);
      searchStore.completeSearch(event.searchId, event.totalMatches);
      // Results are shown in the search panel, no need for toast notification
    });

    // T044: Search errors
    const unsubscribeError = window.search.onError((event) => {
      console.error('[AppLayout] Search error:', event);

      setToast({
        message: `Search error: ${event.error}`,
        type: 'error',
      });
    });

    return () => {
      console.log('[AppLayout] Unregistering search IPC event listeners');
      unsubscribeResult();
      unsubscribeProgress();
      unsubscribeComplete();
      unsubscribeError();
    };
  }, [searchStore, setToast]);

  // Register all commands for the shortcuts reference
  useEffect(() => {
    // File commands
    registerFileCommands({
      onOpenFile: () => void openActionsRef.current.openFile(),
      onOpenFolder: () => void openActionsRef.current.openFolder(),
      onCloseTab: () => {
        const { activeTabId, removeTab } = useTabsStore.getState();
        if (activeTabId) removeTab(activeTabId);
      },
      onCloseAllTabs: () => {
        const { tabs, removeTab } = useTabsStore.getState();
        Array.from(tabs.keys()).forEach(tabId => removeTab(tabId));
      },
      onSaveAsPDF: () => {
        console.log('Save as PDF not implemented yet');
      },
      onCopyFilePath: () => {
        const { activeTabId, tabs } = useTabsStore.getState();
        if (activeTabId) {
          const tab = tabs.get(activeTabId);
          if (tab) navigator.clipboard.writeText(tab.filePath);
        }
      },
      onRevealInExplorer: showActiveFileInFileManager, // Issue #35
      onReload: () => {
        const { activeTabId, tabs } = useTabsStore.getState();
        if (activeTabId) {
          const tab = tabs.get(activeTabId);
          if (tab) window.location.reload();
        }
      },
    });

    // Navigation commands
    registerNavigationCommands({
      onNextTab: () => {
        const { tabs, activeTabId, setActiveTab } = useTabsStore.getState();
        if (!activeTabId || tabs.size === 0) return;
        const tabIds = Array.from(tabs.keys());
        const currentIndex = tabIds.indexOf(activeTabId);
        const nextIndex = (currentIndex + 1) % tabIds.length;
        setActiveTab(tabIds[nextIndex]);
      },
      onPreviousTab: () => {
        const { tabs, activeTabId, setActiveTab } = useTabsStore.getState();
        if (!activeTabId || tabs.size === 0) return;
        const tabIds = Array.from(tabs.keys());
        const currentIndex = tabIds.indexOf(activeTabId);
        const prevIndex = (currentIndex - 1 + tabIds.length) % tabIds.length;
        setActiveTab(tabIds[prevIndex]);
      },
      onJumpToTab: (index: number) => {
        const { tabs, setActiveTab } = useTabsStore.getState();
        const tabIds = Array.from(tabs.keys());
        if (index < tabIds.length) setActiveTab(tabIds[index]);
      },
      onNavigateBack: () => {
        window.dispatchEvent(new CustomEvent('navigation:back'));
      },
      onNavigateForward: () => {
        window.dispatchEvent(new CustomEvent('navigation:forward'));
      },
      onGoToLine: () => {
        console.log('Go to line not implemented yet');
      },
      onGoToHeading: () => {
        window.dispatchEvent(new CustomEvent('outline:focus-filter')); // Issue #25
      },
      onSplitVertical: () => {
        console.log('Split vertical not implemented yet');
      },
      onSplitHorizontal: () => {
        console.log('Split horizontal not implemented yet');
      },
      onClosePane: () => {
        console.log('Close pane not implemented yet');
      },
      onFocusNextPane: () => {
        console.log('Focus next pane not implemented yet');
      },
      onFocusPreviousPane: () => {
        console.log('Focus previous pane not implemented yet');
      },
    });

    // View commands
    registerViewCommands({
      onZoomIn: () => {
        const { activeTabId, updateTabZoomLevel, tabs } = useTabsStore.getState();
        if (activeTabId) {
          const tab = tabs.get(activeTabId);
          if (tab) {
            const newZoom = Math.min(2000, (tab.zoomLevel || 100) + 10);
            updateTabZoomLevel(activeTabId, newZoom);
          }
        }
      },
      onZoomOut: () => {
        const { activeTabId, updateTabZoomLevel, tabs } = useTabsStore.getState();
        if (activeTabId) {
          const tab = tabs.get(activeTabId);
          if (tab) {
            const newZoom = Math.max(10, (tab.zoomLevel || 100) - 10);
            updateTabZoomLevel(activeTabId, newZoom);
          }
        }
      },
      onZoomReset: () => {
        const { activeTabId, updateTabZoomLevel } = useTabsStore.getState();
        if (activeTabId) updateTabZoomLevel(activeTabId, 100);
      },
      onToggleSidebar: () => {
        setShowSidebar(prev => !prev);
      },
      onToggleFileTree: () => {
        setShowSidebar(true);
        setSidebarView('files');
      },
      onToggleTableOfContents: () => {
        window.dispatchEvent(new CustomEvent('toggle-toc'));
      },
      onToggleOutlinePosition: () => {
        window.dispatchEvent(new CustomEvent('outline:toggle-position')); // Issue #25
      },
      onToggleOutlineFollow: () => {
        window.dispatchEvent(new CustomEvent('outline:toggle-follow')); // Issue #25
      },
      onChangeTheme: () => {
        console.log('Change theme not implemented yet');
      },
      onToggleFullScreen: () => {
        window.dispatchEvent(new CustomEvent('menu:toggle-fullscreen'));
      },
    });

    // Search commands
    registerSearchCommands({
      onFindInPage: () => {
        window.dispatchEvent(new CustomEvent('menu:find'));
      },
      onFindNext: handleFindNext,
      onFindPrevious: handleFindPrevious,
      onReplace: () => {
        console.log('Replace not implemented yet');
      },
      onFindInFiles: () => {
        window.dispatchEvent(new CustomEvent('menu:find-in-files'));
      },
      onReplaceInFiles: () => {
        console.log('Replace in files not implemented yet');
      },
    });

    // Application commands
    registerApplicationCommands({
      onOpenCommandPalette: () => {
        console.log('Command palette not implemented yet');
      },
      onOpenSettings: () => {
        setShowSettings(true);
      },
      onShowShortcuts: () => {
        setShowShortcuts(true);
      },
      onCheckForUpdates: () => {
        console.log('Check for updates not implemented yet');
      },
      onAbout: () => {
        window.dispatchEvent(new CustomEvent('menu:about'));
      },
      onQuit: () => {
        window.close();
      },
    });
  }, [handleFindNext, handleFindPrevious]);

  // Memoize callback to prevent unnecessary re-renders
  const handleRenderComplete = useCallback(() => {
    console.log('Markdown rendered successfully');
  }, []);

  // Issue #29: the viewer aligned (or could not find) the deep-link heading of the active tab
  const handlePendingFragmentApplied = useCallback(() => {
    const { activeTabId, setPendingFragment } = useTabsStore.getState();
    if (activeTabId) {
      setPendingFragment(activeTabId, null);
    }
  }, []);

  // Menu command handlers
  useEffect(() => {
    // Open File and Open Folder, from the menu or a shortcut (issue #32)
    const handleMenuOpenFile = () => void openActionsRef.current.openFile();
    const handleMenuOpenFolder = () => void openActionsRef.current.openFolder();

    // Handler for Close Current menu command
    const handleMenuCloseCurrent = () => {
      const { activeTabId, removeTab, tabs } = useTabsStore.getState();
      if (activeTabId) {
        removeTab(activeTabId);

        // Switch to another tab if available
        if (tabs.size > 0) {
          const remainingTabs = Array.from(tabs.values());
          if (remainingTabs.length > 0) {
            setCurrentFile(remainingTabs[0].filePath);
          }
        } else {
          setCurrentFile(null);
          setCurrentContent('');
        }
      }
    };

    // Handler for Close Folder menu command
    const handleMenuCloseFolder = () => {
      const { removeFolder } = useFoldersStore.getState();
      const { tabs, removeTab } = useTabsStore.getState();

      if (activeFolderId) {
        // Close all tabs from this folder
        const tabsToClose = Array.from(tabs.values()).filter(t => t.folderId === activeFolderId);
        tabsToClose.forEach(tab => removeTab(tab.id));

        // Remove the folder
        removeFolder(activeFolderId);

        // Clear current file if it was from this folder
        setCurrentFile(null);
        setCurrentContent('');
      }
    };

    // Handler for Close All menu command
    const handleMenuCloseAll = () => {
      const { tabs, removeTab } = useTabsStore.getState();
      const { folders, removeFolder } = useFoldersStore.getState();

      // Close all tabs
      Array.from(tabs.keys()).forEach(tabId => removeTab(tabId));

      // Remove all folders
      folders.forEach(folder => removeFolder(folder.id));

      // Clear current file
      setCurrentFile(null);
      setCurrentContent('');
    };

    // T051k-view: Content zoom menu handlers
    const handleContentZoomIn = () => {
      const { activeTabId, updateTabZoomLevel, tabs } = useTabsStore.getState();
      if (activeTabId) {
        const tab = tabs.get(activeTabId);
        if (tab) {
          const newZoom = Math.min(2000, (tab.zoomLevel || 100) + 10);
          updateTabZoomLevel(activeTabId, newZoom);
        }
      }
    };

    const handleContentZoomOut = () => {
      const { activeTabId, updateTabZoomLevel, tabs } = useTabsStore.getState();
      if (activeTabId) {
        const tab = tabs.get(activeTabId);
        if (tab) {
          const newZoom = Math.max(10, (tab.zoomLevel || 100) - 10);
          updateTabZoomLevel(activeTabId, newZoom);
        }
      }
    };

    const handleContentZoomReset = () => {
      const { activeTabId, updateTabZoomLevel } = useTabsStore.getState();
      if (activeTabId) {
        updateTabZoomLevel(activeTabId, 100);
      }
    };

    const handleContentZoomPreset = (_event: any, zoom: number) => {
      const { activeTabId, updateTabZoomLevel } = useTabsStore.getState();
      if (activeTabId) {
        updateTabZoomLevel(activeTabId, zoom);
      }
    };

    // T051k-view: Global zoom menu handlers
    const handleGlobalZoomIn = async () => {
      const { useUIStore } = await import('../stores/ui');
      const { incrementGlobalZoom } = useUIStore.getState();
      incrementGlobalZoom(10);
    };

    const handleGlobalZoomOut = async () => {
      const { useUIStore } = await import('../stores/ui');
      const { incrementGlobalZoom } = useUIStore.getState();
      incrementGlobalZoom(-10);
    };

    const handleGlobalZoomReset = async () => {
      const { useUIStore } = await import('../stores/ui');
      const { resetGlobalZoom } = useUIStore.getState();
      resetGlobalZoom();
    };

    const handleGlobalZoomPreset = async (_event: any, zoom: number) => {
      const { useUIStore } = await import('../stores/ui');
      const { setGlobalZoom } = useUIStore.getState();
      setGlobalZoom(zoom);
    };

    // Handler for Refresh menu command (F5)
    const handleMenuRefresh = async () => {
      console.log('[AppLayout] Refresh triggered');

      // 1. Refresh current file content if a file is open
      const { activeTabId, tabs, invalidateTabCache } = useTabsStore.getState();
      const activeTab = activeTabId ? tabs.get(activeTabId) : null;

      // Images in a document or in their own tab (issue #34)
      window.dispatchEvent(new CustomEvent('image:refresh'));

      if (activeTab?.filePath && !activeTab.filePath.startsWith('diagram://')) {
        try {
          // Check if it's a git repository file or local file
          const folder = useFoldersStore.getState().folders.find(f => f.id === activeTab.folderId);

          if (folder?.type === 'repository') {
            // Refresh git file
            const result = await window.git?.repo?.fetchFile({
              repositoryId: folder.repositoryId!,
              filePath: activeTab.filePath,
              branch: folder.currentBranch!,
            });

            if (result?.success && result.data) {
              setCurrentContent(result.data.content);
              contentCacheRef.current.set(activeTab.filePath, result.data.content);
              invalidateTabCache(activeTabId!);
              console.log('[AppLayout] Git file refreshed:', activeTab.filePath);
            }
          } else {
            // Refresh local file
            const result = await window.electronAPI?.file?.read({ filePath: activeTab.filePath });

            if (result?.success && result.content) {
              setCurrentContent(result.content);
              contentCacheRef.current.set(activeTab.filePath, result.content);
              invalidateTabCache(activeTabId!);
              console.log('[AppLayout] Local file refreshed:', activeTab.filePath);
            }
          }
        } catch (err) {
          console.error('[AppLayout] Error refreshing file:', err);
        }
      }

      // 2. Dispatch event for folder tree to refresh
      window.dispatchEvent(new CustomEvent('refresh-folder-tree'));

      // 3. Show toast notification
      setToast({
        message: 'Refreshed',
        type: 'info',
      });
    };

    // Register event listeners for menu commands
    window.addEventListener('menu:open-file', handleMenuOpenFile);
    window.addEventListener('menu:open-folder', handleMenuOpenFolder);
    window.addEventListener('menu:close-current', handleMenuCloseCurrent);
    window.addEventListener('menu:close-folder', handleMenuCloseFolder);
    window.addEventListener('menu:close-all', handleMenuCloseAll);
    window.addEventListener('menu:refresh', handleMenuRefresh);

    // T051k-view: Register zoom menu event listeners
    window.electronAPI?.on('menu:content-zoom-in', handleContentZoomIn);
    window.electronAPI?.on('menu:content-zoom-out', handleContentZoomOut);
    window.electronAPI?.on('menu:content-zoom-reset', handleContentZoomReset);
    window.electronAPI?.on('menu:content-zoom-preset', handleContentZoomPreset);
    window.electronAPI?.on('menu:global-zoom-in', handleGlobalZoomIn);
    window.electronAPI?.on('menu:global-zoom-out', handleGlobalZoomOut);
    window.electronAPI?.on('menu:global-zoom-reset', handleGlobalZoomReset);
    window.electronAPI?.on('menu:global-zoom-preset', handleGlobalZoomPreset);

    // Cleanup
    return () => {
      window.removeEventListener('menu:open-file', handleMenuOpenFile);
      window.removeEventListener('menu:open-folder', handleMenuOpenFolder);
      window.removeEventListener('menu:close-current', handleMenuCloseCurrent);
      window.removeEventListener('menu:close-folder', handleMenuCloseFolder);
      window.removeEventListener('menu:close-all', handleMenuCloseAll);
      window.removeEventListener('menu:refresh', handleMenuRefresh);
    };
  }, [activeFolderId]);

  // T110: Auto-reload current file when it changes on disk
  const handleFileReload = useCallback(async (filePath: string) => {
    console.log('[AppLayout] handleFileReload called for:', filePath);
    try {
      const result = await window.electronAPI?.file?.read({ filePath });
      console.log('[AppLayout] File read result:', { success: result?.success, hasContent: !!result?.content });
      if (result?.success && result.content) {
        contentCacheRef.current.set(filePath, result.content);
        setCurrentContent(result.content);

        // Invalidate render cache for current tab to force re-render
        if (activeTabId) {
          const { invalidateTabCache } = useTabsStore.getState();
          invalidateTabCache(activeTabId);
          console.log('[AppLayout] Invalidated render cache for tab:', activeTabId);
        }

        // Extract filename for toast notification
        const fileName = filePath.split(/[/\\]/).pop() || 'File';

        // Show toast notification
        setToast({
          message: `${fileName} has been updated`,
          type: 'info',
        });

        console.log('[AppLayout] File auto-reloaded successfully:', filePath);
      }
    } catch (err) {
      console.error('[AppLayout] Error reloading file:', err);
      openAgainRef.current = null;
      setError('File was modified but failed to reload');
    }
  }, [setToast, activeTabId]);

  useFileAutoReload(currentFile, handleFileReload);

  // T110: File tree updates are now handled incrementally by FileTree component
  // No need to force remount - FileTree listens to file:changed events directly
  useFileWatcher(
    (event) => {
      // FileTree component handles add/unlink events incrementally
      console.log(`File event received: ${event.eventType} ${event.filePath}`);
    },
    (error) => {
      console.error('File watch error:', error);
    }
  );

  // Track folders seen by auto-switch to prevent switching away from newly added folders
  const autoSwitchSeenFoldersRef = useRef<Set<string>>(new Set());

  // Auto-switch folder when active tab changes (only for user-initiated tab switches)
  useEffect(() => {
    if (!activeTab || !activeTabId) return;

    // Check if the current active folder has been seen before by this effect
    const wasFolderJustAdded = activeFolderId && !autoSwitchSeenFoldersRef.current.has(activeFolderId);

    // Mark current folder as seen
    if (activeFolderId) {
      autoSwitchSeenFoldersRef.current.add(activeFolderId);
    }

    // Only auto-switch if:
    // - The tab has a different folder than the current active folder
    // - The current active folder is not being initialized
    // - The current active folder was not just added
    if (activeTab.folderId &&
        activeTab.folderId !== activeFolderId &&
        activeFolderId &&
        !initializingFoldersRef.current.has(activeFolderId) &&
        !wasFolderJustAdded) {
      const { setActiveFolder } = useFoldersStore.getState();
      setActiveFolder(activeTab.folderId);
    }
  }, [activeTabId, activeFolderId]); // Depend on both to detect newly added folders

  // Track folders that are currently being initialized to prevent duplicate tab creation
  const initializingFoldersRef = useRef<Set<string>>(new Set());

  // Track if we're in the middle of cleanup to prevent auto-create from interfering
  const isCleaningUpRef = useRef<boolean>(false);

  // Track the previous folders list to detect newly added folders
  const previousFoldersRef = useRef<Folder[]>([]);

  // Monitor tab removals and handle folder cleanup - RUNS FIRST to set flags
  const previousTabsRef = useRef<Map<string, any>>(new Map());
  useEffect(() => {
    // Check if a tab was removed
    const previousTabs = previousTabsRef.current;
    const currentTabIds = new Set(tabs.keys());
    const previousTabIds = new Set(previousTabs.keys());

    // Find removed tabs
    const removedTabIds = Array.from(previousTabIds).filter(id => !currentTabIds.has(id));

    if (removedTabIds.length > 0) {
      console.log('[AppLayout] Tabs removed, checking for cleanup:', removedTabIds);

      // Set cleanup flag IMMEDIATELY and SYNCHRONOUSLY to prevent auto-create
      isCleaningUpRef.current = true;

      // Without tabs there is no document to show, also when a folder is still open:
      // a reveal can move the only tab of a folder to another one (issue #37)
      if (tabs.size === 0) {
        console.log('[AppLayout] All tabs closed, showing welcome screen');
        setCurrentFile(null);
        setCurrentContent('');
        setError(null);
      }

      // Handle cleanup asynchronously but properly
      (async () => {
        for (const removedTabId of removedTabIds) {
          const removedTab = previousTabs.get(removedTabId);
          console.log('[AppLayout] Removed tab:', removedTab);

          if (!removedTab) continue;

          // Skip if tab has no folder (direct file)
          if (!removedTab.folderId) {
            console.log('[AppLayout] Removed tab has no folderId, skipping');
            isCleaningUpRef.current = false;
            continue;
          }

          // Check if this was the last tab for the folder
          const remainingTabsForFolder = Array.from(tabs.values()).filter(
            tab => tab.folderId === removedTab.folderId
          );

          console.log('[AppLayout] Remaining tabs for folder:', remainingTabsForFolder.length);

          if (remainingTabsForFolder.length === 0) {
            // This was the last tab for the folder
            const folder = folders.find(f => f.id === removedTab.folderId);
            if (!folder) {
              console.warn('[AppLayout] Folder not found:', removedTab.folderId);
              isCleaningUpRef.current = false;
              continue;
            }

            console.log(`[AppLayout] Last tab closed for folder: ${folder.displayName}, automatically closing folder`);

            // Automatically close the folder (no dialog)
            const { removeFolder, setActiveFolder } = useFoldersStore.getState();

            removeFolder(removedTab.folderId);

            // Get folders AFTER removal to get the correct remaining list
            const { folders: currentFolders } = useFoldersStore.getState();

            if (currentFolders.length > 0) {
              // Switch to another folder if available
              setActiveFolder(currentFolders[0].id);
            } else {
              // No folders left - show welcome screen
              console.log('[AppLayout] All folders closed, showing welcome screen');
              setCurrentFile(null);
              setCurrentContent('');
              setError(null);
            }

            // Clear cleanup flag after a delay to prevent auto-create from running
            setTimeout(() => {
              isCleaningUpRef.current = false;
            }, 0);
          } else {
            // There are still tabs for this folder, clear the cleanup flag
            console.log('[AppLayout] Still has tabs, clearing cleanup flag');
            setTimeout(() => {
              isCleaningUpRef.current = false;
            }, 0);
          }
        }
      })();
    }

    // Update the ref for next comparison
    previousTabsRef.current = new Map(tabs);
  }, [tabs, folders]);

  // Create tab when folder is selected but has no tabs - RUNS AFTER cleanup
  useEffect(() => {
    if (!activeFolderId) return;

    const tabsForFolder = Array.from(tabs.values()).filter(tab => tab.folderId === activeFolderId);

    // Detect if this folder was just added (to prevent double tab creation on folder open)
    const previousFolders = previousFoldersRef.current;
    const wasJustAdded = !previousFolders.some(f => f.id === activeFolderId);

    // Update the previous folders ref
    previousFoldersRef.current = folders;

    // Try a folder that failed to open again only when the user goes back to it (issue #32)
    if (failedFolderRef.current === activeFolderId) return;
    failedFolderRef.current = null;

    // If the active folder has no tabs and we should create one
    // Don't create if:
    // - We're already initializing this folder
    // - We're in cleanup mode (showing dialog)
    // - The folder was just added (handleFolderOpened will be called)
    // - ALL tabs are closed (user intentionally closed everything, show welcome screen)
    if (tabsForFolder.length === 0 &&
        !initializingFoldersRef.current.has(activeFolderId) &&
        !isCleaningUpRef.current &&
        !wasJustAdded &&
        tabs.size > 0) {  // Don't auto-create if all tabs were closed
      console.log(`[AppLayout] Active folder ${activeFolderId} has no tabs (manual switch), creating one`);

      // Mark folder as being initialized
      initializingFoldersRef.current.add(activeFolderId);

      // Call handleFolderOpened to create a tab for this folder
      // Skip repositories - they handle tab creation differently
      const activeFolder = folders.find(f => f.id === activeFolderId);
      if (activeFolder && activeFolder.type !== 'repository') {
        handleFolderOpened(activeFolder.path).then((opened) => {
          // When another folder is active by now, going back to this one tries it again
          if (!opened && useFoldersStore.getState().activeFolderId === activeFolderId) {
            failedFolderRef.current = activeFolderId;
          }
        }).finally(() => {
          // Remove from initializing set after tab is created
          initializingFoldersRef.current.delete(activeFolderId);
        });
      }
    }
  }, [activeFolderId, tabs, folders]);

  // T066: Register navigation history keyboard shortcuts (Alt+Left, Alt+Right)
  useEffect(() => {
    const handleNavigateBack = async () => {
      const { activeTabId, navigateBack } = useTabsStore.getState();
      if (activeTabId) {
        // History is already kept in sync by onScrollChange/onZoomChange, just navigate
        const entry = navigateBack(activeTabId);
        if (entry) {
          // Dispatch to handleNavigateToHistory for unified handling
          window.dispatchEvent(new CustomEvent('navigate-to-history', { detail: entry }));
        }
      }
    };

    const handleNavigateForward = async () => {
      const { activeTabId, navigateForward } = useTabsStore.getState();
      if (activeTabId) {
        // History is already kept in sync by onScrollChange/onZoomChange, just navigate
        const entry = navigateForward(activeTabId);
        if (entry) {
          // Dispatch to handleNavigateToHistory for unified handling
          window.dispatchEvent(new CustomEvent('navigate-to-history', { detail: entry }));
        }
      }
    };

    const handleNavigateToHistory = async (event: Event) => {
      const customEvent = event as CustomEvent;
      const entry = customEvent.detail;
      if (entry && entry.filePath) {
        console.log('[handleNavigateToHistory] Navigating to:', entry.filePath);

        // Check if this is a virtual directory listing path
        const isDirectoryListing = entry.filePath.includes('[Directory Index]');

        // For regular files, let the sync effect + file load effect handle it
        // Only manually handle directory listings
        if (!isDirectoryListing) {
          console.log('[handleNavigateToHistory] Regular file - letting sync effect handle it');
          return;
        }

        // Mark as manually loaded to prevent useEffect from loading again
        contentLoadedManually.current = true;

        // Navigate to the history entry
        setCurrentFile(entry.filePath);

        // Re-generate directory listing with race condition prevention
        const fileToLoad = entry.filePath;
          loadingFileRef.current = fileToLoad;

          const directoryPath = entry.filePath.replace(/[/\\]\[Directory Index\]$/, '');
          console.log('[handleNavigateToHistory] Re-generating directory listing for:', directoryPath);

          const listingResult = await window.electronAPI?.file?.getDirectoryListing({
            directoryPath: directoryPath,
          });

          // Only update content if this is still the file we want to display
          if (loadingFileRef.current === fileToLoad && currentFile === fileToLoad) {
            if (listingResult?.success && listingResult.items) {
              // Generate markdown content for directory listing
              const dirName = directoryPath.split(/[/\\]/).pop() || 'Directory';
              let markdown = `# ${dirName}\n\n`;

              // Add directories
              const directories = listingResult.items.filter((item: any) => item.isDirectory);
              if (directories.length > 0) {
                markdown += '## Folders\n\n';
                directories.forEach((item: any) => {
                  const label = item.title || item.name;
                  markdown += `- [${label}/](${item.name}/)\n`;
                });
                markdown += '\n';
              }

              // Add files
              const files = listingResult.items.filter((item: any) => !item.isDirectory);
              if (files.length > 0) {
                markdown += '## Files\n\n';
                files.forEach((item: any) => {
                  const label = item.title || item.name;
                  markdown += `- [${label}](${item.name})\n`;
                });
              }

              contentCacheRef.current.set(fileToLoad, markdown);
              setCurrentContent(markdown);
              console.log('[handleNavigateToHistory] Directory listing generated');

              // Update the active tab and restore zoom level
              const { activeTabId, tabs, updateTabZoomLevel } = useTabsStore.getState();
              if (activeTabId) {
                const activeTab = tabs.get(activeTabId);
                if (activeTab) {
                  const updatedTab = {
                    ...activeTab,
                    filePath: fileToLoad,
                    title: `${dirName}\\`, // Add backslash to indicate directory
                    scrollPosition: entry.scrollPosition,
                    scrollLeft: entry.scrollLeft || 0, // Restore horizontal scroll from history
                    zoomLevel: entry.zoomLevel || 100, // Restore zoom from history
                  };
                  tabs.set(activeTabId, updatedTab);
                  useTabsStore.setState({ tabs: new Map(tabs) });

                  // Restore zoom level
                  updateTabZoomLevel(activeTabId, entry.zoomLevel || 100);
                }
              }
            }
          } else {
            console.log('[handleNavigateToHistory] Ignoring stale directory listing for:', fileToLoad, '(current:', loadingFileRef.current, ')');
          }
      }
    };

    // Issue #36: the store refuses a new tab at the limit, and only the console would say so
    const openInNewTab = async (filePath: string, folderId?: string | null, fragment: string | null = null) => {
      const { openFileInNewTab, canAddTab } = useTabsStore.getState();
      const tab = await openFileInNewTab(filePath, folderForNewTab(folderId), fragment);
      if (!tab) setToast({ message: canAddTab().error ?? 'The link could not be opened.', type: 'error' });
      return tab;
    };

    const handleShowDirectoryListing = async (event: Event) => {
      const customEvent = event as CustomEvent;
      const { directoryPath, content, virtualPath, newTab, folderId } = customEvent.detail;

      console.log('[DirectoryListing] Showing directory:', directoryPath);

      // Issue #36: a link that asks for a new tab, or is in a diagram that has its own tab
      if (newTab) {
        contentCacheRef.current.set(virtualPath, content);
        const tab = await openInNewTab(virtualPath, folderId);
        if (tab) {
          const title = `${directoryPath.split(/[/\\]/).pop() || 'Directory'}/`;
          useTabsStore.setState((state) => ({
            tabs: new Map(state.tabs).set(tab.id, { ...(state.tabs.get(tab.id) ?? tab), title }),
          }));
        }
        return;
      }

      // Mark as manually loaded
      contentLoadedManually.current = true;

      // Set the virtual file path and generated content
      setCurrentFile(virtualPath);
      contentCacheRef.current.set(virtualPath, content);
      setCurrentContent(content);

      // Add directory listing to navigation history
      const { activeTabId, tabs, addHistoryEntry, updateTabZoomLevel } = useTabsStore.getState();
      if (activeTabId) {
        const currentTab = tabs.get(activeTabId);

        // Add the directory to history if navigating to a different location
        if (currentTab && currentTab.filePath && currentTab.filePath !== virtualPath) {
          // First, update CURRENT file's history entry with current scroll/zoom
          const viewer = document.querySelector('.markdown-viewer') as HTMLElement;
          const currentScrollTop = viewer?.scrollTop || currentTab.scrollPosition || 0;
          const currentScrollLeft = viewer?.scrollLeft || currentTab.scrollLeft || 0;
          addHistoryEntry(activeTabId, {
            filePath: currentTab.filePath,
            scrollPosition: currentScrollTop,
            scrollLeft: currentScrollLeft,
            zoomLevel: currentTab.zoomLevel || 100,
            timestamp: Date.now(),
          });

          console.log('[DirectoryListing] Adding history entry for directory:', virtualPath);
          // Then add directory to history with reset zoom
          addHistoryEntry(activeTabId, {
            filePath: virtualPath,
            scrollPosition: 0,
            scrollLeft: 0,
            zoomLevel: 100,     // Reset zoom to 100%
            timestamp: Date.now(),
          });

          // Reset zoom for directory view
          updateTabZoomLevel(activeTabId, 100);
        }

        // Update the active tab to reflect the directory view
        // IMPORTANT: Get FRESH state after addHistoryEntry to avoid overwriting history!
        const { tabs: freshTabs } = useTabsStore.getState();
        const freshTab = freshTabs.get(activeTabId);
        if (freshTab) {
          const dirName = directoryPath.split(/[/\\]/).pop() || 'Directory';
          const newTitle = `${dirName}/`;
          console.log('[DirectoryListing] Setting tab title:', { directoryPath, dirName, newTitle, virtualPath });
          const updatedTab = {
            ...freshTab, // Use fresh tab with updated history!
            filePath: virtualPath,
            title: newTitle, // Add forward slash to indicate directory
            // Issue #29: a listing opened fresh into the tab starts at the top-left
            ...(freshTab.filePath !== virtualPath ? { scrollPosition: 0, scrollLeft: 0, pendingFragment: null } : {}),
          };
          freshTabs.set(activeTabId, updatedTab);
          useTabsStore.setState({ tabs: new Map(freshTabs) });
        }
      }
    };

    registerHistoryShortcuts({
      onNavigateBack: handleNavigateBack,
      onNavigateForward: handleNavigateForward,
    });

    // Mouse back/forward button support
    const handleMouseButtons = (event: MouseEvent) => {
      // Button 3 = Back, Button 4 = Forward
      if (event.button === 3) {
        event.preventDefault();
        handleNavigateBack();
      } else if (event.button === 4) {
        event.preventDefault();
        handleNavigateForward();
      }
    };

    window.addEventListener('mouseup', handleMouseButtons);

    // T061, T063n: Register tab navigation shortcuts
    const handleNextTab = () => {
      const { tabOrder, activeTabId, setActiveTab } = useTabsStore.getState();
      if (tabOrder.length === 0) return;

      const currentIndex = tabOrder.indexOf(activeTabId || '');
      const nextIndex = (currentIndex + 1) % tabOrder.length;
      setActiveTab(tabOrder[nextIndex]);
    };

    const handlePreviousTab = () => {
      const { tabOrder, activeTabId, setActiveTab } = useTabsStore.getState();
      if (tabOrder.length === 0) return;

      const currentIndex = tabOrder.indexOf(activeTabId || '');
      const prevIndex = currentIndex <= 0 ? tabOrder.length - 1 : currentIndex - 1;
      setActiveTab(tabOrder[prevIndex]);
    };

    const handleJumpToTab = (index: number) => {
      const { tabOrder, setActiveTab } = useTabsStore.getState();
      if (index < tabOrder.length) {
        setActiveTab(tabOrder[index]);
      }
    };

    const handleCloseTab = () => {
      const { activeTabId, removeTab } = useTabsStore.getState();
      if (activeTabId) {
        removeTab(activeTabId);
      }
    };

    // T063n: Move tab left/right handlers
    const handleMoveTabLeft = () => {
      const { tabOrder, activeTabId, reorderTab } = useTabsStore.getState();
      if (tabOrder.length === 0 || !activeTabId) return;

      const currentIndex = tabOrder.indexOf(activeTabId);
      if (currentIndex > 0) {
        // Move tab one position to the left
        reorderTab(currentIndex, currentIndex - 1);
      }
    };

    const handleMoveTabRight = () => {
      const { tabOrder, activeTabId, reorderTab } = useTabsStore.getState();
      if (tabOrder.length === 0 || !activeTabId) return;

      const currentIndex = tabOrder.indexOf(activeTabId);
      if (currentIndex < tabOrder.length - 1) {
        // Move tab one position to the right
        reorderTab(currentIndex, currentIndex + 1);
      }
    };

    registerTabShortcuts({
      onNextTab: handleNextTab,
      onPreviousTab: handlePreviousTab,
      onJumpToTab: handleJumpToTab,
      onCloseTab: handleCloseTab,
      onMoveTabLeft: handleMoveTabLeft,
      onMoveTabRight: handleMoveTabRight,
    });

    // Register file menu shortcuts (Ctrl+O, Ctrl+Shift+O, Ctrl+Shift+W)
    registerFileShortcuts({
      onOpenFile: () => {
        window.dispatchEvent(new CustomEvent('menu:open-file'));
      },
      onOpenFolder: () => {
        window.dispatchEvent(new CustomEvent('menu:open-folder'));
      },
      onCloseAll: () => {
        window.dispatchEvent(new CustomEvent('menu:close-all'));
      },
      onRevealInExplorer: showActiveFileInFileManager,
    });

    // Register help shortcuts (F1)
    registerHelpShortcuts({
      onShowShortcuts: () => {
        setShowShortcuts(true);
      },
    });

    // Register search shortcuts (Ctrl+F, F3, Shift+F3, Ctrl+Shift+F)
    registerSearchShortcuts({
      onFindInPage: () => {
        setIsSearchBarVisible(true);
      },
      onFindNext: handleFindNext,
      onFindPrevious: handleFindPrevious,
      onFindInFiles: () => {
        window.dispatchEvent(new CustomEvent('menu:find-in-files'));
      },
    });

    // Register refresh shortcuts (F5, Ctrl+Shift+R)
    registerRefreshShortcuts({
      onRefresh: () => {
        window.dispatchEvent(new CustomEvent('menu:refresh'));
      },
    });

    // Listen for navigate-to-history events (for Home navigation)
    window.addEventListener('navigate-to-history', handleNavigateToHistory);
    // Listen for directory listing events
    window.addEventListener('show-directory-listing', handleShowDirectoryListing);

    // Handle Ctrl+Click to open file in new tab
    // Issue #29: `fragment` (decoded `#heading`) travels with the navigation
    const handleOpenFileInNewTab = async (event: Event) => {
      const customEvent = event as CustomEvent<{ filePath: string; fragment?: string | null; folderId?: string | null }>;
      const { filePath, fragment, folderId } = customEvent.detail;

      console.log('[AppLayout] Opening file in new tab:', filePath, fragment ? `#${fragment}` : '');
      await openInNewTab(filePath, folderId, fragment);
    };

    // Handle Shift+Click to open file in new window
    const handleOpenFileInNewWindow = async (event: Event) => {
      const customEvent = event as CustomEvent<{ filePath: string; fragment?: string | null }>;
      const { filePath, fragment } = customEvent.detail;
      const { openFileInNewWindow } = useTabsStore.getState();
      const { activeFolderId } = useFoldersStore.getState();

      console.log('[AppLayout] Opening file in new window:', filePath, fragment ? `#${fragment}` : '');
      await openFileInNewWindow(filePath, activeFolderId || undefined, fragment ?? null);
    };

    // Handle reveal in sidebar
    const handleRevealInSidebar = (event: Event) => {
      const customEvent = event as CustomEvent<{ filePath: string; folderId?: string | null }>;
      const { filePath, folderId } = customEvent.detail;

      console.log('[AppLayout] Revealing file in sidebar:', filePath, folderId);

      // A file opened directly has no folder, so there is no tree to reveal it in
      if (!folderId) return;

      // Read the active folder from the store: this handler is registered once, so the
      // value from its own render can be outdated (issue #37)
      const { activeFolderId: currentFolderId, setActiveFolder } = useFoldersStore.getState();
      if (folderId !== currentFolderId) {
        setActiveFolder(folderId);
      }

      // Make sure the file tree is visible
      setShowSidebar(true);
      setSidebarView('files');

      // The tree clears the request once it has handled it
      revealRequestIdRef.current += 1;
      setRevealRequest({
        id: revealRequestIdRef.current,
        tabId: useTabsStore.getState().activeTabId, // The tab bar activates the revealed tab first
        folderId,
        filePath,
      });
    };

    // Handle view folder directory from file tree context menu
    const handleViewFolderDirectory = async (event: Event) => {
      const customEvent = event as CustomEvent<{ folderPath: string }>;
      const { folderPath } = customEvent.detail;

      console.log('[AppLayout] Viewing folder directory:', folderPath);

      try {
        // Get directory listing
        const listingResult = await window.electronAPI?.file?.getDirectoryListing({
          directoryPath: folderPath,
        });

        if (listingResult?.success && listingResult.items) {
          // Generate markdown content for directory listing (issue #23: link
          // destinations are percent-encoded so names with spaces stay clickable)
          const dirName = folderPath.split(/[/\\]/).pop() || 'Directory';
          const markdown = generateDirectoryListingMarkdown({
            dirName,
            items: listingResult.items.map((item: any) => ({
              name: item.name,
              title: item.title,
              isDirectory: !!item.isDirectory,
            })),
          });

          // Create virtual file path for directory index
          const virtualFilePath = `${folderPath}/[Directory Index]`;

          // Dispatch show-directory-listing event
          window.dispatchEvent(new CustomEvent('show-directory-listing', {
            detail: {
              directoryPath: folderPath,
              content: markdown,
              virtualPath: virtualFilePath,
            }
          }));
        } else {
          console.error('[AppLayout] Failed to get directory listing:', listingResult?.error);
        }
      } catch (error) {
        console.error('[AppLayout] Error viewing folder directory:', error);
      }
    };

    window.addEventListener('open-file-in-new-tab', handleOpenFileInNewTab);
    window.addEventListener('open-file-in-new-window', handleOpenFileInNewWindow);
    window.addEventListener('reveal-in-sidebar', handleRevealInSidebar);
    window.addEventListener('view-folder-directory', handleViewFolderDirectory);

    return () => {
      unregisterHistoryShortcuts();
      unregisterTabShortcuts();
      unregisterFileShortcuts();
      unregisterHelpShortcuts();
      unregisterSearchShortcuts();
      unregisterRefreshShortcuts();
      window.removeEventListener('mouseup', handleMouseButtons);
      window.removeEventListener('navigate-to-history', handleNavigateToHistory);
      window.removeEventListener('show-directory-listing', handleShowDirectoryListing);
      window.removeEventListener('open-file-in-new-tab', handleOpenFileInNewTab);
      window.removeEventListener('open-file-in-new-window', handleOpenFileInNewWindow);
      window.removeEventListener('reveal-in-sidebar', handleRevealInSidebar);
      window.removeEventListener('view-folder-directory', handleViewFolderDirectory);
    };
  }, [handleFindNext, handleFindPrevious]);

  // Register zoom keyboard shortcuts (Ctrl+=/-/0 for document, Ctrl+Alt+=/-/0 for application)
  useEffect(() => {
    // Document zoom shortcuts
    registerContentZoomShortcuts({
      onZoomIn: () => {
        const { activeTabId, updateTabZoomLevel, tabs } = useTabsStore.getState();
        if (activeTabId) {
          const tab = tabs.get(activeTabId);
          if (tab) {
            const newZoom = Math.min(2000, (tab.zoomLevel || 100) + 10);
            updateTabZoomLevel(activeTabId, newZoom);
          }
        }
      },
      onZoomOut: () => {
        const { activeTabId, updateTabZoomLevel, tabs } = useTabsStore.getState();
        if (activeTabId) {
          const tab = tabs.get(activeTabId);
          if (tab) {
            const newZoom = Math.max(10, (tab.zoomLevel || 100) - 10);
            updateTabZoomLevel(activeTabId, newZoom);
          }
        }
      },
      onZoomReset: () => {
        const { activeTabId, updateTabZoomLevel } = useTabsStore.getState();
        if (activeTabId) {
          updateTabZoomLevel(activeTabId, 100);
        }
      },
    });

    // Application zoom shortcuts
    registerGlobalZoomShortcuts({
      onGlobalZoomIn: async () => {
        const { useUIStore } = await import('../stores/ui');
        const { incrementGlobalZoom } = useUIStore.getState();
        incrementGlobalZoom(10);
      },
      onGlobalZoomOut: async () => {
        const { useUIStore } = await import('../stores/ui');
        const { incrementGlobalZoom } = useUIStore.getState();
        incrementGlobalZoom(-10);
      },
      onGlobalZoomReset: async () => {
        const { useUIStore } = await import('../stores/ui');
        const { resetGlobalZoom } = useUIStore.getState();
        resetGlobalZoom();
      },
    });

    return () => {
      unregisterContentZoomShortcuts();
      unregisterGlobalZoomShortcuts();
    };
  }, []);

  /** Give an open tab the text that was just read from its file (issue #32) */
  const showNewContent = (tab: Tab, content: string) => {
    if (contentCacheRef.current.get(tab.filePath) !== content) {
      contentCacheRef.current.set(tab.filePath, content);
      useTabsStore.getState().invalidateTabCache(tab.id);
    }
    setCurrentFile(tab.filePath);
    setCurrentContent(content);
  };

  /**
   * T039: Handle file opened from FileOpener component
   * Updates current file state and loads content
   * T063: Also creates a tab for the opened file
   *
   * @param filePath - Path to the file
   * @param content - File content
   * @param forceContext - Force a specific context ('direct' or 'folder'), useful when opening from home page
   */
  const handleFileOpened = async (filePath: string, content: string, forceContext?: 'direct' | 'folder', fragment?: string | null) => {
    await learnDifferentFiles(filePath);
    // T063: Create a tab for this file with deterministic ID based on context
    const { tabs, addTab, setActiveTab } = useTabsStore.getState();
    const fileName = filePath.split(/[/\\]/).pop() || 'Untitled';

    // Determine the context for this file
    const shouldUseFolderContext = forceContext === 'folder' || (forceContext !== 'direct' && activeFolderId);
    const contextFolderId = shouldUseFolderContext && activeFolderId ? activeFolderId : null;

    // Check ALL tabs to find one that matches BOTH file path AND context
    // This allows the same file to exist in different contexts (direct vs folder)
    const existingTab = Array.from(tabs.values()).find(t =>
      isSameFilePath(t.filePath, filePath) && t.folderId === contextFolderId
    );

    if (existingTab) {
      // Tab already exists for this file in this context, just switch to it
      // (Issue #29: it keeps its scroll position; a deep link still aligns its heading)
      if (fragment) {
        useTabsStore.getState().setPendingFragment(existingTab.id, fragment);
      }
      setError(null);
      showNewContent(existingTab, content);
      setActiveTab(existingTab.id);
      setShowHome(false); // Hide home page and show file viewer
      return;
    }

    // A document is only shown when it gets a tab (issue #32)
    const { allowed, error: limitMessage } = useTabsStore.getState().canAddTab();
    if (!allowed) {
      setToast({ message: limitMessage ?? 'Too many tabs are open.', type: 'error' });
      return;
    }
    setError(null);
    setCurrentFile(filePath);
    contentCacheRef.current.set(filePath, content);
    setCurrentContent(content);

    // No existing tab found, create new one with appropriate context
    const tabId = ensureUniqueTabId(contextFolderId
      ? generateFolderFileTabId(contextFolderId, filePath)
      : generateDirectFileTabId(filePath), tabs);

    // Create new tab with deterministic ID
    const newTab = {
      id: tabId,
      filePath,
      title: fileName,
      scrollPosition: 0,
      zoomLevel: 100,
      searchState: null,
      modificationTimestamp: Date.now(),
      isDirty: false,
      renderCache: null,
      navigationHistory: [{
        filePath,
        scrollPosition: 0,
        scrollLeft: 0,
        zoomLevel: 100,
        timestamp: Date.now(),
      }],
      currentHistoryIndex: 0, // Start at position 0 (home)
      forwardHistory: [],
      createdAt: Date.now(),
      folderId: shouldUseFolderContext && activeFolderId ? activeFolderId : null,
      isDirectFile: !shouldUseFolderContext, // Mark as direct file based on context
      pendingFragment: fragment ?? null, // Issue #29
    };
    addTab(newTab);
    setActiveTab(newTab.id); // Activate the newly created tab
    setShowHome(false); // Hide home page and show file viewer

    // T017: Track file in recents
    try {
      const fileName = filePath.split(/[/\\]/).pop() || 'Untitled';
      await recentsFavoritesService.addRecent({
        path: filePath,
        type: ItemType.FILE,
        lastOpened: Date.now(),
        displayName: fileName
      });
    } catch (error) {
      console.error('[AppLayout] Failed to track file in recents:', error);
    }
  };

  // Issue #29: a window spawned by Shift+click opens the linked file (and aligns its heading)
  // once mounted. The state is pulled on mount and also pushed by the main process after the
  // page loads; whichever arrives first wins.
  useEffect(() => {
    let handled = false;
    const openInitialFile = async (state: { filePath?: string; fragment?: string } | null | undefined) => {
      if (handled || !state?.filePath) return;
      handled = true;
      try {
        const result = await window.electronAPI?.file?.read({ filePath: state.filePath });
        if (result?.success && result.content !== undefined) {
          await handleFileOpened(state.filePath, result.content, undefined, state.fragment ?? null);
        } else {
          console.warn('[AppLayout] Cannot open the file this window was created for:', state.filePath, result?.error);
        }
      } catch (err) {
        console.error('[AppLayout] Error opening the file this window was created for:', err);
      }
    };

    const cleanup = window.electronAPI?.on?.('window:initialState', (_event: any, state: any) => {
      void openInitialFile(state);
    });
    window.electronAPI?.window?.getInitialState?.()
      .then((response: any) => openInitialFile(response?.state))
      .catch((err: unknown) => console.warn('[AppLayout] getInitialState failed:', err));

    return () => {
      cleanup?.();
    };
  }, []);

  /**
   * Handle link clicks from markdown content (relative file links)
   * Updates the current tab to show the linked file
   */
  const handleLinkClick = async (filePath: string, fragment?: string | null) => {
    try {
      const result = await window.electronAPI?.file?.read({ filePath });
      if (result?.success && result.content) {
        // Mark that content was manually loaded to prevent double-loading
        contentLoadedManually.current = true;

        // Clear loading and error states
        setIsLoading(false);
        setError(null);

        // T065: Add NEW location to navigation history
        const { activeTabId, tabs, addHistoryEntry, updateTabZoomLevel } = useTabsStore.getState();

        if (activeTabId) {
          const currentTab = tabs.get(activeTabId);

          // Add the NEW file to history if navigating to a different file
          if (currentTab && currentTab.filePath && currentTab.filePath !== filePath) {
            // First, update CURRENT file's history entry with current scroll/zoom
            const viewer = document.querySelector('.markdown-viewer') as HTMLElement;
            const currentScrollTop = viewer?.scrollTop || currentTab.scrollPosition || 0;
            const currentScrollLeft = viewer?.scrollLeft || currentTab.scrollLeft || 0;
            addHistoryEntry(activeTabId, {
              filePath: currentTab.filePath,
              scrollPosition: currentScrollTop,
              scrollLeft: currentScrollLeft,
              zoomLevel: currentTab.zoomLevel || 100,
              timestamp: Date.now(),
            });

            console.log('[LinkClick] Adding history entry for new file:', filePath);
            // Then add NEW file to history with reset zoom
            addHistoryEntry(activeTabId, {
              filePath: filePath, // Add the NEW file, not the current one!
              scrollPosition: 0,  // New file starts at top
              scrollLeft: 0,      // New file starts at left
              zoomLevel: 100,     // Reset zoom to 100%
              timestamp: Date.now(),
            });

            // Reset zoom for new file
            updateTabZoomLevel(activeTabId, 100);
          } else {
            console.log('[LinkClick] Skipped history:', {
              hasTab: !!currentTab,
              currentFilePath: currentTab?.filePath,
              newFilePath: filePath,
              sameFile: currentTab?.filePath === filePath
            });
          }
        }

        // Update file and content atomically (React will batch these)
        setCurrentFile(filePath);
        contentCacheRef.current.set(filePath, result.content);
        setCurrentContent(result.content);

        // Update the active tab to reflect the new file
        // IMPORTANT: Get FRESH state after addHistoryEntry to avoid overwriting history!
        if (activeTabId) {
          const { tabs: freshTabs } = useTabsStore.getState(); // Get fresh state!
          const freshTab = freshTabs.get(activeTabId);
          if (freshTab) {
            const fileName = filePath.split(/[/\\]/).pop() || 'Untitled';
            const isNewFile = freshTab.filePath !== filePath;
            const updatedTab = {
              ...freshTab, // Use fresh tab with updated history!
              filePath: filePath,
              title: fileName,
              // Issue #29: a fresh page starts at the top-left; a deep link aligns its heading after
              // render. The timestamp bump (forces a re-render of the same file) is only needed when
              // the file did not change - for a new file it would re-render the old page first.
              ...(isNewFile
                ? { scrollPosition: 0, scrollLeft: 0 }
                : { modificationTimestamp: Date.now() }),
              pendingFragment: fragment ?? null,
            };
            freshTabs.set(activeTabId, updatedTab);
            useTabsStore.setState({ tabs: new Map(freshTabs) });
          }
        }
      } else {
        // Show toast notification for missing file instead of error screen
        const fileName = filePath.split(/[/\\]/).pop() || 'Unknown file';
        const errorMsg = result?.error || 'File not found';
        console.warn('Failed to open linked file:', errorMsg);
        setToast({
          message: `Cannot open "${fileName}": ${errorMsg}`,
          type: 'warning',
        });
      }
    } catch (err) {
      // Show toast notification for errors instead of error screen
      const fileName = filePath.split(/[/\\]/).pop() || 'Unknown file';
      console.error('Error opening linked file:', err);
      setToast({
        message: `Cannot open "${fileName}": ${err instanceof Error ? err.message : 'Unknown error'}`,
        type: 'error',
      });
    }
  };

  /**
   * Open the first document of a folder that is in the store, for every way to open one.
   * A failure is shown to the user, and gives false. When only its first document cannot be
   * read, the folder opens with its overview (issue #32).
   */
  const handleFolderOpened = async (openedPath: string): Promise<boolean> => {
    const { folders, activeFolderId: currentActiveFolderId } = useFoldersStore.getState();
    // The same folder can be written differently, for example in the recent items (issue #32)
    const addedFolder = folders.find(f => isSameFilePath(f.path, openedPath));
    const folderId = addedFolder?.id || currentActiveFolderId;
    const folderPath = addedFolder?.path ?? openedPath;
    let problem: string | null = null;
    try {
      // Mark folder as being initialized to prevent auto-switch
      if (folderId) {
        initializingFoldersRef.current.add(folderId);
      }

      // Get the folder tree to find the first markdown file
      // Limit depth to 5 levels to prevent hanging on large directories
      // Get enabled exclusion patterns as folder names
      const excludedFolders = folderExclusionPatterns
        .filter((p) => p.isEnabled)
        .map((p) => p.pattern);

      const result = await window.electronAPI?.file?.getFolderTree({
        folderPath,
        includeHidden: false,
        maxDepth: 5,
        excludedFolders,
      });

      if (!result?.success || !result.tree) {
        problem = `Cannot open the folder: ${result?.error ?? 'unknown error'}`;
      } else {
        // Get default files settings for priority-based file opening
        const { settings } = useSettingsStore.getState();
        const defaultFilesToOpen = settings.behavior.defaultFilesToOpen;

        // Extract root-level markdown files from the tree (filter out undefined names)
        const rootFiles = (result.tree.children || [])
          .filter((node: any) => node.type === ItemType.FILE && node.name && /\.(md|markdown)$/i.test(node.name))
          .map((node: any) => ({ name: node.name as string, path: node.path as string }));

        // Try to find a matching default file using priority list (case-insensitive)
        const matchedFilename = findDefaultFile(
          rootFiles.map((f: { name: string }) => f.name),
          defaultFilesToOpen
        );

        let firstFilePath: string | null = null;
        if (matchedFilename) {
          // Found a priority match in root
          const matchedFile = rootFiles.find(
            (f: { name: string; path: string }) => f.name.toLowerCase() === matchedFilename.toLowerCase()
          );
          firstFilePath = matchedFile?.path || null;
        }

        // Fallback: If no priority match, use BFS for first markdown file
        if (!firstFilePath) {
          const findFirstMarkdownFile = (rootNode: any): string | null => {
            const queue = [rootNode];

            while (queue.length > 0) {
              const levelSize = queue.length;

              // Process all nodes at current level before going deeper
              for (let i = 0; i < levelSize; i++) {
                const node = queue.shift()!;

                // Check if this node is a markdown file
                if (node.type === ItemType.FILE && /\.(md|markdown)$/i.test(node.name)) {
                  return node.path;
                }

                // Add children to queue for next level
                if (node.children) {
                  queue.push(...node.children);
                }
              }
            }

            return null;
          };

          firstFilePath = findFirstMarkdownFile(result.tree);
        }
        // Read the first file
        const fileResult = firstFilePath
          ? await window.electronAPI?.file?.read({ filePath: firstFilePath })
          : undefined;
        const unreadable = firstFilePath && !(fileResult?.success && fileResult.content !== undefined)
          ? firstFilePath.split(/[/\\]/).pop()
          : undefined;

        // The user can close the folder while it is being read (issue #32)
        if (folderId && !useFoldersStore.getState().folders.some((f) => f.id === folderId)) return true;

        // A document is only shown when it has or gets a tab
        const shownPath = firstFilePath && !unreadable ? firstFilePath : `${folderPath}/[Folder Overview]`;
        const hasTab = Array.from(useTabsStore.getState().tabs.values())
          .some((t) => t.filePath === shownPath && t.folderId === folderId);
        const { allowed, error: limitMessage } = useTabsStore.getState().canAddTab();
        if (!hasTab && !allowed) throw new Error(limitMessage);

        if (unreadable) {
          setToast({ message: `Cannot open "${unreadable}": ${fileResult?.error ?? 'unknown error'}`, type: 'error' });
        }
        const { tabs, addTab } = useTabsStore.getState();

        if (firstFilePath && !unreadable) {
          setCurrentFile(firstFilePath);
          contentCacheRef.current.set(firstFilePath, fileResult.content);
          setCurrentContent(fileResult.content);
          setError(null);

          // Create a tab for this file with the correct folder ID
          // Check ALL tabs for one matching this file in this folder context
          const existingTab = Array.from(tabs.values()).find(t =>
            t.filePath === firstFilePath && t.folderId === folderId
          );

          if (existingTab) {
            // Tab already exists, just set it as active
            const { setActiveTab } = useTabsStore.getState();
            setActiveTab(existingTab.id);
            setShowHome(false); // Hide home page and show file viewer
          } else if (folderId) {
            // Generate deterministic tab ID for this folder file
            const tabId = ensureUniqueTabId(generateFolderFileTabId(folderId, firstFilePath), tabs);
            // Create new tab
            const fileName = firstFilePath.split(/[/\\]/).pop() || 'Untitled';
            const newTab = {
              id: tabId,
              filePath: firstFilePath,
              title: fileName,
              scrollPosition: 0,
              zoomLevel: 100,
              searchState: null,
              modificationTimestamp: Date.now(),
              isDirty: false,
              renderCache: null,
              navigationHistory: [{
                filePath: firstFilePath,
                scrollPosition: 0,
                scrollLeft: 0,
                zoomLevel: 100,
                timestamp: Date.now(),
              }],
              currentHistoryIndex: 0, // Start at position 0 (home)
              forwardHistory: [],
              createdAt: Date.now(),
              folderId: folderId, // Use the folder ID we just got
              isDirectFile: false, // This is from a folder, not a direct file
            };
            addTab(newTab);

            // Set the new tab as active so it's visible
            const { setActiveTab } = useTabsStore.getState();
            setActiveTab(newTab.id);
            setShowHome(false); // Hide home page and show file viewer
          }
        } else {
          // No markdown file to show - create a tab showing folder overview
          console.log('No markdown file to show in folder, creating overview tab');

          const folderName = folderPath.split(/[/\\]/).pop() || 'Folder';
          const overviewPath = `${folderPath}/[Folder Overview]`;

          // Check ALL tabs for folder overview in this folder context
          const existingTab = Array.from(tabs.values()).find(t =>
            t.filePath === overviewPath && t.folderId === folderId
          );

          if (existingTab) {
            // Tab already exists, just set it as active
            const { setActiveTab } = useTabsStore.getState();
            setActiveTab(existingTab.id);
          } else if (folderId) {
            // Generate deterministic tab ID for folder overview
            const tabId = ensureUniqueTabId(generateFolderFileTabId(folderId, overviewPath), tabs);
            const newTab = {
              id: tabId,
              filePath: overviewPath,
              title: `${folderName}/`,
              scrollPosition: 0,
              zoomLevel: 100,
              searchState: null,
              modificationTimestamp: Date.now(),
              isDirty: false,
              renderCache: null,
              navigationHistory: [{
                filePath: overviewPath,
                scrollPosition: 0,
                scrollLeft: 0,
                zoomLevel: 100,
                timestamp: Date.now(),
              }],
              currentHistoryIndex: 0,
              forwardHistory: [],
              createdAt: Date.now(),
              folderId: folderId,
              isDirectFile: false,
            };
            addTab(newTab);

            // Set the new tab as active so it's visible
            const { setActiveTab } = useTabsStore.getState();
            setActiveTab(newTab.id);
          }

          // There is no file behind the overview, so its text has to be in the cache
          let overview: string;
          if (unreadable) {
            overview = `*${unreadable} could not be opened.*\n\nChoose another document in the sidebar.`;
          } else if ((result.tree.children || []).length === 0) {
            overview = '*This folder is empty.*\n\nAdd files to get started.';
          } else {
            overview = '*This folder contains no markdown files.*\n\nCreate a markdown file to get started.';
          }
          overview = `# ${folderName}\n\n${overview}`;
          if (existingTab && contentCacheRef.current.get(overviewPath) !== overview) {
            useTabsStore.getState().invalidateTabCache(existingTab.id);
          }
          contentCacheRef.current.set(overviewPath, overview);
          setCurrentFile(overviewPath);
          setCurrentContent(overview);
          setShowHome(false);
          setError(null);
        }
      }

      // T018: Track folder in recents
      // Skip repositories - they should be tracked separately as 'repo' type
      const { folders: allFolders } = useFoldersStore.getState();
      const isRepository = allFolders.find(f => f.path === folderPath && f.type === 'repository');

      if (!isRepository && !problem) {
        try {
          const folderName = folderPath.split(/[/\\]/).pop() || 'Folder';
          await recentsFavoritesService.addRecent({
            path: folderPath,
            type: ItemType.FOLDER,
            lastOpened: Date.now(),
            displayName: folderName
          });
        } catch (error) {
          console.error('[AppLayout] Failed to track folder in recents:', error);
        }
      }
    } catch (err) {
      console.error('Error auto-opening first file:', err);
      problem = `Cannot open the folder: ${err instanceof Error ? err.message : err}`;
    } finally {
      // Clear initializing flag
      if (folderId) {
        initializingFoldersRef.current.delete(folderId);
      }
    }

    if (problem) {
      setToast({ message: problem, type: 'error' });
    }
    return !problem;
  };

  /**
   * Make a local folder the active one, adding it when it is not open, and open its first
   * document. When that fails, the folders are as they were before (issue #32).
   */
  const addAndOpenFolder = async (newFolder: Folder) => {
    await learnDifferentFiles(newFolder.path);
    const { addFolder, activeFolderId: previousFolderId } = useFoldersStore.getState();
    const openedFolder = findOpenFolder(newFolder.path);
    const folder = openedFolder ?? newFolder;
    if (initializingFoldersRef.current.has(folder.id)) return; // It is being opened already

    // Before the folder becomes active: an active folder without tabs opens its first document too
    initializingFoldersRef.current.add(folder.id);
    addFolder(folder);
    if (await handleFolderOpened(folder.path)) return;
    // The user can open a document from the tree in the meantime, and then the folder stays
    const { tabs, getActiveTab } = useTabsStore.getState();
    if (getActiveTab()?.folderId === folder.id) return;
    const staysOpen = !!openedFolder || Array.from(tabs.values()).some((t) => t.folderId === folder.id);

    const { folders, activeFolderId, removeFolder } = useFoldersStore.getState();
    // Without an earlier folder, one that stays open also stays active (issue #43)
    const canGoBack = previousFolderId ? folders.some((f) => f.id === previousFolderId) : !staysOpen;
    if (activeFolderId === folder.id && canGoBack) {
      useFoldersStore.setState({ activeFolderId: previousFolderId });
    }
    if (!staysOpen) removeFolder(folder.id);
  };

  /** Show one system dialog at a time, and report a failure (issue #32) */
  const chooseAndOpen = async <T,>(
    pick: (onDialogClosed: () => void) => Promise<PickResult<T>>,
    open: (value: T) => Promise<void>
  ) => {
    if (isChoosingRef.current) return;
    isChoosingRef.current = true;
    let isDialogOpen = true;
    const onDialogClosed = () => {
      if (isDialogOpen) isChoosingRef.current = false; // Reading can take long, and may not block the next choice
      isDialogOpen = false;
    };
    const result = await pick(onDialogClosed);
    onDialogClosed(); // Also when the dialog failed
    if (result.status === 'failed') {
      setToast({ message: result.message, type: 'error' });
    } else if (result.status === 'picked') {
      await open(result.value);
    }
  };

  /** Go to a tab that is open, and move its file or folder to the top of the recent items */
  const goToOpenTab = async (tab: Tab, path: string, type: ItemType) => {
    useTabsStore.getState().setActiveTab(tab.id);
    setCurrentFile(tab.filePath); // Home also shows without a current file
    setShowHome(false);
    setError(null);
    if (!contentCacheRef.current.has(tab.filePath)) {
      // Its file was not loaded, for example after an error. Do not show the text of another
      // document in the meantime; a changed tab makes its own file load again.
      setCurrentContent('');
      useTabsStore.getState().invalidateTabCache(tab.id);
    }
    try {
      const displayName = path.split(/[/\\]/).filter(Boolean).pop() || path;
      await recentsFavoritesService.addRecent({ path, type, lastOpened: Date.now(), displayName });
    } catch (error) {
      console.error('[AppLayout] Failed to track in recents:', path, error);
    }
  };

  /** Let the user choose a file. It opens on its own, unless a tab already shows it. */
  const openFile = () => chooseAndOpen(pickFile, async ({ filePath, content }) => {
    await learnDifferentFiles(filePath);
    const tabs = Array.from(useTabsStore.getState().tabs.values()).filter((t) => isSameFilePath(t.filePath, filePath));
    const openTab = tabs.find((t) => t.isDirectFile) ?? tabs[0];
    if (openTab) {
      showNewContent(openTab, content);
      await goToOpenTab(openTab, filePath, ItemType.FILE);
    } else {
      await handleFileOpened(filePath, content, 'direct');
    }
  });

  /** Let the user choose a folder. Its first document opens, unless the folder already has a tab. */
  const openFolder = () => chooseAndOpen(pickFolder, async (folderPath) => {
    await learnDifferentFiles(folderPath);
    const openedFolder = findOpenFolder(folderPath);
    const folder = openedFolder ?? createLocalFolder(folderPath);
    const getFolderTabs = () =>
      Array.from(useTabsStore.getState().tabs.values()).filter((t) => t.folderId === folder.id);
    // An overview stands in for a document, so then the folder is read again
    const isOverview = (tab: Tab) => tab.filePath.endsWith('/[Folder Overview]');
    const openTab = getFolderTabs().find((t) => !isOverview(t));
    if (openTab) {
      useFoldersStore.getState().setActiveFolder(folder.id);
      const wasLoaded = contentCacheRef.current.has(openTab.filePath);
      const isDocument = !openTab.filePath.startsWith('diagram://') && !openTab.filePath.endsWith(']'); // Not a listing
      await goToOpenTab(openTab, folder.path, ItemType.FOLDER);
      if (!isDocument || !wasLoaded) return; // A tab that was not loaded loads its file itself
      // Its file can have changed while another document was showing
      const { filePath } = openTab;
      const result = await window.electronAPI?.file?.read({ filePath });
      const shownTab = useTabsStore.getState().getActiveTab();
      if (shownTab?.id !== openTab.id || shownTab.filePath !== filePath) return;
      if (result?.success && result.content !== undefined) {
        showNewContent(shownTab, result.content);
      } else {
        const fileName = filePath.split(/[/\\]/).pop();
        setToast({ message: `Cannot read "${fileName}" again: ${result?.error ?? 'unknown error'}`, type: 'error' });
      }
      return;
    }

    await addAndOpenFolder(folder);
    const { getActiveTab, removeTab } = useTabsStore.getState();
    const shownTab = getActiveTab();
    if (shownTab?.folderId === folder.id && !isOverview(shownTab)) {
      getFolderTabs().filter(isOverview).forEach((t) => removeTab(t.id)); // Now that there is a document
    }
    if (!openedFolder && useFoldersStore.getState().folders.some((f) => f.id === folder.id)) {
      void watchFolder(folder.path);
    }
  });

  openActionsRef.current = { openFile, openFolder };

  // Issue #40: Home shows only while no tab is active, whatever activates one
  useEffect(() => {
    if (activeTabId) setShowHome(false);
  }, [activeTabId]);

  /**
   * Sync currentFile with active tab's filePath
   * This ensures that when history navigation updates the tab's filePath,
   * the AppLayout's currentFile state triggers file loading
   */
  useEffect(() => {
    if (activeTab && activeTab.filePath && activeTab.filePath !== currentFile) {
      console.log('[AppLayout] Syncing currentFile with tab filePath:', {
        from: currentFile,
        to: activeTab.filePath,
      });
      // Don't mark as manually loaded - let the file load effect handle it
      setCurrentFile(activeTab.filePath);
    }
  }, [activeTab?.filePath, activeTab?.id]);

  /**
   * Load file content when currentFile changes
   * This handles cases where file is selected from tabs
   */
  useEffect(() => {
    if (!currentFile) {
      setCurrentContent('');
      loadingFileRef.current = null;
      return;
    }

    // Skip loading if content was manually set (e.g., from link click)
    if (contentLoadedManually.current) {
      contentLoadedManually.current = false;
      return;
    }

    // Skip loading for virtual paths (e.g., diagram:// tabs handled by DiagramTabView)
    if (currentFile.startsWith('diagram://')) {
      return;
    }

    const loadFile = async () => {
      // Track which file we're loading to prevent race conditions
      const fileToLoad = currentFile;
      loadingFileRef.current = fileToLoad;

      // Check if content is already cached (e.g., from directory listing)
      const cachedContent = contentCacheRef.current.get(fileToLoad);
      if (cachedContent !== undefined) {
        console.log('[AppLayout] Using cached content for:', fileToLoad);
        setCurrentContent(cachedContent);
        setIsLoading(false);
        setError(null);
        return;
      }

      setIsLoading(true);
      setError(null);

      try {
        // Check if active tab belongs to a repository folder
        const activeFolder = activeTab?.folderId
          ? folders.find(f => f.id === activeTab.folderId)
          : null;

        console.log('[AppLayout] loadFile - activeFolder check:', {
          fileToLoad,
          hasActiveTab: !!activeTab,
          activeFolderId: activeTab?.folderId,
          foundFolder: !!activeFolder,
          folderType: activeFolder?.type,
          isRepository: activeFolder?.type === 'repository',
          hasGitAPI: !!window.git,
          repositoryId: activeFolder?.repositoryId,
          currentBranch: activeFolder?.currentBranch,
        });

        let result;
        if (activeFolder?.type === 'repository') {
          // Load file from repository using Git API
          console.log('[AppLayout] Using Git API to fetch file:', {
            repositoryId: activeFolder.repositoryId,
            filePath: fileToLoad,
            branch: activeFolder.currentBranch,
          });

          result = await window.git?.repo?.fetchFile({
            repositoryId: activeFolder.repositoryId!,
            filePath: fileToLoad,
            branch: activeFolder.currentBranch!,
          });

          console.log('[AppLayout] Git API result:', {
            success: result?.success,
            hasData: !!result?.data,
            hasContent: !!(result?.data?.content || result?.content),
            error: result?.error,
          });
        } else {
          // Load file from local file system
          console.log('[AppLayout] Using file system API to read file:', fileToLoad);
          result = await window.electronAPI?.file?.read({ filePath: fileToLoad });
        }

        // Only update content if this is still the current file being displayed
        if (loadingFileRef.current === fileToLoad && currentFile === fileToLoad) {
          if (result?.success && (result.content !== undefined || result.data?.content !== undefined)) {
            const content = result.content !== undefined ? result.content : result.data.content;
            // Cache the content by filePath
            contentCacheRef.current.set(fileToLoad, content);
            setCurrentContent(content);
            console.log('[AppLayout] Cached content for:', fileToLoad, 'length:', content.length);
          } else {
            openAgainRef.current = null;
            setError(result?.error?.message || result?.error || 'Failed to load file');
          }
        }
      } catch (err) {
        // Only update error if this is still the current file
        if (loadingFileRef.current === fileToLoad && currentFile === fileToLoad) {
          console.error('Error loading file:', err);
          openAgainRef.current = null;
          setError(err instanceof Error ? err.message : 'Unknown error');
        }
      } finally {
        // Only clear loading if this is still the current file
        if (loadingFileRef.current === fileToLoad && currentFile === fileToLoad) {
          setIsLoading(false);
        }
      }
    };

    loadFile();
  }, [currentFile, activeTab, folders, readAttempt]);

  useEffect(() => {
    if (!error) openAgainRef.current = null;
  }, [error]);

  const retryReading = async () => {
    if (isOpeningAgainRef.current) return; // A drive can be slow to answer
    if (openAgainRef.current) {
      isOpeningAgainRef.current = true;
      try {
        await openAgainRef.current();
      } finally {
        isOpeningAgainRef.current = false;
      }
    } else if (currentFile) {
      contentLoadedManually.current = false;
      // What is remembered is older than the error. A listing or an overview has no file to read.
      if (!currentFile.endsWith(']')) contentCacheRef.current.delete(currentFile);
      setReadAttempt((attempt) => attempt + 1);
    }
  };

  // Check if we should show UI elements
  const hasTabs = tabs.size > 0;
  const hasFolders = folders.length > 0;
  const hasContent = hasTabs || hasFolders;

  // Issue #81: whether the outline shows
  const isDocumentShown = !showHome && !!currentFile && !currentFile.startsWith('diagram://');
  const outline = useOutlineVisibility(isDocumentShown ? currentFile : null, showSidebar);
  outlineRef.current = outline;

  // Get content from cache for current file (prevents stale content from being passed to MarkdownViewer)
  const contentForCurrentFile = currentFile ? (contentCacheRef.current.get(currentFile) ?? currentContent) : currentContent;

  // Issue #29: a tab store update renders synchronously, before React applies a pending
  // `currentFile` change. In that one render the viewer still shows the previous file, so the
  // tab's scroll position, modification timestamp and pending fragment (which belong to the new
  // file) must not reach it - they would re-render or reset the page on screen and its scroll
  // events would then be recorded against the new tab. The viewer keeps the props of the file it
  // is showing until the tab and `currentFile` agree again.
  const tabMatchesCurrentFile = !!activeTab && !!currentFile && activeTab.filePath === currentFile;
  const viewerTabPropsRef = useRef<{
    scrollTop?: number;
    scrollLeft?: number;
    modificationTimestamp?: number;
    pendingFragment: string | null;
  }>({ pendingFragment: null });
  if (tabMatchesCurrentFile && activeTab) {
    viewerTabPropsRef.current = {
      scrollTop: activeTab.scrollPosition,
      scrollLeft: activeTab.scrollLeft,
      modificationTimestamp: activeTab.modificationTimestamp,
      pendingFragment: activeTab.pendingFragment ?? null,
    };
  }
  const viewerTabProps = viewerTabPropsRef.current;
  console.log('[AppLayout] Rendering with:', {
    currentFile,
    currentContentLength: currentContent.length,
    cachedContentLength: contentForCurrentFile.length,
    isFromCache: currentFile ? contentCacheRef.current.has(currentFile) : false,
    activeFolderId,
    foldersCount: folders.length,
    tabsCount: tabs.size,
  });

  return (
    <div className="app-layout">
      {/* T159: Custom Title Bar */}
      <TitleBar />

      <div className="app-layout__content">
        {/* Only show sidebar if there are tabs or folders */}
        {showSidebar && hasContent && (
          <div
            className={`sidebar ${sidebarWidth < 200 ? 'sidebar--narrow' : ''}`}
            style={{ width: `${sidebarWidth}px` }}
          >
            <div className="sidebar-header">
            {/* T111-T113: Folder Switcher */}
            {folders.length > 0 && <FolderSwitcher onOpenFolder={openFolder} />}

            {/* Sidebar view toggle: Files / History / Search */}
            {tabs.size > 0 && (
              <div className="sidebar-view-toggle">
                <button
                  className={`sidebar-view-toggle__button ${sidebarView === 'files' ? 'sidebar-view-toggle__button--active' : ''}`}
                  onClick={() => setSidebarView('files')}
                  title="Show File Tree"
                  type="button"
                  data-sidebar-width={sidebarWidth}
                >
                  <span className="sidebar-view-toggle__icon">📁</span>
                  <span className="sidebar-view-toggle__text">Files</span>
                </button>
                <button
                  className={`sidebar-view-toggle__button ${sidebarView === 'history' ? 'sidebar-view-toggle__button--active' : ''}`}
                  onClick={() => setSidebarView('history')}
                  title="Show Navigation History"
                  type="button"
                  data-sidebar-width={sidebarWidth}
                >
                  <span className="sidebar-view-toggle__icon">🕐</span>
                  <span className="sidebar-view-toggle__text">History</span>
                </button>
                <button
                  className={`sidebar-view-toggle__button ${sidebarView === 'search' ? 'sidebar-view-toggle__button--active' : ''}`}
                  onClick={() => setSidebarView('search')}
                  title="Search in Files"
                  type="button"
                  data-sidebar-width={sidebarWidth}
                >
                  <span className="sidebar-view-toggle__icon">🔍</span>
                  <span className="sidebar-view-toggle__text">Search</span>
                </button>
              </div>
            )}
          </div>
          <div className="sidebar-content">
            {/* Show Search Panel when search view is active */}
            {sidebarView === 'search' && (
              <SearchResults
                isVisible={true}
                onClose={handleCloseSearchPanel}
                onSearch={handleSearchInFiles}
                onCancel={handleCancelSearch}
                onResultClick={handleSearchResultClick}
              />
            )}

            {/* Show History Panel when history view is active */}
            {sidebarView === 'history' && tabs.size > 0 && (
              <HistoryPanel
                onHistoryEntryClick={(index) => {
                  // Navigate to the selected history entry
                  const { activeTabId, navigateToIndex } = useTabsStore.getState();
                  if (activeTabId) {
                    const entry = navigateToIndex(activeTabId, index);
                    if (entry) {
                      window.dispatchEvent(new CustomEvent('navigate-to-history', { detail: entry }));
                    }
                  }
                }}
              />
            )}

            {/* Show File Tree when files view is active */}
            {sidebarView === 'files' && (() => {
              const activeTabId = useTabsStore.getState().activeTabId;
              const activeTab = tabs.size > 0 ? Array.from(tabs.values()).find(t => t.id === activeTabId) : null;
              const isDirectFile = activeTab?.isDirectFile === true;

              console.log('[AppLayout] Sidebar files view - checking modes:', {
                tabsCount: tabs.size,
                activeFolderId,
                isDirectFile,
                activeTabFolderId: activeTab?.folderId,
              });

              // Mode 1: Nothing open (no tabs AND no active folder)
              if (tabs.size === 0 && !activeFolderId) {
                return (
                  <div className="sidebar-placeholder">
                    <p>No files or folders open</p>
                    <p className="sidebar-hint">Open a file or folder to get started</p>
                  </div>
                );
              }

              // Mode 2: Direct file mode
              if (isDirectFile) {
                const directFileTabs = Array.from(tabs.values()).filter(t => t.isDirectFile);
                const { setActiveTab } = useTabsStore.getState();

                const handleOpenFolderForFile = async () => {
                  if (!activeTab) return;

                  try {
                    const filePath = diagramOf(activeTab.filePath)?.documentPath ?? activeTab.filePath;
                    // Get the folder path from the file path
                    const folderPath = filePath.split(/[/\\]/).slice(0, -1).join(filePath.includes('\\') ? '\\' : '/');
                    const folderName = folderPath.split(/[\\/]/).pop() || 'Untitled';

                    // Check if this folder is already open
                    await learnDifferentFiles(folderPath);
                    const { folders, addFolder, setActiveFolder } = useFoldersStore.getState();
                    const existingFolder = folders.find(f => isSameFilePath(f.path, folderPath));

                    let folderId: string;

                    if (existingFolder) {
                      // Folder already exists, just use it
                      folderId = existingFolder.id;
                      setActiveFolder(folderId);
                    } else {
                      // Create new folder
                      const fileName = filePath.split(/[\\/]/).pop() || 'Untitled';
                      const newFolder: Folder = {
                        id: `folder-${Date.now()}`,
                        path: folderPath,
                        displayName: folderName,
                        type: 'local',
                        fileTreeState: {
                          expandedDirectories: new Set<string>(),
                          scrollPosition: 0,
                          selectedPath: filePath, // Select the current file
                        },
                        activeFolderId: null,
                        tabCollection: [],
                        activeTabId: null,
                        recentFiles: [{
                          id: `recent-${Date.now()}`,
                          path: filePath,
                          type: ItemType.FILE,
                          displayName: fileName,
                          lastAccessedAt: Date.now(),
                          folderId: null,
                        }],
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
                        createdAt: Date.now(),
                        lastAccessedAt: Date.now(),
                      };

                      folderId = addFolder(newFolder).id;

                      // Start watching the folder
                      console.log('[AppLayout] Starting folder watch setup for:', folderPath);
                      try {
                        const watchResult = await window.electronAPI?.file?.watchFolder({
                          folderPath,
                          filePatterns: ['*.md', '*.markdown', '**/*.md', '**/*.markdown'],
                          ignorePatterns: ['**/node_modules/**', '**/.git/**'],
                          debounceMs: 300,
                        });

                        console.log('[AppLayout] Watch result:', watchResult);
                        if (watchResult?.success && watchResult.watcherId) {
                          console.log(`[AppLayout] Started watching folder: ${folderPath} (ID: ${watchResult.watcherId})`);
                        } else {
                          console.error('[AppLayout] Watch failed:', watchResult);
                        }
                      } catch (err) {
                        console.error('[AppLayout] Failed to start watching folder:', err);
                      }
                    }

                    // A diagram or an image goes with its document
                    const isInFolder = (tab: Tab) => !!tab.isDirectFile
                      && (diagramOf(tab.filePath)?.documentPath ?? tab.filePath).startsWith(folderPath);

                    // Convert all direct file tabs for files in this folder to folder-associated tabs
                    const tabsStore = useTabsStore.getState();
                    const tabsToConvert = Array.from(tabsStore.tabs.values()).filter(
                      isInFolder
                    );

                    // Update each tab to associate it with the folder
                    tabsStore.tabs.forEach((tab) => {
                      if (isInFolder(tab)) {
                        const diagram = diagramOf(tab.filePath);
                        if (diagram) diagram.folderId = folderId;
                        const updatedTab = {
                          ...tab,
                          folderId: folderId,
                          isDirectFile: false,
                        };
                        tabsStore.tabs.set(tab.id, updatedTab);
                      }
                    });

                    // Trigger a re-render by updating the store
                    useTabsStore.setState({ tabs: new Map(tabsStore.tabs) });

                    console.log(`Opened folder for file: ${folderPath}, converted ${tabsToConvert.length} tab(s)`);
                  } catch (err) {
                    console.error('Error opening folder for file:', err);
                  }
                };

                return (
                  <div className="sidebar-direct-file-mode">
                    <div className="sidebar-direct-file-content">
                      <span className="sidebar-direct-file-icon">📄</span>
                      <h3 className="sidebar-direct-file-title">Direct File Mode</h3>
                      <p className="sidebar-direct-file-message">
                        This file was opened directly, not from a folder.
                      </p>

                      <button
                        className="sidebar-open-folder-button"
                        onClick={handleOpenFolderForFile}
                        type="button"
                      >
                        📁 Open Folder for This File
                      </button>

                      {/* List of open direct files */}
                      {directFileTabs.length > 0 && (
                        <div className="sidebar-open-files">
                          <h4 className="sidebar-open-files-title">Open Files ({directFileTabs.length})</h4>
                          <div className="sidebar-open-files-list">
                            {directFileTabs.map((tab) => (
                              <div
                                key={tab.id}
                                className={`sidebar-open-file-item ${tab.id === activeTabId ? 'sidebar-open-file-item--active' : ''}`}
                                onClick={() => setActiveTab(tab.id)}
                                title={tab.filePath}
                              >
                                <span className="sidebar-open-file-icon">📄</span>
                                <span className="sidebar-open-file-name">{tab.title}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      <p className="sidebar-direct-file-hint">
                        Opening a folder will enable file navigation and folder features.
                      </p>
                    </div>
                  </div>
                );
              }

              // Mode 3: Folder mode
              console.log('[AppLayout] Mode 3 check - activeFolderId:', activeFolderId);
              if (activeFolderId) {
                console.log('[AppLayout] Rendering FileTree for folder:', activeFolderId);
                return (
                  <FileTree
                    folderId={activeFolderId}
                    revealRequest={revealRequest}
                    onRevealHandled={handleRevealHandled}
                    onFileSelect={async function selectFile(filePath: string): Promise<void> {
                      try {
                        // Single click: Navigate within current tab, add to history
                        const activeFolder = folders.find(f => f.id === activeFolderId);
                        let fileContent: string | undefined = undefined;

                        console.log('[AppLayout] onFileSelect - navigating to:', filePath);

                        if (activeFolder?.type === 'repository') {
                          // Load file from repository using Git API
                          const result = await window.git?.repo?.fetchFile({
                            repositoryId: activeFolder.repositoryId!,
                            filePath: filePath,
                            branch: activeFolder.currentBranch!,
                          });

                          if (result?.success && result.data && result.data.content !== undefined) {
                            fileContent = result.data.content;
                          }
                        } else {
                          // Load file from local file system
                          const result = await window.electronAPI?.file?.read({ filePath });
                          if (result?.success && result.content !== undefined) {
                            fileContent = result.content;
                          }
                        }

                        if (fileContent !== undefined) {
                          contentLoadedManually.current = true;
                          setIsLoading(false);
                          setError(null);

                          // Add to current tab's history
                          const { activeTabId, tabs, addHistoryEntry, updateTabZoomLevel } = useTabsStore.getState();

                          if (activeTabId) {
                            const currentTab = tabs.get(activeTabId);

                            // Add the NEW file to history if navigating to a different file
                            if (currentTab && currentTab.filePath && currentTab.filePath !== filePath) {
                              // Save current file's state to history
                              const viewer = document.querySelector('.markdown-viewer') as HTMLElement;
                              const currentScrollTop = viewer?.scrollTop || currentTab.scrollPosition || 0;
                              const currentScrollLeft = viewer?.scrollLeft || currentTab.scrollLeft || 0;
                              addHistoryEntry(activeTabId, {
                                filePath: currentTab.filePath,
                                scrollPosition: currentScrollTop,
                                scrollLeft: currentScrollLeft,
                                zoomLevel: currentTab.zoomLevel || 100,
                                timestamp: Date.now(),
                              });

                              // Add new file to history
                              addHistoryEntry(activeTabId, {
                                filePath: filePath,
                                scrollPosition: 0,
                                scrollLeft: 0,
                                zoomLevel: 100,
                                timestamp: Date.now(),
                              });

                              // Reset zoom for new file
                              updateTabZoomLevel(activeTabId, 100);
                            }
                          }

                          // Update file and content
                          setCurrentFile(filePath);
                          contentCacheRef.current.set(filePath, fileContent);
                          setCurrentContent(fileContent);

                          // Update active tab's file path
                          if (activeTabId) {
                            const { tabs: freshTabs } = useTabsStore.getState();
                            const freshTab = freshTabs.get(activeTabId);
                            if (freshTab) {
                              const fileName = filePath.split(/[/\\]/).pop() || 'Untitled';
                              const updatedTab = {
                                ...freshTab,
                                filePath: filePath,
                                title: fileName,
                                folderId: activeFolderId,
                                // Issue #29: a page opened fresh into the tab starts at the top-left
                                ...(freshTab.filePath !== filePath ? { scrollPosition: 0, scrollLeft: 0, pendingFragment: null } : {}),
                              };
                              freshTabs.set(activeTabId, updatedTab);
                              useTabsStore.setState({ tabs: new Map(freshTabs) });
                            }
                          } else {
                            // Home is showing or every tab is closed: there is no tab to
                            // navigate in, so open the file in one (issue #37)
                            const openedTab = await useTabsStore.getState().openFileInNewTab(filePath, activeFolderId);
                            if (openedTab) setShowHome(false);
                          }
                        } else {
                          openAgainRef.current = () => selectFile(filePath);
                          setError('Failed to load file');
                        }
                      } catch (error) {
                        console.error('[AppLayout] Error in onFileSelect:', error);
                        openAgainRef.current = () => selectFile(filePath);
                        setError('Failed to load file');
                        setIsLoading(false);
                      }
                    }}
                    onFileOpen={async (filePath) => {
                      // Double-click: Same as single click (navigate within current tab)
                      // Trigger the same handler
                      const fileTree = document.querySelector('.file-tree');
                      if (fileTree) {
                        fileTree.dispatchEvent(new CustomEvent('file-select', { detail: { filePath } }));
                      }
                    }}
                  />
                );
              }

              // Fallback
              console.log('[AppLayout] Fallback - no folder selected, showing placeholder');
              return (
                <div className="sidebar-placeholder">
                  <p>No folder selected</p>
                  <p className="sidebar-hint">Open a folder to see files</p>
                </div>
              );
            })()}
          </div>
          {/* Issue #25: outline stacked under the file tree when docked left (hidden with the sidebar) */}
          {outline.isVisible && outlinePosition === 'left' && (
            <>
              <div
                className="sidebar-outline-divider"
                onMouseDown={handleOutlineDividerResize}
                role="separator"
                aria-orientation="horizontal"
                aria-label="Resize outline"
              />
              <OutlinePanel
                variant="stacked"
                tabId={activeTabId}
                onClose={() => useOutlineStore.getState().setShowOutline(false)}
              />
            </>
          )}
          <div className="sidebar-resize-handle" onMouseDown={handleSidebarResize}></div>
          </div>
        )}

        <div className="main-content" ref={mainContentRef} onContextMenu={(e) => {
          // T054: Show copy context menu on right-click when text is selected
          const selectionService = getTextSelectionService();
          if (selectionService.hasSelection(mainContentRef.current || undefined)) {
            e.preventDefault();
            setContextMenuPosition({ x: e.clientX, y: e.clientY });
            setShowCopyContextMenu(true);
          }
        }}>
        {/* T060, T063a-T063o: TabBar with enhanced features - only show if there are tabs */}
        {hasTabs && (
          <TabBar
            onTabClick={(tabId) => {
              setShowHome(false); // Hide home when clicking a regular tab
              const { getTab, setActiveTab } = useTabsStore.getState();
              const tab = getTab(tabId);
              if (tab) {
                // IMPORTANT: Set active tab first, then update file
                setActiveTab(tabId);
                setCurrentFile(tab.filePath);
              }
            }}
            onTabClose={(tabId) => {
              // If closing the active tab, switch to another tab
              const { activeTabId, tabs } = useTabsStore.getState();
              if (tabId === activeTabId && tabs.size > 1) {
                const remainingTabs = Array.from(tabs.values()).filter(t => t.id !== tabId);
                if (remainingTabs.length > 0) {
                  setCurrentFile(remainingTabs[0].filePath);
                }
              }
            }}
            onHomeClick={() => {
              setShowHome(true);
              setCurrentFile(null); // Clear current file to ensure home is shown
              // Deselect any active tab
              const { setActiveTab } = useTabsStore.getState();
              setActiveTab(null);
            }}
            isHomeActive={showHome}
            outline={outline}
          />
        )}

        <div className="main-content__row">
        <div className="editor-area">
          {showHome || !currentFile ? (
            <Home
              onOpenFile={openFile}
              onOpenFolder={openFolder}
              onFileOpened={handleFileOpened}
              onFolderOpened={addAndOpenFolder}
              onConnectRepository={() => setShowRepoConnect(true)}
              onRepositoryConnected={async (connectedRepository) => {
                // Same logic as RepoConnectDialog's onConnected
                if (!connectedRepository) {
                  console.error('[AppLayout] No connected repository data received');
                  return;
                }

                console.log('[AppLayout] Repository connected from Home:', {
                  repositoryId: connectedRepository.repositoryId,
                  currentBranch: connectedRepository.currentBranch,
                  displayName: connectedRepository.displayName,
                });

                // Check if this repository/branch combination is already open
                const { folders, addFolder, setActiveFolder } = useFoldersStore.getState();
                const targetFolderId = `repo:${connectedRepository.repositoryId}:${connectedRepository.currentBranch}`;

                const existingFolder = folders.find(f => f.id === targetFolderId);

                if (existingFolder) {
                  // This exact repo/branch is already open - activate it
                  setActiveFolder(targetFolderId);

                  // Find and activate the first tab for this folder
                  const { tabs, setActiveTab } = useTabsStore.getState();
                  const folderTabs = Array.from(tabs.values()).filter(tab => tab.folderId === targetFolderId);

                  if (folderTabs.length > 0) {
                    setActiveTab(folderTabs[0].id);
                    setCurrentFile(folderTabs[0].filePath);
                    setShowHome(false);

                    setToast({
                      message: `${existingFolder.displayName} is already open. Switched to existing tab.`,
                      type: 'info',
                    });
                  } else {
                    setToast({
                      message: `${existingFolder.displayName} is already open. Folder activated.`,
                      type: 'info',
                    });
                  }

                  return;
                }

                // Check if same repository but different branch is open
                const sameRepoFolder = folders.find(
                  f => f.type === 'repository' && f.repositoryId === connectedRepository.repositoryId
                );

                if (sameRepoFolder) {
                  // Use openRepositoryBranch for consistency
                  const { openRepositoryBranch } = useFoldersStore.getState();
                  const newFolder = await openRepositoryBranch(
                    connectedRepository.repositoryId,
                    connectedRepository.currentBranch
                  );

                  if (newFolder) {
                    setToast({
                      message: `Opened ${connectedRepository.displayName} (${connectedRepository.currentBranch})`,
                      type: 'success',
                    });

                    // Track this branch in recents
                    try {
                      const pathWithBranch = `${connectedRepository.url}#${connectedRepository.currentBranch}`;
                      await addRecent({
                        path: pathWithBranch,
                        type: ItemType.REPO,
                        displayName: `${connectedRepository.displayName} (${connectedRepository.currentBranch})`
                      });
                    } catch (error) {
                      console.error('[AppLayout] Failed to track repository branch in recents:', error);
                    }
                  } else {
                    // Branch opening failed - show confirmation dialog instead of auto-removing
                    setRepoRemoveConfirm({
                      show: true,
                      url: connectedRepository.url,
                      branch: connectedRepository.currentBranch,
                      displayName: connectedRepository.displayName,
                      errorMessage: 'Failed to load repository branch',
                    });
                  }

                  return;
                }

                // Create a folder entry for the repository (first branch only)
                const repoFolder: Folder = {
                  id: `repo:${connectedRepository.repositoryId}:${connectedRepository.currentBranch}`,
                  path: connectedRepository.url,
                  displayName: `${connectedRepository.displayName} (${connectedRepository.currentBranch})`,
                  type: 'repository',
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
                  createdAt: Date.now(),
                  lastAccessedAt: Date.now(),
                  repositoryId: connectedRepository.repositoryId,
                  repositoryUrl: connectedRepository.url,
                  currentBranch: connectedRepository.currentBranch,
                  defaultBranch: connectedRepository.defaultBranch,
                  repositoryMetadata: {
                    branches: connectedRepository.branches.map(b => ({
                      name: b.name,
                      isDefault: b.isDefault,
                      sha: b.sha
                    })),
                  },
                };

                addFolder(repoFolder);
                setActiveFolder(repoFolder.id);

                // Fetch the file tree and open the first markdown file
                try {
                  console.log('[AppLayout] Home onRepositoryConnected - Fetching tree for branch:', connectedRepository.currentBranch);
                  const treeResult = await window.git?.repo?.fetchTree({
                    repositoryId: connectedRepository.repositoryId,
                    branch: connectedRepository.currentBranch,
                    markdownOnly: true,
                  });

                  console.log('[AppLayout] Home onRepositoryConnected - Tree fetch result:', {
                    success: treeResult?.success,
                    hasData: !!treeResult?.data,
                    hasTree: !!treeResult?.data?.tree,
                    treeLength: treeResult?.data?.tree?.length,
                  });

                  if (treeResult?.success && treeResult.data?.tree) {
                    // Get default files settings for priority-based file opening
                    const { settings } = useSettingsStore.getState();
                    const defaultFilesToOpen = settings.behavior.defaultFilesToOpen;

                    // Extract root-level markdown files from the tree
                    // Root files are those without '/' in the path (at repository root)
                    const rootFiles = treeResult.data.tree
                      .filter((node: any) => node.type === ItemType.FILE && node.isMarkdown && !node.path.includes('/'))
                      .map((node: any) => ({ name: node.path.split('/').pop() || node.path, path: node.path }));

                    // Try to find a matching default file using priority list (case-insensitive)
                    const matchedFilename = findDefaultFile(
                      rootFiles.map((f: { name: string }) => f.name),
                      defaultFilesToOpen
                    );

                    let firstFilePath: string | null = null;
                    if (matchedFilename) {
                      // Found a priority match in root
                      const matchedFile = rootFiles.find(
                        (f: { name: string; path: string }) => f.name.toLowerCase() === matchedFilename.toLowerCase()
                      );
                      firstFilePath = matchedFile?.path || null;
                    }

                    // Fallback: If no priority match, use BFS for first markdown file
                    if (!firstFilePath) {
                      const findFirstMarkdownFile = (nodes: any[]): string | null => {
                        const queue = [...nodes];

                        while (queue.length > 0) {
                          const levelSize = queue.length;

                          // Process all nodes at current level before going deeper
                          for (let i = 0; i < levelSize; i++) {
                            const node = queue.shift()!;

                            // Check if this node is a markdown file
                            if (node.type === ItemType.FILE && node.isMarkdown) {
                              return node.path;
                            }

                            // Add children to queue for next level
                            if (node.children) {
                              queue.push(...node.children);
                            }
                          }
                        }

                        return null;
                      };

                      firstFilePath = findFirstMarkdownFile(treeResult.data.tree);
                    }

                    console.log('[AppLayout] Home onRepositoryConnected - First markdown file:', firstFilePath);

                    if (firstFilePath) {
                      // Fetch the first file's content
                      console.log('[AppLayout] Home onRepositoryConnected - Fetching file content for:', firstFilePath);
                      const fileResult = await window.git?.repo?.fetchFile({
                        repositoryId: connectedRepository.repositoryId,
                        filePath: firstFilePath,
                        branch: connectedRepository.currentBranch,
                      });

                      console.log('[AppLayout] Home onRepositoryConnected - File fetch result:', {
                        success: fileResult?.success,
                        hasData: !!fileResult?.data,
                        error: fileResult?.error,
                      });

                      if (fileResult?.success && fileResult.data) {
                        const { tabs, addTab, setActiveTab } = useTabsStore.getState();

                        console.log('[AppLayout] Home onRepositoryConnected - Creating tab for branch:', connectedRepository.currentBranch);
                        console.log('[AppLayout] Home onRepositoryConnected - Folder ID:', repoFolder.id);
                        console.log('[AppLayout] Home onRepositoryConnected - Existing tabs count:', tabs.size);

                        // Check ALL tabs for one matching this file in this repository folder context
                        const existingTab = Array.from(tabs.values()).find(t =>
                          t.filePath === firstFilePath && t.folderId === repoFolder.id
                        );

                        if (existingTab) {
                          // Tab already exists, just set it as active
                          setActiveTab(existingTab.id);
                          console.log('[AppLayout] Home onRepositoryConnected - Reusing existing tab:', {
                            tabId: existingTab.id,
                            folderId: existingTab.folderId,
                            filePath: existingTab.filePath,
                          });
                        } else {
                          // Generate deterministic tab ID for repo file
                          const tabId = generateRepoFileTabId(
                            connectedRepository.repositoryId,
                            connectedRepository.currentBranch,
                            firstFilePath
                          );
                          // Create a tab for this file
                          const fileName = firstFilePath.split('/').pop() || 'Untitled';
                          const newTab = {
                            id: tabId,
                            filePath: firstFilePath,
                            title: fileName,
                            scrollPosition: 0,
                            zoomLevel: 100,
                            searchState: null,
                            modificationTimestamp: Date.now(),
                            isDirty: false,
                            renderCache: null,
                            navigationHistory: [{
                              filePath: firstFilePath,
                              scrollPosition: 0,
                              scrollLeft: 0,
                              zoomLevel: 100,
                              timestamp: Date.now(),
                            }],
                            currentHistoryIndex: 0,
                            forwardHistory: [],
                            createdAt: Date.now(),
                            folderId: repoFolder.id,
                            isDirectFile: false,
                          };

                          addTab(newTab);
                          setActiveTab(newTab.id);
                          setShowHome(false); // Hide home page and show file viewer

                          console.log('[AppLayout] Home onRepositoryConnected - Tab created and activated:', {
                            tabId: newTab.id,
                            folderId: newTab.folderId,
                            filePath: newTab.filePath,
                          });
                        }

                        // Set the file content
                        setCurrentFile(firstFilePath);
                        contentCacheRef.current.set(firstFilePath, fileResult.data.content);
                        setCurrentContent(fileResult.data.content);
                        setError(null);

                        console.log('[AppLayout] Home onRepositoryConnected - File content set for tab');

                        // Track repository in recents
                        try {
                          // Include branch in path so each branch is tracked separately
                          const pathWithBranch = `${connectedRepository.url}#${connectedRepository.currentBranch}`;
                          await addRecent({
                            path: pathWithBranch,
                            type: ItemType.REPO,
                            displayName: `${connectedRepository.displayName} (${connectedRepository.currentBranch})`
                          });
                        } catch (error) {
                          console.error('[AppLayout] Home onRepositoryConnected - Failed to track repository in recents:', error);
                        }
                      } else {
                        console.warn('[AppLayout] Home onRepositoryConnected - Failed to fetch file or no data:', fileResult?.error);
                      }
                    } else {
                      console.warn('[AppLayout] Home onRepositoryConnected - No markdown files found in tree');
                    }
                  } else {
                    console.warn('[AppLayout] Home onRepositoryConnected - Tree fetch failed or no data:', treeResult?.error);

                    // Tree fetch failed - clean up the folder but ask user about removal from recents
                    const { removeFolder } = useFoldersStore.getState();
                    removeFolder(repoFolder.id);

                    // Show confirmation dialog instead of auto-removing
                    const errorMsg = treeResult?.error?.message || 'Failed to load repository';
                    setRepoRemoveConfirm({
                      show: true,
                      url: connectedRepository.url,
                      branch: connectedRepository.currentBranch,
                      displayName: connectedRepository.displayName,
                      errorMessage: errorMsg,
                    });

                    return; // Don't show success toast
                  }
                } catch (err) {
                  console.error('[AppLayout] Home onRepositoryConnected - Error loading first repository file:', err);

                  // Clean up the folder but ask user about removal from recents
                  const { removeFolder } = useFoldersStore.getState();
                  removeFolder(repoFolder.id);

                  // Show confirmation dialog instead of auto-removing
                  const errorMsg = err instanceof Error ? err.message : 'Unknown error';
                  setRepoRemoveConfirm({
                    show: true,
                    url: connectedRepository.url,
                    branch: connectedRepository.currentBranch,
                    displayName: connectedRepository.displayName,
                    errorMessage: errorMsg,
                  });

                  return; // Don't show success toast
                }

                setToast({
                  message: `Connected to ${connectedRepository.displayName} (${connectedRepository.currentBranch})`,
                  type: 'success',
                });
              }}
            />
          ) : currentFile?.startsWith('diagram://') ? (
            <DiagramTabView
              key={activeTabId} // Each tab has its own size and links
              imageSrc={diagramOf(activeTab?.filePath)?.imageSrc}
              svgContent={diagramOf(activeTab?.filePath)?.svgContent || ''}
              mermaidCode={diagramOf(activeTab?.filePath)?.mermaidCode || ''}
              documentPath={diagramOf(activeTab?.filePath)?.documentPath}
              folderId={diagramOf(activeTab?.filePath)?.folderId}
              isFitted={diagramOf(activeTab?.filePath)?.isFitted}
              onFitted={() => {
                const data = diagramOf(activeTab?.filePath);
                if (data) data.isFitted = true;
              }}
            />
          ) : (
            <MarkdownViewer
              // The error screen replaces the page, so the page is drawn afresh after it (issue #32)
              key={error ? 'error' : 'document'}
              content={contentForCurrentFile}
              filePath={currentFile}
              isLoading={isLoading}
              error={error}
              onRetry={retryReading}
              zoomLevel={activeTab?.zoomLevel || 100}
              scrollTop={viewerTabProps.scrollTop}
              scrollLeft={viewerTabProps.scrollLeft}
              modificationTimestamp={viewerTabProps.modificationTimestamp}
              onRenderComplete={handleRenderComplete}
              onFileLink={handleLinkClick}
              // Only once the text is that of the file itself (issue #36)
              pendingFragment={currentFile && contentCacheRef.current.has(currentFile) ? viewerTabProps.pendingFragment : null}
              onPendingFragmentApplied={handlePendingFragmentApplied}
              onScrollChange={(scrollTop, scrollLeft) => {
                // Save scroll positions to BOTH tab state AND current history entry
                console.log('[onScrollChange] Called with:', { scrollTop, scrollLeft, activeTabId });
                if (activeTabId) {
                  const { tabs } = useTabsStore.getState();
                  const tab = tabs.get(activeTabId);
                  console.log('[onScrollChange] Tab state:', {
                    hasTab: !!tab,
                    currentIndex: tab?.currentHistoryIndex,
                    historyLength: tab?.navigationHistory?.length
                  });
                  if (tab) {
                    // Update both scroll positions in tab state and current history entry
                    // Do this in ONE atomic operation to avoid race conditions
                    const newTabs = new Map(tabs);
                    const history = tab.navigationHistory;
                    const currentIndex = tab.currentHistoryIndex;

                    // Update current history entry immediately (not just on navigation)
                    // Create NEW array with updated entry (don't mutate!)
                    let newHistory = history;
                    if (history && currentIndex >= 0 && currentIndex < history.length) {
                      console.log('[onScrollChange] Updating history entry at index:', currentIndex);
                      newHistory = [...history];
                      newHistory[currentIndex] = {
                        ...history[currentIndex],
                        scrollPosition: scrollTop,
                        scrollLeft: scrollLeft,
                        zoomLevel: tab.zoomLevel || 100,
                      };
                      console.log('[onScrollChange] Updated history entry:', newHistory[currentIndex]);
                    } else {
                      console.warn('[onScrollChange] Cannot update history - invalid state:', {
                        hasHistory: !!history,
                        currentIndex,
                        historyLength: history?.length
                      });
                    }

                    newTabs.set(activeTabId, {
                      ...tab,
                      scrollPosition: Math.max(0, scrollTop),
                      scrollLeft,
                      navigationHistory: newHistory
                    });
                    useTabsStore.setState({ tabs: newTabs });
                  }
                }
              }}
              onZoomChange={handleZoomChange}
            />
          )}
        </div>

        {/* Issue #25: outline panel docked right of the document, below the tab bar so that its button stays in place */}
        {outline.isVisible && outlinePosition === 'right' && (
          <OutlinePanel
            variant="right"
            tabId={activeTabId}
            onClose={() => useOutlineStore.getState().setShowOutline(false)}
          />
        )}
        </div>
        </div>
      </div>

      {/* Toast notification */}
      {toast && (
        <Toast
          key={toast.id}
          message={toast.message}
          type={toast.type}
          onClose={() => setShownToast((shown) => (shown?.id === toast.id ? null : shown))}
        />
      )}

      {/* T012: FindBar for in-page search (CTRL+F) */}
      <FindBar
        isVisible={isSearchBarVisible}
        onClose={handleCloseFindBar}
        onFind={handleSearch}
        onFindNext={handleFindNext}
        onFindPrevious={handleFindPrevious}
      />

      {/* Keyboard Shortcuts Reference */}
      <ShortcutsReference
        isOpen={showShortcuts}
        onClose={() => setShowShortcuts(false)}
      />

      {/* About Dialog */}
      <About
        isOpen={showAbout}
        onClose={() => setShowAbout(false)}
      />

      {/* Settings Window */}
      <SettingsWindow
        isOpen={showSettings}
        onClose={() => setShowSettings(false)}
      />

      {/* Repository Connect Dialog */}
      <RepoConnectDialog
        isOpen={showRepoConnect}
        onClose={() => setShowRepoConnect(false)}
        onConnected={async (connectedRepository) => {
          setShowRepoConnect(false);

          if (!connectedRepository) {
            console.error('[AppLayout] No connected repository data received');
            return;
          }

          console.log('[AppLayout] onConnected called with:', {
            repositoryId: connectedRepository.repositoryId,
            currentBranch: connectedRepository.currentBranch,
            displayName: connectedRepository.displayName,
          });

          // Check if this repository/branch combination is already open
          const { folders, addFolder, setActiveFolder } = useFoldersStore.getState();
          const targetFolderId = `repo:${connectedRepository.repositoryId}:${connectedRepository.currentBranch}`;

          const existingFolder = folders.find(f => f.id === targetFolderId);

          if (existingFolder) {
            // This exact repo/branch is already open
            console.log('[AppLayout] Repository branch already open:', {
              folderId: targetFolderId,
              displayName: existingFolder.displayName,
            });

            // Activate the existing folder
            setActiveFolder(targetFolderId);

            // Find and activate the first tab for this folder
            const { tabs, setActiveTab } = useTabsStore.getState();
            const folderTabs = Array.from(tabs.values()).filter(tab => tab.folderId === targetFolderId);

            if (folderTabs.length > 0) {
              // Activate the first tab
              setActiveTab(folderTabs[0].id);
              setCurrentFile(folderTabs[0].filePath);
              setShowHome(false);

              setToast({
                message: `${existingFolder.displayName} is already open. Switched to existing tab.`,
                type: 'info',
              });
            } else {
              // Folder exists but no tabs - just activate the folder
              setToast({
                message: `${existingFolder.displayName} is already open. Folder activated.`,
                type: 'info',
              });
            }

            return; // Don't create a duplicate folder
          }

          // Check if same repository but different branch is open
          const sameRepoFolder = folders.find(
            f => f.type === 'repository' && f.repositoryId === connectedRepository.repositoryId
          );

          if (sameRepoFolder) {
            console.log('[AppLayout] Same repository already open with different branch:', {
              existingBranch: sameRepoFolder.currentBranch,
              newBranch: connectedRepository.currentBranch,
            });

            // Use openRepositoryBranch for consistency with "Open another Branch" flow
            const { openRepositoryBranch } = useFoldersStore.getState();
            const newFolder = await openRepositoryBranch(
              connectedRepository.repositoryId,
              connectedRepository.currentBranch
            );

            if (newFolder) {
              setToast({
                message: `Opened ${connectedRepository.displayName} (${connectedRepository.currentBranch})`,
                type: 'success',
              });

              // Track this branch in recents
              try {
                const pathWithBranch = `${connectedRepository.url}#${connectedRepository.currentBranch}`;
                await addRecent({
                  path: pathWithBranch,
                  type: ItemType.REPO,
                  displayName: `${connectedRepository.displayName} (${connectedRepository.currentBranch})`
                });
                console.log('[AppLayout] Repository branch tracked in recents:', { path: pathWithBranch });
              } catch (error) {
                console.error('[AppLayout] Failed to track repository branch in recents:', error);
              }
            } else {
              console.error('[AppLayout] Failed to open repository branch via openRepositoryBranch');

              // Branch opening failed - show confirmation dialog instead of auto-removing
              setRepoRemoveConfirm({
                show: true,
                url: connectedRepository.url,
                branch: connectedRepository.currentBranch,
                displayName: connectedRepository.displayName,
                errorMessage: 'Failed to load repository branch',
              });
            }

            return; // Don't continue with manual folder creation
          }

          // Create a folder entry for the repository (first branch only)

          const repoFolder: Folder = {
            id: `repo:${connectedRepository.repositoryId}:${connectedRepository.currentBranch}`,
            path: connectedRepository.url,
            displayName: `${connectedRepository.displayName} (${connectedRepository.currentBranch})`,
            type: 'repository',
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
            createdAt: Date.now(),
            lastAccessedAt: Date.now(),
            // Repository-specific fields
            repositoryId: connectedRepository.repositoryId,
            repositoryUrl: connectedRepository.url,
            currentBranch: connectedRepository.currentBranch,
            defaultBranch: connectedRepository.defaultBranch,
            repositoryMetadata: {
              branches: connectedRepository.branches.map(b => ({
                name: b.name,
                isDefault: b.isDefault,
                sha: b.sha
              })),
            },
          };

          addFolder(repoFolder);
          setActiveFolder(repoFolder.id);

          // Fetch the file tree and open the first markdown file
          try {
            console.log('[AppLayout] onConnected - Fetching tree for branch:', connectedRepository.currentBranch);
            const treeResult = await window.git?.repo?.fetchTree({
              repositoryId: connectedRepository.repositoryId,
              branch: connectedRepository.currentBranch,
              markdownOnly: true,
            });

            console.log('[AppLayout] onConnected - Tree fetch result:', {
              success: treeResult?.success,
              hasData: !!treeResult?.data,
              hasTree: !!treeResult?.data?.tree,
              treeLength: treeResult?.data?.tree?.length,
            });

            if (treeResult?.success && treeResult.data?.tree) {
              // Get default files settings for priority-based file opening
              const { settings } = useSettingsStore.getState();
              const defaultFilesToOpen = settings.behavior.defaultFilesToOpen;

              // Extract root-level markdown files from the tree
              // Root files are those without '/' in the path (at repository root)
              const rootFiles = treeResult.data.tree
                .filter((node: any) => node.type === ItemType.FILE && node.isMarkdown && !node.path.includes('/'))
                .map((node: any) => ({ name: node.path.split('/').pop() || node.path, path: node.path }));

              // Try to find a matching default file using priority list (case-insensitive)
              const matchedFilename = findDefaultFile(
                rootFiles.map((f: { name: string }) => f.name),
                defaultFilesToOpen
              );

              let firstFilePath: string | null = null;
              if (matchedFilename) {
                // Found a priority match in root
                const matchedFile = rootFiles.find(
                  (f: { name: string; path: string }) => f.name.toLowerCase() === matchedFilename.toLowerCase()
                );
                firstFilePath = matchedFile?.path || null;
              }

              // Fallback: If no priority match, use BFS for first markdown file
              if (!firstFilePath) {
                const findFirstMarkdownFile = (nodes: any[]): string | null => {
                  const queue = [...nodes];

                  while (queue.length > 0) {
                    const levelSize = queue.length;

                    // Process all nodes at current level before going deeper
                    for (let i = 0; i < levelSize; i++) {
                      const node = queue.shift()!;

                      // Check if this node is a markdown file
                      if (node.type === ItemType.FILE && node.isMarkdown) {
                        return node.path;
                      }

                      // Add children to queue for next level
                      if (node.children) {
                        queue.push(...node.children);
                      }
                    }
                  }

                  return null;
                };

                firstFilePath = findFirstMarkdownFile(treeResult.data.tree);
              }

              console.log('[AppLayout] onConnected - First markdown file:', firstFilePath);

              if (firstFilePath) {
                // Fetch the first file's content
                console.log('[AppLayout] onConnected - Fetching file content for:', firstFilePath);
                const fileResult = await window.git?.repo?.fetchFile({
                  repositoryId: connectedRepository.repositoryId,
                  filePath: firstFilePath,
                  branch: connectedRepository.currentBranch,
                });

                console.log('[AppLayout] onConnected - File fetch result:', {
                  success: fileResult?.success,
                  hasData: !!fileResult?.data,
                  error: fileResult?.error,
                });

                if (fileResult?.success && fileResult.data) {
                  const { tabs, addTab, setActiveTab } = useTabsStore.getState();

                  console.log('[AppLayout] onConnected - Creating tab for branch:', connectedRepository.currentBranch);
                  console.log('[AppLayout] onConnected - Folder ID:', repoFolder.id);
                  console.log('[AppLayout] onConnected - Existing tabs count:', tabs.size);

                  // Check ALL tabs for one matching this file in this repository folder context
                  const existingTab = Array.from(tabs.values()).find(t =>
                    t.filePath === firstFilePath && t.folderId === repoFolder.id
                  );

                  if (existingTab) {
                    // Tab already exists, just set it as active
                    setActiveTab(existingTab.id);
                    console.log('[AppLayout] onConnected - Reusing existing tab:', {
                      tabId: existingTab.id,
                      folderId: existingTab.folderId,
                      filePath: existingTab.filePath,
                    });
                  } else {
                    // Generate deterministic tab ID for repo file
                    const tabId = generateRepoFileTabId(
                      connectedRepository.repositoryId,
                      connectedRepository.currentBranch,
                      firstFilePath
                    );
                    // Create a tab for this file
                    const fileName = firstFilePath.split('/').pop() || 'Untitled';
                    const newTab = {
                      id: tabId,
                      filePath: firstFilePath,
                      title: fileName,
                      scrollPosition: 0,
                      zoomLevel: 100,
                      searchState: null,
                      modificationTimestamp: Date.now(),
                      isDirty: false,
                      renderCache: null,
                      navigationHistory: [{
                        filePath: firstFilePath,
                        scrollPosition: 0,
                        scrollLeft: 0,
                        zoomLevel: 100,
                        timestamp: Date.now(),
                      }],
                      currentHistoryIndex: 0,
                      forwardHistory: [],
                      createdAt: Date.now(),
                      folderId: repoFolder.id,
                      isDirectFile: false,
                    };

                    addTab(newTab);
                    setActiveTab(newTab.id);
                    setShowHome(false); // Hide home page and show file viewer

                    console.log('[AppLayout] onConnected - Tab created and activated:', {
                      tabId: newTab.id,
                      folderId: newTab.folderId,
                      filePath: newTab.filePath,
                    });
                  }

                  // Set the file content
                  setCurrentFile(firstFilePath);
                  contentCacheRef.current.set(firstFilePath, fileResult.data.content);
                  setCurrentContent(fileResult.data.content);
                  setError(null);

                  console.log('[AppLayout] onConnected - File content set for tab');

                  // Track repository in recents
                  try {
                    // Include branch in path so each branch is tracked separately
                    const pathWithBranch = `${connectedRepository.url}#${connectedRepository.currentBranch}`;
                    await addRecent({
                      path: pathWithBranch,
                      type: ItemType.REPO,
                      displayName: `${connectedRepository.displayName} (${connectedRepository.currentBranch})`
                    });
                  } catch (error) {
                    console.error('[AppLayout] Failed to track repository in recents:', error);
                  }
                } else {
                  console.warn('[AppLayout] onConnected - Failed to fetch file or no data:', fileResult?.error);
                }
              } else {
                console.warn('[AppLayout] onConnected - No markdown files found in tree');
              }
            } else {
              console.warn('[AppLayout] onConnected - Tree fetch failed or no data:', treeResult?.error);

              // Tree fetch failed - clean up the folder but ask user about removal from recents
              const { removeFolder } = useFoldersStore.getState();
              removeFolder(repoFolder.id);

              // Show confirmation dialog instead of auto-removing
              const errorMsg = treeResult?.error?.message || 'Failed to load repository';
              setRepoRemoveConfirm({
                show: true,
                url: connectedRepository.url,
                branch: connectedRepository.currentBranch,
                displayName: connectedRepository.displayName,
                errorMessage: errorMsg,
              });

              return; // Don't show success toast
            }
          } catch (err) {
            console.error('[AppLayout] Error loading first repository file:', err);

            // Clean up the folder but ask user about removal from recents
            const { removeFolder } = useFoldersStore.getState();
            removeFolder(repoFolder.id);

            // Show confirmation dialog instead of auto-removing
            const errorMsg = err instanceof Error ? err.message : 'Unknown error';
            setRepoRemoveConfirm({
              show: true,
              url: connectedRepository.url,
              branch: connectedRepository.currentBranch,
              displayName: connectedRepository.displayName,
              errorMessage: errorMsg,
            });

            return; // Don't show success toast
          }

          // Show success toast
          setToast({
            message: `Connected to ${connectedRepository.displayName}`,
            type: 'success',
          });
        }}
      />

      {/* T050: Copy Format Picker (Ctrl+Shift+C) */}
      <CopyFormatPicker
        isOpen={showFormatPicker}
        position={pickerPosition}
        onSelect={copyAs}
        onClose={closeFormatPicker}
      />

      {/* T054: Copy Context Menu (right-click on selected text) */}
      <CopyContextMenu
        isOpen={showCopyContextMenu}
        position={contextMenuPosition}
        onSelect={(format) => {
          copyAs(format);
          setShowCopyContextMenu(false);
        }}
        onClose={() => setShowCopyContextMenu(false)}
      />

      {/* T017: Export Progress Dialog */}
      <ExportProgressDialog
        visible={showExportProgress}
        progress={exportProgress}
        status={exportStatus}
        warnings={exportWarnings}
        onCancel={cancelExport}
        onClose={dismissExportProgress}
        onOpenFile={openExportedFile}
        onOpenFolder={exportDestination ? revealExportedFile : undefined}
      />

      {/* T022: Export Error Dialog */}
      {showExportError && exportError && (
        <ErrorDialog
          error={exportError}
          title="Export Failed"
          onRetry={retryExport}
          onViewLogs={viewExportLogs}
          onClose={dismissExportError}
        />
      )}

      <ExternalLinkPrompt />

      {/* Confirmation dialog for removing failed repository branch from recents */}
      {repoRemoveConfirm?.show && (
        <ConfirmDialog
          title="Repository Branch Not Accessible"
          message={`Cannot open "${repoRemoveConfirm.displayName}" (${repoRemoveConfirm.branch}).\n\n${repoRemoveConfirm.errorMessage}\n\nWould you like to remove it from your recent items?`}
          confirmLabel="Remove from Recents"
          cancelLabel="Keep"
          variant="warning"
          onConfirm={async () => {
            try {
              const pathWithBranch = `${repoRemoveConfirm.url}#${repoRemoveConfirm.branch}`;
              await removeRecent(pathWithBranch, ItemType.REPO);
              await removeFavorite(pathWithBranch, ItemType.REPO);
              removeFromConnectionHistory(repoRemoveConfirm.url, repoRemoveConfirm.branch);
              console.log('[AppLayout] Removed unavailable repository from recents/favorites/history');
            } catch (removeError) {
              console.error('[AppLayout] Failed to remove unavailable repository:', removeError);
            }
            setRepoRemoveConfirm(null);
          }}
          onCancel={() => setRepoRemoveConfirm(null)}
        />
      )}
    </div>
  );
};

export default AppLayout;
