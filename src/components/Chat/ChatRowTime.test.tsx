import { Activity, Profiler, type ReactNode } from 'react';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n/i18n';
import {
  ChatRowTime,
  chatRowTimeLabel,
  nextChatRowTimeChange,
} from './ChatRowTime';
import { MessageItem } from './MessageItem';

// A row's time ("10:00 (5min ago)", "2h ago") is worked out from the clock.
// A parked chat's rows are not drawn again on a return any more, so the time
// keeps itself current: a timer to its next change, run again on each show.

/** MessageItem draws, counted where it calls useStatus. */
const counts = vi.hoisted(() => ({ messageItemRenders: 0 }));

vi.mock('../../App', async () => {
  const { createContext: create } = await import('react');
  return {
    // A lookup that worked: a failed one (null) runs again on each show.
    QORTAL_APP_CONTEXT: create({
      getIndividualUserInfo: async () => ({ name: 'Peer', level: 1 }),
    }),
    getBaseApiReact: () => '',
  };
});
vi.mock('../../hooks/usePresence', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../hooks/usePresence')>()),
  useStatus: () => {
    counts.messageItemRenders += 1;
    return 'offline';
  },
}));
vi.mock('./MessageDisplay', () => ({
  MessageDisplay: ({ trailingContent }: { trailingContent?: ReactNode }) => (
    <div data-testid="message-display">{trailingContent}</div>
  ),
}));
vi.mock('../Embeds/Embed', () => ({ Embed: () => null }));
vi.mock('../ReactionPicker', () => ({ ReactionPicker: () => null }));
vi.mock('./ReticulumImageViewer', () => ({ ReticulumImageViewer: () => null }));
vi.mock('./AvatarPreviewModal', () => ({ AvatarPreviewModal: () => null }));

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// Local times, so "today" does not depend on the machine's time zone.
const TEN_AM = new Date(2026, 10, 30, 10, 0, 0).getTime();

describe('chatRowTimeLabel and nextChatRowTimeChange', () => {
  it('counts a Reticulum row up by the minute for its first hour', () => {
    expect(chatRowTimeLabel(TEN_AM, true, TEN_AM)).toMatch(/\(0min ago\)$/);
    expect(chatRowTimeLabel(TEN_AM, true, TEN_AM + 59 * MINUTE)).toMatch(
      /\(59min ago\)$/
    );
    expect(nextChatRowTimeChange(TEN_AM, true, TEN_AM + 30_000)).toBe(
      TEN_AM + MINUTE
    );
    expect(nextChatRowTimeChange(TEN_AM, true, TEN_AM + 59 * MINUTE)).toBe(
      TEN_AM + HOUR
    );
    // Engine timestamps in seconds count the same.
    expect(nextChatRowTimeChange(TEN_AM / 1000, true, TEN_AM)).toBe(
      TEN_AM + MINUTE
    );
  });

  it('shows the time after an hour, the date from the next day, then stops', () => {
    const later = TEN_AM + HOUR;
    expect(chatRowTimeLabel(TEN_AM, true, later)).not.toMatch(/ago/);
    const midnight = new Date(2026, 11, 1, 0, 0, 0).getTime();
    expect(nextChatRowTimeChange(TEN_AM, true, later)).toBe(midnight);
    expect(chatRowTimeLabel(TEN_AM, true, midnight)).toBe(
      `${new Date(TEN_AM).toLocaleDateString()} ${chatRowTimeLabel(
        TEN_AM,
        true,
        later
      )}`
    );
    expect(nextChatRowTimeChange(TEN_AM, true, midnight)).toBeNull();
    expect(nextChatRowTimeChange(0, true, TEN_AM)).toBeNull();
  });

  it('counts a Core row up by the minute, then by the hour, then stops', () => {
    expect(chatRowTimeLabel(TEN_AM, false, TEN_AM + 30_000)).toBe('Just now');
    expect(nextChatRowTimeChange(TEN_AM, false, TEN_AM + 30_000)).toBe(
      TEN_AM + MINUTE
    );
    expect(chatRowTimeLabel(TEN_AM, false, TEN_AM + 5 * MINUTE)).toBe('5m ago');
    expect(nextChatRowTimeChange(TEN_AM, false, TEN_AM + 5 * MINUTE)).toBe(
      TEN_AM + 6 * MINUTE
    );
    expect(chatRowTimeLabel(TEN_AM, false, TEN_AM + 150 * MINUTE)).toBe(
      '2h ago'
    );
    expect(nextChatRowTimeChange(TEN_AM, false, TEN_AM + 150 * MINUTE)).toBe(
      TEN_AM + 3 * HOUR
    );
    expect(nextChatRowTimeChange(TEN_AM, false, TEN_AM + 24 * HOUR)).toBeNull();
    expect(nextChatRowTimeChange(undefined, false, TEN_AM)).toBeNull();
  });

  it('always names a later time than now while the label can change', () => {
    for (const reticulum of [true, false]) {
      for (let offset = -2 * HOUR; offset < 30 * HOUR; offset += 173_011) {
        const now = TEN_AM + offset;
        const next = nextChatRowTimeChange(TEN_AM, reticulum, now);
        if (next === null) continue;
        expect(next).toBeGreaterThan(now);
        // The label holds until then, and changes there.
        const label = chatRowTimeLabel(TEN_AM, reticulum, now);
        expect(chatRowTimeLabel(TEN_AM, reticulum, next - 1)).toBe(label);
        expect(chatRowTimeLabel(TEN_AM, reticulum, next)).not.toBe(label);
      }
    }
  });
});

