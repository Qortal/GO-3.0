import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../i18n/i18n';
import { subscribeToEvent, unsubscribeFromEvent } from '../utils/events';
import { MessageQueueProvider, useMessageQueue } from './MessageQueueContext';
import {
  clearSendFailuresForTests,
  getRecentSendFailures,
  getRecentSendTimings,
} from './sendFailureLog';

const wrapper = ({ children }: { children: ReactNode }) => (
  <MessageQueueProvider>{children}</MessageQueueProvider>
);

describe('MessageQueueProvider send log', () => {
  beforeEach(() => {
    clearSendFailuresForTests();
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    clearSendFailuresForTests();
  });

  it('records a send that went through on a retry as recovered', async () => {
    const { result } = renderHook(() => useMessageQueue(), { wrapper });
    const func = vi
      .fn()
      .mockRejectedValueOnce(new Error('reticulumChat:publishEvent timed out'))
      .mockResolvedValueOnce({
        success: true,
        duplicate: true,
        clearQueueOnSuccess: true,
      });

    act(() =>
      result.current.addToQueue(
        func,
        { message: { specialId: 's1' } },
        'chat',
        'g1'
      )
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });

    expect(func).toHaveBeenCalledTimes(2);
    expect(getRecentSendFailures()).toEqual([
      expect.objectContaining({
        target: 'g1',
        attempts: 2,
        outcome: 'recovered',
        error: 'reticulumChat:publishEvent timed out',
        attemptLog: [
          expect.objectContaining({
            error: 'reticulumChat:publishEvent timed out',
          }),
          expect.objectContaining({ error: null, duplicate: true }),
        ],
      }),
    ]);
    expect(getRecentSendTimings()).toHaveLength(1);
    // The success path still clears the row exactly as before.
    expect(result.current.queueChats.g1).toBeUndefined();
  });

  it('records only a send time when the first attempt goes through', async () => {
    const { result } = renderHook(() => useMessageQueue(), { wrapper });
    const func = vi.fn().mockResolvedValue({ clearQueueOnSuccess: true });

    act(() =>
      result.current.addToQueue(
        func,
        { message: { specialId: 's2' } },
        'chat',
        'g1'
      )
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });

    expect(func).toHaveBeenCalledTimes(1);
    expect(getRecentSendFailures()).toEqual([]);
    expect(getRecentSendTimings()).toEqual([0]);
  });

  it('keeps every attempt of a send that never went through', async () => {
    const { result } = renderHook(() => useMessageQueue(), { wrapper });
    const func = vi.fn().mockRejectedValue('Invalid event');

    act(() =>
      result.current.addToQueue(
        func,
        { message: { specialId: 's3' } },
        'chat',
        'g1'
      )
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_600);
    });

    expect(func).toHaveBeenCalledTimes(3);
    const failures = getRecentSendFailures();
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({
      target: 'g1',
      attempts: 3,
      error: 'Invalid event',
    });
    expect(failures[0]).not.toHaveProperty('outcome');
    expect(failures[0].attemptLog).toHaveLength(3);
    expect(
      failures[0].attemptLog?.every((a) => a.error === 'Invalid event')
    ).toBe(true);
    expect(getRecentSendTimings()).toEqual([]);
    expect(result.current.queueChats.g1[0].status).toBe('failed-permanent');
    expect(result.current.queueChats.g1[0].sendError).toBe('Invalid event');
  });
});

