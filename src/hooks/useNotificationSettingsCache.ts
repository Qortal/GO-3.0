import { useCallback, useEffect, useRef } from 'react';
import { useSetAtom, useAtomValue, useStore } from 'jotai';
import { RESET } from 'jotai/utils';
import {
  notificationSettingsCacheAtom,
  globalNotificationSettingsAtom,
  globalNotificationFormAtom,
  memberGroupsAtom,
} from '../atoms/global';
import {
  getGroupNotificationStore,
  getGlobalNotificationSettings,
  migrateNotificationSettings,
  NOTIFICATION_SETTINGS_UPDATED_EVENT,
  type GroupNotificationStore,
} from '../utils/qChatNotificationSettings';
import { subscribeToEvent, unsubscribeFromEvent } from '../utils/events';
import { loadGlobalNotificationForm } from '../utils/qChatNotificationForm';

export interface NotificationSettingsCacheOptions {
  /** GO: the account signed in; Q-Chat settings' form is loaded for it. */
  account?: string;
  /**
   * GO: Group's `reticulumMembershipsAppliedKey`: '' until the chat engine
   * knows the account's group memberships, then a key for them.
   */
  membershipsAppliedKey?: string;
}

export function useNotificationSettingsCache(
  options: NotificationSettingsCacheOptions = {}
) {
  const account = options.account ?? '';
  const membershipsAppliedKey = options.membershipsAppliedKey ?? '';
  const setCache = useSetAtom(notificationSettingsCacheAtom);
  const setGlobalCache = useSetAtom(globalNotificationSettingsAtom);
  const memberGroups = useAtomValue(memberGroupsAtom);
  const cacheRef = useRef<Record<string, GroupNotificationStore>>({});
  const memberGroupIdsRef = useRef<Array<string | number>>([]);

  useEffect(() => {
    memberGroupIdsRef.current = (memberGroups || [])
      .map((g: any) => g?.groupId)
      .filter((id: any) => id !== undefined && id !== null);
  }, [memberGroups]);

  const refreshGlobal = useCallback(async () => {
    const global = await getGlobalNotificationSettings();
    setGlobalCache(global);
    return global;
  }, [setGlobalCache]);

  const refreshGroup = useCallback(
    async (groupId: string | number) => {
      const settings = await getGroupNotificationStore(groupId);
      cacheRef.current = {
        ...cacheRef.current,
        [String(groupId)]: settings,
      };
      setCache({ ...cacheRef.current });
    },
    [setCache]
  );

  useEffect(() => {
    const handler = (event: any) => {
      const groupId = event?.detail?.groupId;
      const settings = event?.detail?.settings;
      const globalSettings = event?.detail?.globalSettings;
      if (globalSettings && typeof globalSettings === 'object') {
        setGlobalCache(globalSettings);
        void refreshGlobal().catch(() => {});
        return;
      }
      if (groupId === undefined || groupId === null) return;
      if (settings && typeof settings === 'object') {
        cacheRef.current = {
          ...cacheRef.current,
          [String(groupId)]: settings,
        };
        setCache({ ...cacheRef.current });
      } else {
        void refreshGroup(groupId);
      }
    };
    subscribeToEvent(NOTIFICATION_SETTINGS_UPDATED_EVENT, handler);
    return () => {
      unsubscribeFromEvent(NOTIFICATION_SETTINGS_UPDATED_EVENT, handler);
    };
  }, [refreshGroup, refreshGlobal, setGlobalCache, setCache]);

  // GO: passes run one after another, so two never move the same group at
  // once.
  const passChainRef = useRef<Promise<void>>(Promise.resolve());
  // GO: the last pass left groups to move, or none has finished yet.
  const migrationPendingRef = useRef(true);

  // One pass: run migration, then populate global + per-group caches.
  //
  // The pass is NOT gated on `needsNotificationMigration`. That only asks
  // whether the global key exists, so once any pass had written it the gate
  // closed for good — including for the groups that pass could not migrate
  // because their channel list had not loaded yet. Their legacy mute then sat
  // unapplied until some later session, and mentions in those groups notified in
  // the meantime. `migrateNotificationSettings` is idempotent: it skips every
  // group that already carries its marker and returns which ones are still
  // unresolved, so calling it on each load is what retries them.
  const runPass = useCallback(
    (
      ids: Array<string | number>,
      isCancelled: () => boolean,
      onlyIfPending = false
    ) => {
      const pass = passChainRef.current.then(async () => {
        if (isCancelled()) return;
        if (onlyIfPending && !migrationPendingRef.current) return;
        try {
          const result = await migrateNotificationSettings(ids);
          migrationPendingRef.current = result?.complete !== true;
        } catch (error) {
          // Migration is best-effort; continue with defaults if it fails.
          console.error('Failed to migrate notification settings:', error);
        }
        if (isCancelled()) return;
        const global = await getGlobalNotificationSettings();
        if (isCancelled()) return;
        setGlobalCache(global);

        const entries: Record<string, GroupNotificationStore> = {};
        for (const id of ids) {
          const store = await getGroupNotificationStore(id);
          if (isCancelled()) return;
          entries[String(id)] = store;
        }
        if (isCancelled()) return;
        cacheRef.current = entries;
        setCache({ ...entries });
      });
      passChainRef.current = pass.catch((error) => {
        console.error('Failed to load notification settings:', error);
      });
    },
    [setCache, setGlobalCache]
  );

  useEffect(() => {
    const ids = memberGroupIdsRef.current;
    if (!ids.length) return;
    let cancelled = false;
    runPass(ids, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [memberGroups, runPass]);

  // GO: the chat engine lists a group's channels only once it knows the
  // account's memberships, which Group applies a while after the group list
  // loads. The pass the list started usually runs first and cannot move a
  // group whose old mute or Mentions switch needs those channels, and an
  // unchanged list keeps its identity, so nothing ran the pass again. Run it
  // once more when the memberships are in, while groups are left to move.
  useEffect(() => {
    if (!membershipsAppliedKey) return;
    const ids = memberGroupIdsRef.current;
    if (!ids.length) return;
    let cancelled = false;
    runPass(ids, () => cancelled, true);
    return () => {
      cancelled = true;
    };
  }, [membershipsAppliedKey, runPass]);

  // GO: the Notifications page of Q-Chat settings shows the account's own
  // choices (utils/qChatNotificationForm): load them for each account. A
  // form applied while they load is newer and stays.
  const jotaiStore = useStore();
  useEffect(() => {
    jotaiStore.set(globalNotificationFormAtom, RESET);
    if (!account) return;
    let cancelled = false;
    const before = jotaiStore.get(globalNotificationFormAtom);
    void loadGlobalNotificationForm()
      .then((form) => {
        if (cancelled) return;
        if (jotaiStore.get(globalNotificationFormAtom) !== before) return;
        jotaiStore.set(globalNotificationFormAtom, form);
      })
      .catch((error) => {
        console.error('Failed to load notification settings form:', error);
      });
    return () => {
      cancelled = true;
    };
  }, [account, jotaiStore]);

  // GO: no 30 s tick and no visibility listener here. Hub's unread atoms
  // read such a tick to end timed mutes; GO's do not, and ChatGroup draws a
  // mute's end with its own timer (getNextMuteExpiry), so a tick would only
  // wake the phone twice a minute for nothing.
}
