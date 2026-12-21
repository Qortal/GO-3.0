import { describe, expect, it } from 'vitest';
import {
  JOIN_RECORD_TYPES,
  isJoinOnItsWay,
  isMemberOfGroup,
  joiningGroupRecord,
} from './joinRecords';

// Every Join of a group reads this before it asks for the fee: a join it
// misses is paid for twice.

describe('isJoinOnItsWay', () => {
  it.each(['joining-group', 'joined-group', 'joined-group-request'])(
    'counts a %s record that is not done',
    (type) => {
      expect(isJoinOnItsWay([{ type, groupId: 7, done: false }], 7)).toBe(true);
    }
  );

  it.each(JOIN_RECORD_TYPES)('stops counting a %s record once done', (type) => {
    expect(isJoinOnItsWay([{ type, groupId: 7, done: true }], 7)).toBe(false);
  });

  it('reads the group id as a number on both sides', () => {
    expect(isJoinOnItsWay([{ type: 'joining-group', groupId: 7 }], '7')).toBe(
      true
    );
    expect(isJoinOnItsWay([{ type: 'joined-group', groupId: '7' }], 7)).toBe(
      true
    );
  });

  it('counts only joins of that group', () => {
    expect(isJoinOnItsWay([{ type: 'joining-group', groupId: 8 }], 7)).toBe(
      false
    );
    // No group on either side is no match.
    expect(isJoinOnItsWay([{ type: 'joining-group' }], undefined)).toBe(false);
  });

  it('counts no other task', () => {
    expect(isJoinOnItsWay([{ type: 'leave-group', groupId: 7 }], 7)).toBe(
      false
    );
  });

  it('reads an empty or missing task list as no join', () => {
    expect(isJoinOnItsWay([], 7)).toBe(false);
    expect(isJoinOnItsWay(null, 7)).toBe(false);
    expect(isJoinOnItsWay([null], 7)).toBe(false);
  });
});

describe('joiningGroupRecord', () => {
  it('is a join being sent, and counts as on its way', () => {
    const record = joiningGroupRecord(7, 'Joining Seven');
    expect(record).toEqual({
      type: 'joining-group',
      label: 'Joining Seven',
      done: false,
      groupId: 7,
    });
    expect(isJoinOnItsWay([record], 7)).toBe(true);
  });
});

describe('isMemberOfGroup', () => {
  it('finds the group, reading the group id as a number on both sides', () => {
    expect(isMemberOfGroup([{ groupId: 7 }], '7')).toBe(true);
    expect(isMemberOfGroup([{ groupId: '7' }], 7)).toBe(true);
  });

  it('finds no other group, and no group without an id', () => {
    expect(isMemberOfGroup([{ groupId: 8 }], 7)).toBe(false);
    expect(isMemberOfGroup([{}], undefined)).toBe(false);
  });

  it('reads an empty or missing group list as not a member', () => {
    expect(isMemberOfGroup([], 7)).toBe(false);
    expect(isMemberOfGroup(null, 7)).toBe(false);
    expect(isMemberOfGroup([null], 7)).toBe(false);
  });
});
