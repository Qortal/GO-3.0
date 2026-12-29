import type { Editor } from '@tiptap/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { restoreComposerTyping } from './composerKeyboard';

const showSoftKeyboard = vi.hoisted(() => vi.fn());
vi.mock('../../plugins/QortalSoftKeyboard', () => ({ showSoftKeyboard }));
vi.mock('../../hooks/useSoftKeyboardInset', () => ({
  getSoftKeyboardInset: () => 0,
}));

const editor = {
  commands: { focus: vi.fn() },
  isDestroyed: false,
  isFocused: false,
} as unknown as Editor;

describe('restoreComposerTyping', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    showSoftKeyboard.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('waits until an open window has its answer', () => {
    document.body.innerHTML =
      '<div class="MuiDialog-root MuiModal-root"><div role="dialog"></div></div>';
    restoreComposerTyping(editor, { force: true });
    vi.advanceTimersByTime(1000);
    expect(showSoftKeyboard).not.toHaveBeenCalled();
    document.body.innerHTML = '';
    vi.advanceTimersByTime(1000);
    expect(showSoftKeyboard).toHaveBeenCalledTimes(2);
  });

  it('does not wait for a window that is kept out of sight', () => {
    document.body.innerHTML =
      '<div class="MuiDialog-root MuiModal-root MuiModal-hidden"><div role="dialog"></div></div>';
    restoreComposerTyping(editor, { force: true });
    expect(showSoftKeyboard).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(showSoftKeyboard).toHaveBeenCalledTimes(2);
  });
});
