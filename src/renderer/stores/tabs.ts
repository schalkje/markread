/**
 * Zustand Store: Tabs
 * Tasks: T059, T065, T067
 * Manages open tabs, active tab, navigation history, and tab-level state
 */

import { create } from 'zustand';
import type { Tab, HistoryEntry } from '@shared/types/entities';
import { generateDirectFileTabId, generateFolderFileTabId, generateRepoFileTabId } from '../utils/tab-id';
import { useFoldersStore } from './folders';

interface TabsState {
  tabs: Map<string, Tab>;
  activeTabId: string | null;
  tabOrder: string[]; // Ordered list of tab IDs for display

  // Tab limits (T063)
  softLimit: number; // 20 tabs - show warning
  hardLimit: number; // 50 tabs - block creation

  // Actions - Tab Management (T059)
  addTab: (tab: Tab) => Tab | undefined;
  removeTab: (tabId: string) => void;
  setActiveTab: (tabId: string | null) => void;
  getActiveTab: () => Tab | undefined;
  getTab: (tabId: string) => Tab | undefined;
  getAllTabs: () => Tab[];

  // Actions - Tab Navigation (T061)
  switchToNextTab: () => void;
  switchToPreviousTab: () => void;
  switchToTabByIndex: (index: number) => void;

  // Actions - Tab State Updates
  updateTabScrollPosition: (tabId: string, scrollPosition: number) => void;
  updateTabZoomLevel: (tabId: string, zoomLevel: number) => void;
  updateTabSearchState: (tabId: string, searchState: any) => void;

  // Actions - Navigation History (T065, T067)
  addHistoryEntry: (tabId: string, entry: HistoryEntry) => void;
  /** Issue #25: push a same-file entry (e.g. outline jump) so Alt+Left returns to the previous position */
  pushScrollHistoryEntry: (tabId: string, entry: HistoryEntry) => void;
  navigateBack: (tabId: string) => HistoryEntry | null;
  navigateForward: (tabId: string) => HistoryEntry | null;
  navigateToIndex: (tabId: string, index: number) => HistoryEntry | null;
  canNavigateBack: (tabId: string) => boolean;
  canNavigateForward: (tabId: string) => boolean;

  // Tab limit checks (T063)
  canAddTab: () => { allowed: boolean; warning?: string; error?: string };
  getTabCount: () => number;

  // T063m, T063o: Tab reordering
  reorderTab: (fromIndex: number, toIndex: number) => void;

  // T063c: Tab duplication
  duplicateTab: (tabId: string) => Tab | undefined;

  // T163f: Move tab to new window
  moveTabToNewWindow: (tabId: string) => Promise<boolean>;

  // T163i: Open file in new tab
  // Issue #29: `fragment` is the heading to align once the page renders; an existing tab is focused
  openFileInNewTab: (filePath: string, folderId?: string, fragment?: string | null) => Promise<Tab | undefined>;

  // T163j: Open file in new window
  openFileInNewWindow: (filePath: string, folderId?: string, fragment?: string | null) => Promise<boolean>;

  // Issue #29: set/clear the heading a tab should align to after its next render
  setPendingFragment: (tabId: string, fragment: string | null) => void;

  // Issue #37: Move a tab to another open folder (the tab keeps its id)
  setTabFolder: (tabId: string, folderId: string) => void;

  // T063l: Convert direct file tab to folder-connected tab
  convertDirectFileToFolder: (tabId: string, folderPath: string) => void;

  // T110: Invalidate render cache when file is reloaded
  invalidateTabCache: (tabId: string) => void;
}

