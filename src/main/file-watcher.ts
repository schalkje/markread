/**
 * Follows the Markdown files in an open folder, and tells the window when one changes.
 *
 * Windows itself watches the whole folder (`fs.watch` with `recursive`) and does not go through
 * the links in it. Nothing here may do that either: a link can lead to another computer in the
 * network, and looking there is enough to make Windows sign in (issue #57). Whether something is
 * a link comes from the listing of its folder only. `lstat` goes through a link that Node cannot
 * read, so it is only for a name that the listing gives as a file.
 */

import { watch, type FSWatcher } from 'fs';
import { lstat, readdir } from 'fs/promises';
import * as path from 'path';
import type { BrowserWindow } from 'electron';

export interface FileWatcherConfig {
  watcherId: string;
  folderPath: string;
  filePatterns: string[];
  ignorePatterns: string[];
  debounceMs: number;
}

type EventType = 'add' | 'change' | 'unlink';
type Listing = Map<string, 'file' | 'folder'>;

const SKIPPED = new Set(['node_modules', '.git', 'dist', 'out', '.vscode', '.idea']);
const isMarkdown = (name: string): boolean => /\.(md|markdown)$/i.test(name);
const isSkipped = (name: string): boolean => name.split(path.sep).some((part) => SKIPPED.has(part));

/** Paths in this class start at the folder; '' is the folder itself */
class FolderWatcher {
  private watcher: FSWatcher;
  /** The Markdown files in the folder, each with what tells that it changed */
  private files = new Map<string, string>();
  private timers = new Map<string, NodeJS.Timeout>();
  /** What to look at again */
  private waiting = new Set<string>();
  private work: Promise<void>;
  private isClosed = false;

  constructor(
    private folder: string,
    private delay: number,
    private onEvent: (type: EventType, filePath: string) => void,
    private onError: (error: Error) => void,
  ) {
    this.watcher = watch(folder, { recursive: true });
    // Without a name, Windows had more changes than it could tell. In a whole drive, most names
    // start with a backslash.
    this.watcher.on('change', (type, name) => this.notice(type, String(name ?? '').replace(/^[\\/]+/, '')));
    this.watcher.on('error', (error) => this.fail(error));
    this.work = this.list('').then(async (listing) => {
      if (listing) this.files = await this.findFiles('', listing);
    });
  }

  close(): void {
    this.isClosed = true;
    this.watcher.close();
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }

  private fail(error: Error): void {
    if (this.isClosed) return;
    this.close();
    this.onError(error);
  }

  /** Wait until nothing happens to this path any more, and then look at it */
  private notice(type: string, name: string): void {
    // A folder "changes" with everything in it, which has events of its own
    if (this.isClosed || isSkipped(name) || (name && type === 'change' && !isMarkdown(name))) return;
    clearTimeout(this.timers.get(name));
    this.timers.set(name, setTimeout(() => {
      this.timers.delete(name);
      this.waiting.add(name);
      if (this.waiting.size === 1) this.work = this.work.then(() => this.look()).catch((error) => this.fail(error));
    }, this.delay));
  }

  private async look(): Promise<void> {
    const names = [...this.waiting];
    this.waiting.clear();
    if (this.isClosed) return;

    const listings = new Map<string, Promise<Listing | null>>();
    if (!await this.list('', listings)) throw new Error('The folder is no longer there');
    for (const name of names) {
      const folder = name === '' ? '' : path.dirname(name) === '.' ? '' : path.dirname(name);
      const kind = name === '' ? 'folder' : (await this.list(folder, listings))?.get(path.basename(name));
      if (kind === 'file' && isMarkdown(name)) {
        const state = await this.stateOf(name);
        if (state === null) continue; // It went away again, which gives its own event
        this.update(name, state);
      } else {
        const listing = kind === 'folder' ? await this.list(name, listings) : null;
        this.compare(name, listing ? await this.findFiles(name, listing, listings) : new Map());
      }
    }
  }

