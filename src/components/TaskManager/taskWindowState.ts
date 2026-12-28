import { atom, getDefaultStore } from 'jotai';
import type { RingRun } from './txTimer';
import type { BarState } from './txWindowData';

/**
 * Whether the ongoing transactions window is open. The nav bar keeps its
 * button (and so the window) while it is, also when signed out. Its own
 * module, so the bar's tests can stand TaskManager in for a stub.
 */
export const taskWindowOpenAtom = atom(false);

/**
 * The tasks shown done or dropped: by the window (opened or closed while
 * they were), or done ones by the button's green for a few seconds. The
 * bar's button is neutral again until the next one.
 * Kept outside TaskManager so a remount of the bar doesn't show them as
 * new.
 */
export const taskWindowSeenAtom = atom<string[]>([]);

// GO: the window opens from the account panel's tile, not a button of its
// own, so its open state is set from outside TaskManager too.

/** Opens the ongoing transactions window (GO's account panel tile). */
export function openTaskWindow(): void {
  getDefaultStore().set(taskWindowOpenAtom, true);
}

/** Closes the ongoing transactions window. */
export function closeTaskWindow(): void {
  getDefaultStore().set(taskWindowOpenAtom, false);
}

/**
 * GO: what TaskManager's button would show, for the ring around the account
 * avatar and the account panel's tile: the state, the timer's run while one
 * is on its way (null when no time is known), and how many are on their
 * way, publishes included. Written only when one of them changes, so nothing ticks with it; the
 * ring keeps its own clock.
 */
export interface TxIndicator {
  state: BarState;
  run: RingRun | null;
  pending: number;
  /** The publishes GO shows (usePublishesInWindow), while there are any. */
  publish: PublishIndicator | null;
}

export interface PublishIndicator {
  /** One did not go through, and is still in the window. */
  failed: boolean;
  /** How far they are, or null while the node puts the files together. */
  fraction: number | null;
}

export const IDLE_TX_INDICATOR: TxIndicator = {
  state: 'idle',
  run: null,
  pending: 0,
  publish: null,
};

export const txIndicatorAtom = atom<TxIndicator>(IDLE_TX_INDICATOR);

/** How many are on their way: changes only when that number does. */
export const txPendingCountAtom = atom((get) => get(txIndicatorAtom).pending);

/** Whether the ring is red: one failed, and waits in the window. */
export const txFailedAtom = atom((get) => {
  const { state, publish } = get(txIndicatorAtom);
  return state === 'failed' || Boolean(publish?.failed);
});

/** Whether two indicators show the same. */
export function sameTxIndicator(a: TxIndicator, b: TxIndicator): boolean {
  return (
    a.state === b.state &&
    a.pending === b.pending &&
    a.run?.startAt === b.run?.startAt &&
    a.run?.endAt === b.run?.endAt &&
    a.run?.interval === b.run?.interval &&
    a.publish?.failed === b.publish?.failed &&
    a.publish?.fraction === b.publish?.fraction
  );
}
