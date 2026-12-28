/**
 * How far this phone's clock is from the node's.
 *
 * Every message, call and transaction carries the sender's time. Qortal Hubs
 * refuse calls and presence that are more than about half a minute off and
 * group messages from more than five minutes ahead, and a node refuses a
 * transaction dated more than 30 minutes ahead. With a wrong clock all of
 * that fails without a word. GO corrects its own time by this (goClock.ts),
 * and Copy diagnostics says how far the phone is off.
 *
 * Read by the phone's own clock throughout: by the corrected one, the next
 * reading would say 0 and undo the correction.
 */
import {
  HTTPS_EXT_NODE_QORTAL_LINK,
  HTTPS_TRADE_NODE,
} from '../constants/constants';
import type { GoClockReading } from '../plugins/QortalBackground';
import { isPublicQortalNodeHost } from './foreignKeyEgress';
import { getBaseApiReact } from './globalApi';
import { GO_CLOCK_STEP_MS, rawNow } from './goClock';

export type NodeClockReading = {
  /** Phone minus node, ms: above 0 when the phone is ahead. */
  offsetMs: number;
  /** The node's time falls somewhere within this many ms either way. */
  uncertaintyMs: number;
  /** When it was read, by the phone's own clock. */
  readAt: number;
};

const CLOCK_TIMEOUT_MS = 6_000;
const CLOCK_JUMP_MS = 2_000;
/** Two readings of one node differ by no more than this. */
const SAME_NODE_MS = 1_000;
/** And the clocks of two nodes by no more than this. */
const OTHER_NODE_MS = 5_000;
const OTHER_NODE_TIMEOUT_MS = 4_000;
/** Asked only when the phone and the node in use disagree. */
const OTHER_NODES = [
  HTTPS_EXT_NODE_QORTAL_LINK,
  'https://api.qortal.org',
  HTTPS_TRADE_NODE,
];
/** 2020; an answer before it is no time at all. */
const OLDEST_NODE_TIME_MS = 1_577_836_800_000;

let last: NodeClockReading | null = null;

/** The last reading of this run, for a report made while no node answers. */
export const getLastNodeClock = (): NodeClockReading | null => last;

const readTime = async (
  url: string,
  parse: (text: string) => unknown,
  signal: AbortSignal
): Promise<NodeClockReading | null> => {
  const startedAt = rawNow();
  const startedTick = performance.now();
  const res = await fetch(url, { cache: 'no-store', signal });
  const tripMs = performance.now() - startedTick;
  // The phone slept in between, or its clock was set: this says nothing.
  if (Math.abs(rawNow() - startedAt - tripMs) > CLOCK_JUMP_MS) return null;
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
    readAt: rawNow(),
  };
};

const readTimestamp = (
  base: string,
  signal: AbortSignal
): Promise<NodeClockReading | null> =>
  readTime(
    `${base}/utils/timestamp`,
    (text) => Number(text.trim() || Number.NaN),
    signal
  );

const withTimeout = async (
  timeoutMs: number,
  read: (signal: AbortSignal) => Promise<NodeClockReading | null>
): Promise<NodeClockReading | null> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await read(controller.signal);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
};

const nodeBase = (): string => getBaseApiReact().replace(/\/$/, '');

/**
 * One reading, or null when the node does not answer. A private node is asked
 * for the network's time first (/admin/info): its computer's own clock, which
 * is what /utils/timestamp gives, may be the wrong one. Public nodes do not
 * open /admin/info.
 */
export async function readNodeClock(
  timeoutMs = CLOCK_TIMEOUT_MS
): Promise<NodeClockReading | null> {
  const reading = await withTimeout(timeoutMs, async (signal) => {
    const base = nodeBase();
    const networkTime = isPublicQortalNodeHost(new URL(base).hostname)
      ? null
      : await readTime(
          `${base}/admin/info`,
          (text) => JSON.parse(text)?.currentTimestamp,
          signal
        ).catch(() => null);
    return networkTime ?? readTimestamp(base, signal);
  });
  if (reading) last = reading;
  return reading;
}

/** The first of the public nodes that answers, other than the one in use. */
async function readOtherNodeClock(): Promise<NodeClockReading | null> {
  const inUse = new URL(nodeBase()).hostname;
  for (const base of OTHER_NODES) {
    if (new URL(base).hostname === inUse) continue;
    const reading = await withTimeout(OTHER_NODE_TIMEOUT_MS, (signal) =>
      readTimestamp(base, signal)
    );
    if (reading) return reading;
  }
  return null;
}

const asReading = (
  { offsetMs, uncertaintyMs }: NodeClockReading,
  confirmed: boolean
): GoClockReading => ({ offsetMs, uncertaintyMs, confirmed });

/**
 * How far the phone is off, safe enough to correct GO's time by. When the node
 * says the phone is wrong, the node itself may be: it is read again, and a
 * public node is asked as well. Null when no answer can be trusted.
 */
export async function measurePhoneClock(): Promise<GoClockReading | null> {
  const first = await readNodeClock();
  if (!first) return null;
  if (Math.abs(first.offsetMs) < GO_CLOCK_STEP_MS) {
    return asReading(first, false);
  }
  const [second, other] = await Promise.all([
    readNodeClock(),
    readOtherNodeClock(),
  ]);
  // The phone is right and the node is wrong.
  if (other && Math.abs(other.offsetMs) < GO_CLOCK_STEP_MS) {
    return asReading(other, true);
  }
  if (!second || Math.abs(second.offsetMs - first.offsetMs) > SAME_NODE_MS) {
    return null;
  }
  const best = second.uncertaintyMs < first.uncertaintyMs ? second : first;
  if (!other) return asReading(best, false);
  return Math.abs(other.offsetMs - best.offsetMs) <= OTHER_NODE_MS
    ? asReading(best, true)
    : null;
}

export const resetNodeClockForTests = () => {
  last = null;
};
