import { useEffect, useRef } from 'react';
import { Box, Dialog, DialogContent, useTheme } from '@mui/material';
import DonutLargeRoundedIcon from '@mui/icons-material/DonutLargeRounded';
import { useAtomValue } from 'jotai';
import { useTranslation } from 'react-i18next';
import { userInfoAtom } from '../../atoms/global';
import { appLockedAtom } from '../../atoms/presence';
import { useSheetFullScreen } from '../../layout/goLayout';
import { BACK_PRIORITY, useAndroidBack } from '../../utils/androidBack';
import { useCloseWithGoWindows } from '../../utils/closeGoWindows';
import { SAFE_AREA_BOTTOM, SAFE_AREA_TOP } from '../../utils/mobileSafeArea';
import { getDialogPaperSx } from '../App/dialogSurface';
import { MobilePanelHeader } from '../Mobile/MobilePanelHeader';
import { AppBudgetCard } from './AppBudgetCard';
import { AppBudgetsPanel } from './AppBudgetsPanel';
import {
  appBudgetsWindowAtom,
  closeAppBudgetsWindow,
} from './appBudgetsWindowState';
import { useAppBudgets, useNow } from './useAppBudgets';

/**
 * GO: the app budgets window, a sheet (full screen on phones) instead of
 * Hub's search bar popover. It lists the app on screen first, then the
 * account's other budgets; opened from a budget notice it shows that budget
 * alone, with its actions.
 *
 * It closes with Android Back, with GO's other windows, when GO locks and
 * when the account changes.
 */
export function AppBudgetsWindow() {
  const theme = useTheme();
  const { t } = useTranslation(['core']);
  const fullScreen = useSheetFullScreen();
  const state = useAtomValue(appBudgetsWindowAtom);
  const address: string | null = useAtomValue(userInfoAtom)?.address ?? null;
  const locked = useAtomValue(appLockedAtom);
  const budgets = useAppBudgets(address);
  const now = useNow();
  const open = state.open && !!address && !locked;

  // Another account, or a lock, closes it: it never shows one account's
  // budgets to the next.
  const addressRef = useRef(address);
  useEffect(() => {
    if (addressRef.current !== address) closeAppBudgetsWindow();
    addressRef.current = address;
  }, [address]);
  useEffect(() => {
    if (locked) closeAppBudgetsWindow();
  }, [locked]);

  useAndroidBack(
    () => {
      closeAppBudgetsWindow();
      return true;
    },
    { enabled: open, priority: BACK_PRIORITY.dialog }
  );
  useCloseWithGoWindows(open, closeAppBudgetsWindow);

  const title = t('core:app_budgets.title', {
    postProcess: 'capitalizeFirstChar',
  });
  const shownBudget = state.activityFor
    ? (budgets.find((budget) => budget.id === state.activityFor) ?? null)
    : null;

  return (
    <Dialog
      fullScreen={fullScreen}
      fullWidth
      maxWidth="sm"
      onClose={closeAppBudgetsWindow}
      open={open}
      PaperProps={{
        'aria-label': title,
        sx: {
          ...getDialogPaperSx(theme, { maxWidth: 520 }),
          display: 'flex',
          flexDirection: 'column',
          ...(fullScreen
            ? {
                border: 'none',
                borderRadius: 0,
                boxShadow: 'none',
                maxWidth: 'none',
                paddingBottom: SAFE_AREA_BOTTOM,
                paddingTop: SAFE_AREA_TOP,
                width: '100%',
              }
            : { maxHeight: '86vh' }),
        },
      }}
    >
      <MobilePanelHeader
        icon={<DonutLargeRoundedIcon />}
        onClose={closeAppBudgetsWindow}
        title={title}
      />
      <DialogContent
        data-testid="app-budgets-window"
        sx={{ minWidth: 0, px: 1.75, py: 1.75 }}
      >
        {address && state.activityFor ? (
          shownBudget ? (
            <AppBudgetCard
              activityOpen
              address={address}
              app={shownBudget}
              budget={shownBudget}
              now={now}
            />
          ) : null
        ) : address ? (
          <Box sx={{ minWidth: 0 }}>
            <AppBudgetsPanel
              address={address}
              currentApp={state.app}
              currentTabId={state.app ? state.tabId : null}
            />
          </Box>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
