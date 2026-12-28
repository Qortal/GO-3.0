/** The signed-in account as `userInfoAtom` holds it (the fields read here). */
export type AccountInfo = {
  address?: string;
  publicKey?: string;
  name?: string;
  /**
   * False while the node hasn't said whether the account has a name: only the
   * wallet's own address and public key are in.
   */
  nameKnown?: boolean;
};

/** Whether `info` is `address`'s, as the node gave it. */
export function isAccountInfoLoaded(
  info: AccountInfo | null | undefined,
  address: string
): boolean {
  return !!address && info?.address === address && info.nameKnown !== false;
}

/**
 * Whether the account has a registered name; null while that isn't known
 * (no account info yet, or only the wallet's part of it).
 */
export function accountHasName(
  info: AccountInfo | null | undefined
): boolean | null {
  if (typeof info?.address !== 'string' || !info.address) return null;
  if (info.name) return true;
  return info.nameKnown === false ? null : false;
}
