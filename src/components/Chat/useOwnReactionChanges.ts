import { useEffect, useMemo, useRef, useState } from 'react';
import { OptimisticReactionTracker } from './optimisticReactions';

type ReactionReferences = Record<
  string,
  { reactions?: Record<string, unknown> } | undefined
>;

/**
 * The viewer's own reactions, per message, that show at once: before the send
 * queue has published them (see optimisticReactions.ts).
 */
export const useOwnReactionChanges = (
  queuedReferences: readonly unknown[] | null | undefined,
  references: ReactionReferences | null | undefined,
  myAddress: string
): Map<string, Map<string, boolean>> => {
  const trackerRef = useRef<OptimisticReactionTracker | null>(null);
  if (!trackerRef.current) {
    trackerRef.current = new OptimisticReactionTracker();
  }
  const [clock, setClock] = useState(0);
  const changes = useMemo(
    () =>
      trackerRef.current!.update(
        queuedReferences,
        (signature, emoji) =>
          Boolean(
            (
              references?.[signature]?.reactions?.[emoji] as
                | Array<{ sender?: string }>
                | undefined
            )?.some((item) => item?.sender === myAddress)
          ),
        Date.now()
      ),
    // The clock re-runs it when a held reaction's grace runs out.
    [clock, myAddress, queuedReferences, references]
  );
  useEffect(() => {
    const wait = trackerRef.current?.msUntilNextExpiry(Date.now());
    if (wait == null) return;
    const timer = window.setTimeout(
      () => setClock((tick) => tick + 1),
      wait + 20
    );
    return () => window.clearTimeout(timer);
  }, [changes]);
  return changes;
};
