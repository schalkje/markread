/**
 * Links in the file system that lead to another computer. Windows needs extra rights to make
 * one, so here `readlink` gives them for paths that do not exist.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const links = vi.hoisted(() => new Map<string, string>());
const asked = vi.hoisted(() => [] as string[]);
/** Links for which Node gives the error of an ordinary folder, and folders that cannot be listed */
const unreadable = vi.hoisted(() => new Set<string>());
const closed = vi.hoisted(() => new Set<string>());
/** What `fsutil` says: nothing special when a path is not here */
const tags = vi.hoisted(() => new Map<string, string>());
vi.mock('child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('child_process')>();
  const execFile = (program: string, args: string[], options: object, done: (error: unknown, output: string) => void) => {
    const tag = tags.get(args[2]);
    if (tag === 'real') return actual.execFile(program, args, options, done as never);
    if (tag === 'not started') return done({ code: 'ENOENT' }, '');
    return tag?.startsWith('0x') ? done(null, `Reparse Tag Value : ${tag}`) : done({ code: 1 }, 'Error 1');
  };
  return { ...actual, default: { ...actual, execFile }, execFile };
});
vi.mock('fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs/promises')>();
  const readlink = async (file: string) => {
    asked.push(file);
    if (unreadable.has(file)) throw Object.assign(new Error('EINVAL'), { code: 'EINVAL' });
    return links.get(file) ?? actual.readlink(file);
  };
  const readdir = async (folder: string, options: { withFileTypes: true }) => {
    if (closed.has(folder)) throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
    return (await actual.readdir(folder, options)).map((entry) => (unreadable.has(path.join(folder, entry.name))
      ? { name: entry.name, isSymbolicLink: () => true } : entry));
  };
  return { ...actual, default: { ...actual, readlink, readdir }, readlink, readdir };
});

let access: typeof import('../../../src/main/services/network-access');
beforeEach(async () => {
  links.clear();
  unreadable.clear();
  closed.clear();
  tags.clear();
  asked.length = 0;
  vi.resetModules();
  access = await import('../../../src/main/services/network-access');
});

