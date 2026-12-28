import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from 'jotai';
import { getBaseApiReact } from '../../../App';
import {
  myGroupsWhereIAmAdminAtom,
  sortablePinnedAppsAtom,
} from '../../../atoms/global';
import type { PinnedApp } from '../../../utils/pinnedAppsSettings';
import type { PrivateAppTarget } from '../privateAppMetadata';
import {
  checkGroupAdmin,
  type GroupAdminStatus,
  isPinnedVersionCurrent,
  loadPrivateAppCurrentVersion,
  type PrivateAppCurrentVersion,
  pinnedPrivateAppVersion,
} from '../privateAppUpdate';

export type CurrentVersion = PrivateAppCurrentVersion & {
  /** Only a ready one is what is published now; until then it is a guess. */
  status: 'loading' | 'ready' | 'failed';
};

/**
 * What an update of `app` starts from: whether the account may still publish
 * for its group, and the app name and logo it keeps. Its pin fills them in at
 * once, but may be older than what is published now. Unless it surely is not,
 * the published version is read, which is the whole app.
 */
export const usePrivateAppUpdate = (
  app: PrivateAppTarget,
  address: string,
  /** When the version that is out now was published, if the node said so. */
  publishedAt: number | null,
  /** Nothing is asked for a group that may not be the app's any more. */
  isGroupKnown: boolean
) => {
  const store = useStore();
  const pinnedVersion = useCallback(
    () =>
      pinnedPrivateAppVersion(
        store.get(sortablePinnedAppsAtom) as unknown as PinnedApp[],
        app
      ),
    [app, store]
  );

  // Answers say what they are for: one about another group or version, asked
  // before the node named the ones of now, counts for nothing.
  const [admin, setAdmin] = useState<{
    groupId: number;
    status: GroupAdminStatus;
  } | null>(null);
  const adminRequestRef = useRef(0);
  const checkAdmin = useCallback(async () => {
    const { groupId } = app;
    const request = ++adminRequestRef.current;
    setAdmin({ groupId, status: 'checking' });
    const knownGroups = store.get(myGroupsWhereIAmAdminAtom) as
      | { groupId?: unknown }[]
      | null;
    const status = await checkGroupAdmin(groupId, address, {
      knownAdminGroupIds: (knownGroups ?? []).map((group) => group?.groupId),
    });
    if (request === adminRequestRef.current) setAdmin({ groupId, status });
  }, [address, app, store]);

  const version = `${app.groupId}/${publishedAt}`;
  const [firstFilling] = useState(pinnedVersion);
  const [loaded, setLoaded] = useState<{
    version: string;
    app: PrivateAppCurrentVersion | null;
  } | null>(null);
  const readRef = useRef('');
  const loadRequestRef = useRef(0);
  const loadCurrent = useCallback(async () => {
    const request = ++loadRequestRef.current;
    readRef.current = '';
    setLoaded((previous) => previous && { ...previous, version: '' });
    let current: PrivateAppCurrentVersion | null = null;
    const pinned = pinnedVersion();
    if (isPinnedVersionCurrent(pinned, publishedAt)) {
      current = pinned;
    } else {
      try {
        current = await loadPrivateAppCurrentVersion(getBaseApiReact(), app);
      } catch (error) {
        console.error(error);
      }
    }
    if (request !== loadRequestRef.current) return;
    if (current) readRef.current = version;
    setLoaded({ version, app: current });
  }, [app, pinnedVersion, publishedAt, version]);

  useEffect(() => {
    if (isGroupKnown) void checkAdmin();
  }, [checkAdmin, isGroupKnown]);
  useEffect(() => {
    // Not again each time the window is opened: it is the whole app.
    const hasRead = !!publishedAt && readRef.current === version;
    if (isGroupKnown && !hasRead) void loadCurrent();
  }, [isGroupKnown, loadCurrent, publishedAt, version]);

  const isLoaded = isGroupKnown && loaded?.version === version;
  const known = isLoaded ? loaded.app : (loaded?.app ?? firstFilling);
  const current: CurrentVersion = {
    appName: known?.appName ?? '',
    logo: known?.logo ?? null,
    status: !isLoaded ? 'loading' : loaded.app ? 'ready' : 'failed',
  };
  const adminStatus: GroupAdminStatus =
    isGroupKnown && admin?.groupId === app.groupId ? admin.status : 'checking';

  return { adminStatus, checkAdmin, current, loadCurrent };
};
