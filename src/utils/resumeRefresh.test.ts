import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createResumeRefresh, RESUME_REFRESH_GAP_MS } from './resumeRefresh';

let frames: Array<FrameRequestCallback | null> = [];

const runFrame = () => {
  const pending = frames;
  frames = [];
  for (const callback of pending) callback?.(0);
};

/** One frame, then the task posted from it. */
const afterFrame = () => {
  runFrame();
  vi.advanceTimersByTime(0);
};

const setHidden = (hidden: boolean) => {
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => hidden,
  });
};

describe('createResumeRefresh', () => {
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
    setHidden(false);
  });

  afterEach(() => {
    delete (document as { hidden?: boolean }).hidden;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('runs once after the next frame for a visible edge and a focus together', () => {
    const run = vi.fn();
    const refresh = createResumeRefresh(run);
    refresh.soon();
    refresh.soon();
    expect(run).not.toHaveBeenCalled();
    afterFrame();
    expect(run).toHaveBeenCalledTimes(1);
    // Focus a frame later: a fetch has just started.
    refresh.soon();
    afterFrame();
    vi.advanceTimersByTime(1_000);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('skips a return right after a poll, and runs again once the gap is over', () => {
    const run = vi.fn();
    const refresh = createResumeRefresh(run);
    refresh.now();
    refresh.soon();
    afterFrame();
    expect(run).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(RESUME_REFRESH_GAP_MS);
    refresh.soon();
    afterFrame();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('still refreshes on the visible edge after a focus that came while hidden', () => {
    const run = vi.fn();
    const refresh = createResumeRefresh(run);
    // Window focus first, while Android has not yet said GO is on screen.
    setHidden(true);
    refresh.soon();
    afterFrame();
    vi.advanceTimersByTime(1_000);
    expect(run).not.toHaveBeenCalled();
    // The visible edge lands: that return must not be lost.
    setHidden(false);
    refresh.soon();
    afterFrame();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('drops a pending run when the page is hidden by the time it would run', () => {
    const run = vi.fn();
    const refresh = createResumeRefresh(run);
    refresh.soon();
    setHidden(true);
    vi.advanceTimersByTime(1_000);
    expect(run).not.toHaveBeenCalled();
    // Nothing is left pending: the next return refreshes.
    setHidden(false);
    refresh.soon();
    afterFrame();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('never runs a cancelled refresh, and asks again afterwards', () => {
    const run = vi.fn();
    const refresh = createResumeRefresh(run);
    refresh.soon();
    refresh.cancel();
    afterFrame();
    vi.advanceTimersByTime(1_000);
    expect(run).not.toHaveBeenCalled();
    refresh.soon();
    afterFrame();
    expect(run).toHaveBeenCalledTimes(1);
  });
});
