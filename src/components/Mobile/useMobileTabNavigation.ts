import { useEffect, useRef } from 'react';
import { useAtomValue } from 'jotai';
import {
  executeEvent,
  subscribeToEvent,
  unsubscribeFromEvent,
} from '../../utils/events';
import {
  filterAppTabsForMobile,
  isQChatOpenTab,
  openMobileChatPanel,
} from '../../utils/openQChatTab';
import type { OpenTab } from './useOpenTabs';
import { captureVisibleTabSnapshot } from './tabsHome/TabSnapshotScheduler';
import {
  isNewTabWindowAtom,
  qortinoAgentOpenAtom,
  qortinoAgentParkedAtom,
} from '../../atoms/global';
import {
  closeQortinoAgentSheet,
  restoreQortinoAgentSheet,
} from '../../qortinoAgent/qortinoSheetNav';
import {
  DEFAULT_MOBILE_TAB_ORDER,
  type MobileSectionKey,
  type MobileTabKey,
} from './mobileTabOrder';

export type { MobileSectionKey, MobileTabKey };

/**
 * The buttons' default order, left to right. The user can rearrange them
 * (mobileTabOrderAtom); read that for what is on screen.
 */
export const MOBILE_TAB_ORDER: readonly MobileTabKey[] =
  DEFAULT_MOBILE_TAB_ORDER;

/** The phone section a desktopViewMode belongs to, if any. */
const mobileTabForViewMode = (desktopViewMode: string): MobileTabKey | null =>
  desktopViewMode === 'home'
    ? 'home'
    : desktopViewMode === 'chat'
      ? 'chat'
      : desktopViewMode === 'apps' || desktopViewMode === 'dev'
        ? 'apps'
        : null;

/** The phone section a desktopViewMode shows (the widgets screen too). */
export const mobileSectionForViewMode = (
  desktopViewMode: string
): MobileSectionKey | null =>
  desktopViewMode === 'widgets'
    ? 'widgets'
    : mobileTabForViewMode(desktopViewMode);

/**
 * Counts moves between sections, from any caller (the tab buttons, the
 * sideways swipe): an Apps window still waiting for its card's picture opens
 * only if no move came meanwhile, or it would pull the user back.
 */
let sectionMoves = 0;

/**
 * Going to Home, Apps or Chat on a phone, as the round tab buttons do it
 * (Apps brings back the last app or the library, Chat resumes the open
 * conversation, Home settles the Qortino sheet). Shared by the buttons and
 * the sideways swipe between sections, so both land in the same place.
 */
