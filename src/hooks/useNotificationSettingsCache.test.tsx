import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import type { ReactNode } from 'react';
import {
  DEFAULT_GLOBAL_NOTIF_FORM,
  globalNotificationFormAtom,
  groupChatHasUnreadExcludingMutedAtom,
  memberGroupsAtom,
  muteExpiryTickAtom,
  notificationSettingsCacheAtom,
  reticulumChatSummariesAtom,
  userInfoAtom,
} from '../atoms/global';
import { useNotificationSettingsCache } from './useNotificationSettingsCache';

const settings = vi.hoisted(() => ({
  migrateNotificationSettings: vi.fn(async () => ({
    unresolvedGroupIds: [] as string[],
    complete: true,
  })),
  getGlobalNotificationSettings: vi.fn(async () => ({
    pushLevel: 'mentions',
    suppressEveryoneHere: false,
    notifyOnReplies: true,
    notifyOnReactions: true,
    version: 1,
  })),
  getGroupNotificationStore: vi.fn(async () => ({ channels: {} })),
}));

vi.mock('../utils/qChatNotificationSettings', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../utils/qChatNotificationSettings')
  >()),
  ...settings,
}));

/** Lets the hook's chained awaits settle. */
const flush = () =>
  act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });

const renderCache = (memberGroups: unknown[] = [{ groupId: 1 }]) => {
  const store = createStore();
  store.set(memberGroupsAtom, memberGroups as never);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  const hook = renderHook(
    ({
      account,
      membershipsAppliedKey,
    }: {
      account?: string;
      membershipsAppliedKey: string;
    }) => useNotificationSettingsCache({ account, membershipsAppliedKey }),
    { wrapper, initialProps: { membershipsAppliedKey: '' } }
  );
  return { store, ...hook };
};

const unresolved = (ids: string[]) => ({
  unresolvedGroupIds: ids,
  complete: ids.length === 0,
});

