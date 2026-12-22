import { registerPlugin } from '@capacitor/core';
import type { QappPressFrameConfig } from '../components/Apps/QAppLongPressMenu/qappPressFrame';

/** A long press in a Q-App or website, as native passes it on. */
export type QappPressEvent = {
  /** What GO's page asks native about for this menu. */
  menuId: string;
  /** The frame's origin, as the WebView names it. */
  origin: string;
  mainFrame: boolean;
  /** Where the finger was, in GO's page's CSS pixels. */
  x: number;
  y: number;
  /** The frame's report (JSON): checked by readPressReport. */
  report: string;
};

export type QappSaved = {
  path: string;
  uri: string;
  /** The name it was saved under. */
  name: string;
  /** "Documents/Qortal Go/Images". */
  folder: string;
  mimeType: string;
  bytesWritten: number;
};

export type QappSaveProgress = {
  saveId: string;
  bytes: number;
  /** 0 when the size isn't known. */
  total: number;
  /**
   * "sound": a video's sound being taken out of it, once the video came;
   * bytes of total are how far through the video. Else the download.
   */
  step?: 'sound';
};

export interface QappPressPlugin {
  /** Runs the frame script in every frame loaded from now on. */
  install(options: {
    source: string;
    config: QappPressFrameConfig;
  }): Promise<{ installed: boolean }>;
  /** Saves a file the menu was opened on, to Documents/Qortal Go/<type>. */
  save(options: {
    menuId: string;
    url: string;
    fileName: string;
    saveId?: string;
  }): Promise<QappSaved>;
  /**
   * Saves a video's sound as M4A: AAC as it is, other sound converted to
   * AAC. Rejects with code "no-sound" for a video without sound.
   */
  saveSoundM4a(options: {
    menuId: string;
    url: string;
    fileName: string;
    saveId?: string;
  }): Promise<QappSaved>;
  /**
   * The pressed video's current frame as a PNG: saved to
   * Documents/Qortal Go/Images, or its bytes for the clipboard.
   */
  videoFrame(options: {
    menuId: string;
    save: true;
    fileName: string;
    saveId?: string;
  }): Promise<QappSaved>;
  videoFrame(options: {
    menuId: string;
    save: false;
  }): Promise<{ base64: string; mimeType: string }>;
  /** A picture's bytes, for Copy picture. */
  read(options: {
    menuId: string;
    url: string;
  }): Promise<{ base64: string; mimeType: string }>;
  addListener(
    eventName: 'press',
    listener: (event: QappPressEvent) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    eventName: 'saveProgress',
    listener: (event: QappSaveProgress) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

export const QappPress = registerPlugin<QappPressPlugin>('QappPress');
