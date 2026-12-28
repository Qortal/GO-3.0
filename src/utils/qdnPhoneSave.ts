/**
 * Saves a QDN file to the phone as it is, without decrypting anything, and
 * keeps at it while the connection comes and goes (see qdnThroughNode.ts).
 */
import i18n from 'i18next';
import {
  onNativeDownloadCancelled,
  type DownloadProgressEvent,
  type SavedDocument,
} from '../plugins/FileWriter';
import type { DownloadResult } from './downloadFromLocation';
import {
  downloadUrlToMobileDocuments,
  isSilentSaveFile,
  mobileSaveLocationLabelFor,
} from './mobileFileSave';
import { createNativeNodeRequest } from './nativeNodeRequest';
import {
  beginQdnSaveNotification,
  cancelQdnSaveNotification,
  failQdnSaveNotification,
  finishQdnSaveNotification,
  qdnSaveTrayEntry,
  reportQdnGatherProgress,
  reportQdnTransferProgress,
  reportQdnTransferWaiting,
  restoreQdnTransfer,
} from './qdnDownloadNotifications';
import type { QdnResourceLocation } from './qdnResourceFetch';
import {
  fetchQdnThroughNode,
  nativeDownloadErrorCode as errorCode,
} from './qdnThroughNode';

export type QdnPhoneFile = {
  location: QdnResourceLocation;
  /** Path of the file on the node, with its query. */
  endpoint: string;
  filename: string;
  mimeType?: string;
};

/** Saves on their way, by id: asked for again, a file is not fetched twice. */
const running = new Map<string, Promise<DownloadResult>>();

export function saveQdnFileToPhone(
  file: QdnPhoneFile
): Promise<DownloadResult> {
  const { service, name, identifier } = file.location;
  // Not joined with "/": a name or an identifier can have one itself.
  const id = `qdn-save:${JSON.stringify([
    service,
    name,
    identifier ?? '',
    file.filename,
  ])}`;
  const already = running.get(id);
  if (already) {
    restoreQdnTransfer(id);
    return already;
  }
  const save = saveOnce(id, file).finally(() => running.delete(id));
  running.set(id, save);
  return save;
}

async function saveOnce(
  id: string,
  file: QdnPhoneFile
): Promise<DownloadResult> {
  const { filename, mimeType } = file;
  const cancel = new AbortController();
  const announce =
    !isSilentSaveFile(filename) &&
    beginQdnSaveNotification(id, filename, { cancel: () => cancel.abort() });
  const stopListening = onNativeDownloadCancelled(id, () => cancel.abort());
  try {
    const saved = await download(id, file, announce, cancel.signal);
    if (announce) {
      finishQdnSaveNotification(
        id,
        mobileSaveLocationLabelFor(filename, mimeType),
        { uri: saved.uri, filename: saved.name, mimeType }
      );
    }
    return {
      success: true,
      filePath: saved.path,
      fileUri: saved.uri,
      fileName: saved.name,
      bytesWritten: saved.bytesWritten,
    };
  } catch (error) {
    if (cancel.signal.aborted || errorCode(error) === 'CANCELLED') {
      cancelQdnSaveNotification(id);
      return {
        success: false,
        cancelled: true,
        // A Q-App hears the same as when the person says no at first.
        error: i18n.t('question:message.generic.user_declined_save_file', {
          postProcess: 'capitalizeFirstChar',
        }),
      };
    }
    const message = failureText(error);
    if (announce) failQdnSaveNotification(id, message);
    return { success: false, error: message };
  } finally {
    stopListening();
  }
}

async function download(
  id: string,
  { location, endpoint, filename, mimeType }: QdnPhoneFile,
  announce: boolean,
  signal: AbortSignal
): Promise<SavedDocument & { bytesWritten: number }> {
  const onProgress = (event: DownloadProgressEvent) => {
    const report = event.waiting
      ? reportQdnTransferWaiting
      : reportQdnTransferProgress;
    report(id, event.bytesWritten, event.totalBytes);
  };
  return fetchQdnThroughNode(location, {
    onGather: (gather) => {
      if (announce) reportQdnGatherProgress(id, gather.percent, gather);
    },
    download: async (known) => {
      // Native HTTP sends the node API key as a header, so the URL it gets
      // (and may log or show) has none.
      const request = await createNativeNodeRequest(endpoint);
      return downloadUrlToMobileDocuments(
        filename,
        request.url,
        mimeType,
        announce ? onProgress : undefined,
        request.apiKey,
        {
          ...known,
          signal,
          ...(announce ? { tray: qdnSaveTrayEntry(id, filename) } : {}),
        }
      );
    },
    signal,
  });
}

function failureText(error: unknown): string {
  switch (errorCode(error)) {
    case 'NO_CONNECTION':
      return i18n.t('core:file_transfer.no_connection');
    case 'FILE_CHANGED':
      return i18n.t('core:file_transfer.file_kept_changing');
    default:
      return (
        (error as Error | null)?.message ||
        i18n.t('core:file_transfer.failed_title')
      );
  }
}
