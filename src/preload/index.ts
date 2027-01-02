import { contextBridge, ipcRenderer } from 'electron';
import { exposeGitAPI } from './git-api';
import { exposeSearchAPI } from './search-api';
import { exposeExportAPI } from './export-api';
import type { ExportAPI } from './export-api';
import { IPC_CHANNELS } from '@shared/types/recents-favorites';
import type {
  RecentItem,
  Favorite,
  ItemType,
  AddFavoriteResponse,
  RecentsUpdatedEvent,
  FavoritesUpdatedEvent
} from '@shared/types/recents-favorites';
import type {
  SearchRequest,
  SearchResponse,
  SearchCancelResponse,
  SearchProgressEvent,
  SearchCompleteEvent,
  SearchErrorEvent
} from '@shared/types/search';

console.log('[Preload] Script starting...');

// T010: Preload script with contextBridge exposing IPC APIs (contracts/README.md)
// Security: No direct access to ipcRenderer from renderer process

// Type-safe IPC API
export interface ChangelogEntry {
  category: string;
  items: string[];
}

export interface ChangelogResponse {
  success: boolean;
  version?: string;
  date?: string | null;
  changes?: ChangelogEntry[] | null;
  includedVersions?: string[];
  error?: string;
}

export interface ElectronAPI {
  app: {
    getVersion: () => Promise<{ success: boolean; version: string }>;
    getChangelog: () => Promise<ChangelogResponse>;
  };
  file: {
    read: (payload: { filePath: string }) => Promise<any>;
    openFileDialog: (payload?: any) => Promise<any>;
    openFolderDialog: (payload?: any) => Promise<any>;
    getFolderTree: (payload: {
      folderPath: string;
      includeHidden: boolean;
      maxDepth?: number;
      excludedFolders?: string[];
    }) => Promise<any>;
    watchFolder: (payload: {
      folderPath: string;
      filePatterns: string[];
      ignorePatterns: string[];
      debounceMs: number;
    }) => Promise<any>;
    stopWatching: (payload: { watcherId: string }) => Promise<any>;
    resolvePath: (payload: {
      basePath: string;
      relativePath: string;
    }) => Promise<any>;
    areDifferent: (payload: { a: string; b: string }) => Promise<any>;
    getDirectoryListing: (payload: { directoryPath: string }) => Promise<any>;
    exportToPDF: (payload: { filePath: string; htmlContent: string }) => Promise<any>;
  };
  settings: {
    load: (payload: any) => Promise<any>;
    save: (payload: any) => Promise<any>;
    reset: (payload: any) => Promise<any>;
  };
  shell: {
    openExternal: (url: string) => Promise<any>;
  };
  window: {
    minimize: () => Promise<any>;
    maximize: () => Promise<any>;
    close: () => Promise<any>;
    isMaximized: () => Promise<any>;
    toggleFullScreen: () => Promise<any>;
    createNew: (payload?: {
      filePath?: string;
      folderPath?: string;
      tabState?: any;
      fragment?: string; // Issue #29: heading to align in the new window
    }) => Promise<any>;
    getInitialState: () => Promise<any>; // Issue #29: pull the state a new window was created with
    setGlobalZoom: (payload: { zoomFactor: number }) => Promise<any>; // T051b
    getGlobalZoom: () => Promise<any>; // T051b
  };
  uiState: {
    load: () => Promise<any>;
    save: (payload: { uiState: any }) => Promise<any>;
  };
  recentsFavorites: {
    getRecents: (type: ItemType) => Promise<RecentItem[]>;
    addRecent: (item: RecentItem) => Promise<void>;
    removeRecent: (path: string, type: ItemType) => Promise<void>;
    clearRecents: (type: ItemType) => Promise<void>;
    hasRecent: (path: string, type: ItemType) => Promise<boolean>;
    getFavorites: (type: ItemType) => Promise<Favorite[]>;
    addFavorite: (item: Favorite) => Promise<AddFavoriteResponse>;
    removeFavorite: (path: string, type: ItemType) => Promise<void>;
    isFavorite: (path: string, type: ItemType) => Promise<boolean>;
    getFavoritesCount: (type: ItemType) => Promise<number>;
    onRecentsUpdated: (callback: (event: RecentsUpdatedEvent) => void) => () => void;
    onFavoritesUpdated: (callback: (event: FavoritesUpdatedEvent) => void) => () => void;
  };
  on: (channel: string, callback: (event: any, ...args: any[]) => void) => (() => void) | undefined;
  // More APIs will be added in later phases
}

