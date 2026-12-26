import { getDefaultStore } from 'jotai';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const os = vi.hoisted(() => ({
  dismissChatOsNotification: vi.fn(async () => undefined),
  showOsNotification: vi.fn(async () => true),
}));
const settings = vi.hoisted(() => ({ getUserSettings: vi.fn() }));
const permission = vi.hoisted(() => ({ checkPermissions: vi.fn() }));

vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: permission,
}));
vi.mock('../utils/mobileOsNotifications', () => os);
vi.mock('../background/background', () => ({
  createEndpoint: async (path: string) => path,
  getApiKeyFromStorage: async () => null,
  getBaseApi: async () => '',
  ...settings,
}));
import '../i18n/i18n';

import {
  appUpdateDismissedVersionAtom,
  appUpdateNotifiedVersionAtom,
  appUpdateSeenVersionAtom,
  appUpdateWindowOpenAtom,
} from './appUpdateAtoms';
import { announceAppUpdate, removeAppUpdateNotice } from './appUpdateNotice';
import type { AppRelease } from './qdnAppUpdate';

const store = getDefaultStore();

const build = (version: string): AppRelease => ({
  filename: `GO 3.0 v${version}.apk`,
  identifier: `file-${version}`,
  notes: '',
  notesHtml: '',
  publishedAt: 1,
  service: 'FILE',
  shareIdentifier: `share-${version}_metadata`,
  size: 1000,
  title: `GO 3.0 v${version}`,
  version,
});

const v22 = build('0.0.22');
const v23 = build('0.0.23');

const announced = () => os.showOsNotification.mock.calls.length;

describe('the notification that there is a new version', () => {
  beforeEach(() => {
    localStorage.clear();
    store.set(appUpdateDismissedVersionAtom, null);
    store.set(appUpdateNotifiedVersionAtom, null);
    store.set(appUpdateSeenVersionAtom, null);
    store.set(appUpdateWindowOpenAtom, false);
    os.dismissChatOsNotification.mockClear();
    os.showOsNotification.mockReset();
    os.showOsNotification.mockResolvedValue(true);
    settings.getUserSettings.mockReset();
    settings.getUserSettings.mockResolvedValue(null);
    permission.checkPermissions.mockReset();
    permission.checkPermissions.mockResolvedValue({ display: 'granted' });
  });

  it('comes once per version', async () => {
    await Promise.all([announceAppUpdate(v22), announceAppUpdate(v22)]);
    expect(os.showOsNotification).toHaveBeenCalledExactlyOnceWith({
      body: 'Tap to see what is new and to update',
      fromAddress: 'go-update',
      id: 'go-update',
      notificationType: 'update',
      title: 'GO 3.0 v0.0.22 is available',
    });
    await announceAppUpdate(v22);
    expect(announced()).toBe(1);
    await announceAppUpdate(v23);
    expect(announced()).toBe(2);
    await announceAppUpdate(v22);
    expect(announced()).toBe(2);
  });

  it('does not come after "Later" or once the Updates screen showed it', async () => {
    store.set(appUpdateDismissedVersionAtom, '0.0.22');
    await announceAppUpdate(v22);
    store.set(appUpdateDismissedVersionAtom, null);
    store.set(appUpdateSeenVersionAtom, '0.0.22');
    await announceAppUpdate(v22);
    store.set(appUpdateSeenVersionAtom, null);
    store.set(appUpdateWindowOpenAtom, true);
    await announceAppUpdate(v22);
    expect(announced()).toBe(0);
  });

  it('honours "Disable all push notifications"', async () => {
    settings.getUserSettings.mockResolvedValue(true);
    await announceAppUpdate(v22);
    expect(settings.getUserSettings).toHaveBeenCalledWith({
      key: 'disable-push-notifications',
    });
    expect(announced()).toBe(0);
  });

  it('comes later when it could not be shown yet', async () => {
    settings.getUserSettings.mockRejectedValueOnce(
      new Error('No wallet saved')
    );
    await announceAppUpdate(v22);
    permission.checkPermissions.mockResolvedValueOnce({ display: 'denied' });
    await announceAppUpdate(v22);
    expect(announced()).toBe(0);
    os.showOsNotification.mockResolvedValueOnce(false);
    await announceAppUpdate(v22);
    expect(store.get(appUpdateNotifiedVersionAtom)).toBeNull();
    await announceAppUpdate(v22);
    expect(announced()).toBe(2);
    expect(store.get(appUpdateNotifiedVersionAtom)).toBe('0.0.22');
  });

  it('waits until the version can be installed', async () => {
    await announceAppUpdate({ ...v22, pending: true });
    expect(announced()).toBe(0);
    await announceAppUpdate(v22);
    expect(announced()).toBe(1);
  });

  it('is taken down, if there ever was one', async () => {
    removeAppUpdateNotice();
    expect(os.dismissChatOsNotification).not.toHaveBeenCalled();
    await announceAppUpdate(v22);
    removeAppUpdateNotice();
    expect(os.dismissChatOsNotification).toHaveBeenCalledWith('go-update');
  });

  it('is remembered over a restart', async () => {
    localStorage.setItem('qortal-go-update-notified', '"0.0.22"');
    localStorage.setItem('qortal-go-update-dismissed', '"0.0.23"');
    vi.resetModules();
    const atoms = await import('./appUpdateAtoms');
    const { createStore } = await import('jotai');
    // Read before anything on screen shows it.
    const fresh = createStore();
    expect(fresh.get(atoms.appUpdateNotifiedVersionAtom)).toBe('0.0.22');
    expect(fresh.get(atoms.appUpdateDismissedVersionAtom)).toBe('0.0.23');
  });
});
