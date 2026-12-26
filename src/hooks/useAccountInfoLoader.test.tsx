import { act, cleanup, renderHook } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userInfoAtom } from '../atoms/global';
import {
  ACCOUNT_INFO_RETRY_DELAYS_MS,
  useAccountInfoLoader,
} from './useAccountInfoLoader';

const ME = 'QaU2XUB6iMgM9YUJnYRkxwVKJd322hJh91';
const OTHER = 'QeLB8NZBjQkWYkRdw3renvRgB63DWR9E5E';
const localInfo = (address: string) => ({
  address,
  publicKey: `key-${address}`,
  nameKnown: false,
});
const nodeInfo = (address: string) => ({
  address,
  publicKey: `key-${address}`,
  name: `name-${address}`,
});

let store: ReturnType<typeof createStore>;
let walletAddress = ME;
let nodeAnswer: () => Promise<unknown>;
const sendMessage = vi.fn(async (action: string): Promise<unknown> => {
  if (action === 'localUserInfo') return localInfo(walletAddress);
  return nodeAnswer();
});
const nodeRequests = () =>
  sendMessage.mock.calls.filter(([action]) => action === 'userInfo').length;
const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const load = (address: string, authenticated = true) =>
  renderHook(
    (props: { address: string; authenticated: boolean }) =>
      useAccountInfoLoader(props.address, props.authenticated),
    {
      initialProps: { address, authenticated },
      wrapper: ({ children }: { children: ReactNode }) => (
        <Provider store={store}>{children}</Provider>
      ),
    }
  );

beforeEach(() => {
  vi.useFakeTimers();
  store = createStore();
  walletAddress = ME;
  nodeAnswer = async () => ({ error: 'User not authenticated' });
  sendMessage.mockClear();
  (window as any).sendMessage = sendMessage;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('useAccountInfoLoader', () => {
  it('sets the address and public key without the node', async () => {
    load(ME);
    await wait(0);
    expect(store.get(userInfoAtom)).toEqual(localInfo(ME));
  });

  it('asks the node again until it answers, then stops', async () => {
    load(ME);
    const [first, second] = ACCOUNT_INFO_RETRY_DELAYS_MS;
    await wait(first);
    expect(nodeRequests()).toBe(1);
    expect(store.get(userInfoAtom)).toEqual(localInfo(ME));

    nodeAnswer = async () => nodeInfo(ME);
    await wait(second);
    expect(nodeRequests()).toBe(2);
    expect(store.get(userInfoAtom)).toEqual(nodeInfo(ME));

    await wait(10 * 60_000);
    expect(nodeRequests()).toBe(2);
  });

  it('keeps asking after the listed waits are used up', async () => {
    load(ME);
    await wait(ACCOUNT_INFO_RETRY_DELAYS_MS.reduce((sum, ms) => sum + ms, 0));
    const asked = nodeRequests();
    await wait(3 * 60_000);
    expect(nodeRequests()).toBe(asked + 3);
  });

  it('asks at once when the network is back', async () => {
    load(ME);
    await wait(0);
    nodeAnswer = async () => nodeInfo(ME);
    window.dispatchEvent(new Event('online'));
    await wait(0);
    expect(store.get(userInfoAtom)).toEqual(nodeInfo(ME));
  });

  it('leaves info the unlock already loaded alone', async () => {
    store.set(userInfoAtom, nodeInfo(ME));
    load(ME);
    await wait(10 * 60_000);
    expect(nodeRequests()).toBe(0);
    expect(store.get(userInfoAtom)).toEqual(nodeInfo(ME));
  });

  it('drops an answer for the account that was signed in before', async () => {
    let answerLate: (info: unknown) => void = () => undefined;
    nodeAnswer = () => new Promise((resolve) => (answerLate = resolve));
    const view = load(ME);
    await wait(ACCOUNT_INFO_RETRY_DELAYS_MS[0]);
    expect(nodeRequests()).toBe(1);

    walletAddress = OTHER;
    view.rerender({ address: OTHER, authenticated: true });
    await wait(0);
    answerLate(nodeInfo(ME));
    await wait(0);
    expect(store.get(userInfoAtom)).toEqual(localInfo(OTHER));
  });

  it('asks nothing while signed out', async () => {
    const view = load(ME, false);
    await wait(60_000);
    expect(sendMessage).not.toHaveBeenCalled();

    view.rerender({ address: ME, authenticated: true });
    await wait(0);
    view.rerender({ address: '', authenticated: false });
    const asked = sendMessage.mock.calls.length;
    await wait(10 * 60_000);
    expect(sendMessage.mock.calls.length).toBe(asked);
  });
});
