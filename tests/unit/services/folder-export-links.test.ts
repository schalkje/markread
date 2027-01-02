import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '', getVersion: () => '' }, BrowserWindow: class {}, ipcMain: {}, net: {}, session: {}, safeStorage: {} }));
vi.mock('../../../src/main/services/git/repository-service', () => ({ repositoryService: {} }));
vi.mock('../../../src/main/services/export/ExportSettingsStore', () => ({ getExportSettingsStore: () => ({}) }));
vi.mock('../../../src/main/services/export/ExportLogger', () => ({ getExportLogger: () => ({}) }));

import { FolderExportService } from '../../../src/main/services/export/FolderExportService';

type Internals = {
  buildFilePathMap(files: { relativePath: string }[]): Map<string, number>;
  transformLinks(html: string, index: number, file: { relativePath: string }, map: Map<string, number>): string;
};

/** The file that a link in `start.md` leads to */
function targetOf(href: string, names: string[]): string | undefined {
  const service = new FolderExportService() as unknown as Internals;
  const files = names.map((relativePath) => ({ relativePath }));
  const html = service.transformLinks(`<a href="${href}">x</a>`, 0, { relativePath: 'start.md' }, service.buildFilePathMap(files));
  const index = /href="#doc-(\d+)"/.exec(html)?.[1];
  return index === undefined ? undefined : names[Number(index)];
}

describe('links in the export of a folder', () => {
  it.each([[['README.md', 'readme.md']], [['readme.md', 'README.md']]])(
    'lead to the file with exactly that name, in the order %s (issue #73)', (names) => {
      for (const name of names) expect(targetOf(name, names)).toBe(name);
    });

  it('lead to a file in another spelling when none has that name', () => {
    expect(targetOf('guide.MD', ['start.md', 'Guide.md'])).toBe('Guide.md');
    expect(targetOf('sub/Page.md', ['start.md', 'Sub\\page.md'])).toBe('Sub\\page.md');
    expect(targetOf('gone.md', ['start.md'])).toBeUndefined();
  });
});
