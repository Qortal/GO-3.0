/**
 * "This phone's clock is wrong": a card in the bell panel, while the phone's
 * clock is far enough from the node's for messages, calls and payments to be
 * refused (see utils/nodeClock.ts).
 *
 * The clock is read a few seconds after start and again when GO comes to the
 * front: at once while the card is up, so it goes as soon as the clock has
 * been set right, otherwise every few hours. No timer runs in between. X or a
 * swipe closes the card until the next start.
 */
import { useSyncExternalStore } from 'react';
import {
  isClockWrong,
  readNodeClock,
  type NodeClockReading,
} from '../../utils/nodeClock';
import { isCapacitor } from '../../utils/platform';

export const CLOCK_READ_DELAY_MS = 12_000;
export const CLOCK_READ_AGAIN_MS = 3 * 60 * 60 * 1_000;

/** Phone minus node in ms while the card is up, else null. */
let offsetMs: number | null = null;
let closed = false;
let reading = false;
/** performance.now() of the last answer: not the clock that is in doubt. */
let readTick: number | null = null;
const listeners = new Set<() => void>();

const setOffset = (next: number | null) => {
  if (next === offsetMs) return;
  offsetMs = next;
  for (const listener of [...listeners]) listener();
};

const apply = (result: NodeClockReading | null) => {
  if (!result) return; // no answer: what was known stays
  readTick = performance.now();
  const wrong = isClockWrong(result);
  if (!wrong) closed = false; // right again: a later change is news
  setOffset(wrong && !closed ? result.offsetMs : null);
};

const readClock = async () => {
  if (reading) return;
  reading = true;
  try {
    apply(await readNodeClock());
  } finally {
    reading = false;
  }
};

/** Starts the checks (the app only, a no-op in a browser). */
export const startClockNoticeStore = (
  delayMs = CLOCK_READ_DELAY_MS
): (() => void) => {
  if (!isCapacitor()) return () => {};
  const timer = setTimeout(() => void readClock(), delayMs);
  const onVisible = () => {
    if (document.visibilityState !== 'visible') return;
    if (
      offsetMs !== null ||
      (readTick !== null && performance.now() - readTick >= CLOCK_READ_AGAIN_MS)
    ) {
      void readClock();
    }
  };
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisible);
  };
};

export const closeClockNotice = () => {
  closed = true;
  setOffset(null);
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const getOffset = () => offsetMs;

/** Phone minus node in ms while the card is up, else null. */
export const useClockNotice = (): number | null =>
  useSyncExternalStore(subscribe, getOffset, getOffset);

export const resetClockNoticeStoreForTests = () => {
  offsetMs = null;
  closed = false;
  reading = false;
  readTick = null;
  listeners.clear();
};
