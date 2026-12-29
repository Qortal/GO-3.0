import { groupEnvelopeScopeOf } from './groupE2eScope';
import type { GroupSendScope } from './groupE2eSendPolicy';

const idOf = (value: unknown): string =>
  typeof value === 'string' ? value : '';

/**
 * The first message of the discussion the engine returned for `eventId`, any
 * message in it. The engine puts it first, or leaves it out once it was
 * deleted or its author is hidden: the oldest reply then names it, unless
 * `eventId` was left out too and may be it.
 */
export const discussionFirstEventId = (
  eventId: string,
  events: ReadonlyArray<{ eventId?: unknown; replyToEventId?: unknown }>
): string => {
  const [oldest] = events;
  if (!oldest) return eventId;
  const repliesTo = idOf(oldest.replyToEventId);
  if (!repliesTo) return idOf(oldest.eventId) || eventId;
  return events.some((event) => event.eventId === eventId)
    ? repliesTo
    : eventId;
};

type DiscussionItem = { signature?: string; id?: string; e2eScope?: unknown };

/**
 * The scope an answer in a discussion takes over from its first message
 * (null: the channel's). When that message is gone, its oldest reply has it.
 * Opened from an admins-only reply it stays admins only.
 */
export const discussionThreadScope = ({
  rootEventId,
  openedScope,
  channelMessages,
  discussionMessages,
}: {
  rootEventId: string;
  openedScope: GroupSendScope | null;
  channelMessages: readonly DiscussionItem[];
  discussionMessages: readonly DiscussionItem[];
}): GroupSendScope | null => {
  if (openedScope === 'a') return 'a';
  const isFirst = (item: DiscussionItem) =>
    (item?.signature || item?.id) === rootEventId;
  const first =
    channelMessages.find(isFirst) ||
    discussionMessages.find(isFirst) ||
    discussionMessages[0];
  return groupEnvelopeScopeOf(first?.e2eScope);
};

/**
 * The scope of an answer in it to `answered`, a message of the discussion
 * other than the first one: under an admins-only message it is admins only,
 * and an answer to a sealed message is never sent plain.
 */
export const discussionAnswerScope = (
  threadScope: GroupSendScope | null,
  answered?: DiscussionItem | null
): GroupSendScope | null => {
  const answeredScope = groupEnvelopeScopeOf(answered?.e2eScope);
  return answeredScope === 'a' ? 'a' : (threadScope ?? answeredScope);
};
