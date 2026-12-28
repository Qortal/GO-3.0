import {
  createRef,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { flushSync } from 'react-dom';

import type { ReactNode } from 'react';
import {
  closestCenter,
  DndContext,
  DragEndEvent,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  horizontalListSortingStrategy,
  SortableContext,
} from '@dnd-kit/sortable';
import { AppsHomeDesktop } from './AppsHomeDesktop';
import { AppsDevModeHome } from './AppsDevModeHome';
import { Spacer } from '../../common/Spacer';
import { getBaseApiReact } from '../../App';
import { AppInfo } from './AppInfo';
import { AppInfoFromLink } from './AppPage/AppInfoFromLink';
import { normalizeAppService } from './AppPage/appPageIds';
import {
  executeEvent,
  subscribeToEvent,
  unsubscribeFromEvent,
} from '../../utils/events';
import { clearSessionPermissionsByTabId } from '../../qortal/qortal-requests';
import {
  APPS_HORIZONTAL_TAB_HEIGHT_PX,
  AppsHorizontalTabAddButton,
  AppsHorizontalTabBar,
  AppsHorizontalTabScroller,
  AppsParent,
} from './Apps-styles';
import { mobileAppsShellSx } from '../Mobile/mobileLayout';
import AppViewerContainer from './AppViewerContainer';
import TabComponent from './TabComponent';
import ShortUniqueId from 'short-unique-id';
import { AppPublish } from './AppPublish';
import {
  RatingsCacheInitializer,
  useAppRatings,
} from '../../hooks/useAppRatings';
import { PendingVotesWatcher } from './AppPage/PendingVotesWatcher';
import { AppsLibraryDesktop } from './AppsLibraryDesktop';
import { AppsCategoryDesktop } from './AppsCategoryDesktop';
import {
  invalidateAppNodeStatuses,
  resetAppNodeStatuses,
  watchAppNodeStatus,
} from './appNodeStatus';
import {
  afterPublicNodeOpen,
  beforePublicNodeOpen,
} from '../../publicNode/publicNodeWatch';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import { CustomizedSnackbars } from '../Snackbar/Snackbar';
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import {
  navigationControllerAtom,
  isNewTabWindowAtom,
  rawWalletAtom,
  userInfoAtom,
} from '../../atoms/global';
import {
  publishEditTargetAtom,
  availableQappsAtom,
  appOpenCountsAtom,
} from '../../atoms/appsAtoms';
import {
  incrementAppOpenCount,
  loadAppOpenCounts,
  saveAppOpenCounts,
} from '../Mobile/mobileAppOpenCounts';
import {
  loadMobileOpenTabsSession,
  saveMobileOpenTabsSession,
  serializeTabForSession,
  type PersistedOpenTab,
} from '../Mobile/mobileOpenTabsSession';
import {
  getPrivateAppIdentity,
  restoredPrivateTabToReplace,
} from '../Mobile/privateAppTabIdentity';
import { devZipTabToReplace, isDevZipTab } from '../Mobile/devMode/devModeApp';
import { useHandlePrivateApps } from '../../hooks/useHandlePrivateApps';
import { useNodeUrl } from '../../hooks/useNodeUrl';
import {
  privateAppIdFromUrl,
  retainPrivateAppsOnDevice,
} from '../../plugins/PrivateQappHost';
import { useAtom, useAtomValue, useSetAtom, useStore } from 'jotai';
import {
  mobileQappFrameShowingAtom,
  qappTabOnScreenAtom,
  qappFullScreenTabAtom,
} from '../Mobile/mobileQappFrame';
import { GO_TAB_BAR_SPACE } from '../Mobile/mobileBarHeights';
import {
  SECTION_ATTR,
  SECTION_SURFACE_TOUCH_ACTION,
} from '../Mobile/sectionSwipe/sectionSwipe';
import { useTranslation } from 'react-i18next';
import {
  TIME_MINUTES_2_IN_MILLISECONDS,
  TIME_MINUTES_20_IN_MILLISECONDS,
} from '../../constants/constants';
import { appChromeOffsetPx } from '../Desktop/CustomTitleBar';
import { extractComponents } from '../Chat/MessageDisplay';
import { isQappTabTargetSafe } from '../../utils/qappPath';
import { currentAccountAddress } from '../../utils/currentAccountAddress';
import { BACK_PRIORITY, useAndroidBack } from '../../utils/androidBack';
import { QORTAL_PROTOCOL } from '../../constants/constants';
import { QCHAT_INTERNAL_TAB_ID } from '../../utils/openQChatTab';
import {
  dialogActionsSx,
  dialogContentSx,
  dialogContentTextSx,
  dialogTitleSx,
  getDialogDangerButtonSx,
  getDialogPaperSx,
  getDialogSecondaryButtonSx,
} from '../App/dialogSurface';
import { namesOwnResources } from './libraryResources';
import { pickNextTabFromMru, tabsLeftByCloseAll } from './tabSelection';
import { forgetQappBack } from './qappBack';
import { useQappAndroidBack } from './useQappAndroidBack';

const uid = new ShortUniqueId({ length: 8 });
/**
 * Upper bound on simultaneously open app tabs. Visited tabs stay mounted
 * (hidden) so each one holds a live iframe; keep this bounded on mobile.
 */
const MAX_OPEN_APP_TABS = 30;
const MIN_LIBRARY_APPS_BEFORE_SLOW_POLL = 10;
/** Bounded MRU stack (tab ids only) for "last visited" after closing the active tab */
const MAX_TAB_MRU_DEPTH = 64;

/**
 * The handlers that open or pick a tab mark it opened (it may load) and put
 * it in the viewers' order in their own render, so its viewer mounts with
 * the tap instead of one render later from the effects below. Both return
 * `prev` when there is nothing to add.
 */
const withActivatedTab = (prev: Set<string>, id?: string | null) =>
  !id || prev.has(id) ? prev : new Set(prev).add(id);
const withViewerTab = (prev: string[], id?: string | null) =>
  !id || prev.includes(id) ? prev : [...prev, id];

/** The viewers' order for `tabs`: kept as it was, new tabs at the end. */
function viewerOrderFor(tabs: { tabId?: string }[], prev: string[]): string[] {
  const nextIds = tabs
    .map((tab) => tab?.tabId)
    .filter((tabId): tabId is string => !!tabId);
  const nextIdSet = new Set(nextIds);
  const kept = prev.filter((tabId) => nextIdSet.has(tabId));
  const keptSet = new Set(kept);
  const appended = nextIds.filter((tabId) => !keptSet.has(tabId));
  const next = [...kept, ...appended];
  return next.length === prev.length &&
    next.every((tabId, index) => tabId === prev[index])
    ? prev
    : next;
}

/**
 * The saved tabs, and after them the ones opened before they were read (by a
 * link or a tapped alert). An app that was to open on its open tab takes the
 * place of its saved tab, or each such start would add one more.
 */
function joinSavedTabs(savedTabs: PersistedOpenTab[], openTabs: any[]) {
  const saved = [...savedTabs];
  openTabs.forEach((open) => {
    if (!open?.navigateIfAlreadyOpen) return;
    const index = saved.findIndex(
      (tab) =>
        tab.service === open.service &&
        tab.name?.toLowerCase() === open.name?.toLowerCase() &&
        tab.identifier === open.identifier
    );
    if (index !== -1) saved.splice(index, 1);
  });
  return [...saved.slice(0, MAX_OPEN_APP_TABS - openTabs.length), ...openTabs];
}

/** Prefer the tab that was to the right of the closed tab; if closed tab was last, use the new last tab */
function positionalTabAfterClose(
  remainingTabs: { tabId: string }[],
  removedTabId: string,
  tabsBeforeRemove: { tabId: string }[]
): { tabId: string } | null {
  if (!remainingTabs.length) return null;
  const removedIndex = tabsBeforeRemove.findIndex(
    (tab) => tab?.tabId === removedTabId
  );
  if (removedIndex === -1) {
    return remainingTabs[remainingTabs.length - 1] ?? remainingTabs[0] ?? null;
  }
  if (removedIndex < remainingTabs.length) {
    return remainingTabs[removedIndex] ?? null;
  }
  return remainingTabs[removedIndex - 1] ?? null;
}
const SIDEBAR_CHROME_TRANSITION = '200ms cubic-bezier(0.2, 0, 0, 1)';
/** Match `AppsHorizontalTabButton` ideal width for strip width math */
const TAB_STRIP_IDEAL_TAB_PX = 180;
const TAB_STRIP_INNER_GAP_PX = 2;

const restrictTabsToHorizontalAxis = ({ transform }) => ({
  ...transform,
  y: 0,
});

const restrictTabsToStrip = ({
  activeNodeRect,
  containerNodeRect,
  transform,
}) => {
  if (!activeNodeRect || !containerNodeRect) {
    return {
      ...transform,
      y: 0,
    };
  }

  const minX = containerNodeRect.left - activeNodeRect.left;
  const maxX = containerNodeRect.right - activeNodeRect.right;

  return {
    ...transform,
    x: Math.min(Math.max(transform.x, minX), maxX),
    y: 0,
  };
};

function normalizeQortalInput(value: string) {
  const trimmed = (value || '').trim();
  if (!trimmed) return '';
  if (/^qortal:\/\//i.test(trimmed)) return trimmed;
  return `${QORTAL_PROTOCOL}${trimmed}`;
}

/** Local dev / preview iframe tab (not a published Q-App); has no `service` (Q-Chat uses INTERNAL). */
function isLocalDevTab(tab: { service?: string } | null | undefined) {
  return !!tab && !tab.service;
}

const DEV_MODE_SIDEBAR_SAFE_INSET_PX = 88;

export type InternalTabVisibilityArgs = {
  isVisible: boolean;
  tab: any;
};

export type RenderInternalTabArgs = {
  hide: boolean;
  isSelected: boolean;
  tab: any;
};

type AppsDesktopProps = {
  mode: string;
  setMode: (mode: string) => void;
  devMode: string;
  setDevMode: (mode: string) => void;
  desktopViewMode: string;
  setDesktopViewMode: (mode: string) => void;
  onInternalTabVisibilityChange?: (args: InternalTabVisibilityArgs) => void;
  renderInternalTab?: (args: RenderInternalTabArgs) => ReactNode;
  show: boolean;
};

const AppsDesktopInner = ({
  mode,
  setMode,
  devMode,
  setDevMode,
  desktopViewMode,
  setDesktopViewMode,
  onInternalTabVisibilityChange,
  renderInternalTab,
  show,
}: AppsDesktopProps) => {
  const theme = useTheme();
  // On mobile the open-tabs strip is redundant: the Apps window shows the
  // open tabs instead, so we hide the horizontal strip entirely.
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));
  // The event handlers below are subscribed again only when `tabs` changes,
  // so they read these from refs, never from their own (stale) render.
  const isMobileRef = useRef(isMobile);
  const desktopViewModeRef = useRef(desktopViewMode);
  useLayoutEffect(() => {
    isMobileRef.current = isMobile;
    desktopViewModeRef.current = desktopViewMode;
  });
  // Read when a tab is duplicated only: subscribing re-rendered the whole
  // Apps screen each time any open Q-App reported a navigation.
  const store = useStore();
  const userInfo = useAtomValue(userInfoAtom);
  const publishEditTarget = useAtomValue(publishEditTargetAtom);
  const setPublishEditTarget = useSetAtom(publishEditTargetAtom);
  const setAvailableQappsAtom = useSetAtom(availableQappsAtom);
  const setAppOpenCounts = useSetAtom(appOpenCountsAtom);
  const isRestoringSessionRef = useRef(false);
  const saveSessionTimeoutRef = useRef<number | null>(null);
  const myName = userInfo?.name;
  // The open wallet names the account from the first render on. The node's
  // account info can come much later, or be the last signed-in account's.
  const rawWallet = useAtomValue(rawWalletAtom);
  const myAddress = currentAccountAddress(
    userInfo?.address,
    rawWallet?.address0,
    true
  );
  // The account the open tabs belong to, once its saved list is on screen:
  // only that account's list is written.
  const [tabsAddress, setTabsAddress] = useState<string | null>(null);
  const [availableQapps, setAvailableQapps] = useState([]);
  const availableQappsCountRef = useRef(0);
  const availableQappsRef = useRef([]);
  availableQappsRef.current = availableQapps;

  useEffect(() => {
    setAvailableQappsAtom(availableQapps);
  }, [availableQapps, setAvailableQappsAtom]);

  const recordMobileAppOpen = useCallback(
    (tab: Record<string, unknown> | null | undefined) => {
      if (!isMobile || !myAddress || isRestoringSessionRef.current || !tab)
        return;
      if (isDevZipTab(tab)) return;
      setAppOpenCounts((prev) => {
        const next = incrementAppOpenCount(prev, tab);
        void saveAppOpenCounts(myAddress, next);
        return next;
      });
    },
    [isMobile, myAddress, setAppOpenCounts]
  );

  const [selectedAppInfo, setSelectedAppInfo] = useState(null);
  // An app's page from a link, for an app the library doesn't list (yet): its
  // listing is asked of the node first (AppInfoFromLink).
  const [appInfoFromLink, setAppInfoFromLink] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState(null);
  const [tabs, setTabs] = useState([]);
  const [viewerTabOrder, setViewerTabOrder] = useState<string[]>([]);
  const [selectedTab, setSelectedTab] = useState(null);
  // Tab iframes only mount after the user has opened them once. Restored
  // session tabs stay in the tab list without kicking off /render or qortal
  // requests until selected.
  const [activatedTabIds, setActivatedTabIds] = useState<Set<string>>(
    () => new Set()
  );
  const { openApp: openPrivateApp } = useHandlePrivateApps();
  const openPrivateAppRef = useRef(openPrivateApp);
  openPrivateAppRef.current = openPrivateApp;
  const [isNewTabWindow, setIsNewTabWindow] = useAtom(isNewTabWindowAtom);
  const [categories, setCategories] = useState([]);
  const iframeRefs = useRef({});
  const tabsTokenRef = useRef(0);
  const { refreshRatings } = useAppRatings();
  const [showCloseTabDialog, setShowCloseTabDialog] = useState(false);
  const [pendingTabToRemove, setPendingTabToRemove] = useState(null);
  const [openSnack, setOpenSnack] = useState(false);
  const [infoSnack, setInfoSnack] = useState<{
    message: string;
    type: 'warning' | 'error' | 'success' | 'info';
  } | null>(null);
  const [sidebarOffsetPx, setSidebarOffsetPx] = useState(0);
  const [isAddTabFocused, setIsAddTabFocused] = useState(false);
  const [isAddTabWaitingForPointerMove, setIsAddTabWaitingForPointerMove] =
    useState(false);
  const addTabPointerOriginRef = useRef<{ x: number; y: number } | null>(null);
  const latestPointerPositionRef = useRef<{ x: number; y: number } | null>(
    null
  );
  const [pendingVisualTabActivationId, setPendingVisualTabActivationId] =
    useState<string | null>(null);
  const [delayedVisualActiveTabId, setDelayedVisualActiveTabId] = useState<
    string | null
  >(null);
  const [enteringTabIds, setEnteringTabIds] = useState<string[]>([]);
  const [tabStripCompresses, setTabStripCompresses] = useState(false);
  const tabScrollerRef = useRef<HTMLDivElement | null>(null);
  const tabAddButtonRef = useRef<HTMLButtonElement | null>(null);
  const [librarySearchRequest, setLibrarySearchRequest] = useState<{
    nonce: number;
    query: string;
  }>({ nonce: 0, query: '' });
  const tabsToNavTimeoutRef = useRef<number | null>(null);
  const tabActivationTimeoutRef = useRef<number | null>(null);
  const tabEntryCleanupTimeoutRef = useRef<number | null>(null);
  const recentTabIdsRef = useRef<string[]>([]);
  const tabPointerUnlockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  const tabInteractionLockedRef = useRef(false);
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8,
      },
    })
  );
  const { t } = useTranslation(['auth', 'core', 'group', 'question']);

  useEffect(() => {
    if (!isMobile || !myAddress) return;
    void loadAppOpenCounts(myAddress).then((counts) =>
      setAppOpenCounts(counts)
    );
  }, [isMobile, myAddress, setAppOpenCounts]);

  useEffect(() => {
    if (!myAddress || tabsAddress === myAddress) return;
    if (tabsAddress) {
      // The tabs on screen are another account's; that one keeps its list.
      setTabs([]);
      setViewerTabOrder([]);
      setSelectedTab(null);
      setActivatedTabIds(new Set());
      setMode('home');
      setTabsAddress(null);
      return;
    }
    // A wide window neither restores nor saves; the saved tabs join those
    // open there once it turns narrow.
    if (!isMobile) return;

    let cancelled = false;
    isRestoringSessionRef.current = true;

    void loadMobileOpenTabsSession(myAddress).then((session) => {
      if (cancelled) return;

      if (session?.tabs.length) {
        const restoredTabs = session.tabs.slice(0, MAX_OPEN_APP_TABS);
        const tabIds = new Set(restoredTabs.map((tab) => tab.tabId));
        const restoredOrder = session.viewerTabOrder.filter((tabId) =>
          tabIds.has(tabId)
        );
        const order =
          restoredOrder.length > 0
            ? restoredOrder
            : restoredTabs.map((tab) => tab.tabId);
        // A restored tab has its old id, but not what its app was allowed for
        // that session: signing out ended it.
        tabIds.forEach((tabId) => clearSessionPermissionsByTabId(tabId));
        // A tab opened before this (by a link) stays, and stays on screen.
        setTabs((open) => joinSavedTabs(restoredTabs, open));
        setViewerTabOrder((open) => [...order, ...open]);
        setIsNewTabWindow(false);
      }

      isRestoringSessionRef.current = false;
      setTabsAddress(myAddress);
    });

    return () => {
      cancelled = true;
      isRestoringSessionRef.current = false;
    };
  }, [isMobile, myAddress, setIsNewTabWindow, setMode, tabsAddress]);

  // Catch-all for the paths that pick a tab without marking it opened (a
  // closed tab's neighbour, restore). Checked against what was rendered
  // first: a same-value update right after a commit still costs a render.
  useEffect(() => {
    const tabId = selectedTab?.tabId;
    if (!tabId || activatedTabIds.has(tabId)) return;
    setActivatedTabIds((prev) => withActivatedTab(prev, tabId));
  }, [activatedTabIds, selectedTab?.tabId]);

  useEffect(() => {
    if (!isMobile || !myAddress || tabsAddress !== myAddress) return;

    if (saveSessionTimeoutRef.current !== null) {
      window.clearTimeout(saveSessionTimeoutRef.current);
    }

    saveSessionTimeoutRef.current = window.setTimeout(() => {
      const serializedTabs = tabs
        .map((tab) => serializeTabForSession(tab))
        .filter(Boolean) as PersistedOpenTab[];

      void saveMobileOpenTabsSession(myAddress, {
        tabs: serializedTabs,
        selectedTabId: selectedTab?.tabId ?? null,
        viewerTabOrder,
        desktopViewMode: desktopViewMode === 'apps' ? 'apps' : 'home',
        appsMode: mode,
      });
    }, 400);

    return () => {
      if (saveSessionTimeoutRef.current !== null) {
        window.clearTimeout(saveSessionTimeoutRef.current);
        saveSessionTimeoutRef.current = null;
      }
    };
  }, [
    desktopViewMode,
    isMobile,
    mode,
    myAddress,
    selectedTab,
    tabs,
    tabsAddress,
    viewerTabOrder,
  ]);

  useEffect(() => {
    const recordAppOpenFunc = (event: CustomEvent) => {
      recordMobileAppOpen(event.detail?.data);
    };
    subscribeToEvent('recordAppOpen', recordAppOpenFunc);
    return () => unsubscribeFromEvent('recordAppOpen', recordAppOpenFunc);
  }, [recordMobileAppOpen]);

  const myApp = useMemo(() => {
    return availableQapps.find(
      (app) => app.name === myName && app.service === 'APP'
    );
  }, [myName, availableQapps]);

  const myWebsite = useMemo(() => {
    return availableQapps.find(
      (app) => app.name === myName && app.service === 'WEBSITE'
    );
  }, [myName, availableQapps]);

  // Catch-all for removals and restores; the handlers that open a tab add
  // it themselves. Only dispatched when the rendered order is off (see the
  // activation effect above).
  useEffect(() => {
    if (viewerOrderFor(tabs, viewerTabOrder) === viewerTabOrder) return;
    setViewerTabOrder((prev) => viewerOrderFor(tabs, prev));
  }, [tabs, viewerTabOrder]);

  const tabsById = useMemo(() => {
    const byId = new Map<string, any>();
    tabs.forEach((tab) => {
      if (tab?.tabId) {
        byId.set(tab.tabId, tab);
      }
    });
    return byId;
  }, [tabs]);

  const viewerTabs = useMemo(() => {
    return viewerTabOrder.map((tabId) => tabsById.get(tabId)).filter(Boolean);
  }, [tabsById, viewerTabOrder]);

  useEffect(() => {
    if (tabsToNavTimeoutRef.current !== null) {
      window.clearTimeout(tabsToNavTimeoutRef.current);
    }
    tabsTokenRef.current += 1;
    const tabsToken = tabsTokenRef.current;
    tabsToNavTimeoutRef.current = window.setTimeout(() => {
      executeEvent('setTabsToNav', {
        data: {
          tabs: tabs,
          selectedTab: selectedTab,
          isNewTabWindow: isNewTabWindow,
          tabsToken,
        },
      });
    }, 100);
    return () => {
      if (tabsToNavTimeoutRef.current !== null) {
        window.clearTimeout(tabsToNavTimeoutRef.current);
        tabsToNavTimeoutRef.current = null;
      }
    };
  }, [show, tabs, selectedTab, isNewTabWindow]);

  // Tell the phone shell whether a frame is what is on screen (the same
  // test as isTabActive below), so it keeps room above the tab buttons.
  const setQappFrameShowing = useSetAtom(mobileQappFrameShowingAtom);
  const qappFrameShowing =
    Boolean(selectedTab) &&
    !isNewTabWindow &&
    !(desktopViewMode === 'dev' && devMode === 'home');
  useEffect(() => {
    setQappFrameShowing(qappFrameShowing);
  }, [qappFrameShowing, setQappFrameShowing]);
  useEffect(() => () => setQappFrameShowing(false), [setQappFrameShowing]);
  // For the handlers that put a frame on screen (the test above is then
  // true): coming from another section, the flag goes with the tap's own
  // render, where App and Group render for the section change anyway, and
  // spares them the second render the effect would cost. From inside the
  // section the effect sets it, so the shell's render stays out of the
  // tap's first frame there.
  const showFrameWithTap = (section: 'apps' | 'dev') => {
    if (desktopViewModeRef.current !== section) setQappFrameShowing(true);
  };
  // A Q-App's full screen (SET_FULL_SCREEN) ends once its tab is left: another
  // tab, the library, or another section.
  const [qappFullScreenTab, setQappFullScreenTab] = useAtom(
    qappFullScreenTabAtom
  );
  const setTabOnScreen = useSetAtom(qappTabOnScreenAtom);
  const tabOnScreen: string | null =
    qappFrameShowing &&
    (desktopViewMode === 'apps' || desktopViewMode === 'dev')
      ? (selectedTab?.tabId ?? null)
      : null;
  useEffect(() => {
    setTabOnScreen(tabOnScreen);
    return () => setTabOnScreen(null);
  }, [setTabOnScreen, tabOnScreen]);
  useEffect(() => {
    if (qappFullScreenTab && qappFullScreenTab !== tabOnScreen) {
      setQappFullScreenTab(null);
    }
  }, [qappFullScreenTab, setQappFullScreenTab, tabOnScreen]);

  useEffect(() => {
    if (desktopViewMode !== 'dev' || devMode !== 'home' || isNewTabWindow) {
      return;
    }

    if (selectedTab) {
      setSelectedTab(null);
    }

    tabsTokenRef.current += 1;
    const tabsToken = tabsTokenRef.current;
    executeEvent('setTabsToNav', {
      data: {
        tabs,
        selectedTab: null,
        isNewTabWindow: false,
        tabsToken,
      },
    });
    executeEvent('forceNavClear', { data: { tabsToken } });
    executeEvent('clearNavInput', {});
  }, [desktopViewMode, devMode, isNewTabWindow, selectedTab, tabs]);

  useEffect(() => {
    const id = selectedTab?.tabId;
    if (!id) return;
    const prev = recentTabIdsRef.current;
    const filtered = prev.filter((x) => x !== id);
    filtered.push(id);
    recentTabIdsRef.current =
      filtered.length > MAX_TAB_MRU_DEPTH
        ? filtered.slice(-MAX_TAB_MRU_DEPTH)
        : filtered;
  }, [selectedTab?.tabId]);

  useEffect(() => {
    return () => {
      if (tabActivationTimeoutRef.current !== null) {
        window.clearTimeout(tabActivationTimeoutRef.current);
      }
      if (tabEntryCleanupTimeoutRef.current !== null) {
        window.clearTimeout(tabEntryCleanupTimeoutRef.current);
      }
      if (tabPointerUnlockTimerRef.current !== null) {
        clearTimeout(tabPointerUnlockTimerRef.current);
        tabPointerUnlockTimerRef.current = null;
      }
      tabInteractionLockedRef.current = false;
    };
  }, []);

  useEffect(() => {
    onInternalTabVisibilityChange?.({
      isVisible:
        !!show &&
        !isNewTabWindow &&
        selectedTab?.internal === QCHAT_INTERNAL_TAB_ID,
      tab: selectedTab,
    });
  }, [isNewTabWindow, onInternalTabVisibilityChange, selectedTab, show]);

  const updateTabStripCompression = useCallback(() => {
    const scroller = tabScrollerRef.current;
    if (!show || !scroller || tabs.length === 0) {
      setTabStripCompresses(false);
      return;
    }
    if (scroller.clientWidth < 32) {
      return;
    }
    const addEl = tabAddButtonRef.current;
    const addW = addEl?.offsetWidth ?? 36;
    const cs = getComputedStyle(scroller);
    const padL = parseFloat(cs.paddingLeft) || 0;
    const padR = parseFloat(cs.paddingRight) || 0;
    const rowGap = parseFloat(cs.gap) || TAB_STRIP_INNER_GAP_PX;
    const available = scroller.clientWidth - padL - padR - addW - rowGap;

    const tabsNeed =
      tabs.length * TAB_STRIP_IDEAL_TAB_PX +
      Math.max(0, tabs.length - 1) * TAB_STRIP_INNER_GAP_PX;

    setTabStripCompresses(tabsNeed > available + 0.5);
  }, [show, tabs.length]);

  useLayoutEffect(() => {
    // Phones show no tab strip: nothing to measure (it cost a render on
    // every tab opened or closed).
    if (isMobile) return;
    updateTabStripCompression();
    const id = window.requestAnimationFrame(() => updateTabStripCompression());
    return () => window.cancelAnimationFrame(id);
  }, [isMobile, updateTabStripCompression, sidebarOffsetPx]);

  useLayoutEffect(() => {
    const scroller = tabScrollerRef.current;
    const addBtn = tabAddButtonRef.current;
    if (!scroller) return;
    const ro = new ResizeObserver(() => updateTabStripCompression());
    ro.observe(scroller);
    if (addBtn) {
      ro.observe(addBtn);
    }
    return () => ro.disconnect();
  }, [updateTabStripCompression]);

  useEffect(() => {
    const trackPointer = (event: PointerEvent) => {
      latestPointerPositionRef.current = {
        x: event.clientX,
        y: event.clientY,
      };
    };

    window.addEventListener('pointermove', trackPointer, { passive: true });

    return () => {
      window.removeEventListener('pointermove', trackPointer);
    };
  }, []);

  useEffect(() => {
    if (!isAddTabWaitingForPointerMove) return;

    const handlePointerMove = (event: PointerEvent) => {
      const origin = addTabPointerOriginRef.current;
      if (origin) {
        const dx = Math.abs(event.clientX - origin.x);
        const dy = Math.abs(event.clientY - origin.y);
        if (dx < 6 && dy < 6) {
          return;
        }
      }
      setIsAddTabFocused(false);
      setIsAddTabWaitingForPointerMove(false);
      addTabPointerOriginRef.current = null;
    };

    window.addEventListener('pointermove', handlePointerMove, {
      passive: true,
    });

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
    };
  }, [isAddTabWaitingForPointerMove]);

  const scheduleVisualTabActivation = useCallback(
    (tabId: string) => {
      if (tabActivationTimeoutRef.current !== null) {
        window.clearTimeout(tabActivationTimeoutRef.current);
      }
      if (tabEntryCleanupTimeoutRef.current !== null) {
        window.clearTimeout(tabEntryCleanupTimeoutRef.current);
      }

      setPendingVisualTabActivationId(tabId);
      setDelayedVisualActiveTabId(null);
      setEnteringTabIds((prev) =>
        prev.includes(tabId) ? prev : [...prev, tabId]
      );
      addTabPointerOriginRef.current = latestPointerPositionRef.current;
      setIsAddTabWaitingForPointerMove(true);

      tabActivationTimeoutRef.current = window.setTimeout(() => {
        setDelayedVisualActiveTabId(tabId);
        setPendingVisualTabActivationId(null);
      }, 85);

      tabEntryCleanupTimeoutRef.current = window.setTimeout(() => {
        setEnteringTabIds((prev) => prev.filter((id) => id !== tabId));
        setDelayedVisualActiveTabId((prev) => (prev === tabId ? null : prev));
      }, 220);
    },
    [setIsAddTabFocused]
  );

  const getCategories = useCallback(async () => {
    try {
      const url = `${getBaseApiReact()}/arbitrary/categories`;

      const response = await fetch(url, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      });
      if (!response?.ok) return;
      const responseData = await response.json();

      setCategories(responseData);
    } catch (error) {
      console.log(error);
    }
  }, []);

  useEffect(() => {
    if (
      !isMobile ||
      desktopViewMode !== 'apps' ||
      mode !== 'home' ||
      selectedTab
    ) {
      return;
    }
    setMode('library');
  }, [desktopViewMode, isMobile, mode, selectedTab, setMode]);

  const nodeUrl = useNodeUrl();
  const getQapps = useCallback(async () => {
    const node = getBaseApiReact();
    try {
      let apps = [];
      let websites = [];
      const url = `${node}/arbitrary/resources/search?service=APP&default=true&mode=ALL&limit=0&includestatus=true&includemetadata=true`;

      const response = await fetch(url, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      if (!response?.ok) return;
      const responseData = await response.json();
      const urlWebsites = `${node}/arbitrary/resources/search?service=WEBSITE&default=true&mode=ALL&limit=0&includestatus=true&includemetadata=true`;

      const responseWebsites = await fetch(urlWebsites, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      if (!responseWebsites?.ok) return;
      const responseDataWebsites = await responseWebsites.json();
      // Another node was chosen meanwhile, and asked: its list counts.
      if (getBaseApiReact() !== node) return;

      apps = responseData;
      websites = responseDataWebsites;
      const combine = [...apps, ...websites];
      const nextAvailableQapps = namesOwnResources(combine);
      availableQappsCountRef.current = nextAvailableQapps.length;
      setAvailableQapps(nextAvailableQapps);
    } catch (error) {
      console.log(error);
    }
  }, []);
  // The library's refresh button: one function for the life of the screen,
  // so the memoized library is not re-rendered for a new one.
  const refreshLibrary = useCallback(async () => {
    invalidateAppNodeStatuses();
    await getQapps();
    refreshRatings();
  }, [getQapps, refreshRatings]);
  useEffect(() => {
    getCategories();
  }, [getCategories, nodeUrl]);

  // What the last node had ready to open says nothing about this one.
  const statusNodeRef = useRef(nodeUrl);
  useEffect(() => {
    if (statusNodeRef.current === nodeUrl) return;
    statusNodeRef.current = nodeUrl;
    resetAppNodeStatuses();
  }, [nodeUrl]);

  useEffect(() => {
    let isMounted = true;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    const scheduleNextFetch = () => {
      if (!isMounted) {
        return;
      }

      const delay =
        availableQappsCountRef.current < MIN_LIBRARY_APPS_BEFORE_SLOW_POLL
          ? TIME_MINUTES_2_IN_MILLISECONDS
          : TIME_MINUTES_20_IN_MILLISECONDS;

      timeoutId = setTimeout(() => {
        void fetchAndSchedule();
      }, delay);
    };

    const fetchAndSchedule = async () => {
      await getQapps();
      scheduleNextFetch();
    };

    void fetchAndSchedule();

    return () => {
      isMounted = false;
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    };
  }, [getQapps, nodeUrl]);

  const selectedAppInfoFunc = (e) => {
    const data = e.detail?.data;
    setAppInfoFromLink(false);
    setSelectedAppInfo(data);
    setMode('appInfo');
  };

  useEffect(() => {
    subscribeToEvent('selectedAppInfo', selectedAppInfoFunc);

    return () => {
      unsubscribeFromEvent('selectedAppInfo', selectedAppInfoFunc);
    };
  }, []);

  const selectedAppInfoCategoryFunc = (e) => {
    const data = e.detail?.data;
    setAppInfoFromLink(false);
    setSelectedAppInfo(data);
    setMode('appInfo-from-category');
  };

  useEffect(() => {
    subscribeToEvent('selectedAppInfoCategory', selectedAppInfoCategoryFunc);

    return () => {
      unsubscribeFromEvent(
        'selectedAppInfoCategory',
        selectedAppInfoCategoryFunc
      );
    };
  }, []);

  const selectedCategoryFunc = (e) => {
    const data = e.detail?.data;
    setSelectedCategory(data);
    setMode('category');
  };

  useEffect(() => {
    subscribeToEvent('selectedCategory', selectedCategoryFunc);

    return () => {
      unsubscribeFromEvent('selectedCategory', selectedCategoryFunc);
    };
  }, []);

  const navigateBackFunc = useCallback(() => {
    if (desktopViewMode === 'dev') {
      if (
        [
          'category',
          'appInfo-from-category',
          'appInfo',
          'library',
          'publish',
        ].includes(devMode)
      ) {
        if (devMode === 'category') {
          setDevMode('library');
          setSelectedCategory(null);
        } else if (devMode === 'appInfo-from-category') {
          setDevMode('category');
        } else if (devMode === 'appInfo') {
          setDevMode('library');
        } else if (devMode === 'library') {
          if (isNewTabWindow) {
            setDevMode('viewer');
          } else {
            setDevMode('home');
          }
        } else if (devMode === 'publish') {
          setDevMode('library');
        }
      } else if (selectedTab?.tabId) {
        executeEvent(`navigateBackApp-${selectedTab.tabId}`, {});
      }
      return;
    }

    if (
      [
        'category',
        'appInfo-from-category',
        'appInfo',
        'library',
        'publish',
        'publish-app',
        'publish-website',
      ].includes(mode)
    ) {
      if (mode === 'category') {
        setMode('library');
        setSelectedCategory(null);
      } else if (mode === 'appInfo-from-category') {
        setMode('category');
      } else if (mode === 'appInfo') {
        setMode('library');
      } else if (mode === 'library') {
        if (isNewTabWindow) {
          setMode('viewer');
        } else if (isMobile) {
          setDesktopViewMode('home');
          executeEvent('open-home-mode', {});
        } else {
          setMode('home');
        }
      } else if (
        mode === 'publish' ||
        mode === 'publish-app' ||
        mode === 'publish-website'
      ) {
        setPublishEditTarget(null);
        setMode('library');
      }
    } else if (selectedTab?.tabId) {
      executeEvent(`navigateBackApp-${selectedTab.tabId}`, {});
    }
  }, [
    desktopViewMode,
    devMode,
    isMobile,
    isNewTabWindow,
    mode,
    selectedTab?.tabId,
    setDesktopViewMode,
    setDevMode,
    setMode,
    setPublishEditTarget,
  ]);

  // Android Back while a Q-App's frame is on screen (the same test as
  // isTabActive below).
  useQappAndroidBack(
    show && qappFrameShowing && !selectedTab?.internal
      ? (selectedTab?.tabId ?? null)
      : null,
    (tabId) => iframeRefs.current[tabId]?.current
  );

  useEffect(() => {
    subscribeToEvent('navigateBack', navigateBackFunc);

    return () => {
      unsubscribeFromEvent('navigateBack', navigateBackFunc);
    };
  }, [navigateBackFunc]);

  useEffect(() => {
    subscribeToEvent('devModeNavigateBack', navigateBackFunc);

    return () => {
      unsubscribeFromEvent('devModeNavigateBack', navigateBackFunc);
    };
  }, [navigateBackFunc]);

  const addTabFunc = (e) => {
    const data = e.detail?.data;
    if (isMobile && data?.internal === QCHAT_INTERNAL_TAB_ID) {
      executeEvent('open-chat-mode', {});
      return;
    }
    if (data?.internal) {
      const existingInternalTab = tabs.find(
        (tab) => tab?.internal === data.internal
      );
      if (existingInternalTab) {
        setPendingVisualTabActivationId(null);
        setDelayedVisualActiveTabId(null);
        setEnteringTabIds((prev) =>
          prev.filter((id) => id !== existingInternalTab.tabId)
        );
        setIsAddTabFocused(false);
        setIsAddTabWaitingForPointerMove(false);
        addTabPointerOriginRef.current = null;
        setSelectedTab(existingInternalTab);
        setMode('viewer');
        setDesktopViewMode('apps');
        setIsNewTabWindow(false);
        return;
      }
    }
    // GO-21: every route into a tab (chat links, deep links, notifications,
    // SET_TAB, Qortino) ends here. A name or path that climbs out of
    // /render/<SERVICE>/<name> would run another app under this one's name.
    if (!isQappTabTargetSafe(data)) {
      setInfoSnack({
        message: t('auth:message.error.invalid_qortal_link', {
          postProcess: 'capitalizeFirstChar',
        }),
        type: 'error',
      });
      setOpenSnack(true);
      return;
    }
    // Dev Mode: a zip picked again under the same name opens its new build
    // in the tab already showing that app. Duplicate (afterTabId) still
    // opens a copy next to it. A private app restored with the session opens
    // in the tab that waited for it.
    const tabToFill = data?.afterTabId
      ? null
      : (devZipTabToReplace(tabs, data) ??
        restoredPrivateTabToReplace(tabs, data));
    if (tabToFill) {
      const rebuilt = { ...tabToFill, ...data, tabId: tabToFill.tabId };
      // What the last build was allowed for this session is not for a file
      // that came from another app under its name.
      if (data?.fromOtherApp) clearSessionPermissionsByTabId(tabToFill.tabId);
      setTabs((prev) =>
        prev.map((tab) => (tab?.tabId === tabToFill.tabId ? rebuilt : tab))
      );
      setPendingVisualTabActivationId(null);
      setDelayedVisualActiveTabId(null);
      setEnteringTabIds((prev) => prev.filter((id) => id !== tabToFill.tabId));
      setIsAddTabFocused(false);
      setIsAddTabWaitingForPointerMove(false);
      addTabPointerOriginRef.current = null;
      setSelectedTab(rebuilt);
      setActivatedTabIds((prev) => withActivatedTab(prev, tabToFill.tabId));
      setMode('viewer');
      setDesktopViewMode('apps');
      setIsNewTabWindow(false);
      showFrameWithTap('apps');
      return;
    }
    if (tabs.length >= MAX_OPEN_APP_TABS) {
      setInfoSnack({
        message: t('core:message.error.max_tabs_reached'),
        type: 'warning',
      });
      setOpenSnack(true);
      return;
    }

    if (data?.navigateIfAlreadyOpen) {
      const { navigateIfAlreadyOpen, path, ...tabIdentity } = data;
      const existingTab = tabs.find(
        (tab) =>
          tab.service === tabIdentity.service &&
          tab.name?.toLowerCase() === tabIdentity.name?.toLowerCase() &&
          (tabIdentity.identifier == null ||
            tab.identifier === tabIdentity.identifier)
      );

      if (existingTab) {
        recordMobileAppOpen(existingTab);
        flushSync(() => {
          setDesktopViewMode('apps');
          setSelectedTab(existingTab);
          setActivatedTabIds((prev) =>
            withActivatedTab(prev, existingTab.tabId)
          );
          setMode('viewer');
          setIsNewTabWindow(false);
          showFrameWithTap('apps');
        });

        setTimeout(() => {
          executeEvent(`navigateToPath-${existingTab.tabId}`, {
            path: path || '',
          });
        }, 200);

        return;
      }
    }
    // GO on the public node: while it is down the app waits for it, named in
    // the "public node unavailable" window, instead of opening onto an error.
    const opensFromNode =
      !data?.internal &&
      !data?.isPreview &&
      (data?.service === 'APP' || data?.service === 'WEBSITE');
    if (
      opensFromNode &&
      !beforePublicNodeOpen({
        service: data.service,
        name: data.name,
        retry: () => executeEvent('addTab', { data }),
      })
    ) {
      return;
    }
    const newTab = {
      ...data,
      tabId: uid.rnd(),
    };
    // The hand-off only animates the wide screen's tab strip, which phones
    // do not show: there it cost two or three renders of this screen (85 and
    // 220 ms later, and at the first finger move) while the app loads.
    const shouldUseSmoothHandoff = !isMobileRef.current && isAddTabFocused;
    if (!shouldUseSmoothHandoff) {
      setIsAddTabFocused(false);
      setIsAddTabWaitingForPointerMove(false);
      addTabPointerOriginRef.current = null;
    }
    setTabs((prev) => {
      const afterTabId = data?.afterTabId;
      if (!afterTabId) {
        return [...prev, newTab];
      }

      const sourceIndex = prev.findIndex((tab) => tab?.tabId === afterTabId);
      if (sourceIndex === -1) {
        return [...prev, newTab];
      }

      const nextTabs = [...prev];
      nextTabs.splice(sourceIndex + 1, 0, newTab);
      return nextTabs;
    });
    // Its viewer mounts with this render, so the app starts loading now.
    setViewerTabOrder((prev) => withViewerTab(prev, newTab.tabId));
    setActivatedTabIds((prev) => withActivatedTab(prev, newTab.tabId));
    setSelectedTab(newTab);
    setMode('viewer');
    setDesktopViewMode('apps');
    setIsNewTabWindow(false);
    showFrameWithTap('apps');
    recordMobileAppOpen(newTab);
    // Opening it makes the node fetch whatever it lacks; keep asking so the
    // library's Download button becomes Open once the app is there.
    if (
      !newTab.internal &&
      !newTab.isPreview &&
      !newTab.identifier &&
      (newTab.service === 'APP' || newTab.service === 'WEBSITE')
    ) {
      watchAppNodeStatus(newTab.service, newTab.name);
    }
    if (opensFromNode) {
      afterPublicNodeOpen({
        service: newTab.service,
        name: newTab.name,
        reload: () => executeEvent('refreshApp', { tabId: newTab.tabId }),
      });
    }
    if (shouldUseSmoothHandoff) {
      scheduleVisualTabActivation(newTab.tabId);
    } else {
      setPendingVisualTabActivationId(null);
      setDelayedVisualActiveTabId(null);
      setEnteringTabIds((prev) => prev.filter((id) => id !== newTab.tabId));
      setIsAddTabFocused(false);
    }
  };

  useEffect(() => {
    subscribeToEvent('addTab', addTabFunc);

    return () => {
      unsubscribeFromEvent('addTab', addTabFunc);
    };
  }, [tabs]);

  // GO's own message for an open Q-App ({ service, name, message }), such as
  // a shared photo for Torq's Rev editor: to that app's shown tab, else its
  // first one (the tab addTab's navigateIfAlreadyOpen goes to).
  const tabsForMessagesRef = useRef(tabs);
  tabsForMessagesRef.current = tabs;
  const selectedTabForMessagesRef = useRef(selectedTab);
  selectedTabForMessagesRef.current = selectedTab;
  useEffect(() => {
    const sendToApp = (e) => {
      const { service, name, message } = e.detail ?? {};
      if (!service || !name || !message) return;
      const isTarget = (tab) =>
        tab?.service === service &&
        tab?.name?.toLowerCase() === String(name).toLowerCase();
      const selected = selectedTabForMessagesRef.current;
      const tab = isTarget(selected)
        ? selected
        : tabsForMessagesRef.current.find(isTarget);
      if (tab?.tabId) executeEvent(`postToApp-${tab.tabId}`, { message });
    };
    subscribeToEvent('sendToApp', sendToApp);
    return () => unsubscribeFromEvent('sendToApp', sendToApp);
  }, []);

  // Q-Chat belongs on the mobile bottom panel, not in the Apps tab strip.
  useEffect(() => {
    if (!isMobile) return;
    tabs
      .filter((tab) => tab?.internal === QCHAT_INTERNAL_TAB_ID && tab?.tabId)
      .forEach((tab) => {
        performTabRemoval(tab.tabId);
      });
  }, [isMobile, tabs]);

  const addDevTabFunc = (e) => {
    const data = e.detail?.data;
    if (tabs.length >= MAX_OPEN_APP_TABS) {
      setInfoSnack({
        message: t('core:message.error.max_tabs_reached'),
        type: 'warning',
      });
      setOpenSnack(true);
      return;
    }
    const newTab = {
      ...data,
      tabId: uid.rnd(),
    };
    setTabs((prev) => [...prev, newTab]);
    setViewerTabOrder((prev) => withViewerTab(prev, newTab.tabId));
    setActivatedTabIds((prev) => withActivatedTab(prev, newTab.tabId));
    setSelectedTab(newTab);
    setDevMode('viewer');
    setDesktopViewMode('dev');
    setIsNewTabWindow(false);
    showFrameWithTap('dev');
  };

  useEffect(() => {
    subscribeToEvent('appsDevModeAddTab', addDevTabFunc);

    return () => {
      unsubscribeFromEvent('appsDevModeAddTab', addDevTabFunc);
    };
  }, [tabs]);

  const updateDevTabFunc = (e) => {
    const data = e.detail?.data;
    if (!data.tabId) return;
    const findIndexTab = tabs.findIndex((tab) => tab?.tabId === data?.tabId);
    if (findIndexTab === -1) return;
    const copyTabs = [...tabs];
    const newTab = {
      ...copyTabs[findIndexTab],
      url: data.url,
    };
    copyTabs[findIndexTab] = newTab;

    setTabs(copyTabs);
    setSelectedTab(newTab);
    setDevMode('viewer');
    setDesktopViewMode('dev');
    setIsNewTabWindow(false);
  };

  useEffect(() => {
    subscribeToEvent('appsDevModeUpdateTab', updateDevTabFunc);

    return () => {
      unsubscribeFromEvent('appsDevModeUpdateTab', updateDevTabFunc);
    };
  }, [tabs]);

  // A private app's refresh builds it again at a new address (see
  // useHandlePrivateApps); the tab keeps everything else.
  const updateAppUrlFunc = useCallback((e) => {
    const { tabId, url } = e.detail ?? {};
    if (!tabId || !url) return;

    setTabs((currentTabs) =>
      currentTabs.map((tab) => (tab?.tabId === tabId ? { ...tab, url } : tab))
    );
    setSelectedTab((currentTab) =>
      currentTab?.tabId === tabId ? { ...currentTab, url } : currentTab
    );
  }, []);

  useEffect(() => {
    subscribeToEvent('updateAppUrl', updateAppUrlFunc);

    return () => {
      unsubscribeFromEvent('updateAppUrl', updateAppUrlFunc);
    };
  }, [updateAppUrlFunc]);

  // Private apps built on the phone stay in memory only while a tab shows them.
  const privateAppIdsKey = tabs
    .map((tab) => privateAppIdFromUrl(tab?.url))
    .filter(Boolean)
    .join('|');
  useEffect(() => {
    retainPrivateAppsOnDevice(
      privateAppIdsKey ? privateAppIdsKey.split('|') : []
    );
  }, [privateAppIdsKey]);

  const setSelectedTabFunc = (e) => {
    const data = e.detail?.data;
    const isDev = e.detail?.isDevMode;

    // Restored private tabs keep Name/Identifier but lose the preview URL.
    // Re-open through decrypt/preview instead of selecting a dead public shell.
    // The tab stays until the app is there, so it is not lost when the node
    // has not got it.
    const privateIdentity = getPrivateAppIdentity(data);
    const hasLivePreview =
      data?.isPreview === true &&
      typeof data?.url === 'string' &&
      Boolean(data.url);
    if (privateIdentity && !hasLivePreview) {
      void openPrivateAppRef.current?.(privateIdentity);
      return;
    }

    setPendingVisualTabActivationId(null);
    setDelayedVisualActiveTabId(null);
    setEnteringTabIds((prev) => prev.filter((id) => id !== data?.tabId));
    setIsAddTabFocused(false);
    setIsAddTabWaitingForPointerMove(false);
    addTabPointerOriginRef.current = null;
    setSelectedTab(data);
    // A restored tab loads once picked, now with this render.
    setActivatedTabIds((prev) => withActivatedTab(prev, data?.tabId));
    if (isDev) {
      setDesktopViewMode('dev');
      setDevMode('viewer');
    } else {
      setDesktopViewMode('apps');
      setMode('viewer');
      recordMobileAppOpen(data);
    }
    tabsTokenRef.current += 1;
    const tabsToken = tabsTokenRef.current;
    setTimeout(() => {
      executeEvent('setTabsToNav', {
        data: {
          tabs: tabs,
          selectedTab: data,
          isNewTabWindow: isNewTabWindow,
          tabsToken,
        },
      });
    }, 100);
    setIsNewTabWindow(false);
    if (data) showFrameWithTap(isDev ? 'dev' : 'apps');
  };

  useEffect(() => {
    const openPrivateAppFunc = (e: CustomEvent) => {
      const data = e.detail?.data;
      if (!data) return;
      void openPrivateAppRef.current?.(data);
    };
    subscribeToEvent('openPrivateApp', openPrivateAppFunc);
    return () => {
      unsubscribeFromEvent('openPrivateApp', openPrivateAppFunc);
    };
  }, []);

  useEffect(() => {
    subscribeToEvent('setSelectedTab', setSelectedTabFunc);

    return () => {
      unsubscribeFromEvent('setSelectedTab', setSelectedTabFunc);
    };
  }, [tabs, isNewTabWindow]);

  const addLockFunc = (e) => {
    const data = e.detail?.data;
    const { tabId, lockMessage = '' } = data;

    setTabs((prevTabs) =>
      prevTabs.map((tab) =>
        tab?.tabId === tabId ? { ...tab, lock: true, lockMessage } : tab
      )
    );
  };

  useEffect(() => {
    subscribeToEvent('addLock', addLockFunc);

    return () => {
      unsubscribeFromEvent('addLock', addLockFunc);
    };
  }, []);

  const removeLockFunc = (e) => {
    const data = e.detail?.data;
    const { tabId } = data;

    setTabs((prevTabs) =>
      prevTabs.map((tab) => {
        if (tab?.tabId === tabId) {
          const { lock, lockMessage, ...rest } = tab;
          return rest;
        }
        return tab;
      })
    );
  };

  useEffect(() => {
    subscribeToEvent('removeLock', removeLockFunc);

    return () => {
      unsubscribeFromEvent('removeLock', removeLockFunc);
    };
  }, []);

  const updateOpenTabFunc = (e) => {
    const data = e.detail?.data;
    const tabId = data?.tabId;
    if (!tabId) return;

    setTabs((prevTabs) =>
      prevTabs.map((tab) => {
        if (tab?.tabId !== tabId) return tab;
        const next = { ...tab, ...data };
        if (data.label === undefined) {
          delete next.label;
        }
        return next;
      })
    );
    setSelectedTab((prev) => {
      if (prev?.tabId !== tabId) return prev;
      const next = { ...prev, ...data };
      if (data.label === undefined) {
        delete next.label;
      }
      return next;
    });
  };

  useEffect(() => {
    subscribeToEvent('updateOpenTab', updateOpenTabFunc);

    return () => {
      unsubscribeFromEvent('updateOpenTab', updateOpenTabFunc);
    };
  }, []);

  const performTabRemoval = (tabId) => {
    // Clear session permissions for this tab
    clearSessionPermissionsByTabId(tabId);
    forgetQappBack(tabId);

    recentTabIdsRef.current = recentTabIdsRef.current.filter(
      (id) => id !== tabId
    );

    const wasClosingActive = selectedTab?.tabId === tabId;
    const copyTabs = [...tabs].filter((tab) => tab?.tabId !== tabId);
    const remainingIds = new Set(copyTabs.map((t) => t.tabId));

    setEnteringTabIds((prev) => prev.filter((id) => id !== tabId));
    setPendingVisualTabActivationId((prev) => (prev === tabId ? null : prev));
    setDelayedVisualActiveTabId((prev) => (prev === tabId ? null : prev));
    setActivatedTabIds((prev) => {
      if (!prev.has(tabId)) return prev;
      const next = new Set(prev);
      next.delete(tabId);
      return next;
    });
    setIsAddTabWaitingForPointerMove(false);
    addTabPointerOriginRef.current = null;
    if (copyTabs?.length === 0) {
      recentTabIdsRef.current = [];
      setActivatedTabIds(new Set());
      setTabs(copyTabs);
      setSelectedTab(null);
      tabsTokenRef.current += 1;
      const tabsToken = tabsTokenRef.current;
      executeEvent('setTabsToNav', {
        data: {
          tabs: copyTabs,
          selectedTab: null,
          tabsToken,
        },
      });
      executeEvent('forceNavClear', { data: { tabsToken } });
      executeEvent('clearNavInput', {});
      // GO: the last tab closed from the phone's Apps window: the window
      // stays, with the pinned apps.
      if (isMobile && show && (isNewTabWindow || !selectedTab)) return;
      returnFromAppsMode();
      window.setTimeout(() => {
        setMode('home');
        setDevMode('home');
      }, 0);
      return;
    }

    let nextTab = null;
    if (
      !wasClosingActive &&
      selectedTab?.tabId &&
      remainingIds.has(selectedTab.tabId)
    ) {
      nextTab = selectedTab;
    } else if (wasClosingActive) {
      nextTab =
        pickNextTabFromMru(copyTabs, recentTabIdsRef.current) ||
        positionalTabAfterClose(copyTabs, tabId, tabs);
    } else if (isNewTabWindow || (isMobile && !selectedTab)) {
      // Closed from the library / new-tab window: stay there, with no tab
      // picked behind it (the phone library hides while one is). After a
      // restart it shows without having been opened: no tab is picked yet.
      nextTab = null;
    } else {
      nextTab = copyTabs[0] ?? null;
    }

    setTabs(copyTabs);
    setSelectedTab(nextTab);
    if (wasClosingActive && nextTab) {
      // The next tab shows now, so no new-tab window may stay over it.
      setIsNewTabWindow(false);
      if (isLocalDevTab(nextTab)) {
        setDesktopViewMode('dev');
        setDevMode('viewer');
      } else {
        setDesktopViewMode('apps');
        setMode('viewer');
      }
    }
    tabsTokenRef.current += 1;
    const tabsToken = tabsTokenRef.current;
    setTimeout(() => {
      // A newer list went out meanwhile (Close all, another close or pick):
      // this one would bring back tabs already closed.
      if (tabsTokenRef.current !== tabsToken) return;
      executeEvent('setTabsToNav', {
        data: {
          tabs: copyTabs,
          selectedTab: nextTab,
          tabsToken,
        },
      });
    }, 400);
  };

  const removeTabFunc = (e) => {
    const data = e.detail?.data;
    const tabToRemove = tabs.find((tab) => tab?.tabId === data?.tabId);

    // Check if the tab has a lock
    if (tabToRemove?.lock) {
      setPendingTabToRemove(tabToRemove);
      setShowCloseTabDialog(true);
      return;
    }

    // Proceed with removal if no lock
    performTabRemoval(data?.tabId);
  };

  const handleCloseTabDialogConfirm = () => {
    if (pendingTabToRemove) {
      performTabRemoval(pendingTabToRemove.tabId);
    }
    setShowCloseTabDialog(false);
    setPendingTabToRemove(null);
  };

  const handleCloseTabDialogCancel = () => {
    setShowCloseTabDialog(false);
    setPendingTabToRemove(null);
  };

  // Android back answers the question "close the locked tab?" with no, before
  // the Apps window or the section under it go.
  useAndroidBack(
    () => {
      handleCloseTabDialogCancel();
      return true;
    },
    { priority: BACK_PRIORITY.dialog, enabled: showCloseTabDialog }
  );

  // Always the latest handler: one subscribed only when `tabs` changed kept
  // an old selected tab, so closing a tab from the library (nothing on
  // screen) counted as closing the active one and brought back a stale
  // new-tab window (the Apps Dashboard).
  const removeTabFuncRef = useRef(removeTabFunc);
  removeTabFuncRef.current = removeTabFunc;

  useEffect(() => {
    const handler = (e) => removeTabFuncRef.current(e);
    subscribeToEvent('removeTab', handler);
    subscribeToEvent('removeTabDevMode', handler);

    return () => {
      unsubscribeFromEvent('removeTab', handler);
      unsubscribeFromEvent('removeTabDevMode', handler);
    };
  }, []);

  const setNewTabWindowFunc = () => {
    setIsNewTabWindow(true);
    setIsAddTabFocused(true);
    setSelectedTab(null);
    setDesktopViewMode('apps');
    setMode(isMobile ? 'library' : 'home');
  };

  useEffect(() => {
    subscribeToEvent('newTabWindow', setNewTabWindowFunc);

    return () => {
      unsubscribeFromEvent('newTabWindow', setNewTabWindowFunc);
    };
  }, [isMobile]);

  const devModeNewTabWindowFunc = () => {
    setIsNewTabWindow(true);
    setSelectedTab(null);
    setDevMode('viewer');
    setDesktopViewMode('dev');
  };

  useEffect(() => {
    subscribeToEvent('devModeNewTabWindow', devModeNewTabWindowFunc);

    return () => {
      unsubscribeFromEvent('devModeNewTabWindow', devModeNewTabWindowFunc);
    };
  }, []);

  const openAppsLibrarySearchFunc = useCallback(
    (e) => {
      const query = e.detail?.data?.query || '';
      setDesktopViewMode('apps');
      setIsAddTabFocused(true);
      setSelectedTab(null);
      setIsNewTabWindow(false);
      setLibrarySearchRequest({
        nonce: Date.now(),
        query,
      });
      setMode('library');
    },
    [setDesktopViewMode, setMode]
  );

  useEffect(() => {
    subscribeToEvent('openAppsLibrarySearch', openAppsLibrarySearchFunc);

    return () => {
      unsubscribeFromEvent('openAppsLibrarySearch', openAppsLibrarySearchFunc);
    };
  }, [openAppsLibrarySearchFunc]);

  // An app's page from a link (qortal://use-app-page/…, appPageLink.ts): its
  // info in front of any tab that was on screen, from the library's entry
  // when the library lists it. Back goes to the library, as from a card.
  const openAppPageFunc = useCallback(
    (e) => {
      const name = e.detail?.data?.name;
      if (typeof name !== 'string' || !name) return;
      const service = normalizeAppService(e.detail?.data?.service);
      const listed = availableQappsRef.current.find(
        (app) =>
          normalizeAppService(app?.service) === service &&
          String(app?.name ?? '').toLowerCase() === name.toLowerCase()
      );
      setDesktopViewMode('apps');
      setIsAddTabFocused(true);
      setSelectedTab(null);
      setIsNewTabWindow(false);
      setAppInfoFromLink(!listed);
      setSelectedAppInfo(listed ?? { name, service });
      setMode('appInfo');
    },
    [setDesktopViewMode, setIsNewTabWindow, setMode]
  );

  useEffect(() => {
    subscribeToEvent('openAppPage', openAppPageFunc);

    return () => {
      unsubscribeFromEvent('openAppPage', openAppPageFunc);
    };
  }, [openAppPageFunc]);

  useEffect(() => {
    const handleSidebarOverlayVisibility = (e: CustomEvent) => {
      const isVisible = !!e.detail?.data?.isVisible;
      const width = Number(e.detail?.data?.width || 0);
      setSidebarOffsetPx(isVisible ? width : 0);
    };

    subscribeToEvent(
      'sidebarOverlayVisibility',
      handleSidebarOverlayVisibility
    );

    return () => {
      unsubscribeFromEvent(
        'sidebarOverlayVisibility',
        handleSidebarOverlayVisibility
      );
    };
  }, []);

  const appsContentHeight = isMobile
    ? '100%'
    : `calc(100vh - ${appChromeOffsetPx} - ${APPS_HORIZONTAL_TAB_HEIGHT_PX}px)`;

  const openDashboardFromTabs = useCallback(() => {
    setIsAddTabFocused(true);
    setIsAddTabWaitingForPointerMove(false);
    addTabPointerOriginRef.current = null;
    setPendingVisualTabActivationId(null);
    setDelayedVisualActiveTabId(null);
    setSelectedTab(null);
    setLibrarySearchRequest({
      nonce: Date.now(),
      query: '',
    });
    executeEvent('open-apps-mode', {});
    setMode('home');
    setIsNewTabWindow(false);
  }, [setIsNewTabWindow, setMode]);

  const returnFromAppsMode = useCallback(() => {
    executeEvent('return-from-apps-mode', {});
  }, []);

  const duplicateTab = useCallback(
    (tab) => {
      if (!tab) return;
      if (tab.internal) return;
      if (isLocalDevTab(tab)) return;

      const navigationController = store.get(navigationControllerAtom) as
        | Record<string, { currentLink?: string } | undefined>
        | undefined;
      const currentLink = tab?.tabId
        ? navigationController?.[tab.tabId]?.currentLink || ''
        : '';
      const parsedLink = currentLink
        ? extractComponents(normalizeQortalInput(currentLink))
        : null;

      // The copy is a new instance of the app: only its own LOCK_TAB locks
      // it, so the original's lock is not copied.
      const { lock: _lock, lockMessage: _lockMessage, ...unlocked } = tab;
      executeEvent('addTab', {
        data: {
          afterTabId: tab?.tabId,
          ...unlocked,
          identifier: parsedLink?.identifier ?? tab?.identifier,
          name: parsedLink?.name ?? tab?.name,
          path: parsedLink?.path ?? tab?.path,
          service: parsedLink?.service ?? tab?.service,
        },
      });
      executeEvent('open-apps-mode', {});
    },
    [store]
  );

  /** Closes these tabs at once, or all of them. */
  const closeTabs = useCallback(
    (tabIds?: readonly string[]) => {
      const asked = tabIds ? new Set(tabIds) : null;
      const isAsked = (tab) => !asked || asked.has(tab?.tabId);
      // A locked tab asks before it closes (removeTabFunc), so Close All keeps
      // it open rather than closing it without asking.
      const { kept: keptTabs, nextTab } = tabsLeftByCloseAll(
        tabs,
        selectedTab?.tabId,
        recentTabIdsRef.current,
        isAsked
      );
      tabs.forEach((tab) => {
        if (tab?.tabId && !tab.lock && isAsked(tab)) {
          clearSessionPermissionsByTabId(tab.tabId);
          forgetQappBack(tab.tabId);
        }
      });
      if (keptTabs.length > 0) {
        const keptIds = new Set(keptTabs.map((tab) => tab.tabId));
        // Phones: Close all is tapped in the Apps window, over whatever page
        // was up. Only a closed tab that was on screen gives way to one that
        // stays; otherwise that page stays, and the tab waits behind it
        // (as the one Apps brings back).
        const staysOnPage = isMobile && !(show && qappFrameShowing);
        const shownTab = staysOnPage && !selectedTab ? null : nextTab;
        recentTabIdsRef.current = recentTabIdsRef.current.filter((id) =>
          keptIds.has(id)
        );
        setActivatedTabIds((prev) => {
          const next = new Set([...prev].filter((id) => keptIds.has(id)));
          return next.size === prev.size ? prev : next;
        });
        setEnteringTabIds((prev) => prev.filter((id) => keptIds.has(id)));
        setPendingVisualTabActivationId((prev) =>
          keptIds.has(prev) ? prev : null
        );
        setDelayedVisualActiveTabId((prev) =>
          keptIds.has(prev) ? prev : null
        );
        setIsAddTabFocused(false);
        setIsAddTabWaitingForPointerMove(false);
        addTabPointerOriginRef.current = null;
        setTabs(keptTabs);
        setSelectedTab(shownTab);
        if (!staysOnPage) {
          setIsNewTabWindow(false);
          if (isLocalDevTab(nextTab)) {
            setDesktopViewMode('dev');
            setDevMode('viewer');
          } else {
            setDesktopViewMode('apps');
            setMode('viewer');
          }
        }
        tabsTokenRef.current += 1;
        executeEvent('setTabsToNav', {
          data: {
            tabs: keptTabs,
            selectedTab: shownTab,
            isNewTabWindow: staysOnPage ? isNewTabWindow : false,
            tabsToken: tabsTokenRef.current,
          },
        });
        if (!tabs.some((tab) => tab?.lock && isAsked(tab))) return;
        setInfoSnack({
          type: 'info',
          message: t('core:app_tab.locked_kept_open', {
            postProcess: 'capitalizeFirstChar',
          }),
        });
        setOpenSnack(true);
        return;
      }
      // GO: tapped in the phone's Apps window, which stays open (with the
      // pinned apps) instead of going Home.
      const staysInWindow =
        isMobile && show && (isNewTabWindow || !selectedTab);
      recentTabIdsRef.current = [];
      setActivatedTabIds(new Set());
      setTabs([]);
      setSelectedTab(null);
      setIsAddTabFocused(false);
      setIsAddTabWaitingForPointerMove(false);
      addTabPointerOriginRef.current = null;
      if (!staysInWindow) setIsNewTabWindow(false);
      executeEvent('clearNavInput', {});
      tabsTokenRef.current += 1;
      executeEvent('setTabsToNav', {
        data: {
          tabs: [],
          selectedTab: null,
          isNewTabWindow: staysInWindow,
          tabsToken: tabsTokenRef.current,
        },
      });
      executeEvent('forceNavClear', {
        data: { tabsToken: tabsTokenRef.current },
      });
      if (staysInWindow) return;
      setMode('home');
      setDevMode('home');
      returnFromAppsMode();
      window.setTimeout(() => {
        setMode('home');
        setDevMode('home');
      }, 0);
    },
    [
      tabs,
      selectedTab,
      t,
      isMobile,
      show,
      qappFrameShowing,
      isNewTabWindow,
      returnFromAppsMode,
      setIsNewTabWindow,
      setDesktopViewMode,
      setMode,
      setDevMode,
    ]
  );

  const closeAllTabs = useCallback(() => closeTabs(), [closeTabs]);

  useEffect(() => {
    const closeTabsFunc = (e) => {
      const tabIds = e.detail?.data?.tabIds;
      if (Array.isArray(tabIds) && tabIds.length) closeTabs(tabIds);
    };
    subscribeToEvent('closeAllTabs', closeAllTabs);
    subscribeToEvent('closeTabs', closeTabsFunc);
    return () => {
      unsubscribeFromEvent('closeAllTabs', closeAllTabs);
      unsubscribeFromEvent('closeTabs', closeTabsFunc);
    };
  }, [closeAllTabs, closeTabs]);

  useEffect(() => {
    if (!show) {
      setIsAddTabFocused(false);
      setIsAddTabWaitingForPointerMove(false);
      addTabPointerOriginRef.current = null;
      setPendingVisualTabActivationId(null);
      setDelayedVisualActiveTabId(null);
    }
  }, [show]);

  useEffect(() => {
    if (tabs.length === 0 && selectedTab) {
      setSelectedTab(null);
    }

    if (
      tabs.length === 0 &&
      !isNewTabWindow &&
      (mode === 'viewer' || devMode === 'viewer')
    ) {
      returnFromAppsMode();
      window.setTimeout(() => {
        setMode('home');
        setDevMode('home');
      }, 0);
    }
  }, [
    tabs.length,
    selectedTab,
    isNewTabWindow,
    mode,
    devMode,
    returnFromAppsMode,
    setMode,
    setDevMode,
  ]);

  useEffect(() => {
    const inViewer =
      desktopViewMode === 'dev' ? devMode === 'viewer' : mode === 'viewer';
    if (!inViewer || isNewTabWindow || tabs.length === 0) {
      return;
    }

    const selectedTabId = selectedTab?.tabId;
    const selectedTabStillExists =
      !!selectedTabId && tabs.some((tab) => tab?.tabId === selectedTabId);

    if (selectedTabStillExists) {
      return;
    }

    const fallbackTab =
      pickNextTabFromMru(tabs, recentTabIdsRef.current) ||
      tabs[tabs.length - 1] ||
      tabs[0];
    if (!fallbackTab) {
      return;
    }

    setSelectedTab(fallbackTab);
    if (isLocalDevTab(fallbackTab)) {
      setDesktopViewMode('dev');
      setDevMode('viewer');
    } else {
      setDesktopViewMode('apps');
      setMode('viewer');
    }
    tabsTokenRef.current += 1;
    const tabsToken = tabsTokenRef.current;
    window.setTimeout(() => {
      executeEvent('setTabsToNav', {
        data: {
          tabs,
          selectedTab: fallbackTab,
          isNewTabWindow: false,
          tabsToken,
        },
      });
    }, 0);
  }, [
    isNewTabWindow,
    mode,
    devMode,
    desktopViewMode,
    selectedTab,
    tabs,
    setDesktopViewMode,
    setDevMode,
    setMode,
  ]);

  const scheduleTabPointerUnlock = useCallback(() => {
    if (tabPointerUnlockTimerRef.current !== null) {
      clearTimeout(tabPointerUnlockTimerRef.current);
    }
    tabPointerUnlockTimerRef.current = setTimeout(() => {
      tabInteractionLockedRef.current = false;
      tabPointerUnlockTimerRef.current = null;
    }, 200);
  }, []);

  const handleTabDragStart = useCallback(() => {
    if (tabPointerUnlockTimerRef.current !== null) {
      clearTimeout(tabPointerUnlockTimerRef.current);
      tabPointerUnlockTimerRef.current = null;
    }
    tabInteractionLockedRef.current = true;
  }, []);

  const handleTabDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;
      if (over && active.id !== over.id) {
        setTabs((prev) => {
          const oldIndex = prev.findIndex((tab) => tab?.tabId === active.id);
          const newIndex = prev.findIndex((tab) => tab?.tabId === over.id);

          if (oldIndex === -1 || newIndex === -1) return prev;
          return arrayMove(prev, oldIndex, newIndex);
        });
      }
      scheduleTabPointerUnlock();
    },
    [scheduleTabPointerUnlock]
  );

  const handleTabDragCancel = useCallback(() => {
    scheduleTabPointerUnlock();
  }, [scheduleTabPointerUnlock]);

  const hasOpenTabs = tabs.length > 0;
  const hideAppsShellOffScreen = !show && hasOpenTabs;
  // Phones keep the Apps page that was showing (library, a category, app
  // info) laid out while another section is up: the whole Apps shell is
  // hidden or off-screen then, and the sideways swipe between sections can
  // slide it in with its content, scrolled where it was.
  const appsPagesLive = desktopViewMode === 'apps' || isMobile;
  const appsShellPosition = hideAppsShellOffScreen ? 'absolute' : 'relative';

  const mobileAppsActive = isMobile && show && !hideAppsShellOffScreen;

  return (
    <AppsParent
      aria-hidden={!show}
      // The sideways swipe between Home, Apps and Chat (phones).
      {...{ [SECTION_ATTR]: 'apps' }}
      sx={{
        alignItems: isMobile ? 'stretch' : undefined,
        display: hideAppsShellOffScreen || show ? 'flex' : 'none',
        flexDirection: isMobile ? 'column' : 'row',
        maxWidth: '100vw',
        overflow: 'hidden',
        pointerEvents: show ? 'auto' : 'none',
        width: '100%',
        ...(hideAppsShellOffScreen
          ? {
              height: '100%',
              left: '-200vw',
              position: 'absolute',
              top: 0,
              zIndex: -1,
            }
          : mobileAppsActive
            ? {
                ...mobileAppsShellSx,
                overflow: 'hidden',
              }
            : {
                height: '100%',
                left: 0,
                position: appsShellPosition,
                top: 0,
              }),
      }}
    >
      <RatingsCacheInitializer />
      {/* A vote whose app page closed before the node had it. */}
      <PendingVotesWatcher />
      <Box
        sx={{
          display: 'flex',
          flex: 1,
          flexDirection: 'column',
          height: '100%',
          minHeight: 0,
          minWidth: 0,
          width: '100%',
        }}
      >
        {!isMobile && (
          <AppsHorizontalTabBar
            sx={{
              transition: `opacity ${show ? '200ms ease-out' : '140ms ease-in'}, transform ${show ? '200ms ease-out' : '140ms ease-in'}`,
              opacity: show ? 1 : 0,
              transform: show ? 'translateY(0px)' : 'translateY(-10px)',
              willChange: 'opacity, transform',
              pointerEvents: show ? 'auto' : 'none',
            }}
          >
            <AppsHorizontalTabScroller
              ref={tabScrollerRef}
              sx={{
                alignItems: 'stretch',
                gap: '2px',
                paddingLeft: `calc(6px + ${sidebarOffsetPx}px)`,
                transition: `padding-left ${SIDEBAR_CHROME_TRANSITION}`,
              }}
            >
              <DndContext
                collisionDetection={closestCenter}
                modifiers={[restrictTabsToHorizontalAxis, restrictTabsToStrip]}
                onDragCancel={handleTabDragCancel}
                onDragEnd={handleTabDragEnd}
                onDragStart={handleTabDragStart}
                sensors={sensors}
              >
                <SortableContext
                  items={tabs.map((tab) => tab?.tabId)}
                  strategy={horizontalListSortingStrategy}
                >
                  <Box
                    sx={{
                      display: 'flex',
                      gap: '2px',
                      ...(tabStripCompresses
                        ? {
                            flex: '1 1 auto',
                            maxWidth: '100%',
                            minWidth: 0,
                            overflow: 'hidden',
                          }
                        : {
                            flex: '0 0 auto',
                            overflow: 'visible',
                            width: 'max-content',
                          }),
                    }}
                  >
                    {tabs.map((tab) => (
                      <TabComponent
                        key={tab?.tabId}
                        app={tab}
                        isDevApp={isLocalDevTab(tab)}
                        isSelected={tab?.tabId === selectedTab?.tabId}
                        tabInteractionLockedRef={tabInteractionLockedRef}
                        tabStripCompresses={tabStripCompresses}
                        isEntering={enteringTabIds.includes(tab?.tabId)}
                        isVisuallySelected={
                          delayedVisualActiveTabId === tab?.tabId ||
                          (tab?.tabId === selectedTab?.tabId &&
                            pendingVisualTabActivationId !== tab?.tabId)
                        }
                        onCloseAll={closeAllTabs}
                        onDuplicate={() => duplicateTab(tab)}
                        onClose={() => {
                          executeEvent('removeTab', {
                            data: tab,
                          });
                        }}
                        onSelect={() => {
                          if (isLocalDevTab(tab)) {
                            executeEvent('open-dev-mode', {});
                            executeEvent('setSelectedTab', {
                              data: tab,
                              isDevMode: true,
                            });
                          } else {
                            executeEvent('open-apps-mode', {});
                            executeEvent('setSelectedTab', {
                              data: tab,
                            });
                          }
                        }}
                      />
                    ))}
                  </Box>
                </SortableContext>
              </DndContext>

              <AppsHorizontalTabAddButton
                ref={tabAddButtonRef}
                disableRipple
                onClick={openDashboardFromTabs}
                sx={(theme) => ({
                  backgroundColor: isAddTabFocused
                    ? alpha(
                        theme.palette.primary.main,
                        theme.palette.mode === 'dark' ? 0.78 : 0.88
                      )
                    : undefined,
                  borderColor: isAddTabFocused ? 'transparent' : undefined,
                  color: isAddTabFocused
                    ? theme.palette.mode === 'dark'
                      ? theme.palette.common.white
                      : theme.palette.primary.contrastText
                    : undefined,
                  '&:hover': {
                    backgroundColor: isAddTabFocused
                      ? alpha(
                          theme.palette.primary.main,
                          theme.palette.mode === 'dark' ? 0.86 : 0.94
                        )
                      : theme.palette.mode === 'dark'
                        ? 'rgba(255, 255, 255, 0.08)'
                        : 'rgba(0, 0, 0, 0.06)',
                    color: isAddTabFocused
                      ? theme.palette.mode === 'dark'
                        ? theme.palette.common.white
                        : theme.palette.primary.contrastText
                      : theme.palette.text.primary,
                  },
                })}
              >
                <AddRoundedIcon sx={{ fontSize: 20 }} />
              </AppsHorizontalTabAddButton>
            </AppsHorizontalTabScroller>
          </AppsHorizontalTabBar>
        )}

        <Box
          sx={{
            display: 'flex',
            flex: 1,
            flexDirection: 'column',
            minHeight: 0,
            overflow: 'hidden',
            position: 'relative',
            width: '100%',
            ...(isMobile
              ? { flex: 1, minHeight: 0 }
              : {
                  height: appsContentHeight,
                }),
          }}
        >
          {desktopViewMode === 'apps' && mode === 'home' && !isMobile && (
            <Box
              sx={{
                display: 'flex',
                flex: isMobile ? 1 : undefined,
                flexDirection: 'column',
                height: isMobile ? undefined : appsContentHeight,
                minHeight: isMobile ? 0 : undefined,
                overflowY: 'auto',
                WebkitOverflowScrolling: 'touch',
                width: '100%',
              }}
            >
              <Spacer height="30px" />

              <AppsHomeDesktop
                myName={myName}
                availableQapps={availableQapps}
                setMode={setMode}
                myApp={myApp}
                myWebsite={myWebsite}
                myAddress={myAddress}
                isMobile={isMobile}
              />
            </Box>
          )}

          {desktopViewMode === 'dev' &&
            devMode === 'home' &&
            !isNewTabWindow && (
              <Box
                sx={{
                  boxSizing: 'border-box',
                  display: 'flex',
                  flexDirection: 'column',
                  height: appsContentHeight,
                  overflow: 'auto',
                  pb: isMobile ? GO_TAB_BAR_SPACE : undefined,
                  touchAction: isMobile
                    ? SECTION_SURFACE_TOUCH_ACTION
                    : undefined,
                  pl: `${DEV_MODE_SIDEBAR_SAFE_INSET_PX}px`,
                  pr: '24px',
                  width: '100%',
                }}
              >
                <Spacer height="30px" />

                <AppsDevModeHome
                  availableQapps={availableQapps}
                  myApp={null}
                  myName={myName}
                  myWebsite={null}
                  setMode={setDevMode}
                />
              </Box>
            )}

          <AppsLibraryDesktop
            availableQapps={availableQapps}
            categories={categories}
            contentHeight={appsContentHeight}
            externalSearchRequest={librarySearchRequest}
            getQapps={refreshLibrary}
            hasPublishApp={!!(myApp || myWebsite)}
            isShow={appsPagesLive && mode === 'library' && !selectedTab}
            // Only a phone's Apps window lands on a section when it opens.
            // Elsewhere it stays false, so a Q-App opening changes nothing
            // the (memoized) library takes.
            isWindowOpen={isMobile && appsPagesLive && !selectedTab}
            isMobile={isMobile}
            isSectionActive={desktopViewMode === 'apps'}
            myName={myName}
            myAddress={myAddress}
            setMode={setMode}
          />

          {appsPagesLive && mode === 'appInfo' && !selectedTab && (
            <Box
              sx={{
                height: appsContentHeight,
                overflow: 'auto',
                // Room to scroll the end clear of the floating tab buttons.
                pb: isMobile ? GO_TAB_BAR_SPACE : undefined,
                touchAction: isMobile
                  ? SECTION_SURFACE_TOUCH_ACTION
                  : undefined,
                width: '100%',
              }}
            >
              {appInfoFromLink ? (
                <AppInfoFromLink app={selectedAppInfo} myName={myName} />
              ) : (
                <AppInfo app={selectedAppInfo} myName={myName} />
              )}
            </Box>
          )}

          {appsPagesLive &&
            mode === 'appInfo-from-category' &&
            !selectedTab && (
              <Box
                sx={{
                  height: appsContentHeight,
                  overflow: 'auto',
                  pb: isMobile ? GO_TAB_BAR_SPACE : undefined,
                  touchAction: isMobile
                    ? SECTION_SURFACE_TOUCH_ACTION
                    : undefined,
                  width: '100%',
                }}
              >
                <AppInfo app={selectedAppInfo} myName={myName} />
              </Box>
            )}

          {/* Stays mounted behind the app info it opens (keeps the search);
              with no category there is nothing to keep. */}
          {selectedCategory ? (
            <AppsCategoryDesktop
              availableQapps={availableQapps}
              contentHeight={appsContentHeight}
              isShow={appsPagesLive && mode === 'category' && !selectedTab}
              isMobile={isMobile}
              category={selectedCategory}
              myName={myName}
            />
          ) : null}

          {appsPagesLive &&
            (mode === 'publish' ||
              mode === 'publish-app' ||
              mode === 'publish-website') &&
            !selectedTab && (
              <Box
                sx={{
                  height: appsContentHeight,
                  overflow: 'auto',
                  pb: isMobile ? GO_TAB_BAR_SPACE : undefined,
                  touchAction: isMobile
                    ? SECTION_SURFACE_TOUCH_ACTION
                    : undefined,
                  width: '100%',
                }}
              >
                <AppPublish
                  categories={categories}
                  myAddress={myAddress}
                  myName={myName}
                  initialName={publishEditTarget?.name}
                  initialAppType={
                    publishEditTarget?.service ??
                    (mode === 'publish-website' ? 'WEBSITE' : 'APP')
                  }
                  isAppTypeLocked={
                    mode === 'publish-app' ||
                    mode === 'publish-website' ||
                    !!publishEditTarget
                  }
                />
              </Box>
            )}

          {viewerTabs.map((tab) => {
            const hideContentForDevHome =
              desktopViewMode === 'dev' &&
              devMode === 'home' &&
              !isNewTabWindow;
            // The selected tab is open by definition (it mounts with the
            // render that picks it); restored tabs still wait until then.
            const tabHasBeenOpened =
              activatedTabIds.has(tab?.tabId) ||
              (!!selectedTab?.tabId && tab?.tabId === selectedTab.tabId);
            // Skip mounting until the user opens the tab — restored background
            // tabs must not hit /render or start qortalRequest traffic.
            if (!tabHasBeenOpened) {
              return null;
            }
            const internalTabContent = renderInternalTab?.({
              hide: isNewTabWindow,
              isSelected: tab?.tabId === selectedTab?.tabId,
              tab,
            });
            if (internalTabContent) {
              const isInternalTabActive =
                tab?.tabId === selectedTab?.tabId &&
                !isNewTabWindow &&
                !hideContentForDevHome;
              return (
                <Box
                  key={tab?.tabId}
                  sx={{
                    display: isInternalTabActive ? 'flex' : 'none',
                    flex: 1,
                    flexDirection: 'column',
                    height: '100%',
                    minHeight: 0,
                    overflow: 'hidden',
                    width: '100%',
                    ...(!isInternalTabActive
                      ? {
                          left: '-200vw',
                          position: 'absolute',
                          top: 0,
                        }
                      : {}),
                  }}
                >
                  {internalTabContent}
                </Box>
              );
            }
            if (!iframeRefs.current[tab.tabId]) {
              iframeRefs.current[tab.tabId] = createRef();
            }
            const isTabActive =
              tab?.tabId === selectedTab?.tabId &&
              !isNewTabWindow &&
              !hideContentForDevHome;
            return (
              <Box
                key={tab?.tabId}
                sx={{
                  display: isTabActive ? 'flex' : 'none',
                  flex: isTabActive && !isMobile ? 1 : undefined,
                  flexDirection: 'column',
                  minHeight: 0,
                  overflow: 'hidden',
                  width: '100%',
                  ...(isMobile && isTabActive
                    ? {
                        bottom: 0,
                        left: 0,
                        position: 'absolute',
                        right: 0,
                        top: 0,
                      }
                    : {
                        height: isTabActive ? '100%' : 0,
                        ...(!isTabActive
                          ? {
                              left: '-200vw',
                              position: 'absolute',
                              top: 0,
                            }
                          : {}),
                      }),
                }}
              >
                <AppViewerContainer
                  app={tab}
                  customHeight="100%"
                  fillParent={isMobile}
                  hide={isNewTabWindow || hideContentForDevHome}
                  isDevMode={isLocalDevTab(tab)}
                  isSelected={isTabActive}
                  onScreen={show && isTabActive}
                  ref={iframeRefs.current[tab.tabId]}
                />
              </Box>
            );
          })}

          {isNewTabWindow &&
            desktopViewMode === 'apps' &&
            mode === 'viewer' && (
              <Box
                sx={{
                  display: 'flex',
                  flexDirection: 'column',
                  height: appsContentHeight,
                  overflow: 'auto',
                  pb: isMobile ? GO_TAB_BAR_SPACE : undefined,
                  touchAction: isMobile
                    ? SECTION_SURFACE_TOUCH_ACTION
                    : undefined,
                  width: '100%',
                }}
              >
                <Spacer height="30px" />

                <AppsHomeDesktop
                  availableQapps={availableQapps}
                  myApp={myApp}
                  myName={myName}
                  myWebsite={myWebsite}
                  myAddress={myAddress}
                  setMode={setMode}
                />
              </Box>
            )}

          {isNewTabWindow &&
            desktopViewMode === 'dev' &&
            devMode === 'viewer' && (
              <Box
                sx={{
                  display: 'flex',
                  flexDirection: 'column',
                  height: appsContentHeight,
                  overflow: 'auto',
                  pb: isMobile ? GO_TAB_BAR_SPACE : undefined,
                  touchAction: isMobile
                    ? SECTION_SURFACE_TOUCH_ACTION
                    : undefined,
                  width: '100%',
                }}
              >
                <Spacer height="30px" />

                <AppsDevModeHome
                  availableQapps={availableQapps}
                  myApp={null}
                  myName={myName}
                  myWebsite={null}
                  setMode={setDevMode}
                />
              </Box>
            )}
        </Box>
      </Box>

      <Dialog
        open={showCloseTabDialog}
        onClose={handleCloseTabDialogCancel}
        aria-labelledby="close-tab-dialog-title"
        aria-describedby="close-tab-dialog-description"
        PaperProps={{
          sx: getDialogPaperSx(theme, { maxWidth: 430 }),
        }}
      >
        <DialogTitle id="close-tab-dialog-title" sx={dialogTitleSx}>
          {t('question:permission.close_tab_confirmation', {
            postProcess: 'capitalizeFirstChar',
          })}
        </DialogTitle>
        <DialogContent sx={dialogContentSx}>
          <DialogContentText
            id="close-tab-dialog-description"
            sx={dialogContentTextSx}
          >
            {t('question:permission.close_tab_permission', {
              postProcess: 'capitalizeFirstChar',
            })}
          </DialogContentText>
          {pendingTabToRemove?.lockMessage && (
            <DialogContentText
              sx={{
                ...dialogContentTextSx,
                color: 'rgba(246,248,252,0.9)',
                fontWeight: 600,
                marginTop: 1.4,
              }}
            >
              {pendingTabToRemove.lockMessage}
            </DialogContentText>
          )}
        </DialogContent>
        <DialogActions sx={dialogActionsSx}>
          <Button
            onClick={handleCloseTabDialogCancel}
            variant="outlined"
            sx={getDialogSecondaryButtonSx(theme)}
          >
            {t('core:action.cancel', {
              postProcess: 'capitalizeFirstChar',
            })}
          </Button>
          <Button
            onClick={handleCloseTabDialogConfirm}
            variant="contained"
            autoFocus
            sx={getDialogDangerButtonSx()}
          >
            {t('question:permission.close_tab', {
              postProcess: 'capitalizeFirstChar',
            })}
          </Button>
        </DialogActions>
      </Dialog>

      <CustomizedSnackbars
        open={openSnack}
        setOpen={setOpenSnack}
        info={infoSnack}
        setInfo={setInfoSnack}
      />
    </AppsParent>
  );
};

/**
 * Memoized: Group renders many times while a chat opens or a section
 * switches, and none of that concerns the Apps screen (its library, the
 * Pinned home and every open Q-App behind them). Its own state, atoms and
 * events keep it live; Group hands it stable props (see where it is used).
 */
export const AppsDesktop = memo(AppsDesktopInner);
