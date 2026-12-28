import { fireEvent, render, screen, within } from '@testing-library/react';
import { getDefaultStore } from 'jotai';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const controller = vi.hoisted(() => ({
  canInstallBuilds: vi.fn(() => true),
  cancelAppUpdateDownload: vi.fn(),
  checkForUpdatesNow: vi.fn(async () => undefined),
  closeAppUpdateWindow: vi.fn(),
  continueInstall: vi.fn(),
  dismissAppUpdate: vi.fn(),
  installDownloadedUpdate: vi.fn(),
  loadPublishedReleases: vi.fn(async () => undefined),
  markAppUpdateSeen: vi.fn(),
  readInstalledVersion: vi.fn(async () => '0.0.12'),
  resetAppUpdateProgress: vi.fn(),
  startAppUpdateDownload: vi.fn(async () => undefined),
}));
const events = vi.hoisted(() => ({ executeEvent: vi.fn() }));

vi.mock('../../appUpdate/appUpdateController', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../appUpdate/appUpdateController')
  >()),
  ...controller,
}));
vi.mock('../../utils/events', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/events')>()),
  executeEvent: events.executeEvent,
}));
import '../../i18n/i18n';

import {
  appUpdateCheckAtom,
  appUpdateInstalledVersionAtom,
  appUpdateProgressAtom,
  appUpdateReleaseAtom,
  appUpdateReleaseListAtom,
  appUpdateTargetAtom,
  appUpdateWindowOpenAtom,
} from '../../appUpdate/appUpdateAtoms';
import type { AppRelease } from '../../appUpdate/qdnAppUpdate';
import { AppUpdateWindow } from './AppUpdateWindow';

const store = getDefaultStore();

const build = (version: string): AppRelease => ({
  filename: `GO 3.0 v${version}.apk`,
  identifier: `file-${version}`,
  notes: '',
  notesHtml: `<p>Changes in ${version}</p><script>alert(1)</script>`,
  publishedAt: Date.now(),
  service: 'FILE',
  shareIdentifier: `qshare_file_go-30-${version}_metadata`,
  size: 128 * 1024 * 1024,
  title: `GO 3.0 v${version}`,
  version,
});

const v13 = build('0.0.13');
const v12 = build('0.0.12');
const v9 = build('0.0.9');

