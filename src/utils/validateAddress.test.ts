import { afterEach, describe, expect, it, vi } from 'vitest';
import Base58 from '../encryption/Base58';
import { validateAddress } from './validateAddress';

afterEach(() => vi.restoreAllMocks());

describe('validateAddress', () => {
  it('knows an address', () => {
    expect(validateAddress('QaU2XUB6iMgM9YUJnYRkxwVKJd322hJh91')).toBe(true);
    // The highest value 25 bytes can have still takes no more than 35.
    const longest = Base58.encode(new Uint8Array(25).fill(255));
    expect(longest).toHaveLength(35);
    expect(validateAddress(longest)).toBe(true);
  });

  it('takes nothing else for one', () => {
    for (const text of ['', 'Maple', 'Q0OIl', null, undefined]) {
      expect(validateAddress(text)).toBe(false);
    }
  });

  it('takes a text too long for an address for none, without decoding it', () => {
    const decode = vi.spyOn(Base58, 'decode');
    expect(validateAddress('Q'.repeat(36))).toBe(false);
    expect(decode).not.toHaveBeenCalled();
  });
});