export const useTabsStore = create<TabsState>((set, get) => ({
  tabs: new Map(),
  activeTabId: null,
  tabOrder: [],
  softLimit: 20,
  hardLimit: 50,

  // T059: Add tab with limit checking
  addTab: (tab) => {
    const { canAddTab } = get();
    const check = canAddTab();

    if (!check.allowed) {
      console.error(check.error);
      return undefined;
    }

    if (check.warning) {
      console.warn(check.warning);
    }

    set((state) => {
      const newTabs = new Map(state.tabs);
      newTabs.set(tab.id, {
        ...tab,
        navigationHistory: tab.navigationHistory || [],
        currentHistoryIndex: tab.currentHistoryIndex ?? -1,
        forwardHistory: [], // No longer used
        createdAt: tab.createdAt || Date.now(),
      });

      return {
        tabs: newTabs,
        tabOrder: [...state.tabOrder, tab.id],
        activeTabId: tab.id, // Newly added tab becomes active
      };
    });

    return tab;
  },

  // T062: Remove tab with next tab activation
  removeTab: (tabId) => {
    set((state) => {
      const newTabs = new Map(state.tabs);
      newTabs.delete(tabId);

      const newTabOrder = state.tabOrder.filter((id) => id !== tabId);

      // Determine next active tab
      let newActiveTabId = state.activeTabId;

      if (state.activeTabId === tabId) {
        // If removing active tab, activate next tab
        const currentIndex = state.tabOrder.indexOf(tabId);

        if (newTabOrder.length > 0) {
          // Try to activate tab after current, or last tab if at end
          const nextIndex = Math.min(currentIndex, newTabOrder.length - 1);
          newActiveTabId = newTabOrder[nextIndex];
        } else {
          newActiveTabId = null;
        }
      }

      return {
        tabs: newTabs,
        tabOrder: newTabOrder,
        activeTabId: newActiveTabId,
      };
    });
  },

  setActiveTab: (tabId) => {
    if (tabId === null) {
      set({ activeTabId: null });
      return;
    }
    const { tabs } = get();
    if (tabs.has(tabId)) {
      set({ activeTabId: tabId });
    }
  },

  getActiveTab: () => {
    const { tabs, activeTabId } = get();
    return activeTabId ? tabs.get(activeTabId) : undefined;
  },

  getTab: (tabId) => {
    const { tabs } = get();
    return tabs.get(tabId);
  },

  getAllTabs: () => {
    const { tabs, tabOrder } = get();
    return tabOrder.map((id) => tabs.get(id)).filter((tab): tab is Tab => tab !== undefined);
  },

  // T061: Tab navigation shortcuts
  switchToNextTab: () => {
    const { tabOrder, activeTabId } = get();
    if (tabOrder.length === 0) return;

    const currentIndex = activeTabId ? tabOrder.indexOf(activeTabId) : -1;
    const nextIndex = (currentIndex + 1) % tabOrder.length;
    const nextTabId = tabOrder[nextIndex];

    set({ activeTabId: nextTabId });
  },

  switchToPreviousTab: () => {
    const { tabOrder, activeTabId } = get();
    if (tabOrder.length === 0) return;

    const currentIndex = activeTabId ? tabOrder.indexOf(activeTabId) : -1;
    const prevIndex = currentIndex <= 0 ? tabOrder.length - 1 : currentIndex - 1;
    const prevTabId = tabOrder[prevIndex];

    set({ activeTabId: prevTabId });
  },

  switchToTabByIndex: (index) => {
    const { tabOrder } = get();
    if (index >= 0 && index < tabOrder.length) {
      const tabId = tabOrder[index];
      set({ activeTabId: tabId });
    }
  },

  updateTabScrollPosition: (tabId, scrollPosition) => {
    set((state) => {
      const tab = state.tabs.get(tabId);
      if (tab) {
        const newTabs = new Map(state.tabs);
        newTabs.set(tabId, { ...tab, scrollPosition: Math.max(0, scrollPosition) });
        return { tabs: newTabs };
      }
      return state;
    });
  },

  updateTabZoomLevel: (tabId, zoomLevel) => {
    set((state) => {
      const tab = state.tabs.get(tabId);
      if (tab) {
        const clampedZoom = Math.max(10, Math.min(2000, zoomLevel));
        console.log('[updateTabZoomLevel] Updating zoom:', {
          tabId,
          oldZoom: tab.zoomLevel,
          newZoom: clampedZoom,
          historyIndex: tab.currentHistoryIndex
        });

        const newTabs = new Map(state.tabs);

        // Update current history entry's zoom level
        const history = tab.navigationHistory;
        const currentIndex = tab.currentHistoryIndex;
        let newHistory = history;

        if (history && currentIndex >= 0 && currentIndex < history.length) {
          newHistory = [...history];
          newHistory[currentIndex] = {
            ...history[currentIndex],
            zoomLevel: clampedZoom,
          };
          console.log('[updateTabZoomLevel] Updated history entry:', newHistory[currentIndex]);
        }

        // Update tab with new zoom level AND updated history
        newTabs.set(tabId, {
          ...tab,
          zoomLevel: clampedZoom,
          navigationHistory: newHistory
        });
        return { tabs: newTabs };
      }
      console.log('[updateTabZoomLevel] Tab not found:', tabId);
      return state;
    });
  },

  updateTabSearchState: (tabId, searchState) => {
    set((state) => {
      const tab = state.tabs.get(tabId);
      if (tab) {
        const newTabs = new Map(state.tabs);
        newTabs.set(tabId, { ...tab, searchState });
        return { tabs: newTabs };
      }
      return state;
    });
  },

  // T065: Navigation history management (Linear queue model)
  addHistoryEntry: (tabId, entry) => {
    set((state) => {
      const tab = state.tabs.get(tabId);
      if (!tab) return state;

      const newTabs = new Map(state.tabs);
      let history = [...tab.navigationHistory];
      let currentIndex = tab.currentHistoryIndex;

      // Check if the entry we're adding is the same as the current position
      // This prevents duplicates when navigating from the initial file
      if (currentIndex >= 0 && currentIndex < history.length) {
        const currentEntry = history[currentIndex];
        if (currentEntry.filePath === entry.filePath) {
          // Same file, just update scroll position at current position
          history[currentIndex] = entry;
          newTabs.set(tabId, {
            ...tab,
            navigationHistory: history,
            currentHistoryIndex: currentIndex,
            forwardHistory: []
          });
          return { tabs: newTabs };
        }
      }

      // If we're not at the end of history, truncate everything after current position
      // This happens when user navigates back, then clicks a new link
      if (currentIndex >= 0 && currentIndex < history.length - 1) {
        history = history.slice(0, currentIndex + 1);
      }

      // Add new entry to the end
      history.push(entry);
      currentIndex = history.length - 1;

      // Keep max 50 entries (remove oldest if needed)
      if (history.length > 50) {
        history.shift();
        currentIndex = Math.max(0, currentIndex - 1);
      }

      newTabs.set(tabId, {
        ...tab,
        navigationHistory: history,
        currentHistoryIndex: currentIndex,
        forwardHistory: [] // No longer used
      });
      return { tabs: newTabs };
    });
  },

  // Issue #25: same-file history entry for in-document jumps (outline click, anchor link)
  pushScrollHistoryEntry: (tabId, entry) => {
    set((state) => {
      const tab = state.tabs.get(tabId);
      if (!tab) return state;

      let history = [...tab.navigationHistory];
      let currentIndex = tab.currentHistoryIndex;

      // Tabs opened in a new tab start without history: record the pre-jump position first,
      // otherwise there is nothing for Alt+Left to return to
      if (currentIndex < 0 || currentIndex >= history.length) {
        history = [
          {
            filePath: tab.filePath,
            scrollPosition: tab.scrollPosition,
            scrollLeft: tab.scrollLeft || 0,
            zoomLevel: tab.zoomLevel || 100,
            timestamp: entry.timestamp,
          },
        ];
        currentIndex = 0;
      }

      // Drop forward entries, like a normal navigation does
      if (currentIndex < history.length - 1) {
        history = history.slice(0, currentIndex + 1);
      }

      history.push(entry);
      currentIndex = history.length - 1;

      if (history.length > 50) {
        history.shift();
        currentIndex = Math.max(0, currentIndex - 1);
      }

      const newTabs = new Map(state.tabs);
      newTabs.set(tabId, {
        ...tab,
        navigationHistory: history,
        currentHistoryIndex: currentIndex,
        forwardHistory: [],
      });
      return { tabs: newTabs };
    });
  },

  // T066: Navigate back in history (Linear queue model)
  navigateBack: (tabId) => {
    const { tabs } = get();
    const tab = tabs.get(tabId);

    if (!tab || tab.currentHistoryIndex <= 0) {
      return null; // Can't go back if at position 0 or no history
    }

    // Move back one position in the history queue
    const newIndex = tab.currentHistoryIndex - 1;
    const previousEntry = tab.navigationHistory[newIndex];

    // Update current history index AND sync tab properties with history entry
    set((state) => {
      const newTabs = new Map(state.tabs);
      const currentTab = newTabs.get(tabId);
      if (currentTab) {
        // Extract filename for title
        const fileName = previousEntry.filePath.split(/[/\\]/).pop() || 'Untitled';
        const title = fileName.replace(/\s*\[Directory Index\]$/, '').trim() || fileName;

        newTabs.set(tabId, {
          ...currentTab,
          currentHistoryIndex: newIndex,
          // Sync tab properties with history entry
          filePath: previousEntry.filePath,
          title: title,
          scrollPosition: previousEntry.scrollPosition,
          scrollLeft: previousEntry.scrollLeft || 0,
          zoomLevel: previousEntry.zoomLevel || 100,
        });
      }
      return { tabs: newTabs };
    });

    return previousEntry;
  },

  // T066: Navigate forward in history (Linear queue model)
  navigateForward: (tabId) => {
    const { tabs } = get();
    const tab = tabs.get(tabId);

    if (!tab || tab.currentHistoryIndex >= tab.navigationHistory.length - 1) {
      return null; // Can't go forward if at the end of history
    }

    // Move forward one position in the history queue
    const newIndex = tab.currentHistoryIndex + 1;
    const nextEntry = tab.navigationHistory[newIndex];

    // Update current history index AND sync tab properties with history entry
    set((state) => {
      const newTabs = new Map(state.tabs);
      const currentTab = newTabs.get(tabId);
      if (currentTab) {
        // Extract filename for title
        const fileName = nextEntry.filePath.split(/[/\\]/).pop() || 'Untitled';
        const title = fileName.replace(/\s*\[Directory Index\]$/, '').trim() || fileName;

        newTabs.set(tabId, {
          ...currentTab,
          currentHistoryIndex: newIndex,
          // Sync tab properties with history entry
          filePath: nextEntry.filePath,
          title: title,
          scrollPosition: nextEntry.scrollPosition,
          scrollLeft: nextEntry.scrollLeft || 0,
          zoomLevel: nextEntry.zoomLevel || 100,
        });
      }
      return { tabs: newTabs };
    });

    return nextEntry;
  },

  // Navigate to specific history index
  navigateToIndex: (tabId, index) => {
    const { tabs } = get();
    const tab = tabs.get(tabId);

    if (!tab || index < 0 || index >= tab.navigationHistory.length) {
      return null; // Invalid index
    }

    const entry = tab.navigationHistory[index];

    // Update current history index AND sync tab properties with history entry
    set((state) => {
      const newTabs = new Map(state.tabs);
      const currentTab = newTabs.get(tabId);
      if (currentTab) {
        // Extract filename for title
        const fileName = entry.filePath.split(/[/\\]/).pop() || 'Untitled';
        const title = fileName.replace(/\s*\[Directory Index\]$/, '').trim() || fileName;

        newTabs.set(tabId, {
          ...currentTab,
          currentHistoryIndex: index,
          // Sync tab properties with history entry
          filePath: entry.filePath,
          title: title,
          scrollPosition: entry.scrollPosition,
          scrollLeft: entry.scrollLeft || 0,
          zoomLevel: entry.zoomLevel || 100,
        });
      }
      return { tabs: newTabs };
    });

    return entry;
  },

  canNavigateBack: (tabId) => {
    const { tabs } = get();
    const tab = tabs.get(tabId);
    return tab ? tab.currentHistoryIndex > 0 : false;
  },

  canNavigateForward: (tabId) => {
    const { tabs } = get();
    const tab = tabs.get(tabId);
    return tab ? tab.currentHistoryIndex < tab.navigationHistory.length - 1 : false;
  },

  // T063: Tab limit checking
  canAddTab: () => {
    const { tabs, softLimit, hardLimit } = get();
    const count = tabs.size;

    if (count >= hardLimit) {
      return {
        allowed: false,
        error: `Cannot open more than ${hardLimit} tabs. Please close some tabs before opening new ones.`,
      };
    }

    if (count >= softLimit) {
      return {
        allowed: true,
        warning: `You have ${count} tabs open. Consider closing some tabs to improve performance.`,
      };
    }

    return { allowed: true };
  },

  getTabCount: () => {
    const { tabs } = get();
    return tabs.size;
  },

  // T063m, T063o: Reorder tabs via drag-and-drop
  reorderTab: (fromIndex, toIndex) => {
    set((state) => {
      const newTabOrder = [...state.tabOrder];
      const [movedTabId] = newTabOrder.splice(fromIndex, 1);
      newTabOrder.splice(toIndex, 0, movedTabId);

      return { tabOrder: newTabOrder };
    });
  },

  // T063c: Duplicate a tab
  duplicateTab: (tabId) => {
    const { tabs, addTab } = get();
    const originalTab = tabs.get(tabId);

    if (!originalTab) {
      console.error(`Cannot duplicate tab: tab ${tabId} not found`);
      return undefined;
    }

    // Create a duplicate tab with a new ID
    const duplicateTab: Tab = {
      ...originalTab,
      id: `tab-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
      title: `${originalTab.title} (Copy)`,
      createdAt: Date.now(),
      navigationHistory: [], // Start with empty history
      currentHistoryIndex: -1,
    };

    return addTab(duplicateTab);
  },

  // T163f: Move tab to new window
  moveTabToNewWindow: async (tabId) => {
    const { tabs, removeTab } = get();
    const tab = tabs.get(tabId);

    if (!tab) {
      console.error(`Cannot move tab: tab ${tabId} not found`);
      return false;
    }

    try {
      // Call IPC handler to create new window with tab state
      const result = await window.electronAPI.window.createNew({
        tabState: tab,
      });

      if (result.success) {
        // Remove tab from current window
        removeTab(tabId);
        return true;
      } else {
        console.error('Failed to create new window:', result.error);
        return false;
      }
    } catch (error) {
      console.error('Error moving tab to new window:', error);
      return false;
    }
  },

  // T163i: Open file in new tab
  openFileInNewTab: async (filePath, folderId, fragment) => {
    const { addTab, tabs } = get();

    // Generate deterministic tab ID based on context
    let tabId: string;

    if (folderId) {
      // Check if this is a repository folder
      const { folders } = useFoldersStore.getState();
      const folder = folders.find(f => f.id === folderId);

      if (folder && folder.type === 'repository' && folder.repositoryId && folder.currentBranch) {
        // Repository file
        tabId = generateRepoFileTabId(folder.repositoryId, folder.currentBranch, filePath);
      } else {
        // Regular folder file
        tabId = generateFolderFileTabId(folderId, filePath);
      }
    } else {
      // Direct file
      tabId = generateDirectFileTabId(filePath);
    }

    // Issue #29: a tab is identified by the file it *currently* shows (in-tab navigation moves a
    // tab away from the file its id was derived from), so look it up by path + context. Focus it
    // and keep its scroll position; a deep link still aligns its heading once the tab is shown.
    const existingTab = Array.from(tabs.values()).find(
      (t) => t.filePath === filePath && (t.folderId ?? null) === (folderId ?? null)
    );
    if (existingTab) {
      set((state) => {
        const newTabs = new Map(state.tabs);
        newTabs.set(existingTab.id, { ...existingTab, pendingFragment: fragment ?? null });
        return { tabs: newTabs, activeTabId: existingTab.id };
      });
      return get().tabs.get(existingTab.id);
    }

    // The derived id may still belong to a tab that navigated elsewhere; keep ids unique
    if (tabs.has(tabId)) {
      tabId = `${tabId}-${Date.now()}`;
    }

    // Get file name from path
    const fileName = filePath.split(/[/\\]/).pop() || 'Untitled';
    const title = fileName.replace(/\.md$/i, '');

    // Create new tab
    const newTab: Tab = {
      id: tabId,
      filePath,
      title,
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
      folderId: folderId || null,
      isDirectFile: !folderId,
      pendingFragment: fragment ?? null, // Issue #29
    };

    return addTab(newTab);
  },

  // T163j: Open file in new window
  openFileInNewWindow: async (filePath, folderId, fragment) => {
    try {
      // Call IPC handler to create new window with file path
      const result = await window.electronAPI.window.createNew({
        filePath,
        folderPath: folderId,
        fragment: fragment ?? undefined, // Issue #29
      });

      if (result.success) {
        return true;
      } else {
        console.error('Failed to create new window:', result.error);
        return false;
      }
    } catch (error) {
      console.error('Error opening file in new window:', error);
      return false;
    }
  },

  // Issue #29: heading to align after the tab's next render (null clears it)
  setPendingFragment: (tabId, fragment) => {
    set((state) => {
      const tab = state.tabs.get(tabId);
      if (!tab || (tab.pendingFragment ?? null) === fragment) return state;
      const newTabs = new Map(state.tabs);
      newTabs.set(tabId, { ...tab, pendingFragment: fragment });
      return { tabs: newTabs };
    });
  },

  // Issue #37: Move a tab to another open folder (the tab keeps its id)
  setTabFolder: (tabId, folderId) => {
    set((state) => {
      const tab = state.tabs.get(tabId);
      if (!tab || tab.folderId === folderId) return state;
      const newTabs = new Map(state.tabs);
      newTabs.set(tabId, { ...tab, folderId });
      return { tabs: newTabs };
    });
  },

  // T063l: Convert direct file tab to folder-connected tab
  convertDirectFileToFolder: (tabId, folderPath) => {
    set((state) => {
      const tab = state.tabs.get(tabId);
      if (!tab) return state;

      // Find or create folder ID for this path
      // For now, we'll set a placeholder - this should be integrated with folders store
      const newTabs = new Map(state.tabs);
      newTabs.set(tabId, {
        ...tab,
        isDirectFile: false,
        folderId: `folder-${folderPath}`, // This should match actual folder ID
      });

      return { tabs: newTabs };
    });
  },

  // T110: Invalidate render cache when file is reloaded
  invalidateTabCache: (tabId: string) => {
    set((state) => {
      const tab = state.tabs.get(tabId);
      if (!tab) return state;

      const newTabs = new Map(state.tabs);
      newTabs.set(tabId, {
        ...tab,
        renderCache: null,
        modificationTimestamp: Date.now(),
      });

      return { tabs: newTabs };
    });
  },
}));

// Convenience methods for active tab navigation (for TitleBar)
// IMPORTANT: This hook must return reactive values that trigger re-renders
export const useActiveTabNavigation = () => {
  // Subscribe to the specific parts of state we need
  const activeTabId = useTabsStore((state) => state.activeTabId);
  const activeTab = useTabsStore((state) =>
    state.activeTabId ? state.tabs.get(state.activeTabId) : undefined
  );
  const navigateBack = useTabsStore((state) => state.navigateBack);
  const navigateForward = useTabsStore((state) => state.navigateForward);

  // Compute boolean values that will trigger re-renders when they change
  const canGoBack = activeTab ? activeTab.currentHistoryIndex > 0 : false;
  const canGoForward = activeTab
    ? activeTab.currentHistoryIndex < activeTab.navigationHistory.length - 1
    : false;

  console.log('[useActiveTabNavigation]', {
    activeTabId,
    currentIndex: activeTab?.currentHistoryIndex,
    historyLength: activeTab?.navigationHistory.length,
    canGoBack,
    canGoForward
  });

  return {
    canGoBack,  // Boolean value, not a function!
    canGoForward,  // Boolean value, not a function!
    goBack: () => {
      if (activeTabId) {
        const entry = navigateBack(activeTabId);
        if (entry) {
          // Dispatch event to navigate to the entry
          window.dispatchEvent(
            new CustomEvent('navigate-to-history', { detail: entry })
          );
        }
      }
    },
    goForward: () => {
      if (activeTabId) {
        const entry = navigateForward(activeTabId);
        if (entry) {
          // Dispatch event to navigate to the entry
          window.dispatchEvent(
            new CustomEvent('navigate-to-history', { detail: entry })
          );
        }
      }
    },
  };
};
