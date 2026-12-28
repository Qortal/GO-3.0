import { projectReticulumReactionReferences } from '../../utils/reticulumReactionProjection';
import type { ReticulumReactionReference } from '../../utils/reticulumReactionProjection';

type DiscussionEvent = { authorAddress?: unknown; eventType?: unknown };

const isReaction = (event: DiscussionEvent) =>
  event?.eventType === 'reaction_add' || event?.eventType === 'reaction_remove';

/**
 * What the engine returned for a discussion: its messages, and the reactions
 * to them per message, without those of authors who are hidden here.
 */
export const readDiscussionEvents = <T extends DiscussionEvent>(
  events: readonly T[],
  isHiddenAuthor: (address: unknown) => boolean
): {
  messages: T[];
  reactions: Record<string, ReticulumReactionReference>;
} => ({
  messages: events.filter((event) => !isReaction(event)),
  reactions: projectReticulumReactionReferences(
    events.filter(
      (event) => isReaction(event) && !isHiddenAuthor(event.authorAddress)
    )
  ),
});
