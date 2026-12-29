import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  RETICULUM_DISCUSSION_REOPEN_DELAY_MS,
  reticulumDiscussionTouchedBy,
  useReticulumDiscussionReopen,
} from './useReticulumDiscussionReopen';

// The open discussion is read apart from the channel: a reply shown waiting
// for its key is read again once the engine sends it opened.

let listeners: Array<(payload: { event: unknown }) => void>;
const emit = (event: Record<string, unknown>) => {
  for (const listener of [...listeners]) listener({ event });
};

beforeEach(() => {
  vi.useFakeTimers();
  listeners = [];
  (window as any).reticulumChat = {
    onEvent: vi.fn((listener: (payload: { event: unknown }) => void) => {
      listeners.push(listener);
      return () => {
        listeners = listeners.filter((entry) => entry !== listener);
      };
    }),
  };
});

afterEach(() => {
  vi.useRealTimers();
  delete (window as any).reticulumChat;
});

const shown = [{ signature: 'root-1' }, { signature: 'reply-1' }];

describe('reticulumDiscussionTouchedBy', () => {
  const ids = new Set(['root-1', 'reply-1']);

  it('takes an opened reply or an opened edit of one in the discussion', () => {
    expect(
      reticulumDiscussionTouchedBy(
        { groupId: 7, eventId: 'reply-1', payloadState: 'opened' },
        7,
        ids
      )
    ).toBe(true);
    expect(
      reticulumDiscussionTouchedBy(
        {
          groupId: '7',
          eventId: 'edit-1',
          targetEventId: 'reply-1',
          payloadState: 'opened',
        },
        7,
        ids
      )
    ).toBe(true);
  });

  it.each(['edit', 'delete', 'reaction_add', 'reaction_remove'])(
    'takes a plain %s of a message in the discussion, and only there',
    (eventType) => {
      const change = { groupId: 7, eventId: 'new', eventType };
      const touches = (targetEventId: string, groupId = 7) =>
        reticulumDiscussionTouchedBy(
          { ...change, targetEventId, payloadState: 'plain' },
          groupId,
          ids
        );
      expect(touches('reply-1')).toBe(true);
      expect(touches('other')).toBe(false);
      expect(touches('reply-1', 8)).toBe(false);
    }
  );

  it('leaves plain or waiting events, other groups and other messages', () => {
    for (const event of [
      { groupId: 7, eventId: 'reply-1', payloadState: 'plain' },
      { groupId: 7, eventId: 'reply-1', payloadState: 'waiting_key' },
      { groupId: 8, eventId: 'reply-1', payloadState: 'opened' },
      { groupId: 7, eventId: 'other', payloadState: 'opened' },
    ]) {
      expect(reticulumDiscussionTouchedBy(event, 7, ids)).toBe(false);
    }
    expect(reticulumDiscussionTouchedBy(null, 7, ids)).toBe(false);
  });
});

describe('useReticulumDiscussionReopen', () => {
  it('reads the discussion again once for a burst of opened replies', () => {
    const reload = vi.fn();
    renderHook(() =>
      useReticulumDiscussionReopen({
        enabled: true,
        groupId: '7',
        rootEventId: 'root-1',
        messages: shown,
        reload,
      })
    );
    emit({ groupId: 7, eventId: 'reply-1', payloadState: 'opened' });
    emit({ groupId: 7, eventId: 'root-1', payloadState: 'opened' });
    expect(reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(RETICULUM_DISCUSSION_REOPEN_DELAY_MS);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledWith('root-1');
    emit({ groupId: 7, eventId: 'other', payloadState: 'opened' });
    vi.advanceTimersByTime(RETICULUM_DISCUSSION_REOPEN_DELAY_MS);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('listens only while a discussion is open, and stops when it closes', () => {
    const reload = vi.fn();
    const { rerender, unmount } = renderHook(
      ({ rootEventId }) =>
        useReticulumDiscussionReopen({
          enabled: true,
          groupId: 7,
          rootEventId,
          messages: rootEventId ? shown : [],
          reload,
        }),
      { initialProps: { rootEventId: '' } }
    );
    expect(listeners).toHaveLength(0);
    rerender({ rootEventId: 'root-1' });
    expect(listeners).toHaveLength(1);
    emit({ groupId: 7, eventId: 'reply-1', payloadState: 'opened' });
    rerender({ rootEventId: '' });
    vi.advanceTimersByTime(RETICULUM_DISCUSSION_REOPEN_DELAY_MS);
    expect(reload).not.toHaveBeenCalled();
    expect(listeners).toHaveLength(0);
    unmount();
  });
});
