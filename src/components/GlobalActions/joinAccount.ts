import type { useStore } from 'jotai';
import { rawWalletAtom, userInfoAtom } from '../../atoms/global';

type Store = ReturnType<typeof useStore>;

/**
 * The account a join is signed with: the wallet's address, known from unlock
 * on, else the account info once the node has answered (as chatAccount()
 * reads it).
 */
export const signedInAccount = (store: Store): string | null =>
  store.get(rawWalletAtom)?.address0 ||
  store.get(userInfoAtom)?.address ||
  null;

/**
 * A join belongs to the account that pressed Join. GO signs a join with
 * whichever account is signed in when it is sent, so a join reads this after
 * each wait (the fee lookup, the fee confirmation) and goes on only while the
 * same account is signed in.
 */
export const keepsSignedInAccount = (store: Store) => {
  const account = signedInAccount(store);
  return () => signedInAccount(store) === account;
};
