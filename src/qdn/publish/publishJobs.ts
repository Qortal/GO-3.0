/**
 * GO's QDN publish window: the publishes Q-Apps ask GO for, and how far each
 * has got.
 *
 * A Q-App that publishes a big file usually covers itself with its own
 * progress window (qapp-core's "Publishing Status", Q-Share's list) until the
 * upload is done, which can take many minutes. Once a publish is big or slow,
 * GO takes it over: the frame helper (utils/qappPublishUi.ts) hides the app's
 * own window and GO opens its ongoing transactions window in its place, with
 * the publish at the top (TaskManager/PublishJobs.tsx). Closed, the files go
 * on while the app is used, and the ring around the account picture shows how
 * far they are. When some of it failed, the window offers to try that again,
 * and the app waits meanwhile.
 * The app's window is handed back when the publish ends, if the app still
 * shows it.
 *
 * Only Q-App publishes are listed (an appInfo with a tab); GO's own screens
 * show their own progress.
 */
import { executeEvent } from '../../utils/events';
import type { PublishProgress } from './publishProgress';

/** From this size on GO takes a publish over at once. */
const PUBLISH_WINDOW_MIN_BYTES = 5 * 1024 * 1024;
/** A smaller publish is taken over once it has been going this long. */
export const PUBLISH_WINDOW_SLOW_MS = 8_000;
/** How long GO waits to hear whether the app's own window was hidden. */
export const APP_WINDOW_ANSWER_MS = 400;
/** A publish that went through is listed this long, then leaves. */
export const PUBLISHED_LINGER_MS = 2_400;
/**
 * ...and this long in the open window, which covers the app: the app's own
 * window would have closed at once.
 */
export const PUBLISHED_LINGER_EXPANDED_MS = 1_200;
/** How long a publish that failed waits for "Try again". */
export const TRY_AGAIN_OFFER_MS = 30 * 60_000;
/**
 * How long an app waits for a publish: an hour, but qapp-core gives a publish
 * of several resources 20 minutes for each. GO stops waiting and offering
 * well before that: later, the app may have started the same publish over.
 */
const APP_WAITS_MS = 60 * 60_000;
const APP_WAITS_PER_RESOURCE_MS = 20 * 60_000;
export const appWaitsMs = (asked: 'one' | 'several', count: number): number => {
  const several = Math.max(1, count) * APP_WAITS_PER_RESOURCE_MS;
  return asked === 'several' && several < APP_WAITS_MS
    ? several - 5 * 60_000
    : APP_WAITS_MS - 10 * 60_000;
};
/** Speed is measured over the last this-many milliseconds. */
const SPEED_WINDOW_MS = 30_000;
/** ...and only once the samples span at least this long. */
const SPEED_MIN_SPAN_MS = 2_500;
/** Finished publishes kept at most (the window lists them until dismissed). */
const MAX_JOBS = 12;

/** GO → the Q-App frame (via AppViewer): hide or hand back its own window. */
export const QDN_PUBLISH_APP_WINDOW_EVENT = 'qdnPublishAppWindow';
type AppWindowCommand = 'hide' | 'release';
export type AppWindowCommandDetail = {
  tabId: string;
  jobId: string;
  command: AppWindowCommand;
};

type PublishRowState =
  | 'waiting'
  | 'preparing'
  | 'uploading'
  | 'processing'
  | 'published'
  | 'failed'
  | 'cancelled';

/** One resource of a publish. */
export type PublishRow = {
  service: string;
  /** File name, title or identifier: what the person would recognise. */
  label: string;
  /** 0 when GO cannot tell. */
  bytes: number;
  sentChunks: number;
  totalChunks: number;
  state: PublishRowState;
  /** A part or a node call got no answer and is about to be tried again. */
  retrying: boolean;
  /** The node takes no more from this account until the next block. */
  waitingForBlock: boolean;
  error: string | null;
  /**
   * The node refused it for want of its API key: the window offers node
   * settings.
   */
  needsNodeKey: boolean;
};

export type PublishJobOutcome =
  | 'running'
  | 'published'
  /** Some resources went through, some did not. */
  | 'partial'
  | 'failed'
  | 'cancelled';

/** What the frame helper did with the app's own window. */
type AppWindowState = 'unknown' | 'hidden' | 'none';

