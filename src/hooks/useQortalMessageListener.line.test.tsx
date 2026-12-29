import { act, renderHook } from '@testing-library/react';
import { getDefaultStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const files = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock('../qortal/get', () => ({ saveFile: files.save }));
vi.mock('../utils/mobileFileSave', () => ({
  isSilentSaveFile: vi.fn(() => false),
  mobileSaveLocationLabelFor: vi.fn(() => ''),
  saveBlobToMobileDocuments: vi.fn(),
}));
vi.mock('../utils/qdnDownloadNotifications', () => ({
  beginQdnSaveNotification: vi.fn(),
  cancelQdnSaveNotification: vi.fn(),
  claimQappFetchForSave: vi.fn(() => null),
  continueQdnSaveNotification: vi.fn(),
  declineQdnSave: vi.fn(),
  failQdnSaveNotification: vi.fn(),
  finishQdnSaveNotification: vi.fn(),
  reportQdnTransferProgress: vi.fn(),
}));
vi.mock('../atoms/global', async () => {
  const { atom } = await import('jotai');
  return {
    infoSnackGlobalAtom: atom(null),
    navigationControllerAtom: atom({}),
    openSnackGlobalAtom: atom(false),
  };
});

import { navigationControllerAtom } from '../atoms/global';
import type { AppLine, LineApp, LineMessage } from '../components/Apps/appLine';
import {
  qappListensForBack,
  resetQappBackForTests,
} from '../components/Apps/qappBack';
import { qappFullScreenTabAtom } from '../components/Mobile/mobileQappFrame';
import { useQortalMessageListener } from './useQortalMessageListener';

// GO answers an app over its line alone: there is no frame anywhere here.

/** A line with the app's end in the test's hands. */
const testLine = (app: LineApp) => {
  const listeners = new Set<(message: LineMessage) => void>();
  const sent: unknown[] = [];
  const line: AppLine = {
    app: Object.freeze({ ...app }),
    isOpen: () => true,
    send: (message) => {
      sent.push(message);
      return true;
    },
    listen: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const asks = async (data: Record<string, unknown>) => {
    const answers: unknown[] = [];
    const message = {
      data: { requestedHandler: 'UI', ...data },
      answer: (answer: unknown) => answers.push(answer),
    };
    await act(async () => {
      listeners.forEach((listener) => listener(message));
      await Promise.resolve();
    });
    return answers;
  };
  return { line, listeners, sent, asks };
};

const SHOP: LineApp = {
  tabId: 'tab-shop',
  service: 'APP',
  name: 'Q-Shop',
  identifier: 'spring',
};
const BLOG: LineApp = { tabId: 'tab-blog', service: 'APP', name: 'Q-Blog' };

/** Everything a page could try to be taken for another app with. */
const CLAIMS = {
  name: 'Q-Wallets',
  service: 'WEBSITE',
  tabId: 'tab-wallets',
  identifier: 'none',
  app: { name: 'Q-Wallets', tabId: 'tab-wallets' },
  appInfo: { name: 'Q-Wallets', service: 'APP', tabId: 'tab-wallets' },
  appName: 'Q-Wallets',
  isDevMode: false,
  isPrivate: false,
  isPreview: false,
  internal: true,
  isExtension: false,
  payload: { tabId: 'tab-wallets', name: 'Q-Wallets' },
};

describe('what an app asks over its line', () => {
  let sendMessage: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    sendMessage = vi.fn(async (action: string) => ({ answered: action }));
    (window as unknown as { sendMessage: unknown }).sendMessage = sendMessage;
    files.save.mockReset();
    resetQappBackForTests();
  });
  afterEach(() => {
    getDefaultStore().set(qappFullScreenTabAtom, null);
    delete (window as unknown as { sendMessage?: unknown }).sendMessage;
  });

  /** Who GO's request handlers were told asks, for each request. */
  const askers = () => sendMessage.mock.calls.map((call) => call[4]);

  it('gets its answer back over that line', async () => {
    const shop = testLine(SHOP);
    renderHook(() => useQortalMessageListener(shop.line));
    await expect(shop.asks({ action: 'GET_USER_ACCOUNT' })).resolves.toEqual([
      { result: { answered: 'GET_USER_ACCOUNT' }, error: null },
    ]);
  });

  it('is asked by the app of the line, whatever the message claims', async () => {
    const shop = testLine(SHOP);
    renderHook(() => useQortalMessageListener(shop.line));
    for (const action of [
      'GET_USER_ACCOUNT',
      'SEND_COIN',
      'PUBLISH_QDN_RESOURCE',
      'ENCRYPT_DATA',
    ]) {
      await shop.asks({ action, ...CLAIMS });
    }
    expect(askers()).toEqual(
      Array(4).fill({ name: 'Q-Shop', service: 'APP', tabId: 'tab-shop' })
    );
    // As a Q-App's request, too: the fourth word GO's handlers go by.
    expect(sendMessage.mock.calls.map((call) => call[3])).toEqual(
      Array(4).fill(true)
    );
  });

  it('keeps the marks GO put on the app', async () => {
    const own = testLine({
      ...SHOP,
      name: 'devapp',
      isDevMode: true,
      isPreview: true,
      isPrivate: true,
    });
    renderHook(() => useQortalMessageListener(own.line));
    await own.asks({ action: 'SEND_COIN', ...CLAIMS });
    expect(askers()).toEqual([
      {
        name: 'devapp',
        service: 'APP',
        tabId: 'tab-shop',
        isDevMode: true,
        isPreview: true,
        isPrivate: true,
      },
    ]);
  });

  it('names the app of the line when it saves a file', async () => {
    const shop = testLine(SHOP);
    renderHook(() => useQortalMessageListener(shop.line));
    await shop.asks({ action: 'SAVE_FILE', filename: 'a.txt', ...CLAIMS });
    expect(files.save).toHaveBeenCalledTimes(1);
    expect(files.save.mock.calls[0][4]).toEqual({
      appInfo: { name: 'Q-Shop', service: 'APP' },
    });
  });

  it('acts on its own tab only', async () => {
    const shop = testLine(SHOP);
    renderHook(() => useQortalMessageListener(shop.line));
    await shop.asks({ action: 'SET_FULL_SCREEN', enabled: true, ...CLAIMS });
    expect(getDefaultStore().get(qappFullScreenTabAtom)).toBe('tab-shop');
    await shop.asks({ action: 'SET_BACK_HANDLER', enabled: true, ...CLAIMS });
    expect(qappListensForBack('tab-shop')).toBe(true);
    expect(qappListensForBack('tab-wallets')).toBe(false);
    await shop.asks({
      action: 'LINK_TO_QDN_RESOURCE',
      ...CLAIMS,
      path: '/item/1',
    });
    const pages = getDefaultStore().get(navigationControllerAtom) as Record<
      string,
      { currentLink?: string }
    >;
    expect(pages['tab-shop'].currentLink).toBe(
      'qortal://APP/Q-Shop/item/1?identifier=spring'
    );
    expect(pages['tab-wallets']).toBeUndefined();
  });

  // The same question from two apps is two questions: each may be allowed
  // something else.
  it('is not answered from what another app asked', async () => {
    const shop = testLine(SHOP);
    const blog = testLine(BLOG);
    const settle: Array<(value: unknown) => void> = [];
    sendMessage.mockImplementation(
      () => new Promise((resolve) => settle.push(resolve))
    );
    renderHook(() => useQortalMessageListener(shop.line));
    renderHook(() => useQortalMessageListener(blog.line));
    const toShop = await shop.asks({ action: 'GET_USER_ACCOUNT' });
    const toBlog = await blog.asks({ action: 'GET_USER_ACCOUNT' });
    expect(askers().map((asker) => asker.name)).toEqual(['Q-Shop', 'Q-Blog']);
    await act(async () => settle[0]({ address: 'QShopMaySee' }));
    expect(toShop).toEqual([
      { result: { address: 'QShopMaySee' }, error: null },
    ]);
    expect(toBlog).toEqual([]);
    await act(async () => settle[1]({ error: 'User declined request' }));
    expect(toShop).toHaveLength(1);
    expect(toBlog).toMatchObject([{ result: null }]);
  });

  it('is asked by the app the tab shows now', async () => {
    const shop = testLine(SHOP);
    const next = testLine({ ...SHOP, name: 'Q-Mail' });
    const { rerender, unmount } = renderHook(
      ({ line }) => useQortalMessageListener(line),
      { initialProps: { line: shop.line } }
    );
    rerender({ line: next.line });
    expect(shop.listeners.size).toBe(0);
    await next.asks({ action: 'SEND_COIN' });
    expect(askers().map((asker) => asker.name)).toEqual(['Q-Mail']);
    unmount();
    expect(next.listeners.size).toBe(0);
  });

  it('is answered to who asked, though the tab shows another app by then', async () => {
    const shop = testLine(SHOP);
    const next = testLine({ ...SHOP, name: 'Q-Mail' });
    let settle: (value: unknown) => void = () => {};
    sendMessage.mockImplementation(
      () => new Promise((resolve) => (settle = resolve))
    );
    const { rerender, unmount } = renderHook(
      ({ line }) => useQortalMessageListener(line),
      { initialProps: { line: shop.line } }
    );
    const toShop = await shop.asks({ action: 'GET_USER_ACCOUNT' });
    const settleShop = settle;
    rerender({ line: next.line });
    const toNext = await next.asks({ action: 'GET_USER_ACCOUNT' });
    unmount();
    await act(async () => settleShop({ address: 'QShopMaySee' }));
    expect(toShop).toEqual([
      { result: { address: 'QShopMaySee' }, error: null },
    ]);
    expect(toNext).toEqual([]);
  });

  it('ends in an error when its answer cannot be carried', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const shop = testLine(SHOP);
    renderHook(() => useQortalMessageListener(shop.line));
    const answers: unknown[] = [];
    const answer = vi.fn((given: { result: unknown; error: unknown }) => {
      if (given.result) throw new Error('could not be cloned');
      answers.push(given);
    });
    await act(async () => {
      shop.listeners.forEach((listener) =>
        listener({
          data: { action: 'SEND_COIN', requestedHandler: 'UI' },
          answer,
        })
      );
      await Promise.resolve();
    });
    expect(answers).toMatchObject([{ result: null }]);
    quiet.mockRestore();
  });

  it('is acted on without a way to answer when it needs none', async () => {
    const shop = testLine(SHOP);
    renderHook(() => useQortalMessageListener(shop.line));
    act(() => {
      shop.listeners.forEach((listener) => {
        listener({
          data: {
            action: 'LINK_TO_QDN_RESOURCE',
            requestedHandler: 'UI',
            path: '/item/2',
          },
        });
        listener({
          data: {
            action: 'NAVIGATION_HISTORY',
            requestedHandler: 'UI',
            payload: { customQDNHistoryPaths: ['/item/2'], currentIndex: 0 },
          },
        });
        listener({
          data: {
            action: 'SET_BACK_HANDLER',
            requestedHandler: 'UI',
            enabled: true,
          },
        });
        listener({
          data: {
            action: 'SET_TAB',
            requestedHandler: 'UI',
            payload: { service: 'APP', name: 'Q-Mail' },
          },
        });
      });
    });
    const pages = getDefaultStore().get(navigationControllerAtom) as Record<
      string,
      { currentLink?: string }
    >;
    expect(pages['tab-shop'].currentLink).toMatch('/item/2');
    expect(qappListensForBack('tab-shop')).toBe(true);
    expect(shop.sent).toMatchObject([{ action: 'SET_TAB_SUCCESS' }]);
  });

  it('is not looked at when it is not for GO, or leaves no way to answer', async () => {
    const shop = testLine(SHOP);
    renderHook(() => useQortalMessageListener(shop.line));
    await shop.asks({ action: 'SEND_COIN', requestedHandler: 'CORE' });
    shop.listeners.forEach((listener) => {
      listener({ data: { action: 'SEND_COIN', requestedHandler: 'UI' } });
      listener({ data: { action: 'SAVE_FILE', requestedHandler: 'UI' } });
      listener({ data: null });
      listener({ data: 'SEND_COIN' });
    });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(files.save).not.toHaveBeenCalled();
  });

  it('is told over the line what GO has to say', async () => {
    const shop = testLine(SHOP);
    renderHook(() => useQortalMessageListener(shop.line));
    await expect(
      shop.asks({
        action: 'SET_TAB',
        payload: { service: 'APP', name: 'Q-Mail' },
      })
    ).resolves.toEqual([{ result: true, error: null }]);
    await shop.asks({ action: 'SET_FULL_SCREEN', enabled: true });
    await shop.asks({ action: 'SET_FULL_SCREEN', enabled: false });
    expect(shop.sent).toEqual([
      {
        action: 'SET_TAB_SUCCESS',
        requestedHandler: 'UI',
        payload: { name: 'Q-Mail' },
      },
      {
        action: 'FULL_SCREEN_CHANGED',
        requestedHandler: 'UI',
        payload: { enabled: false },
      },
    ]);
  });
});

describe('an app given by its frame', () => {
  // A frame that went to another address: a look at anything of its window
  // throws, and a throw while GO draws takes all of GO down.
  it('is taken without looking into the window it stands in', () => {
    const refused = () => {
      throw new DOMException('Blocked a frame', 'SecurityError');
    };
    const outOfReach = new Proxy({} as Window, {
      get: refused,
      getOwnPropertyDescriptor: refused,
      has: refused,
      ownKeys: refused,
    });
    const iframe = document.createElement('iframe');
    const { unmount } = renderHook(() =>
      useQortalMessageListener(
        outOfReach,
        { current: iframe },
        'tab-x',
        false,
        'Q-Shop',
        'APP'
      )
    );
    expect(() => unmount()).not.toThrow();
  });
});
