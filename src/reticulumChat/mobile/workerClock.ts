/**
 * GO's time inside the chat engine (see src/utils/goClock.ts for the page).
 * new Date() is corrected as well: SQLite's 'now' reads it.
 */
let offsetMs = 0;
let lastRev = -1;

/** Before the engine is imported: it keeps references to Date.now. */
export function installWorkerClock(startOffsetMs: number): void {
  offsetMs = startOffsetMs;
  const phoneNow = Date.now.bind(Date);
  const now = (): number => phoneNow() - offsetMs;
  Date.now = now;
  globalThis.Date = new Proxy(Date, {
    construct: (target, args, newTarget) =>
      Reflect.construct(target, args.length > 0 ? args : [now()], newTarget),
  });
}

/** A later correction; an older one that arrives after it is dropped. */
export function setWorkerClock(nextOffsetMs: number, rev: number): void {
  if (rev < lastRev) return;
  lastRev = rev;
  offsetMs = nextOffsetMs;
}
