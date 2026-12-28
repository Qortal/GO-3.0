import { atom, type useStore } from 'jotai';
import { executeEvent } from '../../../utils/events';
import { captureVisibleTabSnapshot } from './TabSnapshotScheduler';

/** How long the Apps window may take to come up with the folder. */
export const FOLDER_TO_OPEN_MS = 5_000;

/**
 * A folder asked for from outside the Apps window (its name in the link
 * window). The pinned apps open it once they are on screen.
 */
export const folderToOpenAtom = atom(null as { id: string; at: number } | null);

/**
 * Goes from an app to the Apps window, with this folder open there. As from
 * the Apps button, a picture of the page is taken first (160 ms at most), for
 * its card among the open tabs.
 */
export async function openFolderInAppsWindow(
  store: ReturnType<typeof useStore>,
  id: string
) {
  await captureVisibleTabSnapshot(160).catch(() => undefined);
  store.set(folderToOpenAtom, { id, at: Date.now() });
  executeEvent('newTabWindow', {});
}
