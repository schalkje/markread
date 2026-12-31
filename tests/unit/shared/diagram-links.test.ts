import { describe, expect, it } from 'vitest';
import { getWrittenAddresses } from '../../../src/shared/utils/diagram-links';

const entries = (code: string) => [...getWrittenAddresses(code)];

describe('getWrittenAddresses', () => {
  it.each([
    ['click A "docs/C%23%20notes.md#top" "C# notes" _blank', 'docs/C# notes.md#top', 'docs/C%23%20notes.md#top'],
    ['click A href "docs\\readme.md"', 'docseadme.md', 'docs\\readme.md'],
    ['  link A "100%25.md"', '100%.md', '100%25.md'],
    ['link Alice: Notes @ docs/C%23.md\nAlice->>Bob: Hi', 'docs/C#.md', 'docs/C%23.md'],
    [
      'click A "https://example.com/login?next=https%3A%2F%2Fa.test%2F%3Fx%3D1%26y%3D2&z=3"',
      'https://example.com/login?next=https://a.test/?x=1&y=2&z=3',
      'https://example.com/login?next=https%3A%2F%2Fa.test%2F%3Fx%3D1%26y%3D2&z=3',
    ],
  ])('%s', (code, cleaned, written) => {
    expect(entries(code)).toContainEqual([cleaned, written]);
  });

  it.each([
    'click A "C%23.md"',
    'click A "C%23.md" "C#.md" _blank',
    'A["C#.md"] --> B\n  click A "C%23.md"',
    'A["C#.md"] --> B; click A "C%23.md"',
    'click A href "C%23.md" "C#.md"',
    'click a,b call show("C#.md") href "C%23.md"',
    'link A "C%23.md" "C#.md"',
    'link Alice: C#.md @ C%23.md',
    'links Alice: {"C#.md": "C%23.md", "Other": "other.md"}',
    'Person(a, "C#.md", $link="C%23.md")',
    '%% click A "C#.md"\nclick A "C%23.md"',
  ])('takes only the address, not a label or tooltip: %s', (code) => {
    expect(entries(code)).toEqual([['C#.md', 'C%23.md']]);
  });

  it('leaves out what Mermaid does not change', () => {
    expect(entries('A["Label"] --> B\nclick A "docs/a.md#b" "Tip" _blank')).toEqual([]);
  });

  it('leaves out what can stand for two addresses, and keeps one that is used twice', () => {
    expect(entries('click A "C%23.md"\nclick B "C#.md"')).toEqual([]);
    expect(entries('click A "C%23.md"\nclick B "C%23.md"')).toEqual([['C#.md', 'C%23.md']]);
  });

  it('leaves out what Mermaid decodes for the author', () => {
    expect(entries('click A "docs/a&#46;md"')).toEqual([]);
  });
});
