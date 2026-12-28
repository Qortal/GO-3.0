import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useSavedAppsSync } from '../Apps/AppsLauncher/savedAppsSync';
import { useTakeInNewestSettings } from './useTakeInNewestSettings';

/** `no-copy`: nothing is saved on QDN for this account yet. */
export type RestoreSettingsOutcome = 'restored' | 'no-copy';

/**
 * Restore from QDN: the pinned apps, folders and bookmarks, and where each
 * stands, become exactly what the account last saved there, from the desktop
 * Hub or another phone. Changes made on this device that weren't saved are
 * dropped; the next save publishes the restored layout.
 *
 * The newest copy on QDN is read first, so a layout saved elsewhere after
 * this device signed in is the one restored, not the one read at sign-in.
 * A layout saved from here that the node doesn't list yet (it lists a new
 * publish once a block takes it) is restored from what this device saved.
 * A failure throws, with a translated message to show.
 */
export const useRestoreSettingsFromQdn = (
  address: string | null | undefined,
  name: string | null | undefined
) => {
  const savedApps = useSavedAppsSync();
  const takeInNewest = useTakeInNewestSettings(address, name);
  const { t } = useTranslation(['core']);

  return useCallback(async (): Promise<RestoreSettingsOutcome> => {
    // The node's own words ("network error", "Failed to fetch") are not
    // shown: they are English only and say nothing about the restore.
    const failure = t('core:launcher.restore_failed_text', {
      postProcess: 'capitalizeFirstChar',
    });
    if (!address || !name) throw new Error(failure);

    try {
      if ((await takeInNewest()) === 'not-listed') {
        // Saved from here, and not listed by the node yet.
        const base = await savedApps.readBase(address);
        if (!base?.hasCopy) return 'no-copy';
      }
    } catch (error) {
      console.error(error);
      throw new Error(failure);
    }
    let outcome: Awaited<ReturnType<typeof savedApps.revert>>;
    try {
      outcome = await savedApps.revert(address);
    } catch (error) {
      console.error(error);
      throw new Error(failure);
    }
    if (outcome === 'no-copy') return 'no-copy';
    if (outcome !== 'reverted') throw new Error(failure);
    return 'restored';
  }, [address, name, savedApps, t, takeInNewest]);
};
