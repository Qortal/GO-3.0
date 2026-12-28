import { atom } from 'jotai';

/**
 * The Apps window has its search bar at the bottom of the screen now (see
 * AppsBottomSearch), so the top bar leaves its own out: the window's small
 * buttons are there instead.
 */
export const appsBottomSearchShownAtom = atom(false);
