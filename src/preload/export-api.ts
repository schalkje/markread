/**
 * Export API Bridge (Preload)
 * Task: T015
 * Exposes export IPC channels to the renderer process securely
 */

import { contextBridge, ipcRenderer } from 'electron';
import type { ExportOptions, FolderExportOptions, ExportSettings, ExportWarning } from '../shared/types/export';

export interface ExportAPI {
  // PDF Export
  exportToPdf: (payload: {
    htmlContent: string;
    defaultFilename?: string;
    options?: Partial<Pick<ExportOptions, 'pageSize' | 'margins' | 'printBackground'>>;
  }) => Promise<{
    success: boolean;
    cancelled?: boolean;
    job?: { id: string; status: string; destination: string; warnings?: ExportWarning[] };
    error?: { code: string; message: string; retryable: boolean; details?: string };
  }>;

  // T069: Folder PDF Export
  exportFolderToPdf: (payload: {
    folderPath: string;
    defaultFilename?: string;
    options?: Partial<Pick<FolderExportOptions, 'pageSize' | 'margins' | 'printBackground' | 'includeSubfolders' | 'generateTOC' | 'coverPage' | 'gitInfo' | 'subfolderPath' | 'pdfStyling' | 'repositoryInfo'>>;
  }) => Promise<{
    success: boolean;
    cancelled?: boolean;
    job?: { id: string; status: string; destination: string; warnings?: ExportWarning[]; filesProcessed?: number };
    error?: { code: string; message: string; retryable: boolean; details?: string };
  }>;

  // Single-file PDF Export (with cover page) — reads file from disk
  exportSingleFileToPdf: (payload: {
    filePath: string;
    defaultFilename?: string;
    options?: Partial<Pick<FolderExportOptions, 'pageSize' | 'margins' | 'printBackground' | 'coverPage' | 'pdfStyling'>>;
  }) => Promise<{
    success: boolean;
    cancelled?: boolean;
    job?: { id: string; status: string; destination: string; warnings?: ExportWarning[]; filesProcessed?: number };
    error?: { code: string; message: string; retryable: boolean; details?: string };
  }>;

  // Diagram Save
  saveDiagram: (payload: {
    defaultFilename?: string;
    svgData: string;
    pngDataBase64: string;
  }) => Promise<{
    success: boolean;
    cancelled?: boolean;
    filePath?: string;
    error?: string;
  }>;

  // Issue #34: `src` is the address of an image in the page
  readImage: (payload: { src: string }) => Promise<{ success: boolean; dataUrl?: string; error?: string }>;
  saveImage: (payload: {
    src: string;
    pngDataBase64?: string; // An SVG as a picture
  }) => Promise<{ success: boolean; cancelled?: boolean; error?: string }>;
  // Issue #69: copying gives no error when Windows refuses the clipboard
  isOnClipboard: (payload: { png: Uint8Array }) => Promise<boolean>;

  // Cancel Export
  cancelExport: (jobId: string) => Promise<{ success: boolean; error?: string }>;

  // Settings
  getSettings: () => Promise<{ success: boolean; settings?: ExportSettings; error?: string }>;
  updateSettings: (settings: Partial<ExportSettings>) => Promise<{ success: boolean; error?: string }>;

  // Open exported file
  openExportedFile: (filePath: string) => Promise<{ success: boolean; error?: string }>;

  // Reveal exported file in the OS file manager (Explorer / Finder)
  revealExportedFile: (filePath: string) => Promise<{ success: boolean; error?: string }>;

  // Logs
  getLogs: (limit?: number) => Promise<{ success: boolean; logs?: any[]; error?: string }>;
  openLogsFolder: () => Promise<{ success: boolean; error?: string }>;

  // Progress events
  onProgress: (callback: (data: {
    jobId: string;
    status: string;
    progress: { filesProcessed: number; totalFiles: number; percentComplete: number; currentFile?: string };
    warnings?: ExportWarning[];
    error?: { code: string; message: string; retryable: boolean };
  }) => void) => () => void;
}

/**
 * Expose export API to renderer
 */
export function exposeExportAPI(): void {
  const exportApi: ExportAPI = {
    exportToPdf: (payload) => ipcRenderer.invoke('export:pdf:single', payload),
    exportFolderToPdf: (payload) => ipcRenderer.invoke('export:pdf:folder', payload),
    exportSingleFileToPdf: (payload) => ipcRenderer.invoke('export:pdf:singleFile', payload),
    saveDiagram: (payload) => ipcRenderer.invoke('diagram:save', payload),
    readImage: (payload) => ipcRenderer.invoke('image:read', payload),
    saveImage: (payload) => ipcRenderer.invoke('image:save', payload),
    isOnClipboard: (payload) => ipcRenderer.invoke('image:isOnClipboard', payload),
    cancelExport: (jobId) => ipcRenderer.invoke('export:cancel', { jobId }),
    getSettings: () => ipcRenderer.invoke('export:settings:get'),
    updateSettings: (settings) => ipcRenderer.invoke('export:settings:update', { settings }),
    openExportedFile: (filePath) => ipcRenderer.invoke('export:open-file', { filePath }),
    revealExportedFile: (filePath) => ipcRenderer.invoke('export:reveal-in-folder', { filePath }),
    getLogs: (limit) => ipcRenderer.invoke('export:logs:get', { limit }),
    openLogsFolder: () => ipcRenderer.invoke('export:logs:open-folder'),
    onProgress: (callback) => {
      const listener = (_: any, data: any) => callback(data);
      ipcRenderer.on('export:progress', listener);
      return () => ipcRenderer.removeListener('export:progress', listener);
    },
  };

  contextBridge.exposeInMainWorld('exportApi', exportApi);
}
