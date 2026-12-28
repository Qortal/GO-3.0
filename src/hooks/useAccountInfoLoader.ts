/**
 * Keeps the signed-in account's info in `userInfoAtom`.
 *
 * Friends, calls and presence are all kept under `userInfo.address`, but the
 * info came only from the node, in one request at unlock: when that failed,
 * a friend added in a DM was never saved and nobody could be called until
 * the next unlock. The address and public key are the wallet's own, so they
 * are set at once; the node is asked again until it gives the rest.
 */
import { useEffect } from 'react';
import { useStore } from 'jotai';
import { userInfoAtom } from '../atoms/global';
import { isAccountInfoLoaded, type AccountInfo } from '../utils/accountInfo';

/** Waits between tries; the last one repeats. The unlock itself asks first. */
export const ACCOUNT_INFO_RETRY_DELAYS_MS = [5_000, 10_000, 20_000, 60_000];
const ACCOUNT_INFO_REQUEST_TIMEOUT_MS = 30_000;

type AccountInfoAnswer = (AccountInfo & { error?: unknown }) | null | undefined;

export function useAccountInfoLoader(
  address: string,
  authenticated: boolean
): void {
  const store = useStore();

  useEffect(() => {
    if (!authenticated || !address) return undefined;
    let cancelled = false;
    let asking = false;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const loaded = () => isAccountInfoLoaded(store.get(userInfoAtom), address);

    const request = async (action: string): Promise<AccountInfo | null> => {
      try {
        const answer: AccountInfoAnswer = await window.sendMessage(
          action,
          {},
          ACCOUNT_INFO_REQUEST_TIMEOUT_MS
        );
        // Signed out or switched account meanwhile: not this account's.
        if (cancelled || !answer || answer.error) return null;
        return answer.address === address ? answer : null;
      } catch {
        return null;
      }
    };

    const schedule = () => {
      if (cancelled || loaded()) return;
      const last = ACCOUNT_INFO_RETRY_DELAYS_MS.length - 1;
      const delay = ACCOUNT_INFO_RETRY_DELAYS_MS[Math.min(tries, last)];
      tries += 1;
      timer = setTimeout(() => void ask(), delay);
    };

    const ask = async () => {
      if (cancelled || asking || loaded()) return;
      clearTimeout(timer);
      asking = true;
      const info = await request('userInfo');
      asking = false;
      if (info) store.set(userInfoAtom, info);
      schedule();
    };

    void request('localUserInfo').then((info) => {
      if (!info || store.get(userInfoAtom)?.address === address) return;
      store.set(userInfoAtom, info);
    });
    schedule();

    const onOnline = () => void ask();
    window.addEventListener('online', onOnline);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      window.removeEventListener('online', onOnline);
    };
  }, [address, authenticated, store]);
}
