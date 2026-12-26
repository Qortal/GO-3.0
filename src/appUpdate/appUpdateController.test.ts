import { getDefaultStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppUpdateDownloadProgress } from '../plugins/QortalAppUpdate';
import type { QdnGatherProgress } from '../utils/qdnResourceFetch';

const native = vi.hoisted(() => ({ value: true }));
const node = vi.hoisted(() => ({
  apiKey: 'NODE_KEY' as string | undefined,
  base: 'https://node.example',
}));
const plugin = vi.hoisted(() => ({
  addListener: vi.fn(),
  canInstall: vi.fn(async () => ({ allowed: true })),
  download: vi.fn(),
  downloaded: vi.fn(),
  install: vi.fn(async () => undefined),
  requestInstallPermission: vi.fn(async () => undefined),
}));
const qdn = vi.hoisted(() => ({
  listPublishedBuilds: vi.fn(),
  lookUpLatestPublishedBuild: vi.fn(),
  requestResourceBuild: vi.fn(async () => undefined),
}));
const fileWriter = vi.hoisted(() => ({
  addListener: vi.fn(),
  cancelDownload: vi.fn(async () => ({ cancelled: true })),
  holdForDownload: vi.fn(async () => undefined),
}));
const tray = vi.hoisted(() => ({
  dismissTransferNotification: vi.fn(async () => ({ success: true })),
  showTransferNotification: vi.fn(async (_: Record<string, unknown>) => ({
    success: true,
  })),
}));
const fetching = vi.hoisted(() => ({ waitForQdnResource: vi.fn() }));
const notice = vi.hoisted(() => ({
  announceAppUpdate: vi.fn(async () => undefined),
  removeAppUpdateNotice: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => native.value },
  registerPlugin: (name: string) =>
    ({ FileWriter: fileWriter, QortalBackground: tray })[name] ?? {},
}));
vi.mock('../utils/qdnResourceFetch', () => fetching);
vi.mock('./appUpdateNotice', () => notice);
vi.mock('@capacitor/app', () => ({
  App: { getInfo: async () => ({ version: '0.0.12' }) },
}));
vi.mock('../plugins/QortalAppUpdate', () => ({ QortalAppUpdate: plugin }));
vi.mock('./qdnAppUpdate', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./qdnAppUpdate')>()),
  ...qdn,
  buildDownloadRequest: async (_service: string, identifier: string) => ({
    ...(node.apiKey ? { apiKey: node.apiKey } : {}),
    url: `${node.base}/${identifier}`,
  }),
}));
import i18n from '../i18n/i18n';

import {
  appUpdateCheckAtom,
  appUpdateDismissedVersionAtom,
  appUpdateFileAtom,
  appUpdateInstalledVersionAtom,
  appUpdateNotifiedVersionAtom,
  appUpdateProgressAtom,
  appUpdateReleaseAtom,
  appUpdateReleaseListAtom,
  appUpdateSeenVersionAtom,
  appUpdateTargetAtom,
  appUpdateWindowOpenAtom,
} from './appUpdateAtoms';
import {
  cancelAppUpdateDownload,
  checkForAppUpdate,
  checkForUpdatesNow,
  continueInstall,
  dismissAppUpdate,
  installDownloadedUpdate,
  loadPublishedReleases,
  openAppUpdateWindow,
  resetAppUpdateControllerForTests,
  resetAppUpdateProgress,
  restoreAppUpdate,
  resumeInstall,
  startAppUpdateDownload,
} from './appUpdateController';
import type { AppRelease } from './qdnAppUpdate';

const store = getDefaultStore();

const build = (version: string, publishedAt: number): AppRelease => ({
  filename: `GO 3.0 v${version}.apk`,
  identifier: `file-${version}`,
  notes: '',
  notesHtml: `<p>${version}</p>`,
  publishedAt,
  service: 'FILE',
  shareIdentifier: `share-${version}_metadata`,
  size: 1000,
  title: `GO 3.0 v${version}`,
  version,
});

const v13 = build('0.0.13', 4000);
const v12 = build('0.0.12', 3000);
const v9 = build('0.0.9', 1000);

const publish = (...releases: AppRelease[]) =>
  qdn.listPublishedBuilds.mockImplementation(async (onRelease) => {
    onRelease?.(releases);
    return {
      missing: 0,
      pending: null,
      reachable: true,
      releases,
      unnamed: false,
    };
  });

