import { groupEnvelopeScopeOf } from './groupE2eScope';
import type { GroupSendScope } from './groupE2eSendPolicy';

const idOf = (value: unknown): string =>
  typeof value === 'string' ? value : '';

/**
 * The first message of the discussion the engine returned for `eventId`, any
 * message in it. The engine names it on each message, as it may be gone
 * itself, or its author hidden.
 */
export const discussionFirstEventId = (
  eventId: string,
  events: ReadonlyArray<{ discussionRootId?: unknown }>
): string => idOf(events[0]?.discussionRootId) || eventId;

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
