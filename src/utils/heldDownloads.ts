import i18n from 'i18next';
import { onNativeDownloadHeld } from '../plugins/FileWriter';
import { executeEvent } from './events';
import { ensureStorageAccess, StoragePermissionError } from './mobileFileSave';

/**
 * Asks for the storage permission (Android 8/9) when a download link in a
 * Q-App or website needs it: the page saves nothing itself there, so without
 * this the save failed until another one of GO's had asked. Returns how to stop.
 */
export function startHeldDownloadsListener(): () => void {
  return onNativeDownloadHeld(async () => {
    try {
      await ensureStorageAccess();
      return true;
    } catch (error) {
      // Refused for good: GO already said where to allow it.
      if (error instanceof StoragePermissionError && !error.canAsk)
        return false;
      executeEvent('openGlobalSnackBar', {
        type: 'error',
        message:
          (error as Error | null)?.message ||
          i18n.t('core:file_transfer.save_error_generic'),
      });
      return false;
    }
  });
}
