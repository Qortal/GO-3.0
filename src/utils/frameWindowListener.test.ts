import { describe, expect, it, vi } from 'vitest';
import { listenOnFrameWindow } from './frameWindowListener';

const blocked = () => {
  throw new DOMException(
    'Blocked a frame with origin "http://localhost" from accessing a cross-origin frame.',
    'SecurityError'
  );
};

describe('listenOnFrameWindow', () => {
  it('adds the listener and takes it away again', () => {
    const listener = vi.fn();
    const stop = listenOnFrameWindow(window, 'message', listener);
    window.dispatchEvent(new MessageEvent('message', { data: 1 }));
    stop();
    window.dispatchEvent(new MessageEvent('message', { data: 2 }));
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('does not throw when the frame went to another origin', () => {
    const win = {
      addEventListener: vi.fn(),
      removeEventListener: blocked,
    } as unknown as Window;
    const stop = listenOnFrameWindow(win, 'message', vi.fn());
    expect(() => stop()).not.toThrow();
  });

  it('does not throw when the frame is out of reach from the start', () => {
    const win = {
      addEventListener: blocked,
      removeEventListener: blocked,
    } as unknown as Window;
    expect(() => listenOnFrameWindow(win, 'message', vi.fn())()).not.toThrow();
    expect(() => listenOnFrameWindow(null, 'message', vi.fn())()).not.toThrow();
  });
});