contextBridge.exposeInMainWorld('electronAPI', {
  app: {
    getVersion: () => ipcRenderer.invoke('app:getVersion'),
    getChangelog: () => ipcRenderer.invoke('app:getChangelog'),
  },
  file: {
    read: (payload: any) => ipcRenderer.invoke('file:read', payload),
    openFileDialog: (payload: any) => ipcRenderer.invoke('file:openFileDialog', payload),
    openFolderDialog: (payload: any) => ipcRenderer.invoke('file:openFolderDialog', payload),
    getFolderTree: (payload: any) => ipcRenderer.invoke('file:getFolderTree', payload),
    watchFolder: (payload: any) => ipcRenderer.invoke('file:watchFolder', payload),
    stopWatching: (payload: any) => ipcRenderer.invoke('file:stopWatching', payload),
    resolvePath: (payload: any) => ipcRenderer.invoke('file:resolvePath', payload),
    areDifferent: (payload: any) => ipcRenderer.invoke('file:areDifferent', payload),
    getImageData: (payload: any) => ipcRenderer.invoke('file:getImageData', payload),
    getDirectoryListing: (payload: any) => ipcRenderer.invoke('file:getDirectoryListing', payload),
    exportToPDF: (payload: any) => ipcRenderer.invoke('file:exportToPDF', payload),
  },
  settings: {
    load: (payload: any) => ipcRenderer.invoke('settings:load', payload),
    save: (payload: any) => ipcRenderer.invoke('settings:save', payload),
    reset: (payload: any) => ipcRenderer.invoke('settings:reset', payload),
  },
  shell: {
    openExternal: (url: string) => ipcRenderer.invoke('shell:openExternal', { url }),
  },
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    maximize: () => ipcRenderer.invoke('window:maximize'),
    close: () => ipcRenderer.invoke('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
    toggleFullScreen: () => ipcRenderer.invoke('window:toggleFullScreen'),
    createNew: (payload: any) => ipcRenderer.invoke('window:createNew', payload),
    getInitialState: () => ipcRenderer.invoke('window:getInitialState'), // Issue #29
    setGlobalZoom: (payload: any) => ipcRenderer.invoke('window:setGlobalZoom', payload), // T051b
    getGlobalZoom: () => ipcRenderer.invoke('window:getGlobalZoom'), // T051b
  },
  uiState: {
    load: () => ipcRenderer.invoke('uiState:load'),
    save: (payload: any) => ipcRenderer.invoke('uiState:save', payload),
  },
  recentsFavorites: {
    getRecents: (type: ItemType) => ipcRenderer.invoke(IPC_CHANNELS.GET_RECENTS, type),
    addRecent: (item: RecentItem) => ipcRenderer.invoke(IPC_CHANNELS.ADD_RECENT, item),
    removeRecent: (path: string, type: ItemType) => ipcRenderer.invoke(IPC_CHANNELS.REMOVE_RECENT, path, type),
    clearRecents: (type: ItemType) => ipcRenderer.invoke(IPC_CHANNELS.CLEAR_RECENTS, type),
    hasRecent: (path: string, type: ItemType) => ipcRenderer.invoke(IPC_CHANNELS.HAS_RECENT, path, type),
    getFavorites: (type: ItemType) => ipcRenderer.invoke(IPC_CHANNELS.GET_FAVORITES, type),
    addFavorite: (item: Favorite) => ipcRenderer.invoke(IPC_CHANNELS.ADD_FAVORITE, item),
    removeFavorite: (path: string, type: ItemType) => ipcRenderer.invoke(IPC_CHANNELS.REMOVE_FAVORITE, path, type),
    isFavorite: (path: string, type: ItemType) => ipcRenderer.invoke(IPC_CHANNELS.IS_FAVORITE, path, type),
    getFavoritesCount: (type: ItemType) => ipcRenderer.invoke(IPC_CHANNELS.GET_FAVORITES_COUNT, type),
    onRecentsUpdated: (callback: (event: RecentsUpdatedEvent) => void) => {
      const listener = (_: any, event: RecentsUpdatedEvent) => callback(event);
      ipcRenderer.on(IPC_CHANNELS.RECENTS_UPDATED, listener);
      return () => ipcRenderer.removeListener(IPC_CHANNELS.RECENTS_UPDATED, listener);
    },
    onFavoritesUpdated: (callback: (event: FavoritesUpdatedEvent) => void) => {
      const listener = (_: any, event: FavoritesUpdatedEvent) => callback(event);
      ipcRenderer.on(IPC_CHANNELS.FAVORITES_UPDATED, listener);
      return () => ipcRenderer.removeListener(IPC_CHANNELS.FAVORITES_UPDATED, listener);
    },
  },
  on: (channel: string, callback: (event: any, ...args: any[]) => void) => {
    // T109: Allow renderer to listen for file:changed events and menu commands
    const validChannels = [
      'file:changed',
      'file:watchError',
      'folder:changed',
      'menu:open-file',
      'menu:open-folder',
      'menu:close-current',
      'menu:close-folder',
      'menu:close-all',
      'window:initialState',
      'app:initialState',
      // T051k-view: Content zoom menu events
      'menu:content-zoom-in',
      'menu:content-zoom-out',
      'menu:content-zoom-reset',
      'menu:content-zoom-preset',
      // T051k-view: Global zoom menu events
      'menu:global-zoom-in',
      'menu:global-zoom-out',
      'menu:global-zoom-reset',
      'menu:global-zoom-preset',
      // T004: Search menu events
      'menu:find',
      'menu:find-in-files',
      // T016: Export events
      'export:progress',
      'menu:export-pdf',
    ];
    if (validChannels.includes(channel)) {
      ipcRenderer.on(channel, callback);
      // Return cleanup function to remove listener
      return () => ipcRenderer.removeListener(channel, callback);
    }
    // Return no-op cleanup if channel not valid
    return () => {};
  },
} as ElectronAPI);

