/**
 * Drives an install from "there is a build on QDN" to "Android is asking
 * whether to install it", and keeps the GO 3.0 Updates screen's view of what
 * is published.
 *
 * Lives outside React so the Updates screen, the account menu's bell and the
 * periodic check all act on one download rather than one each, and so a
 * download keeps going while the screen is closed.
 */
import { Capacitor } from '@capacitor/core';
import { getDefaultStore } from 'jotai';
import { GO_VERSION } from '../appVersion';
import i18n from '../i18n/i18n';
import {
  onNativeDownloadCancelled,
  untilCancelled,
} from '../plugins/FileWriter';
import { QortalAppUpdate } from '../plugins/QortalAppUpdate';
import type { QdnGatherProgress } from '../utils/qdnResourceFetch';
import {
  fetchQdnThroughNode,
  nativeDownloadErrorCode,
  type KnownOfFile,
} from '../utils/qdnThroughNode';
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
  isUndecided,
  type AppUpdatePhase,
} from './appUpdateAtoms';
import {
  readAppUpdateJob,
  saveAppUpdateJob,
  type AppUpdateJob,
} from './appUpdateJob';
import { announceAppUpdate, removeAppUpdateNotice } from './appUpdateNotice';
import {
  describeAppUpdateError,
  insecureNodeError,
  isSecureUpdateUrl,
} from './appUpdateSafety';
import {
  removeUpdateFromTray,
  showUpdateFailedInTray,
  showUpdateProgressInTray,
  showUpdateReadyInTray,
  UPDATE_TRAY_ID,
  updateTrayEntry,
} from './appUpdateTray';
import {
  APP_UPDATE_QDN_NAME,
  buildDownloadRequest,
  compareReleasesNewestFirst,
  compareVersions,
  listPublishedBuilds,
  lookUpLatestPublishedBuild,
  pickUpdate,
  requestResourceBuild,
  type AppRelease,
} from './qdnAppUpdate';

const store = getDefaultStore();

/** Without another piece for this long the node is asked for the build again. */
const GATHER_NUDGE_MS = 45_000;
/** And after this long the person is told that it is still looking. */
const GATHER_QUIET_MS = 60_000;
/**
 * Reopening the Updates screen within this long reuses the version list, unless
 * a newer version may be missing from it.
 */
const RELEASE_LIST_FRESH_MS = 5 * 60 * 1000;

let checkInFlight: Promise<AppRelease | null> | null = null;
let listInFlight: Promise<void> | null = null;
let downloadInFlight = false;
/** Ends the download in flight. */
let downloadCancel: AbortController | null = null;
/** Downloaded while GO was off screen: Android opens no installer then. */
let installWhenBack = false;

const tr = (key: string, options?: Record<string, unknown>): string =>
  i18n.t(`core:go_updates.${key}`, options) as string;

