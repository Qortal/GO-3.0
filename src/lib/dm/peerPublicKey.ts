/**
 * The public key of a chat peer, from wherever this device can get it.
 *
 * A node knows an account's key only once the account has signed a
 * transaction, so for a new account the node has none. Its Reticulum
 * messages, its online status and its call frames do carry the key. A Qortal
 * address is derived from the public key, so a key from any of these sources
 * can be used once it gives that address.
 */
import type { DmFriendStored } from '../../atoms/global';
import { getPublicKey } from '../../background/background.ts';
import {
  isValidQortalAddress,
  publicKeyBelongsToAddress,
} from '../../encryption/addressKeyCheck';
import { readReticulumDirectE2eState } from '../reticulum/dmE2eSend';
import { withTimeout } from './dmFriendRestore';

/** `key` when it is `address`'s own public key, else ''. */
export function ownPublicKeyOrEmpty(key: unknown, address: string): string {
  return typeof key === 'string' &&
    key &&
    publicKeyBelongsToAddress(key, address)
    ? key.trim()
    : '';
}

/**
 * Finds `peerAddress`'s public key: among `known`, then in the peer's online
 * status, in its stored messages, and last at the node. Never throws and
 * never takes longer than `timeoutMs`; '' when it isn't known.
 */
export async function findPeerPublicKey(
  myAddress: string,
  peerAddress: string,
  {
    known = [],
    timeoutMs = 4_000,
  }: { known?: readonly unknown[]; timeoutMs?: number } = {}
): Promise<string> {
  if (!isValidQortalAddress(peerAddress)) return '';
  const firstOwn = (keys: readonly unknown[]): string => {
    for (const key of keys) {
      const own = ownPublicKeyOrEmpty(key, peerAddress);
      if (own) return own;
    }
    return '';
  };

  const knownKey = firstOwn(known);
  if (knownKey) return knownKey;

  const sources: Array<() => Promise<unknown[]>> = [
    async () => {
      const status = await window.presence?.getStatus?.(peerAddress);
      return (status?.sessions ?? []).map((session) => session?.publicKey);
    },
    async () => {
      const state = await readReticulumDirectE2eState(myAddress, peerAddress);
      return [state?.peerPublicKey];
    },
    async () => [await getPublicKey(peerAddress)],
  ];
  let timedOut = false;
  const lookUp = async (): Promise<string> => {
    for (const source of sources) {
      if (timedOut) return '';
      try {
        const key = firstOwn(await source());
        if (key) return key;
      } catch {
        // Not known there: the next source.
      }
    }
    return '';
  };
  const key = await withTimeout(lookUp(), timeoutMs);
  timedOut = key === null;
  return key ?? '';
}

/**
 * `friends` with `key` saved for the friend `peerAddress`, whose saved key is
 * missing or isn't their own. The same object when there is nothing to
 * repair; it never adds a friend.
 */
export function withPeerPublicKey(
  friends: Record<string, DmFriendStored>,
  peerAddress: string,
  key: unknown
): Record<string, DmFriendStored> {
  const friend = friends[peerAddress];
  if (!friend || ownPublicKeyOrEmpty(friend.publicKey, peerAddress)) {
    return friends;
  }
  const publicKey = ownPublicKeyOrEmpty(key, peerAddress);
  return publicKey
    ? { ...friends, [peerAddress]: { ...friend, publicKey } }
    : friends;
}
