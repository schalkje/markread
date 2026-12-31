import { describe, it, expect } from 'vitest';
import { ensureUniqueTabId, generateFolderFileTabId } from '../../../src/renderer/utils/tab-id';

describe('ensureUniqueTabId', () => {
  const id = generateFolderFileTabId('a', 'C:\\a\\README.md');

  it('keeps an id that no tab has', () => {
    expect(ensureUniqueTabId(id, new Map())).toBe(id);
  });

  it('gives a new id when a tab still has it', () => {
    const tabs = new Map([[id, {}]]);
    const first = ensureUniqueTabId(id, tabs);
    expect(tabs.has(first)).toBe(false);
    tabs.set(first, {});
    expect(tabs.has(ensureUniqueTabId(id, tabs))).toBe(false);
  });
});
