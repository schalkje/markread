/**
 * Starts and closes the built application for the end-to-end tests (issue #51).
 */

import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import * as path from 'path';

const CLOSE_LIMIT_MS = 5000;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The process of each application. `app.process()` is the cmd.exe that Playwright starts on Windows. */
const processIds = new WeakMap<ElectronApplication, number>();

function isRunning(processId: number): boolean {
  try {
    process.kill(processId, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Node.js cleans up memory during the start, and with it the answer that Playwright waits for.
 * Playwright then says that the execution context was destroyed. The question did run, so this
 * keeps its answer in the application, and asks for that again.
 */
function keepAnswers(app: ElectronApplication): void {
  const evaluate = app.evaluate.bind(app) as (run: unknown, arg: unknown) => Promise<unknown>;
  let questions = 0;
  app.evaluate = (async (question: unknown, arg: unknown) => {
    const id = ++questions;
    for (let attempt = 1; ; attempt++) {
      try {
        return await evaluate((api: unknown, asked: { id: number; source: string; arg: unknown }) => {
          const state = globalThis as unknown as { answers?: Map<number, unknown> };
          state.answers ??= new Map();
          if (!state.answers.has(asked.id)) {
            state.answers.set(asked.id, (async () => (0, eval)(`(${asked.source})`)(api, asked.arg))());
          }
          return state.answers.get(asked.id);
        }, { id, source: String(question), arg });
      } catch (error) {
        if (attempt === 20 || !String(error).includes('Execution context was destroyed')) throw error;
      }
    }
  }) as ElectronApplication['evaluate'];
}

/**
 * Start the application with its own settings, in the folder `user-data` of `root`, so that a test
 * never touches those of an installed MarkRead. Gives it when its first page is there.
 */
export async function startApp(root: string): Promise<{ electronApp: ElectronApplication; page: Page }> {
  const electronApp = await electron.launch({
    args: [path.join(__dirname, '../../out/main/index.js'), `--user-data-dir=${path.join(root, 'user-data')}`],
    timeout: 60000,
  });
  keepAnswers(electronApp);
  processIds.set(electronApp, await electronApp.evaluate(() => process.pid));
  const page = await electronApp.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.setViewportSize({ width: 1280, height: 800 });
  return { electronApp, page };
}

/**
 * Close the application, and stop it when that takes too long. Its own code is done in a few
 * hundredths of a second; Electron can need seconds after that on a busy computer.
 */
export async function stopApp(app: ElectronApplication | undefined): Promise<void> {
  const processId = app && processIds.get(app);
  if (!app || !processId) return;

  const closing = app.close().catch((error) => console.warn('[app] Closing failed:', error));
  const isGone = async (limitMs: number) => {
    for (const end = Date.now() + limitMs; isRunning(processId); await wait(25)) if (Date.now() > end) return false;
    return true;
  };
  if (!await isGone(CLOSE_LIMIT_MS)) {
    const state = await Promise.race([
      app.evaluate(({ BrowserWindow }) => `has ${BrowserWindow.getAllWindows().length} windows`).catch(() => 'has ended its own code'),
      wait(500).then(() => 'does not answer'),
    ]);
    console.warn(`[app] Stopped after ${CLOSE_LIMIT_MS} ms. The application ${state}.`);
    try {
      // With everything it started
      if (process.platform === 'win32') execFileSync('taskkill.exe', ['/T', '/F', '/PID', String(processId)], { stdio: 'ignore' });
      else process.kill(processId, 'SIGKILL');
    } catch {
      // It ended just now
    }
    if (!await isGone(1000)) throw new Error(`The application (process ${processId}) cannot be stopped`);
  }
  await Promise.race([closing, wait(1000)]);
}