const PATH = '/cache/updates/go.apk';
const TRAY = {
  transferId: 'go-update',
  savingTitle: 'Downloading GO 3.0 v0.0.13',
  savedTitle: 'GO 3.0 v0.0.13 is ready to install',
  failedTitle: 'GO 3.0 v0.0.13 was not downloaded',
  cancelLabel: 'Cancel',
};

/** The share of v0.0.13 is known, its document is not on the node yet. */
const v13pending: AppRelease = {
  ...v13,
  filename: '',
  identifier: v13.shareIdentifier,
  pending: true,
  size: 0,
};

const setHidden = (hidden: boolean) =>
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);

const progress = () => store.get(appUpdateProgressAtom);
const lastInTray = () => tray.showTransferNotification.mock.lastCall?.[0];

/** What native code reports while it downloads. */
let reportDownload: (event: Partial<AppUpdateDownloadProgress>) => void;
/** Cancel is tapped in the tray. */
let cancelInTray: () => void;

/** The node gathers until the test says how that ended. */
const gatherByHand = () => {
  let report: (gather: Partial<QdnGatherProgress>) => void = () => undefined;
  let end: (end: string) => void = () => undefined;
  fetching.waitForQdnResource.mockImplementation(
    (_location, onProgress, signal: AbortSignal) =>
      new Promise((resolve) => {
        report = (gather) =>
          onProgress({
            localChunkCount: 0,
            percent: 0,
            status: 'DOWNLOADING',
            totalChunkCount: 100,
            ...gather,
          });
        end = (how) => resolve({ atLeastBytes: 900, end: how });
        signal.addEventListener('abort', () => end('cancelled'));
      })
  );
  return {
    end: (how: string) => end(how),
    report: (gather: Partial<QdnGatherProgress>) => report(gather),
  };
};

