import { renderHook } from '@testing-library/react';
import { Provider, createStore } from 'jotai';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const NODE = 'https://ext-node.qortal.link';
const DEVICE_ID = '8eTqYyGvDdPyprD1pJ1CbMr3eWwg3vN4VBuuwqsYtZd5';

const mocks = vi.hoisted(() => ({
  onDevice: true,
  nodeIsUp: true,
  retry: null as null | (() => void),
  events: [] as Array<{ name: string; detail: any }>,
  build: vi.fn(),
}));

vi.mock('../App', () => ({ getBaseApiReact: () => NODE }));
vi.mock('../background/background.ts', () => ({
  // createEndpoint adds the node's API key; a preview address must not carry it.
  createEndpoint: vi.fn(async (path: string) => `${NODE}${path}&apiKey=KEY`),
}));
vi.mock('../plugins/PrivateQappHost', () => ({
  canBuildPrivateAppsOnDevice: () => mocks.onDevice,
  buildPrivateAppOnDevice: mocks.build,
}));
vi.mock('../publicNode/publicNodeWatch', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  beforePublicNodeOpen: (target: { retry: () => void }) => {
    mocks.retry = target.retry;
    return mocks.nodeIsUp;
  },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('../utils/events', () => ({
  executeEvent: (name: string, detail: any) =>
    mocks.events.push({ name, detail }),
}));
vi.mock('../qdn/encryption/group-encryption', () => ({
  base64ToUint8Array: (b64: string) =>
    Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)),
}));
vi.mock('../encryption/encryption.ts', () => ({
  uint8ArrayToObject: (bytes: Uint8Array) =>
    JSON.parse(new TextDecoder().decode(bytes)),
}));

import {
  infoSnackGlobalAtom,
  settingsLocalLastUpdatedAtom,
  sortablePinnedAppsAtom,
} from '../atoms/global';
import {
  localPinnedAppsTimestamp,
  pinnedAppsStorageKey,
  savePinnedAppsFor,
  setPinnedAppsAccount,
} from '../utils/pinnedAppsStorage';
import {
  type OpenPrivateAppOptions,
  useHandlePrivateApps,
} from './useHandlePrivateApps';

const ACCOUNT = 'Qalice';
const APP = {
  service: 'DOCUMENT',
  name: 'Alice',
  identifier: 'team-app',
  groupId: 42,
};
const ENCRYPTED = 'MDAwMDAwMDAwMTAwMm5vbmNl';
const ZIP = 'UEsDBBQAAAAIAA==';
const decrypted = btoa(JSON.stringify({ app: ZIP, name: 'Team App' }));

type Route = (url: string, init?: RequestInit) => Response;

function stubNode(route: Route) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) =>
    route(url, init)
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const downloadOk: Route = () => new Response(`${ENCRYPTED}\n`, { status: 200 });

let store: ReturnType<typeof createStore>;
let snacks: Array<{ type: string; message: string }>;

async function open(
  addToPinnedApps = false,
  options?: OpenPrivateAppOptions,
  app: Record<string, unknown> = APP
) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  const { result } = renderHook(() => useHandlePrivateApps(), { wrapper });
  return result.current.openApp(app, addToPinnedApps, undefined, options);
}

const pins = () => store.get(sortablePinnedAppsAtom) as any[];
const lastSnack = () => snacks[snacks.length - 1];
const addedTab = () =>
  mocks.events.find((event) => event.name === 'addTab')?.detail?.data;

