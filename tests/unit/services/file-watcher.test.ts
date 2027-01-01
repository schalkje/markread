/**
 * The watcher of an open folder never goes through a link in it (issue #57). Every file call is
 * recorded. Links to another computer need extra rights, so junctions stand in for them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { BrowserWindow } from 'electron';
import { startWatching, stopAllWatchers } from '../../../src/main/file-watcher';

const asked = vi.hoisted(() => [] as string[]);
vi.mock('fs/promises', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const recorded = Object.fromEntries(Object.entries(actual).map(([name, value]) => [name, typeof value === 'function'
    ? (...args: unknown[]) => {
      asked.push(`${name} ${String(args[0])}`);
      return (value as (...all: unknown[]) => unknown)(...args);
    }
    : value]));
  return { ...recorded, default: recorded };
});

const watchers = vi.hoisted(() => [] as fs.FSWatcher[]);
vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs')>();
  const watch = (...args: Parameters<typeof actual.watch>) => {
    const watcher = actual.watch(...args);
    watchers.push(watcher);
    return watcher;
  };
  return { ...actual, default: { ...actual, watch }, watch };
});

let root: string;
let docs: string;
let sent: string[];
const at = (...names: string[]) => path.join(docs, ...names);
const sorted = () => [...new Set(sent)].sort();

async function start(folder = docs): Promise<void> {
  const window = {
    isDestroyed: () => false,
    webContents: {
      send: (channel: string, { eventType, filePath }: { eventType?: string; filePath?: string }) =>
        sent.push(filePath ? `${eventType} ${path.relative(folder, filePath)}` : channel),
    },
  } as unknown as BrowserWindow;
  await startWatching({ watcherId: 'one', folderPath: folder, filePatterns: [], ignorePatterns: [], debounceMs: 100 }, window);
  await new Promise((resolve) => setTimeout(resolve, 300)); // The first look at the folder
}

beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'markread-watch-')));
  docs = path.join(root, 'docs');
  fs.mkdirSync(at('sub'), { recursive: true });
  fs.mkdirSync(path.join(root, 'outside', 'inner'), { recursive: true });
  fs.writeFileSync(at('sub', 'a.md'), 'a');
  fs.writeFileSync(path.join(root, 'outside', 'o.md'), 'o');
  sent = [];
  asked.length = 0;
});
afterEach(async () => {
  await stopAllWatchers();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe.runIf(process.platform === 'win32')('startWatching', () => {
  it('asks nothing about a link, also one that is made later or replaces a folder', async () => {
    fs.symlinkSync(path.join(root, 'outside'), at('linked'), 'junction');
    await start();
    fs.symlinkSync(path.join(root, 'outside'), at('later'), 'junction');
    fs.symlinkSync(path.join(root, 'outside'), at('later.md'), 'junction');
    const before = asked.length;
    fs.rmSync(at('sub'), { recursive: true });
    fs.symlinkSync(path.join(root, 'outside'), at('sub'), 'junction');
    await expect.poll(sorted, { timeout: 8000 }).toEqual(['unlink sub\\a.md']);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(sorted()).toEqual(['unlink sub\\a.md']);

    expect(asked).toContain(`readdir ${docs}`);
    const afterStart = asked.filter((call) => /linked|later|outside|realpath|readlink|^stat /.test(call));
    expect(afterStart).toEqual([]);
    expect(asked.slice(before).filter((call) => call.includes(at('sub')))).toEqual([]);
  });

  it('finds every change when there are more than Windows can tell', async () => {
    await start();
    const names = Array.from({ length: 1500 }, (_, i) => `a-long-name-for-a-file-${i}.md`);
    for (const name of names) fs.writeFileSync(at(name), 'x');
    await expect.poll(() => sorted().length, { timeout: 15000 }).toBe(names.length);
    expect(sorted().every((line) => line.startsWith('add '))).toBe(true);
  }, 20000);

  it('compares the whole folder when an event has no name', async () => {
    await start();
    const [tell] = watchers.at(-1)!.listeners('change');
    watchers.at(-1)!.removeAllListeners('change'); // Windows tells nothing any more
    fs.writeFileSync(at('sub', 'a.md'), 'changed');
    fs.writeFileSync(at('sub', 'b.md'), 'b');
    tell('change', null);
    await expect.poll(sorted, { timeout: 8000 }).toEqual(['add sub\\b.md', 'change sub\\a.md']);
  });

  it('says nothing when a file is only read, or its attributes change', async () => {
    fs.utimesSync(at('sub', 'a.md'), new Date('2020-01-01'), fs.statSync(at('sub', 'a.md')).mtime);
    await start();
    fs.readFileSync(at('sub', 'a.md'));
    fs.chmodSync(at('sub', 'a.md'), 0o444);
    fs.chmodSync(at('sub', 'a.md'), 0o666);
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(sent).toEqual([]);
  });

  it('tells once about a file in a new folder', async () => {
    await start();
    fs.mkdirSync(at('new'));
    fs.writeFileSync(at('new', 'x.md'), 'x');
    await expect.poll(sorted, { timeout: 8000 }).toEqual(['add new\\x.md']);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(sent).toEqual(['add new\\x.md']);
  });

  it('follows a whole drive, where names start with a backslash', async () => {
    await start();
    fs.writeFileSync(at('sub', 'a.md'), 'longer');
    watchers.at(-1)!.emit('change', 'change', '\\sub\\a.md');
    await vi.waitFor(() => expect(sent).toContain('change sub\\a.md'), 8000);
    watchers.at(-1)!.emit('change', 'rename', '\\sub\\a.md');
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(sent).toEqual(['change sub\\a.md']);
  });

  it('gives an error, and does not fail, for a folder that cannot be watched', async () => {
    await start(path.join(root, 'not there'));
    expect(sent).toEqual(['file:watchError']);
  });

  it('stops with an error when the folder is removed', async () => {
    await start();
    fs.rmSync(docs, { recursive: true });
    await expect.poll(sorted, { timeout: 5000 }).toContain('file:watchError');
  });
});
