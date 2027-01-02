/**
 * Issue #51: the application starts and closes every time.
 *
 * Starts the built application many times (run `npm run build` first), so it runs only when asked:
 *   STARTS=100 npx playwright test tests/e2e/app.spec.ts
 */

import { test, expect } from '@playwright/test';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { startApp, stopApp } from './app';

const STARTS = Number(process.env.STARTS ?? 0);

test('the application starts, answers once and closes', async () => {
  test.skip(!STARTS, 'Set STARTS to the number of starts');
  test.setTimeout(STARTS * 20000);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'markread-start-'));
  let slowest = 0;
  try {
    for (let start = 1; start <= STARTS; start++) {
      const { electronApp } = await startApp(path.join(root, String(start)));
      const processId = await electronApp.evaluate(() => process.pid);
      // Long enough to have the clean-up of memory in between
      for (let question = 1; question <= 10; question++) {
        const count = await electronApp.evaluate(() => {
          const state = globalThis as unknown as { count?: number };
          return (state.count = (state.count ?? 0) + 1);
        });
        expect(count).toBe(question);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      const from = Date.now();
      await stopApp(electronApp);
      slowest = Math.max(slowest, Date.now() - from);
      expect(() => process.kill(processId, 0)).toThrow('ESRCH');
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  console.log(`${STARTS} starts, slowest close ${slowest} ms`);
  expect(slowest).toBeLessThan(10000);
});
