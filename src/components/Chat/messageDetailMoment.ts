export const normalizeReticulumExpiryMs = (value: unknown): number | null => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return numeric < 1_000_000_000_000 ? numeric * 1000 : numeric;
};

// Full date and time in the reader's locale, for a message's details.
export const formatMessageDetailMoment = (value: unknown): string => {
  const ms = normalizeReticulumExpiryMs(value);
  if (!ms) return '';
  const date = new Date(ms);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      });
};