  /** Send what is different in a folder, or for a file that is gone */
  private compare(name: string, found: Map<string, string>): void {
    for (const file of [...this.files.keys()]) {
      if (found.has(file) || (name !== '' && file !== name && !file.startsWith(name + path.sep))) continue;
      this.files.delete(file);
      this.send('unlink', file);
    }
    for (const [file, state] of found) this.update(file, state);
  }

  /** Windows also tells that a file was read, or that its attributes changed: that is no change */
  private update(file: string, state: string): void {
    const before = this.files.get(file);
    this.files.set(file, state);
    if (before === undefined) this.send('add', file);
    else if (before !== state) this.send('change', file);
  }

  private send(type: EventType, name: string): void {
    if (!this.isClosed) this.onEvent(type, path.join(this.folder, name));
  }

  /**
   * The files and folders in a folder, without links; null when it is not there, or is a link
   * itself. Every folder above it is looked up in the same way.
   */
  private list(folder: string, known = new Map<string, Promise<Listing | null>>()): Promise<Listing | null> {
    let listing = known.get(folder);
    if (!listing) known.set(folder, listing = this.readList(folder, known));
    return listing;
  }

  private async readList(folder: string, known: Map<string, Promise<Listing | null>>): Promise<Listing | null> {
    if (folder !== '') {
      const parent = path.dirname(folder) === '.' ? '' : path.dirname(folder);
      if ((await this.list(parent, known))?.get(path.basename(folder)) !== 'folder') return null;
    }
    const entries = await readdir(path.join(this.folder, folder), { withFileTypes: true }).catch(() => null);
    return entries && new Map(entries.flatMap((entry): [string, 'file' | 'folder'][] =>
      (entry.isFile() ? [[entry.name, 'file']] : entry.isDirectory() ? [[entry.name, 'folder']] : [])));
  }

  private async findFiles(
    folder: string, listing: Listing, known = new Map([[folder, Promise.resolve<Listing | null>(listing)]]),
  ): Promise<Map<string, string>> {
    const found = await Promise.all([...listing].map(async ([entry, kind]): Promise<[string, string][]> => {
      const name = path.join(folder, entry);
      if (this.isClosed || SKIPPED.has(entry)) return [];
      if (kind === 'file') {
        const state = isMarkdown(entry) ? await this.stateOf(name) : null;
        return state === null ? [] : [[name, state]];
      }
      const inner = await this.list(name, known);
      return inner ? [...await this.findFiles(name, inner, known)] : [];
    }));
    return new Map(found.flat());
  }

  /** Changes when the file does; null when it is gone. Only for a name that a listing gives as a file. */
  private async stateOf(name: string): Promise<string | null> {
    const info = await lstat(path.join(this.folder, name)).catch(() => null);
    return info && `${info.mtimeMs} ${info.size}`;
  }
}

const activeWatchers = new Map<string, FolderWatcher>();

/**
 * Start watching a folder for file changes. One that cannot be watched, such as some folders on a
 * network drive, still opens: that only gives `file:watchError`.
 */
export async function startWatching(config: FileWatcherConfig, window: BrowserWindow): Promise<void> {
  const { watcherId, folderPath, debounceMs } = config;
  await stopWatching(watcherId);

  const send = (channel: string, data: object) => {
    if (!window.isDestroyed()) window.webContents.send(channel, { watcherId, ...data });
  };
  const fail = (error: Error) => {
    console.error(`[file-watcher] ${folderPath} is not watched:`, error);
    activeWatchers.delete(watcherId);
    send('file:watchError', { error: error.message });
  };
  try {
    activeWatchers.set(watcherId, new FolderWatcher(
      folderPath,
      debounceMs,
      (eventType, filePath) => send('file:changed', { filePath, eventType, modificationTime: Date.now() }),
      fail,
    ));
  } catch (error) {
    fail(error as Error);
  }
}

/** Stop watching a folder */
export async function stopWatching(watcherId: string): Promise<void> {
  activeWatchers.get(watcherId)?.close();
  activeWatchers.delete(watcherId);
}

/** Stop all active watchers (called on app quit) */
export async function stopAllWatchers(): Promise<void> {
  await Promise.all([...activeWatchers.keys()].map(stopWatching));
}