beforeEach(() => {
  settings.migrateNotificationSettings.mockReset();
  settings.migrateNotificationSettings.mockImplementation(async () =>
    unresolved([])
  );
  settings.getGlobalNotificationSettings.mockClear();
  settings.getGroupNotificationStore.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useNotificationSettingsCache', () => {
  it('keeps no timer or page-visibility listener running', async () => {
    vi.useFakeTimers();
    const addListener = vi.spyOn(document, 'addEventListener');
    const { unmount } = renderCache();
    await flush();

    // Without a timed mute nothing needs to wake the phone while GO is open
    // or in the background.
    expect(vi.getTimerCount()).toBe(0);
    expect(
      addListener.mock.calls.some(([type]) => type === 'visibilitychange')
    ).toBe(false);
    unmount();
  });

  it('moves the old settings again once the chat engine has the memberships', async () => {
    // The engine lists no channels before it knows the memberships, so the
    // first pass cannot move the group's old mute.
    settings.migrateNotificationSettings.mockImplementationOnce(async () =>
      unresolved(['1'])
    );
    const { rerender, store } = renderCache([{ groupId: 1 }, { groupId: 2 }]);
    await flush();
    expect(settings.migrateNotificationSettings).toHaveBeenCalledTimes(1);

    rerender({ membershipsAppliedKey: 'Qme:1,2' });
    await flush();
    expect(settings.migrateNotificationSettings).toHaveBeenCalledTimes(2);
    expect(settings.migrateNotificationSettings).toHaveBeenLastCalledWith([
      1, 2,
    ]);
    expect(Object.keys(store.get(notificationSettingsCacheAtom))).toEqual([
      '1',
      '2',
    ]);

    // A new sync of the same memberships: nothing is left to move.
    rerender({ membershipsAppliedKey: '' });
    rerender({ membershipsAppliedKey: 'Qme:1,2' });
    await flush();
    expect(settings.migrateNotificationSettings).toHaveBeenCalledTimes(2);
  });

  it('does not run the move again when the first pass moved everything', async () => {
    const { rerender } = renderCache();
    await flush();
    rerender({ membershipsAppliedKey: 'Qme:1' });
    await flush();
    expect(settings.migrateNotificationSettings).toHaveBeenCalledTimes(1);
  });

  it('starts the second pass only after the first one ends', async () => {
    let finishFirst: (value: ReturnType<typeof unresolved>) => void = () => {};
    settings.migrateNotificationSettings.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishFirst = resolve;
        })
    );
    const { rerender } = renderCache();
    await flush();
    rerender({ membershipsAppliedKey: 'Qme:1' });
    await flush();
    expect(settings.migrateNotificationSettings).toHaveBeenCalledTimes(1);

    finishFirst(unresolved(['1']));
    await flush();
    expect(settings.migrateNotificationSettings).toHaveBeenCalledTimes(2);
  });

  describe('the end of a timed mute', () => {
    const MINUTE = 60_000;
    const DAY = 24 * 60 * MINUTE;
    const muted = (until: number | null, channel = 'general') => ({
      channels: { [channel]: { mutedUntil: until } },
    });

    beforeEach(() => {
      vi.useFakeTimers();
    });

    /** The hook with these groups' settings loaded. */
    const renderMuted = async (stores: Record<string, unknown>) => {
      settings.getGroupNotificationStore.mockImplementation(
        (async (id: string | number) =>
          stores[String(id)] ?? { channels: {} }) as never
      );
      const view = renderCache(
        Object.keys(stores).map((id) => ({ groupId: Number(id) }))
      );
      await flush();
      return view;
    };

    afterEach(() => {
      settings.getGroupNotificationStore.mockImplementation(async () => ({
        channels: {},
      }));
    });

    it('is counted once, with one timer for the next mute to end', async () => {
      const now = Date.now();
      const { store } = await renderMuted({
        '1': muted(now + 15 * MINUTE),
        '2': muted(now + 60 * MINUTE),
        '3': muted(null),
      });
      expect(vi.getTimerCount()).toBe(1);

      vi.advanceTimersByTime(15 * MINUTE - 1);
      expect(store.get(muteExpiryTickAtom)).toBe(0);
      vi.advanceTimersByTime(1_000);
      expect(store.get(muteExpiryTickAtom)).toBe(1);

      // Then it waits for the one after it.
      expect(vi.getTimerCount()).toBe(1);
      vi.advanceTimersByTime(45 * MINUTE);
      expect(store.get(muteExpiryTickAtom)).toBe(2);
      // The last one lasts until the user ends it.
      expect(vi.getTimerCount()).toBe(0);
    });

    it('brings back the dot on the Chat button', async () => {
      const { store } = await renderMuted({
        '1': muted(Date.now() + 15 * MINUTE),
      });
      store.set(userInfoAtom, { address: 'Qme' } as never);
      store.set(reticulumChatSummariesAtom, {
        '1': {
          groupId: 1,
          unreadCount: 1,
          mentionCount: 1,
          channels: [{ channelId: 'general', unreadCount: 1, mentionCount: 1 }],
        },
      } as never);
      const seen: boolean[] = [];
      store.sub(groupChatHasUnreadExcludingMutedAtom, () => {
        seen.push(store.get(groupChatHasUnreadExcludingMutedAtom));
      });
      expect(store.get(groupChatHasUnreadExcludingMutedAtom)).toBe(false);

      vi.advanceTimersByTime(15 * MINUTE + 1_000);
      expect(seen).toEqual([true]);
    });

    it('waits through a mute longer than one timer can last', async () => {
      const { store } = await renderMuted({
        '1': muted(Date.now() + 40 * DAY),
      });
      vi.advanceTimersByTime(39 * DAY);
      expect(store.get(muteExpiryTickAtom)).toBe(0);
      expect(vi.getTimerCount()).toBe(1);
      vi.advanceTimersByTime(DAY + 1_000);
      expect(store.get(muteExpiryTickAtom)).toBe(1);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('follows a mute set or lifted meanwhile', async () => {
      const { store } = await renderMuted({ '1': { channels: {} } });
      expect(vi.getTimerCount()).toBe(0);

      store.set(notificationSettingsCacheAtom, {
        '1': muted(Date.now() + 15 * MINUTE),
      } as never);
      expect(vi.getTimerCount()).toBe(1);

      store.set(notificationSettingsCacheAtom, {
        '1': muted(0),
      } as never);
      expect(vi.getTimerCount()).toBe(0);
      vi.advanceTimersByTime(60 * MINUTE);
      expect(store.get(muteExpiryTickAtom)).toBe(0);
    });

    it('is not lost when other settings arrive at that moment', async () => {
      const ends = Date.now() + 15 * MINUTE;
      const { store } = await renderMuted({ '1': muted(ends), '2': muted(0) });
      vi.setSystemTime(ends + 100);
      store.set(notificationSettingsCacheAtom, (previous) => ({
        ...previous,
        '2': muted(ends + DAY) as never,
      }));
      expect(store.get(muteExpiryTickAtom)).toBe(1);
      expect(vi.getTimerCount()).toBe(1);
    });

    it('is noticed on the return to GO after the phone slept', async () => {
      // Timers stand still while the phone sleeps: only the clock moves on.
      const ends = Date.now() + 8 * 60 * MINUTE;
      const { store } = await renderMuted({
        '1': muted(ends),
        '2': muted(ends + DAY),
      });
      const visibility = vi.spyOn(document, 'visibilityState', 'get');
      visibility.mockReturnValue('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
      vi.setSystemTime(ends + 60 * MINUTE);
      expect(store.get(muteExpiryTickAtom)).toBe(0);

      visibility.mockReturnValue('visible');
      document.dispatchEvent(new Event('visibilitychange'));
      expect(store.get(muteExpiryTickAtom)).toBe(1);
      // The next one is awaited from the right time.
      expect(vi.getTimerCount()).toBe(1);
      vi.advanceTimersByTime(DAY - 60 * MINUTE + 1_000);
      expect(store.get(muteExpiryTickAtom)).toBe(2);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('changes nothing on a return to GO before it', async () => {
      const { store } = await renderMuted({
        '1': muted(Date.now() + 15 * MINUTE),
      });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(store.get(muteExpiryTickAtom)).toBe(0);
      expect(vi.getTimerCount()).toBe(1);
    });

    it('listens for the return only while a timed mute is on', async () => {
      const listeners = new Set<unknown>();
      const { addEventListener, removeEventListener } = document;
      vi.spyOn(document, 'addEventListener').mockImplementation(
        (type: string, listener: never) => {
          if (type === 'visibilitychange') listeners.add(listener);
          addEventListener.call(document, type, listener);
        }
      );
      vi.spyOn(document, 'removeEventListener').mockImplementation(
        (type: string, listener: never) => {
          if (type === 'visibilitychange') listeners.delete(listener);
          removeEventListener.call(document, type, listener);
        }
      );
      const { store, unmount } = await renderMuted({ '1': muted(null) });
      expect(listeners.size).toBe(0);

      const timed = { '1': muted(Date.now() + 15 * MINUTE) } as never;
      store.set(notificationSettingsCacheAtom, timed);
      expect(listeners.size).toBe(1);
      store.set(notificationSettingsCacheAtom, { '1': muted(0) } as never);
      expect(listeners.size).toBe(0);

      store.set(notificationSettingsCacheAtom, timed);
      expect(listeners.size).toBe(1);
      unmount();
      expect(listeners.size).toBe(0);
    });

    it('leaves no timer behind', async () => {
      const { store, unmount } = await renderMuted({
        '1': muted(Date.now() + 15 * MINUTE),
      });
      unmount();
      expect(vi.getTimerCount()).toBe(0);
      store.set(notificationSettingsCacheAtom, {
        '1': muted(Date.now() + 15 * MINUTE),
      } as never);
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('the Q-Chat settings notification form', () => {
    // Each account's stored settings ('getUserSettings' reads the account
    // signed in now).
    const stored: Record<string, Record<string, unknown>> = {
      Qa: {
        'q-chat-notif-global': {
          pushLevel: 'none',
          suppressEveryoneHere: true,
          notifyOnReplies: false,
          notifyOnReactions: true,
          version: 3,
        },
        'q-chat-notification-group-defaults': {
          notifyOnWelcomePosts: false,
          hideMutedChannels: true,
        },
      },
      Qb: {},
    };
    let signedIn = 'Qa';

    beforeEach(() => {
      signedIn = 'Qa';
      settings.getGlobalNotificationSettings.mockImplementation(async () => ({
        pushLevel: 'mentions',
        suppressEveryoneHere: false,
        notifyOnReplies: true,
        notifyOnReactions: true,
        version: 1,
        ...(stored[signedIn]['q-chat-notif-global'] as object),
      }));
      window.sendMessage = vi.fn(async (action: string, data?: unknown) =>
        action === 'getUserSettings'
          ? (stored[signedIn][(data as { key: string }).key] ?? null)
          : null
      );
    });

    afterEach(() => {
      delete (window as { sendMessage?: unknown }).sendMessage;
    });

    it("shows each account's own choices", async () => {
      const { rerender, store } = renderCache([]);
      rerender({ account: 'Qa', membershipsAppliedKey: '' });
      await flush();
      expect(store.get(globalNotificationFormAtom)).toEqual({
        pushLevel: 'none',
        suppressEveryoneHere: true,
        notifyOnReplies: false,
        notifyOnReactions: true,
        notifyOnWelcomePosts: false,
        hideMutedChannels: true,
      });

      signedIn = 'Qb';
      rerender({ account: 'Qb', membershipsAppliedKey: '' });
      await flush();
      expect(store.get(globalNotificationFormAtom)).toEqual(
        DEFAULT_GLOBAL_NOTIF_FORM
      );

      rerender({ account: '', membershipsAppliedKey: '' });
      await flush();
      expect(store.get(globalNotificationFormAtom)).toEqual(
        DEFAULT_GLOBAL_NOTIF_FORM
      );
    });

    it('keeps a form applied while it loaded', async () => {
      const { rerender, store } = renderCache([]);
      rerender({ account: 'Qa', membershipsAppliedKey: '' });
      const applied = {
        ...DEFAULT_GLOBAL_NOTIF_FORM,
        pushLevel: 'all' as const,
      };
      store.set(globalNotificationFormAtom, applied);
      await flush();
      expect(store.get(globalNotificationFormAtom)).toBe(applied);
    });
  });
});
