import { describe, expect, it } from 'vitest';
import { parseGroupMemberRows } from './groupKeyWaiting';

describe("Core's member list", () => {
  it('keeps each address once, with its join time when given', () => {
    expect(
      parseGroupMemberRows({
        members: [
          { member: 'QA', joined: 5 },
          { member: 'QA', joined: 6 },
          { member: 'QB' },
          { member: '' },
          null,
        ],
      })
    ).toEqual([{ address: 'QA', joined: 5 }, { address: 'QB' }]);
  });

  it('is never an empty list when Core answered something else', () => {
    expect(parseGroupMemberRows({ error: 1 })).toBeNull();
    expect(parseGroupMemberRows(null)).toBeNull();
  });
});
