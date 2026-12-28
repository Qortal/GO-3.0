import { act, fireEvent, render, screen } from '@testing-library/react';
import { Provider, createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  zip: null as unknown,
  listener: null as null | ((event: { kind?: string }) => void),
  consumed: [] as string[],
  entry: [] as boolean[],
}));
vi.mock('../../../plugins/ShareReceiver', () => ({
  isShareReceiverAvailable: () => true,
  ShareReceiver: {
    getPendingDevZip: vi.fn(async () => {
      const zip = native.zip;
      native.zip = null;
      return zip;
    }),
    consumeSharedFile: vi.fn(async (path: string) => {
      native.consumed.push(path);
    }),
    setDevZipTarget: vi.fn(async (enabled: boolean) => {
      native.entry.push(enabled);
    }),
    addShareListener: vi.fn(async (listener) => {
      native.listener = listener;
      return { remove: vi.fn() };
    }),
  },
}));
vi.mock('@capacitor/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@capacitor/core')>()),
  Capacitor: { convertFileSrc: (path: string) => `http://localhost${path}` },
}));
vi.mock('../../../utils/globalApi', () => ({
  getBaseApiReact: () => 'https://node.example',
}));
const build = vi.hoisted(() => ({ zips: [] as string[], fail: false }));
vi.mock('../../../plugins/PrivateQappHost', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../plugins/PrivateQappHost')
  >()),
  buildPrivateAppOnDevice: vi.fn(async (_node: string, zip: string) => {
    if (build.fail) throw new Error('no index.html');
    build.zips.push(zip);
    return { id: 'x', url: 'http://node/render/hash/x', startPage: true };
  }),
}));

import '../../../i18n/i18n';
import { appLockedAtom } from '../../../atoms/presence';
import { APP_LOCK_EVENT_TTL_MS } from '../../../lib/appLockEventGate';
import {
  infoSnackGlobalAtom,
  openSnackGlobalAtom,
} from '../../../atoms/global';
import { subscribeToEvent, unsubscribeFromEvent } from '../../../utils/events';
import { DevZipHost } from './DevZipHost';
import { goDevModeEnabledAtom } from './devModeApp';
import {
  DEV_ZIP_REQUEST_EVENT,
  initDevZipIntake,
  resetDevZipIntake,
} from './devZipIntake';

const ZIP = new Uint8Array([0x50, 0x4b, 3, 4, 1, 2]);
const item = {
  path: '/cache/shared_media/1_my-app.zip',
  name: 'my-app.zip',
  mimeType: 'application/zip',
  size: ZIP.length,
};

/** jsdom's own Blob, which its FileReader reads (a Response's is Node's). */
const fileResponse = (bytes: BlobPart) =>
  ({ ok: true, blob: async () => new Blob([bytes]) }) as Response;

const EVENTS = ['go-close-windows', 'addTab', 'open-apps-mode'];
let fired: { name: string; detail: unknown }[] = [];
const onEvent = (event: Event) =>
  fired.push({ name: event.type, detail: (event as CustomEvent).detail });

const setUp = (enabled = true) => {
  const store = createStore();
  store.set(goDevModeEnabledAtom, enabled);
  const view = render(
    <Provider store={store}>
      <DevZipHost />
    </Provider>
  );
  return { store, view };
};
const settle = () => act(() => new Promise((done) => setTimeout(done, 60)));
const zipOpenedWithGo = async (zip: unknown) => {
  native.zip = zip;
  native.listener?.({ kind: 'devZip' });
  await settle();
};
const answer = async (name: 'Open' | 'Cancel') => {
  fireEvent.click(screen.getByRole('button', { name }));
  await settle();
};
const names = () => fired.map((event) => event.name);
const said = (store: ReturnType<typeof createStore>) =>
  store.get(openSnackGlobalAtom)
    ? (store.get(infoSnackGlobalAtom) as { message: string }).message
    : null;

beforeEach(() => {
  resetDevZipIntake();
  native.zip = null;
  native.listener = null;
  native.consumed = [];
  native.entry = [];
  build.zips = [];
  build.fail = false;
  fired = [];
  globalThis.fetch = vi.fn(async () => fileResponse(ZIP)) as typeof fetch;
  EVENTS.forEach((name) => subscribeToEvent(name, onEvent));
});
afterEach(() => {
  EVENTS.forEach((name) => unsubscribeFromEvent(name, onEvent));
});

