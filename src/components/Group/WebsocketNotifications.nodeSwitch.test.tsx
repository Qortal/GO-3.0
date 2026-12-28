import { act, cleanup, render } from '@testing-library/react';
import { Provider, createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  customWebsocketSubscriptionsAtom,
  extStateAtom,
  selectedNodeInfoAtom,
  userInfoAtom,
} from '../../atoms/global';
import { resetPaymentSenderNames } from '../../utils/paymentNotifications';
import { WebSocketNotifications } from './WebsocketNotifications';

const PUBLIC = 'https://ext-node.qortal.link';
const OWN = 'http://192.168.1.20:12391';
const PUBLIC_SOCKET = 'wss://ext-node.qortal.link/websockets/notifications';
const OWN_SOCKET = 'ws://192.168.1.20:12391/websockets/notifications';

const node = vi.hoisted(() => ({ url: '' }));

vi.mock('../../App', () => ({
  getBaseApiReact: () => node.url,
  getBaseApiReactSocket: () => node.url.replace(/^http/, 'ws'),
}));
vi.mock('../../utils/globalApi', () => ({
  getBaseApiReactForPrimaryName: () => node.url,
}));
vi.mock('../../background/background', () => ({
  fireOsNotificationPayment: vi.fn(async () => undefined),
  dismissOsNotificationByKey: vi.fn(),
}));
vi.mock('../../qortal/qortal-requests', () => ({
  getNotificationPermissionKey: (appName: string) => appName,
  getPermission: vi.fn(async () => true),
}));
vi.mock('../../assets/svgs/LogoSelected.svg', () => ({ default: 'logo' }));
vi.mock('../../utils/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/platform')>()),
  isCapacitor: () => false,
}));

const ME = 'QmeAddressxxxxxxxxxxxxxxxxxxxxxxxx';

class FakeSocket {
  static all: FakeSocket[] = [];
  static OPEN = 1;
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
  }
  subscribedIds() {
    return this.sent
      .filter((data) => data.startsWith('{'))
      .map((data) => JSON.parse(data))
      .filter((message) => message.action === 'subscribe')
      .flatMap((message) => message.subscriptions)
      .map((subscription) => subscription.notificationId);
  }
}

const socketUrls = () => FakeSocket.all.map((socket) => socket.url);

const namesOf = (url: string) =>
  (fetch as ReturnType<typeof vi.fn>).mock.calls.filter(([asked]) =>
    String(asked).startsWith(`${url}/names/address/${ME}`)
  );

const flush = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });

const switchTo = async (
  store: ReturnType<typeof createStore>,
  url: string,
  apikey = ''
) => {
  act(() => {
    node.url = url;
    store.set(selectedNodeInfoAtom, { url, apikey });
  });
  await flush();
};

const mount = async () => {
  const store = createStore();
  store.set(userInfoAtom, { address: ME });
  store.set(extStateAtom, 'authenticated');
  store.set(selectedNodeInfoAtom, { url: node.url, apikey: '' });
  store.set(customWebsocketSubscriptionsAtom, [
    {
      appName: 'Quitter',
      appService: 'APP',
      event: 'RESOURCE_PUBLISHED',
      notificationId: 'quitter-replies',
    } as any,
  ]);
  render(
    <Provider store={store}>
      <WebSocketNotifications myAddress={ME} userName="me" />
    </Provider>
  );
  await flush();
  return store;
};

describe('WebSocketNotifications when the node changes or does not answer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    resetPaymentSenderNames();
    node.url = PUBLIC;
    FakeSocket.all = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => [] }))
    );
    (window as any).sendMessage = vi.fn(async () => null);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('closes the socket on the old node and subscribes on the new one', async () => {
    const store = await mount();
    const [before] = FakeSocket.all;
    act(() => before.open());
    expect(before.url).toBe(PUBLIC_SOCKET);

    await switchTo(store, OWN, 'own-node-key');

    expect(before.readyState).toBe(3);
    expect(socketUrls()).toEqual([PUBLIC_SOCKET, OWN_SOCKET]);
    expect(namesOf(OWN)).toHaveLength(1);

    const after = FakeSocket.all[1];
    act(() => after.open());
    expect(after.subscribedIds()).toEqual([
      'payment-notification',
      'q-mail-notification',
      'quitter-replies',
    ]);

    // Nothing brings the old node back.
    const sentBefore = before.sent.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(before.sent).toHaveLength(sentBefore);
    expect(socketUrls().filter((url) => url === PUBLIC_SOCKET)).toHaveLength(1);
  });

  it('opens no socket on the old node when it answers after the change', async () => {
    let answerNames: (value: unknown) => void = () => undefined;
    (fetch as ReturnType<typeof vi.fn>).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answerNames = resolve;
        })
    );
    const store = await mount();
    expect(FakeSocket.all).toHaveLength(0);

    await switchTo(store, OWN);
    answerNames({ ok: true, json: async () => [] });
    await flush();

    expect(socketUrls()).toEqual([OWN_SOCKET]);
  });

  it('keeps trying when the new node does not answer yet', async () => {
    const store = await mount();
    act(() => FakeSocket.all[0].open());

    (fetch as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await switchTo(store, OWN);
    expect(socketUrls()).toEqual([PUBLIC_SOCKET]);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(namesOf(OWN)).toHaveLength(2);
    expect(socketUrls()).toEqual([PUBLIC_SOCKET]);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(socketUrls()).toEqual([PUBLIC_SOCKET, OWN_SOCKET]);
  });

  it('stops trying a node the user has left', async () => {
    const store = await mount();
    (fetch as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new TypeError('Failed to fetch')
    );
    await switchTo(store, OWN);
    await switchTo(store, PUBLIC);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(namesOf(OWN)).toHaveLength(1);
    expect(socketUrls()).toEqual([PUBLIC_SOCKET, PUBLIC_SOCKET]);
  });

  it('leaves the socket open when the same node is saved again', async () => {
    const store = await mount();
    act(() => FakeSocket.all[0].open());

    await switchTo(store, PUBLIC);

    expect(FakeSocket.all).toHaveLength(1);
    expect(FakeSocket.all[0].readyState).toBe(1);
  });

  it('listens again once the phone has network after a time without', async () => {
    await mount();
    act(() => FakeSocket.all[0].open());

    const lookup = fetch as ReturnType<typeof vi.fn>;
    lookup.mockRejectedValue(new TypeError('Failed to fetch'));
    act(() => FakeSocket.all[0].onclose?.({ code: 1006, reason: '' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(FakeSocket.all).toHaveLength(1);

    lookup.mockResolvedValue({ ok: true, json: async () => [] });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(socketUrls()).toEqual([PUBLIC_SOCKET, PUBLIC_SOCKET]);
  });
});
