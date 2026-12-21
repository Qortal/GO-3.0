import { afterNextPaint } from './afterNextPaint';

/**
 * A refresh asked for on every return to GO.
 *
 * Window focus and the page turning visible both come with a return: focus
 * sometimes a frame or more after the visible edge, and sometimes before it,
 * while the page still reads hidden (with keep-alive, Android's answer that
 * GO is on screen can land after the window focus). One run right after the
 * first frame back serves both, and there is none when a run started less
 * than `minGapMs` ago (a poll that just fired) or while the page is hidden.
 */
export interface ResumeRefresh {
  /** Run at once (first load, polling). Counts for the gap. */
  now: () => void;
  /**
   * Run after the next frame, unless a run is already pending, one started
   * just now, or the page is hidden.
   */
  soon: () => void;
  /** Drop a pending run: the page went hidden, or its owner is done. */
  cancel: () => void;
}

export const RESUME_REFRESH_GAP_MS = 2_000;

const pageHidden = () => typeof document !== 'undefined' && document.hidden;

export function createResumeRefresh(
  run: () => void,
  minGapMs: number = RESUME_REFRESH_GAP_MS
): ResumeRefresh {
  let lastRunAt = Number.NEGATIVE_INFINITY;
  let pending: (() => void) | null = null;
  const ranJustNow = () => Date.now() - lastRunAt < minGapMs;

  const now = () => {
    lastRunAt = Date.now();
    run();
  };
  const cancel = () => {
    pending?.();
    pending = null;
  };
  const soon = () => {
    if (pending || pageHidden() || ranJustNow()) return;
    // Visibility is checked here rather than with afterNextPaint's
    // onlyIfVisible: a run dropped there would leave `pending` set, and the
    // visible edge that follows would then be skipped.
    pending = afterNextPaint(() => {
      pending = null;
      if (pageHidden() || ranJustNow()) return;
      now();
    });
  };
  return { now, soon, cancel };
}
