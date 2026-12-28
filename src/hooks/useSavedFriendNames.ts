/**
 * Gives a friend saved without a name the one the chat list has found for
 * them, as when they registered it later. Message and call alerts and the
 * call window know people from the saved friends only.
 */
import { useEffect } from 'react';
import { useAtomValue, useSetAtom } from 'jotai';
import { dmFriendsByAddressAtom } from '../atoms/global';

export function useSavedFriendNames(
  namesByAddress: Record<string, string>
): void {
  const friends = useAtomValue(dmFriendsByAddressAtom);
  const setFriends = useSetAtom(dmFriendsByAddressAtom);

  useEffect(() => {
    const isNameless = (address: string, saved: typeof friends) =>
      !!saved[address] && !saved[address].name?.trim();
    const found = Object.keys(friends).filter(
      (address) => namesByAddress[address] && isNameless(address, friends)
    );
    if (!found.length) return;
    setFriends((prev) => {
      const next = { ...prev };
      for (const address of found) {
        if (!isNameless(address, prev)) continue;
        next[address] = { ...prev[address], name: namesByAddress[address] };
      }
      return next;
    });
  }, [friends, namesByAddress, setFriends]);
}
