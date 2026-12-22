/**
 * The address of the account signed in, as the Q-App "always allow" choices
 * and address-scoped storage read it (window.__qortalCurrentAddress).
 *
 * While a wallet is open, its own address names the account. The node's
 * account info only names it before then: an answer for the account signed
 * in before can come late (slow node, quick account switch), and must never
 * let that account's choices answer for the one now signed in. GO opens a
 * wallet even when the node is slow or can't be reached, so the account is
 * named from the moment the wallet is open.
 */
export function currentAccountAddress(
  userInfoAddress: string | null | undefined,
  walletAddress: string | null | undefined,
  walletOpen: boolean
): string | null {
  if (walletOpen && walletAddress) return walletAddress;
  return userInfoAddress || null;
}
