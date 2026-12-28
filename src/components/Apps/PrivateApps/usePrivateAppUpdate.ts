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
  loadPrivateAppCurrentVersion,
  type PrivateAppCurrentVersion,
  pinnedPrivateAppVersion,
} from '../privateAppUpdate';

export type CurrentVersion = PrivateAppCurrentVersion & {
  status: 'loading' | 'ready' | 'failed';
};

/**
 * What an update of `app` starts from: whether the account may still publish
 * for its group, and the app name and logo it keeps. Its pin has both, as
 * long as it was opened here; else the published version is loaded, which is
 * the whole app.
 */
export const usePrivateAppUpdate = (app: PrivateAppTarget, address: string) => {
  const store = useStore();
  const [adminStatus, setAdminStatus] = useState<GroupAdminStatus>('checking');
  const [current, setCurrent] = useState<CurrentVersion>({
    appName: '',
    logo: null,
    status: 'loading',
  });
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const checkAdmin = useCallback(async () => {
    setAdminStatus('checking');
    const knownGroups = store.get(myGroupsWhereIAmAdminAtom) as
      | { groupId?: unknown }[]
      | null;
    const status = await checkGroupAdmin(app.groupId, address, {
      knownAdminGroupIds: (knownGroups ?? []).map((group) => group?.groupId),
    });
    if (isMountedRef.current) setAdminStatus(status);
  }, [address, app, store]);

  const loadCurrent = useCallback(async () => {
    const pinned = pinnedPrivateAppVersion(
      store.get(sortablePinnedAppsAtom) as unknown as PinnedApp[],
      app
    );
    const known = {
      appName: pinned?.appName ?? '',
      logo: pinned?.logo ?? null,
    };
    if (known.appName && known.logo) {
      setCurrent({ ...known, status: 'ready' });
      return;
    }
    setCurrent({ ...known, status: 'loading' });
    let published: PrivateAppCurrentVersion | null = null;
    try {
      published = await loadPrivateAppCurrentVersion(getBaseApiReact(), app);
    } catch (error) {
      console.error(error);
    }
    if (!isMountedRef.current) return;
    setCurrent(
      published
        ? {
            appName: published.appName || known.appName,
            logo: published.logo ?? known.logo,
            status: 'ready',
          }
        : { ...known, status: 'failed' }
    );
  }, [app, store]);

  useEffect(() => {
    void checkAdmin();
    void loadCurrent();
  }, [checkAdmin, loadCurrent]);

  return { adminStatus, checkAdmin, current, loadCurrent };
};
