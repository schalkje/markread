/**
 * Zustand Store: Settings
 * Manages application settings with validation and persistence
 */

import { create } from 'zustand';
import type { Settings } from '@shared/types/entities';
import { LogLevel, SETTINGS_NOT_READ } from '@shared/types/entities';
import { createDefaultExclusionPatterns } from '@shared/constants/folderExclusions';
import { createDefaultFileEntries } from '@shared/constants/defaultFiles';

// Default settings
const createDefaultSettings = (): Settings => ({
  version: '1.0.0',
  appearance: {
    theme: 'system',
    followSystemTheme: true,
    contentFontFamily: 'Segoe UI',
    contentFontSize: 14,
    codeFontFamily: 'Consolas',
    codeFontSize: 12,
    lineHeight: 1.6,
    maxContentWidth: 800,
    contentPadding: 24,
    syntaxHighlightThemeLight: 'github',
    syntaxHighlightThemeDark: 'github-dark',
    sidebarWidth: 250,
    outlinePosition: 'right',
    outlineMaxDepth: 6,
  },
  behavior: {
    autoReload: true,
    autoReloadDebounce: 300,
    restoreTabsOnLaunch: true,
    confirmCloseMultipleTabs: true,
    defaultTabBehavior: 'new',
    showFileTree: true,
    scrollBehavior: 'smooth',
    confirmExternalLinks: true,
    folderExclusionPatterns: createDefaultExclusionPatterns(),
    defaultFilesToOpen: createDefaultFileEntries(),
  },
  search: {
    caseSensitiveDefault: false,
    searchHistorySize: 50,
    globalSearchMaxResults: 1000,
    excludePatterns: [],
    includeHiddenFiles: false,
  },
  performance: {
    enableIndexing: true,
    largeFileThreshold: 1048576, // 1MB
    warnOnLargeFiles: true,
  },
  keyboard: {
    shortcuts: [],
  },
  advanced: {
    customCssEnabled: false,
    customCssPath: null,
    loggingEnabled: true,
    logLevel: LogLevel.Info,
    logFilePath: '%APPDATA%/MarkRead/logs/app.log',
    logMaxSize: 10485760, // 10MB
    updateCheckFrequency: 'OnStartup',
    allowPreReleaseUpdates: false,
    animationsEnabled: true,
    animationDuration: 200,
    reducedMotion: false,
  },
});

interface SettingsState {
  settings: Settings;
  isLoading: boolean;
  isDirty: boolean;

  // Actions
  loadSettings: () => Promise<void>;
  saveSettings: () => Promise<boolean>;
  updateAppearance: (updates: Partial<Settings['appearance']>) => void;
  updateBehavior: (updates: Partial<Settings['behavior']>) => void;
  saveBehavior: (updates: Partial<Settings['behavior']>) => Promise<boolean>;
  updateSearch: (updates: Partial<Settings['search']>) => void;
  updatePerformance: (updates: Partial<Settings['performance']>) => void;
  updateAdvanced: (updates: Partial<Settings['advanced']>) => void;
  resetSettings: () => Promise<boolean>;
  resetFolderExclusions: () => void;
  resetDefaultFiles: () => void;
  reorderDefaultFile: (fromIndex: number, toIndex: number) => void;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: createDefaultSettings(),
  isLoading: false,
  isDirty: false,

  loadSettings: async () => {
    set({ isLoading: true });
    try {
      const result = await window.electronAPI.settings.load({});
      if (result.success && result.settings) {
        set({ settings: result.settings, isDirty: false });

        if (result.warnings && result.warnings.length > 0) {
          console.warn('Settings validation warnings:', result.warnings);
        }
      } else {
        console.error('Failed to load settings:', result.error);
      }
    } catch (error) {
      console.error('Error loading settings:', error);
    } finally {
      set({ isLoading: false });
    }
  },

  saveSettings: async () => {
    const { settings } = get();
    try {
      const result = await window.electronAPI.settings.save({ settings });
      if (result.success) {
        set({ isDirty: false });
        return true;
      } else {
        console.error('Failed to save settings:', result.error);
        return false;
      }
    } catch (error) {
      console.error('Error saving settings:', error);
      return false;
    }
  },

  updateAppearance: (updates) => {
    set((state) => ({
      settings: {
        ...state.settings,
        appearance: { ...state.settings.appearance, ...updates },
      },
      isDirty: true,
    }));
  },

  // Issue #36: a choice made outside the settings window. Only this change is saved: the settings
  // in memory can hold changes the reader did not save, or miss those of another window.
  saveBehavior: async (updates) => {
    set((state) => ({
      settings: { ...state.settings, behavior: { ...state.settings.behavior, ...updates } },
    }));
    try {
      const stored = await window.electronAPI.settings.load({});
      // Then these are the defaults, and saving them would replace what the reader has
      if (!stored.success || stored.warnings?.includes(SETTINGS_NOT_READ)) {
        throw new Error(stored.error || SETTINGS_NOT_READ);
      }
      const result = await window.electronAPI.settings.save({
        settings: { ...stored.settings, behavior: { ...stored.settings.behavior, ...updates } },
      });
      if (!result.success) throw new Error(result.error);
      return true;
    } catch (error) {
      console.error('Error saving settings:', error);
      return false;
    }
  },

  updateBehavior: (updates) => {
    set((state) => ({
      settings: {
        ...state.settings,
        behavior: { ...state.settings.behavior, ...updates },
      },
      isDirty: true,
    }));
  },

  updateSearch: (updates) => {
    set((state) => ({
      settings: {
        ...state.settings,
        search: { ...state.settings.search, ...updates },
      },
      isDirty: true,
    }));
  },

  updatePerformance: (updates) => {
    set((state) => ({
      settings: {
        ...state.settings,
        performance: { ...state.settings.performance, ...updates },
      },
      isDirty: true,
    }));
  },

  updateAdvanced: (updates) => {
    set((state) => ({
      settings: {
        ...state.settings,
        advanced: { ...state.settings.advanced, ...updates },
      },
      isDirty: true,
    }));
  },

  resetSettings: async () => {
    try {
      const result = await window.electronAPI.settings.reset({ confirm: true });
      if (result.success && result.settings) {
        set({ settings: result.settings, isDirty: false });
        return true;
      } else {
        console.error('Failed to reset settings:', result.error);
        return false;
      }
    } catch (error) {
      console.error('Error resetting settings:', error);
      return false;
    }
  },

  resetFolderExclusions: () => {
    set((state) => ({
      settings: {
        ...state.settings,
        behavior: {
          ...state.settings.behavior,
          folderExclusionPatterns: createDefaultExclusionPatterns(),
        },
      },
      isDirty: true,
    }));
  },

  resetDefaultFiles: () => {
    set((state) => ({
      settings: {
        ...state.settings,
        behavior: {
          ...state.settings.behavior,
          defaultFilesToOpen: createDefaultFileEntries(),
        },
      },
      isDirty: true,
    }));
  },

  reorderDefaultFile: (fromIndex, toIndex) => {
    set((state) => {
      const entries = [...state.settings.behavior.defaultFilesToOpen];
      const [movedEntry] = entries.splice(fromIndex, 1);
      entries.splice(toIndex, 0, movedEntry);

      return {
        settings: {
          ...state.settings,
          behavior: {
            ...state.settings.behavior,
            defaultFilesToOpen: entries,
          },
        },
        isDirty: true,
      };
    });
  },
}));