describe('MessageQueueProvider given-up messages', () => {
  beforeEach(() => {
    clearSendFailuresForTests();
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    clearSendFailuresForTests();
  });

  const REFUSED = new Error('could not confirm your group membership');
  const sent = { success: true, clearQueueOnSuccess: true };

  const mount = () => {
    const { result } = renderHook(() => useMessageQueue(), { wrapper });
    return {
      /** Queues a message whose send is `func`. */
      add: (
        func: () => Promise<unknown>,
        specialId: string,
        extra: Record<string, unknown> = { canResend: true },
        type = 'chat'
      ) =>
        act(() =>
          result.current.addToQueue(
            func,
            { message: { specialId, text: specialId }, ...extra },
            type,
            'g1'
          )
        ),
      /** Every try of what is queued. */
      settle: () => act(() => vi.advanceTimersByTimeAsync(10_000)),
      rows: () =>
        (result.current.queueChats.g1 ?? []) as Array<{
          identifier: string;
          message: { specialId: string };
          sendError?: string;
          status: string;
        }>,
      confirm: (specialId: string) =>
        act(() => {
          result.current.processWithNewMessages([{ specialId }], 'g1');
        }),
      queue: () => result.current,
    };
  };

  it('stay when the next message goes through, and can be sent again', async () => {
    const chat = mount();
    const send = vi
      .fn()
      .mockRejectedValueOnce(REFUSED)
      .mockRejectedValueOnce(REFUSED)
      .mockRejectedValueOnce(REFUSED)
      .mockResolvedValue(sent);
    chat.add(send, 'lost');
    await chat.settle();
    chat.add(vi.fn().mockResolvedValue(sent), 'next');
    chat.confirm('next');
    await chat.settle();

    expect(chat.rows()).toEqual([
      expect.objectContaining({
        status: 'failed-permanent',
        sendError: REFUSED.message,
        message: { specialId: 'lost', text: 'lost' },
      }),
    ]);

    const [{ identifier }] = chat.rows();
    act(() => chat.queue().retryMessage(identifier));
    expect(chat.rows()[0]).toMatchObject({ status: 'pending' });
    expect(chat.rows()[0].sendError).toBeUndefined();
    await chat.settle();

    expect(send).toHaveBeenCalledTimes(4);
    expect(chat.rows()).toEqual([]);
    // Nothing is left to send a second time.
    act(() => chat.queue().retryMessage(identifier));
    await chat.settle();
    expect(send).toHaveBeenCalledTimes(4);
  });

  it('are removed on request, without being sent', async () => {
    const chat = mount();
    const send = vi.fn().mockRejectedValue(REFUSED);
    chat.add(send, 'lost');
    await chat.settle();
    const [{ identifier }] = chat.rows();

    act(() => chat.queue().removeMessage(identifier));
    expect(chat.rows()).toEqual([]);
    act(() => chat.queue().retryMessage(identifier));
    await chat.settle();
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('say that an edit was not sent, and leave its message as it was', async () => {
    const notices: Array<{ message: string; type: string }> = [];
    const onNotice = (event: CustomEvent) => notices.push(event.detail);
    subscribeToEvent('openGlobalSnackBar', onNotice);
    try {
      const chat = mount();
      chat.add(vi.fn().mockRejectedValue(REFUSED), 'edit', {
        chatReference: 'sent-message',
      });
      expect(chat.rows()).toHaveLength(1);
      await chat.settle();
      expect(chat.rows()).toEqual([]);
      expect(notices).toEqual([
        { message: i18n.t('group:message_item.edit_not_sent'), type: 'error' },
      ]);

      // A new message says it in its own row instead.
      chat.add(vi.fn().mockRejectedValue(REFUSED), 'new');
      await chat.settle();
      expect(chat.rows()).toHaveLength(1);
      expect(notices).toHaveLength(1);
    } finally {
      unsubscribeFromEvent('openGlobalSnackBar', onNotice);
    }
  });

  it('still go for a reaction, which dims its message', async () => {
    const chat = mount();
    chat.add(
      vi.fn().mockRejectedValue(REFUSED),
      'reaction',
      { chatReference: 'sent-message' },
      'chat-reaction'
    );
    await chat.settle();
    expect(chat.rows()).toHaveLength(1);

    chat.confirm('next');
    expect(chat.rows()).toEqual([]);
  });

  it('send the parts of one long text in order, all that are left', async () => {
    const chat = mount();
    let reachable = false;
    const order: string[] = [];
    const part = (name: string) => async () => {
      if (!reachable) throw REFUSED;
      order.push(name);
      return sent;
    };
    const split = { canResend: true, splitId: 'split-1' };
    chat.add(part('1'), '1', split);
    chat.add(part('2'), '2', split);
    chat.add(part('other'), 'other');
    chat.add(part('3'), '3', split);
    await chat.settle();
    expect(chat.rows()).toHaveLength(4);

    // Part 3 goes alone; part 2 takes nothing before it along.
    act(() => chat.queue().removeMessage(chat.rows()[3].identifier));
    expect(chat.rows().map((row) => row.message.specialId)).toEqual([
      '1',
      '2',
      'other',
    ]);

    reachable = true;
    act(() => chat.queue().retryMessage(chat.rows()[1].identifier));
    await chat.settle();
    expect(order).toEqual(['1', '2']);
    expect(chat.rows().map((row) => row.message.specialId)).toEqual(['other']);
  });

  it('drop the parts of a long text that cannot go without the removed one', async () => {
    const chat = mount();
    const split = { canResend: true, splitId: 'split-1' };
    ['1', '2', '3'].forEach((name) =>
      chat.add(vi.fn().mockRejectedValue(REFUSED), name, split)
    );
    await chat.settle();

    act(() => chat.queue().removeMessage(chat.rows()[1].identifier));
    expect(chat.rows().map((row) => row.message.specialId)).toEqual(['1']);
  });

  describe('with a photo', () => {
    // What the engine has stored, and what it was asked to keep.
    const stored = new Set<string>();
    const held: string[] = [];

    beforeEach(() => {
      stored.clear();
      stored.add('photo');
      held.length = 0;
      (window as any).reticulumResources = {
        getStatus: async (fileHash: string) => ({
          success: true,
          complete: stored.has(fileHash),
        }),
        hold: (fileHash: string) => {
          held.push(fileHash);
          return () => held.splice(held.indexOf(fileHash), 1);
        },
      };
    });
    afterEach(() => {
      delete (window as any).reticulumResources;
    });

    const withPhoto = { canResend: true, storedFiles: ['photo'] };

    it('keep it until they are sent', async () => {
      const chat = mount();
      const send = vi
        .fn()
        .mockRejectedValueOnce(REFUSED)
        .mockRejectedValueOnce(REFUSED)
        .mockRejectedValueOnce(REFUSED)
        .mockResolvedValue(sent);
      chat.add(send, 'lost', withPhoto);
      await chat.settle();
      expect(held).toEqual(['photo']);

      act(() => chat.queue().retryMessage(chat.rows()[0].identifier));
      await chat.settle();
      expect(chat.rows()).toEqual([]);
      expect(held).toEqual([]);
    });

    it('are not sent once it is gone, and say so', async () => {
      const chat = mount();
      const send = vi.fn().mockRejectedValue(REFUSED);
      chat.add(send, 'lost', withPhoto);
      await chat.settle();
      expect(send).toHaveBeenCalledTimes(3);

      stored.clear();
      act(() => chat.queue().retryMessage(chat.rows()[0].identifier));
      await chat.settle();
      expect(send).toHaveBeenCalledTimes(3);
      expect(chat.rows()[0]).toMatchObject({
        status: 'failed-permanent',
        sendError:
          'The attached file is no longer on this device. Attach it again.',
      });
    });

    it('let go of it when they are removed, or at logout', async () => {
      const chat = mount();
      const send = vi.fn().mockRejectedValue(REFUSED);
      chat.add(send, 'one', withPhoto);
      chat.add(send, 'two', withPhoto);
      // A failed edit can't be sent again.
      chat.add(send, 'edit', { storedFiles: ['photo'] });
      await chat.settle();
      expect(held).toHaveLength(2);

      act(() => chat.queue().removeMessage(chat.rows()[0].identifier));
      expect(held).toHaveLength(1);
      act(() => chat.queue().clearStatesMessageQueueProvider());
      expect(held).toEqual([]);
    });
  });

  it('are forgotten once the message turns out to have been sent, or at logout', async () => {
    const chat = mount();
    const send = vi.fn().mockRejectedValue(new Error('timed out'));
    chat.add(send, 'late');
    chat.add(send, 'other');
    await chat.settle();
    const [late, other] = chat.rows();

    chat.confirm('late');
    expect(chat.rows()).toEqual([other]);
    act(() => chat.queue().retryMessage(late.identifier));
    act(() => chat.queue().clearStatesMessageQueueProvider());
    act(() => chat.queue().retryMessage(other.identifier));
    await chat.settle();
    expect(send).toHaveBeenCalledTimes(6);
    expect(chat.rows()).toEqual([]);
  });
});
