import { describe, expect, it } from 'vitest';
import { accountHasName, isAccountInfoLoaded } from './accountInfo';

describe('accountHasName', () => {
  it('is unknown until the node has answered', () => {
    expect(accountHasName(null)).toBeNull();
    expect(accountHasName({ address: '' })).toBeNull();
    expect(accountHasName({ address: 'Qa', nameKnown: false })).toBeNull();
  });

  it('is what the node said', () => {
    expect(accountHasName({ address: 'Qa', name: '' })).toBe(false);
    expect(accountHasName({ address: 'Qa', name: 'me' })).toBe(true);
  });
});

describe('isAccountInfoLoaded', () => {
  it('needs the node answer for that address', () => {
    expect(isAccountInfoLoaded(null, 'Qa')).toBe(false);
    expect(isAccountInfoLoaded({ address: 'Qb' }, 'Qa')).toBe(false);
    expect(isAccountInfoLoaded({ address: 'Qa', nameKnown: false }, 'Qa')).toBe(
      false
    );
    expect(isAccountInfoLoaded({ address: 'Qa', name: '' }, 'Qa')).toBe(true);
    expect(isAccountInfoLoaded({ address: '' }, '')).toBe(false);
  });
});
