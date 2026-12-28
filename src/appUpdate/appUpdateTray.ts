/**
 * The update in Android's notification tray while it downloads, and how that
 * ended. A tap opens the GO 3.0 Updates screen. While the page is gone or
 * frozen native code draws the same entry, from {@link updateTrayEntry}.
 */
import i18n from '../i18n/i18n';
import type { DownloadTrayEntry } from '../plugins/FileWriter';
import { QortalBackground } from '../plugins/QortalBackground';

/** Also AppUpdatePolicy.TRAY_ID, by which native code knows the update. */
export const UPDATE_TRAY_ID = 'go-update';

const REDRAW_MIN_MS = 1_000;

const tr = (key: string, version: string): string =>
  i18n.t(`core:go_updates.tray.${key}`, { version }) as string;

let drawn = { at: 0, detail: '', text: '' };

export const updateTrayEntry = (version: string): DownloadTrayEntry => ({
  transferId: UPDATE_TRAY_ID,
  savingTitle: tr('downloading', version),
  savedTitle: tr('ready', version),
  failedTitle: tr('failed', version),
  cancelLabel: i18n.t('core:action.cancel', {
    postProcess: 'capitalizeFirstChar',
  }),
});

const draw = (
  options: Omit<
    Parameters<typeof QortalBackground.showTransferNotification>[0],
    'transferId'
  >
): void => {
  void QortalBackground.showTransferNotification({
    transferId: UPDATE_TRAY_ID,
    ...options,
  }).catch(() => {
    /* the update matters, its entry in the tray does not */
  });
};

/**
 * @param detail what is going on, the same text for as long as it does: a new
 *     one is drawn at once, a new percentage only so often
 * @param percent 0-100, or -1 while there is no telling
 */
export function showUpdateProgressInTray(
  version: string,
  detail: string,
  percent: number
): void {
  const text = percent > 0 ? `${detail} · ${Math.round(percent)}%` : detail;
  const now = Date.now();
  if (text === drawn.text) return;
  if (detail === drawn.detail && now - drawn.at < REDRAW_MIN_MS) return;
  drawn = { at: now, detail, text };
  const { savingTitle, cancelLabel } = updateTrayEntry(version);
  draw({
    title: savingTitle,
    text,
    progress: percent > 0 ? Math.round(percent) : -1,
    ongoing: true,
    cancelLabel,
  });
}

/** Downloaded while GO was off screen, where Android lets no installer open. */
export function showUpdateReadyInTray(version: string): void {
  drawn = { at: 0, detail: '', text: '' };
  draw({
    title: updateTrayEntry(version).savedTitle,
    text: tr('tap_to_install', version),
    ongoing: false,
    alert: true,
  });
}

export function showUpdateFailedInTray(version: string, reason: string): void {
  drawn = { at: 0, detail: '', text: '' };
  draw({
    title: updateTrayEntry(version).failedTitle,
    text: reason,
    ongoing: false,
  });
}

export function removeUpdateFromTray(): void {
  drawn = { at: 0, detail: '', text: '' };
  void QortalBackground.dismissTransferNotification({
    transferId: UPDATE_TRAY_ID,
  }).catch(() => undefined);
}
