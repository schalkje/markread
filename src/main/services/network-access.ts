/**
 * Which computers in the network a document may make MarkRead read from.
 *
 * Windows signs in to a computer when it opens a path on it. A document can name any path, for
 * example as the address of an image, so only computers that the reader opened something from
 * are read.
 */

import { execFile } from 'child_process';
import { readdir, readlink } from 'fs/promises';
import * as path from 'path';
import { fileURLToPath } from 'url';

const openedHosts = new Set<string>();

/** What the reader opened, with every folder above it, in lower case */
const openedPaths = new Set<string>();

/**
 * The computer a complete path is on, or null for this one. `\\?\` and `\\.\` name devices: of
 * those only a drive, written in exactly one way, is on this computer for certain. With `..` in it
 * such a path can still become one on another computer, so then it is none that can be opened.
 */
export function networkHostOf(filePath: string): string | null {
  const path = filePath.replace(/\//g, '\\');
  const parts = path.match(/^\\\\+([^\\]*)\\*([^\\]*)\\*([^\\]*)/);
  if (!parts) return null;
  const [, host, second, third] = parts;
  if (path.split('\\').includes('..')) return '?';
  if (host !== '?' && host !== '.') return host.toLowerCase();
  if (/^\\\\[?.]\\[a-z]:(\\|$)/i.test(path)) return null;
  return (/^unc$/i.test(second) && third ? third : host).toLowerCase();
}

/** A path that `mayRead` always refuses */
const REFUSED = '\\\\?\\';

/**
 * Where a link in `folder` goes, with the names that follow it in the path. On Windows a link can
 * hold any name that the system knows, so only three forms count: a relative path, a path on a
 * drive, and a path that starts with the name of a computer.
 */
function resolveTarget(folder: string, target: string, names: string[]): string {
  if (process.platform !== 'win32') return path.resolve(folder, target, ...names);
  const whole = [target, ...names].join('\\').replace(/\//g, '\\')
    .replace(/^\\\?\?\\/, REFUSED) // How Windows writes `\\?\` in a link
    .replace(/^\\\\\?\\(?=[a-z]:\\)/i, '');
  if (/^[a-z]:\\/i.test(whole) || !/^(\\|[a-z]:)/i.test(whole)) return path.resolve(folder, whole);

  const onNetwork = /^\\\\/.test(whole) ? path.resolve(whole.replace(/^\\+/, '\\\\')) : REFUSED;
  return networkHostOf(onNetwork) ? onNetwork : REFUSED;
}

/** Calls for the same path at the same moment share one answer, as for all images of a page */
function shared<T>(ask: (filePath: string) => Promise<T>): (filePath: string) => Promise<T> {
  const asked = new Map<string, Promise<T>>();
  return (filePath) => {
    let answer = asked.get(filePath);
    if (!answer) {
      answer = ask(filePath).finally(() => asked.delete(filePath));
      asked.set(filePath, answer);
    }
    return answer;
  };
}

const listFolder = shared((folder) => readdir(folder, { withFileTypes: true }));

/** The longest path that `fsutil` can handle is one shorter */
const MAX_PATH = 260;

/**
 * What Windows has written at this path itself: the tag of a link or of another special file, null
 * when there is nothing special, or 'unknown'. `fsutil` does not go through a link.
 */
const readTag = shared((filePath) => new Promise<number | null | 'unknown'>((resolve) => {
  // For a longer path it says that there is nothing, and Node does open it
  if (filePath.length >= MAX_PATH) return resolve('unknown');
  const program = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'fsutil.exe');
  execFile(program, ['reparsepoint', 'query', filePath], { timeout: 5000, windowsHide: true }, (error, output) => {
    const tag = /0x([0-9a-f]{8})/i.exec(output)?.[1];
    if (!error) resolve(tag ? parseInt(tag, 16) : 'unknown');
    else resolve(error.code === 1 && !error.killed ? null : 'unknown'); // A number when it did run
  });
}));

/** The bit in a tag for a name that stands for another place. The folder of OneDrive does not have it. */
const ELSEWHERE = 0x20000000;

/**
 * Node reads only the usual links, and for another one it gives the same error (EINVAL) as for a
 * file or folder that is no link. What the reader opened goes through such a link by choice, for
 * example a disk that is mounted as a folder. A computer in the network follows the links on its
 * own disks itself.
 */
async function isUnreadableLink(folder: string, name: string, error: NodeJS.ErrnoException): Promise<boolean> {
  const filePath = path.join(folder, name);
  if (process.platform !== 'win32' || error.code === 'ENOENT') return false;
  if (openedPaths.has(filePath.toLowerCase()) || networkHostOf(filePath)) return false;

  // The listing is quick and shows every link. A short name, such as `FOLDER~1`, is not in it. In
  // some folders names that differ only in case are two things.
  const entries = await listFolder(folder).catch(() => []);
  const same = entries.filter((entry) => entry.name.toLowerCase() === name.toLowerCase());
  const isListed = same.length > 0;
  if (isListed && !same.some((entry) => entry.isSymbolicLink())) return false;

  const tag = await readTag(filePath);
  if (tag === 'unknown') return true;
  return tag === null ? isListed || error.code !== 'EINVAL' : (tag & ELSEWHERE) !== 0;
}

/** The first link in the path, followed one step, or null without one. Does not touch where it goes. */
async function followLink(filePath: string): Promise<string | null> {
  const { root } = path.parse(filePath);
  const names = filePath.slice(root.length).split(path.sep).filter(Boolean);
  let current = root;
  for (const [index, name] of names.entries()) {
    const folder = current;
    current = path.join(current, name);
    let target: string;
    try {
      target = await readlink(current);
    } catch (error) {
      if (await isUnreadableLink(folder, name, error as NodeJS.ErrnoException)) return REFUSED;
      continue;
    }
    return resolveTarget(folder, target, names.slice(index + 1));
  }
  return null;
}

/** The path, and each path it leads to through symbolic links and junctions, nearest first */
async function* pathsOf(filePath: string): AsyncGenerator<string> {
  let next: string | null = path.resolve(filePath);
  for (let step = 0; next !== null; step++) {
    if (step > 40) throw new Error('Too many links in a path');
    yield next;
    next = await followLink(next);
  }
}

/**
 * The reader opened this file or folder, so the documents there can use the files next to them.
 * Never call it with a path that only a document or a repository names.
 */
export async function rememberOpened(filePath: string): Promise<void> {
  try {
    for await (const step of pathsOf(filePath)) {
      for (let folder = step.toLowerCase(); !openedPaths.has(folder); folder = path.dirname(folder)) openedPaths.add(folder);
      const host = networkHostOf(step);
      if (host && host !== '?' && host !== '.') openedHosts.add(host);
    }
  } catch {
    // Opening the file gives the error
  }
}

/**
 * Whether this path itself is on a computer that may be read. `mayOpen` also looks at links.
 * Where the document is does not count: the name of a file in a repository can look like a path on
 * another computer. Give it the path exactly as it is used.
 */
export function mayRead(filePath: string): boolean {
  const host = networkHostOf(filePath);
  return host === null || openedHosts.has(host);
}

/**
 * Whether Windows and Node read this path in the same way: on a drive or `\\server`, with names that
 * Windows takes as they are written. It leaves out a dot or space at the end of a name, and
 * `folder:$I30` is another way to write `folder`. `\\.\C:\` and `\\?\C:\` have rules of their own.
 * In all of those a link can hide from `readlink`, and no ordinary path needs them.
 */
export function isPlain(filePath: string): boolean {
  if (process.platform !== 'win32') return true;
  const { root } = path.parse(filePath);
  return /^([a-z]:\\|\\\\[^\\?.])/i.test(root)
    // eslint-disable-next-line no-control-regex
    && !filePath.slice(root.length).split('\\').some((name) => /[:\x00-\x1f]|[. ]$/.test(name));
}

/** Ask this before touching a path that a document names; also looking whether it exists signs in */
export async function mayOpen(filePath: string): Promise<boolean> {
  if (!mayRead(filePath)) return false;
  try {
    for await (const step of pathsOf(filePath)) if (!mayRead(step) || !isPlain(step)) return false;
    return true;
  } catch {
    return false;
  }
}

/** `mayRead` for a `file:` address */
export function mayLoadFileUrl(url: string): boolean {
  try {
    const { host, pathname } = new URL(url);
    // Also with the slashes written as %2F or %5C, which fileURLToPath refuses
    if (!host && !/^\/*(%2f|%5c|\/|\\)/i.test(pathname.slice(1))) return true;
    return mayRead(host ? `\\\\${host}\\` : fileURLToPath(url));
  } catch {
    return false;
  }
}

/** `mayOpen` for a `file:` address that the window wants to load */
export async function mayOpenFileUrl(url: string): Promise<boolean> {
  try {
    if (!mayLoadFileUrl(url)) return false;
    const filePath = fileURLToPath(url);
    // The window follows a shortcut of Windows too, and no image is one
    if (/\.lnk$/i.test(filePath)) return false;
    return await mayOpen(filePath);
  } catch {
    return false; // No path on this computer
  }
}