const formatBytes = (bytes: number): string => {
  if (!bytes || bytes < 0) return '';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

const setProgress = (
  update: Partial<{
    detail: string;
    error: string;
    percent: number;
    phase: AppUpdatePhase;
  }>
) => {
  store.set(appUpdateProgressAtom, (current) => ({ ...current, ...update }));
};

/** Only the Android app can download and install a build. */
export const canInstallBuilds = (): boolean => Capacitor.isNativePlatform();

/**
 * versionName from build.gradle, e.g. "0.0.12". The bundle's own version
 * (kept identical to it) stands in when Android cannot be asked, and outside
 * the Android app, so the Updates screen always knows where it is in the list.
 */
export async function readInstalledVersion(): Promise<string> {
  const cached = store.get(appUpdateInstalledVersionAtom);
  if (cached) return cached;
  let version = '';
  if (Capacitor.isNativePlatform()) {
    try {
      const { App } = await import('@capacitor/app');
      const info = await App.getInfo();
      version = String(info?.version || '');
    } catch {
      version = '';
    }
  }
  version = version || GO_VERSION;
  store.set(appUpdateInstalledVersionAtom, version);
  return version;
}

const isNewer = (release: AppRelease | null, installed: string): boolean =>
  Boolean(
    release && installed && compareVersions(release.version, installed) > 0
  );

/**
 * Put the newest build on offer when it is newer than what is installed.
 * Silent about everything that is not an update, including a version the user
 * already turned down, unless they went looking for it themselves (`force`).
 */
function offerRelease(
  release: AppRelease | null,
  installed: string,
  force: boolean
): AppRelease | null {
  if (!release || compareVersions(release.version, installed) <= 0) {
    // A build that is no longer newer (it was just installed) stops showing.
    const offered = store.get(appUpdateReleaseAtom);
    if (offered && compareVersions(offered.version, installed) <= 0) {
      store.set(appUpdateReleaseAtom, null);
    }
    return null;
  }
  const dismissed = store.get(appUpdateDismissedVersionAtom);
  if (!force && dismissed && compareVersions(release.version, dismissed) <= 0) {
    return null;
  }
  const current = store.get(appUpdateReleaseAtom);
  // A download already under way for this same build is left alone.
  if (current?.identifier === release.identifier && downloadInFlight) {
    return current;
  }
  // One that can be installed is not given up for one known only by name.
  const offer =
    release.pending && current && !current.pending ? current : release;
  store.set(appUpdateReleaseAtom, offer);
  if (!downloadInFlight) void announceAppUpdate(offer);
  return offer;
}

/** Someone signed in: only now is it known whether GO may notify them. */
export function announceOfferedUpdate(): void {
  const release = store.get(appUpdateReleaseAtom);
  if (release && !downloadInFlight) void announceAppUpdate(release);
}

/**
 * Notes what a look at QDN found. A share the node could not read may be an
 * update: that is not "up to date".
 */
function noteCheck(
  newest: AppRelease | null,
  installed: string,
  { pending, unnamed }: { pending: AppRelease | null; unnamed: boolean }
): void {
  const newerPending = isNewer(pending, installed);
  store.set(appUpdateCheckAtom, {
    checkedAt: Date.now(),
    ...(newerPending || unnamed ? { incomplete: true } : {}),
    status:
      newerPending || isNewer(newest, installed)
        ? 'available'
        : unnamed
          ? 'unreadable'
          : 'up-to-date',
  });
}

const noteFailedCheck = (): void => {
  store.set(appUpdateCheckAtom, {
    checkedAt: Date.now(),
    status: 'unreachable',
  });
};

/**
 * Look for a newer build (the background check). A node that cannot answer is
 * a "not now", never a "no".
 */
export async function checkForAppUpdate(): Promise<AppRelease | null> {
  if (!Capacitor.isNativePlatform()) return null;
  if (checkInFlight) return checkInFlight;

  checkInFlight = (async () => {
    try {
      const installed = await readInstalledVersion();
      // Without knowing what is installed there is nothing to compare against,
      // and offering someone the build they are already running is worse than
      // saying nothing.
      if (!installed) return null;
      const found = await lookUpLatestPublishedBuild(
        store.get(appUpdateReleaseListAtom).releases
      );
      if (!found.reachable) {
        noteFailedCheck();
        return null;
      }
      // The Updates screen installs from the list.
      store.set(appUpdateReleaseListAtom, (list) => ({
        ...list,
        releases: mergeReleases(
          list.releases,
          [found.release, found.pending].filter(Boolean)
        ),
      }));
      const offered = offerRelease(
        pickUpdate([found.pending, found.release], installed) ?? found.release,
        installed,
        false
      );
      noteCheck(found.release, installed, found);
      return offered;
    } catch {
      noteFailedCheck();
      return null;
    } finally {
      checkInFlight = null;
    }
  })();

  return checkInFlight;
}

/**
 * One entry per version, `next` winning, newest first. What was read of a
 * version is not given up for a share that names it and cannot be read.
 */
const mergeReleases = (
  previous: AppRelease[],
  next: AppRelease[]
): AppRelease[] => {
  const byVersion = new Map(
    previous.map((release) => [release.version, release])
  );
  next.forEach((release) => {
    const known = byVersion.get(release.version);
    if (release.pending && known && !known.pending) return;
    byVersion.set(release.version, release);
  });
  return Array.from(byVersion.values()).sort(compareReleasesNewestFirst);
};

/**
 * Read every published build for the version history. The newest one is also
 * what the check looks for, so a full load doubles as a check; `force` (the
 * Check for updates button) also brings back a version put off with Later.
 */
export function loadPublishedReleases(options?: {
  force?: boolean;
}): Promise<void> {
  if (listInFlight) return listInFlight;
  const current = store.get(appUpdateReleaseListAtom);
  if (
    !options?.force &&
    current.status === 'ready' &&
    !isUndecided(store.get(appUpdateCheckAtom)) &&
    Date.now() - current.loadedAt < RELEASE_LIST_FRESH_MS
  ) {
    return Promise.resolve();
  }

  store.set(appUpdateReleaseListAtom, (list) => ({
    ...list,
    status: 'loading',
  }));
  store.set(appUpdateCheckAtom, (check) => ({ ...check, status: 'checking' }));

  listInFlight = (async () => {
    try {
      const installed = await readInstalledVersion();
      // A reload keeps what is already listed and fills in over it, so the
      // list does not shrink to the first document back and grow again.
      const result = await listPublishedBuilds((releases) => {
        store.set(appUpdateReleaseListAtom, (list) => ({
          ...list,
          releases: mergeReleases(list.releases, releases),
        }));
      }, current.releases);
      if (!result.reachable) {
        store.set(appUpdateReleaseListAtom, (list) => ({
          ...list,
          status: 'unreachable',
        }));
        noteFailedCheck();
        return;
      }
      const { pending } = result;
      store.set(appUpdateReleaseListAtom, (list) => ({
        loadedAt: Date.now(),
        missing: result.missing,
        // A share the node could not deliver this time is still published.
        releases: result.missing
          ? mergeReleases(list.releases, [
              ...result.releases,
              ...(pending ? [pending] : []),
            ])
          : result.releases,
        status: 'ready',
      }));
      const { releases } = store.get(appUpdateReleaseListAtom);
      const newest = releases[0] ?? null;
      if (installed) {
        offerRelease(
          pickUpdate(releases, installed) ?? newest,
          installed,
          Boolean(options?.force)
        );
      }
      noteCheck(newest, installed, result);
    } catch {
      store.set(appUpdateReleaseListAtom, (list) => ({
        ...list,
        status: 'unreachable',
      }));
      noteFailedCheck();
    } finally {
      listInFlight = null;
    }
  })();

  return listInFlight;
}

/** The Check for updates button: always asks QDN again. */
export function checkForUpdatesNow(): Promise<void> {
  return loadPublishedReleases({ force: true });
}

const noteJob = (
  release: AppRelease,
  waitsFor: AppUpdateJob['waitsFor']
): void => saveAppUpdateJob({ release, waitsFor });

/** For the window and, while GO downloads, for the tray. */
const showDownload = (
  release: AppRelease,
  phase: 'preparing' | 'downloading',
  percent: number,
  detail: string,
  /** As `detail`, without what changes all the time. */
  trayDetail = detail
): void => {
  setProgress({ detail, percent, phase });
  showUpdateProgressInTray(release.version, trayDetail, percent);
};

/**
 * Shows how the node gathers the file. Until every chunk has been found among
 * peers there is nothing to download, and on a cold node that is the slow
 * part, so it gets its own phase and its own percentage.
 */
function gatherReporter(
  release: AppRelease
): (gather: QdnGatherProgress) => void {
  let mostChunks = 0;
  let lastMovedAt = Date.now();
  let lastAskedAt = lastMovedAt;
  return ({ localChunkCount, percent, status }) => {
    const now = Date.now();
    if (localChunkCount > mostChunks) {
      mostChunks = localChunkCount;
      lastMovedAt = now;
    }
    if (status === 'DOWNLOADED' || status === 'BUILDING') {
      // Chunks are all here; the node still has to put them back together.
      showDownload(release, 'preparing', 100, tr('progress.assembling'));
      return;
    }
    if (now - Math.max(lastMovedAt, lastAskedAt) > GATHER_NUDGE_MS) {
      // Peers come and go; re-asking restarts the search for what is missing.
      lastAskedAt = now;
      void requestResourceBuild(release.service, release.identifier);
    }
    let detail = tr('progress.fetching');
    if (now - lastMovedAt > GATHER_QUIET_MS) {
      detail =
        mostChunks > 0
          ? tr('progress.still_looking')
          : i18n.t('core:file_transfer.looking_for_file');
    }
    showDownload(
      release,
      'preparing',
      Math.max(0, Math.round(percent)),
      detail
    );
  };
}

/** The native half: from the node to the phone, going on where it stopped. */
async function downloadFromNode(
  release: AppRelease,
  known: KnownOfFile,
  signal: AbortSignal
): Promise<string> {
  const request = await buildDownloadRequest(
    release.service,
    release.identifier,
    release.filename
  );
  if (signal.aborted) throw new Error('Cancelled');
  showDownload(release, 'downloading', -1, tr('progress.downloading'));
  // The key travels beside the URL and goes out as an X-API-KEY header.
  const { path } = await untilCancelled(
    QortalAppUpdate.download({
      ...request,
      ...known,
      build: release.identifier,
      tray: updateTrayEntry(release.version),
    }),
    UPDATE_TRAY_ID,
    signal
  );
  return path;
}

async function downloadBuild(
  release: AppRelease,
  signal: AbortSignal
): Promise<string> {
  let over = false;
  const listener = await QortalAppUpdate.addListener(
    'downloadProgress',
    ({ bytes, percent, total, waiting }) => {
      // The last ones can arrive after Cancel or the end of the download.
      if (over || signal.aborted) return;
      if (waiting) {
        showDownload(
          release,
          'downloading',
          percent,
          i18n.t('core:file_transfer.waiting_tray')
        );
        return;
      }
      showDownload(
        release,
        'downloading',
        percent,
        total
          ? tr('progress.bytes_of_total', {
              done: formatBytes(bytes),
              total: formatBytes(total),
            })
          : formatBytes(bytes),
        tr('progress.downloading')
      );
    }
  );
  try {
    return await fetchQdnThroughNode(
      {
        identifier: release.identifier,
        name: APP_UPDATE_QDN_NAME,
        service: release.service,
      },
      {
        download: (known) => downloadFromNode(release, known, signal),
        onGather: gatherReporter(release),
        signal,
      }
    );
  } finally {
    over = true;
    listener.remove();
  }
}

/**
 * Download a build to the device, then hand it to the installer. Without an
 * argument it is the update on offer. Only a build newer than this one is
 * installed: Android refuses to put an older version over a newer one. What an
 * earlier attempt left, on the node and on this phone, is not fetched again.
 */
export async function startAppUpdateDownload(
  requested?: AppRelease
): Promise<void> {
  const release = requested ?? store.get(appUpdateReleaseAtom);
  if (!release || release.pending) return;
  if (downloadInFlight || !canInstallBuilds()) return;
  if (!isNewer(release, await readInstalledVersion())) return;
  if (downloadInFlight) return;
  downloadInFlight = true;
  installWhenBack = false;
  const cancel = new AbortController();
  downloadCancel = cancel;
  store.set(appUpdateTargetAtom, release);
  store.set(appUpdateFileAtom, null);
  setProgress({ detail: undefined, error: undefined });
  removeAppUpdateNotice();
  const stopListening = onNativeDownloadCancelled(UPDATE_TRAY_ID, () =>
    cancel.abort()
  );

  try {
    const { url } = await buildDownloadRequest(
      release.service,
      release.identifier,
      release.filename
    );
    // The plugin refuses plain HTTP to a node that is not on this phone; say
    // so now rather than after QDN has spent minutes gathering the build.
    if (!isSecureUpdateUrl(url)) throw insecureNodeError();
    // Switching this on ends GO on Android 11: better before the download.
    if (!(await QortalAppUpdate.canInstall()).allowed) {
      askForPermission(release);
      return;
    }

    noteJob(release, 'download');
    setProgress({
      detail: tr('progress.fetching'),
      percent: 0,
      phase: 'preparing',
    });
    const earlier = await QortalAppUpdate.downloaded({
      build: release.identifier,
    });
    const path = earlier.path ?? (await downloadBuild(release, cancel.signal));
    store.set(appUpdateFileAtom, path);
    // Too late for the download, but not to install it.
    if (cancel.signal.aborted) throw new Error('Cancelled');

    if (document.hidden) {
      installWhenBack = true;
      offerInstall(release);
      showUpdateReadyInTray(release.version);
      return;
    }
    await installDownloadedUpdate();
  } catch (error) {
    if (
      cancel.signal.aborted ||
      nativeDownloadErrorCode(error) === 'CANCELLED'
    ) {
      downloadInFlight = false;
      resetAppUpdateProgress();
      return;
    }
    const reason = describeAppUpdateError(error, tr);
    noteJob(release, null);
    setProgress({ detail: undefined, error: reason, phase: 'error' });
    showUpdateFailedInTray(release.version, reason);
  } finally {
    stopListening();
    if (downloadCancel === cancel) {
      downloadCancel = null;
      downloadInFlight = false;
    }
  }
}

/** Cancel, on the Updates screen. What is there already stays for next time. */
export function cancelAppUpdateDownload(): void {
  downloadCancel?.abort();
}

const askForPermission = (release: AppRelease): void => {
  noteJob(release, 'permission');
  setProgress({
    detail: tr('progress.needs_permission'),
    percent: 0,
    phase: 'needs-permission',
  });
};

const offerInstall = (release: AppRelease): void => {
  noteJob(release, 'install');
  setProgress({ detail: undefined, percent: 100, phase: 'ready' });
};

/**
 * Hand the downloaded file to Android. The system asks the user to confirm, so
 * nothing is installed behind their back; if the app is not yet trusted to ask,
 * the user is pointed at the screen where that is granted.
 *
 * The plugin checks the file once more first (GO's package, the installed
 * GO's signing key, a newer versionCode); a refusal ends the attempt with the
 * reason on screen.
 */
export async function installDownloadedUpdate(): Promise<void> {
  const path = store.get(appUpdateFileAtom);
  const release = store.get(appUpdateTargetAtom);
  if (!path || !release) return;
  installWhenBack = false;
  removeUpdateFromTray();
  const { allowed } = await QortalAppUpdate.canInstall();
  if (!allowed) {
    askForPermission(release);
    return;
  }
  // Should Android end GO before its installer is done: it is offered again.
  noteJob(release, 'install');
  setProgress({
    detail: tr('progress.confirm_in_android'),
    percent: 100,
    phase: 'installing',
  });
  try {
    await QortalAppUpdate.install({ path });
  } catch (error) {
    noteJob(release, null);
    store.set(appUpdateFileAtom, null);
    setProgress({
      detail: undefined,
      error: describeAppUpdateError(error, tr),
      phase: 'error',
    });
  }
}

/** What the permission was needed for: the install, or first the download. */
async function goOnWithPermission(): Promise<void> {
  if (store.get(appUpdateFileAtom)) await installDownloadedUpdate();
  else await startAppUpdateDownload(store.get(appUpdateTargetAtom));
}

/**
 * Go on if Android now allows it, ask for the permission if it does not.
 * The button says "Open settings", but by the time it is pressed a second time
 * the permission has usually just been granted, and sending someone back to a
 * screen where the switch is already on is how you make them think it did not
 * work.
 */
export async function continueInstall(): Promise<void> {
  try {
    const { allowed } = await QortalAppUpdate.canInstall();
    if (allowed) {
      await goOnWithPermission();
      return;
    }
  } catch {
    /* fall through to asking */
  }
  await QortalAppUpdate.requestInstallPermission();
}

/**
 * Coming back from the settings screen. Android does not tell the page that
 * the permission changed, so the app looks again the moment it is back in
 * front, and carries on where it left off if the answer is now yes.
 */
async function refreshInstallPermission(): Promise<void> {
  try {
    const { allowed } = await QortalAppUpdate.canInstall();
    if (allowed) await goOnWithPermission();
  } catch {
    /* still not allowed, or no native side to ask */
  }
}

/** GO is on screen again, and may have been waiting for that. */
export async function resumeInstall(): Promise<void> {
  const { phase } = store.get(appUpdateProgressAtom);
  const release = store.get(appUpdateTargetAtom);
  if (phase === 'needs-permission') {
    await refreshInstallPermission();
  } else if (phase === 'ready' && installWhenBack) {
    await installDownloadedUpdate();
  } else if (phase === 'installing' && release) {
    // Android's installer replaces GO. Back here, it was closed instead.
    offerInstall(release);
  }
}

/**
 * GO has started: go on with an update that was on its way when it ended, and
 * tidy up after one that is installed.
 */
export async function restoreAppUpdate(): Promise<void> {
  if (!canInstallBuilds()) return;
  const installed = await readInstalledVersion();
  const job = readAppUpdateJob();
  const release = isNewer(job?.release ?? null, installed) ? job.release : null;
  const notified = store.get(appUpdateNotifiedVersionAtom);
  if (notified && compareVersions(notified, installed) <= 0) {
    removeAppUpdateNotice();
  }
  if (job && !release) {
    saveAppUpdateJob(null);
    removeUpdateFromTray();
  }
  try {
    const { path, running } = await QortalAppUpdate.downloaded({
      build: release?.identifier ?? '',
    });
    if (!release || downloadInFlight || store.get(appUpdateTargetAtom)) return;
    if (running) {
      await startAppUpdateDownload(release);
    } else if (job.waitsFor === 'permission') {
      store.set(appUpdateTargetAtom, release);
      store.set(appUpdateFileAtom, path ?? null);
      askForPermission(release);
      await refreshInstallPermission();
    } else if (job.waitsFor && path) {
      store.set(appUpdateTargetAtom, release);
      store.set(appUpdateFileAtom, path);
      offerInstall(release);
    }
  } catch {
    /* the update is on offer again after the next look */
  }
}

/** The update on offer counts as seen once the Updates screen has shown it. */
export function markAppUpdateSeen(): void {
  const release = store.get(appUpdateReleaseAtom);
  if (!release) return;
  store.set(appUpdateSeenVersionAtom, release.version);
  removeAppUpdateNotice();
}

export function openAppUpdateWindow(): void {
  store.set(appUpdateWindowOpenAtom, true);
  markAppUpdateSeen();
  void loadPublishedReleases();
}

export function closeAppUpdateWindow(): void {
  store.set(appUpdateWindowOpenAtom, false);
}

/** "Later": keep quiet about this version until a newer one is published. */
export function dismissAppUpdate(): void {
  const release = store.get(appUpdateReleaseAtom);
  if (!release) return;
  store.set(appUpdateDismissedVersionAtom, release.version);
  removeAppUpdateNotice();
  store.set(appUpdateReleaseAtom, null);
  const target = store.get(appUpdateTargetAtom);
  if (target?.identifier === release.identifier && !downloadInFlight) {
    resetAppUpdateProgress();
  }
}

/** Give up on a finished or failed attempt; the builds stay listed. */
export function resetAppUpdateProgress(): void {
  if (downloadInFlight) return;
  const target = store.get(appUpdateTargetAtom);
  if (target) {
    noteJob(target, null);
    removeUpdateFromTray();
  }
  store.set(appUpdateProgressAtom, { percent: 0, phase: 'idle' });
  store.set(appUpdateFileAtom, null);
  store.set(appUpdateTargetAtom, null);
}

/** Test hook. */
export function resetAppUpdateControllerForTests(): void {
  checkInFlight = null;
  listInFlight = null;
  downloadInFlight = false;
  downloadCancel = null;
  installWhenBack = false;
}
