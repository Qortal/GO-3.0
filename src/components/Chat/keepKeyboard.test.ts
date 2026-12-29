import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __setGoLayoutForTests } from '../../layout/goLayout';
import { keepKeyboardAsItIs } from './keepKeyboard';

const keyboard = vi.hoisted(() => ({ height: 0 }));
vi.mock('../../hooks/useSoftKeyboardInset', () => ({
  getSoftKeyboardGatedInset: () => keyboard.height,
}));

describe('keepKeyboardAsItIs', () => {
  let message: HTMLTextAreaElement;
  const press = () => {
    const event = { preventDefault: vi.fn() };
    keepKeyboardAsItIs(event);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(document.activeElement).toBe(message);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    keyboard.height = 0;
    message = document.body.appendChild(document.createElement('textarea'));
    message.focus();
    __setGoLayoutForTests({ go: true, stableHeight: 740, width: 360 });
  });
  afterEach(() => {
    vi.useRealTimers();
    message.remove();
    __setGoLayoutForTests(null);
  });

  it('leaves an open keyboard alone', () => {
    keyboard.height = 286;
    press();
    expect(message.getAttribute('inputmode')).toBeNull();
  });

  it('asks for no keyboard during the tap when it is closed', () => {
    message.setAttribute('inputmode', 'text');
    press();
    expect(message.getAttribute('inputmode')).toBe('none');
    vi.advanceTimersByTime(200);
    // A second tap right after the first one.
    press();
    vi.advanceTimersByTime(200);
    expect(message.getAttribute('inputmode')).toBe('none');
    vi.advanceTimersByTime(200);
    expect(message.getAttribute('inputmode')).toBe('text');
  });

  it('changes nothing where there is no such keyboard', () => {
    __setGoLayoutForTests({ go: false });
    press();
    expect(message.getAttribute('inputmode')).toBeNull();
  });
});
