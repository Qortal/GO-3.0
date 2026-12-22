/** A retry fires this long after its time, so `retryAfter <= now` holds. */
export const DIRECT_NAME_RETRY_MARGIN_MS = 250;
/** A retry that came due while GO was hidden runs this long after it is shown
 * again, so it does not add work to the first moments after a resume. */
export const DIRECT_NAME_RETRY_AFTER_SHOWN_MS = 5_000;

/**
 * Delay until the earliest DM-name lookup that failed is due again, or null
 * when none is waiting. Times already past are ignored: they are retried by
 * the next pass that sees the address, so they never spin a timer.
 */
export const nextDirectNameRetryDelay = (
  retryAfterByAddress: ReadonlyMap<string, number>,
  now: number
): number | null => {
  let earliest = Infinity;
  for (const retryAfter of retryAfterByAddress.values()) {
    if (retryAfter > now && retryAfter < earliest) earliest = retryAfter;
  }
  if (!Number.isFinite(earliest)) return null;
  return earliest - now + DIRECT_NAME_RETRY_MARGIN_MS;
};

/**
 * The DM partners in `peerAddresses` whose earlier lookup failed (or found no
 * name) and is due again. `isSettled` is true for an address whose name is
 * known meanwhile or whose lookup is running.
 */
export const dueDirectNameRetries = (
  peerAddresses: Iterable<string>,
  retryAfterByAddress: ReadonlyMap<string, number>,
  isSettled: (address: string) => boolean,
  now: number
): string[] => {
  const due = new Set<string>();
  for (const address of peerAddresses) {
    if (!address || due.has(address)) continue;
    const retryAfter = retryAfterByAddress.get(address);
    if (retryAfter === undefined || retryAfter > now) continue;
    if (isSettled(address)) continue;
    due.add(address);
  }
  return [...due];
};

export type DirectNameRetryTimer = {
  /** Arms one timer for the earliest lookup still to come (nothing when one
   * is armed already or nothing waits). */
  schedule: () => void;
  /** Drops the armed timer and a retry held while hidden. */
  cancel: () => void;
  /** GO is on screen again: runs a retry held while it was hidden. */
  shown: () => void;
  /** (Re)starts after `stop`, re-arming for what still waits. */
  start: () => void;
  /** Unmount: nothing runs or arms after this until `start`. */
  stop: () => void;
};

/**
 * One timer for the DM-name lookups that failed, so they are tried again
 * without waiting for the DM list to change. Like the 30 s DM refresh that
 * used to re-run them, nothing runs while GO is hidden.
 */
export const createDirectNameRetryTimer = (
  retryAfterByAddress: ReadonlyMap<string, number>,
  onDue: () => void,
  isHidden: () => boolean = () =>
    typeof document !== 'undefined' && document.hidden
): DirectNameRetryTimer => {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  let dueWhileHidden = false;

  const arm = (delay: number) => {
    timer = setTimeout(() => {
      timer = null;
      if (stopped) return;
      if (isHidden()) {
        dueWhileHidden = true;
        return;
      }
      onDue();
    }, delay);
  };
  const cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    dueWhileHidden = false;
  };
  const schedule = () => {
    if (stopped || timer || dueWhileHidden) return;
    const delay = nextDirectNameRetryDelay(retryAfterByAddress, Date.now());
    if (delay !== null) arm(delay);
  };

  return {
    schedule,
    cancel,
    shown: () => {
      if (stopped || timer || !dueWhileHidden) return;
      dueWhileHidden = false;
      arm(DIRECT_NAME_RETRY_AFTER_SHOWN_MS);
    },
    start: () => {
      stopped = false;
      schedule();
    },
    stop: () => {
      stopped = true;
      cancel();
    },
  };
};
