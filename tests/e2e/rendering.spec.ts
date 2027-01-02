/**
 * Rendering Markdown: tables, tasks, highlighted code and diagrams.
 *
 * Drives the built application (run `npm run build` first):
 *   npx playwright test tests/e2e/rendering.spec.ts
 *
 * The application has its own user data folder.
 */

import { test, expect, ElectronApplication, Page, Locator } from '@playwright/test';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { startApp, stopApp } from './app';

let root: string;
let folder: string;
let electronApp: ElectronApplication;
let page: Page;

const shown = (): Locator => page.locator('.markdown-viewer__buffer--active');

const LANGUAGES: Record<string, string> = {
  javascript: 'function twice(n) {\n  return n * 2; // Comment\n}',
  python: 'def twice(n):\n    return n * 2  # Comment',
  typescript: 'interface User {\n  name: string;\n}',
  rust: 'fn main() {\n    let n = 1;\n}',
  go: 'package main\n\nfunc main() {\n}',
  java: 'public class Main {\n}',
  cpp: '#include <iostream>\nint main() { return 0; }',
  bash: '#!/bin/bash\necho "Hello"',
};

const README = `# Readme

## Tasks

- [x] Done
- [ ] To do

### Table

| Feature | Status |
|---------|--------|
| Tables  | Yes    |
| Tasks   | No     |

[Website](https://example.com) and [the table](#table)

## Code

${Object.entries(LANGUAGES).map(([language, code]) => `\`\`\`${language}\n${code}\n\`\`\``).join('\n\n')}

## Diagrams

\`\`\`mermaid
graph TD
    A[Start] --> B{Decision}
    B -->|Yes| C[End]
\`\`\`

\`\`\`mermaid
sequenceDiagram
    Alice->>John: Hello John
\`\`\`
`;

test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'markread-e2e-'));
  folder = path.join(root, 'Folder');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'README.md'), README);
  ({ electronApp, page } = await startApp(root));
  await electronApp.evaluate(({ dialog }, chosen) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog;
  }, folder);
  await page.locator('.folder-opener__button').click();
  await expect(shown().locator('h1')).toHaveText('Readme');
});

test.afterEach(async () => {
  await stopApp(electronApp);
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test('headings, tasks, tables and links', async () => {
  await expect(shown().locator('h2')).toHaveText(['Tasks', 'Code', 'Diagrams']);
  await expect(shown().locator('h3')).toHaveText(['Table']);

  const boxes = shown().locator('input[type="checkbox"]');
  await expect(boxes).toHaveCount(2);
  await expect(boxes.nth(0)).toBeChecked();
  await expect(boxes.nth(1)).not.toBeChecked();

  await expect(shown().locator('th')).toHaveText(['Feature', 'Status']);
  await expect(shown().locator('td')).toHaveText(['Tables', 'Yes', 'Tasks', 'No']);
  await expect(shown().getByRole('link', { name: 'Website' })).toHaveAttribute('href', 'https://example.com');
});

for (const [language, code] of Object.entries(LANGUAGES)) {
  test(`code in ${language} is highlighted and keeps its text`, async () => {
    const block = shown().locator(`pre code.language-${language}`);
    await expect(block).toHaveText(code);
    const colours = await block.evaluate((element) => ({
      text: getComputedStyle(element).color,
      words: [...element.querySelectorAll('[class*="hljs-"]')].map((word) => getComputedStyle(word).color),
    }));
    expect(colours.words.some((colour) => colour !== colours.text)).toBe(true);
  });
}

test('diagrams are drawn, and their code is not shown', async () => {
  const drawings = shown().locator('svg[id^="mermaid"]');
  await expect(drawings).toHaveCount(2);
  await expect(drawings.nth(0)).toContainText('Decision');
  await expect(drawings.nth(0).locator('.node')).toHaveCount(3);
  await expect(drawings.nth(1)).toContainText('Hello John');
  await expect(shown().locator('code.language-mermaid')).toHaveCount(0);
});
