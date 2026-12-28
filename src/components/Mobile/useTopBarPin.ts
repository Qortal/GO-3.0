import { useCallback, useMemo } from 'react';
import { useAtomValue } from 'jotai';
import { userInfoAtom } from '../../atoms/global';
import {
  getBookmarkKey,
  normalizeBookmarkPath,
} from '../Apps/AppBookmarks/bookmarkStorage';
import {
  isAppStartBookmark,
  type LauncherItem,
} from '../Apps/AppsLauncher/launcherItems';
import { useCountLauncherEdit } from '../Apps/AppsLauncher/launcherQdnSync';
import { extractComponents } from '../Chat/MessageDisplay';
import {
  isPinnedApp,
  isSamePinnedApp,
  pinnedAppOfTab,
  usePinnedAppsList,
  useTogglePinnedApp,
} from '../../hooks/usePinnedApps';
import { useGoLauncher } from './goLauncher/useGoLauncher';
import { isPrivateAppTab } from './privateAppTabIdentity';
import type { OpenTab } from './useOpenTabs';

export type TopBarPin = {
  pinned: boolean;
  /** The folder of the Apps window the app, or this page of it, is in. */
  folder: { id: string; name: string } | null;
  toggle: () => void;
};

/**
 * Where an app stands in a folder: as itself (a bookmark of its start page),
 * or else with the page on screen, bookmarked there.
 */
function placeInFolder(
  items: LauncherItem[],
  app: { name: string; service: string },
  url: string
) {
  const shown = url ? extractComponents(url) : null;
  const pageKey = shown
    ? getBookmarkKey({
        service: shown.service,
        appName: shown.name,
        identifier: shown.identifier,
        path: normalizeBookmarkPath(shown.path),
      })
    : '';
  let ofPage: { folder: TopBarPin['folder']; key: string } | null = null;
  for (const item of items) {
    if (item.type !== 'folder') continue;
    const folder = { id: item.folder.id, name: item.folder.name };
    for (const { bookmark, key } of item.children) {
      const held = { name: bookmark.appName, service: bookmark.service };
      if (!isSamePinnedApp(held, app)) continue;
      if (isAppStartBookmark(bookmark)) return { folder, key, isApp: true };
      if (!ofPage && getBookmarkKey(bookmark) === pageKey) {
        ofPage = { folder, key };
      }
    }
  }
  return ofPage ? { ...ofPage, isApp: false } : null;
}

/**
 * The link window's pin: it pins the Q-App or website on screen to the pinned
 * apps, or unpins it, and says which folder it is in. A private app pins as
 * its tab says; any other app as the address on screen names it, so a link
 * followed inside a tab pins the app it went to. Null when there is nothing to
 * pin (no tab, a GO page of its own).
 *
 * An app in a folder is unpinned as from the Apps window: it leaves the
 * folder too, or it would still stand there.
 *
 * Each pin or unpin counts as a change to the launcher, so the Pinned page
 * offers to save it to QDN for the account's other devices, as the desktop
 * Hub's Save button shows it unsaved.
 */
export function useTopBarPin(
  tab: OpenTab | null,
  url: string
): TopBarPin | null {
  const pinnedApps = usePinnedAppsList();
  const togglePinnedApp = useTogglePinnedApp();
  const { items, remove } = useGoLauncher();
  const address: string = useAtomValue(userInfoAtom)?.address || '';
  const countEdit = useCountLauncherEdit(address || null);
  const candidate = useMemo(() => {
    if (!tab) return null;
    if (isPrivateAppTab(tab)) return pinnedAppOfTab(tab);
    const shown = url ? extractComponents(url) : null;
    return pinnedAppOfTab(
      shown ? { ...tab, service: shown.service, name: shown.name } : tab
    );
  }, [tab, url]);
  const place = useMemo(
    () =>
      candidate && !candidate.isPrivate
        ? placeInFolder(
            items,
            { name: candidate.name, service: candidate.service },
            url
          )
        : null,
    [candidate, items, url]
  );
  const pinned = isPinnedApp(pinnedApps, candidate) || !!place?.isApp;
  const toggle = useCallback(() => {
    // It counts the change itself.
    if (place?.isApp && remove(place.key)) return;
    togglePinnedApp(candidate);
    countEdit();
  }, [candidate, countEdit, place, remove, togglePinnedApp]);
  const folder = place?.folder ?? null;
  return useMemo(
    () => (candidate ? { folder, pinned, toggle } : null),
    [candidate, folder, pinned, toggle]
  );
}
