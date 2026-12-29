import { useEffect, useRef } from 'react';

/** Bursts of opened events (keys handed over) cause one read. */
export const RETICULUM_DISCUSSION_REOPEN_DELAY_MS = 150;

type DiscussionItem = { signature?: unknown } | null | undefined;

type OpenedEvent = {
  groupId?: unknown;
  eventId?: unknown;
  eventType?: unknown;
  targetEventId?: unknown;
  payloadState?: unknown;
};

const CHANGE_EVENT_TYPES: ReadonlySet<unknown> = new Set([
  'edit',
  'delete',
  'reaction_add',
  'reaction_remove',
]);

/**
 * Whether an event the engine sent touches the open discussion: an edit, a
 * delete or a reaction to one of its messages, or text that just opened, read
 * before its key came. The discussion is read once, apart from the channel, so
 * it isn't updated by the channel's own copy of the event.
 */
export const reticulumDiscussionTouchedBy = (
  event: OpenedEvent | null | undefined,
  groupId: number,
  shownEventIds: ReadonlySet<string>
): boolean => {
  if (!event || Number(event.groupId) !== groupId) return false;
  const eventId = typeof event.eventId === 'string' ? event.eventId : '';
  const targetEventId =
    typeof event.targetEventId === 'string' ? event.targetEventId : '';
  const targetsShown = targetEventId !== '' && shownEventIds.has(targetEventId);
  if (targetsShown && CHANGE_EVENT_TYPES.has(event.eventType)) return true;
  return (
    event.payloadState === 'opened' &&
    ((eventId !== '' && shownEventIds.has(eventId)) || targetsShown)
  );
};

/**
 * Reads the open discussion again (`reload`) when one of its messages is
 * edited, deleted or reacted to, or opens after it was shown waiting for its
 * key.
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
        !reticulumDiscussionTouchedBy(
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