describe('useHandlePrivateApps', () => {
  beforeEach(() => {
    mocks.onDevice = true;
    mocks.nodeIsUp = true;
    mocks.events.length = 0;
    localStorage.clear();
    setPinnedAppsAccount(ACCOUNT);
    store = createStore();
    store.set(sortablePinnedAppsAtom, [] as never);
    snacks = [];
    store.sub(infoSnackGlobalAtom, () => {
      const snack = store.get(infoSnackGlobalAtom);
      if (snack) snacks.push(snack as never);
    });
    mocks.build.mockReset();
    mocks.build.mockImplementation(async (nodeUrl: string) => ({
      id: DEVICE_ID,
      url: `${nodeUrl}/render/hash/${DEVICE_ID}`,
    }));
    (window as any).sendMessage = vi.fn(async (action: string) =>
      action === 'DECRYPT_QORTAL_GROUP_DATA' ? decrypted : null
    );
  });

  afterEach(() => {
    setPinnedAppsAccount(null);
    vi.unstubAllGlobals();
  });

  it('says the node does not have the app instead of failing in atob', async () => {
    stubNode(
      () =>
        new Response(
          '{"error":1401,"message":"Data unavailable. Please try again later."}',
          { status: 404 }
        )
    );
    await open();
    expect(lastSnack()).toEqual({
      type: 'error',
      message: 'core:message.error.private_app_not_available',
    });
    expect((window as any).sendMessage).not.toHaveBeenCalled();
    expect(addedTab()).toBeUndefined();
  });

  it('shows the decrypt error (such as a missing group key) as it is', async () => {
    stubNode(downloadOk);
    (window as any).sendMessage = vi.fn(async () => ({
      error: 'Could not download the group key',
    }));
    await open();
    expect(lastSnack()).toEqual({
      type: 'error',
      message: 'Could not download the group key',
    });
  });

  it('builds the app on the phone and never posts it to the node', async () => {
    const fetchMock = stubNode(downloadOk);
    await open();
    expect((window as any).sendMessage).toHaveBeenCalledWith(
      'DECRYPT_QORTAL_GROUP_DATA',
      { base64: ENCRYPTED, groupId: 42 }
    );
    expect(mocks.build).toHaveBeenCalledWith(NODE, ZIP);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(
      `${NODE}/arbitrary/DOCUMENT/Alice/team-app?encoding=base64`
    );
    expect(addedTab()).toMatchObject({
      url: `${NODE}/render/hash/${DEVICE_ID}`,
      isPreview: true,
      isPrivate: true,
      service: 'DOCUMENT',
      name: 'Alice',
      identifier: 'team-app',
      label: 'Team App',
    });
    expect(lastSnack()).toEqual({
      type: 'success',
      message: 'core:message.generic.opened',
    });
  });

  it('refresh builds the app again at a new address', async () => {
    stubNode(downloadOk);
    await open();
    mocks.build.mockImplementation(async (nodeUrl: string) => ({
      id: 'NEW',
      url: `${nodeUrl}/render/hash/NEW`,
    }));
    addedTab().refreshFunc('tab-9');
    await vi.waitFor(() =>
      expect(
        mocks.events.find((event) => event.name === 'updateAppUrl')?.detail
      ).toEqual({ tabId: 'tab-9', url: `${NODE}/render/hash/NEW` })
    );
  });

  it('says whether the app opened', async () => {
    stubNode(downloadOk);
    expect(await open()).toBe(true);
    mocks.build.mockRejectedValue(new Error('invalid app: no files'));
    expect(await open()).toBe(false);
    // It opens later, once the public node is back.
    mocks.nodeIsUp = false;
    expect(await open()).toBe(false);
  });

  it('asks for a name and an identifier with any characters', async () => {
    const fetchMock = stubNode(downloadOk);
    await open(false, undefined, {
      ...APP,
      name: 'Minter Helper',
      identifier: 'what/next?#1',
    });
    expect(fetchMock.mock.calls[0][0]).toBe(
      `${NODE}/arbitrary/DOCUMENT/Minter%20Helper/what%2Fnext%3F%231?encoding=base64`
    );
  });

  it('tells a window how far it is and why it failed, with no message over it', async () => {
    stubNode(downloadOk);
    const onProgress = vi.fn();
    const onError = vi.fn();
    mocks.build.mockRejectedValue(new Error('invalid app: no files'));
    await open(true, { onError, onProgress });
    expect(onProgress.mock.calls).toEqual([
      ['core:message.generic.downloading_decrypting_app'],
      ['core:message.generic.building_app'],
    ]);
    expect(onError.mock.calls).toEqual([['core:message.error.build_app']]);
    expect(snacks).toEqual([]);
    expect(pins()).toEqual([]);
  });

  it('tells a window that the app waits for the public node, and opens it later without the window', async () => {
    stubNode(downloadOk);
    const onProgress = vi.fn();
    const onError = vi.fn();
    mocks.nodeIsUp = false;
    expect(await open(true, { onError, onProgress })).toBe(false);
    expect(onError.mock.calls).toEqual([['core:public_node_down.body_open']]);
    expect(addedTab()).toBeUndefined();

    // The window is done with it: it must not look busy again.
    mocks.nodeIsUp = true;
    mocks.retry!();
    await vi.waitFor(() => expect(addedTab()).toBeDefined());
    expect(onProgress).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(lastSnack().message).toBe('core:message.generic.opened');
  });

  describe('the pin of a private app', () => {
    const LOGO = 'data:image/png;base64,bG9nbw==';
    const pinOf = (changes: Record<string, unknown> = {}) => ({
      isPrivate: true,
      isPreview: true,
      privateAppProperties: {
        ...APP,
        appName: 'Team App',
        logo: LOGO,
        ...changes,
      },
    });
    const mail = { name: 'Q-Mail', service: 'APP' };
    const storedPins = () =>
      JSON.parse(localStorage.getItem(pinnedAppsStorageKey(ACCOUNT))!)
        ?.sortablePinnedApps;
    /** The pins as they were kept at 1000. */
    const pinned = (...list: unknown[]) => {
      store.set(sortablePinnedAppsAtom, list as never);
      const now = vi.spyOn(Date, 'now').mockReturnValue(1000);
      savePinnedAppsFor(ACCOUNT, list);
      now.mockRestore();
    };

    beforeEach(() => {
      stubNode(downloadOk);
      (window as any).sendMessage = vi.fn(async () =>
        btoa(JSON.stringify({ app: ZIP, name: 'Team App', logo: 'bG9nbw==' }))
      );
    });

    it('is made once, however often the app is added', async () => {
      await open(true);
      expect(pins()).toEqual([pinOf()]);
      expect(storedPins()).toEqual([pinOf()]);
      expect(store.get(settingsLocalLastUpdatedAtom)).toBeGreaterThan(0);

      store.set(settingsLocalLastUpdatedAtom, 0);
      await open(true);
      expect(pins()).toEqual([pinOf()]);
      expect(store.get(settingsLocalLastUpdatedAtom)).toBe(0);
    });

    it('gets the new name, logo and group of a new version, in its place', async () => {
      pinned(
        pinOf({
          appName: 'Old',
          groupId: 7,
          logo: 'data:image/png;base64,b2xk',
        }),
        mail
      );
      await open(true);
      expect(pins()).toEqual([pinOf(), mail]);
      expect(storedPins()).toEqual([pinOf(), mail]);
      expect(store.get(settingsLocalLastUpdatedAtom)).toBeGreaterThan(0);
    });

    it('gets its logo at the next opening when it came from QDN without one', async () => {
      pinned(mail, pinOf({ logo: undefined }));
      await open(false);
      expect(pins()).toEqual([mail, pinOf()]);
      expect(storedPins()).toEqual([mail, pinOf()]);
      // Not a change to the layout: nothing to save, and a newer one that
      // another device saved still counts as newer.
      expect(localPinnedAppsTimestamp()).toBe(1000);
      expect(store.get(settingsLocalLastUpdatedAtom)).toBe(0);
    });

    describe('after a new version was published here', () => {
      const showPublished = (account: string | null = ACCOUNT) => {
        const wrapper = ({ children }: { children: ReactNode }) => (
          <Provider store={store}>{children}</Provider>
        );
        const { result } = renderHook(() => useHandlePrivateApps(), {
          wrapper,
        });
        result.current.showPublishedOnPin(
          account,
          { ...APP, appName: 'Team App', logo: 'bG9nbw==', zip: new Blob() },
          { logo: 'bG9nbw==', publishedAt: 5000 }
        );
      };
      const old = pinOf({ appName: 'Old', groupId: 7, publishedAt: 4000 });

      it('shows it at once, as a change to save', () => {
        pinned(mail, old);
        showPublished();
        expect(pins()).toEqual([mail, pinOf({ publishedAt: 5000 })]);
        expect(storedPins()).toEqual([mail, pinOf({ publishedAt: 5000 })]);
        expect(store.get(settingsLocalLastUpdatedAtom)).toBeGreaterThan(0);
      });

      it('is not made by it, nor changed for another account', () => {
        pinned(mail);
        showPublished();
        expect(pins()).toEqual([mail]);
        pinned(old);
        showPublished('Qbob');
        expect(pins()).toEqual([old]);
      });

      it('knows since when, as long as the app opens as that version', async () => {
        pinned(pinOf({ publishedAt: 5000 }));
        await open(true);
        expect(pins()).toEqual([pinOf({ publishedAt: 5000 })]);

        (window as any).sendMessage = vi.fn(async () =>
          btoa(JSON.stringify({ app: ZIP, name: 'Newer', logo: 'bG9nbw==' }))
        );
        await open(true, undefined, pins()[0].privateAppProperties);
        expect(pins()).toEqual([pinOf({ appName: 'Newer' })]);
      });
    });

    it('is not made by only opening the app', async () => {
      pinned(mail);
      await open(false);
      expect(pins()).toEqual([mail]);
    });

    it('goes to no other account that signs in while the app loads', async () => {
      (window as any).sendMessage = vi.fn(async () => {
        setPinnedAppsAccount('Qbob');
        return btoa(JSON.stringify({ app: ZIP, name: 'Team App' }));
      });
      await open(true);
      expect(pins()).toEqual([]);
      expect(localStorage.getItem(pinnedAppsStorageKey('Qbob'))).toBeNull();
    });
  });

  it('reports a build failure on the phone', async () => {
    stubNode(downloadOk);
    mocks.build.mockRejectedValue(new Error('invalid app: no files'));
    await open();
    expect(lastSnack()).toEqual({
      type: 'error',
      message: 'core:message.error.build_app',
    });
    expect(addedTab()).toBeUndefined();
  });

  describe('away from the phone (the node builds a preview)', () => {
    beforeEach(() => {
      mocks.onDevice = false;
    });

    it('explains that a node without its API key cannot build it', async () => {
      stubNode((url) =>
        url.includes('/zip?preview=true')
          ? new Response(
              '{"error":4,"message":"Missing \'X-API-KEY\' header"}',
              {
                status: 403,
              }
            )
          : downloadOk(url)
      );
      await open();
      expect(lastSnack()).toEqual({
        type: 'error',
        message: 'core:message.error.private_app_needs_own_node',
      });
    });

    it("opens the node's preview without the API key in the frame address", async () => {
      const fetchMock = stubNode((url) =>
        url.includes('/zip?preview=true')
          ? new Response('/render/hash/HASH58?secret=SECRET58', { status: 200 })
          : downloadOk(url)
      );
      await open();
      const post = fetchMock.mock.calls.find(([url]) =>
        String(url).includes('/zip?preview=true')
      );
      expect(post?.[0]).toBe(
        `${NODE}/arbitrary/APP/Alice/zip?preview=true&apiKey=KEY`
      );
      expect(post?.[1]).toMatchObject({ method: 'POST', body: ZIP });
      expect(addedTab()?.url).toBe(
        `${NODE}/render/hash/HASH58?secret=SECRET58`
      );
    });

    it('does not open a page the node sent instead of a preview address', async () => {
      stubNode((url) =>
        url.includes('/zip?preview=true')
          ? new Response('Unable to generate preview URL', { status: 200 })
          : downloadOk(url)
      );
      await open();
      expect(lastSnack()).toEqual({
        type: 'error',
        message: 'core:message.error.build_app',
      });
      expect(addedTab()).toBeUndefined();
    });
  });
});
