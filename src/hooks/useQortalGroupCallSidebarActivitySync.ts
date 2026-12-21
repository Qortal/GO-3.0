import { useEffect, useMemo, useState } from 'react';
import { useAtomValue, useSetAtom } from 'jotai';
import {
  memberGroupsAtom,
  qortalGroupMeshCallActiveAtom,
  qortalGroupMeshCallMaxParticipantsAtom,
  qortalGroupMeshCallParticipantCountAtom,
} from '../atoms/global';
import { sharePlainRecord } from '../components/Group/reticulumSummaryRefresh';

/**
 * A watch list that was not accepted (call stack not loaded yet, or no
 * context) is sent again after these delays.
 */
export const WATCHED_GROUP_IDS_RESEND_DELAYS_MS = [2_000, 10_000, 30_000];
/**
 * Back on screen, the watch list is sent again this long after, so it adds
 * nothing to the resume itself.
 */
export const WATCHED_GROUP_IDS_RESEND_AFTER_SHOWN_MS = 3_000;

/**
 * Registers member group ids with Electron main and subscribes to debounced mesh activity
 * so the groups list can show call indicators. Lives under GroupCallProvider (not GroupList)
 * so it runs whenever the user is authenticated — GroupList is unmounted on home/directs.
 */
export function useQortalGroupCallSidebarActivitySync(): void {
  const groups = useAtomValue(memberGroupsAtom);
  const [presenceTransportReadyTick, setPresenceTransportReadyTick] =
    useState(0);
  const setMeshCallActive = useSetAtom(qortalGroupMeshCallActiveAtom);
  const setMeshCallParticipantCount = useSetAtom(
    qortalGroupMeshCallParticipantCountAtom
  );
  const setMeshCallMaxParticipants = useSetAtom(
    qortalGroupMeshCallMaxParticipantsAtom
  );

  // Keyed on the ids, not the list: a new group list with the same groups
  // (every group message, reconnect or poll) sends nothing again.
  const watchedKey = useMemo(() => {
    const out: number[] = [];
    for (const g of groups) {
      const id = g?.groupId;
      if (id === undefined || id === null || id === '0') continue;
      const n = Number(id);
      if (Number.isFinite(n) && n > 0) out.push(n);
    }
    out.sort((a, b) => a - b);
    return out.join(',');
  }, [groups]);
  const watchedQortalGroupNumericIds = useMemo(
    () => (watchedKey ? watchedKey.split(',').map(Number) : []),
    [watchedKey]
  );

  useEffect(() => {
    const unsub = window.presence?.onStarted?.(() => {
      setPresenceTransportReadyTick((tick) => tick + 1);
    });
    return () => {
      unsub?.();
    };
  }, []);

  useEffect(() => {
    const api = window.groupCall;
    if (!api?.onQortalGroupCallActivity || !api.setWatchedQortalGroupIds) {
      return;
    }
    // Equal snapshots keep the current maps, so the group rows and Group do
    // not re-render on every activity emit.
    const unsub = api.onQortalGroupCallActivity(
      ({
        activeByGroupId,
        participantCountByGroupId,
        maxParticipantsByGroupId,
      }) => {
        setMeshCallActive((previous) =>
          sharePlainRecord(previous, activeByGroupId ?? {})
        );
        setMeshCallParticipantCount((previous) =>
          sharePlainRecord(previous, participantCountByGroupId ?? {})
        );
        setMeshCallMaxParticipants((previous) =>
          sharePlainRecord(previous, maxParticipantsByGroupId ?? {})
        );
      }
    );
    return () => {
      unsub();
      // Do not clear watched ids here: it races with React Strict remounts and leaves main
      // with an empty watch set until the next setWatchedQortalGroupIds, hiding sidebar call icons.
      setMeshCallActive((previous) => sharePlainRecord(previous, {}));
      setMeshCallParticipantCount((previous) => sharePlainRecord(previous, {}));
      setMeshCallMaxParticipants((previous) => sharePlainRecord(previous, {}));
    };
  }, [
    setMeshCallActive,
    setMeshCallMaxParticipants,
    setMeshCallParticipantCount,
  ]);

  useEffect(() => {
    const api = window.groupCall;
    if (!api?.setWatchedQortalGroupIds) {
      return;
    }
    let cancelled = false;
    let failedSends = 0;
    let resendTimer: ReturnType<typeof setTimeout> | null = null;
    const clearResend = () => {
      if (resendTimer) clearTimeout(resendTimer);
      resendTimer = null;
    };
    // A list that was not accepted is sent again: before, any new group list
    // (now only a change of ids) also sent it again.
    const scheduleResend = () => {
      const delay = WATCHED_GROUP_IDS_RESEND_DELAYS_MS[failedSends];
      failedSends += 1;
      if (delay === undefined || resendTimer) return;
      resendTimer = setTimeout(() => {
        resendTimer = null;
        if (!cancelled) send();
      }, delay);
    };
    const send = () => {
      clearResend();
      void api
        .setWatchedQortalGroupIds(watchedQortalGroupNumericIds)
        .then((result) => {
          if (cancelled) return;
          if (!result?.success) {
            scheduleResend();
            return;
          }
          failedSends = 0;
          setMeshCallActive((previous) =>
            sharePlainRecord(previous, result.activeByGroupId ?? {})
          );
          setMeshCallParticipantCount((previous) =>
            sharePlainRecord(previous, result.participantCountByGroupId ?? {})
          );
          setMeshCallMaxParticipants((previous) =>
            sharePlainRecord(previous, result.maxParticipantsByGroupId ?? {})
          );
        })
        .catch(() => {
          if (!cancelled) scheduleResend();
        });
    };
    // Back on screen: send the same list again (cheap, and equal answers
    // change nothing), in case main lost its watch set meanwhile. A few
    // seconds later, not during the resume, and not if hidden again.
    let shownTimer: ReturnType<typeof setTimeout> | null = null;
    const clearShown = () => {
      if (shownTimer) clearTimeout(shownTimer);
      shownTimer = null;
    };
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') {
        clearShown();
        return;
      }
      if (shownTimer) return;
      shownTimer = setTimeout(() => {
        shownTimer = null;
        if (cancelled || document.visibilityState !== 'visible') return;
        failedSends = 0;
        send();
      }, WATCHED_GROUP_IDS_RESEND_AFTER_SHOWN_MS);
    };
    send();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      cancelled = true;
      clearResend();
      clearShown();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [
    presenceTransportReadyTick,
    setMeshCallActive,
    setMeshCallMaxParticipants,
    setMeshCallParticipantCount,
    watchedQortalGroupNumericIds,
  ]);
}
