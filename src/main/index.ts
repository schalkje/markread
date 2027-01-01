import { app, BrowserWindow, net, session } from 'electron';
import { tmpdir } from 'os';
import { pathToFileURL } from 'url';

import { createWindow } from './window-manager';
import { registerIpcHandlers } from './ipc-handlers';
import { registerExportHandlers } from './ipc/export-handlers';
import { initLogger } from './logger';
import { loadUIState } from './ui-state-manager';
import { mayOpenFileUrl, mayRead, rememberOpened } from './services/network-access';
import { initAutoUpdater, cleanupAutoUpdater } from './auto-updater';
import { initFileAssociations, setupMacOSFileHandler, parseFileFromArgs, handleFileOpen } from './file-associations';

// T019: Global error handler
process.on('uncaughtException', (error) => {
  console.error('Uncaught exception:', error);
  // Log to file via logger
});

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection:', reason);
});

let mainWindow: BrowserWindow | null = null;

// T020: Initialize logging
initLogger();

// Register custom protocol for serving local files
// This must be done before app.ready (at module level)
// CRITICAL: This can only be called ONCE - if called again it silently overwrites!
// TEMPORARY: Commented out to allow app to launch (protocol module undefined at module level)
// Images won't load without this, but we can test file tree functionality
console.log('[Main] Skipping protocol registration (temporary workaround)');
/*
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'mdfile',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true, // Required for loading media (images, videos, etc.)
      corsEnabled: true,
      bypassCSP: true,
    },
  },
]);
console.log('[Main] Custom protocol "mdfile" registered with privileges');
*/

// T072-T074: Initialize file associations (single-instance, protocol handlers)
// NOTE: Must be called before app.whenReady() but after app is available
// For now, moved inside whenReady to ensure app is fully initialized
// initFileAssociations(mainWindow);

// T072: Set up macOS file handler
// setupMacOSFileHandler(mainWindow);

app.whenReady().then(async () => {
    console.log('[Main] App ready, registering protocol handler...');

    // T072-T074: Initialize file associations after app is ready
    initFileAssociations(mainWindow);
    setupMacOSFileHandler(mainWindow);

    // MarkRead itself, and the page a PDF is made from, can be on another computer
    await Promise.all([rememberOpened(__dirname), rememberOpened(tmpdir())]);
    // A document can name a file on another computer, also in a style, and the page asks for it
    // before any script sees it
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      if (!/^file:/i.test(details.url)) return callback({ cancel: false });
      void mayOpenFileUrl(details.url).then((isAllowed) => callback({ cancel: !isAllowed }));
    });

    // Register protocol handler for mdfile:// URLs on the default session
    // CRITICAL: Must register on the session object, not the global protocol object
    session.defaultSession.protocol.handle('mdfile', async (request) => {
    // protocol.handle('mdfile', async (request) => {
      console.log('[Protocol] ===== HANDLER CALLED =====');
      try {
        // Extract URL-encoded path from mdfile:///encoded-path
        const url = request.url;
        console.log('[Protocol] Received URL:', url);

        const encodedPath = url.replace(/^mdfile:\/\/\/?/, '');
        console.log('[Protocol] Encoded path:', encodedPath);

        // Decode the URL-encoded file path
        const filePath = decodeURIComponent(encodedPath);
        console.log('[Protocol] Decoded file path:', filePath);

        // Security check: Ensure we're only serving files (not a web request)
        if (filePath.startsWith('http://') || filePath.startsWith('https://')) {
          console.error('[Protocol] Blocked attempt to access web URL via mdfile protocol:', filePath);
          return new Response('Forbidden', { status: 403 });
        }

        // pathToFileURL handles encoding properly. It also works out `..`, so its address is checked
        // too; the path goes first, because pathToFileURL throws on some network paths.
        const fileUrl = mayRead(filePath) ? pathToFileURL(filePath).href : null;
        if (!fileUrl || !await mayOpenFileUrl(fileUrl)) {
          console.warn('[Protocol] Refused a file on another computer in the network');
          return new Response('Forbidden', { status: 403 });
        }

        console.log('[Protocol] Serving file:', filePath);

        const response = await net.fetch(fileUrl);
        // Without this the page keeps showing an image as it was when it was first read (issue #34)
        const headers = new Headers(response.headers);
        headers.set('Cache-Control', 'no-store');
        return new Response(response.body, { status: response.status, headers });
      } catch (error) {
        console.error('[Protocol] Error serving local file:', error);
        return new Response('File not found', { status: 404 });
      }
    });
    console.log('[Main] Protocol handler registered successfully');

    // T167: Load UI state to restore window bounds and folders
    const uiState = await loadUIState();

    // T009: Create main window with security config
    // T167: Restore window bounds from saved state
    mainWindow = createWindow({
      x: uiState.windowBounds.x,
      y: uiState.windowBounds.y,
      width: uiState.windowBounds.width,
      height: uiState.windowBounds.height,
      isMaximized: uiState.windowBounds.isMaximized,
    });

    // T167: Send initial state to renderer for folders/tabs restoration
    mainWindow.webContents.once('did-finish-load', () => {
      mainWindow?.webContents.send('app:initialState', {
        folders: uiState.folders,
        activeFolder: uiState.activeFolder,
        recentItems: uiState.recentItems,
        splitLayouts: uiState.splitLayouts,
      });
    });

    // Initialize cache manager (must be done after app is ready)
    const { cacheManager } = await import('./services/storage/cache-manager');
    await cacheManager.initialize();

    // T011: Register all IPC handlers (must be done after window is created)
    registerIpcHandlers(mainWindow);

    // T016: Register export IPC handlers
    registerExportHandlers(mainWindow);

    // T037: Initialize auto-updater (skip in dev mode, portable mode)
    initAutoUpdater();

    // T072: Handle file open on startup (if launched with file path argument)
    const startupFilePath = parseFileFromArgs(process.argv);
    if (startupFilePath && mainWindow) {
      handleFileOpen(mainWindow, startupFilePath);
    }

    app.on('activate', () => {
      // On macOS re-create window when dock icon is clicked
      if (BrowserWindow.getAllWindows().length === 0) {
        mainWindow = createWindow();
      }
    });
  });

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// T107: Cleanup file watchers on app quit
// T167: Save UI state immediately before quitting
// T037-T045: Cleanup auto-updater timers
app.on('before-quit', async () => {
  // Cleanup auto-updater
  cleanupAutoUpdater();

  // TODO: Cleanup file watchers (when implemented)
  // await stopAllWatchers();

  // Save window bounds immediately before quit
  if (mainWindow && !mainWindow.isDestroyed()) {
    // TODO: Save UI state (when saveUIStateImmediate is implemented)
    /*
    const bounds = mainWindow.getBounds();
    const isMaximized = mainWindow.isMaximized();

    await saveUIStateImmediate({
      windowBounds: {
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        isMaximized,
      },
    });
    */
  }
});
