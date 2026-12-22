import { act, renderHook } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  memberGroupsAtom,
  qortalGroupMeshCallActiveAtom,
  qortalGroupMeshCallParticipantCountAtom,
} from '../atoms/global';
import {
  useQortalGroupCallSidebarActivitySync,
  WATCHED_GROUP_IDS_RESEND_AFTER_SHOWN_MS,
  WATCHED_GROUP_IDS_RESEND_DELAYS_MS,
} from './useQortalGroupCallSidebarActivitySync';

type ActivityPayload = {
  activeByGroupId: Record<string, boolean>;
  participantCountByGroupId?: Record<string, number>;
  maxParticipantsByGroupId?: Record<string, number>;
};

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

describe('useQortalGroupCallSidebarActivitySync', () => {
  const originalGroupCall = window.groupCall;
  let emit: ((payload: ActivityPayload) => void) | null;
  let setWatchedQortalGroupIds: ReturnType<typeof vi.fn>;

  const renderWithGroups = (groups: unknown[]) => {
    const store = createStore();
    store.set(memberGroupsAtom, groups as never[]);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );
    const view = renderHook(() => useQortalGroupCallSidebarActivitySync(), {
      wrapper,
    });
    return { store, ...view };
  };

  beforeEach(() => {
    emit = null;
    setWatchedQortalGroupIds = vi.fn(async () => ({
      success: true,
      activeByGroupId: {},
      participantCountByGroupId: {},
      maxParticipantsByGroupId: {},
    }));
    window.groupCall = {
      ...(originalGroupCall || {}),
      onQortalGroupCallActivity: (cb: (payload: ActivityPayload) => void) => {
        emit = cb;
        return () => {
          emit = null;
        };
      },
      setWatchedQortalGroupIds,
    } as any;
  });

  afterEach(() => {
    window.groupCall = originalGroupCall;
    vi.useRealTimers();
  });

  it('keeps the maps when an emit repeats the same activity', async () => {
    const { store, unmount } = renderWithGroups([{ groupId: 7 }]);
    await flush();
    act(() => {
      emit?.({
        activeByGroupId: { '7': true },
        participantCountByGroupId: { '7': 2 },
      });
    });
    const active = store.get(qortalGroupMeshCallActiveAtom);
    const counts = store.get(qortalGroupMeshCallParticipantCountAtom);
    expect(active).toEqual({ '7': true });
    act(() => {
      emit?.({
        activeByGroupId: { '7': true },
        participantCountByGroupId: { '7': 2 },
      });
    });
    expect(store.get(qortalGroupMeshCallActiveAtom)).toBe(active);
    expect(store.get(qortalGroupMeshCallParticipantCountAtom)).toBe(counts);
    act(() => {
      emit?.({
        activeByGroupId: { '7': true },
        participantCountByGroupId: { '7': 3 },
      });
    });
    expect(store.get(qortalGroupMeshCallActiveAtom)).toBe(active);
    expect(store.get(qortalGroupMeshCallParticipantCountAtom)).toEqual({
      '7': 3,
    });
    unmount();
  });

  it('sends the watch list again only when the group ids change', async () => {
    const { store, unmount } = renderWithGroups([
      { groupId: 7, timestamp: 1 },
      { groupId: 3, timestamp: 1 },
    ]);
    await flush();
    expect(setWatchedQortalGroupIds).toHaveBeenCalledTimes(1);
    expect(setWatchedQortalGroupIds).toHaveBeenLastCalledWith([3, 7]);

    // A new list with the same groups (a message arrived): nothing to send.
    act(() => {
      store.set(memberGroupsAtom, [
        { groupId: 3, timestamp: 2 },
        { groupId: 7, timestamp: 1 },
      ] as never[]);
    });
    await flush();
    expect(setWatchedQortalGroupIds).toHaveBeenCalledTimes(1);

    act(() => {
      store.set(memberGroupsAtom, [
        { groupId: 3, timestamp: 2 },
        { groupId: 7, timestamp: 1 },
        { groupId: 9, timestamp: 1 },
      ] as never[]);
    });
    await flush();
    expect(setWatchedQortalGroupIds).toHaveBeenCalledTimes(2);
    expect(setWatchedQortalGroupIds).toHaveBeenLastCalledWith([3, 7, 9]);
    unmount();
  });

  it('sends a list that was not accepted again, with the same groups', async () => {
    vi.useFakeTimers();
    setWatchedQortalGroupIds.mockResolvedValueOnce({
      success: false,
      error: 'GroupCall manager not running',
    });
    const { unmount } = renderWithGroups([{ groupId: 7 }]);
    await flush();
    expect(setWatchedQortalGroupIds).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(WATCHED_GROUP_IDS_RESEND_DELAYS_MS[0]);
    });
    expect(setWatchedQortalGroupIds).toHaveBeenCalledTimes(2);
    expect(setWatchedQortalGroupIds).toHaveBeenLastCalledWith([7]);

    // Accepted now: no further sends.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(setWatchedQortalGroupIds).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('sends the same list again a little after GO comes back on screen', async () => {
    vi.useFakeTimers();
    let visibility: DocumentVisibilityState = 'visible';
    const visibilitySpy = vi
      .spyOn(document, 'visibilityState', 'get')
      .mockImplementation(() => visibility);
    try {
      const { unmount } = renderWithGroups([{ groupId: 7 }]);
      await flush();
      expect(setWatchedQortalGroupIds).toHaveBeenCalledTimes(1);

      // Not during the resume itself.
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await flush();
      expect(setWatchedQortalGroupIds).toHaveBeenCalledTimes(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(
          WATCHED_GROUP_IDS_RESEND_AFTER_SHOWN_MS
        );
      });
      expect(setWatchedQortalGroupIds).toHaveBeenCalledTimes(2);
      expect(setWatchedQortalGroupIds).toHaveBeenLastCalledWith([7]);

      // Hidden again before it is due: nothing is sent.
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      visibility = 'hidden';
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(
          WATCHED_GROUP_IDS_RESEND_AFTER_SHOWN_MS * 2
        );
      });
      expect(setWatchedQortalGroupIds).toHaveBeenCalledTimes(2);

      // Unmounted: a later return on screen sends nothing.
      visibility = 'visible';
      unmount();
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(
          WATCHED_GROUP_IDS_RESEND_AFTER_SHOWN_MS * 2
        );
      });
      expect(setWatchedQortalGroupIds).toHaveBeenCalledTimes(2);
    } finally {
      visibilitySpy.mockRestore();
    }
  });
});
