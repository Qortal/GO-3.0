import { useCallback } from 'react';
import { useSetAtom } from 'jotai';
import { settingsQDNLastUpdatedAtom } from '../../atoms/global';
import {
  getExtSavedSettings as getPublish,
  getExtSavedSettingsRecord as getPublishRecord,
} from '../../hooks/qdnSavedSettings';
import {
  rememberedSettingsCopy,
  rememberSettingsCopy,
} from '../../hooks/qdnSettingsCopy';
import { getPinnedAppsAccount } from '../../utils/pinnedAppsStorage';
import { useSavedAppsSync } from '../Apps/AppsLauncher/savedAppsSync';

/** `not-listed`: the node lists no settings of this account. */
export type NewestSettingsOutcome = 'read' | 'not-listed';

/**
 * Reads the account's settings on QDN again and, when they are newer than the
 * ones read here before (saved from the desktop Hub or another phone since),
 * takes them in item by item, as sign-in does. A copy that is known already is
 * not fetched again. Throws when the node or the settings can't be read.
 */
export const useTakeInNewestSettings = (
  address: string | null | undefined,
  name: string | null | undefined
) => {
  const savedApps = useSavedAppsSync();
  const setSettingsQdnLastUpdated = useSetAtom(settingsQDNLastUpdatedAtom);

  return useCallback(async (): Promise<NewestSettingsOutcome> => {
    if (!address || !name) throw new Error('no account to read settings of');
    const record = await getPublishRecord(name);
    if (!record.hasPublishRecord) return 'not-listed';
    let copy = rememberedSettingsCopy(address);
    // Only a copy newer than the one read here: a node that is behind may
    // answer with an older one.
    if (!copy || record.timestamp > copy.updated) {
      const settings = await getPublish(name);
      if (!settings) throw new Error('the settings could not be read');
      copy = { settings, updated: record.timestamp };
      rememberSettingsCopy(address, copy);
      // The time shown is the signed-in account's.
      if (getPinnedAppsAccount() === address) {
        setSettingsQdnLastUpdated(record.timestamp || 0);
      }
    }
    const known = (await savedApps.readBase(address))?.updated ?? null;
    if (known === null || copy.updated > known) {
      // What Revert goes back to becomes this copy.
      const taken = await savedApps.takeIn(address, copy);
      if (!taken) throw new Error('the settings could not be taken in');
    }
    return 'read';
  }, [address, name, savedApps, setSettingsQdnLastUpdated]);
};
