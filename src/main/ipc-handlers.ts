import { ipcMain, dialog, BrowserWindow, shell, app } from 'electron';
import type { OpenDialogOptions, OpenDialogReturnValue, WebContents } from 'electron';
import { readFile, stat, readdir } from 'fs/promises';
import * as path from 'path';
import { z } from 'zod';
import { startWatching, stopWatching } from './file-watcher';
import { createWindow, setGlobalZoom, getGlobalZoom } from './window-manager';
import { loadUIState, saveUIState } from './ui-state-manager';
import { registerGitHandlers } from './ipc/git-handlers';
import { registerRecentsFavoritesHandlers } from './ipc/recents-favorites-handlers';
import { registerSearchHandlers } from './ipc/search-handlers';
import { registerSettingsHandlers } from './ipc/settings-handlers';
import { mayOpen, rememberOpened } from './services/network-access';
import { resolveLinkPath } from './services/path-resolver';
import { areDifferentFiles } from './services/same-file';

// T011: IPC handler registration system with Zod validation (research.md Section 6)

// Helper: Validate IPC payload with Zod schema
function validatePayload<T>(schema: z.ZodSchema<T>, payload: unknown): T {
  return schema.parse(payload);
}

// Helper: Show an open dialog that stays on top of the window that asked for it (issue #32)
function showOpenDialog(sender: WebContents, options: OpenDialogOptions): Promise<OpenDialogReturnValue> {
  const parent = BrowserWindow.fromWebContents(sender);
  return parent ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options);
}

// T034: file:read IPC handler
const ReadFilePayloadSchema = z.object({
  filePath: z.string().min(1),
});

