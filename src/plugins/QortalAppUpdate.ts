import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { DownloadTrayEntry } from './FileWriter';

export type AppUpdateDownloadProgress = {
  /** Bytes written so far. */
  bytes: number;
  /** -1 when the node does not report a content length. */
  percent: number;
  /** 0 when unknown. */
  total: number;
  /** The connection broke; it goes on by itself once there is one again. */
  waiting: boolean;
};

export interface QortalAppUpdatePlugin {
  addListener(
    eventName: 'downloadProgress',
    listener: (progress: AppUpdateDownloadProgress) => void
  ): Promise<PluginListenerHandle>;
  canInstall(): Promise<{ allowed: boolean }>;
  /**
   * Goes on where an earlier download of the same build stopped. Rejects with
   * a code (AppUpdatePolicy.java). FileWriter's `cancelDownload` ends it.
   */
  download(options: {
    /** The build's QDN identifier: what is there of it is kept under that. */
    build: string;
    url: string;
    /** Sent as X-API-KEY, only to the node's own origin (native HTTP). */
    apiKey?: string;
    /** As for a document (NativeDownloadOptions in FileWriter.ts). */
    nodeHasFile: boolean;
    atLeastBytes?: number;
    tray: DownloadTrayEntry;
  }): Promise<{ bytes: number; path: string }>;
  /**
   * What is there of a build: `path` once it is complete, and whether an
   * update is on its way. The files of other builds are removed, with an empty
   * `build` all of them.
   */
  downloaded(options: {
    build: string;
  }): Promise<{ path?: string; running: boolean }>;
  install(options: { path: string }): Promise<void>;
  requestInstallPermission(): Promise<void>;
}

export const QortalAppUpdate =
  registerPlugin<QortalAppUpdatePlugin>('QortalAppUpdate');