export type PublishJob = {
  id: string;
  tabId: string;
  appName: string;
  appService: string | null;
  rows: PublishRow[];
  startedAt: number;
  finishedAt: number | null;
  outcome: PublishJobOutcome;
  /** GO's window took it over; small quick publishes never are. */
  shown: boolean;
  appWindow: AppWindowState;
  /** Bytes a second over the last half minute, or null until known. */
  speed: number | null;
  /** Some of it failed, and the app waits: it can be tried again here. */
  canTryAgain: boolean;
  /** The app should have its answer by then. */
  answerBy: number;
  /** The app's tab was closed: nobody waits for an answer any more. */
  appGone: boolean;
};

/** closed: nothing to show; minimized: shown by the ring alone. */
export type PublishWindowView = 'closed' | 'expanded' | 'minimized';

type PublishWindowSnapshot = {
  jobs: PublishJob[];
  view: PublishWindowView;
};

export type PublishRowInput = {
  service: string;
  label: string;
  bytes: number;
};

let jobs: PublishJob[] = [];
let view: PublishWindowView = 'closed';
let snapshot: PublishWindowSnapshot = { jobs, view };
let seq = 0;
/** When the person last opened, minimized or dismissed the window. */
let lastUserToggle = 0;
const listeners = new Set<() => void>();
const timers = new Map<string, ReturnType<typeof setTimeout>[]>();
const decided = new Set<string>();
const speedSamples = new Map<string, { at: number; bytes: number }[]>();
/** The publishes that wait for "Try again", and what tells them the answer. */
const offers = new Map<string, (again: boolean) => void>();

function emit(): void {
  snapshot = { jobs, view };
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      /* one listener never stops the others */
    }
  }
}

