import { resolveChannelReadWatermarkFromSummaries } from '../../utils/qChatReadWatermark';

/** The unread fields of a channel summary that "Mark as read" looks at. */
export type ReticulumChannelUnreadSummary = {
  hasUnreadMention?: boolean;
  mentionCount?: number;
  replyCount?: number;
  unreadCount?: number;
};

/** Whether a channel has anything "Mark as read" would clear. */
export const reticulumChannelSummaryHasUnread = (
  summary: ReticulumChannelUnreadSummary | null | undefined
): boolean =>
  Math.max(0, Number(summary?.unreadCount) || 0) > 0 ||
  Math.max(0, Number(summary?.replyCount) || 0) > 0 ||
  summary?.hasUnreadMention === true ||
  Math.max(0, Number(summary?.mentionCount) || 0) > 0;

type MarkRead = (
  groupId: number,
  channelId: string,
  upToTimestamp: number,
  myAddress: string
) => Promise<{ success?: boolean } | void> | { success?: boolean } | void;

/**
 * Marks channels of one group read up to the newest event the summaries know
 * for each, never up to the local clock (see qChatReadWatermark.ts). A
 * channel with no known event is skipped. One failed channel does not stop
 * the others. Returns how many channels were marked.
 */
export async function markReticulumChannelsRead({
  channelIds,
  groupId,
  markRead,
  myAddress,
  summaries,
}: {
  channelIds: readonly unknown[];
  groupId: unknown;
  markRead: MarkRead | null | undefined;
  myAddress: string | null | undefined;
  summaries: Record<string, unknown> | null | undefined;
}): Promise<number> {
  const numericGroupId = Number(groupId);
  if (
    typeof markRead !== 'function' ||
    !myAddress ||
    !Number.isInteger(numericGroupId) ||
    numericGroupId <= 0 ||
    !Array.isArray(channelIds)
  ) {
    return 0;
  }
  const uniqueChannelIds = [
    ...new Set(channelIds.map((channelId) => String(channelId ?? '').trim())),
  ].filter(Boolean);
  let marked = 0;
  for (const channelId of uniqueChannelIds) {
    const readWatermark = resolveChannelReadWatermarkFromSummaries(
      summaries,
      numericGroupId,
      channelId
    );
    if (readWatermark === null) continue;
    try {
      const result = await markRead(
        numericGroupId,
        channelId,
        readWatermark,
        myAddress
      );
      if (result && result.success === false) {
        throw new Error('Reticulum chat markRead failed');
      }
      marked += 1;
    } catch (error) {
      console.error('[ReticulumChat] Failed to mark channel as read:', error);
    }
  }
  return marked;
}
