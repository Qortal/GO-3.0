import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { currentNodeUrl, subscribeToNodeUrl } from '../utils/nodeUrlListeners';

/** The address of the node GO uses, rendered again when another is chosen. */
export const useNodeUrl = (): string =>
  useSyncExternalStore(subscribeToNodeUrl, currentNodeUrl);

/**
 * Calls `reload` when GO uses another node than the one the page came from:
 * a Q-App is loaded from a node and asks that node for everything, so it
 * stays on it until it is loaded again. While `wait` is true (the app is not
 * on screen, or in the middle of a publish) nothing happens; the reload comes
 * when it ends, unless GO is back on the first node by then. Returns what to
 * call when the page was loaded again for another reason.
 */
export function useReloadOnNodeChange(
  wait: boolean,
  reload: () => void
): () => void {
  const nodeUrl = useNodeUrl();
  const pageNodeRef = useRef(nodeUrl);
  const reloadRef = useRef(reload);
  useEffect(() => {
    reloadRef.current = reload;
  });
  useEffect(() => {
    if (wait || pageNodeRef.current === nodeUrl) return;
    pageNodeRef.current = nodeUrl;
    reloadRef.current();
  }, [nodeUrl, wait]);
  return useCallback(() => {
    pageNodeRef.current = currentNodeUrl();
  }, []);
}
