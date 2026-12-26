import { useEffect, useRef } from 'react';
import { Capacitor } from '@capacitor/core';
import { getDefaultStore } from 'jotai';
import { QortalBackground } from '../plugins/QortalBackground';
import { appUpdateCheckAtom, isUndecided } from './appUpdateAtoms';
import {
  announceOfferedUpdate,
  checkForAppUpdate,
  openAppUpdateWindow,
  restoreAppUpdate,
  resumeInstall,
} from './appUpdateController';
import { UPDATE_ALERT_TYPE } from './appUpdateNotice';

const MINUTE_MS = 60_000;
/** Startup is busy enough without a QDN search competing with it. */
const FIRST_CHECK_DELAY_MS = 25_000;
const CHECK_INTERVAL_MS = 6 * 60 * MINUTE_MS;
/** After a look that did not tell; the last one from then on. */
const RETRY_DELAYS_MS = [1, 5, 15, 30, 60].map((count) => count * MINUTE_MS);

/**
 * Watches the publishing name for a newer build: shortly after launch and
 * every six hours after that; sooner when a look failed, and once more when
 * the network or GO itself is back.
 */
function useUpdateChecks(): void {
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined;
    const store = getDefaultStore();
    let retries = 0;
    let timer = 0;

    const schedule = (delayMs: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void checkForAppUpdate(), delayMs);
    };

    // Every look counts, also one from the Updates screen.
    const stopWatching = store.sub(appUpdateCheckAtom, () => {
      const check = store.get(appUpdateCheckAtom);
      if (check.status === 'checking' || !check.checkedAt) return;
      if (!isUndecided(check)) {
        retries = 0;
        schedule(CHECK_INTERVAL_MS);
        return;
      }
      schedule(RETRY_DELAYS_MS[Math.min(retries, RETRY_DELAYS_MS.length - 1)]);
      retries += 1;
    });

    const checkAgain = () => {
      retries = 0;
      void checkForAppUpdate();
    };
    const onOnline = () => {
      if (isUndecided(store.get(appUpdateCheckAtom))) checkAgain();
    };
    const onVisible = () => {
      if (document.hidden) return;
      // Whatever else happens on the way back, an update waiting on Android's
      // install permission asks again first: the trip to settings is the
      // reason the app was in the background.
      void resumeInstall();
      const check = store.get(appUpdateCheckAtom);
      if (!check.checkedAt) return;
      const age = Date.now() - check.checkedAt;
      if (age > (isUndecided(check) ? MINUTE_MS : CHECK_INTERVAL_MS))
        checkAgain();
    };

    void restoreAppUpdate();
    schedule(FIRST_CHECK_DELAY_MS);
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      window.clearTimeout(timer);
      stopWatching();
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
}

/** Opens the Updates screen for a tap on GO's news of an update, once GO is unlocked. */
function useUpdateAlertTaps(unlocked: boolean): void {
  const unlockedRef = useRef(unlocked);
  unlockedRef.current = unlocked;
  const tappedRef = useRef(false);

  useEffect(() => {
    if (!unlocked) return;
    announceOfferedUpdate();
    if (!tappedRef.current) return;
    tappedRef.current = false;
    openAppUpdateWindow();
  }, [unlocked]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined;
    let stopped = false;
    let listener: { remove: () => void } | null = null;

    const onTap = (type: string | undefined): boolean => {
      if (type !== UPDATE_ALERT_TYPE) return false;
      if (unlockedRef.current) openAppUpdateWindow();
      else tappedRef.current = true;
      return true;
    };

    void (async () => {
      try {
        const added = await QortalBackground.addListener(
          'alertNotificationAction',
          (event) => void onTap(event.type)
        );
        if (stopped) {
          added.remove();
          return;
        }
        listener = added;
        // The tap that started GO.
        const pending = await QortalBackground.getPendingAlertNotification();
        if (!stopped && onTap(pending?.type)) {
          await QortalBackground.clearPendingAlertNotification();
        }
      } catch {
        /* the Updates screen is in the account menu too */
      }
    })();

    return () => {
      stopped = true;
      listener?.remove();
    };
  }, []);
}

/** @param unlocked someone is signed in and GO is not locked */
export const useAppUpdateWatcher = (unlocked: boolean): void => {
  useUpdateChecks();
  useUpdateAlertTaps(unlocked);
};