describe('GO 3.0 Updates screen', () => {
  beforeEach(() => {
    Object.values(controller).forEach((fn) => fn.mockClear());
    events.executeEvent.mockClear();
    store.set(appUpdateInstalledVersionAtom, '0.0.12');
    store.set(appUpdateReleaseAtom, v13);
    store.set(appUpdateTargetAtom, null);
    store.set(appUpdateProgressAtom, { percent: 0, phase: 'idle' });
    store.set(appUpdateCheckAtom, {
      checkedAt: Date.now(),
      status: 'available',
    });
    store.set(appUpdateReleaseListAtom, {
      loadedAt: Date.now(),
      missing: 0,
      releases: [v13, v12, v9],
      status: 'ready',
    });
    store.set(appUpdateWindowOpenAtom, true);
  });

  it('shows the update with its bell, the check and every version', () => {
    render(<AppUpdateWindow />);

    expect(screen.getByText('GO 3.0 Updates')).toBeInTheDocument();
    expect(screen.getByText('New GO 3.0 update available')).toBeInTheDocument();
    expect(screen.getByText('GO 3.0 v0.0.12')).toBeInTheDocument();

    const items = screen.getAllByRole('listitem');
    expect(
      items.map((item) => within(item).getByText(/^v0\.0\./).textContent)
    ).toEqual(['v0.0.13', 'v0.0.12', 'v0.0.9']);
    expect(within(items[0]).getByText('New')).toBeInTheDocument();
    expect(within(items[1]).getByText('Installed')).toBeInTheDocument();
    expect(within(items[2]).getByText('Older')).toBeInTheDocument();
    // The notes are Q-Share's HTML, sanitised.
    expect(within(items[0]).getByText('Changes in 0.0.13')).toBeInTheDocument();
    expect(document.querySelector('script')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Check for updates/ }));
    expect(controller.checkForUpdatesNow).toHaveBeenCalled();
  });

  it('installs the update straight away', () => {
    render(<AppUpdateWindow />);
    fireEvent.click(screen.getByRole('button', { name: 'Install update' }));
    expect(controller.startAppUpdateDownload).toHaveBeenCalledWith(v13);
  });

  it('offers install only for newer versions', () => {
    render(<AppUpdateWindow />);
    const [newer, current, older] = screen.getAllByRole('listitem');
    expect(
      within(newer).getByRole('button', { name: 'Install' })
    ).toBeInTheDocument();
    for (const item of [current, older]) {
      expect(
        within(item).queryByRole('button', { name: /Install/ })
      ).toBeNull();
      expect(
        within(item).getByRole('button', { name: /Open in Q-Share/ })
      ).toBeInTheDocument();
    }
  });

  it('opens a version in Q-Share', () => {
    render(<AppUpdateWindow />);
    const older = screen.getAllByRole('listitem')[2];
    fireEvent.click(
      within(older).getByRole('button', { name: /Open in Q-Share/ })
    );
    expect(controller.closeAppUpdateWindow).toHaveBeenCalled();
    expect(events.executeEvent).toHaveBeenCalledWith('addTab', {
      data: {
        name: 'Q-Share',
        navigateIfAlreadyOpen: true,
        path: 'share/GO%203.0/qshare_file_go-30-0.0.9_metadata',
        service: 'APP',
      },
    });
  });

  it('shows a download with its progress and a way to cancel it', () => {
    store.set(appUpdateTargetAtom, v13);
    store.set(appUpdateProgressAtom, {
      detail: 'The node is still looking for the missing pieces',
      percent: 80,
      phase: 'preparing',
    });
    render(<AppUpdateWindow />);
    expect(
      screen.getByText('The node is still looking for the missing pieces')
    ).toBeInTheDocument();
    expect(screen.getByText('80%')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(controller.cancelAppUpdateDownload).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'installing',
      'Downloaded. Android asks you to confirm the install. If its window is gone, tap Install.',
    ],
    ['ready', 'Downloaded. Tap Install, then confirm it in Android.'],
  ] as const)('offers Install while the build is %s', (phase, hint) => {
    store.set(appUpdateReleaseListAtom, (list) => ({
      ...list,
      releases: [v12],
    }));
    store.set(appUpdateTargetAtom, v13);
    store.set(appUpdateProgressAtom, { percent: 100, phase });
    render(<AppUpdateWindow />);
    expect(screen.getByText('Ready to install')).toBeInTheDocument();
    expect(screen.getByText(hint)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Install' }));
    expect(controller.installDownloadedUpdate).toHaveBeenCalledTimes(1);
  });

  it('offers to try again after a failure', () => {
    store.set(appUpdateTargetAtom, v13);
    store.set(appUpdateProgressAtom, {
      error: 'It did not work',
      percent: 80,
      phase: 'error',
    });
    render(<AppUpdateWindow />);
    expect(screen.getByText('It did not work')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(controller.startAppUpdateDownload).toHaveBeenCalledWith(v13);
  });

  it('does not call a look that failed "up to date"', () => {
    store.set(appUpdateReleaseAtom, null);
    store.set(appUpdateReleaseListAtom, (list) => ({
      ...list,
      releases: [v12, v9],
    }));
    store.set(appUpdateCheckAtom, {
      checkedAt: Date.now(),
      incomplete: true,
      status: 'unreadable',
    });
    render(<AppUpdateWindow />);
    expect(screen.getByText(/^Could not check yet/)).toBeInTheDocument();
    expect(screen.queryByText(/You have the latest version/)).toBeNull();
  });

  it('tells of a version that cannot be installed yet', () => {
    const pending: AppRelease = {
      ...v13,
      filename: '',
      identifier: v13.shareIdentifier,
      notesHtml: '',
      pending: true,
      size: 0,
    };
    store.set(appUpdateReleaseAtom, pending);
    store.set(appUpdateReleaseListAtom, (list) => ({
      ...list,
      releases: [pending, v12],
    }));
    render(<AppUpdateWindow />);
    expect(screen.getByText('New GO 3.0 update available')).toBeInTheDocument();
    expect(
      screen.getByText(/^Your node is still fetching the details/)
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Install/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(controller.dismissAppUpdate).toHaveBeenCalledTimes(1);
  });
});
