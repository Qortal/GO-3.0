import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  markReticulumChannelsRead,
  reticulumChannelSummaryHasUnread,
} from './reticulumMarkChannelsRead';

const ME = 'QMeAddress';

const summaries = {
  '7': {
    groupId: 7,
    channels: [
      {
        channelId: 'general',
        lastEvent: { timestamp: 1_000 },
        unreadCount: 2,
        updatedAt: 900,
      },
      {
        channelId: 'dev',
        lastEvent: { timestamp: 2_000 },
        readThroughTimestamp: 2_500,
        unreadCount: 0,
      },
      { channelId: 'empty', unreadCount: 0 },
    ],
  },
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('reticulumChannelSummaryHasUnread', () => {
  it('counts unread messages, replies and mentions', () => {
    expect(reticulumChannelSummaryHasUnread({ unreadCount: 1 })).toBe(true);
    expect(reticulumChannelSummaryHasUnread({ replyCount: 1 })).toBe(true);
    expect(reticulumChannelSummaryHasUnread({ mentionCount: 1 })).toBe(true);
    expect(reticulumChannelSummaryHasUnread({ hasUnreadMention: true })).toBe(
      true
    );
  });

  it('finds nothing to clear in a read or unknown channel', () => {
    expect(reticulumChannelSummaryHasUnread({ unreadCount: 0 })).toBe(false);
    expect(reticulumChannelSummaryHasUnread(undefined)).toBe(false);
    expect(reticulumChannelSummaryHasUnread({ unreadCount: -3 })).toBe(false);
  });
});

describe('markReticulumChannelsRead', () => {
  it('marks a channel read up to its newest known event, not the clock', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(9_999_999);
    const markRead = vi.fn(async () => ({ success: true }));
    const marked = await markReticulumChannelsRead({
      channelIds: ['general'],
      groupId: '7',
      markRead,
      myAddress: ME,
      summaries,
    });
    expect(marked).toBe(1);
    expect(markRead).toHaveBeenCalledWith(7, 'general', 1_000, ME);
  });

  it('marks every channel of a section once, skipping ones with no event', async () => {
    const markRead = vi.fn(async () => ({ success: true }));
    const marked = await markReticulumChannelsRead({
      channelIds: ['general', 'dev', 'empty', 'general', ''],
      groupId: 7,
      markRead,
      myAddress: ME,
      summaries,
    });
    expect(marked).toBe(2);
    expect(markRead.mock.calls).toEqual([
      [7, 'general', 1_000, ME],
      [7, 'dev', 2_500, ME],
    ]);
  });

  it('goes on with the other channels when one fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const markRead = vi
      .fn()
      .mockRejectedValueOnce(new Error('not a member'))
      .mockResolvedValueOnce({ success: true });
    const marked = await markReticulumChannelsRead({
      channelIds: ['general', 'dev'],
      groupId: 7,
      markRead,
      myAddress: ME,
      summaries,
    });
    expect(marked).toBe(1);
    expect(markRead).toHaveBeenCalledTimes(2);
  });

  it('does nothing without an account, a group or the engine', async () => {
    const markRead = vi.fn();
    for (const input of [
      { groupId: 7, myAddress: '' },
      { groupId: 0, myAddress: ME },
      { groupId: 'x', myAddress: ME },
    ]) {
      expect(
        await markReticulumChannelsRead({
          ...input,
          channelIds: ['general'],
          markRead,
          summaries,
        })
      ).toBe(0);
    }
    expect(
      await markReticulumChannelsRead({
        channelIds: ['general'],
        groupId: 7,
        markRead: undefined,
        myAddress: ME,
        summaries,
      })
    ).toBe(0);
    expect(markRead).not.toHaveBeenCalled();
  });
});
