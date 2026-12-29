export type ReticulumImageRequestGate = {
  claim: (key: string, nowMs: number) => boolean;
  clear: (key: string) => void;
  getRemainingMs: (key: string, nowMs: number) => number;
};

/** A picture this big or bigger is only fetched when somebody taps it. */
export const RETICULUM_INLINE_IMAGE_THRESHOLD_BYTES = 1_000_000;
/** So long a picture isn't asked for again. */
export const RETICULUM_IMAGE_REQUEST_BACKOFF_MS = 30_000;
/** Nobody who has it answered in this time: it can't be had now. */
export const RETICULUM_IMAGE_UNAVAILABLE_TIMEOUT_MS = 12_000;
/** While it is coming, look again after this time. */
export const RETICULUM_IMAGE_AVAILABILITY_RECHECK_MS = 15_000;
const RETICULUM_IMAGE_REQUEST_TRACK_LIMIT = 500;

export function createReticulumImageRequestGate(
  backoffMs: number,
  maxEntries: number
): ReticulumImageRequestGate {
  const requestTimes = new Map<string, number>();

  const getRemainingMs = (key: string, nowMs: number) => {
    const previousRequestAt = requestTimes.get(key);
    if (typeof previousRequestAt !== 'number') return 0;
    return Math.max(0, backoffMs - (nowMs - previousRequestAt));
  };

  return {
    claim(key, nowMs) {
      if (!key || getRemainingMs(key, nowMs) > 0) return false;

      // Claim only when the caller is ready to invoke the request API. A
      // preflight check or a React effect that is cleaned up must not consume
      // the request allowance without starting a transfer.
      requestTimes.set(key, nowMs);
      if (requestTimes.size > maxEntries) {
        const oldestKey = requestTimes.keys().next().value;
        if (oldestKey) requestTimes.delete(oldestKey);
      }
      return true;
    },
    clear(key) {
      requestTimes.delete(key);
    },
    getRemainingMs,
  };
}

/** One for all: a message and an album that show a picture ask once. */
export const reticulumImageRequestGate = createReticulumImageRequestGate(
  RETICULUM_IMAGE_REQUEST_BACKOFF_MS,
  RETICULUM_IMAGE_REQUEST_TRACK_LIMIT
);
