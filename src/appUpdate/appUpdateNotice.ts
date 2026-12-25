/**
 * One Android notification per new version. The Updates screen and the mark in
 * the account menu say it too, but only to someone who has GO open.
 */
import { LocalNotifications } from '@capacitor/local-notifications';
import { getDefaultStore } from 'jotai';
import { getUserSettings } from '../background/background';
import i18n from '../i18n/i18n';
import {
  dismissChatOsNotification,
  showOsNotification,
} from '../utils/mobileOsNotifications';
import {
  appUpdateDismissedVersionAtom,
  appUpdateNotifiedVersionAtom,
  appUpdateSeenVersionAtom,
  appUpdateWindowOpenAtom,
} from './appUpdateAtoms';
import { UPDATE_TRAY_ID } from './appUpdateTray';
import { compareVersions, type AppRelease } from './qdnAppUpdate';

const store = getDefaultStore();

/**
 * Alert type of the notification, by which a tap on it is recognised (also
 * AppUpdatePolicy.ALERT_TYPE).
 */
export const UPDATE_ALERT_TYPE = 'update';

let announcing = false;

/** The person has heard of this version: here, or by saying "Later" to it. */
const isKnownTo = (release: AppRelease): boolean =>
  store.get(appUpdateWindowOpenAtom) ||
  [
    appUpdateNotifiedVersionAtom,
    appUpdateDismissedVersionAtom,
    appUpdateSeenVersionAtom,
  ].some((heardOf) => {
    const version = store.get(heardOf);
    return version && compareVersions(release.version, version) <= 0;
  });

/**
 * Tells of a version that can be installed. Without Android's permission, or
 * before there is an account whose settings allow notifications, it stays
 * untold and the next call tries again.
 */
export async function announceAppUpdate(release: AppRelease): Promise<void> {
  if (announcing || release.pending || isKnownTo(release)) return;
  announcing = true;
  try {
    if (await getUserSettings({ key: 'disable-push-notifications' })) return;
    // Not the moment to ask for the permission.
    const { display } = await LocalNotifications.checkPermissions();
    if (display !== 'granted' || isKnownTo(release)) return;
    const shown = await showOsNotification({
      id: UPDATE_TRAY_ID,
      title: i18n.t('core:go_updates.notice.title', {
        version: release.version,
      }),
      body: i18n.t('core:go_updates.notice.body'),
      // Native code only passes on a tap that says from whom the alert is.
      fromAddress: UPDATE_TRAY_ID,
      notificationType: UPDATE_ALERT_TYPE,
    });
    if (shown) store.set(appUpdateNotifiedVersionAtom, release.version);
  } catch {
    /* nobody has signed in yet */
  } finally {
    announcing = false;
  }
}

export function removeAppUpdateNotice(): void {
  if (!store.get(appUpdateNotifiedVersionAtom)) return;
  void dismissChatOsNotification(UPDATE_TRAY_ID);
}
