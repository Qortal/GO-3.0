import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import type { ReactNode } from 'react';
import { memberGroupsAtom } from '../atoms/global';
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
  const hook = renderHook(() => useNotificationSettingsCache(), { wrapper });
  return { store, ...hook };
};

beforeEach(() => {
  settings.migrateNotificationSettings.mockClear();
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
});
