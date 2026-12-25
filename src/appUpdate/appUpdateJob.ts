/**
 * The update someone started, kept over a restart of GO: Android 11 ends GO
 * the moment its "Install unknown apps" is switched on, and a download goes on
 * without the page.
 */
import type { AppRelease } from './qdnAppUpdate';

const STORAGE_KEY = 'qortal-go-update-job';

export type AppUpdateJob = {
  release: AppRelease;
  /** Null once it was cancelled, put aside or has failed; its files stay. */
  waitsFor: 'permission' | 'download' | 'install' | null;
};

export function readAppUpdateJob(): AppUpdateJob | null {
  try {
    const job = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    const release = job?.release;
    return typeof release?.identifier === 'string' &&
      typeof release.version === 'string' &&
      typeof release.service === 'string' &&
      typeof release.filename === 'string'
      ? job
      : null;
  } catch {
    return null;
  }
}

export function saveAppUpdateJob(job: AppUpdateJob | null): void {
  try {
    if (job) localStorage.setItem(STORAGE_KEY, JSON.stringify(job));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* then it lasts as long as the page */
  }
}