export function subscribePublishWindow(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getPublishWindowSnapshot(): PublishWindowSnapshot {
  return snapshot;
}

/** The publishes the apps wait for, each with its tab. */
const openPublishes = new Map<string, string>();
/** Whether all of a tab's last publish went through. */
const lastPublishes = new Map<string, 'published' | 'unfinished'>();

/**
 * What the Q-App in this tab publishes: under way, all of the last one went
 * through, or some of it did not.
 */
export const tabPublishState = (
  tabId: string | undefined
): 'none' | 'running' | 'published' | 'unfinished' =>
  [...openPublishes.values()].includes(tabId ?? '')
    ? 'running'
    : (lastPublishes.get(tabId ?? '') ?? 'none');

/** The app was loaded again: how its last publish ended no longer matters. */
export const forgetTabPublishes = (tabId: string | undefined): void => {
  lastPublishes.delete(tabId ?? '');
};

const findJob = (jobId: string) => jobs.find((job) => job.id === jobId);

function patchJob(
  jobId: string,
  patch: (job: PublishJob) => Partial<PublishJob> | null
): PublishJob | null {
  let next: PublishJob | null = null;
  jobs = jobs.map((job) => {
    if (job.id !== jobId) return job;
    const change = patch(job);
    if (!change) return job;
    next = { ...job, ...change };
    return next;
  });
  return next;
}

function addTimer(jobId: string, timer: ReturnType<typeof setTimeout>): void {
  const list = timers.get(jobId) ?? [];
  list.push(timer);
  timers.set(jobId, list);
}

function clearTimers(jobId: string): void {
  for (const timer of timers.get(jobId) ?? []) clearTimeout(timer);
  timers.delete(jobId);
}

function forgetJob(jobId: string): void {
  clearTimers(jobId);
  decided.delete(jobId);
  speedSamples.delete(jobId);
}

/** Bytes of a row already on the node. */
function rowSentBytes(row: PublishRow): number {
  if (
    row.state === 'processing' ||
    row.state === 'published' ||
    (row.totalChunks > 0 && row.sentChunks >= row.totalChunks)
  ) {
    return row.bytes;
  }
  if (row.state !== 'uploading' || row.totalChunks <= 0) return 0;
  return Math.min(
    row.bytes,
    Math.round((row.bytes * row.sentChunks) / row.totalChunks)
  );
}

/** How much of a publish is on the node: bytes when known, else rows. */
export function publishJobProgress(job: PublishJob): {
  sentBytes: number;
  totalBytes: number;
  /** 0-1. */
  fraction: number;
} {
  const totalBytes = job.rows.reduce((sum, row) => sum + row.bytes, 0);
  const sentBytes = job.rows.reduce((sum, row) => sum + rowSentBytes(row), 0);
  if (totalBytes > 0) {
    return { sentBytes, totalBytes, fraction: sentBytes / totalBytes };
  }
  const settled = job.rows.filter(
    (row) => row.state === 'processing' || isRowFinal(row)
  ).length;
  return {
    sentBytes,
    totalBytes,
    fraction: job.rows.length ? settled / job.rows.length : 0,
  };
}

export const isRowFinal = (row: PublishRow): boolean =>
  row.state === 'published' ||
  row.state === 'failed' ||
  row.state === 'cancelled';

/**
 * Seconds left at the current speed, or null when there is no fair guess
 * (no speed yet, or every part is up and the node is processing).
 */
export function publishJobSecondsLeft(job: PublishJob): number | null {
  if (job.outcome !== 'running' || !job.speed || job.speed <= 0) return null;
  const { sentBytes, totalBytes } = publishJobProgress(job);
  const left = totalBytes - sentBytes;
  if (left <= 0) return null;
  return left / job.speed;
}

function sampleSpeed(jobId: string, now: number): number | null {
  const job = findJob(jobId);
  if (!job) return null;
  const { sentBytes } = publishJobProgress(job);
  const samples = speedSamples.get(jobId) ?? [];
  const last = samples[samples.length - 1];
  if (!last || last.bytes !== sentBytes)
    samples.push({ at: now, bytes: sentBytes });
  while (samples.length > 2 && now - samples[0].at > SPEED_WINDOW_MS) {
    samples.shift();
  }
  speedSamples.set(jobId, samples);
  const first = samples[0];
  const newest = samples[samples.length - 1];
  const span = newest.at - first.at;
  if (samples.length < 2 || span < SPEED_MIN_SPAN_MS) return job.speed;
  const speed = (newest.bytes - first.bytes) / (span / 1000);
  return speed > 0 ? speed : job.speed;
}

function computeOutcome(
  rows: PublishRow[],
  aborted: boolean
): PublishJobOutcome {
  if (aborted) return 'cancelled';
  const published = rows.filter((row) => row.state === 'published').length;
  if (published === rows.length) return 'published';
  return published > 0 ? 'partial' : 'failed';
}

function trimJobs(): void {
  if (jobs.length <= MAX_JOBS) return;
  const removable = jobs.filter(
    (job) => job.outcome !== 'running' && !offers.has(job.id)
  );
  const drop = new Set(
    removable.slice(0, jobs.length - MAX_JOBS).map((job) => job.id)
  );
  for (const id of drop) forgetJob(id);
  jobs = jobs.filter((job) => !drop.has(job.id));
}

function shownJobs(): PublishJob[] {
  return jobs.filter((job) => job.shown);
}

/** Nothing left to show: the window goes. */
function closeIfEmpty(): void {
  if (shownJobs().length === 0) view = 'closed';
}

/**
 * GO's window takes the publish over: the app is asked to hide its own
 * window, and GO opens its window in that place if it did. The ring is
 * enough if the app showed nothing GO could hide.
 */
function takeOver(jobId: string): void {
  const job = findJob(jobId);
  if (!job || job.shown || job.outcome !== 'running') return;
  patchJob(jobId, () => ({ shown: true }));
  emit();
  executeEvent(QDN_PUBLISH_APP_WINDOW_EVENT, {
    tabId: job.tabId,
    jobId,
    command: 'hide',
  } satisfies AppWindowCommandDetail);
  addTimer(
    jobId,
    setTimeout(() => decideView(jobId), APP_WINDOW_ANSWER_MS)
  );
}

function decideView(jobId: string): void {
  const job = findJob(jobId);
  if (!job || !job.shown || decided.has(jobId)) return;
  decided.add(jobId);
  // The person has just approved this publish, so its window opens where the
  // app's own one was; with nothing hidden the app is usable as it is, and
  // the ring is enough.
  if (job.appWindow === 'hidden') view = 'expanded';
  else if (view === 'closed') view = 'minimized';
  emit();
}

/**
 * Starts listing a Q-App publish (after the person approved it). Small ones
 * stay off screen unless they turn out slow.
 */
export function beginPublishJob(
  input: {
    tabId: string;
    appName: string;
    appService?: string | null;
    rows: PublishRowInput[];
    answerBy?: number;
  },
  now = Date.now()
): string {
  seq += 1;
  const id = `publish-${now.toString(36)}-${seq}`;
  const job: PublishJob = {
    id,
    tabId: input.tabId,
    appName: input.appName,
    appService: input.appService ?? null,
    rows: input.rows.map((row) => ({
      service: row.service,
      label: row.label,
      bytes: Math.max(0, Number(row.bytes) || 0),
      sentChunks: 0,
      totalChunks: 0,
      state: 'waiting',
      retrying: false,
      waitingForBlock: false,
      error: null,
      needsNodeKey: false,
    })),
    startedAt: now,
    finishedAt: null,
    outcome: 'running',
    shown: false,
    appWindow: 'unknown',
    speed: null,
    canTryAgain: false,
    answerBy: input.answerBy ?? now + appWaitsMs('one', 1),
    appGone: false,
  };
  jobs = [...jobs, job];
  openPublishes.set(id, input.tabId);
  trimJobs();
  emit();
  const totalBytes = job.rows.reduce((sum, row) => sum + row.bytes, 0);
  if (totalBytes >= PUBLISH_WINDOW_MIN_BYTES) {
    takeOver(id);
  } else {
    addTimer(
      id,
      setTimeout(() => takeOver(id), PUBLISH_WINDOW_SLOW_MS)
    );
  }
  return id;
}

function patchRow(
  jobId: string,
  index: number,
  patch: (row: PublishRow) => Partial<PublishRow> | null
): boolean {
  let changed = false;
  patchJob(jobId, (job) => {
    const row = job.rows[index];
    if (!row || isRowFinal(row)) return null;
    const change = patch(row);
    if (!change) return null;
    changed = true;
    const rows = job.rows.slice();
    rows[index] = { ...row, ...change };
    return { rows };
  });
  return changed;
}

/** GO has started on resource `index` (reading or encrypting it first). */
export function notePublishRowStarted(jobId: string, index: number): void {
  const changed = patchJob(jobId, (job) =>
    job.rows[index]?.state !== 'waiting'
      ? null
      : {
          rows: job.rows.map((row, at) =>
            at === index
              ? {
                  ...row,
                  state: 'preparing' as const,
                  retrying: false,
                  error: null,
                  needsNodeKey: false,
                }
              : // The wait before a new try is over for the others too.
                row.state === 'waiting' && row.retrying
                ? { ...row, retrying: false }
                : row
          ),
        }
  );
  if (changed) emit();
}

/** The file's size, once GO has it (a stashed file is resolved late). */
export function notePublishRowBytes(
  jobId: string,
  index: number,
  bytes: number
): void {
  const value = Math.max(0, Number(bytes) || 0);
  if (
    patchRow(jobId, index, (row) =>
      row.bytes === value ? null : { bytes: value }
    )
  ) {
    emit();
    const job = findJob(jobId);
    const totalBytes = job?.rows.reduce((sum, row) => sum + row.bytes, 0) ?? 0;
    if (job && !job.shown && totalBytes >= PUBLISH_WINDOW_MIN_BYTES) {
      takeOver(jobId);
    }
  }
}

export function notePublishProgress(
  jobId: string,
  index: number,
  progress: PublishProgress,
  now = Date.now()
): void {
  const changed = patchRow(jobId, index, (row) => {
    switch (progress.stage) {
      case 'uploading':
        return {
          state: 'uploading',
          sentChunks: Math.max(0, progress.sentChunks),
          totalChunks: Math.max(0, progress.totalChunks),
          retrying: false,
          waitingForBlock: false,
        };
      case 'processing':
        return {
          state: 'processing',
          sentChunks: Math.max(row.totalChunks, 1),
          totalChunks: Math.max(row.totalChunks, 1),
          retrying: false,
          waitingForBlock: false,
        };
      case 'waiting-for-block':
        // All of it is on the node by then.
        return row.waitingForBlock && !row.retrying
          ? null
          : { state: 'processing', retrying: false, waitingForBlock: true };
      case 'retrying':
        return row.retrying ? null : { retrying: true };
      case 'published':
        return {
          state: 'published',
          retrying: false,
          waitingForBlock: false,
        };
      default:
        return null;
    }
  });
  if (!changed) return;
  const speed = sampleSpeed(jobId, now);
  patchJob(jobId, (job) => (job.speed === speed ? null : { speed }));
  emit();
}

export function notePublishRowPublished(jobId: string, index: number): void {
  if (
    patchRow(jobId, index, () => ({
      state: 'published',
      retrying: false,
      waitingForBlock: false,
    }))
  ) {
    emit();
  }
}

export function notePublishRowFailed(
  jobId: string,
  index: number,
  reason: string,
  options: { needsNodeKey?: boolean } = {}
): void {
  const needsNodeKey = options.needsNodeKey === true;
  if (
    patchRow(jobId, index, () => ({
      state: 'failed',
      retrying: false,
      waitingForBlock: false,
      error: reason ? String(reason).slice(0, 300) : null,
      needsNodeKey,
    }))
  ) {
    emit();
    // Only the person can fix this, in node settings: GO shows it however
    // small and quick the publish was.
    if (needsNodeKey) takeOver(jobId);
  }
}

/**
 * These failed and are tried again: they start over. Each keeps what went
 * wrong until its turn comes: if it never does, the window still says why.
 */
export function notePublishRowsTriedAgain(
  jobId: string,
  indexes: number[]
): void {
  const changed = patchJob(jobId, (job) => ({
    rows: job.rows.map((row, index) =>
      indexes.includes(index) && row.state === 'failed'
        ? {
            ...row,
            state: 'waiting' as const,
            sentChunks: 0,
            totalChunks: 0,
            retrying: true,
          }
        : row
    ),
  }));
  if (changed) emit();
}

/** Where a publish that ended shows, if it did not show anywhere yet. */
function showEnded(job: PublishJob): void {
  if (decided.has(job.id)) return;
  decided.add(job.id);
  // A publish that needs the node's API key opens, with the way to node
  // settings in view.
  if (job.appWindow === 'hidden' || job.rows.some((row) => row.needsNodeKey)) {
    view = 'expanded';
  } else if (view === 'closed') view = 'minimized';
}

/**
 * Some of the publish failed: GO's window offers to try that again. True once
 * the person does; false when they leave it at that, close the app's tab,
 * after half an hour, or at once for a publish GO does not show (its app
 * shows the failure itself).
 * finishPublishJob ends the publish after a false.
 */
export function offerToTryAgain(
  jobId: string,
  now = Date.now()
): Promise<boolean> {
  const job = findJob(jobId);
  const offerMs = job ? Math.min(TRY_AGAIN_OFFER_MS, job.answerBy - now) : 0;
  if (
    !job ||
    !job.shown ||
    job.appGone ||
    job.outcome !== 'running' ||
    offerMs <= 0
  ) {
    return Promise.resolve(false);
  }
  clearTimers(jobId);
  patchJob(jobId, () => ({
    outcome: computeOutcome(job.rows, false),
    finishedAt: now,
    speed: null,
    canTryAgain: true,
  }));
  showEnded(job);
  const answer = new Promise<boolean>((resolve) => {
    offers.set(jobId, resolve);
  });
  addTimer(
    jobId,
    setTimeout(() => answerOffer(jobId, false), offerMs)
  );
  emit();
  return answer;
}

function answerOffer(jobId: string, again: boolean): void {
  const resolve = offers.get(jobId);
  if (!resolve) return;
  offers.delete(jobId);
  clearTimers(jobId);
  speedSamples.delete(jobId);
  // Running again either way: with a "no", finishPublishJob ends it, and it
  // is still the same failure.
  patchJob(jobId, (job) => ({
    outcome: 'running',
    finishedAt: again ? null : job.finishedAt,
    canTryAgain: false,
  }));
  resolve(again);
}

/** The window's "Try again": the publish, or every one that waits, goes on. */
export function tryPublishesAgain(only?: string): void {
  lastUserToggle = Date.now();
  for (const jobId of only ? [only] : [...offers.keys()]) {
    answerOffer(jobId, true);
  }
  emit();
}

const handBackAppWindow = (job: PublishJob) =>
  executeEvent(QDN_PUBLISH_APP_WINDOW_EVENT, {
    tabId: job.tabId,
    jobId: job.id,
    command: 'release',
  } satisfies AppWindowCommandDetail);

/**
 * The publish is over. A row nobody settled counts as failed (or cancelled
 * when the publish was stopped). A shown publish hands the app its own window
 * back; one that went through leaves the screen after a moment, one that did
 * not stays until dismissed.
 */
export function finishPublishJob(
  jobId: string,
  options: { aborted?: boolean } = {},
  now = Date.now()
): void {
  const job = findJob(jobId);
  const tabId = openPublishes.get(jobId);
  if (tabId !== undefined) {
    openPublishes.delete(jobId);
    lastPublishes.set(tabId, 'unfinished');
  }
  if (!job || job.outcome !== 'running') return;
  clearTimers(jobId);
  const aborted = options.aborted === true;
  const rows = job.rows.map((row) =>
    isRowFinal(row)
      ? row
      : {
          ...row,
          state: (aborted ? 'cancelled' : 'failed') as PublishRowState,
          retrying: false,
          waitingForBlock: false,
        }
  );
  const outcome = computeOutcome(rows, aborted);
  if (outcome === 'published') lastPublishes.set(job.tabId, 'published');
  if (!job.shown) {
    forgetJob(jobId);
    jobs = jobs.filter((item) => item.id !== jobId);
    emit();
    return;
  }
  patchJob(jobId, () => ({
    rows,
    outcome,
    finishedAt: job.finishedAt ?? now,
    speed: null,
  }));
  handBackAppWindow(job);
  showEnded({ ...job, rows });
  if (outcome === 'published') {
    addTimer(
      jobId,
      setTimeout(
        () => {
          forgetJob(jobId);
          jobs = jobs.filter((item) => item.id !== jobId);
          closeIfEmpty();
          emit();
        },
        view === 'expanded' ? PUBLISHED_LINGER_EXPANDED_MS : PUBLISHED_LINGER_MS
      )
    );
  }
  emit();
}

/**
 * The frame helper's answer to "hide": was there a window to hide? A window
 * the app drew late is hidden late; GO's window then still opens in its
 * place, unless the person has already opened or closed it themselves.
 */
export function noteAppWindow(
  jobId: string,
  state: 'hidden' | 'none',
  tabId?: string
): void {
  const job = findJob(jobId);
  // A frame answers for its own tab's publishes only.
  if (!job || job.appWindow === state) return;
  if (tabId !== undefined && job.tabId !== tabId) return;
  patchJob(jobId, () => ({ appWindow: state }));
  // One that can be tried again is not over either: its app still waits.
  if (job.outcome !== 'running' && !job.canTryAgain) {
    emit();
    return;
  }
  if (!decided.has(jobId)) {
    decideView(jobId);
    return;
  }
  if (
    state === 'hidden' &&
    view !== 'expanded' &&
    lastUserToggle < job.startedAt
  ) {
    view = 'expanded';
  }
  emit();
}

export function expandPublishWindow(): void {
  lastUserToggle = Date.now();
  if (view === 'expanded' || shownJobs().length === 0) return;
  view = 'expanded';
  emit();
}

export function minimizePublishWindow(): void {
  lastUserToggle = Date.now();
  if (view === 'minimized' || shownJobs().length === 0) return;
  view = 'minimized';
  emit();
}

/**
 * The person is done with a publish that ended. An app that still waits gets
 * its answer, and its own window back.
 */
export function dismissPublish(jobId: string): void {
  lastUserToggle = Date.now();
  const job = findJob(jobId);
  if (!job || job.outcome === 'running') return;
  jobs = jobs.filter((item) => item.id !== jobId);
  if (offers.has(jobId)) {
    handBackAppWindow(job);
    answerOffer(jobId, false);
  }
  forgetJob(jobId);
  closeIfEmpty();
  emit();
}

/**
 * The app's tab is gone, and its request with it. A publish under way goes
 * on, but nothing is offered for an app that no longer waits.
 */
export function noteAppGone(tabId: string): void {
  const left = jobs.filter((job) => job.tabId === tabId && !job.appGone);
  if (!left.length) return;
  for (const job of left) {
    patchJob(job.id, () => ({ appGone: true }));
    answerOffer(job.id, false);
  }
  emit();
}

/**
 * The account signs out, or another one is there: none of its publishes are
 * listed any more, and no app of it gets to try again.
 */
export function forgetPublishes(): void {
  // Its apps are loaded again, so nothing of theirs holds a tab back; a
  // publish that ends only now writes nothing down either.
  openPublishes.clear();
  lastPublishes.clear();
  if (!jobs.length) return;
  const left = jobs;
  const waiting = [...offers.values()];
  offers.clear();
  for (const job of left) forgetJob(job.id);
  jobs = [];
  view = 'closed';
  for (const job of left) if (job.shown) handBackAppWindow(job);
  for (const answer of waiting) answer(false);
  emit();
}

/** Tests only. */
export function resetPublishWindowForTests(): void {
  for (const id of [...timers.keys()]) clearTimers(id);
  decided.clear();
  speedSamples.clear();
  offers.clear();
  openPublishes.clear();
  lastPublishes.clear();
  lastUserToggle = 0;
  jobs = [];
  view = 'closed';
  snapshot = { jobs, view };
  listeners.clear();
}
