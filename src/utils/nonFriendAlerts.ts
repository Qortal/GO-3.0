/**
 * Tray alerts for direct messages from people who aren't friends (GO).
 *
 * Anybody can write to an address, so these alerts are limited: a person
 * raises one and then stays silent until the user has read the message that
 * raised it, and all of them together raise at most one a minute and three an
 * hour. Within the minute the newest waits in the caller's queue; the others,
 * and all past the three, only show as unread in GO. Kept per account in
 * localStorage, so a restart does not announce the same unread chat again.
 */

const STORAGE_PREFIX = 'go-dm-nonfriend-alerts:';
const MIN_INTERVAL_MS = 60_000;
const LIMIT_WINDOW_MS = 60 * 60 * 1000;
const MAX_ALERTS_PER_WINDOW = 3;
const MAX_WAITING = 200;

type NonFriendAlertState = {
  /**
   * People alerted about whose chat is still unread, oldest alert first, each
   * with the time of the message the alert was for.
   */
  waiting: Map<string, number>;
  /** When the last alerts were posted. */
  posted: number[];
};

const readState = (myAddress: string): NonFriendAlertState => {
  try {
    const stored = JSON.parse(
      window.localStorage.getItem(STORAGE_PREFIX + myAddress) || '{}'
    );
    return {
      waiting: new Map(
        Object.entries(stored?.waiting ?? {}).filter(
          (entry): entry is [string, number] => Number.isFinite(entry[1])
        )
      ),
      posted: Array.isArray(stored?.posted)
        ? stored.posted.filter((at: unknown) => Number.isFinite(at))
        : [],
    };
  } catch {
    return { waiting: new Map(), posted: [] };
  }
};

const writeState = (myAddress: string, state: NonFriendAlertState): boolean => {
  const waiting = [...state.waiting].slice(-MAX_WAITING);
  try {
    window.localStorage.setItem(
      STORAGE_PREFIX + myAddress,
      JSON.stringify({
        waiting: Object.fromEntries(waiting),
        posted: state.posted,
      })
    );
    return true;
  } catch {
    return false;
  }
};

/** Whether `peer` already raised an alert for a chat that is still unread. */
export const isNonFriendAlertWaiting = (
  myAddress: string,
  peer: string
): boolean => readState(myAddress).waiting.has(peer);

export const listWaitingNonFriends = (myAddress: string): string[] => [
  ...readState(myAddress).waiting.keys(),
];

/**
 * Takes the right to alert for `peer`'s message of `messageAt`: call it
 * directly before posting. False when the person or everybody together is over
 * the limit, or when the alert can't be recorded (without a record every
 * message would alert). A refusal records nothing, so a later message may
 * still alert.
 */
export const claimNonFriendAlert = (
  myAddress: string,
  peer: string,
  messageAt: number,
  now: number = Date.now()
): boolean => {
  if (!myAddress || !peer || !Number.isFinite(messageAt)) return false;
  const { waiting, posted } = readState(myAddress);
  if (waiting.has(peer)) return false;
  // A time in the future (the clock was set back) must not block for hours.
  const recent = posted.filter((at) => at <= now && now - at < LIMIT_WINDOW_MS);
  if (
    recent.length >= MAX_ALERTS_PER_WINDOW ||
    recent.some((at) => now - at < MIN_INTERVAL_MS)
  ) {
    return false;
  }
  waiting.set(peer, messageAt);
  return writeState(myAddress, { waiting, posted: [...recent, now] });
};

/**
 * The chat with `peer` was read up to the message time `readThrough` (all of
 * it by default). If that covers the message of the alert, the next one may
 * alert again. Returns whether it does.
 */
export const releaseNonFriendAlert = (
  myAddress: string,
  peer: string,
  readThrough: number = Infinity
): boolean => {
  const state = readState(myAddress);
  const messageAt = state.waiting.get(peer);
  if (messageAt === undefined || !(messageAt <= readThrough)) return false;
  state.waiting.delete(peer);
  writeState(myAddress, state);
  return true;
};
