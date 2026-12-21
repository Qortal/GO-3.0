import { flushSync } from 'react-dom';
import { registerBeforeAndroidBack } from '../../utils/androidBack';

/**
 * A round button's section switch, run once the frame with the tapped button
 * lit up is out (MobileTabBar). Rendering the switch takes 170-450 ms on a
 * phone, and the button used to light up only after it. Asked for after the
 * next frame, as the chat list pager asks for its switch
 * (useHorizontalPagerSwipe), but run synchronously (flushSync): the same
 * blocking render, effects and order as when it was part of the tap, only
 * one frame later.
 *
 * One at a time. Whatever comes next runs it first, so it acts on where the
 * tap went, as it did when the switch was part of the tap: the next tap, the
 * next finger on the screen, Android's back button.
 */

/** Should the next frame not come (the WebView paused right after the tap),
 * the switch runs anyway after this. */
export const TAB_SWITCH_FRAME_BACKUP_MS = 100;

let pending: (() => void) | null = null;

/** Runs the switch still waiting from the last tap, now. */
export const flushPendingTabSwitch = (): void => {
  pending?.();
};

/** Runs `run` (the switch) after the next frame, or sooner when something
 * else needs it done first (see above). */
export const deferTabSwitch = (run: () => void): void => {
  flushPendingTabSwitch();
  let frame: number | null = null;
  let afterFrame: number | null = null;
  let backup: number | null = null;
  let stopBack: (() => void) | null = null;
  const fire = () => {
    if (pending !== fire) return;
    pending = null;
    if (frame !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(frame);
    }
    if (afterFrame !== null) window.clearTimeout(afterFrame);
    if (backup !== null) window.clearTimeout(backup);
    window.removeEventListener('pointerdown', fire, true);
    stopBack?.();
    flushSync(run);
  };
  pending = fire;
  // A finger down anywhere (another button, a swipe, the section) and a back
  // press act on where this tap went.
  window.addEventListener('pointerdown', fire, {
    capture: true,
    passive: true,
  });
  stopBack = registerBeforeAndroidBack(fire);
  backup = window.setTimeout(fire, TAB_SWITCH_FRAME_BACKUP_MS);
  if (typeof requestAnimationFrame === 'function') {
    // After the frame (the button lit up), not in it: the render would hold
    // that frame back.
    frame = requestAnimationFrame(() => {
      frame = null;
      afterFrame = window.setTimeout(fire, 0);
    });
  } else {
    afterFrame = window.setTimeout(fire, 0);
  }
};
