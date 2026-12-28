import { useSyncExternalStore } from 'react';
import { subscribeToEvent } from '../../../utils/events';
import type { AppPageData } from './appPageData';
import { normalizeAppService } from './appPageIds';
import type { ShotDraft } from './ScreenshotsEditor';

/** The parts of an app's page changed here and not published yet. */
export interface AppPageEdit {
  page?: AppPageData;
  shots?: ShotDraft[];
  icon?: { blob: Blob; url: string };
  /** Why the publish of them failed. */
  error?: string;
  /** It failed because the screenshots were replaced since. */
  shotsReplaced?: boolean;
}

// Beyond the app's page: it goes when the user opens an app or the library,
// while an edit put away, or a publish under way, belongs to it.
const kept = new Map<string, AppPageEdit>();
const publishing = new Set<string>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());

/** One account's edits of one app's page. */
export const appPageEditKey = (
  address: string | undefined,
  app: { service?: string; name?: string }
) =>
  `${address || ''}|${normalizeAppService(app?.service)}:${String(
    app?.name || ''
  ).toLowerCase()}`;

/** Holds an edit until the editor opens again. */
export const keepAppPageEdit = (key: string, edit: AppPageEdit) => {
  if (edit.page || edit.shots || edit.icon) kept.set(key, edit);
};

/** Hands the kept edit to the editor, which holds it from then on. */
export const takeAppPageEdit = (key: string): AppPageEdit | null => {
  const edit = kept.get(key) ?? null;
  kept.delete(key);
  return edit;
};

export const startAppPagePublish = (key: string) => {
  publishing.add(key);
  tell();
};

/** `left` is what didn't go out, when no editor is open to hold it. */
export const endAppPagePublish = (key: string, left?: AppPageEdit) => {
  // Signed out meanwhile: nothing is kept for the next account.
  if (!publishing.delete(key)) return;
  if (left) keepAppPageEdit(key, left);
  tell();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Whether an edit of this app's page is being published. */
export const useAppPagePublishing = (key: string) =>
  useSyncExternalStore(subscribe, () => publishing.has(key));

export const clearAppPageEdits = () => {
  kept.clear();
  publishing.clear();
  tell();
};
subscribeToEvent('logout-event', clearAppPageEdits);
