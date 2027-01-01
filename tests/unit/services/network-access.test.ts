import { beforeEach, describe, expect, it, vi } from 'vitest';

// The computers that were opened stay known, so each test has its own copy
let access: typeof import('../../../src/main/services/network-access');
beforeEach(async () => {
  vi.resetModules();
  access = await import('../../../src/main/services/network-access');
});

describe('networkHostOf', () => {
  it.each([
    ['\\\\Server\\share\\a.png', 'server'],
    ['//server/share/a.png', 'server'],
    ['/\\server@8080\\share', 'server@8080'],
    ['\\\\\\server\\share', 'server'],
    ['\\\\?\\UNC\\server\\share', 'server'],
    ['//./unc/server/share', 'server'],
    ['\\\\?\\GLOBALROOT\\Device\\Mup\\server\\share', '?'],
    ['\\\\.\\pipe\\x', '.'],
    ['\\\\?\\C:\\a.png', null],
    ['//./C:/a.png', null],
    ['C:\\a.png', null],
    ['/home/a.png', null],
    ['images/a.png', null],
  ])('%s', (path, host) => expect(access.networkHostOf(path)).toBe(host));
});

describe('mayRead', () => {
  it('reads from this computer, and in the network only where the document is', () => {
    expect(access.mayRead('C:\\a.png')).toBe(true);
    expect(access.mayRead('\\\\server\\x\\a.png')).toBe(false);
    expect(access.mayRead('\\\\server\\x\\a.png', 'C:\\docs\\a.md')).toBe(false);
    expect(access.mayRead('\\\\server\\x\\a.png', '\\\\other\\docs\\a.md')).toBe(false);
    expect(access.mayRead('\\\\server\\x\\a.png', '//SERVER/docs/a.md')).toBe(true);
    expect(access.mayRead('\\\\?\\GLOBALROOT\\x', '\\\\?\\GLOBALROOT\\y')).toBe(false);
  });

  it('reads from a computer that the reader opened something from', () => {
    access.rememberOpened('\\\\Server\\docs\\a.md');
    access.rememberOpened('\\\\?\\GLOBALROOT\\x');
    expect(access.mayRead('//server/other/a.png')).toBe(true);
    expect(access.mayRead('//server.example/other/a.png')).toBe(false);
    expect(access.mayRead('\\\\?\\GLOBALROOT\\x')).toBe(false);
  });
});

describe.runIf(process.platform === 'win32')('mayLoadFileUrl', () => {
  it.each([
    ['file:///C:/app/index.html', true],
    ['file:///C:/a%20b/c%23d.png?x#y', true],
    ['file://server/share/a.png', false],
    ['file:////server/share/a.png', false],
    ['file://///server/share/a.png', false],
    ['file:///%2F%2Fserver/share/a.png', false],
    ['file:///%5C%5Cserver/share/a.png', false],
    ['file://', true],
    ['file://server', false],
  ])('%s: %s', (url, expected) => expect(access.mayLoadFileUrl(url)).toBe(expected));

  it('loads from a computer that was opened', () => {
    access.rememberOpened('//server/docs');
    expect(access.mayLoadFileUrl('file://server/share/a.png')).toBe(true);
    expect(access.mayLoadFileUrl('file://other/share/a.png')).toBe(false);
  });
});
