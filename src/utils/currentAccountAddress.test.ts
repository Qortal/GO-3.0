import { describe, expect, it } from 'vitest';
import { isAccountInfoOf } from './currentAccountAddress';

describe("the node's account info", () => {
  it('is taken for the account it is about only', () => {
    const alice = { address: 'QAlice', name: 'alice' };
    expect(isAccountInfoOf(alice, 'QAlice')).toBe(true);
    expect(isAccountInfoOf(alice, 'QBob')).toBe(false);
    // Logged out: no wallet is picked.
    expect(isAccountInfoOf(alice, undefined)).toBe(false);
  });

  it('is not taken when the node gave none', () => {
    const failed = { error: 'User not authenticated' };
    expect(isAccountInfoOf(failed, undefined)).toBe(false);
    expect(isAccountInfoOf(null, 'QAlice')).toBe(false);
    expect(isAccountInfoOf(undefined, undefined)).toBe(false);
  });
});
