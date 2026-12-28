/**
 * What GO's long-press menu in a Q-App does once an item is chosen. Saves
 * go to Documents/Qortal Go/<type> like GO's other saves, with the same
 * storage permission handling and the same notices: a picture says where it
 * went (tap to open or share), a video, sound or linked file shows on GO's
 * save card and in the notifications while it saves. A video's sound is
 * saved as M4A by the phone itself (QappSoundSaver.java).
 */
import i18n from 'i18next';
import { QappPress, type QappSaveProgress } from '../../../plugins/QappPress';
import { executeEvent } from '../../../utils/events';
import {
  ensureStorageAccess,
  StoragePermissionError,
} from '../../../utils/mobileFileSave';
import { writeClipboardImage } from '../../../utils/nativeClipboardImage';
import { openHttpUrlExternally } from '../../../utils/openExternalHttp';
import {
  beginQdnSaveNotification,
  failQdnSaveNotification,
  finishQdnSaveNotification,
  reportQdnTransferProgress,
} from '../../../utils/qdnDownloadNotifications';
import { openQortalLink } from '../../../utils/qortalLink/openQortalLink';
import { openSavedFileActions } from '../../Mobile/SavedFileActionsSheet';
import type { QappPressReport } from './qappPressFrame';
import {
  browserLink,
  copyableLink,
  copyableText,
  frameFileName,
  hubLink,
  lookUpFor,
  m4aFileName,
  openableLink,
  pictureEmbedLink,
  saveFileName,
  targetUrl,
  type QAppMenuAction,
  type QAppPressApp,
} from './qappMenuItems';

/** A menu that is open: the press native passed on, checked. */
export type QAppPressMenu = {
  menuId: string;
  report: QappPressReport;
  app: QAppPressApp;
};

const notify = (
  type: 'success' | 'info' | 'error',
  key: string,
  options: Record<string, unknown> = {}
) =>
  executeEvent('openGlobalSnackBar', {
    type,
    message: i18n.t(key, { postProcess: 'capitalizeFirstChar', ...options }),
  });

const copyText = async (text: string | null, doneKey: string) => {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    notify('success', doneKey);
  } catch {
    notify('error', 'core:qapp_menu.copy_failed');
  }
};

let saveSequence = 0;

/** How a file is saved: as it is, a video's sound as M4A, or its frame. */
type SaveKind = 'file' | 'm4a' | 'frame';

/** How much of the save card's bar a video's download takes, in percent. */
const VIDEO_PERCENT = 80;

/**
 * A video's sound saves in two steps on one bar: the video comes in (its
 * bytes shown), then its sound is taken out of it (the rest of the bar).
 */
const soundSaveProgress = ({ bytes, total, step }: QappSaveProgress) => {
  const part = total > 0 ? Math.min(1, Math.max(0, bytes / total)) : -1;
  if (step === 'sound') {
    return {
      bytes: total,
      total,
      percent: Math.round(
        VIDEO_PERCENT + (100 - VIDEO_PERCENT) * Math.max(0, part)
      ),
    };
  }
  return {
    bytes,
    total,
    percent: part < 0 ? -1 : Math.round(VIDEO_PERCENT * part),
  };
};

/** The error code native rejects with ("no-sound"), if any. */
const codeOf = (error: unknown): string =>
  error && typeof error === 'object' && 'code' in error
    ? String((error as { code: unknown }).code)
    : '';

/**
 * Saves a file the app shows. `card`: shown on GO's save card and in the
 * notifications (a video, a sound, a linked file), else with a message.
 */
async function saveFile(
  menu: QAppPressMenu,
  url: string,
  card: boolean,
  now: Date,
  kind: SaveKind = 'file'
): Promise<void> {
  try {
    await ensureStorageAccess();
  } catch (error) {
    // Refused for good: GO already said where to allow it.
    if (error instanceof StoragePermissionError && !error.canAsk) return;
    executeEvent('openGlobalSnackBar', {
      type: 'error',
      message:
        error instanceof Error
          ? error.message
          : i18n.t('core:qapp_menu.save_failed', {
              postProcess: 'capitalizeFirstChar',
            }),
    });
    return;
  }
  // A link's own download name is for the file it links to.
  const suggested = url === menu.report.link ? menu.report.download : null;
  const fileName =
    kind === 'frame'
      ? frameFileName(menu.app.appName, now)
      : kind === 'm4a'
        ? m4aFileName(saveFileName({ url, appName: menu.app.appName, now }))
        : saveFileName({ url, appName: menu.app.appName, now, suggested });
  const saveId = `qapp-menu:${Date.now()}:${++saveSequence}`;
  const onCard =
    card && beginQdnSaveNotification(saveId, fileName, { stage: 'saving' });
  if (!onCard) notify('info', 'core:file_transfer.saving_file');
  const progress = onCard
    ? await QappPress.addListener('saveProgress', (event) => {
        if (event?.saveId !== saveId) return;
        if (kind === 'm4a') {
          const shown = soundSaveProgress(event);
          reportQdnTransferProgress(
            saveId,
            shown.bytes,
            shown.total,
            shown.percent
          );
        } else {
          reportQdnTransferProgress(saveId, event.bytes, event.total);
        }
      })
    : null;
  try {
    const request = { menuId: menu.menuId, url, fileName, saveId };
    const saved =
      kind === 'frame'
        ? await QappPress.videoFrame({ ...request, save: true })
        : kind === 'm4a'
          ? await QappPress.saveSoundM4a(request)
          : await QappPress.save(request);
    if (onCard) {
      finishQdnSaveNotification(saveId, saved.folder, {
        uri: saved.uri,
        filename: saved.name,
        mimeType: saved.mimeType,
        sizeBytes: saved.bytesWritten,
      });
      return;
    }
    executeEvent('openGlobalSnackBar', {
      type: 'success',
      message: i18n.t('core:file_transfer.saved_to', {
        location: `${saved.folder}/${saved.name}`,
      }),
      duration: 7000,
      tapHint: i18n.t('core:file_transfer.tap_to_open_or_share'),
      onTap: () =>
        openSavedFileActions({
          fileName: saved.name,
          folder: saved.folder,
          uri: saved.uri,
          mimeType: saved.mimeType,
        }),
    });
  } catch (error) {
    const key =
      codeOf(error) === 'no-sound'
        ? 'core:qapp_menu.no_sound'
        : 'core:qapp_menu.save_failed';
    const reason = i18n.t(key, { postProcess: 'capitalizeFirstChar' });
    if (onCard) failQdnSaveNotification(saveId, reason);
    else notify('error', key);
  } finally {
    await progress?.remove();
  }
}

