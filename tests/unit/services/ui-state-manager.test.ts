import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const folder = vi.hoisted(() => ({ path: '' }));
vi.mock('electron', () => ({ app: { getPath: () => folder.path } }));

import { loadUIState, saveUIState } from '../../../src/main/ui-state-manager';

describe('saveUIState (issue #81)', () => {
  beforeEach(() => {
    folder.path = fs.mkdtempSync(path.join(os.tmpdir(), 'markread-state-'));
  });
  afterEach(() => {
    fs.rmSync(folder.path, { recursive: true, force: true });
  });

  it('keeps every change when several are saved shortly after each other', async () => {
    void saveUIState({ showOutline: true });
    void saveUIState({ outlineWidth: 300 });
    await saveUIState({ sidebarWidth: 200 });
    expect(await loadUIState()).toMatchObject({ showOutline: true, outlineWidth: 300, sidebarWidth: 200 });

    await saveUIState({ outlineWidth: 400 });
    expect(await loadUIState()).toMatchObject({ showOutline: true, outlineWidth: 400 });
  });
});
