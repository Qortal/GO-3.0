import type { TFunction } from 'i18next';
import type { GoClockState } from '../plugins/QortalBackground';

/** Less than this is nothing a person has to know about. */
const SHOW_FROM_MS = 30_000;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
/** Never "2 days": Arabic has a word of its own for that. */
const DAYS_FROM_MS = 60 * HOUR_MS;

/** "45 sec", "60 min", "3.5 hr", "12 days", in the reader's language. */
function timeText(ms: number, language?: string): string {
  const [unit, value] =
    ms < 2 * MINUTE_MS
      ? ['second', Math.round(ms / 1_000)]
      : ms < 2 * HOUR_MS
        ? ['minute', Math.round(ms / MINUTE_MS)]
        : ms < DAYS_FROM_MS
          ? ['hour', Math.round((ms / HOUR_MS) * 10) / 10]
          : ['day', Math.round(ms / (24 * HOUR_MS))];
  return new Intl.NumberFormat(language, {
    style: 'unit',
    unit: unit as string,
    unitDisplay: 'short',
  }).format(value as number);
}

/**
 * How far the phone's clock is off, whether GO corrects it and what to do when
 * it does not. Null while it is right, or not known.
 */
export function phoneClockLabel(
  clock: GoClockState | null,
  t: TFunction,
  language?: string
): string | null {
  const offMs = clock?.measuredOffsetMs ?? 0;
  if (Math.abs(offMs) < SHOW_FROM_MS) return null;
  const difference = t(
    offMs > 0 ? 'core:core.phone_clock_ahead' : 'core:core.phone_clock_behind',
    { time: timeText(Math.abs(offMs), language) }
  );
  if (clock.offsetMs) {
    return t('core:core.phone_clock_corrected', { difference });
  }
  return clock.autoTime
    ? difference
    : t('core:core.phone_clock_turn_on_auto', { difference });
}
