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
/** With nothing missed coming in for so long, the chat has caught up. */
export const CAUGHT_UP_AFTER_MS = 5_000;
/** What comes in within this time goes into the list together. */
export const CATCH_UP_GATHER_MS = 1_000;

export const useCatchingUp = () => {
  const [catchingUp, setCatchingUp] = useState(false);
  const catchingUpRef = useRef(false);
  const lastMissedAtRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopCatchingUp = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    lastMissedAtRef.current = 0;
    catchingUpRef.current = false;
    setCatchingUp(false);
  }, []);

  /**
   * Called for each message that comes in, with the time it carries. One old
   * message alone is only late; from the second within a few seconds on, the
   * chat is catching up. Returns whether it is.
   */
  const noteArrival = useCallback(
    (timestamp: number, isNew: () => boolean) => {
      const now = Date.now();
      if (now - timestamp > MISSED_AFTER_MS && isNew()) {
        const isSecond = now - lastMissedAtRef.current < CAUGHT_UP_AFTER_MS;
        lastMissedAtRef.current = now;
        if (catchingUpRef.current || isSecond) {
          catchingUpRef.current = true;
          setCatchingUp(true);
          if (timerRef.current) clearTimeout(timerRef.current);
          timerRef.current = setTimeout(stopCatchingUp, CAUGHT_UP_AFTER_MS);
        }
      }
      return catchingUpRef.current;
    },
    [stopCatchingUp]
  );

  useEffect(() => stopCatchingUp, [stopCatchingUp]);

  return { catchingUp, noteArrival, stopCatchingUp };
};
