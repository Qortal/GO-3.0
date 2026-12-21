import { act, cleanup, render } from '@testing-library/react';
import { Provider, createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  extStateAtom,
  notificationsByAddressAtom,
  paymentNotificationsAtom,
  userInfoAtom,
} from '../../atoms/global';
import { resetPaymentSenderNames } from '../../utils/paymentNotifications';
import { WebSocketNotifications } from './WebsocketNotifications';

vi.mock('../../App', () => ({
  getBaseApiReact: () => 'http://localhost:12391',
  getBaseApiReactSocket: () => 'ws://localhost:12391',
}));
vi.mock('../../utils/globalApi', () => ({
  getBaseApiReactForPrimaryName: () => 'http://localhost:12391',
}));
vi.mock('../../background/background', () => ({
  fireOsNotificationPayment: vi.fn(async () => undefined),
  dismissOsNotificationByKey: vi.fn(),
}));
vi.mock('../../qortal/qortal-requests', () => ({
  getNotificationPermissionKey: (appName: string) => appName,
  getPermission: vi.fn(async () => false),
}));
vi.mock('../../assets/svgs/LogoSelected.svg', () => ({ default: 'logo' }));
vi.mock('../../utils/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/platform')>()),
  isCapacitor: () => false,
}));

const ME = 'QmeAddressxxxxxxxxxxxxxxxxxxxxxxxx';
const PAYER = 'QiFUUj4GvfHTTuAhFseuoWZm3wYemqxSDn';

class FakeSocket {
  static all: FakeSocket[] = [];
  static OPEN = 1;
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send() {}
  close() {
    this.readyState = 3;
  }
  receive(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }
}

// What the node answers to "notification-history" each time the socket opens.
const created = Date.now() - 60_000;
const history = () => ({
  type: 'history',
  results: [
    {
      type: 'notification',
      event: 'PAYMENT_RECEIVED',
      notificationId: 'payment-notification',
      data: {
        sender: PAYER,
        recipient: ME,
        amount: '5.00000000',
        created,
        signature: 'sig-1',
      },
    },
  ],
});

const flush = () =>
  act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });

describe('WebSocketNotifications when the node sends the same again', () => {
  beforeEach(() => {
    resetPaymentSenderNames();
    FakeSocket.all = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    (window as any).sendMessage = vi.fn(async () => null);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => ({
        ok: true,
        json: async () =>
          url.includes('/names/primary/') ? { name: 'Alice' } : [],
      }))
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  const mount = async () => {
    const store = createStore();
    store.set(userInfoAtom, { address: ME });
    store.set(extStateAtom, 'authenticated');
    render(
      <Provider store={store}>
        <WebSocketNotifications myAddress={ME} userName="me" />
      </Provider>
    );
    await flush();
    const socket = FakeSocket.all[0];
    expect(socket).toBeTruthy();
    act(() => socket.onopen?.());
    return { store, socket };
  };

  it('keeps the notification list for a history with nothing new', async () => {
    const { store, socket } = await mount();
    act(() => socket.receive(history()));
    await flush();
    const list = store.get(paymentNotificationsAtom);
    expect(list).toHaveLength(1);
    expect(list[0].data.senderName).toBe('Alice');
    const byAddress = store.get(notificationsByAddressAtom);

    // The socket opened again and asked for the history again.
    act(() => socket.receive(history()));
    await flush();

    expect(store.get(paymentNotificationsAtom)).toBe(list);
    expect(store.get(notificationsByAddressAtom)).toBe(byAddress);
  });

  it('keeps the list when the node repeats a payment it already sent', async () => {
    const { store, socket } = await mount();
    const payment = history().results[0];
    act(() => socket.receive(payment));
    await flush();
    const list = store.get(paymentNotificationsAtom);
    expect(list).toHaveLength(1);

    act(() => socket.receive(payment));
    await flush();

    expect(store.get(paymentNotificationsAtom)).toBe(list);
  });

  it('still adds what is new in a history', async () => {
    const { store, socket } = await mount();
    act(() => socket.receive(history()));
    await flush();
    const next = history();
    next.results.unshift({
      ...next.results[0],
      data: { ...next.results[0].data, signature: 'sig-2' },
    });
    act(() => socket.receive(next));
    await flush();

    expect(
      store.get(paymentNotificationsAtom).map((n: any) => n.data.signature)
    ).toEqual(['sig-2', 'sig-1']);
  });
});

describe('WebSocketNotifications history and what GO adds itself', () => {
  let reminderDue: ((payload: unknown) => void) | null = null;

  beforeEach(() => {
    resetPaymentSenderNames();
    FakeSocket.all = [];
    reminderDue = null;
    vi.stubGlobal('WebSocket', FakeSocket);
    (window as any).sendMessage = vi.fn(async () => null);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => ({
        ok: true,
        json: async () =>
          url.includes('/names/primary/') ? { name: 'Alice' } : [],
      }))
    );
    // A call from Alice missed while GO was closed, found at start.
    (window as any).reticulumChat = {
      getDirectCallHistory: vi.fn(async () => [
        {
          ownerAddress: ME,
          direction: 'incoming',
          outcome: 'missed',
          callId: 'call-1',
          peerAddress: PAYER,
          endedAt: Date.now() - 30_000,
        },
      ]),
      onCalendarReminderDue: vi.fn((listener: (payload: unknown) => void) => {
        reminderDue = listener;
        return () => {
          reminderDue = null;
        };
      }),
    };
  });

  afterEach(() => {
    cleanup();
    delete (window as any).reticulumChat;
    vi.unstubAllGlobals();
  });

  it('keeps missed calls and calendar reminders when the history arrives', async () => {
    const store = createStore();
    store.set(userInfoAtom, { address: ME });
    store.set(extStateAtom, 'authenticated');
    render(
      <Provider store={store}>
        <WebSocketNotifications myAddress={ME} userName="me" />
      </Provider>
    );
    await flush();
    act(() =>
      reminderDue?.({
        ownerAddress: ME,
        groupId: 7,
        eventId: 'event-1',
        occurrence: {
          occurrenceId: 'event-1-0',
          title: 'Meeting',
          occurrenceStart: Date.now() + 15 * 60_000,
          timezone: 'UTC',
          allDay: false,
        },
      })
    );
    const ids = () =>
      store
        .get(paymentNotificationsAtom)
        .map((n: any) => n.notificationId)
        .sort();
    expect(ids()).toEqual([
      'reticulum-calendar-event-1-0',
      'reticulum-dm-call-call-1',
    ]);

    // The socket opens and the node sends its history: a payment.
    const socket = FakeSocket.all[0];
    act(() => socket.onopen?.());
    act(() => socket.receive(history()));
    await flush();
    expect(ids()).toEqual([
      'payment-notification',
      'reticulum-calendar-event-1-0',
      'reticulum-dm-call-call-1',
    ]);

    // It opens again later and sends the same history.
    act(() => socket.receive(history()));
    await flush();
    expect(ids()).toEqual([
      'payment-notification',
      'reticulum-calendar-event-1-0',
      'reticulum-dm-call-call-1',
    ]);
  });
});
