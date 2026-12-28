import { atom } from 'jotai';
import type { PrivateAppTarget } from '../../Apps/privateAppMetadata';

/**
 * Where the top bar takes the Apps window's small buttons (see
 * AppsTopBarActions): the place its search field leaves free there, or the
 * one after it in landscape. Null while the bar is not on screen.
 */
export const appsTopBarSlotAtom = atom(null as HTMLElement | null);

/** The sheet with what QDN holds of the pinned apps, folders and bookmarks. */
export const layoutSheetOpenAtom = atom(false);

/**
 * Counts the restores from that sheet, as each starts: the pinned apps
 * measure their tiles then, so they glide to where the restore puts them.
 */
export const layoutRestoresStartedAtom = atom(0);

/**
 * A private app to publish a new version of, asked for outside the private
 * apps window: that opens with it.
 */
export const privateAppToUpdateAtom = atom(null as PrivateAppTarget | null);