export function useMobileTabNavigation(
  desktopViewMode: string,
  setDesktopViewMode: (mode: string) => void
): { active: MobileTabKey | null; go: (tab: MobileTabKey) => void } {
  // null on the widgets screen, which has no button. Every go() below
  // switches desktopViewMode in the same render, so the section follows from
  // it; kept as state it lagged one commit in every other user of this hook
  // (Group, the bar) and cost each of them a second render per switch.
  const active = mobileTabForViewMode(desktopViewMode);
  const isNewTabWindow = useAtomValue(isNewTabWindowAtom);
  const qortinoOpen = useAtomValue(qortinoAgentOpenAtom);
  const qortinoParked = useAtomValue(qortinoAgentParkedAtom);
  // The open tabs as AppsDesktop last broadcast them (as useOpenTabs reads
  // them). Only go() needs them, at the tap: kept in refs, so Group and the
  // bar do not render for each broadcast, one of them 100 ms after a Q-App
  // opens, while it loads.
  const openTabsRef = useRef<{ tabs: OpenTab[]; selectedTab: OpenTab | null }>({
    tabs: [],
    selectedTab: null,
  });
  // Remember the last real app the user viewed so a later Apps tap can return
  // to it after the Explore/library window has been shown.
  const lastAppTabRef = useRef<OpenTab | null>(null);
  // The Apps window is on its way (its card's picture being taken).
  const openingWindowRef = useRef(false);
  // The section on screen as last rendered, read when that picture is done.
  const viewModeRef = useRef(desktopViewMode);
  viewModeRef.current = desktopViewMode;

  useEffect(() => {
    const onTabs = (e: CustomEvent) => {
      const data = e.detail?.data;
      if (!data) return;
      const tabs: OpenTab[] = Array.isArray(data.tabs) ? data.tabs : [];
      const selectedTab: OpenTab | null = data.selectedTab ?? null;
      openTabsRef.current = { tabs, selectedTab };
      if (selectedTab && !isQChatOpenTab(selectedTab)) {
        lastAppTabRef.current = selectedTab;
      }
    };
    subscribeToEvent('setTabsToNav', onTabs);
    return () => unsubscribeFromEvent('setTabsToNav', onTabs);
  }, []);

  const go = (tab: MobileTabKey) => {
    // A second Apps tap while the window waits for its picture is no move.
    if (tab !== 'apps' || !openingWindowRef.current) sectionMoves += 1;
    switch (tab) {
      case 'home':
        // Qortino loop: parked after Q-App → restore sheet; sheet open on home → dismiss.
        if (qortinoParked) {
          restoreQortinoAgentSheet();
          setDesktopViewMode('home');
          executeEvent('open-home-mode', {});
          break;
        }
        if (qortinoOpen) {
          closeQortinoAgentSheet();
          setDesktopViewMode('home');
          executeEvent('open-home-mode', {});
          break;
        }
        setDesktopViewMode('home');
        executeEvent('open-home-mode', {});
        break;
      case 'apps': {
        // Cycle behaviour:
        //  - arriving from another section: show the last-used app (or the
        //    Explore/library window if nothing is open yet);
        //  - already on an app: tap opens the Explore/library window;
        //  - already on the library: tap returns to the most-recent app.
        const { tabs, selectedTab } = openTabsRef.current;
        const appTabs = filterAppTabsForMobile(tabs);
        const hasOpenApp =
          appTabs.length > 0 ||
          Boolean(selectedTab && !isQChatOpenTab(selectedTab));
        const alreadyOnApps =
          active === 'apps' ||
          desktopViewMode === 'apps' ||
          desktopViewMode === 'dev';

        if (!alreadyOnApps) {
          // Restore the last-used app (AppsDesktop keeps its selected tab),
          // falling back to the library when there's nothing open.
          setDesktopViewMode('apps');
          if (!hasOpenApp) {
            executeEvent('newTabWindow', {});
          }
          break;
        }

        // After a restart the library shows without having been opened: none
        // of the tabs is picked yet.
        if (isNewTabWindow || !selectedTab) {
          // Showing the library → go back to the most-recently opened app.
          const recentApp =
            (lastAppTabRef.current &&
              appTabs.find(
                (tab) => tab.tabId === lastAppTabRef.current?.tabId
              )) ||
            appTabs[appTabs.length - 1] ||
            null;
          if (recentApp) {
            executeEvent('setSelectedTab', { data: recentApp });
          } else {
            executeEvent('newTabWindow', {});
          }
        } else if (!openingWindowRef.current) {
          // Showing an app → open the Explore/library window. GO: a picture
          // of the page first (160 ms at most), for its card in the
          // window's Open tabs, which covers it.
          openingWindowRef.current = true;
          const move = sectionMoves;
          const viewModeAtTap = desktopViewMode;
          const tabAtTap = selectedTab?.tabId;
          void captureVisibleTabSnapshot(160).finally(() => {
            openingWindowRef.current = false;
            // Meanwhile the user went to another section (a button, a
            // swipe, Back) or another app came up: stay there.
            const tabNow = openTabsRef.current.selectedTab?.tabId;
            if (
              move !== sectionMoves ||
              viewModeRef.current !== viewModeAtTap ||
              (tabAtTap && tabNow && tabNow !== tabAtTap)
            ) {
              return;
            }
            executeEvent('newTabWindow', {});
          });
        }
        setDesktopViewMode('apps');
        break;
      }
      case 'chat': {
        // Cycle behaviour (handled in Group.tsx via 'mobile-chat-tab'):
        //  - first entry after launch: the Groups/PM list, never a conversation;
        //  - arriving from another section: resume the conversation left open;
        //  - already on Chat: toggle between that conversation and its list.
        const reEntry = active === 'chat' || desktopViewMode === 'chat';
        setDesktopViewMode('chat');
        openMobileChatPanel();
        executeEvent('mobile-chat-tab', { data: { reEntry } });
        break;
      }
    }
  };

  return { active, go };
}
