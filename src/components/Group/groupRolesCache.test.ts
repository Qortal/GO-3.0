import { describe, expect, it } from 'vitest';
import {
  groupPrivacyKnown,
  groupRolesKey,
  rememberGroupAdmins,
  rememberGroupOwner,
  sameAddresses,
  sameAdminEntries,
  sameGroupOwner,
} from './groupRolesCache';
import type { GroupRolesCache } from './groupRolesCache';

const alice = { name: 'alice', address: 'QA', joined: 1 };
const bob = { name: 'bob', address: 'QB', joined: 2 };

describe('groupRolesKey', () => {
  it('keys by account and group, whatever the group id type', () => {
    expect(groupRolesKey('QME', 42)).toBe('QME:42');
    expect(groupRolesKey('QME', '42')).toBe('QME:42');
    expect(groupRolesKey('QME', 42)).not.toBe(groupRolesKey('QOTHER', 42));
    expect(groupRolesKey(null, undefined)).toBe(':');
  });
});

describe('sameAddresses', () => {
  it('matches the same addresses in the same order', () => {
    const list = ['QA', 'QB'];
    expect(sameAddresses(list, list)).toBe(true);
    expect(sameAddresses(['QA', 'QB'], ['QA', 'QB'])).toBe(true);
    expect(sameAddresses([], [])).toBe(true);
  });

  it('treats a reordered, longer or changed list as different', () => {
    expect(sameAddresses(['QA', 'QB'], ['QB', 'QA'])).toBe(false);
    expect(sameAddresses(['QA'], ['QA', 'QB'])).toBe(false);
    expect(sameAddresses(['QA'], ['QC'])).toBe(false);
  });

  it('treats a missing list as different from a list', () => {
    expect(sameAddresses(null, [])).toBe(false);
    expect(sameAddresses([], undefined)).toBe(false);
  });
});

describe('sameAdminEntries', () => {
  it('matches equal entries in the same order', () => {
    expect(sameAdminEntries([alice, bob], [{ ...alice }, { ...bob }])).toBe(
      true
    );
  });

  it('counts a changed name, join time or order as different', () => {
    expect(sameAdminEntries([alice], [{ ...alice, name: 'alicia' }])).toBe(
      false
    );
    expect(sameAdminEntries([alice], [{ ...alice, joined: 9 }])).toBe(false);
    expect(sameAdminEntries([alice, bob], [bob, alice])).toBe(false);
    expect(sameAdminEntries([alice], [alice, bob])).toBe(false);
  });

  it('treats a missing list as different from a list', () => {
    expect(sameAdminEntries(null, [])).toBe(false);
  });
});

describe('sameGroupOwner', () => {
  it('compares only the owner address', () => {
    expect(
      sameGroupOwner({ owner: 'QA' }, {
        owner: 'QA',
        name: 'alice',
        groupId: 7,
      } as { owner: string })
    ).toBe(true);
    expect(sameGroupOwner({ owner: 'QA' }, { owner: 'QB' })).toBe(false);
  });

  it('treats no owner and no owner state alike, and either unlike a set one', () => {
    expect(sameGroupOwner(null, null)).toBe(true);
    expect(sameGroupOwner(null, {})).toBe(true);
    expect(sameGroupOwner(null, { owner: 'QA' })).toBe(false);
    expect(sameGroupOwner({ owner: 'QA' }, null)).toBe(false);
  });
});

describe('groupPrivacyKnown', () => {
  it('is known only when the group says open or closed', () => {
    expect(groupPrivacyKnown({ '5': { isOpen: true } }, 5)).toBe(true);
    expect(groupPrivacyKnown({ '5': { isOpen: false } }, '5')).toBe(true);
    expect(groupPrivacyKnown({ '5': {} }, 5)).toBe(false);
    expect(groupPrivacyKnown({}, 5)).toBe(false);
    expect(groupPrivacyKnown(null, 5)).toBe(false);
    expect(groupPrivacyKnown({ '5': { isOpen: true } }, undefined)).toBe(false);
  });
});

describe('rememberGroupAdmins', () => {
  it('stores a fetched list and hands it back', () => {
    const cache: GroupRolesCache = new Map();
    const addresses = ['QA'];
    const both = [alice];
    const next = rememberGroupAdmins(cache, 'QME:5', addresses, both);
    expect(next.addresses).toBe(addresses);
    expect(next.both).toBe(both);
    expect(cache.get('QME:5')).toEqual({ addresses, both });
  });

  it('keeps the cached arrays when a refetch finds the same roles', () => {
    const cache: GroupRolesCache = new Map();
    const first = rememberGroupAdmins(cache, 'QME:5', ['QA'], [alice]);
    const again = rememberGroupAdmins(cache, 'QME:5', ['QA'], [{ ...alice }]);
    expect(again.addresses).toBe(first.addresses);
    expect(again.both).toBe(first.both);
  });

  it('replaces changed roles and keeps the owner', () => {
    const cache: GroupRolesCache = new Map();
    rememberGroupOwner(cache, 'QME:5', 'QA');
    rememberGroupAdmins(cache, 'QME:5', ['QA'], [alice]);
    const next = rememberGroupAdmins(
      cache,
      'QME:5',
      ['QA', 'QB'],
      [alice, bob]
    );
    expect(next.addresses).toEqual(['QA', 'QB']);
    expect(cache.get('QME:5')).toEqual({
      addresses: ['QA', 'QB'],
      both: [alice, bob],
      ownerAddress: 'QA',
    });
  });

  it('keeps accounts apart', () => {
    const cache: GroupRolesCache = new Map();
    rememberGroupAdmins(cache, groupRolesKey('QME', 5), ['QME'], [alice]);
    expect(cache.get(groupRolesKey('QOTHER', 5))).toBeUndefined();
  });
});

describe('rememberGroupOwner', () => {
  it('stores the owner address and keeps the admins', () => {
    const cache: GroupRolesCache = new Map();
    rememberGroupAdmins(cache, 'QME:5', ['QA'], [alice]);
    rememberGroupOwner(cache, 'QME:5', 'QA');
    expect(cache.get('QME:5')?.ownerAddress).toBe('QA');
    expect(cache.get('QME:5')?.addresses).toEqual(['QA']);
  });

  it('stores null for a response without an owner', () => {
    const cache: GroupRolesCache = new Map();
    rememberGroupOwner(cache, 'QME:5', 'QA');
    rememberGroupOwner(cache, 'QME:5', undefined);
    expect(cache.get('QME:5')?.ownerAddress).toBeNull();
    rememberGroupOwner(cache, 'QME:5', '');
    expect(cache.get('QME:5')?.ownerAddress).toBeNull();
  });
});
