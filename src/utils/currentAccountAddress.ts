/**
 * The address of the account signed in, as the Q-App "always allow" choices
 * and address-scoped storage read it (window.__qortalCurrentAddress): the
 * node's account info once it has come, and the open wallet's own address
 * before then. GO opens a wallet even when the node is slow or can't be
 * reached, so the account is named from the moment the wallet is open.
 */
export function currentAccountAddress(
  userInfoAddress: string | null | undefined,
  walletAddress: string | null | undefined,
  walletOpen: boolean
): string | null {
  return userInfoAddress || (walletOpen && walletAddress) || null;
}
