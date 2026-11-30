import {
  TIME_DAYS_1_IN_MILLISECONDS,
  TIME_HOURS_1_IN_MILLISECONDS,
  TIME_MINUTES_1_IN_MILLISECONDS,
  TIME_MONTHS_1_IN_MILLISECONDS,
  TIME_WEEKS_1_IN_MILLISECONDS,
} from '../../constants/constants';

// Largest unit first; Reticulum's month is a fixed 30 days.
const UNITS = [
  ['month', TIME_MONTHS_1_IN_MILLISECONDS],
  ['week', TIME_WEEKS_1_IN_MILLISECONDS],
  ['day', TIME_DAYS_1_IN_MILLISECONDS],
  ['hour', TIME_HOURS_1_IN_MILLISECONDS],
  ['minute', TIME_MINUTES_1_IN_MILLISECONDS],
] as const;

type DurationUnit = (typeof UNITS)[number][0];

// Building an Intl.NumberFormat is slow (a row with an auto-delete time
// built one on every render, ~60 ms per return to Chat on an S8+), so each
// language and unit gets one, kept for the session.
const formatters = new Map<string, Intl.NumberFormat>();

const formatterFor = (locale: string | undefined, unit: DurationUnit) => {
  const key = `${locale || ''}|${unit}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    const options: Intl.NumberFormatOptions = {
      style: 'unit',
      unit,
      unitDisplay: 'long',
    };
    try {
      formatter = new Intl.NumberFormat(locale || undefined, options);
    } catch {
      // An unknown locale tag: fall back to the runtime's language.
      formatter = new Intl.NumberFormat(undefined, options);
    }
    formatters.set(key, formatter);
  }
  return formatter;
};

/**
 * A duration such as a channel's auto-delete time, written out in the
 * user's language: "1 week", "2 days", "1 Woche", "2 дня". Uses the largest
 * unit that divides it exactly, and rounds to hours otherwise.
 */
export function formatReticulumDurationLabel(
  durationMs: number,
  locale?: string
): string {
  for (const [unit, unitMs] of UNITS) {
    if (durationMs >= unitMs && durationMs % unitMs === 0) {
      return formatterFor(locale, unit).format(durationMs / unitMs);
    }
  }
  return formatterFor(locale, 'hour').format(
    Math.max(1, Math.round(durationMs / TIME_HOURS_1_IN_MILLISECONDS))
  );
}
