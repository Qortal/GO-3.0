import { describe, expect, it } from 'vitest';
import {
  addressesNamed,
  EMPTY_BLOCKED_USERS,
  effectiveBlocked,
  listedBlocks,
  namesToUnblock,
  ownNodeKey,
  parseBlockedUsers,
  withAddressName,
  withBlocked,
  withNodeList,
  withUnblocked,
} from './blockedUsers';

const ME = `Q${'M'.repeat(33)}`;
const OTHER_ACCOUNT = `Q${'N'.repeat(33)}`;
const BOB = `Q${'B'.repeat(33)}`;
const CAROL = `Q${'C'.repeat(33)}`;
const NODE = 'http://192.168.1.5:12391';

describe('the block list kept on the phone', () => {
  it('blocks an address and a name for one account only', () => {
    const stored = withBlocked(
      EMPTY_BLOCKED_USERS,
      ME,
      { address: BOB, name: ' Bob ' },
      1
    );
    expect(effectiveBlocked(stored, ME, null)).toEqual({
      addresses: { [BOB]: true },
      names: { Bob: true },
    });
    expect(effectiveBlocked(stored, OTHER_ACCOUNT, null)).toEqual({
      addresses: {},
      names: {},
    });
  });

  it('refuses the own address, a wrong address and nothing at all', () => {
    for (const target of [
      { address: ME, name: 'Me' },
      { address: 'not an address', name: 'Bob' },
      { address: null, name: '  ' },
      {},
    ]) {
      expect(withBlocked(EMPTY_BLOCKED_USERS, ME, target, 1)).toBe(
        EMPTY_BLOCKED_USERS
      );
    }
  });

  it('keeps the name of an address that is blocked again without one', () => {
    let stored = withBlocked(EMPTY_BLOCKED_USERS, ME, { address: BOB }, 1);
    stored = withAddressName(stored, ME, BOB, 'Bob');
    stored = withBlocked(stored, ME, { address: BOB }, 2);
    expect(stored.accounts[ME].addresses[BOB]).toEqual({ at: 2, name: 'Bob' });
  });

  it('unblocks the name kept with the address, also after a rename', () => {
    const stored = withBlocked(
      withBlocked(EMPTY_BLOCKED_USERS, ME, { address: BOB, name: 'Bob' }, 1),
      ME,
      { address: CAROL, name: 'Carol' },
      1
    );
    const target = { address: BOB, name: 'Robert' };
    expect(namesToUnblock(stored, ME, target)).toEqual(['Robert', 'Bob']);
    expect(
      effectiveBlocked(withUnblocked(stored, ME, target), ME, null)
    ).toEqual({ addresses: { [CAROL]: true }, names: { Carol: true } });
  });

  it('finds the blocked addresses kept with a name', () => {
    const stored = withBlocked(
      withBlocked(EMPTY_BLOCKED_USERS, ME, { address: BOB, name: 'Bob' }, 1),
      ME,
      { address: CAROL },
      1
    );
    expect(addressesNamed(stored, ME, 'Bob')).toEqual([BOB]);
    expect(addressesNamed(stored, ME, '')).toEqual([]);
    expect(addressesNamed(stored, OTHER_ACCOUNT, 'Bob')).toEqual([]);
  });

  it('adds the list of the own node, without making it the account’s own', () => {
    const stored = withNodeList(
      withBlocked(EMPTY_BLOCKED_USERS, ME, { address: BOB }, 1),
      NODE,
      { addresses: [CAROL, ME], names: ['Spam'] }
    );
    expect(effectiveBlocked(stored, ME, NODE)).toEqual({
      addresses: { [BOB]: true, [CAROL]: true },
      names: { Spam: true },
    });
    // Another node, or a public one: only what was blocked here.
    expect(effectiveBlocked(stored, ME, null).addresses).toEqual({
      [BOB]: true,
    });
    expect(
      effectiveBlocked(stored, ME, 'http://10.0.0.2:12391').addresses
    ).toEqual({ [BOB]: true });
  });

  it('keeps the same object when a node answers the same list', () => {
    const stored = withNodeList(EMPTY_BLOCKED_USERS, NODE, {
      addresses: [BOB, CAROL],
      names: [],
    });
    expect(
      withNodeList(stored, NODE, { addresses: [CAROL, BOB], names: [] })
    ).toBe(stored);
  });

  it('knows the own node from the public ones', () => {
    expect(ownNodeKey('http://192.168.1.5:12391/')).toBe(NODE);
    expect(ownNodeKey('http://127.0.0.1:12391')).toBe('http://127.0.0.1:12391');
    for (const url of [
      'https://ext-node.qortal.link',
      'https://api.qortal.org',
      'https://appnode.qortal.org',
      'https://apinode1.qortalnodes.live',
      'not a url',
      '',
      null,
      undefined,
    ]) {
      expect(ownNodeKey(url)).toBeNull();
    }
  });

  it('does not list a name twice that is kept with a blocked address', () => {
    const stored = withBlocked(
      EMPTY_BLOCKED_USERS,
      ME,
      { address: BOB, name: 'Bob' },
      1
    );
    expect(
      listedBlocks(
        stored,
        ME,
        { [BOB]: true, [CAROL]: true },
        { Bob: true, Spam: true }
      )
    ).toEqual({
      people: [
        { address: BOB, name: 'Bob' },
        { address: CAROL, name: undefined },
      ],
      names: ['Spam'],
    });
  });

  it('copes with names that are also object properties', () => {
    const stored = withBlocked(
      EMPTY_BLOCKED_USERS,
      ME,
      { address: null, name: '__proto__' },
      1
    );
    const read = parseBlockedUsers(JSON.stringify(stored));
    expect(Object.keys(effectiveBlocked(read, ME, null).names)).toEqual([
      '__proto__',
    ]);
    expect(namesToUnblock(read, ME, { address: 'constructor' })).toEqual([]);
  });
});

describe('reading the stored list', () => {
  it('gives back what was written', () => {
    const stored = withNodeList(
      withBlocked(EMPTY_BLOCKED_USERS, ME, { address: BOB, name: 'Bob' }, 5),
      NODE,
      { addresses: [CAROL], names: ['Spam'] }
    );
    expect(parseBlockedUsers(JSON.stringify(stored))).toEqual(stored);
  });

  it('never throws, and keeps the usable part', () => {
    for (const raw of [null, '', '{', '[]', '"x"', '5', undefined, 7]) {
      expect(parseBlockedUsers(raw)).toEqual({ accounts: {}, nodes: {} });
    }
    expect(
      parseBlockedUsers(
        JSON.stringify({
          accounts: {
            [ME]: {
              addresses: {
                [BOB]: { at: 1, name: 7 },
                [CAROL]: 'yes',
                wrong: { at: 1 },
              },
              names: { Bob: { at: 1 }, ' ': { at: 1 }, Eve: [] },
            },
            [OTHER_ACCOUNT]: null,
            wrong: { addresses: { [BOB]: { at: 1 } }, names: {} },
          },
          nodes: {
            [NODE]: { addresses: [BOB, 5, ' '], names: 'Bob' },
            broken: 3,
          },
        })
      )
    ).toEqual({
      accounts: {
        [ME]: { addresses: { [BOB]: { at: 1 } }, names: { Bob: { at: 1 } } },
        [OTHER_ACCOUNT]: { addresses: {}, names: {} },
      },
      nodes: { [NODE]: { addresses: [BOB], names: [] } },
    });
  });
});
