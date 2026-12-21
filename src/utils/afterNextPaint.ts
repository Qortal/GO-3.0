export const AFTER_NEXT_PAINT_MAX_WAIT_MS = 500;

export interface AfterNextPaintOptions {
  /** Run anyway after this long without a frame; null waits for one. */
  maxWaitMs?: number | null;
  /** Skip the work when the page is hidden at the moment it would run. */
  onlyIfVisible?: boolean;
}

/**
 * Runs work right after the next frame was painted.
 *
 * requestAnimationFrame callbacks run just before the browser paints; a task
 * posted from one runs once that frame is out. Work that does not change the
 * first frame (a status poll, a refresh whose answer re-renders a screen)
 * then no longer holds it back, which is what a resume from the Android
 * background needs: the visible edge comes first, the catching up after.
 *
 * A hidden page gets no frames. By default the work then runs after
 * `maxWaitMs` anyway; `maxWaitMs: null` waits for a frame however long that
 * takes. With `onlyIfVisible` the work is dropped when the page is hidden by
 * the time it would run (the cap fired after GO went to the background
 * again). The work is then never called, so a caller must not count on it
 * to clear its own "pending" state (see resumeRefresh.ts).
 *
 * Returns a cancel function. The work runs at most once; an error it throws
 * is logged, not rethrown.
 */
export function afterNextPaint(
  fn: () => void,
  options: AfterNextPaintOptions = {}
): () => void {
  const { maxWaitMs = AFTER_NEXT_PAINT_MAX_WAIT_MS, onlyIfVisible = false } =
    options;
  let done = false;
  let frame: number | null = null;
  let afterFrame: ReturnType<typeof setTimeout> | null = null;
  let cap: ReturnType<typeof setTimeout> | null = null;

  const clear = () => {
    if (frame !== null) globalThis.cancelAnimationFrame?.(frame);
    if (afterFrame !== null) clearTimeout(afterFrame);
    if (cap !== null) clearTimeout(cap);
    frame = null;
    afterFrame = null;
    cap = null;
  };

  const run = () => {
    if (done) return;
    done = true;
    clear();
    if (onlyIfVisible && typeof document !== 'undefined' && document.hidden) {
      return;
    }
    try {
      fn();
    } catch (error) {
      console.warn('[afterNextPaint] deferred work failed:', error);
    }
  };

  const raf = globalThis.requestAnimationFrame;
  if (typeof raf === 'function') {
    let fired = false;
    const id = raf(() => {
      fired = true;
      frame = null;
      if (!done) afterFrame = setTimeout(run, 0);
    });
    if (!fired) frame = id;
    if (maxWaitMs !== null && !done) cap = setTimeout(run, maxWaitMs);
  } else {
    afterFrame = setTimeout(run, 0);
  }

  return () => {
    if (done) return;
    done = true;
    clear();
  };
}

/**
 * Calls `fn` right after the first frame each time the page turns visible
 * again: GO coming back from the Android background, or the screen back on.
 *
 * For a value held while the page was hidden, so that GO in the background
 * re-renders nothing and the newest value lands in one render once the
 * first frame back is out. A return that goes hidden again before its frame
 * is dropped, and the next return calls `fn`.
 *
 * Returns a function that stops listening and drops a pending call.
 */
export function onVisibleAfterNextPaint(fn: () => void): () => void {
  if (typeof document === 'undefined') return () => {};
  let pending: (() => void) | null = null;
  const onVisibilityChange = () => {
    if (document.hidden) {
      pending?.();
      pending = null;
      return;
    }
    if (pending) return;
    pending = afterNextPaint(() => {
      pending = null;
      if (document.hidden) return;
      fn();
    });
  };
  document.addEventListener('visibilitychange', onVisibilityChange);
  return () => {
    document.removeEventListener('visibilitychange', onVisibilityChange);
    pending?.();
    pending = null;
  };
}