describe('ChatRowTime', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(TEN_AM);
    counts.messageItemRenders = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('counts up while shown and runs no timer once the label is a date', () => {
    render(<ChatRowTime timestamp={TEN_AM} reticulumChatEnabled />);
    expect(screen.getByText(/\(0min ago\)$/)).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(5 * MINUTE);
    });
    expect(screen.getByText(/\(5min ago\)$/)).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(55 * MINUTE);
    });
    expect(screen.queryByText(/ago/)).toBeNull();
    // Only the midnight timer is left; after it, none.
    expect(vi.getTimerCount()).toBe(1);
    act(() => {
      vi.advanceTimersByTime(14 * HOUR);
    });
    expect(
      screen.getByText(new RegExp(new Date(TEN_AM).toLocaleDateString()))
    ).toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(0);
  });

  // A device clock set a month slow: every row is stamped far ahead of it.
  // A wait that long does not fit in setTimeout, which fired it at once, so
  // each row drew itself again and again.
  it('looks again hourly, with no loop, for a row stamped far ahead of the clock', () => {
    for (const reticulum of [true, false]) {
      vi.setSystemTime(TEN_AM);
      let renders = 0;
      const { container, unmount } = render(
        <Profiler
          id="row-time"
          onRender={() => {
            renders += 1;
          }}
        >
          <ChatRowTime
            timestamp={TEN_AM + 30 * DAY}
            reticulumChatEnabled={reticulum}
          />
        </Profiler>
      );
      const label = container.textContent;
      expect(label).toMatch(reticulum ? /\(0min ago\)$/ : /^Just now$/);
      expect(vi.getTimerCount()).toBe(1);
      const mounted = renders;

      // A few ms, one at a time, so each draw can set its next timer.
      for (let ms = 0; ms < 5; ms += 1) {
        act(() => {
          vi.advanceTimersByTime(1);
        });
      }
      expect(renders).toBe(mounted);
      expect(vi.getTimerCount()).toBe(1);

      // One look at the clock after an hour; the label holds.
      act(() => {
        vi.advanceTimersByTime(HOUR);
      });
      expect(renders).toBe(mounted + 1);
      expect(vi.getTimerCount()).toBe(1);
      expect(container.textContent).toBe(label);
      unmount();
    }
  });

  it('counts a row stamped a little ahead from its own time, as before', () => {
    for (const reticulum of [true, false]) {
      vi.setSystemTime(TEN_AM);
      const { container, unmount } = render(
        <ChatRowTime
          timestamp={TEN_AM + 2 * MINUTE}
          reticulumChatEnabled={reticulum}
        />
      );
      const label = container.textContent;
      expect(label).toBe(
        chatRowTimeLabel(TEN_AM + 2 * MINUTE, reticulum, TEN_AM)
      );
      expect(label).toMatch(reticulum ? /\(0min ago\)$/ : /^Just now$/);
      // Its time comes, and a minute after it the label moves on.
      act(() => {
        vi.advanceTimersByTime(3 * MINUTE - 1);
      });
      expect(container.textContent).toBe(label);
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(container.textContent).toMatch(
        reticulum ? /\(1min ago\)$/ : /^1m ago$/
      );
      unmount();
    }
  });

  const peerPost = {
    id: 'post-1',
    signature: 'post-1',
    timestamp: TEN_AM,
    sender: 'QPeerAddress',
    senderName: 'Peer',
    groupId: 7,
    channelId: 'general',
    text: '<p>hello</p>',
    message: '<p>hello</p>',
    messageText: 'hello',
    reticulumChat: true,
    unread: true,
  };
  const itemProps = {
    handleReaction: vi.fn(),
    isLast: true,
    isPrivate: false,
    message: peerPost,
    myAddress: 'QMeAddress',
    onReply: vi.fn(),
    onSeen: vi.fn(),
    reactions: {},
    reticulumChatEnabled: true,
  };
  const row = (visible: boolean) => (
    <Activity mode={visible ? 'visible' : 'hidden'}>
      <MessageItem {...(itemProps as any)} />
    </Activity>
  );

  it("brings a parked row's time up to date on a return without drawing the row", async () => {
    const { rerender } = render(row(true));
    // The row's own lookups (user info, minter level) settle first.
    await act(async () => {});
    expect(screen.getByText(/\(0min ago\)$/)).toBeInTheDocument();
    const rowRenders = counts.messageItemRenders;
    expect(rowRenders).toBeGreaterThan(0);

    // Chat -> Apps for 40 minutes -> Chat.
    rerender(row(false));
    act(() => {
      vi.advanceTimersByTime(40 * MINUTE);
    });
    rerender(row(true));
    expect(screen.getByText(/\(40min ago\)$/)).toBeInTheDocument();

    // It keeps counting while shown.
    act(() => {
      vi.advanceTimersByTime(MINUTE);
    });
    expect(screen.getByText(/\(41min ago\)$/)).toBeInTheDocument();

    // Past the hour: just the time.
    rerender(row(false));
    act(() => {
      vi.advanceTimersByTime(50 * MINUTE);
    });
    rerender(row(true));
    expect(screen.queryByText(/min ago/)).toBeNull();

    expect(counts.messageItemRenders).toBe(rowRenders);
  });
});
