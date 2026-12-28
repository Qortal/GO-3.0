import { act, render } from '@testing-library/react';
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
    return { id: 'x', url: 'http://node/render/hash/x' };
  }),
}));

import '../../../i18n/i18n';
import {
  infoSnackGlobalAtom,
  openSnackGlobalAtom,
} from '../../../atoms/global';
import { subscribeToEvent, unsubscribeFromEvent } from '../../../utils/events';
import { DevZipHost } from './DevZipHost';
import { goDevModeEnabledAtom } from './devModeApp';
import { resetDevZipIntake } from './devZipIntake';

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
    expect(names()).toEqual(EVENTS);
    expect(fired[1].detail).toEqual({
      data: expect.objectContaining({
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
    expect(names()).toEqual(EVENTS);
    native.listener?.({ kind: 'devZip' });
    await settle();
    expect(names()).toEqual(EVENTS);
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
    expect(fired).toEqual([]);
    expect(said(store)).toMatch(/^Couldn't open this zip as a Q-App/);
    globalThis.fetch = vi.fn(async () =>
      fileResponse('<html>')
    ) as typeof fetch;
    await zipOpenedWithGo({ item, tooLarge: false });
    expect(said(store)).toBe('That file is not a .zip');
  });
});
