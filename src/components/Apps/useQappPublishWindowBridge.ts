import { type RefObject, useEffect } from 'react';
import { useStore } from 'jotai';
import {
  noteAppGone,
  noteAppWindow,
  QDN_PUBLISH_APP_WINDOW_EVENT,
  type AppWindowCommandDetail,
} from '../../qdn/publish/publishJobs';
import {
  qappFullScreenOnHoldAtom,
  qappFullScreenTabAtom,
} from '../Mobile/mobileQappFrame';
import { subscribeToEvent, unsubscribeFromEvent } from '../../utils/events';
import {
  parseQappPublishUiReport,
  qappPublishUiCommand,
} from '../../utils/qappPublishUi';

/** The frame says within a second or two what it gave back to the app. */
const GIVEN_BACK_WAIT_MS = 5_000;

/**
 * One Q-App tab's end of GO's publish window: GO's "hide" and "release" go
 * to this tab's frame (utils/qappPublishUi.ts runs there), and the frame's
 * answer comes back to the publish store. Answers are taken only from this
 * tab's own frame window. A full screen the app has when GO takes a publish
 * over is on hold until that is done and the app has its window back: GO's
 * bars are the way out of the app, and the only sign of the publish.
 */
export function useQappPublishWindowBridge(
  iframeRef: RefObject<HTMLIFrameElement | null> | null | undefined,
  tabId: string | undefined
): void {
  const store = useStore();
  useEffect(() => {
    if (!tabId || !iframeRef) return undefined;

    // The publishes the full screen is on hold for, and those the app's own
    // window is hidden for.
    const heldFor = new Set<string>();
    const hiddenFor = new Set<string>();
    const timers = new Set<number>();
    const hold = (jobId: string) => {
      heldFor.add(jobId);
      if (store.get(qappFullScreenTabAtom) === tabId) {
        store.set(qappFullScreenOnHoldAtom, tabId);
      }
    };
    const endHold = () =>
      store.set(qappFullScreenOnHoldAtom, (current) =>
        current === tabId ? null : current
      );
    const givenBack = (jobId: string) => {
      hiddenFor.delete(jobId);
      if (heldFor.delete(jobId) && heldFor.size === 0) endHold();
    };

    const onCommand = (event: Event) => {
      const detail = (event as CustomEvent<AppWindowCommandDetail>).detail;
      if (!detail || detail.tabId !== tabId) return;
      if (detail.command === 'hide') {
        hold(detail.jobId);
      } else if (!hiddenFor.has(detail.jobId)) {
        givenBack(detail.jobId);
      } else {
        // A page that was loaded again meanwhile has nothing to give back,
        // and says nothing.
        const timer = window.setTimeout(() => {
          timers.delete(timer);
          givenBack(detail.jobId);
        }, GIVEN_BACK_WAIT_MS);
        timers.add(timer);
      }
      const iframe = iframeRef.current;
      if (!iframe?.contentWindow || !iframe.src) return;
      let targetOrigin: string;
      try {
        const url = new URL(iframe.src);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
        targetOrigin = url.origin;
      } catch {
        return;
      }
      try {
        iframe.contentWindow.postMessage(
          qappPublishUiCommand(detail.command, detail.jobId),
          targetOrigin
        );
      } catch {
        /* the frame is going away */
      }
    };

    const onMessage = (event: MessageEvent) => {
      const frameWindow = iframeRef.current?.contentWindow;
      if (!frameWindow || event.source !== frameWindow) return;
      const report = parseQappPublishUiReport(event.data);
      if (!report) return;
      if (report.event === 'hidden' || report.event === 'none') {
        noteAppWindow(report.jobId, report.event, tabId);
      }
      if (report.event === 'hidden') {
        hiddenFor.add(report.jobId);
        hold(report.jobId);
      } else if (report.event !== 'none') givenBack(report.jobId);
    };

    subscribeToEvent(QDN_PUBLISH_APP_WINDOW_EVENT, onCommand);
    window.addEventListener('message', onMessage);
    return () => {
      unsubscribeFromEvent(QDN_PUBLISH_APP_WINDOW_EVENT, onCommand);
      window.removeEventListener('message', onMessage);
      timers.forEach((timer) => window.clearTimeout(timer));
      endHold();
    };
  }, [iframeRef, store, tabId]);

  // The tab was closed: its app waits for nothing any more.
  useEffect(() => {
    if (!tabId) return undefined;
    return () => noteAppGone(tabId);
  }, [tabId]);
}
