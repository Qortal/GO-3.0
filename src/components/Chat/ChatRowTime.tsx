import { memo, useEffect, useState } from 'react';
import { formatTimestamp } from '../../utils/time';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
// The longest wait setTimeout holds (32 bits); a longer one fires at once.
const MAX_TIMER_MS = 2_147_483_647;

const reticulumTimestampMs = (timestamp: unknown): number | null => {
  const value = Number(timestamp);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value < 1_000_000_000_000 ? value * 1000 : value;
};

/** The row's time in ms, as its label reads it; null when it has none. */
const rowTimestampMs = (
  timestamp: unknown,
  reticulumChatEnabled: boolean
): number | null => {
  if (reticulumChatEnabled) return reticulumTimestampMs(timestamp);
  return typeof timestamp === 'number' && Number.isFinite(timestamp)
    ? timestamp
    : null;
};

const isSameLocalDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

/**
 * A chat row's time as of `nowMs`. Reticulum rows: "10:00 (5min ago)" for
 * the first hour, then the time, with the date once it is not today. Core
 * rows: formatTimestamp ("Just now", "5m ago", "2h ago", then the date).
 */
export function chatRowTimeLabel(
  timestamp: unknown,
  reticulumChatEnabled: boolean,
  nowMs: number
): string {
  if (!reticulumChatEnabled) {
    return formatTimestamp(timestamp as number, nowMs);
  }
  const timestampMs = reticulumTimestampMs(timestamp);
  if (timestampMs === null) return '';
  const date = new Date(timestampMs);
  const time = date.toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
  const minutesAgo = Math.max(0, Math.floor((nowMs - timestampMs) / MINUTE_MS));
  if (minutesAgo < 60) return `${time} (${minutesAgo}min ago)`;
  return isSameLocalDay(date, new Date(nowMs))
    ? time
    : `${date.toLocaleDateString()} ${time}`;
}

/**
 * When chatRowTimeLabel's label next changes after `nowMs`, always later
 * than `nowMs`; null when it never changes again.
 */
export function nextChatRowTimeChange(
  timestamp: unknown,
  reticulumChatEnabled: boolean,
  nowMs: number
): number | null {
  if (!reticulumChatEnabled) {
    if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
      return null;
    }
    // formatTimestamp counts whole minutes toward zero, as moment's diff does.
    const elapsed = (nowMs - timestamp) / MINUTE_MS;
    const minutes = elapsed < 0 ? Math.ceil(elapsed) : Math.floor(elapsed);
    if (minutes < 60) return timestamp + (Math.max(0, minutes) + 1) * MINUTE_MS;
    if (minutes < 1440) {
      return timestamp + (Math.floor(minutes / 60) + 1) * HOUR_MS;
    }
    return null;
  }
  const timestampMs = reticulumTimestampMs(timestamp);
  if (timestampMs === null) return null;
  const minutesAgo = Math.max(0, Math.floor((nowMs - timestampMs) / MINUTE_MS));
  if (minutesAgo < 60) return timestampMs + (minutesAgo + 1) * MINUTE_MS;
  const now = new Date(nowMs);
  if (!isSameLocalDay(new Date(timestampMs), now)) return null;
  // At midnight the label gains the date.
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  return midnight.getTime();
}

/**
 * The time on a chat row, kept current on its own: a timer to the next
 * change, none once the label is a plain date. The row itself is not drawn
 * again for it. A parked chat (in a hidden <Activity>) runs no timers, and
 * showing it again runs this effect again, so only labels that changed
 * meanwhile are drawn on a return.
 */
export const ChatRowTime = memo(function ChatRowTime({
  timestamp,
  reticulumChatEnabled,
}: {
  timestamp: unknown;
  reticulumChatEnabled: boolean;
}) {
  const [nowMs, setNowMs] = useState(Date.now);
  useEffect(() => {
    const nextChange = nextChatRowTimeChange(
      timestamp,
      reticulumChatEnabled,
      nowMs
    );
    if (nextChange === null) return;
    const currentMs = Date.now();
    const delay = nextChange - currentMs;
    if (delay <= 0) {
      setNowMs(currentMs);
      return;
    }
    // A row stamped ahead of this device's clock (a clock set wrong) keeps
    // its label until that time, however far off. It looks again hourly, in
    // case the clock is put right, instead of a wait too long for setTimeout,
    // which would fire at once, again and again, for every such row.
    const stampedAhead =
      (rowTimestampMs(timestamp, reticulumChatEnabled) ?? -Infinity) >
      currentMs;
    const wait = Math.min(delay, stampedAhead ? HOUR_MS : MAX_TIMER_MS);
    const timer = window.setTimeout(() => setNowMs(Date.now()), wait);
    return () => window.clearTimeout(timer);
  }, [nowMs, reticulumChatEnabled, timestamp]);
  return <>{chatRowTimeLabel(timestamp, reticulumChatEnabled, nowMs)}</>;
});
