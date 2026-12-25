import { act, cleanup, render, screen } from '@testing-library/react';
import { getDefaultStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@capacitor/core', async (importOriginal) => {
  const core = await importOriginal<typeof import('@capacitor/core')>();
  return {
    ...core,
    Capacitor: { ...core.Capacitor, isNativePlatform: () => true },
  };
});
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: async () => ({ remove: () => undefined }),
    getInfo: async () => ({ version: '0.0.21' }),
  },
}));
vi.mock('../../background/background', () => ({
  createEndpoint: async (path: string) => `http://node${path}`,
}));
vi.mock('../../appUpdate/appUpdateNotice', () => ({
  announceAppUpdate: vi.fn(async () => undefined),
  removeAppUpdateNotice: vi.fn(),
}));
import '../../i18n/i18n';

import {
  appUpdateCheckAtom,
  appUpdateDismissedVersionAtom,
  appUpdateInstalledVersionAtom,
  appUpdateReleaseAtom,
  appUpdateReleaseListAtom,
  appUpdateWindowOpenAtom,
} from '../../appUpdate/appUpdateAtoms';
import {
  checkForAppUpdate,
  closeAppUpdateWindow,
  openAppUpdateWindow,
  resetAppUpdateControllerForTests,
} from '../../appUpdate/appUpdateController';
import { AppUpdateWindow } from './AppUpdateWindow';

const store = getDefaultStore();

type Share = {
  created: number;
  /** Whether the node can deliver the document. */
  there: boolean;
  /** Whether the node knows the title without it. */
  titled?: boolean;
  version: string;
};

const v21: Share = { created: 2000, there: true, version: '0.0.21' };

/** The shares the node knows of. */
let shares: Share[];

const idOf = ({ version }: Share) => `qshare_file_go-30-${version}_metadata`;

const answer = (url: string): unknown => {
  if (url.includes('/arbitrary/resources?')) {
    return shares.map((share) => ({
      created: share.created,
      identifier: idOf(share),
      service: 'DOCUMENT',
      ...(share.titled
        ? { metadata: { title: `GO 3.0 v${share.version}` } }
        : {}),
    }));
  }
  const share = shares.find((one) => url.endsWith(`/${idOf(one)}`));
  if (!share?.there) return null;
  return {
    files: [
      {
        filename: `GO 3.0 v${share.version}.apk`,
        identifier: `file-${share.version}`,
        service: 'FILE',
        size: 76_000_000,
      },
    ],
    htmlDescription: `<p>Changes in ${share.version}</p>`,
    title: `GO 3.0 v${share.version}`,
  };
};

/** From the account menu, or with a tap on the notification. */
const openScreen = () =>
  act(async () => {
    openAppUpdateWindow();
    await vi.waitFor(() =>
      expect(store.get(appUpdateReleaseListAtom).status).toBe('ready')
    );
  });

const lookInBackground = () =>
  act(async () => {
    await checkForAppUpdate();
  });

const installButton = () =>
  screen.queryByRole('button', { name: 'Install update' });

describe('GO 3.0 Updates with looks in the background', () => {
  beforeEach(() => {
    localStorage.clear();
    resetAppUpdateControllerForTests();
    store.set(appUpdateInstalledVersionAtom, '');
    store.set(appUpdateReleaseAtom, null);
    store.set(appUpdateDismissedVersionAtom, null);
    store.set(appUpdateWindowOpenAtom, false);
    store.set(appUpdateCheckAtom, { checkedAt: 0, status: 'idle' });
    store.set(appUpdateReleaseListAtom, {
      loadedAt: 0,
      missing: 0,
      releases: [],
      status: 'idle',
    });
    shares = [v21];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const body = answer(String(url));
        return { json: async () => body, ok: body !== null };
      })
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  describe.each([
    ['is not named by the node either', false],
    ['is known by its title', true],
  ])('for a version that cannot be read at first and %s', (_, titled) => {
    const v22 = (there: boolean): Share => ({
      created: 3000,
      there,
      titled,
      version: '0.0.22',
    });

    it('offers it in the open screen once a look could read it', async () => {
      shares = [v22(false), v21];
      render(<AppUpdateWindow />);
      await openScreen();
      expect(installButton()).toBeNull();

      shares = [v22(true), v21];
      await lookInBackground();
      expect(installButton()).toBeInTheDocument();
      expect(screen.getByText('Changes in 0.0.22')).toBeInTheDocument();
      expect(screen.queryByText(/^Your node is still fetching/)).toBeNull();
    });

    it('offers it when the screen is opened right after that look', async () => {
      shares = [v22(false), v21];
      render(<AppUpdateWindow />);
      await openScreen();
      act(() => closeAppUpdateWindow());

      shares = [v22(true), v21];
      await lookInBackground();
      await openScreen();
      expect(installButton()).toBeInTheDocument();
    });

    it('asks again when the screen is opened again', async () => {
      shares = [v22(false), v21];
      render(<AppUpdateWindow />);
      await openScreen();
      act(() => closeAppUpdateWindow());

      shares = [v22(true), v21];
      await openScreen();
      expect(installButton()).toBeInTheDocument();
    });

    it('keeps what was read of it when the node cannot give it any more', async () => {
      shares = [v22(true), v21];
      await lookInBackground();
      const read = store.get(appUpdateReleaseAtom);
      expect(read).toMatchObject({ identifier: 'file-0.0.22' });

      shares = [v22(false), v21];
      await lookInBackground();
      expect(store.get(appUpdateReleaseAtom)).toEqual(read);

      render(<AppUpdateWindow />);
      await openScreen();
      expect(installButton()).toBeInTheDocument();
      expect(screen.queryByText(/^Could not check yet/)).toBeNull();
    });
  });

  it('offers what was found although the node lists it no longer', async () => {
    shares = [{ created: 3000, there: true, version: '0.0.22' }, v21];
    await lookInBackground();
    shares = [v21];
    render(<AppUpdateWindow />);
    await openScreen();
    expect(installButton()).toBeInTheDocument();
  });
});
