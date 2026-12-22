import { act, cleanup, render } from '@testing-library/react';
import { Provider, createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { extStateAtom } from '../../atoms/global';
import { CORE_WEBSOCKET_IDLE_CLOSE_MS } from '../../utils/coreWebsocketPing';
import { WebSocketActive } from './WebsocketActive';

vi.mock('../../App', () => ({
  getBaseApiReactSocket: () => 'ws://node',
  pauseAllQueues: vi.fn(),
  resumeAllQueues: vi.fn(),
}));
vi.mock('../../utils/chromeStorage', () => ({
  getData: vi.fn(async () => null),
}));

const ME = 'QmeAddressxxxxxxxxxxxxxxxxxxxxxxxx';

class FakeSocket {
  static all: FakeSocket[] = [];
  static OPEN = 1;
  readyState = 1;
  pings: number[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send(data: string) {
    if (data !== 'ping') return;
    this.pings.push(Date.now());
    // The node answers at once.
    queueMicrotask(() => this.onmessage?.({ data: 'pong' }));
  }
  close() {
    this.readyState = 3;
  }
}

describe('WebSocketActive while GO is in the background', () => {
  let hidden = false;

  beforeEach(() => {
    vi.useFakeTimers();
    hidden = false;
    FakeSocket.all = [];
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => hidden,
    });
    vi.stubGlobal('WebSocket', FakeSocket);
    (window as any).sendMessage = vi.fn(async () => null);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete (document as { hidden?: boolean }).hidden;
  });

  const mount = () => {
    const store = createStore();
    store.set(extStateAtom, 'authenticated');
    render(
      <Provider store={store}>
        <WebSocketActive myAddress={ME} setIsLoadingGroups={vi.fn()} />
      </Provider>
    );
    expect(FakeSocket.all).toHaveLength(1);
    const socket = FakeSocket.all[0];
    act(() => socket.onopen?.());
    return socket;
  };

  // The node closes a socket silent for 30 s; it then reopened 10 s later
  // and sent the whole group list again, every 40 s.
  it('pings often enough that the node never closes the socket as idle', async () => {
    hidden = true;
    const socket = mount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5 * 60_000);
    });

    expect(socket.pings.length).toBeGreaterThan(10);
    const gaps = socket.pings.slice(1).map((at, i) => at - socket.pings[i]);
    expect(Math.max(...gaps)).toBeLessThan(CORE_WEBSOCKET_IDLE_CLOSE_MS);
    // Still the one socket: nothing reopened.
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('pings every 20 s on screen', async () => {
    const socket = mount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000 + 100);
    });
    const gaps = socket.pings.slice(1).map((at, i) => at - socket.pings[i]);
    expect(gaps).toEqual([20_000, 20_000, 20_000]);
  });
});
