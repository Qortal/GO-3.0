/**
 * GO's time, page side.
 *
 * Chat, calls, presence and transactions carry the sender's time, and others
 * refuse them when it is off by more than half a minute or so. A phone whose
 * clock was set by hand (instead of its time zone) is off by hours. GO takes
 * the time from the node then: Android keeps the reading and decides whether
 * to correct (GoClock), and the page, the chat engine and the Reticulum
 * bridge all use its number.
 *
 * public/go-clock.js wraps Date.now(); this module sets the correction.
 * Importing it changes nothing: only startGoClock() (main.tsx) does.
 */
import type {
  GoClockReading,
  GoClockState,
  QortalBackgroundPlugin,
} from '../plugins/QortalBackground';

declare global {
  interface Window {
    /** Set by public/go-clock.js, in the Android app only. */
    __goClock?: { phoneNow: () => number; setOffset: (ms: number) => void };
  }
}

/**
 * GO's time moving by this much is a step: what runs on the old time has to
 * start again. Smaller differences fit every limit GO's messages have.
 */
export const GO_CLOCK_STEP_MS = 3_000;
/** The chat engine and the bridge wait no longer than this for the time. */
const READY_LIMIT_MS = 6_000;
const REMEASURE_AFTER_MS = 12 * 60 * 60_000;
/** After a measurement that settled nothing; the last pause repeats. */
const RETRY_PAUSES_MS = [15_000, 60_000, 5 * 60_000, 15 * 60_000];

/** `stepMs`: how far GO's own time moved; 0 when it runs on evenly. */
type GoClockListener = (stepMs: number) => void;

let state: GoClockState | null = null;
const listeners = new Set<GoClockListener>();

/** The phone's own clock, whatever correction is in use. */
export const rawNow = (): number =>
  window.__goClock ? window.__goClock.phoneNow() : Date.now();

/** What Android last said; null before that, and off GO. */
export const getClockState = (): GoClockState | null => state;

/** Called after each change of the correction or the reading. */
export function subscribeGoClock(listener: GoClockListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function tellListeners(stepMs: number): void {
  for (const listener of [...listeners]) {
    try {
      listener(stepMs);
    } catch (err) {
      console.warn('[Clock] listener failed', err);
    }
  }
}

// ── Calls ──────────────────────────────────────────────────────────────────
// A step in a call would break it: no reading is handed over meanwhile, and a
// step Android made by itself reaches the listeners when the call is over.

let calls = 0;
let heldStepMs = 0;
const callsOverWaiters = new Set<() => void>();

/** While a call rings or runs. Returns the release. */
export function holdGoClock(): () => void {
  let held = true;
  calls += 1;
  return () => {
    if (!held) return;
    held = false;
    calls -= 1;
    if (calls > 0) return;
    const stepMs = heldStepMs;
    heldStepMs = 0;
    if (stepMs !== 0) tellListeners(stepMs);
    for (const resolve of callsOverWaiters) resolve();
    callsOverWaiters.clear();
  };
}

const callsOver = (): Promise<void> =>
  calls === 0
    ? Promise.resolve()
    : new Promise((resolve) => callsOverWaiters.add(resolve));

// ── Android's answer ───────────────────────────────────────────────────────

const isStep = (ms: number): boolean => Math.abs(ms) >= GO_CLOCK_STEP_MS;

function adopt(next: GoClockState, stepMs: number): void {
  if (state && next.rev < state.rev) return;
  const moved =
    next.rev !== state?.rev || next.offsetMs !== state.offsetMs || stepMs !== 0;
  state = next;
  window.__goClock?.setOffset(next.offsetMs);
  if (!moved) return;
  if (calls > 0 && isStep(stepMs)) {
    heldStepMs += stepMs;
    tellListeners(0);
  } else {
    tellListeners(stepMs);
  }
}

/** The phone's clock may be off and GO does not correct it (yet). */
const isUnsettled = (clock: GoClockState): boolean =>
  clock.measuredOffsetMs === null ||
  (clock.offsetMs === 0 && isStep(clock.measuredOffsetMs));

// ── Ready ──────────────────────────────────────────────────────────────────

let ready: Promise<void> = Promise.resolve();
let markReady = (): void => {};

/**
 * GO's time is as right as it gets at start: at once when Android sets the
 * clock by itself or has a reading of this start of the phone, else after the
 * first one, and after 6 s at the latest. At once off GO.
 */
export const clockReady = (): Promise<void> => ready;

// ── Measuring ──────────────────────────────────────────────────────────────

type MeasureClock = () => Promise<GoClockReading | null>;

let measureClock: MeasureClock | null = null;
let clockPlugin: QortalBackgroundPlugin | null = null;
let nodeUrl = '';
let measuring = false;
let measureAgain = false;
let failures = 0;
let retryTimer: number | undefined;
/** By the phone's clock; null until there is a reading of this run. */
let lastReadingAt: number | null = null;

/** Measures and hands the reading to Android. False when that did not work. */
async function takeReading(): Promise<boolean> {
  // Refused when the phone's clock was set meanwhile: once more, by the new
  // clock.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { rev } = state;
    const reading = await measureClock();
    if (!reading) return false;
    await callsOver();
    const { accepted, ...next } = await clockPlugin.setClockReading({
      ...reading,
      rev,
    });
    adopt(next, accepted ? state.offsetMs - next.offsetMs : 0);
    if (accepted) return true;
  }
  return false;
}

