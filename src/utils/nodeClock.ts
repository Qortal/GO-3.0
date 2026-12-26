/**
 * How far this phone's clock is from the node's.
 *
 * Every message, call and transaction carries the sender's time. Qortal Hubs
 * refuse calls and presence that are more than about half a minute off and
 * group messages from more than five minutes ahead, and a node refuses a
 * transaction dated more than 30 minutes ahead. With a wrong clock all of
 * that fails without a word, so GO compares the two (clockNoticeStore.ts,
 * Copy diagnostics).
 */
import { isPublicQortalNodeHost } from './foreignKeyEgress';
import { getBaseApiReact } from './globalApi';

export type NodeClockReading = {
  /** Phone minus node, ms: above 0 when the phone is ahead. */
  offsetMs: number;
  /** The node's time falls somewhere within this many ms either way. */
  uncertaintyMs: number;
  /** When it was read, by the phone's own clock. */
  readAt: number;
};

/** The strictest check on the other side (calls, presence): 30 s. */
export const CLOCK_WRONG_MS = 30_000;
const CLOCK_TIMEOUT_MS = 6_000;
const CLOCK_JUMP_MS = 2_000;
/** 2020; an answer before it is no time at all. */
const OLDEST_NODE_TIME_MS = 1_577_836_800_000;

let last: NodeClockReading | null = null;

/** The last reading of this run, for a report made while no node answers. */
export const getLastNodeClock = (): NodeClockReading | null => last;

export const isClockWrong = (
  reading: NodeClockReading | null | undefined
): boolean =>
  !!reading &&
  Math.abs(reading.offsetMs) - reading.uncertaintyMs > CLOCK_WRONG_MS;

const readTime = async (
  url: string,
  parse: (text: string) => unknown,
  signal: AbortSignal
): Promise<NodeClockReading | null> => {
  const startedAt = Date.now();
  const startedTick = performance.now();
  const res = await fetch(url, { cache: 'no-store', signal });
  const tripMs = performance.now() - startedTick;
  // The phone slept in between, or its clock was set: this says nothing.
  if (Math.abs(Date.now() - startedAt - tripMs) > CLOCK_JUMP_MS) return null;
  if (!res.ok) return null;
  const nodeTime = parse(await res.text());
  if (
    typeof nodeTime !== 'number' ||
    !Number.isFinite(nodeTime) ||
    nodeTime < OLDEST_NODE_TIME_MS
  ) {
    return null;
  }
  return {
    offsetMs: Math.round(startedAt + tripMs / 2 - nodeTime),
    uncertaintyMs: Math.ceil(tripMs / 2),
    readAt: Date.now(),
  };
};

/**
 * One reading, or null when the node does not answer. A private node is asked
 * for the network's time first (/admin/info): its computer's own clock, which
 * is what /utils/timestamp gives, may be the wrong one. Public nodes do not
 * open /admin/info.
 */
export async function readNodeClock(
  timeoutMs = CLOCK_TIMEOUT_MS
): Promise<NodeClockReading | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const base = getBaseApiReact().replace(/\/$/, '');
    let reading: NodeClockReading | null = null;
    if (!isPublicQortalNodeHost(new URL(base).hostname)) {
      reading = await readTime(
        `${base}/admin/info`,
        (text) => JSON.parse(text)?.currentTimestamp,
        controller.signal
      ).catch(() => null);
    }
    reading ??= await readTime(
      `${base}/utils/timestamp`,
      (text) => Number(text.trim() || Number.NaN),
      controller.signal
    );
    if (reading) last = reading;
    return reading;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export const resetNodeClockForTests = () => {
  last = null;
};
