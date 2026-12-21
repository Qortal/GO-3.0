import { useEffect, useRef } from 'react';

/** Bursts of opened events (keys handed over) cause one read. */
export const RETICULUM_DISCUSSION_REOPEN_DELAY_MS = 150;

type DiscussionItem = { signature?: unknown } | null | undefined;

type OpenedEvent = {
  groupId?: unknown;
  eventId?: unknown;
  targetEventId?: unknown;
  payloadState?: unknown;
};

/**
 * Whether an event the engine sent touches the open discussion with text
 * that just opened: an encrypted reply, or an edit of one, read before its
 * key came. The discussion is read once, apart from the channel, so it isn't
 * updated by the channel's own copy of the event.
 */
export const reticulumDiscussionEventOpened = (
  event: OpenedEvent | null | undefined,
  groupId: number,
  shownEventIds: ReadonlySet<string>
): boolean => {
  if (!event || event.payloadState !== 'opened') return false;
  if (Number(event.groupId) !== groupId) return false;
  const eventId = typeof event.eventId === 'string' ? event.eventId : '';
  const targetEventId =
    typeof event.targetEventId === 'string' ? event.targetEventId : '';
  return (
    (eventId !== '' && shownEventIds.has(eventId)) ||
    (targetEventId !== '' && shownEventIds.has(targetEventId))
  );
};

/**
 * Reads the open discussion again (`reload`) when one of its messages opens
 * after it was shown waiting for its key.
 */
export const useReticulumDiscussionReopen = ({
  enabled,
  groupId,
  rootEventId,
  messages,
  reload,
}: {
  enabled: boolean;
  groupId: number | string | null | undefined;
  rootEventId: string;
  messages: DiscussionItem[];
  reload: (rootEventId: string) => void;
}): void => {
  const shownIdsRef = useRef<Set<string>>(new Set());
  shownIdsRef.current = new Set(
    messages
      .map((message) =>
        typeof message?.signature === 'string' ? message.signature : ''
      )
      .filter(Boolean)
  );
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  const numericGroupId = Number(groupId);

  useEffect(() => {
    if (!enabled || !rootEventId || !Number.isFinite(numericGroupId)) return;
    let timer: number | null = null;
    const off = window.reticulumChat?.onEvent?.((payload) => {
      if (timer !== null) return;
      if (
        !reticulumDiscussionEventOpened(
          payload?.event as OpenedEvent,
          numericGroupId,
          shownIdsRef.current
        )
      ) {
        return;
      }
      timer = window.setTimeout(() => {
        timer = null;
        reloadRef.current(rootEventId);
      }, RETICULUM_DISCUSSION_REOPEN_DELAY_MS);
    });
    return () => {
      off?.();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [enabled, numericGroupId, rootEventId]);
};
