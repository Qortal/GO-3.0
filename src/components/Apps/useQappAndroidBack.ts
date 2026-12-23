import { useEffect, useRef } from 'react';
import { useStore } from 'jotai';
import { navigationControllerAtom } from '../../atoms/global';
import {
  BACK_PRIORITY,
  continueAndroidBack,
  useAndroidBack,
} from '../../utils/androidBack';
import { executeEvent } from '../../utils/events';
import {
  askQappToTakeBack,
  isQappBackPending,
  qappListensForBack,
} from './qappBack';

/**
 * Above `detail`, so the app on screen gets the press before any
 * conversation; below every overlay, menu and dialog GO draws over it.
 */
export const QAPP_BACK_PRIORITY = BACK_PRIORITY.detail + 5;

/**
 * An app that returns to the page it was sent back from within this time most
 * likely did it by itself: its start page forwards to another one.
 */
export const QAPP_BOUNCE_MS = 1000;

/**
 * Back leaves such an app only if pressed again this soon after. Someone who
 * reopened the page with a quick tap looks the same to GO, and a later Back
 * from it must go back a page again.
 */
export const QAPP_BOUNCE_LEAVE_MS = 5000;

/** The tab's entry in navigationControllerAtom (useQortalMessageListener). */
type QappNavigation = {
  pageIndex?: number;
  hasBack?: boolean;
  currentLink?: string;
};

/** A page of an app: its place in the app's history and its address. */
type QappPage = Pick<QappNavigation, 'pageIndex' | 'currentLink'>;

const isSamePage = (a: QappPage | undefined, b: QappPage | undefined) =>
  Boolean(a && b) &&
  a?.pageIndex === b?.pageIndex &&
  a?.currentLink === b?.currentLink;

/**
 * Android Back while a Q-App is on screen: the app's own layers first (if it
 * asked for that, see qappBack.ts), then a page back in the app. With no page
 * to go back to, the press goes on to Home as anywhere else in GO.
 *
 * @param tabId the tab whose app is on screen, or null when none is.
 */
export function useQappAndroidBack(
  tabId: string | null,
  getFrame: (tabId: string) => HTMLIFrameElement | null | undefined
): void {
  const store = useStore();
  const tabIdRef = useRef(tabId);
  tabIdRef.current = tabId;
  // The page an app came straight back to after the last Back, and when.
  const bounceRef = useRef<{ tabId: string; page: QappPage; at: number }>(null);
  const stopWatchingRef = useRef<() => void>(() => undefined);

  useEffect(
    () => () => {
      tabIdRef.current = null;
      stopWatchingRef.current();
    },
    []
  );

  // Read at the press: subscribing would draw the Apps screen again each time
  // an open app reports a navigation.
  const navigationOf = (id: string): QappNavigation | undefined =>
    (
      store.get(navigationControllerAtom) as Record<
        string,
        QappNavigation | undefined
      >
    )?.[id];

  /** Notes the page Back leaves if the app returns to it by itself. */
  const watchForBounce = (id: string, from: QappPage) => {
    stopWatchingRef.current();
    const until = Date.now() + QAPP_BOUNCE_MS;
    let left = false;
    const stop = store.sub(navigationControllerAtom, () => {
      if (Date.now() > until) {
        stop();
        return;
      }
      const now = navigationOf(id);
      if (!now) return;
      if (now.pageIndex !== from.pageIndex) left = true;
      else if (left && isSamePage(now, from)) {
        bounceRef.current = { tabId: id, page: from, at: Date.now() };
        stop();
      }
    });
    stopWatchingRef.current = stop;
  };

  /** Sends the app back a page; false when there is none to go back to. */
  const goBackAPage = (id: string): boolean => {
    const from = navigationOf(id);
    if (!from?.hasBack) return false;
    // An app whose start page forwards to another one comes straight back
    // from it. Going back again would do the same for ever, so Back leaves.
    const bounce = bounceRef.current;
    bounceRef.current = null;
    if (
      bounce?.tabId === id &&
      isSamePage(bounce.page, from) &&
      Date.now() - bounce.at <= QAPP_BOUNCE_LEAVE_MS
    ) {
      return false;
    }
    watchForBounce(id, {
      pageIndex: from.pageIndex,
      currentLink: from.currentLink,
    });
    executeEvent(`navigateBackApp-${id}`, {});
    return true;
  };

  useAndroidBack(
    () => {
      const id = tabIdRef.current;
      if (!id) return false;
      if (!qappListensForBack(id)) return goBackAPage(id);
      // Still waiting for the app's answer to the last press.
      if (isQappBackPending(id)) return true;
      void askQappToTakeBack(id, getFrame(id)).then((consumed) => {
        // Left meanwhile (another section or tab, or the tab closed): the
        // press was for the app that was on screen, not for what is there now.
        if (consumed || tabIdRef.current !== id) return;
        if (!goBackAPage(id)) continueAndroidBack(QAPP_BACK_PRIORITY);
      });
      return true;
    },
    { priority: QAPP_BACK_PRIORITY, enabled: tabId !== null }
  );
}
