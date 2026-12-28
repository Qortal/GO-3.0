import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { useAtom, useAtomValue } from 'jotai';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { appLockedAtom } from '../../atoms/presence';
import {
  dismissPublish,
  expandPublishWindow,
  forgetPublishes,
  getPublishWindowSnapshot,
  minimizePublishWindow,
  subscribePublishWindow,
  type PublishJob,
} from '../../qdn/publish/publishJobs';
import {
  executeEvent,
  subscribeToEvent,
  unsubscribeFromEvent,
} from '../../utils/events';
import {
  combinedProgress,
  isProcessing,
  percentText,
} from '../Transfers/publishWindowText';
import { taskWindowOpenAtom, type PublishIndicator } from './taskWindowState';

/** One that ended without everything published. */
const didNotGoThrough = (job: PublishJob) =>
  job.outcome === 'failed' || job.outcome === 'partial';

/** The failures a note was shown for: once each, wherever this is mounted. */
const told = new Set<string>();

/**
 * GO: the publishes it took over from Q-Apps (qdn/publish/publishJobs.ts), in
 * the ongoing transactions window. The window opens in place of the app's own
 * one when a publish starts, and goes again when all of it went through,
 * unless the person opened it. Closed, the publish goes on, and a failure is
 * said once where it can be seen.
 */
export function usePublishesInWindow(): PublishJob[] {
  const { t } = useTranslation(['core']);
  const snapshot = useSyncExternalStore(
    subscribePublishWindow,
    getPublishWindowSnapshot,
    getPublishWindowSnapshot
  );
  const jobs = useMemo(
    () => snapshot.jobs.filter((job) => job.shown),
    [snapshot.jobs]
  );
  const view = jobs.length ? snapshot.view : 'closed';
  const locked = useAtomValue(appLockedAtom);
  const [open, setOpen] = useAtom(taskWindowOpenAtom);
  const openedHereRef = useRef(false);
  const jobsRef = useRef(jobs);
  jobsRef.current = jobs;
  // Fired by App before it takes the account's screens away, this one too.
  useEffect(() => {
    subscribeToEvent('logout-event', forgetPublishes);
    return () => unsubscribeFromEvent('logout-event', forgetPublishes);
  }, []);
  const lastRef = useRef({ open: false, view: 'closed' as typeof view });

  useEffect(() => {
    // Nothing opens over the lock screen; it does once GO is unlocked.
    if (locked) return;
    const last = lastRef.current;
    lastRef.current = { open, view };
    if (open !== last.open) {
      if (!open) {
        openedHereRef.current = false;
        // Seen: only what can still be tried again stays.
        for (const job of jobsRef.current) {
          if (job.outcome !== 'running' && !job.canTryAgain) {
            dismissPublish(job.id);
          }
        }
        if (view === 'expanded') minimizePublishWindow();
      } else if (view === 'minimized') {
        expandPublishWindow();
      } else if (view === 'closed' && openedHereRef.current) {
        // It all went through in the moment the window took to open.
        openedHereRef.current = false;
        setOpen(false);
      }
      return;
    }
    if (view === last.view) return;
    if (view === 'expanded' && !open) {
      openedHereRef.current = true;
      setOpen(true);
    } else if (view === 'closed' && open && openedHereRef.current) {
      openedHereRef.current = false;
      setOpen(false);
    }
  }, [locked, open, setOpen, view]);

  useEffect(() => {
    if (locked) return;
    for (const job of jobs) {
      const key = `${job.id}:${job.finishedAt}`;
      if (!didNotGoThrough(job) || told.has(key)) continue;
      told.add(key);
      if (open || view === 'expanded') continue;
      executeEvent('openGlobalSnackBar', {
        message: t(
          job.canTryAgain
            ? 'core:qdn_publish.failed_note_try_again'
            : 'core:qdn_publish.failed_note',
          {
            app: job.appName,
            window: t('core:message.generic.ongoing_transactions', {
              postProcess: 'capitalizeFirstChar',
            }),
          }
        ),
        type: 'error',
      });
    }
  }, [jobs, locked, open, t, view]);

  return jobs;
}

/** What the ring around the account picture shows of them. */
export function publishIndicatorOf(
  jobs: PublishJob[]
): PublishIndicator | null {
  if (jobs.some((job) => didNotGoThrough(job))) {
    return { failed: true, fraction: null };
  }
  const running = jobs.filter((job) => job.outcome === 'running');
  if (!running.length) return null;
  return {
    failed: false,
    // Whole percents: the ring is written only when it moves.
    fraction: isProcessing(running)
      ? null
      : Math.floor(combinedProgress(running).fraction * 100) / 100,
  };
}

/** "Publishing to QDN, 82%", for who does not see the ring. */
export function publishIndicatorText(
  publish: PublishIndicator,
  t: TFunction
): string {
  if (publish.failed) return t('core:qdn_publish.title_failed');
  const title = t('core:qdn_publish.title_publishing');
  return publish.fraction == null
    ? title
    : `${title}, ${percentText(publish.fraction, t)}`;
}
