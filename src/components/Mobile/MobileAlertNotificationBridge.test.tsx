import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Alert = {
  target?: string;
  fromAddress?: string;
  type?: string;
  at?: number;
};

// Android's side: the alert it keeps until the page has opened it.
const android = vi.hoisted(() => ({
  listener: null as null | ((alert: unknown) => void),
  pending: null as unknown,
}));

vi.mock('../../plugins/QortalBackground', () => ({
  QortalBackground: {
    addListener: async (_: string, listener: (alert: unknown) => void) => {
      android.listener = listener;
      return { remove: () => (android.listener = null) };
    },
    getPendingAlertNotification: async () => android.pending ?? {},
    clearPendingAlertNotification: async () => {
      android.pending = null;
      return { success: true };
    },
  },
}));
vi.mock('../../utils/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/platform')>()),
  isCapacitor: () => true,
}));

import { getDefaultStore } from 'jotai';
import { rawWalletAtom } from '../../atoms/global';
import { PENDING_DEEP_LINK_TTL_MS } from '../../lib/appLock';
import { MobileAlertNotificationBridge } from './MobileAlertNotificationBridge';

const OPENS = [
  'openGroupMessage',
  'openDirectMessage',
  'openDirectMessageInternal',
  'addTab',
];
let opened: [string, unknown][] = [];
const record = (event: Event) =>
  opened.push([event.type, (event as CustomEvent).detail]);

/** A tap while GO runs. */
const tap = (alert: Alert) =>
  act(async () => {
    android.pending = alert;
    android.listener?.(alert);
  });
const signIn = (address0 = 'Qme') =>
  act(async () => {
    getDefaultStore().set(rawWalletAtom, { address0 });
    render(<MobileAlertNotificationBridge />);
  });
const target = (payload: unknown) => JSON.stringify(payload);

beforeEach(() => {
  opened = [];
  android.pending = null;
  android.listener = null;
  OPENS.forEach((name) => document.addEventListener(name, record));
});

afterEach(() => {
  cleanup();
  OPENS.forEach((name) => document.removeEventListener(name, record));
});

const MENTION: Alert = {
  type: 'group',
  fromAddress: '5',
  target: target({
    channelId: 'dev',
    eventId: 'event-1',
    qChatMention: true,
    from: 5,
  }),
};

describe('a tapped alert', () => {
  it('opens a mention in its channel, at its message', async () => {
    await signIn();
    await tap(MENTION);
    expect(opened).toEqual([
      ['openGroupMessage', { channelId: 'dev', eventId: 'event-1', from: 5 }],
    ]);
  });

  it("opens the Q-App of a Q-App's alert, on its open tab if it has one", async () => {
    await signIn();
    await tap({
      fromAddress: '',
      type: '',
      target: target({ link: 'qortal://APP/Q-Tube/video/abc' }),
    });
    await act(async () => {});
    expect(opened).toEqual([
      [
        'addTab',
        {
          data: {
            service: 'APP',
            name: 'Q-Tube',
            identifier: undefined,
            path: 'video/abc',
            navigateIfAlreadyOpen: true,
          },
        },
      ],
    ]);
  });

  it('opens the calendar at the event of a reminder', async () => {
    await signIn();
    const event = {
      from: 5,
      eventId: 'event-2',
      occurrenceStart: 1_700_000_000_000,
      timezone: 'UTC',
      openCalendar: true,
    };
    await tap({ target: target(event) });
    expect(opened).toEqual([['openGroupMessage', event]]);
  });

  it('opens the wallet for a payment', async () => {
    await signIn();
    await tap({
      type: 'payment',
      fromAddress: 'Qpayer',
      target: target({ openWallets: true }),
    });
    expect(opened.map(([name]) => name)).toEqual(['addTab']);
  });

  it('opens a DM by its address, with no name from outside', async () => {
    await signIn();
    // The alert native code shows itself has no target.
    await tap({ type: 'direct', fromAddress: 'Qfriend' });
    await tap({
      type: 'direct',
      fromAddress: 'Qfriend',
      target: target({
        from: 'Qfriend',
        name: 'Somebody else',
        reticulumDirectMessage: true,
      }),
    });
    expect(opened).toEqual([
      ['openDirectMessage', { from: 'Qfriend' }],
      ['openDirectMessage', { from: 'Qfriend' }],
    ]);
  });

  it('that started GO opens once, after the login', async () => {
    android.pending = MENTION;
    await signIn();
    expect(opened).toHaveLength(1);
    expect(opened[0][0]).toBe('openGroupMessage');

    cleanup();
    await signIn();
    expect(opened).toHaveLength(1);
  });

  it('that waited too long for the login opens nothing, then or later', async () => {
    const at = Date.now() - PENDING_DEEP_LINK_TTL_MS;
    android.pending = { ...MENTION, at: at - 1_000 };
    await signIn();
    expect(opened).toEqual([]);
    expect(android.pending).toBeNull();

    cleanup();
    android.pending = { ...MENTION, at: at + 60_000 };
    await signIn();
    expect(opened).toHaveLength(1);
  });

  it('opens although GO put its time right by an hour while it waited', async () => {
    const phoneNow = Date.now() - 60 * 60_000;
    window.__goClock = { phoneNow: () => phoneNow } as typeof window.__goClock;
    try {
      android.pending = { ...MENTION, at: phoneNow - 1_000 };
      await signIn();
      expect(opened).toHaveLength(1);
    } finally {
      delete window.__goClock;
    }
  });

  it.each([
    ['a message', { type: 'direct', fromAddress: 'Qbob' }, {}],
    ['a mention', MENTION, { qChatMention: true, channelId: 'dev', from: 5 }],
    ['a Q-App', { type: '', fromAddress: '' }, { link: 'qortal://APP/Q-Mail' }],
  ])('for %s opens only in its own account', async (_, alert, payload) => {
    const mine = { ...alert, target: target({ ...payload, account: 'Qme' }) };
    // Tapped on the login screen, then signed in to another account.
    android.pending = mine;
    await signIn('Qother');
    // Or tapped there.
    await tap(mine);
    expect(opened).toEqual([]);
    expect(android.pending).toBeNull();

    cleanup();
    await signIn('Qme');
    await tap(mine);
    expect(opened).toHaveLength(1);
  });

  it.each([
    ['nothing', {}],
    ['a target that is no JSON', { target: '{broken' }],
    ['a target of the wrong kind', { target: '"text"' }],
    ['a DM without an address', { type: 'direct' }],
  ])('opens nothing for %s', async (_, alert) => {
    await signIn();
    await tap(alert);
    expect(opened).toEqual([]);
  });
});
