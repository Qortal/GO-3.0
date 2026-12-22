import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { afterNextPaint, onVisibleAfterNextPaint } from './afterNextPaint';

let frames: Array<FrameRequestCallback | null> = [];

const runFrame = () => {
  const pending = frames;
  frames = [];
  for (const callback of pending) callback?.(0);
};

const setHidden = (hidden: boolean) => {
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => hidden,
  });
};

describe('afterNextPaint', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      frames[id - 1] = null;
    });
  });

  afterEach(() => {
    delete (document as { hidden?: boolean }).hidden;
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('runs in the task after the next frame, not before it', () => {
    const fn = vi.fn();
    afterNextPaint(fn);
    vi.advanceTimersByTime(0);
    expect(fn).not.toHaveBeenCalled();
    runFrame();
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(0);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('runs after the cap when no frame comes (hidden page)', () => {
    const fn = vi.fn();
    afterNextPaint(fn, { maxWaitMs: 300 });
    vi.advanceTimersByTime(299);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('waits for a frame however long with maxWaitMs null', () => {
    const fn = vi.fn();
    afterNextPaint(fn, { maxWaitMs: null });
    vi.advanceTimersByTime(60_000);
    expect(fn).not.toHaveBeenCalled();
    runFrame();
    vi.advanceTimersByTime(0);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('runs only once when both the frame and the cap come', () => {
    const fn = vi.fn();
    afterNextPaint(fn, { maxWaitMs: 50 });
    runFrame();
    vi.advanceTimersByTime(0);
    vi.advanceTimersByTime(1_000);
    runFrame();
    vi.advanceTimersByTime(1_000);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('never runs once cancelled', () => {
    const fn = vi.fn();
    const cancel = afterNextPaint(fn);
    cancel();
    runFrame();
    vi.advanceTimersByTime(1_000);
    expect(fn).not.toHaveBeenCalled();
    // Cancelling again is harmless.
    cancel();
  });

  it('cancels between the frame and the task after it', () => {
    const fn = vi.fn();
    const cancel = afterNextPaint(fn);
    runFrame();
    cancel();
    vi.advanceTimersByTime(1_000);
    expect(fn).not.toHaveBeenCalled();
  });

  it('drops the work with onlyIfVisible when the page is hidden by then', () => {
    const fn = vi.fn();
    afterNextPaint(fn, { onlyIfVisible: true });
    setHidden(true);
    vi.advanceTimersByTime(1_000);
    expect(fn).not.toHaveBeenCalled();
    setHidden(false);
    runFrame();
    vi.advanceTimersByTime(1_000);
    expect(fn).not.toHaveBeenCalled();
  });

  it('runs with onlyIfVisible while the page is visible', () => {
    setHidden(false);
    const fn = vi.fn();
    afterNextPaint(fn, { onlyIfVisible: true });
    runFrame();
    vi.advanceTimersByTime(0);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('falls back to the next task without requestAnimationFrame', () => {
    vi.stubGlobal('requestAnimationFrame', undefined);
    const fn = vi.fn();
    afterNextPaint(fn);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(0);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('copes with a requestAnimationFrame that calls back at once', () => {
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    const cancelFrame = vi.fn();
    vi.stubGlobal('cancelAnimationFrame', cancelFrame);
    const fn = vi.fn();
    afterNextPaint(fn);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(0);
    expect(fn).toHaveBeenCalledTimes(1);
    // The frame already ran: its id is not cancelled (it may be reused).
    expect(cancelFrame).not.toHaveBeenCalled();
  });

  it('logs an error from the work instead of throwing it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    afterNextPaint(() => {
      throw new Error('boom');
    });
    runFrame();
    expect(() => vi.advanceTimersByTime(0)).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('onVisibleAfterNextPaint', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      frames[id - 1] = null;
    });
  });

  afterEach(() => {
    delete (document as { hidden?: boolean }).hidden;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const turn = (hidden: boolean) => {
    setHidden(hidden);
    document.dispatchEvent(new Event('visibilitychange'));
  };

  it('runs once right after the first frame each time the page turns visible', () => {
    const fn = vi.fn();
    const stop = onVisibleAfterNextPaint(fn);
    turn(true);
    turn(false);
    expect(fn).not.toHaveBeenCalled();
    runFrame();
    vi.advanceTimersByTime(0);
    expect(fn).toHaveBeenCalledTimes(1);

    turn(true);
    turn(false);
    runFrame();
    vi.advanceTimersByTime(0);
    expect(fn).toHaveBeenCalledTimes(2);
    stop();
  });

  it('does nothing when the page hides again before the frame', () => {
    const fn = vi.fn();
    const stop = onVisibleAfterNextPaint(fn);
    turn(false);
    turn(true);
    runFrame();
    vi.advanceTimersByTime(1_000);
    expect(fn).not.toHaveBeenCalled();
    stop();
  });

  it('runs once for two visible events before the frame', () => {
    const fn = vi.fn();
    const stop = onVisibleAfterNextPaint(fn);
    turn(false);
    turn(false);
    runFrame();
    vi.advanceTimersByTime(1_000);
    expect(fn).toHaveBeenCalledTimes(1);
    stop();
  });

  it('stops listening, and drops a pending run, once stopped', () => {
    const fn = vi.fn();
    const stop = onVisibleAfterNextPaint(fn);
    turn(false);
    stop();
    runFrame();
    vi.advanceTimersByTime(1_000);
    turn(true);
    turn(false);
    runFrame();
    vi.advanceTimersByTime(1_000);
    expect(fn).not.toHaveBeenCalled();
  });
});
