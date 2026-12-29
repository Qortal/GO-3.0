import { useEffect, useRef, useState } from 'react';

/** What took longer than this to come waits for another tap. */
const OPENS_BY_ITSELF_MS = 10_000;

/**
 * A file that was tapped before it was here opens by itself when it comes
 * soon. `wait` after such a tap; `isWaiting` until it came.
 */
export function useOpenOnceHere(isHere: boolean, open: () => unknown) {
  const [tappedAt, setTappedAt] = useState(0);
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => {
    if (!isHere || !tappedAt) return;
    setTappedAt(0);
    if (Date.now() - tappedAt < OPENS_BY_ITSELF_MS) void openRef.current();
  }, [isHere, tappedAt]);
  return { isWaiting: tappedAt > 0, wait: () => setTappedAt(Date.now()) };
}
