import { useEffect, useRef } from 'react';
import { ANDROID_BACK_EVENT } from '../bridge/capacitorBridge';

/**
 * Centralized Android hardware-back dispatcher.
 *
 * The Capacitor bridge dispatches a cancelable `ANDROID_BACK_EVENT` on every
 * hardware back press and minimizes the app only if nobody consumes it. Raw
 * `addEventListener` listeners fire in registration order with no notion of
 * priority, which is fragile when several overlays are mounted at once
 * (settings dialog over a chat detail over the tab shell, etc.).
 *
 * This module layers a small priority registry on top of that event: handlers
 * registered with a higher priority run first, and the first handler that
 * returns `true` consumes the press (preventing the default minimize). Handlers
 * registered later at the same priority run before earlier ones, so the most
 * recently mounted overlay wins ties — which matches user expectation.
 */

/** Return `true` to consume the back press and stop propagation. */
type AndroidBackHandler = () => boolean;

interface BackEntry {
  handler: AndroidBackHandler;
  priority: number;
  seq: number;
}

const entries: BackEntry[] = [];
let seqCounter = 0;
let listening = false;
/** Run at the start of every press, before the handlers are picked. */
const beforeDispatch = new Set<() => void>();

function listen(): void {
  if (!listening && typeof window !== 'undefined') {
    window.addEventListener(ANDROID_BACK_EVENT, dispatch);
    listening = true;
  }
}

/** Conventional priority bands so call sites stay readable. */
export const BACK_PRIORITY = {
  /** Active call / full-screen media surfaces. */
  call: 100,
  /** Modal dialogs (settings, request prompts). */
  dialog: 80,
  /** Slide-in overlays (drawers, minting). */
  overlay: 70,
  /**
   * Screens stacked on an open conversation (the phone member list). Below
   * `overlay` so a drawer opened from the sheet closes before the sheet.
   */
  sheet: 60,
  /** In-section detail views (open chat thread, forum thread). */
  detail: 40,
  /** Section-level toggles (groups <-> DMs). */
  section: 30,
  /** Top-level view mode (return to Home). */
  root: 10,
} as const;

/** Runs the handlers below `belowPriority`, highest first; true if one took it. */
function runHandlers(belowPriority = Infinity): boolean {
  const ordered = entries
    .filter((entry) => entry.priority < belowPriority)
    .sort((a, b) => b.priority - a.priority || b.seq - a.seq);
  for (const entry of ordered) {
    let consumed = false;
    try {
      consumed = entry.handler();
    } catch {
      consumed = false;
    }
    if (consumed) return true;
  }
  return false;
}

function dispatch(ev: Event): void {
  // Work still on its way that the press must see done goes first, so the
  // handlers picked below are those of where it went.
  for (const before of [...beforeDispatch]) {
    try {
      before();
    } catch {
      // The press goes on regardless.
    }
  }
  if (
    runHandlers() &&
    typeof (ev as CustomEvent).preventDefault === 'function'
  ) {
    ev.preventDefault();
  }
}

/**
 * Finishes a back press that a handler took but then decided not to use (it
 * asked something first, such as a Q-App, and the answer was "not mine"):
 * the handlers below `belowPriority` get it, and if none takes it GO goes to
 * the background, as for any back press nobody takes.
 */
export function continueAndroidBack(belowPriority: number): void {
  if (runHandlers(belowPriority)) return;
  void import('@capacitor/app')
    .then(({ App }) => App.minimizeApp())
    .catch(() => {
      // minimizeApp is Android-only; ignore elsewhere.
    });
}

/**
 * Register a back handler. Returns an unregister function. Most callers should
 * prefer the {@link useAndroidBack} hook.
 */
export function registerAndroidBackHandler(
  handler: AndroidBackHandler,
  priority: number = BACK_PRIORITY.root
): () => void {
  const entry: BackEntry = { handler, priority, seq: seqCounter++ };
  entries.push(entry);
  listen();
  return () => {
    const idx = entries.indexOf(entry);
    if (idx >= 0) entries.splice(idx, 1);
  };
}

/**
 * Run `before` at the start of every back press, before any handler is
 * picked: for a change still on its way that the press must act on (a round
 * button's section switch waiting for its frame, see tabTapSwitch). It may
 * render synchronously (flushSync); handlers it registers or removes count
 * for this press. Returns an unregister function.
 */
export function registerBeforeAndroidBack(before: () => void): () => void {
  beforeDispatch.add(before);
  listen();
  return () => {
    beforeDispatch.delete(before);
  };
}

/**
 * React hook to participate in the Android back stack. The handler is kept in a
 * ref so it always sees fresh state without re-registering on every render.
 *
 * @param handler returns `true` to consume the press.
 * @param options.priority one of {@link BACK_PRIORITY} (default: root).
 * @param options.enabled when false the handler is not registered.
 */
export function useAndroidBack(
  handler: AndroidBackHandler,
  options?: { priority?: number; enabled?: boolean }
): void {
  const priority = options?.priority ?? BACK_PRIORITY.root;
  const enabled = options?.enabled ?? true;
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!enabled) return;
    return registerAndroidBackHandler(() => handlerRef.current(), priority);
  }, [enabled, priority]);
}
