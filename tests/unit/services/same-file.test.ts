import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const mayOpen = vi.hoisted(() => vi.fn(async (_path: string) => true));
vi.mock('../../../src/main/services/network-access', () => ({ mayOpen }));

import { areDifferentFiles } from '../../../src/main/services/same-file';

let root: string;
const at = (...names: string[]) => path.join(root, ...names);

beforeEach(() => {
  mayOpen.mockReset().mockResolvedValue(true);
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'markread-case-'));
  if (process.platform === 'win32') execFileSync('fsutil.exe', ['file', 'setCaseSensitiveInfo', root, 'enable']);
  for (const folder of ['Docs', 'docs']) {
    fs.mkdirSync(at(folder));
    fs.writeFileSync(at(folder, 'a.md'), folder);
  }
  fs.writeFileSync(at('only.md'), '');
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('areDifferentFiles (issue #42)', () => {
  it('tells two names in one folder apart', async () => {
    expect(await areDifferentFiles(at('Docs'), at('docs'))).toBe(true);
  });

  it('tells files apart by a folder above them', async () => {
    expect(await areDifferentFiles(at('Docs', 'a.md'), at('docs', 'a.md'))).toBe(true);
  });

  it('tells a file apart from one that is no longer there', async () => {
    expect(await areDifferentFiles(at('only.md'), at('ONLY.md'))).toBe(true);
    expect(await areDifferentFiles(at('ONLY.md'), at('only.md'))).toBe(true);
  });

  it('takes the same path for the same file', async () => {
    expect(await areDifferentFiles(at('only.md'), at('only.md'))).toBe(false);
  });

  it.runIf(process.platform === 'win32')('takes another spelling for the same file on an ordinary drive', async () => {
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'markread-plain-'));
    try {
      fs.writeFileSync(path.join(plain, 'README.md'), '');
      expect(await areDifferentFiles(path.join(plain, 'README.md'), path.join(plain, 'readme.MD'))).toBe(false);
      expect(await areDifferentFiles(path.join(plain, 'README.md'), path.join(plain.toUpperCase(), 'README.md'))).toBe(false);
    } finally {
      fs.rmSync(plain, { recursive: true, force: true });
    }
  });

  it('does not touch a folder that may not be opened', async () => {
    mayOpen.mockResolvedValue(false);
    expect(await areDifferentFiles(at('Docs'), at('docs'))).toBe(false);
  });
});
