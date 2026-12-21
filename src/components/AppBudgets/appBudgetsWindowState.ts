import { atom, getDefaultStore } from 'jotai';
import { budgetAppFrom, type BudgetApp } from '../../qortal/appBudgets';
import { isPrivateAppTab } from '../Mobile/privateAppTabIdentity';

/**
 * GO: the app budgets window, opened from the account panel's Budgets tile
 * (with the app on screen, if any) or from the bell's budget notice (with
 * that budget's activity).
 */
export type AppBudgetsWindowState = {
  open: boolean;
  /** The Q-App or website on screen, listed first. */
  app: BudgetApp | null;
  /** The tab it is open in. */
  tabId: string | null;
  /** A budget's id: the window shows that budget alone, its actions open. */
  activityFor: string | null;
};

export const CLOSED_APP_BUDGETS_WINDOW: AppBudgetsWindowState = {
  open: false,
  app: null,
  tabId: null,
  activityFor: null,
};

export const appBudgetsWindowAtom = atom<AppBudgetsWindowState>(
  CLOSED_APP_BUDGETS_WINDOW
);

export function openAppBudgetsWindow({
  app = null,
  tabId = null,
  activityFor = null,
}: {
  app?: BudgetApp | null;
  tabId?: string | null;
  activityFor?: string | null;
} = {}): void {
  getDefaultStore().set(appBudgetsWindowAtom, {
    open: true,
    app,
    tabId: app ? tabId : null,
    activityFor,
  });
}

export function closeAppBudgetsWindow(): void {
  getDefaultStore().set(appBudgetsWindowAtom, CLOSED_APP_BUDGETS_WINDOW);
}

/**
 * The Q-App or website on screen, for its budget: only in the apps view, and
 * not one of GO's own pages, a private app or a preview, whose requests a
 * budget never pays for (Dev Mode has its own view).
 */
export function budgetAppOfTab(
  tab: Record<string, unknown> | null | undefined,
  viewMode: string | null | undefined
): BudgetApp | null {
  if (viewMode !== 'apps' || !tab) return null;
  if (tab.internal || tab.service === 'INTERNAL') return null;
  if (isPrivateAppTab(tab) || tab.isPreview) return null;
  return budgetAppFrom(tab.service, tab.name);
}
