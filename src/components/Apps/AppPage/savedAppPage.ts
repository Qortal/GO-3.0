import { useSyncExternalStore } from 'react';
import type { AppPageData } from './appPageData';
import { normalizeAppService } from './appPageIds';
import type { ShotDraft } from './ScreenshotsEditor';

/** What was published from here for an app's page, each part with its time. */
export interface SavedAppPage {
  page?: AppPageData;
  pageAt?: number;
  shots?: ShotDraft[];
  shotsAt?: number;
}

interface AppKey {
  service?: string;
  name?: string;
}

// The node lists a new version only after the next block. By app, beyond the
// page that published it: a page opened again before that shows it too, and
// its editor doesn't start from the old text.
const saved = new Map<string, SavedAppPage>();
const listeners = new Set<() => void>();
/** By then the node has it, and its answer is the one shown. */
const SAVED_MS = 10 * 60_000;
/** The clocks of the phone and the node may differ. */
const CLOCK_SLACK_MS = 60_000;

const keyOf = (app: AppKey) =>
  `${normalizeAppService(app?.service)}:${String(app?.name || '').toLowerCase()}`;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const rememberSavedAppPage = (
  app: AppKey,
  parts: { page?: AppPageData; shots?: ShotDraft[] },
  now = Date.now()
) => {
  const key = keyOf(app);
  saved.set(key, {
    // Publishing one part keeps the others shown.
    ...saved.get(key),
    ...(parts.page ? { page: parts.page, pageAt: now } : {}),
    ...(parts.shots ? { shots: parts.shots, shotsAt: now } : {}),
  });
  listeners.forEach((listener) => listener());
};

export const useSavedAppPage = (app: AppKey): SavedAppPage | null => {
  const key = keyOf(app);
  return useSyncExternalStore(subscribe, () => saved.get(key) ?? null);
};

/** Whether what was saved here is newer than what the node has. */
export const isSavedNewer = (
  savedAt: number | undefined,
  nodeUpdated: number | undefined,
  now = Date.now()
) =>
  !!savedAt &&
  now - savedAt < SAVED_MS &&
  savedAt > (nodeUpdated || 0) - CLOCK_SLACK_MS;

/** Tests start each case clean. */
export const clearSavedAppPages = () => {
  saved.clear();
  listeners.forEach((listener) => listener());
};
