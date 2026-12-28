import { describe, expect, it } from 'vitest';
import {
  mergeDirectsWithFriends,
  withoutBlockedDirects,
} from './mergeDirectsWithFriends';

describe('mergeDirectsWithFriends', () => {
  it('adds saved friends who do not have a conversation yet', () => {
    const rows = mergeDirectsWithFriends(
      [],
      {
        QfriendA: {
          publicKey: 'friend-public-key',
          name: 'Friend A',
          addedAt: 1,
        },
      },
      'Qme',
      'Me'
    );

    expect(rows).toEqual([
      {
        address: 'QfriendA',
        name: 'Friend A',
        sender: 'Qme',
        senderName: 'Me',
        timestamp: undefined,
      },
    ]);
  });

  it('preserves an existing Reticulum conversation instead of duplicating it', () => {
    const conversation = {
      address: 'QfriendA',
      name: 'Friend A',
      timestamp: 100,
      unreadCount: 2,
      reticulumDirect: true,
    };

    const rows = mergeDirectsWithFriends(
      [conversation],
      {
        QfriendA: {
          publicKey: 'friend-public-key',
          name: 'Friend A',
          addedAt: 1,
        },
      },
      'Qme',
      'Me'
    );

    expect(rows).toEqual([conversation]);
  });

  it('contains only supplied conversations and saved friends', () => {
    const rows = mergeDirectsWithFriends(
      [{ address: 'QreticulumPeer', timestamp: 100 }],
      {
        QfriendA: {
          publicKey: 'friend-public-key',
          addedAt: 1,
        },
      },
      'Qme',
      'Me'
    );

    expect(rows.map((row) => row.address)).toEqual([
      'QreticulumPeer',
      'QfriendA',
    ]);
    expect(rows.some((row) => row.address === 'QlegacyPeer')).toBe(false);
  });
});

describe('withoutBlockedDirects', () => {
  it('takes a blocked person out of the list, also a friend', () => {
    const rows = mergeDirectsWithFriends(
      [
        { address: 'Qme', savedMessages: true },
        { address: 'Qbob', timestamp: 2, unreadCount: 3 },
        { address: 'Qalice', timestamp: 1 },
      ],
      { Qcarol: { publicKey: 'key', name: 'Carol', addedAt: 1 } },
      'Qme',
      'Me'
    );
    expect(
      withoutBlockedDirects(rows, { Qbob: true, Qcarol: true }).map(
        (row) => row.address
      )
    ).toEqual(['Qalice', 'Qme']);
    expect(withoutBlockedDirects(rows, {})).toEqual(rows);
  });
});
