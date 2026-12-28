import { useCallback, useEffect, useRef } from 'react';
import { useAtomValue, useStore } from 'jotai';
import { useTranslation } from 'react-i18next';
import {
  isUsingImportExportSettingsAtom,
  sortablePinnedAppsAtom,
  userInfoAtom,
} from '../../../atoms/global';
import {
  savedAppsStateAtom,
  useHasUnsavedSavedApps,
} from '../../Apps/AppsLauncher/savedAppsSync';
import { savingSettingsAtom } from '../../Save/savingSettings';
import { useSaveSettingsToQdn } from '../../Save/useSaveSettingsToQdn';
import { useTakeInNewestSettings } from '../../Save/useTakeInNewestSettings';
import { executeEvent } from '../../../utils/events';
import { goBookmarksStateAtom } from '../goLauncher/goLauncherStore';
import {
  type LayoutCounts,
  useCanRestoreLayout,
} from '../goLauncher/RestoreLayoutFromQdn';

/** How old the last look at QDN may be when the Apps window comes up. */
export const LAYOUT_CHECK_MS = 60_000;
/** The same for the sheet, where the user came to see how it stands. */
export const LAYOUT_SHEET_CHECK_MS = 10_000;

/**
 * QDN is asked again whether the account's layout was saved from another
 * device since: when the Apps window comes on screen (GO coming back to the
 * front with it too) and when the sheet opens. A newer one is taken in, as at
 * sign-in; else the tick would say "synced" to what QDN no longer holds.
 */
function useCheckLayoutOnQdn(
  address: string,
  name: string,
  { isSheetOpen, isShown }: { isSheetOpen: boolean; isShown: boolean }
) {
  const store = useStore();
  const saved = useAtomValue(savedAppsStateAtom);
  const isUsingImportExport = useAtomValue(isUsingImportExportSettingsAtom);
  const takeInNewest = useTakeInNewestSettings(address, name);
  const lastRef = useRef({ address: '', at: 0 });
  // Sign-in has read them; until then it is the one asking.
  const canCheck =
    !!address &&
    !!name &&
    isUsingImportExport === false &&
    saved.address === address &&
    saved.status === 'read';

  const check = useCallback(
    async (maxAgeMs: number) => {
      const last = lastRef.current;
      if (last.address === address && Date.now() - last.at < maxAgeMs) return;
      // A save looks at QDN itself.
      if (store.get(savingSettingsAtom)) return;
      const mine = { address, at: Date.now() };
      lastRef.current = mine;
      try {
        await takeInNewest();
      } catch {
        // Not reachable now: what was read before stays, and the next
        // opening asks again.
        if (lastRef.current === mine) lastRef.current = { address, at: 0 };
      }
    },
    [address, store, takeInNewest]
  );

  useEffect(() => {
    if (!canCheck || !isShown) return;
    void check(LAYOUT_CHECK_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check(LAYOUT_CHECK_MS);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [canCheck, check, isShown]);

  useEffect(() => {
    if (canCheck && isSheetOpen) void check(LAYOUT_SHEET_CHECK_MS);
  }, [canCheck, check, isSheetOpen]);
}

/**
 * How the account's pinned apps, folders and bookmarks on this phone stand
 * against the ones saved on QDN, and saving them there.
 */
export function useLayoutSync(shown: {
  isSheetOpen: boolean;
  isShown: boolean;
}) {
  const { t } = useTranslation(['core']);
  const userInfo = useAtomValue(userInfoAtom);
  const address: string = userInfo?.address || '';
  const name: string = userInfo?.name || '';
  const pinnedApps = useAtomValue(sortablePinnedAppsAtom) as unknown[];
  const bookmarksState = useAtomValue(goBookmarksStateAtom);
  const bookmarks =
    address && bookmarksState.address === address ? bookmarksState.data : null;
  // QDN holds a layout for the account.
  const hasSavedLayout = useCanRestoreLayout(address);
  const hasUnsaved = useHasUnsavedSavedApps(address, bookmarks);
  const saveSettings = useSaveSettingsToQdn(address, name);
  const isSaving = useAtomValue(savingSettingsAtom);
  useCheckLayoutOnQdn(address, name, shown);

  const onPhone: LayoutCounts = {
    pins: pinnedApps?.length ?? 0,
    folders: bookmarks?.folders.length ?? 0,
    bookmarks: bookmarks?.bookmarks.length ?? 0,
  };

  const save = useCallback(async () => {
    const snack = (type: 'success' | 'error', message: string) =>
      executeEvent('openGlobalSnackBar', { message, type });
    try {
      // It asks first, with the fee.
      if ((await saveSettings()) === 'saved') {
        snack(
          'success',
          t('core:message.success.published_qdn', {
            postProcess: 'capitalizeFirstChar',
          })
        );
      }
    } catch (error) {
      snack(
        'error',
        (error as Error)?.message ||
          t('core:message.error.save_qdn', {
            postProcess: 'capitalizeFirstChar',
          })
      );
    }
  }, [saveSettings, t]);

  return { address, hasSavedLayout, hasUnsaved, isSaving, onPhone, save };
}
