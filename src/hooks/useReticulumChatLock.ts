import { useEffect } from 'react';

/**
 * Tells the chat engine whether the app is locked (docs/qchat-encryption.md):
 * while it is, the engine drops its Q-Chat keys and opened messages and
 * takes no new keys; once unlocked it takes keys again. Only the app's own
 * window does this. A failed call is ignored: an engine that isn't running
 * holds no keys, and one that starts later starts with the last lock state.
 */
export function useReticulumChatLock({
  managed,
  locked,
}: {
  /** The app's own window (never a Q-App or a popup). */
  managed: boolean;
  locked: boolean;
}): void {
  useEffect(() => {
    if (!managed) return;
    const setLocked = window.reticulumChat?.setLocked;
    if (typeof setLocked !== 'function') return;
    try {
      void Promise.resolve(setLocked(locked)).catch(() => undefined);
    } catch {
      // The engine bridge isn't there: nothing holds keys.
    }
  }, [managed, locked]);
}