/** One at a time; asked for again meanwhile, it runs once more afterwards. */
async function measure(): Promise<void> {
  // Before the node is known, a public one would be asked instead.
  if (!state || !nodeUrl) return;
  if (measuring) {
    measureAgain = true;
    return;
  }
  measuring = true;
  window.clearTimeout(retryTimer);
  const done = await takeReading().catch(() => false);
  measuring = false;
  if (done) {
    lastReadingAt = rawNow();
    markReady();
  }
  if (measureAgain) {
    measureAgain = false;
    void measure();
    return;
  }
  if (done && !isUnsettled(state)) {
    failures = 0;
    return;
  }
  retryTimer = window.setTimeout(
    measure,
    RETRY_PAUSES_MS[Math.min(failures, RETRY_PAUSES_MS.length - 1)]
  );
  failures += 1;
}

/** The address of the node in use: known at start, or changed by the user. */
export function setGoClockNode(url: string): void {
  if (url === nodeUrl) return;
  nodeUrl = url;
  failures = 0;
  void measure();
}

async function onFront(): Promise<void> {
  if (document.hidden) return;
  // An event sent while the page was frozen may be lost.
  adopt(await clockPlugin.getClock(), 0);
  if (
    isUnsettled(state) ||
    lastReadingAt === null ||
    Math.abs(rawNow() - lastReadingAt) >= REMEASURE_AFTER_MS
  ) {
    void measure();
  }
}

/** Once, from main.tsx. Does nothing off GO. */
export async function startGoClock(measurement: MeasureClock): Promise<void> {
  if (!window.__goClock || measureClock) return;
  measureClock = measurement;
  ready = new Promise((resolve) => {
    markReady = resolve;
  });
  window.setTimeout(markReady, Math.max(0, READY_LIMIT_MS - performance.now()));
  try {
    // Loaded here so that rawNow() brings no plugin into the modules using it.
    const { QortalBackground } = await import('../plugins/QortalBackground');
    clockPlugin = QortalBackground;
    await clockPlugin.addListener('clockChanged', ({ stepMs, ...next }) => {
      adopt(next, stepMs);
      if (!measuring && isUnsettled(state)) void measure();
    });
    adopt(await clockPlugin.getClock(), 0);
  } catch (err) {
    console.warn('[Clock] Android gave no time; the phone clock is used', err);
    markReady();
    return;
  }
  // A phone that sets its clock by itself is most likely right.
  if (state.measuredOffsetMs !== null || state.autoTime) markReady();
  document.addEventListener('visibilitychange', () => {
    onFront().catch(() => {});
  });
  void measure();
}