const failWith = (code: string) => async () => {
  throw Object.assign(new Error(code), { code });
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('GO 3.0 Updates controller', () => {
  beforeEach(() => {
    native.value = true;
    node.apiKey = 'NODE_KEY';
    node.base = 'https://node.example';
    localStorage.clear();
    resetAppUpdateControllerForTests();
    store.set(appUpdateInstalledVersionAtom, '');
    store.set(appUpdateReleaseAtom, null);
    store.set(appUpdateTargetAtom, null);
    store.set(appUpdateDismissedVersionAtom, null);
    store.set(appUpdateSeenVersionAtom, null);
    store.set(appUpdateNotifiedVersionAtom, null);
    store.set(appUpdateFileAtom, null);
    store.set(appUpdateWindowOpenAtom, false);
    store.set(appUpdateProgressAtom, { percent: 0, phase: 'idle' });
    store.set(appUpdateCheckAtom, { checkedAt: 0, status: 'idle' });
    store.set(appUpdateReleaseListAtom, {
      loadedAt: 0,
      missing: 0,
      releases: [],
      status: 'idle',
    });
    [plugin, fileWriter, tray, notice].forEach((mocked) =>
      Object.values(mocked).forEach((fn) => fn.mockClear())
    );
    plugin.addListener.mockImplementation(async (_event, listener) => {
      reportDownload = (event) =>
        listener({ bytes: 0, percent: -1, total: 0, waiting: false, ...event });
      return { remove: vi.fn() };
    });
    plugin.canInstall.mockImplementation(async () => ({ allowed: true }));
    plugin.download.mockImplementation(async () => ({ bytes: 10, path: PATH }));
    plugin.downloaded.mockImplementation(async () => ({ running: false }));
    plugin.install.mockImplementation(async () => undefined);
    fileWriter.addListener.mockImplementation(async (_event, listener) => {
      cancelInTray = () => listener({ transferId: 'go-update' });
      return { remove: vi.fn() };
    });
    fetching.waitForQdnResource.mockReset();
    fetching.waitForQdnResource.mockImplementation(async () => ({
      atLeastBytes: 900,
      end: 'ready',
    }));
    qdn.requestResourceBuild.mockClear();
    qdn.listPublishedBuilds.mockReset();
    qdn.lookUpLatestPublishedBuild.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('lists the versions and puts a newer one on offer', async () => {
    publish(v13, v12, v9);
    await loadPublishedReleases();

    expect(store.get(appUpdateReleaseListAtom)).toMatchObject({
      releases: [v13, v12, v9],
      status: 'ready',
    });
    expect(store.get(appUpdateReleaseAtom)).toEqual(v13);
    expect(store.get(appUpdateCheckAtom).status).toBe('available');

    // A fresh list is reused when the screen is reopened.
    await loadPublishedReleases();
    expect(qdn.listPublishedBuilds).toHaveBeenCalledTimes(1);
  });

  it('says up to date when the newest build is the one installed', async () => {
    publish(v12, v9);
    await checkForUpdatesNow();
    expect(store.get(appUpdateReleaseAtom)).toBeNull();
    expect(store.get(appUpdateCheckAtom).status).toBe('up-to-date');
  });

  it('reports a node that cannot answer, keeping what was listed', async () => {
    publish(v13, v12);
    await loadPublishedReleases();
    qdn.listPublishedBuilds.mockResolvedValue({
      missing: 0,
      reachable: false,
      releases: [],
    });
    await checkForUpdatesNow();
    expect(store.get(appUpdateCheckAtom).status).toBe('unreachable');
    expect(store.get(appUpdateReleaseListAtom)).toMatchObject({
      releases: [v13, v12],
      status: 'unreachable',
    });
  });

  it('keeps a version put off with Later quiet until Check for updates', async () => {
    publish(v13, v12);
    await loadPublishedReleases();
    store.set(appUpdateWindowOpenAtom, false);
    dismissAppUpdate();
    expect(store.get(appUpdateReleaseAtom)).toBeNull();
    expect(store.get(appUpdateDismissedVersionAtom)).toBe('0.0.13');

    // Opening the screen lists it, but does not ring the bell again.
    store.set(appUpdateReleaseListAtom, (list) => ({ ...list, loadedAt: 0 }));
    await loadPublishedReleases();
    expect(store.get(appUpdateReleaseAtom)).toBeNull();
    expect(store.get(appUpdateCheckAtom).status).toBe('available');

    await checkForUpdatesNow();
    expect(store.get(appUpdateReleaseAtom)).toEqual(v13);
  });

  it('marks the offered update seen when the screen opens', async () => {
    publish(v13, v12);
    await loadPublishedReleases();
    expect(store.get(appUpdateSeenVersionAtom)).toBeNull();
    openAppUpdateWindow();
    expect(store.get(appUpdateWindowOpenAtom)).toBe(true);
    expect(store.get(appUpdateSeenVersionAtom)).toBe('0.0.13');
  });

  it('downloads a newer build and hands it to the installer', async () => {
    store.set(appUpdateInstalledVersionAtom, '0.0.12');
    await startAppUpdateDownload(v13);

    expect(store.get(appUpdateTargetAtom)).toEqual(v13);
    expect(fetching.waitForQdnResource.mock.calls[0][0]).toEqual({
      identifier: 'file-0.0.13',
      name: 'GO 3.0',
      service: 'FILE',
    });
    // The node key goes beside the URL (an X-API-KEY header natively).
    expect(plugin.download).toHaveBeenCalledWith({
      apiKey: 'NODE_KEY',
      atLeastBytes: 900,
      build: 'file-0.0.13',
      nodeHasFile: true,
      tray: TRAY,
      url: 'https://node.example/file-0.0.13',
    });
    expect(plugin.install).toHaveBeenCalledWith({ path: PATH });
    // The installer is open: nothing more to say in the tray.
    expect(tray.dismissTransferNotification).toHaveBeenCalled();
    expect(store.get(appUpdateProgressAtom).phase).toBe('installing');

    resetAppUpdateProgress();
    expect(store.get(appUpdateTargetAtom)).toBeNull();
    expect(store.get(appUpdateProgressAtom).phase).toBe('idle');
  });

  it('never installs the running build or an older one', async () => {
    store.set(appUpdateInstalledVersionAtom, '0.0.12');
    await startAppUpdateDownload(v12);
    await startAppUpdateDownload(v9);
    expect(store.get(appUpdateTargetAtom)).toBeNull();
    expect(plugin.download).not.toHaveBeenCalled();
  });

  it('refuses a plain-HTTP node before asking QDN for the build', async () => {
    store.set(appUpdateInstalledVersionAtom, '0.0.12');
    node.base = 'http://192.168.1.20:12391';
    await startAppUpdateDownload(v13);

    expect(fetching.waitForQdnResource).not.toHaveBeenCalled();
    expect(plugin.download).not.toHaveBeenCalled();
    expect(store.get(appUpdateProgressAtom)).toMatchObject({
      error: i18n.t('core:go_updates.error.insecure_node'),
      phase: 'error',
    });
    expect(store.get(appUpdateProgressAtom).error).toContain('HTTPS');
  });

  it('still updates over plain HTTP from a node on this phone', async () => {
    store.set(appUpdateInstalledVersionAtom, '0.0.12');
    node.apiKey = undefined;
    node.base = 'http://127.0.0.1:12391';
    await startAppUpdateDownload(v13);

    expect(plugin.download).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'http://127.0.0.1:12391/file-0.0.13' })
    );
    expect(plugin.download.mock.calls[0][0]).not.toHaveProperty('apiKey');
    expect(plugin.install).toHaveBeenCalled();
  });

  it('shows why the plugin refused a downloaded build', async () => {
    store.set(appUpdateInstalledVersionAtom, '0.0.12');
    plugin.download.mockImplementation(async () => {
      throw Object.assign(new Error('signer mismatch'), {
        code: 'UPDATE_WRONG_SIGNER',
      });
    });
    await startAppUpdateDownload(v13);

    expect(plugin.install).not.toHaveBeenCalled();
    expect(store.get(appUpdateProgressAtom)).toMatchObject({
      error: i18n.t('core:go_updates.error.wrong_signer'),
      phase: 'error',
    });
  });

  it('ends the attempt when the installer step is refused', async () => {
    store.set(appUpdateInstalledVersionAtom, '0.0.12');
    plugin.install.mockImplementation(async () => {
      throw Object.assign(new Error('not GO'), {
        code: 'UPDATE_WRONG_PACKAGE',
      });
    });
    await startAppUpdateDownload(v13);

    expect(store.get(appUpdateFileAtom)).toBeNull();
    expect(store.get(appUpdateProgressAtom)).toMatchObject({
      error: i18n.t('core:go_updates.error.not_go_build'),
      phase: 'error',
    });
  });

  it('never shows a URL query (which can hold the key) in an error', async () => {
    store.set(appUpdateInstalledVersionAtom, '0.0.12');
    plugin.download.mockImplementation(async () => {
      throw new Error(
        'Failed to download the update: https://node.example/x?apiKey=NODE_KEY'
      );
    });
    await startAppUpdateDownload(v13);

    const { error } = store.get(appUpdateProgressAtom);
    expect(error).toBe('Failed to download the update: https://node.example/x');
  });

  it('installs nothing outside the Android app', async () => {
    native.value = false;
    await startAppUpdateDownload(v13);
    expect(store.get(appUpdateTargetAtom)).toBeNull();
    expect(plugin.download).not.toHaveBeenCalled();
  });

  describe('while the node gathers the build', () => {
    it('shows how far it is, in the window and in the tray', async () => {
      const node = gatherByHand();
      const done = startAppUpdateDownload(v13);
      await settle();
      node.report({ localChunkCount: 40, percent: 40 });
      expect(progress()).toMatchObject({
        detail: 'Fetching from the Qortal network',
        percent: 40,
        phase: 'preparing',
      });
      expect(lastInTray()).toMatchObject({
        cancelLabel: 'Cancel',
        ongoing: true,
        progress: 40,
        text: 'Fetching from the Qortal network · 40%',
        title: 'Downloading GO 3.0 v0.0.13',
        transferId: 'go-update',
      });
      node.end('ready');
      await done;
      expect(progress().phase).toBe('installing');
    });

    it('asks for the missing pieces again and says that it still looks', async () => {
      vi.useFakeTimers();
      const node = gatherByHand();
      const done = startAppUpdateDownload(v13);
      await vi.advanceTimersByTimeAsync(0);
      const stuck = { localChunkCount: 80, percent: 80 };
      node.report(stuck);
      vi.setSystemTime(Date.now() + 40_000);
      node.report(stuck);
      expect(qdn.requestResourceBuild).not.toHaveBeenCalled();
      vi.setSystemTime(Date.now() + 10_000);
      node.report(stuck);
      expect(qdn.requestResourceBuild).toHaveBeenCalledExactlyOnceWith(
        'FILE',
        'file-0.0.13'
      );
      expect(progress().detail).toBe('Fetching from the Qortal network');
      vi.setSystemTime(Date.now() + 15_000);
      node.report(stuck);
      expect(progress()).toMatchObject({
        detail: 'The node is still looking for the missing pieces',
        percent: 80,
        phase: 'preparing',
      });
      expect(lastInTray()?.text).toBe(
        'The node is still looking for the missing pieces · 80%'
      );
      // Another piece: it goes on as before.
      node.report({ localChunkCount: 81, percent: 81 });
      expect(progress().detail).toBe('Fetching from the Qortal network');
      node.end('ready');
      await done;
    });

    it('can be tried again after it gave up', async () => {
      const node = gatherByHand();
      plugin.download.mockImplementation(failWith('HTTP'));
      const done = startAppUpdateDownload(v13);
      await settle();
      node.report({ localChunkCount: 80, percent: 80 });
      node.end('stalled');
      await done;
      const reason = i18n.t('core:go_updates.error.not_gathered');
      expect(progress()).toMatchObject({ error: reason, phase: 'error' });
      expect(lastInTray()).toMatchObject({
        ongoing: false,
        text: reason,
        title: 'GO 3.0 v0.0.13 was not downloaded',
      });

      plugin.download.mockImplementation(async () => ({
        bytes: 10,
        path: PATH,
      }));
      const again = startAppUpdateDownload(store.get(appUpdateTargetAtom));
      await settle();
      expect(progress()).toMatchObject({
        error: undefined,
        phase: 'preparing',
      });
      node.end('ready');
      await again;
      expect(plugin.install).toHaveBeenCalled();
    });

    it('stops when it is cancelled', async () => {
      gatherByHand();
      const done = startAppUpdateDownload(v13);
      await settle();
      cancelAppUpdateDownload();
      await done;
      expect(progress().phase).toBe('idle');
      expect(store.get(appUpdateTargetAtom)).toBeNull();
      expect(plugin.download).not.toHaveBeenCalled();
      expect(tray.dismissTransferNotification).toHaveBeenCalled();
    });
  });

  describe('while the build comes to the phone', () => {
    /** Starts one that goes on until the test ends it. */
    const downloading = async () => {
      let finish: () => void = () => undefined;
      plugin.download.mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = () => resolve({ bytes: 10, path: PATH });
          })
      );
      const done = startAppUpdateDownload(v13);
      await settle();
      return { done, finish: () => finish() };
    };

    it('waits for the connection and says so at once', async () => {
      const { done, finish } = await downloading();
      const MB = 1024 * 1024;
      reportDownload({ bytes: 40 * MB, percent: 50, total: 80 * MB });
      expect(progress()).toMatchObject({
        detail: '40.0 MB of 80.0 MB',
        percent: 50,
        phase: 'downloading',
      });
      expect(lastInTray()?.text).toBe('Downloading');
      reportDownload({ bytes: 1, percent: 50, total: 2, waiting: true });
      const waiting = i18n.t('core:file_transfer.waiting_tray');
      expect(progress()).toMatchObject({
        detail: waiting,
        percent: 50,
        phase: 'downloading',
      });
      expect(lastInTray()).toMatchObject({
        ongoing: true,
        text: `${waiting} · 50%`,
      });
      finish();
      await done;
      expect(progress().phase).toBe('installing');
    });

    it('is ended by Cancel, here or in the tray', async () => {
      const first = await downloading();
      cancelAppUpdateDownload();
      await first.done;
      expect(fileWriter.cancelDownload).toHaveBeenCalledWith({
        transferId: 'go-update',
      });
      expect(progress().phase).toBe('idle');

      const second = await downloading();
      cancelInTray();
      await second.done;
      expect(progress()).toEqual({ percent: 0, phase: 'idle' });
      expect(plugin.install).not.toHaveBeenCalled();
    });

    it('shows nothing of what native code still reports after the end', async () => {
      const late = { bytes: 11, percent: 11, total: 100 };
      const first = await downloading();
      cancelAppUpdateDownload();
      reportDownload(late);
      await first.done;
      tray.showTransferNotification.mockClear();
      reportDownload(late);
      reportDownload({ ...late, waiting: true });
      expect(progress()).toEqual({ percent: 0, phase: 'idle' });
      expect(tray.showTransferNotification).not.toHaveBeenCalled();

      const second = await downloading();
      second.finish();
      await second.done;
      reportDownload(late);
      expect(progress().phase).toBe('installing');
    });

    it('says what to do about a full phone', async () => {
      plugin.download.mockImplementation(failWith('UPDATE_NO_SPACE'));
      await startAppUpdateDownload(v13);
      expect(progress()).toMatchObject({
        error: i18n.t('core:go_updates.error.no_space'),
        phase: 'error',
      });
    });

    it('is not needed for a build that is there already', async () => {
      plugin.downloaded.mockImplementation(async () => ({
        path: PATH,
        running: false,
      }));
      await startAppUpdateDownload(v13);
      expect(plugin.downloaded).toHaveBeenCalledWith({ build: 'file-0.0.13' });
      expect(fetching.waitForQdnResource).not.toHaveBeenCalled();
      expect(plugin.download).not.toHaveBeenCalled();
      expect(plugin.install).toHaveBeenCalledWith({ path: PATH });
    });

    it('opens the installer once GO is on screen again', async () => {
      setHidden(true);
      await startAppUpdateDownload(v13);
      expect(plugin.install).not.toHaveBeenCalled();
      expect(progress().phase).toBe('ready');
      expect(lastInTray()).toMatchObject({
        alert: true,
        ongoing: false,
        title: 'GO 3.0 v0.0.13 is ready to install',
      });
      setHidden(false);
      await resumeInstall();
      expect(plugin.install).toHaveBeenCalledExactlyOnceWith({ path: PATH });
    });
  });

  it('offers Install again when the installer was closed', async () => {
    await startAppUpdateDownload(v13);
    expect(progress().phase).toBe('installing');
    await resumeInstall();
    expect(progress().phase).toBe('ready');
    // It does not open by itself again and again.
    await resumeInstall();
    expect(plugin.install).toHaveBeenCalledTimes(1);
    await installDownloadedUpdate();
    expect(plugin.install).toHaveBeenCalledTimes(2);
    expect(plugin.download).toHaveBeenCalledTimes(1);
  });

  it('starts over when the downloaded file is gone', async () => {
    plugin.install.mockImplementation(failWith('UPDATE_GONE'));
    await startAppUpdateDownload(v13);
    expect(progress()).toMatchObject({
      error: i18n.t('core:go_updates.error.gone'),
      phase: 'error',
    });
    plugin.install.mockImplementation(async () => undefined);
    await startAppUpdateDownload(v13);
    expect(plugin.download).toHaveBeenCalledTimes(2);
    expect(progress().phase).toBe('installing');
  });

  describe("Android's permission to install", () => {
    it('is asked for before anything is fetched', async () => {
      plugin.canInstall.mockImplementation(async () => ({ allowed: false }));
      await startAppUpdateDownload(v13);
      expect(progress().phase).toBe('needs-permission');
      expect(fetching.waitForQdnResource).not.toHaveBeenCalled();
      expect(plugin.download).not.toHaveBeenCalled();

      await resumeInstall();
      expect(progress().phase).toBe('needs-permission');
      await continueInstall();
      expect(plugin.requestInstallPermission).toHaveBeenCalledTimes(1);

      // Back from Android's settings, where it was switched on.
      plugin.canInstall.mockImplementation(async () => ({ allowed: true }));
      await resumeInstall();
      expect(plugin.download).toHaveBeenCalledTimes(1);
      expect(plugin.install).toHaveBeenCalledWith({ path: PATH });
    });

    it('starts the download from the button too', async () => {
      plugin.canInstall.mockImplementation(async () => ({ allowed: false }));
      await startAppUpdateDownload(v13);
      plugin.canInstall.mockImplementation(async () => ({ allowed: true }));
      await continueInstall();
      expect(plugin.requestInstallPermission).not.toHaveBeenCalled();
      expect(plugin.download).toHaveBeenCalledTimes(1);
    });

    it('does not need the download again when it is asked for late', async () => {
      setHidden(true);
      await startAppUpdateDownload(v13);
      plugin.canInstall.mockImplementation(async () => ({ allowed: false }));
      await installDownloadedUpdate();
      expect(progress().phase).toBe('needs-permission');
      plugin.canInstall.mockImplementation(async () => ({ allowed: true }));
      await resumeInstall();
      expect(plugin.download).toHaveBeenCalledTimes(1);
      expect(plugin.install).toHaveBeenCalledWith({ path: PATH });
    });
  });

  describe('after a restart of GO', () => {
    /** The page is gone, and with it everything but what was stored. */
    const restart = () => {
      resetAppUpdateControllerForTests();
      store.set(appUpdateTargetAtom, null);
      store.set(appUpdateFileAtom, null);
      store.set(appUpdateProgressAtom, { percent: 0, phase: 'idle' });
      plugin.download.mockClear();
      plugin.downloaded.mockClear();
      plugin.install.mockClear();
    };

    it('goes on when the permission was switched on, which ends GO', async () => {
      plugin.canInstall.mockImplementation(async () => ({ allowed: false }));
      await startAppUpdateDownload(v13);
      restart();
      plugin.canInstall.mockImplementation(async () => ({ allowed: true }));
      await restoreAppUpdate();
      expect(store.get(appUpdateTargetAtom)).toEqual(v13);
      expect(plugin.download).toHaveBeenCalledTimes(1);
      expect(plugin.install).toHaveBeenCalledWith({ path: PATH });
    });

    it('asks again when it was not switched on', async () => {
      plugin.canInstall.mockImplementation(async () => ({ allowed: false }));
      await startAppUpdateDownload(v13);
      restart();
      await restoreAppUpdate();
      expect(progress().phase).toBe('needs-permission');
      expect(plugin.download).not.toHaveBeenCalled();
    });

    it('offers a downloaded build again, without opening the installer', async () => {
      await startAppUpdateDownload(v13);
      restart();
      plugin.downloaded.mockImplementation(async () => ({
        path: PATH,
        running: false,
      }));
      await restoreAppUpdate();
      expect(plugin.downloaded).toHaveBeenCalledWith({ build: 'file-0.0.13' });
      expect(progress().phase).toBe('ready');
      expect(plugin.install).not.toHaveBeenCalled();
      await installDownloadedUpdate();
      expect(plugin.install).toHaveBeenCalledWith({ path: PATH });
    });

    it('takes up a download that went on without the page', async () => {
      gatherByHand();
      void startAppUpdateDownload(v13);
      await settle();
      restart();
      fetching.waitForQdnResource.mockImplementation(async () => ({
        atLeastBytes: 900,
        end: 'ready',
      }));
      plugin.downloaded.mockImplementation(async () => ({ running: true }));
      await restoreAppUpdate();
      expect(plugin.download).toHaveBeenCalledTimes(1);
      expect(plugin.install).toHaveBeenCalledWith({ path: PATH });
    });

    it('keeps the files of an update that was put aside, but does not push it', async () => {
      setHidden(true);
      await startAppUpdateDownload(v13);
      resetAppUpdateProgress();
      restart();
      plugin.downloaded.mockImplementation(async () => ({
        path: PATH,
        running: false,
      }));
      await restoreAppUpdate();
      expect(plugin.downloaded).toHaveBeenCalledWith({ build: 'file-0.0.13' });
      expect(progress().phase).toBe('idle');
    });

    it('tidies up once the version runs', async () => {
      await startAppUpdateDownload(v13);
      store.set(appUpdateNotifiedVersionAtom, '0.0.13');
      restart();
      store.set(appUpdateInstalledVersionAtom, '0.0.13');
      tray.dismissTransferNotification.mockClear();
      notice.removeAppUpdateNotice.mockClear();
      await restoreAppUpdate();
      expect(plugin.downloaded).toHaveBeenCalledWith({ build: '' });
      expect(notice.removeAppUpdateNotice).toHaveBeenCalled();
      expect(tray.dismissTransferNotification).toHaveBeenCalled();
      expect(progress().phase).toBe('idle');

      tray.dismissTransferNotification.mockClear();
      await restoreAppUpdate();
      expect(tray.dismissTransferNotification).not.toHaveBeenCalled();
    });
  });

  describe('a look that could not tell', () => {
    const look = (found: Record<string, unknown>) =>
      qdn.lookUpLatestPublishedBuild.mockResolvedValue({
        pending: null,
        reachable: true,
        release: null,
        unnamed: false,
        ...found,
      });

    it('is not "up to date"', async () => {
      look({ release: v12, unnamed: true });
      await checkForAppUpdate();
      expect(store.get(appUpdateCheckAtom)).toMatchObject({
        incomplete: true,
        status: 'unreadable',
      });

      look({ reachable: false });
      await checkForAppUpdate();
      expect(store.get(appUpdateCheckAtom).status).toBe('unreachable');

      qdn.lookUpLatestPublishedBuild.mockRejectedValue(new Error('no node'));
      store.set(appUpdateCheckAtom, { checkedAt: 0, status: 'idle' });
      await checkForAppUpdate();
      expect(store.get(appUpdateCheckAtom).status).toBe('unreachable');
      expect(store.get(appUpdateCheckAtom).checkedAt).toBeGreaterThan(0);
    });

    it('is one of the whole list too', async () => {
      qdn.listPublishedBuilds.mockResolvedValue({
        missing: 1,
        pending: null,
        reachable: true,
        releases: [v12],
        unnamed: true,
      });
      await checkForUpdatesNow();
      expect(store.get(appUpdateCheckAtom).status).toBe('unreadable');
    });

    it('tells of a version that is only known by name, without installing it', async () => {
      look({ pending: v13pending, release: v12 });
      await checkForAppUpdate();
      expect(store.get(appUpdateCheckAtom)).toMatchObject({
        incomplete: true,
        status: 'available',
      });
      expect(store.get(appUpdateReleaseAtom)).toEqual(v13pending);
      await startAppUpdateDownload();
      expect(store.get(appUpdateTargetAtom)).toBeNull();

      // Its document came: now it can be.
      look({ release: v13 });
      await checkForAppUpdate();
      expect(store.get(appUpdateReleaseAtom)).toEqual(v13);
      expect(store.get(appUpdateCheckAtom).incomplete).toBeUndefined();
      await startAppUpdateDownload();
      expect(plugin.install).toHaveBeenCalled();
    });

    it('adds what it finds to the list the screen installs from', async () => {
      publish(v12, v9);
      await loadPublishedReleases();
      look({ release: v13 });
      await checkForAppUpdate();
      expect(store.get(appUpdateReleaseListAtom).releases).toEqual([
        v13,
        v12,
        v9,
      ]);
    });

    it('does not give up a build that was read for its name alone', async () => {
      look({ release: v13 });
      await checkForAppUpdate();
      // Published once more, and not readable yet.
      look({ pending: { ...v13pending, publishedAt: 5000 }, release: v12 });
      await checkForAppUpdate();
      expect(store.get(appUpdateReleaseAtom)).toEqual(v13);
      expect(store.get(appUpdateReleaseListAtom).releases).toEqual([v13, v12]);
    });

    it('is not reused as a fresh list', async () => {
      qdn.listPublishedBuilds.mockResolvedValue({
        missing: 1,
        pending: null,
        reachable: true,
        releases: [v12],
        unnamed: true,
      });
      await loadPublishedReleases();
      publish(v13, v12);
      await loadPublishedReleases();
      expect(store.get(appUpdateReleaseAtom)).toEqual(v13);
      // A share missing further down the list does not matter for the update.
      store.set(appUpdateReleaseListAtom, (list) => ({ ...list, missing: 1 }));
      await loadPublishedReleases();
      expect(qdn.listPublishedBuilds).toHaveBeenCalledTimes(2);
    });

    it('does not take back what is known of a version', async () => {
      publish(v13, v12);
      await loadPublishedReleases();
      qdn.listPublishedBuilds.mockResolvedValue({
        missing: 1,
        pending: v13pending,
        reachable: true,
        releases: [v12],
        unnamed: false,
      });
      await checkForUpdatesNow();
      expect(store.get(appUpdateReleaseListAtom).releases).toEqual([v13, v12]);
      expect(store.get(appUpdateReleaseAtom)).toEqual(v13);
    });
  });

  it('announces what is on offer, not what was put off with Later', async () => {
    publish(v13, v12);
    await loadPublishedReleases();
    expect(notice.announceAppUpdate).toHaveBeenCalledExactlyOnceWith(v13);
    dismissAppUpdate();
    expect(notice.removeAppUpdateNotice).toHaveBeenCalled();
    store.set(appUpdateReleaseListAtom, (list) => ({ ...list, loadedAt: 0 }));
    await loadPublishedReleases();
    expect(notice.announceAppUpdate).toHaveBeenCalledTimes(1);
  });
});
