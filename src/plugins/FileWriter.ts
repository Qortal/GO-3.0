import { Capacitor, registerPlugin } from '@capacitor/core';
import { bytesToBase64 } from '../utils/bytesBase64';

/** Where a save went. */
export type SavedDocument = {
  path: string;
  uri: string;
  /** The name it got: "photo (1).jpg" beside an earlier photo.jpg. */
  name?: string;
};

export interface FileWriterPlugin {
  /** Saves bytes as a new file; never into one that is there already. */
  writeChunk(options: {
    filename: string;
    dataBase64: string;
    /** File under a per-type folder (Images / Videos / Audio / …). */
    categorize?: boolean;
    mimeType?: string;
  }): Promise<SavedDocument>;
  /** Goes on with a file `writeChunk` began, by the path that answered. */
  appendChunk(options: { path: string; dataBase64: string }): Promise<void>;
  /** Removes a file `writeChunk` began and that will not be finished. */
  discardChunks(options: { path: string }): Promise<void>;
  /**
   * Fetches the URL natively, so the bytes never cross the bridge. After a
   * broken connection it waits and goes on from the byte it reached. Rejects
   * with a {@link NativeDownloadErrorCode} as `code`.
   */
  downloadToDocuments(options: {
    url: string;
    filename: string;
    categorize?: boolean;
    mimeType?: string;
    /** Set to receive `downloadProgress` events for this download. */
    downloadId?: string;
    /** Sent as X-API-KEY when the node requires a key. */
    apiKey?: string;
    /** See {@link NativeDownloadOptions}. */
    nodeHasFile?: boolean;
    atLeastBytes?: number;
    tray?: DownloadTrayEntry;
  }): Promise<SavedDocument & { bytesWritten: number }>;
  /**
   * Ends the downloads with this tray entry and removes what they wrote.
   * `cancelled` is false when it came too late: the file is saved.
   */
  cancelDownload(options: {
    transferId: string;
  }): Promise<{ cancelled: boolean }>;
  /** Keeps the phone and the page awake, also off screen, for up to 60 s. */
  holdForDownload(options: { ms: number }): Promise<void>;
  /**
   * Android 8/9 only ask; later versions always answer granted. `canAsk`
   * false: refused for good, only Android's Settings can allow it now.
   */
  ensureStoragePermission(): Promise<{ granted: boolean; canAsk?: boolean }>;
  /** Android 8/9: where the storage permission stands (see FileWriter.java). */
  storagePermissionState(): Promise<{
    needed: boolean;
    state: 'granted' | 'prompt' | 'prompt-with-rationale' | 'denied';
  }>;
  /** Starts a download that `downloadHeld` told of, or drops it. */
  answerHeldDownload(options: { id: string; allowed: boolean }): Promise<void>;
  /** Document-start script for every frame loaded from now on. */
  installFrameScript(options: {
    script: string;
  }): Promise<{ installed: boolean }>;
  /** GET a URL natively and drop the body — used to kick QDN `?async=true`. */
  probeUrl(options: {
    url: string;
    apiKey?: string;
  }): Promise<{ status: number; ok: boolean }>;
  addListener(
    eventName: 'downloadProgress',
    listener: (event: DownloadProgressEvent) => void
  ): Promise<{ remove: () => Promise<void> }>;
  /** Cancel was tapped on a transfer's entry in the notification tray. */
  addListener(
    eventName: 'downloadCancelled',
    listener: (event: { transferId: string }) => void
  ): Promise<{ remove: () => Promise<void> }>;
  /** Android 8/9: a page's own download waits for the storage permission. */
  addListener(
    eventName: 'downloadHeld',
    listener: (event: { id: string }) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

export type DownloadProgressEvent = {
  downloadId: string;
  bytesWritten: number;
  /** 0 when the server did not say how big the file is. */
  totalBytes: number;
  /** The connection broke; it goes on by itself once there is one again. */
  waiting: boolean;
};

export type NativeDownloadErrorCode =
  | 'CANCELLED'
  /** No connection to the node for a day, or no answer from it at all. */
  | 'NO_CONNECTION'
  /** The node answered with an error. */
  | 'HTTP'
  /** The file on the node was another one each time it was asked for. */
  | 'FILE_CHANGED'
  | 'STORAGE';

/**
 * A download's entry in the notification tray. Native code draws it when the
 * page that started the download is gone, and finds the download by its id.
 */
export type DownloadTrayEntry = {
  transferId: string;
  savingTitle: string;
  savedTitle: string;
  failedTitle: string;
  cancelLabel: string;
};

const FileWriter = registerPlugin<FileWriterPlugin>('FileWriter');

function utf8ToBase64(text: string): string {
  return bytesToBase64(new TextEncoder().encode(text));
}

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = reader.result?.toString() ?? '';
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      resolve(base64 ?? '');
    };
    reader.onerror = () =>
      reject(reader.error ?? new Error('Failed to read blob'));
    reader.readAsDataURL(blob);
  });
}

