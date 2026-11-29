import { type DependencyList, useEffect, useRef } from 'react';

/**
 * Runs `effect` on mount and whenever `key` changes, but not when an
 * <Activity> shows the component again: hiding one unmounts its effects and
 * showing it runs them all again, deps unchanged. The phone's Chat section is
 * parked in one, so a plain `[selectedGroup]` reset used to put the open chat
 * back in General (and drop the reply being written) on every return to it.
 * Refs survive the hiding, so the last key handled is still known.
 */
export function useEffectOnKeyChange(key: string, effect: () => void): void {
  const lastKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (lastKeyRef.current === key) return;
    lastKeyRef.current = key;
    effect();
  }, [key]);
}

const sameDeps = (left: DependencyList, right: DependencyList) =>
  left.length === right.length &&
  left.every((value, index) => Object.is(value, right[index]));

/**
 * Like useEffect, for one-shot work that depends only on `deps`: a lookup, a
 * load, a reset. Once a run with these deps has called `done`, an <Activity>
 * showing the component again does not run it again (the phone's Home and
 * Chat sections are parked in one, and every show ran all their loads anew).
 * A run the hiding cut short, its cleanup run before `done`, runs again on
 * show, and so does one that failed without calling `done`.
 *
 * Never for listeners or subscriptions: those must come back on every show.
 */
export function useEffectUntilDone(
  effect: (done: () => void) => void | (() => void),
  deps: DependencyList
): void {
  const doneDepsRef = useRef<DependencyList | null>(null);
  const runRef = useRef(0);
  useEffect(() => {
    if (doneDepsRef.current && sameDeps(doneDepsRef.current, deps)) return;
    doneDepsRef.current = null;
    const run = ++runRef.current;
    let cutShort = false;
    const cleanup = effect(() => {
      // Only the latest run, and not one whose cleanup already ran.
      if (!cutShort && runRef.current === run) doneDepsRef.current = deps;
    });
    return () => {
      cutShort = true;
      if (typeof cleanup === 'function') cleanup();
    };
  }, deps);
}
