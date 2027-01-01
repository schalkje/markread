// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerFileShortcuts, unregisterFileShortcuts } from '../../../src/renderer/services/keyboard-handler';

const nothing = () => {};
const press = (init: KeyboardEventInit, target: EventTarget = window) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR', bubbles: true, cancelable: true, ...init }));

describe('Ctrl+Alt+R (issue #35)', () => {
  afterEach(() => {
    unregisterFileShortcuts();
    document.body.innerHTML = '';
  });

  it('works also where Ctrl+Alt types a character, but not in a text field', () => {
    const show = vi.fn();
    registerFileShortcuts({ onOpenFile: nothing, onOpenFolder: nothing, onCloseAll: nothing, onRevealInExplorer: show });
    press({ key: 'r', ctrlKey: true, altKey: true });
    expect(show).toHaveBeenCalledTimes(1);
    press({ key: '®', modifierAltGraph: true });
    expect(show).toHaveBeenCalledTimes(2);

    press({ key: '®' });
    press({ key: '®', modifierAltGraph: true, shiftKey: true });
    press({ key: '®', code: 'KeyO', modifierAltGraph: true });
    const input = document.body.appendChild(document.createElement('input'));
    press({ key: '®', modifierAltGraph: true }, input);
    expect(show).toHaveBeenCalledTimes(2);
  });
});
