/** "0:07", "12:40", "1:02:05". */
export const formatDuration = (durationMs: number): string => {
  const seconds = Math.max(1, Math.round(durationMs / 1000));
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60];
  const hours = Math.floor(seconds / 3600);
  return (hours ? [hours, ...parts] : parts)
    .map((part, index) => (index ? String(part).padStart(2, '0') : part))
    .join(':');
};
