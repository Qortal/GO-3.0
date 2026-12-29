import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Whether a chat is getting the messages missed while this device was away.
 * The network hands them over in pieces and in any order, over half a minute
 * and more, and says neither when it begins nor when it is through. What
 * tells them from new ones is their age.
 */

/**
 * Older than this on arrival: missed, not just a slow way here, or a sender
 * whose clock is a little behind.
 */
const MISSED_AFTER_MS = 2 * 60_000;
/**
 * As late as the last one by the same person, give or take this: their clock
 * is behind, or the one here is ahead.
 */
const SAME_LAG_MS = 2_000;
/** With nothing missed coming in for so long, the chat has caught up. */
const CAUGHT_UP_AFTER_MS = 5_000;
/** A busy phone runs a timer so late, and what came in is still waiting. */
const BUSY_AFTER_MS = 500;
const BUSY_WAIT_MS = 1_000;
/** What comes in within this time goes into the list together. */
export const CATCH_UP_GATHER_MS = 1_000;

export const useCatchingUp = () => {
  const [catchingUp, setCatchingUp] = useState(false);
  const catchingUpRef = useRef(false);
  const lastMissedAtRef = useRef(0);
  const lagByAuthorRef = useRef(new Map<string, number>());
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopCatchingUp = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    lastMissedAtRef.current = 0;
    catchingUpRef.current = false;
    setCatchingUp(false);
  }, []);

  const stopAfter = useCallback(
    (wait: number) => {
      if (timerRef.current) clearTimeout(timerRef.current);
      const due = Date.now() + wait;
      timerRef.current = setTimeout(() => {
        if (Date.now() - due > BUSY_AFTER_MS) stopAfter(BUSY_WAIT_MS);
        else stopCatchingUp();
      }, wait);
    },
    [stopCatchingUp]
  );

  /**
   * Called for each message that comes in, with the time it carries. One old
   * message alone is only late; from the second within a few seconds on, the
   * chat is catching up. Returns whether it is. `isMissed` is asked about an
   * old one: false when it is here already, or belongs before all that is.
   */
  const noteArrival = useCallback(
    (timestamp: number, author: string, isMissed: () => boolean) => {
      const now = Date.now();
      const lag = now - timestamp;
      if (lag > MISSED_AFTER_MS && isMissed()) {
        const lastLag = lagByAuthorRef.current.get(author);
        lagByAuthorRef.current.set(author, lag);
        if (lastLag !== undefined && Math.abs(lag - lastLag) < SAME_LAG_MS) {
          return catchingUpRef.current;
        }
        const isSecond = now - lastMissedAtRef.current < CAUGHT_UP_AFTER_MS;
        lastMissedAtRef.current = now;
        if (catchingUpRef.current || isSecond) {
          catchingUpRef.current = true;
          setCatchingUp(true);
          stopAfter(CAUGHT_UP_AFTER_MS);
        }
      }
      return catchingUpRef.current;
    },
    [stopAfter]
  );

  useEffect(() => stopCatchingUp, [stopCatchingUp]);

  return { catchingUp, noteArrival, stopCatchingUp };
};
