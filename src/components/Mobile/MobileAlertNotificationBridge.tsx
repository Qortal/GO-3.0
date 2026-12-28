import { useEffect, useRef } from 'react';
import { useStore } from 'jotai';
import { rawWalletAtom } from '../../atoms/global';
import { isPendingDeepLinkFresh } from '../../lib/appLock';
import { QortalBackground } from '../../plugins/QortalBackground';
import { executeEvent } from '../../utils/events';
import { rawNow } from '../../utils/goClock';
import { openNotificationPayload } from '../../utils/openNotificationPayload';
import { isCapacitor } from '../../utils/platform';

type TappedAlert = {
  target?: string;
  fromAddress?: string;
  type?: string;
  at?: number;
};

const readTarget = (target: string | undefined): any => {
  try {
    return target ? JSON.parse(target) : undefined;
  } catch {
    return undefined;
  }
};

/** Opens what a tapped tray alert is about, in the account it was for. */
const openFromAlert = (
  alert: TappedAlert | undefined,
  myAddress: string | undefined
) => {
  const payload = readTarget(alert?.target);
  // Left in the tray by another account: here its chat would be written to
  // under the wrong name.
  if (payload?.account && payload.account !== myAddress) return;
  if (alert?.type === 'direct' || payload?.reticulumDirectMessage) {
    // Only the address: native code's own alert has no more, and the name
    // over a chat comes from GO, not from what another app may send here.
    const from = alert?.fromAddress?.trim();
    if (from) executeEvent('openDirectMessage', { from });
    return;
  }
  openNotificationPayload(payload, { navigateIfAlreadyOpen: true });
};

export const MobileAlertNotificationBridge = () => {
  const handledPendingRef = useRef(false);
  const store = useStore();

  useEffect(() => {
    if (!isCapacitor()) return undefined;

    let listenerHandle: { remove: () => void } | null = null;
    const myAddress = () => store.get(rawWalletAtom)?.address0;

    const clearPending = async () => {
      try {
        await QortalBackground.clearPendingAlertNotification();
      } catch {
        // ignore — plugin may be unavailable during web dev
      }
    };

    const consumePending = async () => {
      if (handledPendingRef.current) return;
      try {
        const pending = await QortalBackground.getPendingAlertNotification();
        handledPendingRef.current = true;
        // Tapped on the login screen it waited for the login, but not longer
        // than a link does. By the phone's own clock, which stamped it.
        if (isPendingDeepLinkFresh(pending?.at ?? null, rawNow())) {
          openFromAlert(pending, myAddress());
        }
        await clearPending();
      } catch {
        // ignore — plugin may be unavailable during web dev
      }
    };

    void QortalBackground.addListener('alertNotificationAction', (event) => {
      openFromAlert(event, myAddress());
      handledPendingRef.current = true;
      void clearPending();
    }).then((handle) => {
      listenerHandle = handle;
      void consumePending();
    });

    return () => {
      listenerHandle?.remove();
    };
  }, [store]);

  return null;
};