// Export registration function
export function registerIpcHandlers(mainWindow: BrowserWindow) {
  // T034: file:read IPC handler
  ipcMain.handle('file:read', async (_event, payload) => {
    try {
      const { filePath } = validatePayload(ReadFilePayloadSchema, payload);
      await rememberOpened(filePath);

      const content = await readFile(filePath, 'utf-8');
      const stats = await stat(filePath);

      return {
        success: true,
        content,
        modificationTime: stats.mtimeMs,
        fileSize: stats.size,
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.message,
      };
    }
  });

  // T035: file:openFileDialog IPC handler
  ipcMain.handle('file:openFileDialog', async (event) => {
    try {
      const result = await showOpenDialog(event.sender, {
        properties: ['openFile'],
        filters: [{ name: 'Markdown Files', extensions: ['md', 'markdown'] }],
      });

      return {
        success: true,
        filePaths: result.filePaths,
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.message,
      };
    }
  });

  // T098: file:openFolderDialog IPC handler
  ipcMain.handle('file:openFolderDialog', async (event, payload) => {
    try {
      const OpenFolderPayloadSchema = z.object({
        defaultPath: z.string().optional(),
      });

      const { defaultPath } = validatePayload(OpenFolderPayloadSchema, payload);

      const result = await showOpenDialog(event.sender, {
        properties: ['openDirectory'],
        defaultPath,
      });

      // Handle user cancellation
      if (result.canceled || result.filePaths.length === 0) {
        return {
          success: true,
          folderPath: undefined,
        };
      }

      return {
        success: true,
        folderPath: result.filePaths[0],
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.message,
      };
    }
  });

  // T036: file:resolvePath IPC handler for image resolution
  ipcMain.handle('file:resolvePath', async (_event, payload) => {
    try {
      const ResolvePathSchema = z.object({
        basePath: z.string().min(1),
        relativePath: z.string().min(1),
      });

      const { basePath, relativePath } = validatePayload(ResolvePathSchema, payload);

      console.log('[resolvePath] Input:', { basePath, relativePath });

      // Issue #23: markdown-it percent-encodes hrefs ("My%20File.md"), so the
      // resolver decodes before resolving (falling back to the raw value) and
      // maps directories to README.md or a listing. See path-resolver.ts.
      const result = await resolveLinkPath(basePath, relativePath);

      console.log('[resolvePath] Returning:', result);
      return result;
    } catch (error: any) {
      console.error('[resolvePath] Error:', error.message);
      return {
        success: false,
        error: error.message,
      };
    }
  });

  // Issue #42: whether two paths that differ only in case are two files or folders
  ipcMain.handle('file:areDifferent', async (_event, payload) => {
    try {
      const { a, b } = validatePayload(z.object({ a: z.string().min(1), b: z.string().min(1) }), payload);
      return { success: true, different: await areDifferentFiles(a, b) };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  });

  // Get image data as base64 data URL
  ipcMain.handle('file:getImageData', async (_event, payload) => {
    try {
      const GetImageDataSchema = z.object({
        filePath: z.string().min(1),
      });

      const { filePath } = validatePayload(GetImageDataSchema, payload);
      if (!await mayOpen(filePath)) return { success: false, error: 'The image is on another computer in the network' };

      console.log('[getImageData] Reading image:', filePath);

      // Import required modules
      const fs = await import('fs/promises');
      const path = await import('path');

      // Security check: ensure file exists and is not a directory
      const stats = await fs.stat(filePath);
      if (stats.isDirectory()) {
        return {
          success: false,
          error: 'Path is a directory, not a file',
        };
      }

      // Read the file
      const buffer = await fs.readFile(filePath);

      // Get MIME type based on extension
      const ext = path.extname(filePath).toLowerCase();
      const mimeTypes: Record<string, string> = {
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.gif': 'image/gif',
        '.svg': 'image/svg+xml',
        '.webp': 'image/webp',
        '.bmp': 'image/bmp',
        '.ico': 'image/x-icon',
      };
      const mimeType = mimeTypes[ext] || 'application/octet-stream';

      // Convert to base64
      const base64 = buffer.toString('base64');
      const dataUrl = `data:${mimeType};base64,${base64}`;

      console.log('[getImageData] Success, data URL length:', dataUrl.length);

      return {
        success: true,
        dataUrl,
      };
    } catch (error: any) {
      console.error('[getImageData] Error:', error.message);
      return {
        success: false,
        error: error.message,
      };
    }
  });

  // Get directory listing for dynamic markdown generation
  ipcMain.handle('file:getDirectoryListing', async (_event, payload) => {
    try {
      const DirectoryListingSchema = z.object({
        directoryPath: z.string().min(1),
      });

      const { directoryPath } = validatePayload(DirectoryListingSchema, payload);
      await rememberOpened(directoryPath);

      const path = await import('path');
      const fs = await import('fs/promises');

      // Helper to extract first heading from a markdown file
      const extractFirstHeading = async (filePath: string): Promise<string | null> => {
        try {
          const content = await fs.readFile(filePath, 'utf-8');
          const lines = content.split('\n');
          for (const line of lines) {
            const trimmed = line.trim();
            if (trimmed.startsWith('#')) {
              // Remove the # characters and any leading/trailing whitespace
              return trimmed.replace(/^#+\s*/, '').trim();
            }
          }
          return null;
        } catch {
          return null;
        }
      };

      // Read directory contents
      const entries = await fs.readdir(directoryPath, { withFileTypes: true });

      // Filter and sort: directories first, then files, alphabetically
      const directories = entries
        .filter(entry => entry.isDirectory())
        .map(entry => ({
          name: entry.name,
          isDirectory: true,
          title: null,
        }))
        .sort((a, b) => a.name.localeCompare(b.name));

      // Process files: extract first heading for title
      const fileEntries = entries
        .filter(entry => entry.isFile() && (entry.name.endsWith('.md') || entry.name.endsWith('.markdown')));

      const files = await Promise.all(
        fileEntries.map(async (entry) => {
          const filePath = path.join(directoryPath, entry.name);
          const title = await extractFirstHeading(filePath);
          return {
            name: entry.name,
            isDirectory: false,
            title: title || entry.name.replace(/\.(md|markdown)$/i, ''),
          };
        })
      );
      files.sort((a, b) => a.name.localeCompare(b.name));

      return {
        success: true,
        items: [...directories, ...files],
      };
    } catch (error: any) {
      console.error('[getDirectoryListing] Error:', error.message);
      return {
        success: false,
        error: error.message,
      };
    }
  });

  // T102: file:getFolderTree IPC handler for file tree sidebar
  ipcMain.handle('file:getFolderTree', async (_event, payload) => {
    try {
      const GetFolderTreeSchema = z.object({
        folderPath: z.string().min(1),
        includeHidden: z.boolean(),
        maxDepth: z.number().optional(),
        excludedFolders: z.array(z.string()).optional(),
      });

      const { folderPath, includeHidden, maxDepth, excludedFolders = [] } = validatePayload(
        GetFolderTreeSchema,
        payload
      );
      await rememberOpened(folderPath);

      // Validate that the folder path exists
      try {
        const stats = await stat(folderPath);
        if (!stats.isDirectory()) {
          return {
            success: false,
            error: 'Path is not a directory',
          };
        }
      } catch (error: any) {
        return {
          success: false,
          error: `Folder not found: ${error.message}`,
        };
      }

      // Below the root an unreadable folder is left out, but the root itself has to be readable
      try {
        await readdir(folderPath);
      } catch (error: any) {
        return {
          success: false,
          error: `Folder cannot be read: ${error.message}`,
        };
      }

      let totalFiles = 0;

      // Recursive function to build file tree
      async function buildTree(
        dirPath: string,
        currentDepth: number = 0
      ): Promise<any> {
        const name = path.basename(dirPath);
        const node: any = {
          name,
          path: dirPath,
          type: 'directory',
          children: [],
        };

        // Check max depth
        if (maxDepth !== undefined && currentDepth >= maxDepth) {
          return node;
        }

        try {
          const entries = await readdir(dirPath, { withFileTypes: true });

          for (const entry of entries) {
            // Skip hidden files if not included
            if (!includeHidden && entry.name.startsWith('.')) {
              continue;
            }

            const fullPath = path.join(dirPath, entry.name);

            if (entry.isDirectory()) {
              // Skip excluded folders
              if (excludedFolders.includes(entry.name)) {
                continue;
              }
              // Recursively process subdirectories
              const childNode = await buildTree(fullPath, currentDepth + 1);
              if (childNode.children && childNode.children.length > 0) {
                // Only include directories that contain markdown files
                node.children.push(childNode);
              }
            } else if (entry.isFile() && isMarkdownFile(entry.name)) {
              // Include markdown files
              totalFiles++;
              const stats = await stat(fullPath);
              node.children.push({
                name: entry.name,
                path: fullPath,
                type: 'file',
                size: stats.size,
                modificationTime: stats.mtimeMs,
              });
            }
          }

          // Sort children: directories first, then files, alphabetically
          node.children.sort((a: any, b: any) => {
            if (a.type === b.type) {
              return a.name.localeCompare(b.name, undefined, {
                numeric: true,
                sensitivity: 'base',
              });
            }
            return a.type === 'directory' ? -1 : 1;
          });
        } catch (error: any) {
          // If we can't read a directory (permissions, etc), return empty
          console.error(`Error reading directory ${dirPath}:`, error.message);
        }

        return node;
      }

      // Helper to check if file is markdown
      function isMarkdownFile(fileName: string): boolean {
        const ext = path.extname(fileName).toLowerCase();
        return ext === '.md' || ext === '.markdown';
      }

      const tree = await buildTree(folderPath);

      return {
        success: true,
        tree,
        totalFiles,
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.message,
      };
    }
  });

  // T108: file:watchFolder IPC handler
  ipcMain.handle('file:watchFolder', async (_event, payload) => {
    console.log('[ipc-handlers] file:watchFolder called with payload:', payload);
    try {
      const WatchFolderSchema = z.object({
        folderPath: z.string().min(1),
        filePatterns: z.array(z.string()),
        ignorePatterns: z.array(z.string()),
        debounceMs: z.number().min(100).max(2000),
      });

      const { folderPath, filePatterns, ignorePatterns, debounceMs } = validatePayload(
        WatchFolderSchema,
        payload
      );
      await rememberOpened(folderPath);

      console.log('[ipc-handlers] Validated payload:', { folderPath, filePatterns, ignorePatterns, debounceMs });

      // Validate that the folder path exists
      try {
        const stats = await stat(folderPath);
        if (!stats.isDirectory()) {
          return {
            success: false,
            error: 'Path is not a directory',
          };
        }
      } catch (error: any) {
        return {
          success: false,
          error: `Folder not found: ${error.message}`,
        };
      }

      // Generate unique watcher ID
      const watcherId = `watcher-${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;
      console.log('[ipc-handlers] Generated watcherId:', watcherId);

      // Start watching
      await startWatching(
        {
          watcherId,
          folderPath,
          filePatterns,
          ignorePatterns,
          debounceMs,
        },
        mainWindow
      );

      console.log('[ipc-handlers] Successfully started watcher:', watcherId);
      return {
        success: true,
        watcherId,
      };
    } catch (error: any) {
      console.error('[ipc-handlers] Error in file:watchFolder:', error);
      return {
        success: false,
        error: error.message,
      };
    }
  });

  // T108: file:stopWatching IPC handler
  ipcMain.handle('file:stopWatching', async (_event, payload) => {
    try {
      const StopWatchingSchema = z.object({
        watcherId: z.string().min(1),
      });

      const { watcherId } = validatePayload(StopWatchingSchema, payload);

      await stopWatching(watcherId);

      return {
        success: true,
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.message,
      };
    }
  });

  // shell:openExternal IPC handler for opening external URLs
  ipcMain.handle('shell:openExternal', async (_event, payload) => {
    try {
      const OpenExternalSchema = z.object({
        url: z.string().url(),
      });

      const { url } = validatePayload(OpenExternalSchema, payload);

      // Security: Only allow http and https URLs
      if (!url.startsWith('http://') && !url.startsWith('https://')) {
        return {
          success: false,
          error: 'Only HTTP and HTTPS URLs are allowed',
        };
      }

      await shell.openExternal(url);

      return {
        success: true,
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.message,
      };
    }
  });

  // T159j: Window control IPC handlers for custom title bar
  ipcMain.handle('window:minimize', async () => {
    try {
      mainWindow.minimize();
      return { success: true };
    } catch (error: any) {
      return {
        success: false,
        error: error.message,
      };
    }
  });

  ipcMain.handle('window:maximize', async () => {
    try {
      if (mainWindow.isMaximized()) {
        mainWindow.unmaximize();
      } else {
        mainWindow.maximize();
      }
      return {
        success: true,
        isMaximized: mainWindow.isMaximized(),
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.message,
      };
    }
  });

  ipcMain.handle('window:close', async () => {
    try {
      mainWindow.close();
      return { success: true };
    } catch (error: any) {
      return {
        success: false,
        error: error.message,
      };
    }
  });

  ipcMain.handle('window:isMaximized', async () => {
    try {
      return {
        success: true,
        isMaximized: mainWindow.isMaximized(),
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.message,
      };
    }
  });

  // Toggle fullscreen mode
  ipcMain.handle('window:toggleFullScreen', async () => {
    try {
      const isFullScreen = mainWindow.isFullScreen();
      mainWindow.setFullScreen(!isFullScreen);
      return {
        success: true,
        isFullScreen: !isFullScreen,
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.message,
      };
    }
  });

  // Issue #29: initial state per new window, kept until the renderer pulls it
  // (`window:getInitialState`). The push on `did-finish-load` can race the
  // renderer's listener registration, so the renderer asks for it on mount too.
  const pendingWindowInitialState = new Map<number, { filePath?: string; folderPath?: string; tabState?: any; fragment?: string }>();

  // T163b: window:createNew IPC handler for spawning new windows
  ipcMain.handle('window:createNew', async (_event, payload) => {
    try {
      const CreateNewWindowSchema = z.object({
        filePath: z.string().optional(),
        folderPath: z.string().optional(),
        tabState: z.any().optional(), // Tab state to transfer
        fragment: z.string().optional(), // Issue #29: heading to align in the new window
      });

      const { filePath, folderPath, tabState, fragment } = validatePayload(
        CreateNewWindowSchema,
        payload
      );

      // Create new window
      const newWindow = createWindow();
      const windowId = newWindow.id;

      // If initial state is provided, remember it and push it once the page has loaded
      if (filePath || folderPath || tabState) {
        const initialState = { filePath, folderPath, tabState, fragment };
        pendingWindowInitialState.set(windowId, initialState);
        newWindow.webContents.once('did-finish-load', () => {
          if (!newWindow.isDestroyed()) {
            newWindow.webContents.send('window:initialState', initialState);
          }
        });
        newWindow.once('closed', () => {
          pendingWindowInitialState.delete(windowId);
        });
      }

      // Wait for window to be ready
      await new Promise<void>((resolve) => {
        newWindow.once('ready-to-show', () => {
          resolve();
        });
      });

      return {
        success: true,
        windowId,
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.message,
      };
    }
  });

  // Issue #29: renderer pulls the initial state of the window it runs in (once)
  ipcMain.handle('window:getInitialState', async (event) => {
    const senderWindow = BrowserWindow.fromWebContents(event.sender);
    const state = senderWindow ? pendingWindowInitialState.get(senderWindow.id) : undefined;
    if (senderWindow && state) {
      pendingWindowInitialState.delete(senderWindow.id);
    }
    return { success: true, state: state ?? null };
  });

  // T051d: window:setGlobalZoom IPC handler
  ipcMain.handle('window:setGlobalZoom', async (event, payload) => {
    try {
      const SetGlobalZoomSchema = z.object({
        zoomFactor: z.number().min(0.5).max(3.0), // 50%-300%
      });

      const { zoomFactor } = validatePayload(SetGlobalZoomSchema, payload);

      // Get the window that sent this request
      const senderWindow = BrowserWindow.fromWebContents(event.sender);
      if (!senderWindow) {
        return {
          success: false,
          zoomFactor: 1.0,
          error: 'Window not found',
        };
      }

      // Apply global zoom
      const appliedZoom = setGlobalZoom(senderWindow.id, zoomFactor);

      return {
        success: true,
        zoomFactor: appliedZoom,
      };
    } catch (error: any) {
      return {
        success: false,
        zoomFactor: 1.0,
        error: error.message,
      };
    }
  });

  // T051d: window:getGlobalZoom IPC handler
  ipcMain.handle('window:getGlobalZoom', async (event) => {
    try {
      // Get the window that sent this request
      const senderWindow = BrowserWindow.fromWebContents(event.sender);
      if (!senderWindow) {
        return {
          success: false,
          zoomFactor: 1.0,
          error: 'Window not found',
        };
      }

      const zoomFactor = getGlobalZoom(senderWindow.id);

      return {
        success: true,
        zoomFactor,
      };
    } catch (error: any) {
      return {
        success: false,
        zoomFactor: 1.0,
        error: error.message,
      };
    }
  });

  // T165: uiState:load IPC handler
  ipcMain.handle('uiState:load', async () => {
    try {
      const uiState = await loadUIState();
      return {
        success: true,
        uiState,
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.message,
      };
    }
  });

  // T165: uiState:save IPC handler
  ipcMain.handle('uiState:save', async (_event, payload) => {
    try {
      const SaveUIStateSchema = z.object({
        uiState: z.any(), // Partial<UIState>
      });

      const { uiState } = validatePayload(SaveUIStateSchema, payload);

      await saveUIState(uiState);

      return {
        success: true,
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.message,
      };
    }
  });

  // T173: PDF export via Chromium print-to-PDF
  ipcMain.handle('file:exportToPDF', async (_event, payload) => {
    try {
      const ExportToPDFSchema = z.object({
        filePath: z.string().min(1),
        htmlContent: z.string().min(1),
      });

      const { filePath, htmlContent } = validatePayload(ExportToPDFSchema, payload);

      // Create a hidden window for PDF generation
      const pdfWindow = new BrowserWindow({
        show: false,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
        },
      });

      // Load the HTML content
      await pdfWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(htmlContent)}`);

      // Wait for content to be ready
      await new Promise<void>((resolve) => {
        pdfWindow.webContents.once('did-finish-load', () => {
          // Give time for any async rendering (diagrams, etc)
          setTimeout(() => resolve(), 500);
        });
      });

      // Generate PDF
      const pdfData = await pdfWindow.webContents.printToPDF({
        margins: {
          top: 0.5,
          right: 0.5,
          bottom: 0.5,
          left: 0.5,
        },
        printBackground: true,
        landscape: false,
        pageSize: 'A4',
      });

      // Save PDF to disk
      const fs = await import('fs/promises');
      await fs.writeFile(filePath, pdfData);

      // Close the hidden window
      pdfWindow.close();

      return {
        success: true,
        filePath,
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.message,
      };
    }
  });

  // app:getVersion IPC handler - returns version from package.json
  ipcMain.handle('app:getVersion', async () => {
    return {
      success: true,
      version: app.getVersion(),
    };
  });

  // app:getChangelog IPC handler - returns changelog for current minor version series
  // e.g., for version 0.7.2, returns combined changes from 0.7.1, 0.7.2, etc.
  ipcMain.handle('app:getChangelog', async () => {
    try {
      const version = app.getVersion();
      const changelogPath = path.join(app.getAppPath(), 'CHANGELOG.md');

      const content = await readFile(changelogPath, 'utf-8');

      // Parse version to get minor version prefix (e.g., "0.7" from "0.7.2")
      const versionParts = version.split('.');
      if (versionParts.length < 2) {
        return {
          success: true,
          version,
          changes: null,
        };
      }
      const minorVersionPrefix = `${versionParts[0]}.${versionParts[1]}`;

      // Find all version headers in the changelog that match the minor version
      const versionHeaderRegex = /## \[(\d+\.\d+\.\d+)\](?: - ([\d-]+))?/g;
      const matchingVersions: { version: string; date: string | null; startIndex: number }[] = [];

      let match;
      while ((match = versionHeaderRegex.exec(content)) !== null) {
        const foundVersion = match[1];
        const foundDate = match[2] || null;
        // Check if this version belongs to the same minor version series
        if (foundVersion.startsWith(minorVersionPrefix + '.')) {
          matchingVersions.push({
            version: foundVersion,
            date: foundDate,
            startIndex: match.index,
          });
        }
      }

      if (matchingVersions.length === 0) {
        return {
          success: true,
          version,
          changes: null,
        };
      }

      // Sort by version number descending (newest first)
      matchingVersions.sort((a, b) => {
        const aParts = a.version.split('.').map(Number);
        const bParts = b.version.split('.').map(Number);
        for (let i = 0; i < Math.max(aParts.length, bParts.length); i++) {
          const aVal = aParts[i] || 0;
          const bVal = bParts[i] || 0;
          if (bVal !== aVal) return bVal - aVal;
        }
        return 0;
      });

      // Extract the included version numbers for display
      const includedVersions = matchingVersions.map(v => v.version);

      // Combined changes map: category -> items
      const combinedChanges = new Map<string, string[]>();
      let latestDate: string | null = null;

      // Process each matching version section
      for (const versionInfo of matchingVersions) {
        // Use the date from the newest version
        if (!latestDate && versionInfo.date) {
          latestDate = versionInfo.date;
        }

        // Find the end of this version's section
        const versionHeader = `## [${versionInfo.version}]`;
        const afterHeader = content.substring(versionInfo.startIndex + versionHeader.length);
        const nextVersionMatch = afterHeader.match(/\n## \[/);
        const releaseNotesIndex = afterHeader.indexOf('\n## Release Notes');

        let endOffset: number;
        if (nextVersionMatch && (releaseNotesIndex === -1 || nextVersionMatch.index! < releaseNotesIndex)) {
          endOffset = nextVersionMatch.index!;
        } else if (releaseNotesIndex !== -1) {
          endOffset = releaseNotesIndex;
        } else {
          endOffset = afterHeader.length;
        }

        const versionSection = content.substring(
          versionInfo.startIndex,
          versionInfo.startIndex + versionHeader.length + endOffset
        );

        // Parse this version's changes
        const lines = versionSection.split('\n');
        let currentCategory = '';
        let uncategorizedItems: string[] = [];

        for (const line of lines) {
          if (line.startsWith('### ')) {
            currentCategory = line.replace('### ', '').trim();
            if (!combinedChanges.has(currentCategory)) {
              combinedChanges.set(currentCategory, []);
            }
          } else if (line.startsWith('- ')) {
            const item = line.replace('- ', '').trim();
            if (currentCategory) {
              const items = combinedChanges.get(currentCategory)!;
              // Avoid duplicates
              if (!items.includes(item)) {
                items.push(item);
              }
            } else {
              uncategorizedItems.push(item);
            }
          }
        }

        // Handle uncategorized items
        if (uncategorizedItems.length > 0) {
          if (!combinedChanges.has('Changes')) {
            combinedChanges.set('Changes', []);
          }
          const changesItems = combinedChanges.get('Changes')!;
          for (const item of uncategorizedItems) {
            if (!changesItems.includes(item)) {
              changesItems.push(item);
            }
          }
        }
      }

      // Convert map to array, putting "Changes" first if it exists
      const changes: { category: string; items: string[] }[] = [];
      if (combinedChanges.has('Changes')) {
        changes.push({ category: 'Changes', items: combinedChanges.get('Changes')! });
        combinedChanges.delete('Changes');
      }
      for (const [category, items] of combinedChanges) {
        if (items.length > 0) {
          changes.push({ category, items });
        }
      }

      return {
        success: true,
        version,
        date: latestDate,
        changes,
        includedVersions,
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.message,
      };
    }
  });

  // Register Git IPC handlers
  registerGitHandlers();

  // Register Recents and Favorites IPC handlers
  registerRecentsFavoritesHandlers();

  // T007: Register Search IPC handlers
  registerSearchHandlers();

  // Register Settings IPC handlers
  registerSettingsHandlers();

  console.log('IPC handlers registered');
}
