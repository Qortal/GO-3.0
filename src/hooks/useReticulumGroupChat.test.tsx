import { act, renderHook, waitFor } from '@testing-library/react';
import { Activity, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPrimaryNamesForAddresses } from '../components/Group/groupApi';
import { resetChatWarmCacheForTests } from '../reticulumChat/chatWarmCache';
import { useReticulumGroupChat } from './useReticulumGroupChat';

vi.mock('../components/Group/groupApi', () => ({
  getPrimaryNamesForAddresses: vi.fn(async () => ({})),
}));

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
};

type SilencePayload = {
  ownerAddress: string;
  targetAddress: string;
  scopeType: 'group' | 'dm';
  scopeId: string;
  expiresAt: number | null;
  active: boolean;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function event(eventId: string, channelId: string, timestamp: number) {
  return {
    eventId,
    groupId: 42,
    channelId,
    timestamp,
    authorAddress: 'Qauthor',
    eventType: 'message',
  };
}

describe('useReticulumGroupChat', () => {
  let listeners: Array<(payload: { event: unknown }) => void>;
  let silenceListeners: Array<(payload: SilencePayload) => void>;
  let getMessageHistory: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    listeners = [];
    silenceListeners = [];
    getMessageHistory = vi.fn();
    vi.mocked(getPrimaryNamesForAddresses).mockResolvedValue({});
    Object.defineProperty(window, 'reticulumChat', {
      configurable: true,
      value: {
        isEnabled: vi.fn(async () => true),
        subscribeGroup: vi.fn(async () => ({ success: true })),
        subscribeChannel: vi.fn(async () => ({ success: true })),
        unsubscribeChannel: vi.fn(async () => ({ success: true })),
        getMessageHistory,
        onEvent: vi.fn((listener: (payload: { event: unknown }) => void) => {
          listeners.push(listener);
          return () => {
            listeners = listeners.filter((candidate) => candidate !== listener);
          };
        }),
        onTyping: vi.fn(() => () => undefined),
        onSilenceChanged: vi.fn(
          (listener: (payload: SilencePayload) => void) => {
            silenceListeners.push(listener);
            return () => {
              silenceListeners = silenceListeners.filter(
                (candidate) => candidate !== listener
              );
            };
          }
        ),
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('scopes initial-history readiness to the active channel', async () => {
    const alphaHistory = deferred<unknown[]>();
    const betaHistory = deferred<unknown[]>();
    getMessageHistory.mockImplementation(
      (_groupId: number, channelId: string) =>
        channelId === 'alpha' ? alphaHistory.promise : betaHistory.promise
    );
    const { result, rerender } = renderHook(
      ({ channelId }) => useReticulumGroupChat(42, channelId),
      { initialProps: { channelId: 'alpha' } }
    );

    await waitFor(() => expect(getMessageHistory).toHaveBeenCalledTimes(1));
    expect(result.current.initialHistoryReady).toBe(false);

    await act(async () => {
      alphaHistory.resolve([event('alpha-current', 'alpha', 200)]);
      await alphaHistory.promise;
    });
    await waitFor(() => expect(result.current.initialHistoryReady).toBe(true));

    rerender({ channelId: 'beta' });
    expect(result.current.initialHistoryReady).toBe(false);

    await act(async () => {
      betaHistory.resolve([event('beta-current', 'beta', 300)]);
      await betaHistory.promise;
    });
    await waitFor(() => expect(result.current.initialHistoryReady).toBe(true));
  });

  it('does not overwrite a live message that arrives during initial history', async () => {
    const initialHistory = deferred<unknown[]>();
    getMessageHistory.mockReturnValue(initialHistory.promise);
    const { result } = renderHook(() => useReticulumGroupChat(42, 'general'));
    await waitFor(() => expect(getMessageHistory).toHaveBeenCalledTimes(1));

    act(() => {
      listeners[0]({ event: event('live-during-history', 'general', 300) });
    });
    await waitFor(
      () =>
        expect(
          result.current.events.map((item: any) => item.eventId)
        ).toContain('live-during-history'),
      { timeout: 1200 }
    );

    await act(async () => {
      initialHistory.resolve([event('initial-history', 'general', 200)]);
      await initialHistory.promise;
    });
    expect(result.current.events.map((item: any) => item.eventId)).toEqual([
      'initial-history',
      'live-during-history',
    ]);
  });

  it('does not merge an older page after switching channels', async () => {
    const olderPage = deferred<unknown[]>();
    getMessageHistory.mockImplementation(
      (
        _groupId: number,
        channelId: string,
        _limit: number,
        options?: object
      ) => {
        if (options) return olderPage.promise;
        return Promise.resolve([
          channelId === 'alpha'
            ? event('alpha-current', 'alpha', 200)
            : event('beta-current', 'beta', 300),
        ]);
      }
    );
    const { result, rerender } = renderHook(
      ({ channelId }) => useReticulumGroupChat(42, channelId),
      { initialProps: { channelId: 'alpha' } }
    );
    await waitFor(() => {
      expect(result.current.events).toEqual([
        expect.objectContaining({ eventId: 'alpha-current' }),
      ]);
    });

    let loadPromise!: Promise<{ added: number }>;
    act(() => {
      loadPromise = result.current.loadOlder();
    });
    rerender({ channelId: 'beta' });
    await waitFor(() => {
      expect(result.current.events).toEqual([
        expect.objectContaining({ eventId: 'beta-current' }),
      ]);
    });

    await act(async () => {
      olderPage.resolve([event('alpha-older', 'alpha', 100)]);
      await loadPromise;
    });
    expect(result.current.events).toEqual([
      expect.objectContaining({ eventId: 'beta-current' }),
    ]);
  });

  it('keeps older pagination available after a page adds messages', async () => {
    getMessageHistory
      .mockResolvedValueOnce([event('current', 'general', 200)])
      .mockResolvedValueOnce([event('older', 'general', 100)]);
    const { result } = renderHook(() => useReticulumGroupChat(42, 'general'));
    await waitFor(() => {
      expect(result.current.events).toHaveLength(1);
    });

    await act(async () => {
      await result.current.loadOlder();
    });
    expect(result.current.events.map((item: any) => item.eventId)).toEqual([
      'older',
      'current',
    ]);
    expect(result.current.hasOlder).toBe(true);
  });

  it('uses the oldest message rather than a reaction as the history cursor', async () => {
    getMessageHistory
      .mockResolvedValueOnce([
        {
          ...event('reaction-with-skewed-time', 'general', 50),
          eventType: 'reaction_add',
          targetEventId: 'current',
        },
        event('current', 'general', 200),
      ])
      .mockResolvedValueOnce([event('older', 'general', 100)]);
    const { result } = renderHook(() => useReticulumGroupChat(42, 'general'));
    await waitFor(() => expect(result.current.events).toHaveLength(2));

    await act(async () => {
      await result.current.loadOlder();
    });

    expect(getMessageHistory).toHaveBeenLastCalledWith(
      42,
      'general',
      100,
      expect.objectContaining({
        beforeEventId: 'current',
        beforeTimestamp: 200,
      })
    );
  });

  it('treats a transient membership history rejection as empty state', async () => {
    getMessageHistory.mockRejectedValueOnce(
      new Error('Local user is not a member of this group')
    );
    const { result } = renderHook(() => useReticulumGroupChat(42, 'general'));

    await waitFor(() => {
      expect(getMessageHistory).toHaveBeenCalledTimes(1);
      expect(result.current.events).toEqual([]);
      expect(result.current.hasOlder).toBe(false);
    });
  });

  it('does not expose the retained previous-channel snapshot after a new-channel history failure', async () => {
    getMessageHistory.mockImplementation(
      (_groupId: number, channelId: string) =>
        channelId === 'alpha'
          ? Promise.resolve([event('alpha-current', 'alpha', 200)])
          : Promise.reject(new Error('history unavailable'))
    );
    const { result, rerender } = renderHook(
      ({ channelId }) => useReticulumGroupChat(42, channelId),
      { initialProps: { channelId: 'alpha' } }
    );
    await waitFor(() =>
      expect(result.current.events).toEqual([
        expect.objectContaining({ eventId: 'alpha-current' }),
      ])
    );

    rerender({ channelId: 'beta' });
    expect(result.current.initialHistoryReady).toBe(false);

    await waitFor(() => {
      expect(result.current.initialHistoryReady).toBe(true);
      expect(result.current.events).toEqual([]);
    });
  });

  it('shows a live event without waiting for primary-name lookup', async () => {
    getMessageHistory.mockResolvedValue([]);
    const names = deferred<Record<string, string>>();
    vi.mocked(getPrimaryNamesForAddresses).mockReturnValueOnce(names.promise);
    const { result } = renderHook(() => useReticulumGroupChat(42, 'general'));
    await waitFor(() => expect(listeners).toHaveLength(1));

    act(() => {
      listeners[0]({ event: event('live-reply', 'general', 400) });
    });

    await waitFor(
      () => {
        expect(result.current.events).toEqual([
          expect.objectContaining({ eventId: 'live-reply' }),
        ]);
      },
      { timeout: 1200 }
    );

    await act(async () => {
      names.resolve({ Qauthor: 'Author' });
      await names.promise;
    });
    await waitFor(() => {
      expect(result.current.events).toEqual([
        expect.objectContaining({
          eventId: 'live-reply',
          senderName: 'Author',
        }),
      ]);
    });
  });

  it('replaces a pending event when local privileged validation succeeds', async () => {
    getMessageHistory.mockResolvedValue([
      {
        ...event('pending-mention', 'general', 450),
        privilegedMentionAuthorized: undefined,
      },
    ]);
    const { result } = renderHook(() => useReticulumGroupChat(42, 'general'));
    await waitFor(() => expect(result.current.events).toHaveLength(1));

    act(() => {
      listeners[0]({
        event: {
          ...event('pending-mention', 'general', 450),
          privilegedMentionAuthorized: true,
        },
      });
    });

    await waitFor(
      () => {
        expect(result.current.events).toEqual([
          expect.objectContaining({
            eventId: 'pending-mention',
            privilegedMentionAuthorized: true,
          }),
        ]);
      },
      { timeout: 1200 }
    );
  });

  it('replaces a known event when the engine sends it opened', async () => {
    getMessageHistory.mockResolvedValue([
      { ...event('sealed', 'general', 460), payloadState: 'waiting_key' },
    ]);
    const { result } = renderHook(() => useReticulumGroupChat(42, 'general'));
    await waitFor(() => expect(result.current.events).toHaveLength(1));

    act(() => {
      listeners[0]({
        event: {
          ...event('sealed', 'general', 460),
          payloadState: 'opened',
          openedPayload: '{"messageText":"opened text"}',
        },
      });
    });

    await waitFor(
      () => {
        expect(result.current.events).toEqual([
          expect.objectContaining({
            eventId: 'sealed',
            payloadState: 'opened',
            openedPayload: '{"messageText":"opened text"}',
          }),
        ]);
      },
      { timeout: 1200 }
    );
  });

  it('drops the opened text when a newer copy of the event no longer has it', async () => {
    getMessageHistory.mockResolvedValue([
      {
        ...event('sealed', 'general', 470),
        payloadState: 'opened',
        openedPayload: '{"messageText":"opened text"}',
      },
    ]);
    const { result } = renderHook(() => useReticulumGroupChat(42, 'general'));
    await waitFor(() => expect(result.current.events).toHaveLength(1));

    act(() => {
      listeners[0]({
        event: {
          ...event('sealed', 'general', 470),
          payloadState: 'waiting_key',
        },
      });
    });

    await waitFor(
      () => {
        expect(result.current.events[0]).toMatchObject({
          payloadState: 'waiting_key',
        });
      },
      { timeout: 1200 }
    );
    expect(
      (result.current.events[0] as { openedPayload?: string }).openedPayload
    ).toBeUndefined();
  });

  it.each(['before', 'after'])(
    'takes over that an own message is followed, told %s it was added',
    async (told) => {
      getMessageHistory.mockResolvedValue([]);
      const own = event('own', 'general', 300);
      const tell = () =>
        listeners[0]({ event: { ...own, localPostDeliverySince: 300 } });
      Object.assign(window.reticulumChat, {
        publishEvent: vi.fn(async () => {
          if (told === 'before') tell();
          return { success: true };
        }),
      });
      const { result } = renderHook(() => useReticulumGroupChat(42, 'general'));
      await waitFor(() =>
        expect(result.current.initialHistoryReady).toBe(true)
      );
      await act(() => result.current.publishEvent(own));
      if (told === 'after') act(tell);
      await waitFor(() =>
        expect(result.current.events).toEqual([
          expect.objectContaining({
            eventId: 'own',
            localPostDeliverySince: 300,
          }),
        ])
      );
    }
  );

  it('keeps the opened copy when names resolve for an older copy of the event', async () => {
    const historyNames = deferred<Record<string, string>>();
    const liveNames = deferred<Record<string, string>>();
    vi.mocked(getPrimaryNamesForAddresses).mockClear();
    vi.mocked(getPrimaryNamesForAddresses)
      .mockReturnValueOnce(historyNames.promise)
      .mockReturnValueOnce(liveNames.promise);
    getMessageHistory.mockResolvedValue([
      { ...event('sealed', 'general', 480), payloadState: 'waiting_key' },
    ]);
    const { result } = renderHook(() => useReticulumGroupChat(42, 'general'));
    await waitFor(() => expect(result.current.events).toHaveLength(1));

    act(() => {
      listeners[0]({
        event: {
          ...event('sealed', 'general', 480),
          payloadState: 'opened',
          openedPayload: '{"messageText":"opened text"}',
        },
      });
    });
    await waitFor(
      () =>
        expect(result.current.events[0]).toMatchObject({
          payloadState: 'opened',
        }),
      { timeout: 1200 }
    );
    await waitFor(() =>
      expect(
        vi.mocked(getPrimaryNamesForAddresses).mock.calls.length
      ).toBeGreaterThanOrEqual(2)
    );

    // The history copy's names arrive after the opened copy replaced it.
    await act(async () => {
      historyNames.resolve({ Qauthor: 'Publisher' });
      await historyNames.promise;
    });
    await act(async () => {
      liveNames.resolve({ Qauthor: 'Publisher' });
      await liveNames.promise;
    });

    await waitFor(() =>
      expect(result.current.events[0]).toMatchObject({
        senderName: 'Publisher',
      })
    );
    expect(result.current.events[0]).toMatchObject({
      payloadState: 'opened',
      openedPayload: '{"messageText":"opened text"}',
    });
  });

  describe('when a message expires', () => {
    const EXPIRES_AT = 1_900_000_000_000;
    const published = event('new', 'general', 490);
    // What the engine hands on: the event with what only it knows about it.
    const fromMain = {
      ...published,
      expiresAt: EXPIRES_AT,
      payloadState: 'plain',
    };
    const shown = { eventId: 'new', expiresAt: EXPIRES_AT };

    const openChat = async () => {
      getMessageHistory.mockResolvedValue([]);
      const publishEvent = vi.fn(async () => ({ success: true }));
      Object.assign(window.reticulumChat as object, { publishEvent });
      const { result } = renderHook(() => useReticulumGroupChat(42, 'general'));
      await waitFor(() =>
        expect(result.current.initialHistoryReady).toBe(true)
      );
      return result;
    };

    it('is known of one that was just sent from here', async () => {
      const result = await openChat();
      await act(async () => {
        await result.current.publishEvent(published);
      });
      expect(result.current.events).toHaveLength(1);
      act(() => listeners[0]({ event: fromMain }));
      await waitFor(
        () =>
          expect(result.current.events).toEqual([
            expect.objectContaining(shown),
          ]),
        { timeout: 1200 }
      );
    });

    it('stays known when the name of its sender comes last', async () => {
      const names = deferred<Record<string, string>>();
      vi.mocked(getPrimaryNamesForAddresses).mockReturnValue(names.promise);
      const result = await openChat();
      await act(async () => {
        await result.current.publishEvent(published);
      });
      act(() => listeners[0]({ event: fromMain }));
      await waitFor(
        () => expect(result.current.events[0]).toMatchObject(shown),
        { timeout: 1200 }
      );
      await act(async () => {
        names.resolve({ Qauthor: 'Publisher' });
        await names.promise;
      });
      await waitFor(() =>
        expect(result.current.events[0]).toMatchObject({
          senderName: 'Publisher',
        })
      );
      expect(result.current.events[0]).toMatchObject(shown);
    });

    it('is forgotten when the engine says that it no longer does', async () => {
      getMessageHistory.mockResolvedValue([fromMain]);
      const { result } = renderHook(() => useReticulumGroupChat(42, 'general'));
      await waitFor(() =>
        expect(result.current.events[0]).toMatchObject(shown)
      );
      act(() => listeners[0]({ event: { ...fromMain, expiresAt: null } }));
      await waitFor(
        () =>
          expect(result.current.events[0]).toMatchObject({ expiresAt: null }),
        { timeout: 1200 }
      );
    });
  });

  it('does not restore stale history after a silence change', async () => {
    const staleHistory = deferred<unknown[]>();
    getMessageHistory
      .mockReturnValueOnce(staleHistory.promise)
      .mockResolvedValueOnce([]);
    const { result } = renderHook(() => useReticulumGroupChat(42, 'general'));
    await waitFor(() => expect(silenceListeners).toHaveLength(1));

    act(() => {
      silenceListeners[0]({
        ownerAddress: 'Qowner',
        targetAddress: 'Qauthor',
        scopeType: 'group',
        scopeId: '42',
        expiresAt: null,
        active: true,
      });
    });
    await waitFor(() => expect(getMessageHistory).toHaveBeenCalledTimes(2));

    await act(async () => {
      staleHistory.resolve([event('stale-hidden', 'general', 100)]);
      await staleHistory.promise;
    });

    expect(result.current.events).toEqual([]);
  });

  it('removes an already visible hidden-author message immediately', async () => {
    const refreshedHistory = deferred<unknown[]>();
    getMessageHistory
      .mockResolvedValueOnce([event('visible-before-hide', 'general', 100)])
      .mockReturnValueOnce(refreshedHistory.promise);
    const { result } = renderHook(() => useReticulumGroupChat(42, 'general'));
    await waitFor(() => {
      expect(result.current.events).toEqual([
        expect.objectContaining({ eventId: 'visible-before-hide' }),
      ]);
    });

    act(() => {
      silenceListeners[0]({
        ownerAddress: 'Qowner',
        targetAddress: 'Qauthor',
        scopeType: 'group',
        scopeId: '42',
        expiresAt: null,
        active: true,
      });
    });

    expect(result.current.events).toEqual([]);
    expect(result.current.visibilityChange).toEqual({
      groupId: 42,
      targetAddress: 'Qauthor',
      active: true,
      revision: 1,
    });
    await act(async () => {
      refreshedHistory.resolve([]);
      await refreshedHistory.promise;
    });
  });

  it('opens an anchored window and paginates forward with that window cursor', async () => {
    const getMessageHistoryPage = vi.fn(
      async (
        _groupId: number,
        _channelId: string,
        _limit: number,
        options?: { afterTimestamp?: number; afterEventId?: string }
      ) =>
        options?.afterTimestamp
          ? {
              events: [event('after-page', 'general', 300)],
              oldestCursor: { eventId: 'after-page', timestamp: 300 },
              newestCursor: { eventId: 'after-page', timestamp: 300 },
              hasMore: false,
            }
          : {
              events: [event('latest', 'general', 500)],
              oldestCursor: { eventId: 'latest', timestamp: 500 },
              newestCursor: { eventId: 'latest', timestamp: 500 },
              hasMore: true,
            }
    );
    const getMessageWindowPageAroundEvent = vi.fn(async () => ({
      events: [
        event('around-before', 'general', 100),
        event('around-target', 'general', 110),
        event('around-after', 'general', 120),
      ],
      oldestCursor: { eventId: 'around-before', timestamp: 100 },
      newestCursor: { eventId: 'around-after', timestamp: 120 },
      hasOlder: true,
      hasNewer: true,
    }));
    Object.assign(window.reticulumChat as any, {
      getMessageHistoryPage,
      getMessageWindowPageAroundEvent,
    });

    const { result } = renderHook(() => useReticulumGroupChat(42, 'general'));
    await waitFor(() => expect(result.current.initialHistoryReady).toBe(true));

    await act(async () => {
      await result.current.openAroundEvent('around-target');
    });
    expect(result.current.historyMode).toBe('anchored');
    expect(result.current.hasOlder).toBe(true);
    expect(result.current.hasNewer).toBe(true);
    expect(result.current.events.map((item: any) => item.eventId)).toEqual([
      'around-before',
      'around-target',
      'around-after',
    ]);

    await act(async () => {
      await result.current.loadNewer();
    });
    expect(getMessageHistoryPage).toHaveBeenLastCalledWith(
      42,
      'general',
      100,
      expect.objectContaining({
        afterEventId: 'around-after',
        afterTimestamp: 120,
      })
    );
    expect(result.current.hasNewer).toBe(false);
    expect(result.current.historyMode).toBe('latest');
    expect(result.current.events.map((item: any) => item.eventId)).toEqual([
      'around-before',
      'around-target',
      'around-after',
      'after-page',
    ]);
  });

  it('keeps live root messages behind the newer boundary while applying visible reactions', async () => {
    Object.assign(window.reticulumChat as any, {
      getMessageWindowPageAroundEvent: vi.fn(async () => ({
        events: [event('around-target', 'general', 110)],
        oldestCursor: { eventId: 'around-target', timestamp: 110 },
        newestCursor: { eventId: 'around-target', timestamp: 110 },
        hasOlder: false,
        hasNewer: true,
      })),
    });
    getMessageHistory.mockResolvedValue([event('latest', 'general', 500)]);
    const { result } = renderHook(() => useReticulumGroupChat(42, 'general'));
    await waitFor(() => expect(result.current.initialHistoryReady).toBe(true));
    await act(async () => {
      await result.current.openAroundEvent('around-target');
    });

    act(() => {
      listeners[0]({ event: event('older-root', 'general', 100) });
      listeners[0]({ event: event('live-root', 'general', 600) });
      listeners[0]({
        event: {
          ...event('visible-reaction', 'general', 601),
          eventType: 'reaction_add',
          targetEventId: 'around-target',
        },
      });
    });

    await waitFor(
      () => {
        expect(result.current.events.map((item: any) => item.eventId)).toEqual([
          'older-root',
          'around-target',
          'visible-reaction',
        ]);
      },
      { timeout: 1200 }
    );
    expect(result.current.hasOlder).toBe(true);
    expect(result.current.hasNewer).toBe(true);
  });

  it('ignores a stale search window when a newer search finishes first', async () => {
    getMessageHistory.mockResolvedValue([event('latest', 'general', 500)]);
    const firstWindow = deferred<any>();
    const secondWindow = deferred<any>();
    const getMessageWindowPageAroundEvent = vi
      .fn()
      .mockReturnValueOnce(firstWindow.promise)
      .mockReturnValueOnce(secondWindow.promise);
    Object.assign(window.reticulumChat as any, {
      getMessageWindowPageAroundEvent,
    });
    const { result } = renderHook(() => useReticulumGroupChat(42, 'general'));
    await waitFor(() => expect(result.current.initialHistoryReady).toBe(true));

    let firstResult!: Promise<{ success: boolean }>;
    let secondResult!: Promise<{ success: boolean }>;
    act(() => {
      firstResult = result.current.openAroundEvent('first-target');
      secondResult = result.current.openAroundEvent('second-target');
    });
    await act(async () => {
      secondWindow.resolve({
        events: [event('second-target', 'general', 300)],
        oldestCursor: { eventId: 'second-target', timestamp: 300 },
        newestCursor: { eventId: 'second-target', timestamp: 300 },
        hasOlder: true,
        hasNewer: true,
      });
      await secondResult;
      firstWindow.resolve({
        events: [event('first-target', 'general', 200)],
        oldestCursor: { eventId: 'first-target', timestamp: 200 },
        newestCursor: { eventId: 'first-target', timestamp: 200 },
        hasOlder: true,
        hasNewer: true,
      });
      await firstResult;
    });

    await expect(firstResult).resolves.toEqual({ success: false });
    await expect(secondResult).resolves.toEqual({ success: true });
    expect(result.current.events.map((item: any) => item.eventId)).toEqual([
      'second-target',
    ]);
  });

  it('jumps directly from anchored history to the latest page', async () => {
    const getMessageHistoryPage = vi.fn(async () => ({
      events: [
        event('latest-1', 'general', 500),
        event('latest-2', 'general', 600),
      ],
      oldestCursor: { eventId: 'latest-1', timestamp: 500 },
      newestCursor: { eventId: 'latest-2', timestamp: 600 },
      hasMore: true,
    }));
    Object.assign(window.reticulumChat as any, {
      getMessageHistoryPage,
      getMessageWindowPageAroundEvent: vi.fn(async () => ({
        events: [event('around-target', 'general', 110)],
        oldestCursor: { eventId: 'around-target', timestamp: 110 },
        newestCursor: { eventId: 'around-target', timestamp: 110 },
        hasOlder: true,
        hasNewer: true,
      })),
    });
    const { result } = renderHook(() => useReticulumGroupChat(42, 'general'));
    await waitFor(() => expect(result.current.initialHistoryReady).toBe(true));
    await act(async () => {
      await result.current.openAroundEvent('around-target');
      await result.current.jumpToLatest();
    });

    expect(result.current.historyMode).toBe('latest');
    expect(result.current.hasNewer).toBe(false);
    expect(result.current.events.map((item: any) => item.eventId)).toEqual([
      'latest-1',
      'latest-2',
    ]);
  });

  describe('empty channel re-read', () => {
    const advance = async (ms = 0) => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    };

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('re-reads on a bounded backoff until history arrives, then stops', async () => {
      getMessageHistory.mockResolvedValue([]);
      const { result, unmount } = renderHook(() =>
        useReticulumGroupChat(42, 'general')
      );
      await advance();
      expect(getMessageHistory).toHaveBeenCalledTimes(1);
      expect(result.current.initialHistoryReady).toBe(true);

      // 5 s, 10 s, 20 s, 40 s, then once a minute.
      const schedule: Array<[number, number]> = [
        [4999, 1],
        [1, 2],
        [9999, 2],
        [1, 3],
        [20000, 4],
        [40000, 5],
        [60000, 6],
        [60000, 7],
      ];
      for (const [ms, calls] of schedule) {
        await advance(ms);
        expect(getMessageHistory).toHaveBeenCalledTimes(calls);
      }
      // Each re-read is the same read the channel opened with.
      for (const call of getMessageHistory.mock.calls) {
        expect(call).toEqual([42, 'general', 200]);
      }

      const revisionBefore = result.current.historyWindowRevision;
      getMessageHistory.mockResolvedValueOnce([
        event('late-history', 'general', 100),
      ]);
      await advance(60000);
      expect(getMessageHistory).toHaveBeenCalledTimes(8);
      expect(result.current.events.map((item: any) => item.eventId)).toEqual([
        'late-history',
      ]);
      expect(result.current.historyWindowRevision).toBe(revisionBefore + 1);

      await advance(10 * 60000);
      expect(getMessageHistory).toHaveBeenCalledTimes(8);
      unmount();
    });

    it('recovers a channel whose first read failed', async () => {
      getMessageHistory
        .mockRejectedValueOnce(
          new Error('Local user is not a member of this group')
        )
        .mockResolvedValueOnce([event('recovered', 'general', 100)]);
      const { result, unmount } = renderHook(() =>
        useReticulumGroupChat(42, 'general')
      );
      await advance();
      expect(result.current.initialHistoryReady).toBe(true);
      expect(result.current.events).toEqual([]);

      await advance(5000);
      expect(getMessageHistory).toHaveBeenCalledTimes(2);
      expect(result.current.events.map((item: any) => item.eventId)).toEqual([
        'recovered',
      ]);
      unmount();
    });

    it('never starts a re-read while the previous one is in flight', async () => {
      const slowRead = deferred<unknown[]>();
      getMessageHistory
        .mockResolvedValueOnce([])
        .mockReturnValueOnce(slowRead.promise)
        .mockResolvedValue([]);
      const { unmount } = renderHook(() =>
        useReticulumGroupChat(42, 'general')
      );
      await advance();
      await advance(5000);
      expect(getMessageHistory).toHaveBeenCalledTimes(2);

      await advance(10 * 60000);
      expect(getMessageHistory).toHaveBeenCalledTimes(2);

      await act(async () => {
        slowRead.resolve([]);
        await slowRead.promise;
      });
      // The backoff resumes from the read that just settled.
      await advance(9999);
      expect(getMessageHistory).toHaveBeenCalledTimes(2);
      await advance(1);
      expect(getMessageHistory).toHaveBeenCalledTimes(3);
      unmount();
    });

    it('stops re-reading once a live message arrives', async () => {
      getMessageHistory.mockResolvedValue([]);
      const { result, unmount } = renderHook(() =>
        useReticulumGroupChat(42, 'general')
      );
      await advance();
      act(() => {
        listeners[0]({ event: event('live', 'general', 300) });
      });
      await advance(400);
      expect(result.current.events).toHaveLength(1);

      await advance(10 * 60000);
      expect(getMessageHistory).toHaveBeenCalledTimes(1);
      unmount();
    });

    it('drops the pending re-read on channel switch and unmount', async () => {
      getMessageHistory.mockResolvedValue([]);
      const { rerender, unmount } = renderHook(
        ({ channelId }) => useReticulumGroupChat(42, channelId),
        { initialProps: { channelId: 'alpha' } }
      );
      await advance();
      await advance(4000);
      rerender({ channelId: 'beta' });
      await advance();
      const readChannels = () =>
        getMessageHistory.mock.calls.map((call) => call[1]);
      expect(readChannels()).toEqual(['alpha', 'beta']);

      await advance(5000);
      expect(readChannels()).toEqual(['alpha', 'beta', 'beta']);

      unmount();
      await advance(10 * 60000);
      expect(getMessageHistory).toHaveBeenCalledTimes(3);
    });

    it('re-reads through the structured page API', async () => {
      const getMessageHistoryPage = vi
        .fn()
        .mockResolvedValueOnce({ events: [], hasMore: false })
        .mockResolvedValueOnce({
          events: [event('paged', 'general', 100)],
          hasMore: true,
        });
      Object.assign(window.reticulumChat as any, {
        getMessageHistory: undefined,
        getMessageHistoryPage,
      });
      const { result, unmount } = renderHook(() =>
        useReticulumGroupChat(42, 'general')
      );
      await advance();
      expect(getMessageHistoryPage).toHaveBeenCalledTimes(1);
      expect(result.current.hasOlder).toBe(false);

      await advance(5000);
      expect(getMessageHistoryPage).toHaveBeenCalledTimes(2);
      expect(getMessageHistoryPage).toHaveBeenLastCalledWith(
        42,
        'general',
        200
      );
      expect(result.current.events.map((item: any) => item.eventId)).toEqual([
        'paged',
      ]);
      expect(result.current.hasOlder).toBe(true);
      unmount();
    });

    it('waits for the page to become visible without polling', async () => {
      getMessageHistory.mockResolvedValue([]);
      const visibility = vi
        .spyOn(document, 'visibilityState', 'get')
        .mockReturnValue('hidden');
      const { unmount } = renderHook(() =>
        useReticulumGroupChat(42, 'general')
      );
      await advance();
      await advance(5000);
      // The due re-read found the page hidden and did not re-arm a timer.
      expect(vi.getTimerCount()).toBe(0);
      await advance(10 * 60000);
      expect(getMessageHistory).toHaveBeenCalledTimes(1);

      visibility.mockReturnValue('visible');
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await advance(4999);
      expect(getMessageHistory).toHaveBeenCalledTimes(1);
      await advance(1);
      expect(getMessageHistory).toHaveBeenCalledTimes(2);
      unmount();
    });

    it('caps the once-a-minute phase and resumes when the page is shown again', async () => {
      getMessageHistory.mockResolvedValue([]);
      const visibility = vi.spyOn(document, 'visibilityState', 'get');
      visibility.mockReturnValue('visible');
      const { unmount } = renderHook(() =>
        useReticulumGroupChat(42, 'general')
      );
      await advance();
      // Four backoff steps, then ten reads a minute apart.
      await advance(5000 + 10000 + 20000 + 40000);
      expect(getMessageHistory).toHaveBeenCalledTimes(5);
      await advance(10 * 60000);
      expect(getMessageHistory).toHaveBeenCalledTimes(15);
      await advance(60 * 60000);
      expect(getMessageHistory).toHaveBeenCalledTimes(15);
      expect(vi.getTimerCount()).toBe(0);

      // Hidden first: still parked.
      visibility.mockReturnValue('hidden');
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await advance(60000);
      expect(getMessageHistory).toHaveBeenCalledTimes(15);

      // Shown again: the backoff starts over.
      visibility.mockReturnValue('visible');
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await advance(5000);
      expect(getMessageHistory).toHaveBeenCalledTimes(16);
      await advance(10000);
      expect(getMessageHistory).toHaveBeenCalledTimes(17);

      unmount();
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await advance(60 * 60000);
      expect(getMessageHistory).toHaveBeenCalledTimes(17);
    });

    it('stops listening for visibility on unmount', async () => {
      getMessageHistory.mockResolvedValue([]);
      const visibility = vi
        .spyOn(document, 'visibilityState', 'get')
        .mockReturnValue('hidden');
      const removeListener = vi.spyOn(document, 'removeEventListener');
      const { unmount } = renderHook(() =>
        useReticulumGroupChat(42, 'general')
      );
      await advance();
      await advance(5000);
      unmount();
      expect(removeListener).toHaveBeenCalledWith(
        'visibilitychange',
        expect.any(Function)
      );

      visibility.mockReturnValue('visible');
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await advance(60 * 60000);
      expect(getMessageHistory).toHaveBeenCalledTimes(1);
    });
  });
  describe("in the phone's parked Chat <Activity>", () => {
    let mode: 'visible' | 'hidden' = 'visible';
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Activity mode={mode}>{children}</Activity>
    );
    const setMode = async (
      rerender: (props?: unknown) => void,
      next: 'visible' | 'hidden'
    ) => {
      mode = next;
      await act(async () => {
        rerender();
      });
    };
    const settle = () =>
      act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

    beforeEach(() => {
      mode = 'visible';
      resetChatWarmCacheForTests();
    });

    afterEach(() => {
      resetChatWarmCacheForTests();
    });

    it('keeps the events on screen across a hide and show when nothing changed', async () => {
      getMessageHistory.mockImplementation(async () => [
        event('first', 'general', 100),
        event('second', 'general', 200),
      ]);
      const { result, rerender } = renderHook(
        () => useReticulumGroupChat(42, 'general'),
        { wrapper }
      );
      await waitFor(() => expect(result.current.events).toHaveLength(2));
      await settle();
      const shown = result.current.events;
      const revision = result.current.historyWindowRevision;

      await setMode(rerender, 'hidden');
      await setMode(rerender, 'visible');
      await waitFor(() => expect(getMessageHistory).toHaveBeenCalledTimes(2));
      await settle();

      expect(result.current.events).toBe(shown);
      expect(result.current.historyWindowRevision).toBe(revision);
      expect(result.current.initialHistoryReady).toBe(true);
      // Still subscribed again and read again.
      expect(window.reticulumChat?.subscribeChannel).toHaveBeenCalledTimes(2);
    });

    it('shows what arrived while hidden', async () => {
      getMessageHistory.mockImplementation(async () => [
        event('first', 'general', 100),
      ]);
      const { result, rerender } = renderHook(
        () => useReticulumGroupChat(42, 'general'),
        { wrapper }
      );
      await waitFor(() => expect(result.current.events).toHaveLength(1));
      await settle();
      const revision = result.current.historyWindowRevision;

      await setMode(rerender, 'hidden');
      getMessageHistory.mockImplementation(async () => [
        event('first', 'general', 100),
        event('while-hidden', 'general', 300),
      ]);
      await setMode(rerender, 'visible');

      await waitFor(() =>
        expect(result.current.events.map((item: any) => item.eventId)).toEqual([
          'first',
          'while-hidden',
        ])
      );
      expect(result.current.historyWindowRevision).toBeGreaterThan(revision);
    });

    it('listens again after the show', async () => {
      getMessageHistory.mockImplementation(async () => [
        event('first', 'general', 100),
      ]);
      const { result, rerender } = renderHook(
        () => useReticulumGroupChat(42, 'general'),
        { wrapper }
      );
      await waitFor(() => expect(result.current.events).toHaveLength(1));
      await setMode(rerender, 'hidden');
      expect(listeners).toHaveLength(0);
      await setMode(rerender, 'visible');
      await settle();
      expect(listeners).toHaveLength(1);

      act(() => {
        listeners[0]({ event: event('live', 'general', 400) });
      });
      await waitFor(
        () =>
          expect(
            result.current.events.map((item: any) => item.eventId)
          ).toContain('live'),
        { timeout: 1500 }
      );
    });

    it('still republishes a channel opened again after another', async () => {
      getMessageHistory.mockImplementation(
        async (_groupId: number, channelId: string) => [
          event(`${channelId}-only`, channelId, 100),
        ]
      );
      const { result, rerender } = renderHook(
        ({ channelId }) => useReticulumGroupChat(42, channelId),
        { wrapper, initialProps: { channelId: 'alpha' } }
      );
      await waitFor(() =>
        expect(result.current.events.map((item: any) => item.eventId)).toEqual([
          'alpha-only',
        ])
      );
      await settle();
      rerender({ channelId: 'beta' });
      await waitFor(() =>
        expect(result.current.events.map((item: any) => item.eventId)).toEqual([
          'beta-only',
        ])
      );
      await settle();
      const revision = result.current.historyWindowRevision;
      rerender({ channelId: 'alpha' });
      await waitFor(() =>
        expect(result.current.events.map((item: any) => item.eventId)).toEqual([
          'alpha-only',
        ])
      );
      expect(result.current.historyWindowRevision).toBeGreaterThan(revision);
    });

    it('republishes after Reticulum chat was turned off and on again', async () => {
      const isEnabled = vi.fn(async () => true);
      (window.reticulumChat as any).isEnabled = isEnabled;
      getMessageHistory.mockImplementation(async () => [
        event('first', 'general', 100),
      ]);
      const { result, rerender } = renderHook(
        () => useReticulumGroupChat(42, 'general'),
        { wrapper }
      );
      await waitFor(() => expect(result.current.events).toHaveLength(1));
      await settle();

      // Off: the next show reads the setting again.
      isEnabled.mockImplementation(async () => false);
      await setMode(rerender, 'hidden');
      await setMode(rerender, 'visible');
      await waitFor(() => expect(result.current.enabled).toBe(false));
      await settle();
      const revision = result.current.historyWindowRevision;

      // On again.
      isEnabled.mockImplementation(async () => true);
      await setMode(rerender, 'hidden');
      await setMode(rerender, 'visible');
      await waitFor(() => expect(result.current.enabled).toBe(true));
      await waitFor(() =>
        expect(result.current.historyWindowRevision).toBeGreaterThan(revision)
      );
      expect(result.current.events.map((item: any) => item.eventId)).toEqual([
        'first',
      ]);
    });
  });
});
