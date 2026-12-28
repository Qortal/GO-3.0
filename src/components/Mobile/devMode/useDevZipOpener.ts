import { useCallback } from 'react';
import { useSetAtom } from 'jotai';
import { useTranslation } from 'react-i18next';
import {
  infoSnackGlobalAtom,
  openSnackGlobalAtom,
} from '../../../atoms/global';
import { parkQortinoAgentSheet } from '../../../qortinoAgent/qortinoSheetNav';
import { closeGoWindows } from '../../../utils/closeGoWindows';
import { executeEvent } from '../../../utils/events';
import { getBaseApiReact } from '../../../utils/globalApi';
import {
  DEV_ZIP_MAX_BYTES,
  DevZipError,
  buildDevZip,
  devAppLabelFromFileName,
  devAppName,
  type DevZipProblem,
} from './devModeApp';

const problemOf = (error: unknown): DevZipProblem =>
  error instanceof DevZipError ? error.problem : 'build';

/**
 * Opens a picked zip in a tab. The tab's Refresh reads the same file again,
 * so a zip replaced on the phone shows its new version; when the file can't
 * be read any more (or the new zip doesn't build), the last copy reloads. Of
 * a zip opened with GO from another app only a copy is here: Refresh starts
 * that one over, and opening the file again shows its new version.
 */
export function useDevZipOpener() {
  const { t } = useTranslation(['core']);
  const setOpenSnack = useSetAtom(openSnackGlobalAtom);
  const setInfoSnack = useSetAtom(infoSnackGlobalAtom);

  const say = useCallback(
    (type: 'info' | 'error', message: string, sticky = false) => {
      setInfoSnack({ type, message, ...(sticky ? { duration: null } : {}) });
      setOpenSnack(true);
    },
    [setInfoSnack, setOpenSnack]
  );

  const problemText = useCallback(
    (problem: DevZipProblem) =>
      t(`core:go_dev_mode.error_${problem}`, {
        amount: Math.round(DEV_ZIP_MAX_BYTES / (1024 * 1024)),
        postProcess: 'capitalizeFirstChar',
      }),
    [t]
  );

  const sayProblem = useCallback(
    (problem: DevZipProblem) => say('error', problemText(problem)),
    [problemText, say]
  );

  const sayDevModeOff = useCallback(
    () =>
      say(
        'info',
        t('core:go_dev_mode.off', { postProcess: 'capitalizeFirstChar' })
      ),
    [say, t]
  );

  const building = useCallback(
    (name: string) =>
      say(
        'info',
        t('core:go_dev_mode.building', {
          name,
          postProcess: 'capitalizeFirstChar',
        }),
        true
      ),
    [say, t]
  );

  const openZip = useCallback(
    async (
      file: File,
      { fromOtherApp = false }: { fromOtherApp?: boolean } = {}
    ) => {
      const label = devAppLabelFromFileName(file.name);
      building(label);
      let url: string;
      try {
        url = await buildDevZip(getBaseApiReact(), file);
      } catch (error) {
        sayProblem(problemOf(error));
        return;
      }

      const refresh = async (tabId: string) => {
        building(label);
        try {
          executeEvent('updateAppUrl', {
            tabId,
            url: await buildDevZip(getBaseApiReact(), file),
          });
          setOpenSnack(false);
        } catch (error) {
          executeEvent('refreshApp', { tabId });
          const problem = problemOf(error);
          say(
            'error',
            problem === 'unreadable'
              ? t('core:go_dev_mode.refresh_unreadable', {
                  postProcess: 'capitalizeFirstChar',
                })
              : problemText(problem)
          );
        }
      };

      if (fromOtherApp) {
        // GO may have been left in Chat or under a window of its own.
        closeGoWindows();
        parkQortinoAgentSheet();
      }
      executeEvent('addTab', {
        data: {
          url,
          isPreview: true,
          isDevZip: true,
          service: 'APP',
          name: devAppName(label),
          label,
          filePath: '',
          fromOtherApp,
          refreshFunc: (tabId: string) => {
            void refresh(tabId);
          },
        },
      });
      if (fromOtherApp) executeEvent('open-apps-mode', {});
      // The tab opening is the answer.
      setOpenSnack(false);
    },
    [building, problemText, say, sayProblem, setOpenSnack, t]
  );

  return { openZip, sayDevModeOff, sayProblem };
}