export type NativeWriteOptions = {
  /** Sort into Images / Videos / Audio / Documents / Apps / Qortino AI. */
  categorize?: boolean;
  mimeType?: string;
  apiKey?: string;
};

export type NativeDownloadOptions = NativeWriteOptions & {
  /**
   * The node said that it has the whole file. Otherwise an error it answers
   * with ends a download that has not begun.
   */
  nodeHasFile?: boolean;
  /** The file is this big or bigger: anything less is a part of it so far. */
  atLeastBytes?: number;
  tray?: DownloadTrayEntry;
  /** Ends the download, which needs a {@link tray} entry for it. */
  signal?: AbortSignal;
};

export async function writeNativeDocumentFile(
  filename: string,
  contents: string,
  options: NativeWriteOptions = {}
): Promise<SavedDocument> {
  if (!Capacitor.isNativePlatform()) {
    throw new Error('Native file writer is only available on the mobile app.');
  }

  return FileWriter.writeChunk({
    filename,
    dataBase64: utf8ToBase64(contents),
    ...options,
  });
}

export async function writeNativeDocumentBlob(
  filename: string,
  blob: Blob,
  options: NativeWriteOptions = {}
): Promise<SavedDocument> {
  if (!Capacitor.isNativePlatform()) {
    throw new Error('Native file writer is only available on the mobile app.');
  }

  return FileWriter.writeChunk({
    filename,
    dataBase64: await blobToBase64(blob),
    mimeType: options.mimeType || blob.type || undefined,
    ...options,
  });
}

/**
 * Downloads straight to storage on the native side. Sending the bytes through
 * `writeChunk` instead costs a base64 encode, a bridge crossing and a decode
 * for every chunk, which dominates the save time for large attachments.
 */
export async function probeNativeUrl(
  url: string,
  apiKey?: string
): Promise<{ status: number; ok: boolean }> {
  if (!Capacitor.isNativePlatform()) {
    throw new Error('Native HTTP probe is only available on the mobile app.');
  }
  return FileWriter.probeUrl({
    url,
    ...(apiKey ? { apiKey } : {}),
  });
}

