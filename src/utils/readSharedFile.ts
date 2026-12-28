import { Capacitor } from '@capacitor/core';
import { ShareReceiver, type SharedMediaItem } from '../plugins/ShareReceiver';
import { createNamedFile } from './namedFile';

/**
 * A file another app handed to GO, read into the page; null when it can't be
 * read or is empty. The copy the native side made is deleted either way.
 */
export async function readSharedFile(
  item: SharedMediaItem
): Promise<File | null> {
  try {
    const res = await fetch(Capacitor.convertFileSrc(item.path));
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.size) return null;
    const type =
      (typeof item.mimeType === 'string' && item.mimeType) ||
      blob.type ||
      'application/octet-stream';
    return createNamedFile([blob], item.name || 'shared-file', { type });
  } catch {
    return null;
  } finally {
    void ShareReceiver.consumeSharedFile(item.path);
  }
}
