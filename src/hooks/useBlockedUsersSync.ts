import { useLayoutEffect } from 'react';
import { useAtomValue, useStore } from 'jotai';
import {
  blockedUsersAtom,
  rawWalletAtom,
  selectedNodeInfoAtom,
} from '../atoms/global';
import { effectiveBlocked, ownNodeKey } from '../lib/blocking/blockedUsers';
import { clearChatWarmCache } from '../reticulumChat/chatWarmCache';

/**
 * Tells the chat engine who the signed-in account blocked: at sign-in, and on
 * every change. App calls it next to useBlockedAddressesLoader and doesn't
 * re-render when the list changes.
 *
 * It follows the stored list, never blockedAddressesAtom: a sign-out empties
 * that one, and the engine would take it as "everyone unblocked". It is a
 * layout effect, so the engine knows before a child asks for a chat.
 */
export const useBlockedUsersSync = (isAuthenticated?: boolean) => {
  const store = useStore();
  const account = useAtomValue(rawWalletAtom)?.address0 || '';
  const nodeUrl = useAtomValue(selectedNodeInfoAtom)?.url || '';

  useLayoutEffect(() => {
    if (!isAuthenticated || !account) return;
    let sent: string | null = null;
    const push = () => {
      const addresses = Object.keys(
        effectiveBlocked(
          store.get(blockedUsersAtom),
          account,
          ownNodeKey(nodeUrl)
        ).addresses
      ).sort();
      const list = addresses.join();
      if (sent === list) return;
      sent = list;
      // The page's copies of recent chats still hold what a block takes away.
      clearChatWarmCache();
      void window.reticulumChat
        ?.setBlockedAddresses?.(account, addresses)
        ?.catch((error) => {
          console.warn('The chat engine did not take the block list.', error);
        });
    };
    push();
    return store.sub(blockedUsersAtom, push);
  }, [account, isAuthenticated, nodeUrl, store]);
};