console.log('[Preload] ElectronAPI exposed successfully');

// Expose Git API
try {
  console.log('[Preload] Exposing Git API...');
  exposeGitAPI();
  console.log('[Preload] Git API exposed successfully');
} catch (error) {
  console.error('[Preload] Failed to expose Git API:', error);
}

// T004: Expose Search API
try {
  console.log('[Preload] Exposing Search API...');
  exposeSearchAPI();
  console.log('[Preload] Search API exposed successfully');
} catch (error) {
  console.error('[Preload] Failed to expose Search API:', error);
}

// T015: Expose Export API
try {
  console.log('[Preload] Exposing Export API...');
  exposeExportAPI();
  console.log('[Preload] Export API exposed successfully');
} catch (error) {
  console.error('[Preload] Failed to expose Export API:', error);
}

// T006: Type declaration for global window object
declare global {
  interface Window {
    electronAPI: ElectronAPI & {
      export?: {
        getSettings: () => Promise<any>;
        updateSettings: (settings: any) => Promise<any>;
      };
    };
    exportApi: ExportAPI;
    git: {
      repo: {
        connect: (request: any) => Promise<any>;
        fetchInfo: (request: any) => Promise<any>;
        fetchFile: (request: any) => Promise<any>;
        fetchTree: (request: any) => Promise<any>;
        getCachedTree: (request: any) => Promise<any>;
      };
      auth: Record<string, any>;
      connectivity: {
        check: (request?: any) => Promise<any>;
      };
      recent: Record<string, any>;
    };
    search: {
      inFiles: (request: SearchRequest) => Promise<SearchResponse>;
      cancel: (searchId: string) => Promise<SearchCancelResponse>;
      onProgress: (callback: (event: SearchProgressEvent) => void) => () => void;
      onComplete: (callback: (event: SearchCompleteEvent) => void) => () => void;
      onError: (callback: (event: SearchErrorEvent) => void) => () => void;
      onResult: (callback: (event: { searchId: string; result: any }) => void) => () => void;
    };
  }
}
