import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import type { ReactNode } from 'react';
import {
  DEFAULT_GLOBAL_NOTIF_FORM,
  globalNotificationFormAtom,
  memberGroupsAtom,
  notificationSettingsCacheAtom,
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

    // A timed mute redraws from ChatGroup's own timer; nothing else needs
    // to wake the phone while GO is open or in the background.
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
