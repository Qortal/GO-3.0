import { useAtomValue } from 'jotai';
import { memo, useEffect } from 'react';
import { useGoHomeWidgetsOnDevice } from '../../Group/HomeDesktop/goHomeArrangement';
import { goWidgetKey, savedGoWidgetsAtom } from './goWidgets';
import { pruneWidgetAppsOnDevice } from './widgetAppOnDevice';

/**
 * A widget taken away also leaves the phone (the app GO keeps for it, see
 * widgetAppOnDevice), unless it is still somewhere: on the widgets screen
 * (switched off too: its widgets come back with it) or in a Home window of
 * any account. Mounted with GO's main screen, so it runs whether or not the
 * widgets screen is on. Renders nothing; a widget moved or resized changes
 * nothing here.
 */
export const GoWidgetAppsKeeper = memo(() => {
  const screen = useAtomValue(savedGoWidgetsAtom);
  const home = useGoHomeWidgetsOnDevice();
  const keys = [...new Set([...screen, ...home].map(goWidgetKey))]
    .sort()
    .join('\n');
  useEffect(() => {
    void pruneWidgetAppsOnDevice(keys ? keys.split('\n') : []);
  }, [keys]);
  return null;
});
GoWidgetAppsKeeper.displayName = 'GoWidgetAppsKeeper';