export async function downloadNativeDocument(
  filename: string,
  url: string,
  options: NativeDownloadOptions = {},
  onProgress?: (event: DownloadProgressEvent) => void
): Promise<SavedDocument & { bytesWritten: number }> {
  if (!Capacitor.isNativePlatform()) {
    throw new Error('Native file writer is only available on the mobile app.');
  }

  const downloadId = onProgress
    ? `dl-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    : undefined;
  const subscription = downloadId
    ? await FileWriter.addListener('downloadProgress', (event) => {
        if (event?.downloadId === downloadId) onProgress?.(event);
      })
    : null;

  const { signal, tray } = options;
  try {
    if (signal?.aborted) throw downloadCancelled();
    const download = FileWriter.downloadToDocuments({
      url,
      filename,
      categorize: options.categorize,
      mimeType: options.mimeType,
      ...(downloadId ? { downloadId } : {}),
      ...(options.apiKey ? { apiKey: options.apiKey } : {}),
      nodeHasFile: options.nodeHasFile === true,
      ...(options.atLeastBytes !== undefined
        ? { atLeastBytes: options.atLeastBytes }
        : {}),
      ...(tray ? { tray } : {}),
    });
    if (!signal || !tray) return await download;
    return await untilCancelled(download, tray.transferId, signal);
  } finally {
    await subscription?.remove();
  }
}

/**
 * A native download that `signal` ends by its entry in the tray. Whoever
 * cancels does not wait for a request that hangs to end.
 */
export async function untilCancelled<T>(
  download: Promise<T>,
  transferId: string,
  signal: AbortSignal
): Promise<T> {
  let onAbort: () => void = () => undefined;
  try {
    return await new Promise<T>((resolve, reject) => {
      onAbort = () =>
        void cancelNativeDownload(transferId).then((cancelled) => {
          if (cancelled) reject(downloadCancelled());
        });
      signal.addEventListener('abort', onAbort);
      download.then(resolve, reject);
    });
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

function downloadCancelled(): Error {
  const code: NativeDownloadErrorCode = 'CANCELLED';
  return Object.assign(new Error('The download was cancelled'), { code });
}

async function cancelNativeDownload(transferId: string): Promise<boolean> {
  try {
    return (await FileWriter.cancelDownload({ transferId })).cancelled;
  } catch (error) {
    console.warn('[FileWriter] could not cancel a download:', error);
    return true;
  }
}

/** See {@link FileWriterPlugin.holdForDownload}. */
export async function holdNativeForDownload(ms: number): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await FileWriter.holdForDownload({ ms });
  } catch {
    /* without it the wait only stops while the phone sleeps */
  }
}

/**
 * Calls back when Cancel is tapped on this transfer in the notification tray.
 * Returns how to stop listening.
 */
export function onNativeDownloadCancelled(
  transferId: string,
  listener: () => void
): () => void {
  if (!Capacitor.isNativePlatform()) return () => undefined;
  const subscription = FileWriter.addListener('downloadCancelled', (event) => {
    if (event?.transferId === transferId) listener();
  });
  return () => {
    void subscription.then((handle) => handle.remove()).catch(() => undefined);
  };
}

export async function writeNativeDocumentBytes(
  filename: string,
  bytes: Uint8Array,
  options: NativeWriteOptions = {}
): Promise<SavedDocument> {
  if (!Capacitor.isNativePlatform()) {
    throw new Error('Native file writer is only available on the mobile app.');
  }

  return FileWriter.writeChunk({
    filename,
    // FileReader encodes natively, about six times faster than building the
    // string here (18 ms vs 3 ms per 384 KB on a current phone).
    dataBase64: await blobToBase64(new Blob([bytes as BlobPart])),
    ...options,
  });
}

/** More of a file that {@link writeNativeDocumentBytes} began. */
export async function appendNativeDocumentBytes(
  path: string,
  bytes: Uint8Array
): Promise<void> {
  await FileWriter.appendChunk({
    path,
    dataBase64: await blobToBase64(new Blob([bytes as BlobPart])),
  });
}

/** Removes a file that {@link writeNativeDocumentBytes} began. */
export async function discardNativeDocument(path: string): Promise<void> {
  try {
    await FileWriter.discardChunks({ path });
  } catch (error) {
    console.warn('[FileWriter] could not remove an unfinished save:', error);
  }
}

export async function ensureNativeStoragePermission(): Promise<boolean> {
  return (await requestNativeStoragePermission()).granted;
}

/** Asks for the storage permission (Android 8/9); `canAsk` as above. */
export async function requestNativeStoragePermission(): Promise<{
  granted: boolean;
  canAsk: boolean;
}> {
  if (!Capacitor.isNativePlatform()) return { granted: true, canAsk: true };
  const { granted, canAsk } = await FileWriter.ensureStoragePermission();
  return { granted: granted === true, canAsk: canAsk !== false };
}

/** Whether a save needs to ask first (Android 8/9 without the permission). */
export async function nativeStoragePermissionState(): Promise<{
  needed: boolean;
  state: string;
}> {
  if (!Capacitor.isNativePlatform()) return { needed: false, state: 'granted' };
  try {
    const { needed, state } = await FileWriter.storagePermissionState();
    return { needed: needed === true, state: String(state) };
  } catch {
    // An older native side: ensureStoragePermission still asks.
    return { needed: true, state: 'prompt' };
  }
}

/**
 * Android 8/9: a download link in a Q-App or website is saved by native code
 * alone, which waits here for `mayStart` when GO may not write to Documents
 * yet. Returns how to stop listening.
 */
export function onNativeDownloadHeld(
  mayStart: () => Promise<boolean>
): () => void {
  if (!Capacitor.isNativePlatform()) return () => undefined;
  const subscription = FileWriter.addListener('downloadHeld', ({ id }) => {
    void mayStart()
      .catch(() => false)
      .then((allowed) => FileWriter.answerHeldDownload({ id, allowed }))
      .catch((error) => {
        console.warn('[FileWriter] could not answer a download:', error);
      });
  });
  return () => {
    void subscription.then((handle) => handle.remove()).catch(() => undefined);
  };
}

export async function installNativeFrameScript(
  script: string
): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  const { installed } = await FileWriter.installFrameScript({ script });
  return installed === true;
}
