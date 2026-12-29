/**
 * All known edit times of a message, oldest first and each once. Takes single
 * times and lists of them, as they come from the history and from live edits.
 */
export const mergeEditTimes = (...sources: unknown[]): number[] =>
  [
    ...new Set(
      sources
        .flat()
        .filter((time) => time != null)
        .map(Number)
        .filter((time) => Number.isFinite(time) && time > 0)
    ),
  ].sort((left, right) => left - right);

/** The edit fields of a chat row for a message the engine says was edited. */
export const editedItemFields = (event: { editTimestamps?: unknown }) => {
  const editTimestamps = mergeEditTimes(event?.editTimestamps);
  return editTimestamps.length > 0
    ? {
        editTimestamps,
        editTimestamp: editTimestamps[editTimestamps.length - 1],
        isEdit: true,
      }
    : {};
};
