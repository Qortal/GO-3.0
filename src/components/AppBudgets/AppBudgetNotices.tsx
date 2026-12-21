import { useId } from 'react';
import { Box, Button, Typography, alpha, useTheme } from '@mui/material';
import InsightsOutlinedIcon from '@mui/icons-material/InsightsOutlined';
import { useAtomValue } from 'jotai';
import { useTranslation } from 'react-i18next';
import { userInfoAtom } from '../../atoms/global';
import { appLockedAtom } from '../../atoms/presence';
import {
  APP_BUDGET_NOTICE_AT,
  appBudgetsOf,
  markAppBudgetNoticeSeen,
  unseenAppBudgetNotices,
  type AppBudget,
} from '../../qortal/appBudgets';
import { openAppBudgetsWindow } from './appBudgetsWindowState';
import { useAppBudgets } from './useAppBudgets';

/**
 * The budget an app used for many actions in a day and whose notice wasn't
 * seen yet: for the signed-in account, never while GO is locked.
 */
export function useAppBudgetNotice(): {
  address: string | null;
  budget: AppBudget | null;
} {
  const address: string | null = useAtomValue(userInfoAtom)?.address ?? null;
  const locked = useAtomValue(appLockedAtom);
  const budgets = useAppBudgets(address);
  const budget =
    address && !locked ? (unseenAppBudgetNotices(budgets)[0] ?? null) : null;
  return { address, budget };
}

/** Marks the notice on show seen; true when there was one. */
export function dismissAppBudgetNotice(
  address: string | null,
  budget: AppBudget | null
): boolean {
  if (!address || !budget) return false;
  markAppBudgetNoticeSeen(address, budget.id);
  return true;
}

/**
 * Marks every notice of the account seen ("Clear all" in the bell), so the
 * next one doesn't take the place of the one on show. True when there was
 * one.
 */
export function dismissAllAppBudgetNotices(address: string | null): boolean {
  if (!address) return false;
  const unseen = unseenAppBudgetNotices(appBudgetsOf(address));
  unseen.forEach((budget) => markAppBudgetNoticeSeen(address, budget.id));
  return unseen.length > 0;
}

/**
 * GO: says so when an app's budget let many actions through in a day, as a
 * card in the bell (Hub shows it at the bottom of the page): once a day per
 * app, for the signed-in account, never while GO is locked. It counts in the
 * bell's badge until it is answered. "See them" opens that budget with its
 * list of actions; OK only marks it seen.
 */
export function AppBudgetNotices({
  onShow,
}: {
  /** Called before the budget opens (the bell closes). */
  onShow?: () => void;
}) {
  const theme = useTheme();
  const { t } = useTranslation(['core']);
  const titleId = useId();
  const capital = { postProcess: 'capitalizeFirstChar' };
  const { address, budget } = useAppBudgetNotice();
  if (!address || !budget) return null;

  const accent = theme.palette.primary.main;

  return (
    <Box
      aria-labelledby={titleId}
      component="section"
      data-testid="app-budget-notice"
      sx={{
        backgroundColor: alpha(accent, 0.1),
        border: `1px solid ${alpha(accent, 0.4)}`,
        borderRadius: '14px',
        display: 'grid',
        gap: 1,
        minWidth: 0,
        px: 1.35,
        py: 1.1,
        width: '100%',
      }}
    >
      <Box sx={{ alignItems: 'flex-start', display: 'flex', gap: 1.15 }}>
        <Box
          sx={{
            alignItems: 'center',
            backgroundColor: alpha(accent, 0.14),
            borderRadius: '10px',
            color: accent,
            display: 'flex',
            flexShrink: 0,
            height: 34,
            justifyContent: 'center',
            width: 34,
          }}
        >
          <InsightsOutlinedIcon sx={{ fontSize: 20 }} />
        </Box>
        <Box sx={{ flex: 1, minWidth: 0, pt: 0.2 }}>
          <Typography
            component="h3"
            id={titleId}
            sx={{
              color: theme.palette.text.primary,
              fontSize: '0.9rem',
              fontWeight: 700,
              lineHeight: 1.3,
              overflowWrap: 'anywhere',
            }}
          >
            {t('core:app_budgets.notice.title', {
              name: budget.name,
              threshold: APP_BUDGET_NOTICE_AT,
            })}
          </Typography>
          <Typography
            sx={{
              color: alpha(theme.palette.text.secondary, 0.9),
              fontSize: '0.8125rem',
              lineHeight: 1.45,
              mt: 0.4,
            }}
          >
            {t('core:app_budgets.notice.text', capital)}
          </Typography>
        </Box>
      </Box>
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 1,
          justifyContent: 'flex-end',
        }}
      >
        <Button
          onClick={() => dismissAppBudgetNotice(address, budget)}
          size="small"
          sx={{ minHeight: 36, textTransform: 'none' }}
        >
          {t('core:app_budgets.notice.dismiss', capital)}
        </Button>
        <Button
          onClick={() => {
            onShow?.();
            openAppBudgetsWindow({ activityFor: budget.id });
            dismissAppBudgetNotice(address, budget);
          }}
          size="small"
          sx={{ minHeight: 36, textTransform: 'none' }}
          variant="contained"
        >
          {t('core:app_budgets.notice.show', capital)}
        </Button>
      </Box>
    </Box>
  );
}