describe('DevZipHost', () => {
  it('has GO in "Open with" only while Dev Mode is on', async () => {
    const { store } = setUp(false);
    expect(native.entry).toEqual([false]);
    act(() => store.set(goDevModeEnabledAtom, true));
    expect(native.entry).toEqual([false, true]);
    act(() => store.set(goDevModeEnabledAtom, false));
    expect(native.entry).toEqual([false, true, false]);
  });

  it('opens the zip GO was started with', async () => {
    native.zip = { item, tooLarge: false };
    const { store } = setUp();
    await settle();
    await answer('Open');
    expect(names()).toEqual(EVENTS);
    expect(fired[1].detail).toEqual({
      data: expect.objectContaining({
        fromOtherApp: true,
        isDevZip: true,
        isPreview: true,
        label: 'my-app',
        name: 'Dev: my-app',
        url: 'http://node/render/hash/x',
      }),
    });
    expect(build.zips).toEqual([btoa(String.fromCharCode(...ZIP))]);
    expect(native.consumed).toEqual([item.path]);
    expect(said(store)).toBeNull();
  });

  it('opens a zip while GO runs, once', async () => {
    setUp();
    await settle();
    expect(fired).toEqual([]);
    await zipOpenedWithGo({ item, tooLarge: false });
    await answer('Open');
    expect(names()).toEqual(EVENTS);
    native.listener?.({ kind: 'devZip' });
    await settle();
    expect(names()).toEqual(EVENTS);
  });

  it('asks first, and reads nothing until then', async () => {
    setUp();
    await zipOpenedWithGo({ item, tooLarge: false });
    expect(screen.getByRole('dialog').textContent).toContain('my-app.zip');
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(fired).toEqual([]);
    await answer('Cancel');
    expect(fired).toEqual([]);
    expect(build.zips).toEqual([]);
    expect(native.consumed).toEqual([item.path]);
  });

  it('asks about the newest one only', async () => {
    setUp();
    await zipOpenedWithGo({ item, tooLarge: false });
    const newer = {
      ...item,
      path: '/cache/shared_media/2_b.zip',
      name: 'b.zip',
    };
    await zipOpenedWithGo({ item: newer, tooLarge: false });
    expect(native.consumed).toEqual([item.path]);
    expect(screen.getByRole('dialog').textContent).toContain('b.zip');
  });

  it('asks about one that came before the sign-in, unless it is old', async () => {
    const start = 1_800_000_000_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      native.zip = { item, tooLarge: false };
      initDevZipIntake();
      await settle();
      clock.mockReturnValue(start + APP_LOCK_EVENT_TTL_MS + 1);
      const { view } = setUp();
      await settle();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(native.consumed).toEqual([item.path]);
      view.unmount();

      await zipOpenedWithGo({ item, tooLarge: false });
      setUp();
      expect(screen.getByRole('dialog').textContent).toContain('my-app.zip');
    } finally {
      clock.mockRestore();
    }
  });

  it('asks about one held by the lock screen once GO is unlocked', async () => {
    const { store } = setUp();
    act(() => store.set(appLockedAtom, true));
    const held = (event: Event) => event.stopImmediatePropagation();
    document.addEventListener(DEV_ZIP_REQUEST_EVENT, held, true);
    await zipOpenedWithGo({ item, tooLarge: false });
    document.removeEventListener(DEV_ZIP_REQUEST_EVENT, held, true);
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => store.set(appLockedAtom, false));
    expect(screen.getByRole('dialog').textContent).toContain('my-app.zip');
  });

  it('leaves other shares alone', async () => {
    setUp();
    await settle();
    native.zip = { item, tooLarge: false };
    native.listener?.({ kind: 'chat' });
    native.listener?.({});
    await settle();
    expect(fired).toEqual([]);
  });

  it('opens nothing while Dev Mode is off, and says so', async () => {
    const { store } = setUp(false);
    await zipOpenedWithGo({ item, tooLarge: false });
    expect(fired).toEqual([]);
    expect(native.consumed).toEqual([item.path]);
    expect(said(store)).toMatch(/^Dev Mode is off/);
  });

  it.each([
    [{ tooLarge: true }, 'The zip is too large (64 MB at most)'],
    [{ tooLarge: false }, "Couldn't read the zip"],
  ])('says why %j does not open, and stays where it is', async (zip, text) => {
    const { store } = setUp();
    await zipOpenedWithGo(zip);
    expect(fired).toEqual([]);
    expect(said(store)).toBe(text);
  });

  it('stays where it is for a zip that is no Q-App, or no zip', async () => {
    build.fail = true;
    const { store } = setUp();
    await zipOpenedWithGo({ item, tooLarge: false });
    await answer('Open');
    expect(fired).toEqual([]);
    expect(said(store)).toMatch(/^Couldn't open this zip as a Q-App/);
    globalThis.fetch = vi.fn(async () =>
      fileResponse('<html>')
    ) as typeof fetch;
    await zipOpenedWithGo({ item, tooLarge: false });
    await answer('Open');
    expect(said(store)).toBe('That file is not a .zip');
  });
});
