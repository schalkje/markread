/**
 * Unit tests: what the address of a link points to (issue #36)
 */

import { describe, it, expect } from 'vitest';
import { getLinkTarget } from '../../../src/shared/utils/link-target';

describe('getLinkTarget', () => {
  it.each([
    ['#2-refine', { kind: 'heading', fragment: '2-refine' }],
    ['#', { kind: 'heading', fragment: null }],
    ['docs/lifecycle.md#1-idea', { kind: 'file', path: 'docs/lifecycle.md', fragment: '1-idea' }],
    ['../My%20File.md', { kind: 'file', path: '../My%20File.md', fragment: null }],
    ['docs/', { kind: 'file', path: 'docs/', fragment: null }],
    ['C:/docs/a.md', { kind: 'file', path: 'C:/docs/a.md', fragment: null }],
    ['a:b.md', { kind: 'file', path: 'a:b.md', fragment: null }],
    ['//host/share/a.md', { kind: 'file', path: '//host/share/a.md', fragment: null }],
    ['docs/a.md?x=http://example.com', { kind: 'file', path: 'docs/a.md?x=http://example.com', fragment: null }],
  ])('%s stays in the application', (href, expected) => {
    expect(getLinkTarget(href)).toEqual(expected);
  });

  it.each([
    ['https://example.com/a#b', 'https://example.com/a#b'],
    ['http://example.com', 'http://example.com/'],
    ['  HTTPS://Example.com/A', 'https://example.com/A'],
    ['https:example.com', 'https://example.com/'],
    // What is shown is where the browser goes: no look-alike letters, and the real host after a name
    ['https://ex\u0430mple.com', 'https://xn--exmple-4nf.com/'],
    ['https://example.com@evil.test/', 'https://example.com@evil.test/'],
  ])('%s is external', (href, url) => {
    expect(getLinkTarget(href)).toEqual({ kind: 'external', url });
  });

  it.each([
    'javascript:alert(1)', ' JavaScript:alert(1)', 'file:///C:/a.md', 'mdfile:///C:/a.md', 'mailto:a@example.com',
    'ms-settings:about', 'data:text/html,x', 'about:blank', 'https://',
  ])('%s is not opened', (href) => {
    expect(getLinkTarget(href)).toEqual({ kind: 'unsupported' });
  });
});