describe.runIf(process.platform === 'win32')('mayOpen', () => {
  it.each([
    ['a file', 'Q:\\docs\\a.png', '\\\\blocked.invalid\\s\\a.png'],
    ['a folder above it', 'Q:\\docs', '\\\\blocked.invalid\\s'],
    ['a device', 'Q:\\docs', '\\??\\UNC\\blocked.invalid\\s'],
    ['a device by its own name', 'Q:\\docs', '\\Device\\Mup\\blocked.invalid\\s'],
    ['only a computer', 'Q:\\docs', '\\\\blocked.invalid'],
    ['only a computer and a slash', 'Q:\\docs', '\\\\blocked.invalid\\'],
    ['three slashes', 'Q:\\docs', '\\\\\\blocked.invalid\\s'],
    ['forward slashes', 'Q:\\docs', '//blocked.invalid/s'],
    ['a device with two slashes', 'Q:\\docs', '\\\\?\\UNC\\\\blocked.invalid\\s'],
    ['an old name of a device', 'Q:\\docs', '\\DosDevices\\UNC\\blocked.invalid\\s'],
    ['a folder of devices', 'Q:\\docs', '\\GLOBAL??\\UNC\\blocked.invalid\\s'],
    ['a path without a drive', 'Q:\\docs', '\\other'],
    ['a drive without a slash', 'Q:\\docs', 'R:other'],
    ['a device by another name', 'Q:\\docs', '\\\\?\\GLOBALROOT\\Device\\Mup\\blocked.invalid\\s'],
  ])('refuses a link: %s', async (_name, link, target) => {
    links.set(link, target);
    expect(await access.mayOpen('Q:\\docs\\a.png')).toBe(false);
    expect(await access.mayOpenFileUrl('file:///Q:/docs/a.png')).toBe(false);
    expect(asked.filter((file) => file.includes('blocked.invalid'))).toEqual([]);
  });

  it.each(['R:\\other', '\\??\\R:\\other', '\\\\?\\R:\\other', '..\\other', 'other', './other'])('follows a link to %s', async (target) => {
    links.set('Q:\\docs', target);
    expect(await access.mayOpen('Q:\\docs\\a.png')).toBe(true);
    expect(asked.at(-1)).toMatch(/^[QR]:\\other\\a\.png$/);
  });

  it('opens a share through a link that names only the computer, when it was opened', async () => {
    links.set('Q:\\docs', '\\\\nas.invalid');
    await access.rememberOpened('\\\\nas.invalid\\s');
    expect(await access.mayOpen('Q:\\docs\\s\\a.png')).toBe(true);
    expect(asked.at(-1)).toBe('\\\\nas.invalid\\s\\a.png');
  });

  it('refuses a shortcut', async () => {
    expect(await access.mayOpenFileUrl('file:///Q:/docs/a.LNK')).toBe(false);
  });

  it('refuses an address with a name that Windows opens as another one', async () => {
    for (const name of ['docs.', 'docs...', 'docs%20', 'docs.%20.']) {
      expect(await access.mayOpenFileUrl(`file:///Q:/${name}/a.png`)).toBe(false);
    }
    expect(await access.mayOpenFileUrl('file:///Q:/docs/a.png.')).toBe(false);
    expect(await access.mayOpenFileUrl('file:///Q:/.docs/v1.0/a%20b.png')).toBe(true);
  });

  it('refuses a link behind another link, and links in a circle', async () => {
    links.set('Q:\\docs', '..\\Q2');
    links.set('Q:\\Q2\\a.png', '\\\\blocked.invalid\\s\\a.png');
    expect(await access.mayOpen('Q:\\docs\\a.png')).toBe(false);
    links.set('Q:\\x', 'Q:\\y');
    links.set('Q:\\y', 'Q:\\x');
    expect(await access.mayOpen('Q:\\x\\a.png')).toBe(false);
  });

  it('opens through a link that the reader opened', async () => {
    links.set('Q:\\docs', '\\\\nas.invalid\\s');
    await access.rememberOpened('Q:\\docs\\a.md');
    expect(await access.mayOpen('Q:\\docs\\a.png')).toBe(true);
    expect(await access.mayOpen('\\\\nas.invalid\\s\\a.png')).toBe(true);
  });

  it.each([
    '\\\\.\\Q:\\docs\\a.png', '\\\\?\\Q:\\docs\\a.png', '//./Q:/docs/a.png', 'Q:\\docs.\\a.png', 'Q:\\docs \\a.png', 'Q:\\docs\\a.png.',
    'Q:\\docs:$I30\\a.png', 'Q:\\docs\\a.png:stream', 'Q:\\docs\\a\0.png', 'Q:\\do\tcs\\a.png',
  ])('refuses a path that is not ordinary: %j', async (filePath) => {
    expect(await access.mayOpen(filePath)).toBe(false);
    expect(asked).toEqual([]);
  });

  it.each(['Q:\\.docs\\v1.0\\a b#1 %20.png', 'q:/docs/été 😀.png', 'Q:\\docs\\..\\a.png', 'Q:\\docs\\.\\a..b.png'])(
    'opens an ordinary path: %j', async (filePath) => expect(await access.mayOpen(filePath)).toBe(true));

  it('refuses another way to write the name of a link, before it asks anything about it', async () => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'markread-links-')));
    const junction = path.join(root, 'linked');
    try {
      fs.mkdirSync(path.join(root, 'real'));
      fs.writeFileSync(path.join(root, 'real', 'a.png'), 'x');
      fs.symlinkSync(path.join(root, 'real'), junction, 'junction');
      links.set(junction, '\\\\blocked.invalid\\s');
      // Windows does go through the link for this name
      expect(fs.readFileSync(`${junction}:$I30\\a.png`, 'utf8')).toBe('x');
      for (const name of ['linked', 'linked:$I30', 'linked:$i30:$INDEX_ALLOCATION', 'linked::$INDEX_ALLOCATION']) {
        asked.length = 0;
        expect(await access.mayOpen(path.join(root, name, 'a.png'))).toBe(false);
        expect(await access.mayOpenFileUrl(`file:///${path.join(root, name, 'a.png').replace(/\\/g, '/')}`)).toBe(false);
        expect(asked.filter((file) => file.endsWith('a.png'))).toEqual([]);
      }
      links.set('Q:\\docs', `${junction}:$I30`); // Also as the target of another link
      expect(await access.mayOpen('Q:\\docs\\a.png')).toBe(false);
    } finally {
      fs.rmdirSync(junction);
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('follows a real junction on this computer', async () => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'markread-links-')));
    try {
      fs.mkdirSync(path.join(root, 'real'));
      fs.writeFileSync(path.join(root, 'real', 'a.png'), '');
      fs.symlinkSync(path.join(root, 'real'), path.join(root, 'junction'), 'junction');
      expect(await access.mayOpen(path.join(root, 'junction', 'a.png'))).toBe(true);
      expect(asked).toContain(path.join(root, 'real', 'a.png'));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe.runIf(process.platform === 'win32')('mayOpen with a link that Node cannot read', () => {
  let root: string;
  let odd: string;
  beforeEach(() => {
    root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'markread-odd-')));
    odd = path.join(root, 'docs', 'Odd');
    fs.mkdirSync(odd, { recursive: true });
    fs.mkdirSync(path.join(root, 'docs', 'plain'));
    for (const folder of ['Odd', 'plain']) fs.writeFileSync(path.join(root, 'docs', folder, 'a.png'), '');
    unreadable.add(odd);
    tags.set(odd, '0xa0000003');
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('refuses it, also in other letters, and not the folder beside it', async () => {
    expect(await access.mayOpen(path.join(odd, 'a.png'))).toBe(false);
    expect(asked).not.toContain(path.join(odd, 'a.png'));
    unreadable.add(path.join(root, 'docs', 'oDD'));
    tags.set(path.join(root, 'docs', 'oDD'), '0xa0000003');
    expect(await access.mayOpen(path.join(root, 'docs', 'oDD', 'a.png'))).toBe(false);
    expect(await access.mayOpen(path.join(root, 'docs', 'plain', 'a.png'))).toBe(true);
  });

  it('opens what is special but on this place itself, such as the folder of OneDrive', async () => {
    tags.set(odd, '0x9000701a');
    expect(await access.mayOpen(path.join(odd, 'a.png'))).toBe(true);
  });

  it('asks Windows about a name that is not in the listing', async () => {
    const short = path.join(root, 'docs', 'ODD~1');
    unreadable.add(short);
    expect(await access.mayOpen(path.join(short, 'a.png'))).toBe(true);
    tags.set(short, '0xa0000003');
    expect(await access.mayOpen(path.join(short, 'a.png'))).toBe(false);
  });

  it('refuses it when Windows gives no answer', async () => {
    tags.set(odd, 'failed');
    expect(await access.mayOpen(path.join(odd, 'a.png'))).toBe(false);
    tags.set(odd, 'not started');
    expect(await access.mayOpen(path.join(odd, 'a.png'))).toBe(false);
  });

  it('refuses a name that is not in the listing in a path that is too long to ask about', async () => {
    const deep = path.join(root, 'docs', ...Array.from({ length: 6 }, () => 'a'.repeat(50)));
    fs.mkdirSync(deep, { recursive: true });
    const plain = path.join(deep, 'plain');
    const short = path.join(deep, 'ODD~1');
    fs.mkdirSync(plain);
    unreadable.add(short);
    tags.set(short, 'real');
    expect(await access.mayOpen(path.join(short, 'a.png'))).toBe(false);
    expect(await access.mayOpen(path.join(plain, 'a.png'))).toBe(true);
  });

  it.runIf(fs.existsSync('C:\\PROGRA~1'))('opens a real short name, next to real links', async () => {
    tags.set('C:\\PROGRA~1', 'real');
    expect(await access.mayOpen('C:\\PROGRA~1\\a.png')).toBe(true);
  });

  it('opens what is behind it after the reader did, and nothing behind another one', async () => {
    await access.rememberOpened(path.join(odd, 'a.md'));
    expect(await access.mayOpen(path.join(odd, 'a.png'))).toBe(true);
    unreadable.add(path.join(root, 'docs', 'plain'));
    tags.set(path.join(root, 'docs', 'plain'), '0xa0000003');
    expect(await access.mayOpen(path.join(root, 'docs', 'plain', 'a.png'))).toBe(false);
  });

  it('asks Windows when the folder above cannot be listed', async () => {
    closed.add(path.join(root, 'docs'));
    expect(await access.mayOpen(path.join(root, 'docs', 'plain', 'a.png'))).toBe(true);
    expect(await access.mayOpen(path.join(odd, 'a.png'))).toBe(false);
  });

  it('says nothing is wrong with a file that does not exist', async () => {
    expect(await access.mayOpen(path.join(root, 'docs', 'no', 'a.png'))).toBe(true);
  });
});