/** A picture's first bytes, at an offset, and its type. */
const PICTURE_TYPES: [number, number[], string][] = [
  [0, [0x89, 0x50, 0x4e, 0x47], 'image/png'],
  [0, [0xff, 0xd8, 0xff], 'image/jpeg'],
  [0, [0x47, 0x49, 0x46, 0x38], 'image/gif'],
  // "WEBP" after RIFF and its size (a WAV or AVI is RIFF too).
  [8, [0x57, 0x45, 0x42, 0x50], 'image/webp'],
];

/** A picture's type: the one it came with, else read from its first bytes. */
export function pictureType(bytes: Uint8Array, given: string): string {
  if (/^image\/[a-z0-9.+-]+$/i.test(given)) return given.toLowerCase();
  for (const [offset, start, type] of PICTURE_TYPES) {
    if (start.every((byte, index) => bytes[offset + index] === byte)) {
      return type;
    }
  }
  return '';
}

const fromBase64 = (base64: string) => {
  const text = atob(base64);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i);
  return bytes;
};

/**
 * Puts a picture on Android's clipboard: one the menu read from the frame
 * (`url`), or the pressed video's frame (no `url`).
 */
async function copyPicture(menu: QAppPressMenu, url?: string): Promise<void> {
  try {
    const { base64, mimeType } = url
      ? await QappPress.read({ menuId: menu.menuId, url })
      : await QappPress.videoFrame({ menuId: menu.menuId, save: false });
    const bytes = fromBase64(base64);
    const type = pictureType(bytes, mimeType || '');
    if (!type) throw new Error('Not a picture');
    const copied = await writeClipboardImage(
      new Blob([bytes as BlobPart], { type })
    );
    if (!copied) throw new Error('Not copied');
    notify('success', 'core:qapp_menu.picture_copied');
  } catch {
    notify('error', 'core:qapp_menu.copy_failed');
  }
}

export async function runQAppMenuAction(
  action: QAppMenuAction,
  menu: QAppPressMenu,
  now: Date = new Date()
): Promise<void> {
  const { report, app } = menu;
  const origin = app.nodeOrigin;
  switch (action) {
    case 'lookUp': {
      const name = lookUpFor(report);
      if (name) executeEvent('openUserLookupDrawer', { addressOrName: name });
      return;
    }
    case 'openLink':
    case 'openQortalLink': {
      const link =
        action === 'openLink'
          ? openableLink(report.link, origin)
          : hubLink(report.link, origin);
      if (link && !(await openQortalLink(link))) {
        notify('error', 'core:qapp_menu.open_failed');
      }
      return;
    }
    case 'openWebLink': {
      const link = browserLink(report.link, origin);
      if (link && !openHttpUrlExternally(link)) {
        notify('error', 'core:qapp_menu.open_failed');
      }
      return;
    }
    case 'copyLink':
      return copyText(
        copyableLink(report.link, origin),
        'core:message.generic.link_copied'
      );
    case 'copyPictureLink':
      return copyText(
        pictureEmbedLink(report.picture?.src, origin),
        'core:message.generic.link_copied'
      );
    case 'copy':
      return copyText(copyableText(report.selection), 'core:qapp_menu.copied');
    case 'copyPicture':
      return copyPicture(menu, targetUrl(action, report));
    case 'savePicture':
      return saveFile(menu, targetUrl(action, report), false, now);
    case 'saveVideo':
    case 'saveSound':
    case 'saveLinkedFile':
      return saveFile(menu, targetUrl(action, report), true, now);
    case 'saveSoundM4a':
      return saveFile(menu, targetUrl(action, report), true, now, 'm4a');
    case 'copyVideoFrame':
      return copyPicture(menu);
    case 'saveVideoFrame':
      return saveFile(menu, '', false, now, 'frame');
    default:
      return;
  }
}
