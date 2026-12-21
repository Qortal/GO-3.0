import { act, cleanup, render } from '@testing-library/react';
import { Activity, memo, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  members: {} as Record<number, unknown[]>,
  admins: {} as Record<number, string[]>,
  details: {} as Record<number, { owner: string; ownerPrimaryName: string }>,
  failMembers: false,
  // An answer without a members list (a node error body).
  membersBody: null as unknown,
  failAdmins: false,
  failDetails: false,
}));

vi.mock('../../App', () => ({ getBaseApiReact: () => 'http://node' }));
vi.mock('../Group/groupApi', () => ({
  getGroupMembers: vi.fn(async (groupId: number) => {
    if (api.failMembers) throw new Error('node down');
    if (api.membersBody) return api.membersBody;
    return { members: api.members[groupId] ?? [] };
  }),
  getGroupAdminsAddress: vi.fn(async (groupId: number) => {
    if (api.failAdmins) throw new Error('node down');
    return [...(api.admins[groupId] ?? [])];
  }),
}));

import {
  sameReticulumMembers,
  sameReticulumPrivilegedRoles,
  useReticulumGroupMembers,
} from './useReticulumGroupMembers';

type Result = ReturnType<typeof useReticulumGroupMembers>;

const OWNER = 'QOwner000000000000000000000000000';
const ALICE = 'QAlice000000000000000000000000000';
const BOB = 'QBob00000000000000000000000000000';

const flush = () =>
  act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });

// The hook's owner inside the phone's parked section: only the <Activity>
// renders on a hide or show, with the same element, as in Group.
const renderParked = (initialGroup: number | null) => {
  const seen: Result[] = [];
  let setGroup: (group: number | null) => void = () => undefined;
  let setVisible: (visible: boolean) => void = () => undefined;
  // A memo, as the chat is: it renders only for its own changes.
  const Owner = memo(({ group }: { group: number | null }) => {
    seen.push(useReticulumGroupMembers(group, true));
    return null;
  });
  const Section = () => {
    const [visible, setVisibleState] = useState(true);
    const [group, setGroupState] = useState(initialGroup);
    setVisible = setVisibleState;
    setGroup = setGroupState;
    return (
      <Activity mode={visible ? 'visible' : 'hidden'}>
        <Owner group={group} />
      </Activity>
    );
  };
  render(<Section />);
  return {
    seen,
    latest: () => seen[seen.length - 1],
    hide: () => act(() => setVisible(false)),
    show: () => act(() => setVisible(true)),
    switchTo: (group: number | null) => act(() => setGroup(group)),
  };
};

describe('useReticulumGroupMembers', () => {
  beforeEach(() => {
    api.members = {
      5: [
        { member: OWNER, primaryName: 'owner', joined: 1 },
        { member: ALICE, primaryName: 'alice', joined: 2 },
        { member: BOB, primaryName: 'bob', joined: 3 },
      ],
      7: [{ member: BOB, primaryName: 'bob', joined: 9 }],
    };
    api.admins = { 5: [ALICE], 7: [] };
    api.details = {
      5: { owner: OWNER, ownerPrimaryName: 'owner' },
      7: { owner: BOB, ownerPrimaryName: 'bob' },
    };
    api.failMembers = false;
    api.membersBody = null;
    api.failAdmins = false;
    api.failDetails = false;
    global.fetch = vi.fn(async (url: string) => {
      if (api.failDetails) {
        return new Response(JSON.stringify({ error: 'busy' }), {
          status: 502,
        });
      }
      const groupId = Number(String(url).split('/').pop());
      return new Response(JSON.stringify(api.details[groupId] ?? null));
    }) as unknown as typeof fetch;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('loads the members, the owner and the roles of the open group', async () => {
    const { latest } = renderParked(5);
    expect(latest().reticulumMemberRolesReady).toBe(false);
    await flush();

    expect(latest()).toMatchObject({
      reticulumGroupOwnerName: 'owner',
      reticulumMemberDataGroupId: 5,
      reticulumMemberRolesReady: true,
      reticulumPrivilegedMemberRolesByAddress: {
        [OWNER]: 'owner',
        [ALICE]: 'admin',
      },
    });
    expect(latest().groupMentionMembers.map((m) => m.role)).toEqual([
      'owner',
      'admin',
      undefined,
    ]);
  });

  it('changes nothing on a show when the group is the same', async () => {
    const { seen, latest, hide, show } = renderParked(5);
    await flush();
    const before = latest();
    hide();
    const rendersWhileHidden = seen.length;
    show();
    await flush();

    // Not reset and not stored again: the owner did not render at all.
    expect(seen.length).toBe(rendersWhileHidden);
    expect(latest().groupMentionMembers).toBe(before.groupMentionMembers);
    expect(latest().reticulumPrivilegedMemberRolesByAddress).toBe(
      before.reticulumPrivilegedMemberRolesByAddress
    );
  });

  it('still reads the group again on a show, and shows a changed admin', async () => {
    const { seen, latest, hide, show } = renderParked(5);
    await flush();
    const before = latest();
    hide();
    api.admins[5] = [ALICE, BOB];
    show();
    await flush();

    expect(latest().reticulumPrivilegedMemberRolesByAddress).toEqual({
      [OWNER]: 'owner',
      [ALICE]: 'admin',
      [BOB]: 'admin',
    });
    expect(latest().groupMentionMembers[2].role).toBe('admin');
    expect(latest().reticulumGroupOwnerName).toBe(
      before.reticulumGroupOwnerName
    );
    // The roles stayed ready throughout: no badges dropped while it read.
    expect(
      seen.slice(seen.indexOf(before)).every((r) => r.reticulumMemberRolesReady)
    ).toBe(true);
  });

  it('keeps what it has when the read on a show fails', async () => {
    const { latest, hide, show } = renderParked(5);
    await flush();
    const before = latest();
    hide();
    api.failMembers = true;
    show();
    await flush();

    expect(latest()).toBe(before);
    expect(latest().reticulumMemberRolesReady).toBe(true);
  });

  it('keeps everything when the members answer on a show has no list', async () => {
    const { latest, hide, show } = renderParked(5);
    await flush();
    const before = latest();
    hide();
    api.membersBody = { error: 'busy' };
    api.admins[5] = [];
    show();
    await flush();

    expect(latest()).toBe(before);
  });

  it('keeps the owner when the group details fail on a show, and still shows a changed admin', async () => {
    const { latest, hide, show } = renderParked(5);
    await flush();
    hide();
    api.failDetails = true;
    api.admins[5] = [ALICE, BOB];
    show();
    await flush();

    expect(latest()).toMatchObject({
      reticulumGroupOwnerName: 'owner',
      reticulumMemberRolesReady: true,
      reticulumPrivilegedMemberRolesByAddress: {
        [OWNER]: 'owner',
        [ALICE]: 'admin',
        [BOB]: 'admin',
      },
    });
    expect(latest().groupMentionMembers.map((m) => m.role)).toEqual([
      'owner',
      'admin',
      'admin',
    ]);
  });

  it('keeps the admins when their read fails on a show', async () => {
    const { seen, latest, hide, show } = renderParked(5);
    await flush();
    const before = latest();
    hide();
    api.failAdmins = true;
    const rendersWhileHidden = seen.length;
    show();
    await flush();

    expect(seen.length).toBe(rendersWhileHidden);
    expect(latest()).toBe(before);
  });

  it('still makes the roles ready when a first read gets no group details', async () => {
    api.failDetails = true;
    const { latest } = renderParked(5);
    await flush();

    expect(latest()).toMatchObject({
      reticulumGroupOwnerName: '',
      reticulumMemberDataGroupId: 5,
      reticulumMemberRolesReady: true,
      reticulumPrivilegedMemberRolesByAddress: { [ALICE]: 'admin' },
    });
  });

  it('drops the previous group first on a group change, then loads the new one', async () => {
    const { seen, latest, switchTo } = renderParked(5);
    await flush();
    const rendersBefore = seen.length;
    switchTo(7);

    // Before the new group's answer: no owner (so no avatar from the old
    // owner), and roles not ready.
    const afterReset = seen[seen.length - 1];
    expect(seen.length).toBeGreaterThan(rendersBefore);
    expect(afterReset).toMatchObject({
      reticulumGroupOwnerName: '',
      reticulumMemberDataGroupId: null,
      reticulumMemberRolesReady: false,
    });

    await flush();
    expect(latest()).toMatchObject({
      reticulumGroupOwnerName: 'bob',
      reticulumMemberDataGroupId: 7,
      reticulumMemberRolesReady: true,
      reticulumPrivilegedMemberRolesByAddress: { [BOB]: 'owner' },
    });
  });

  it('clears everything when no group is open', async () => {
    const { latest, switchTo } = renderParked(5);
    await flush();
    switchTo(null);
    await flush();

    expect(latest()).toMatchObject({
      groupMentionMembers: [],
      reticulumGroupOwnerName: '',
      reticulumMemberDataGroupId: null,
      reticulumMemberRolesReady: false,
      reticulumPrivilegedMemberRolesByAddress: {},
    });
  });

  it('compares members and roles by value', () => {
    const members = [{ address: ALICE, name: 'alice', joined: 2 }];
    expect(sameReticulumMembers(members, [{ ...members[0] }])).toBe(true);
    expect(
      sameReticulumMembers(members, [{ ...members[0], role: 'admin' }])
    ).toBe(false);
    expect(
      sameReticulumPrivilegedRoles({ [ALICE]: 'admin' }, { [ALICE]: 'admin' })
    ).toBe(true);
    expect(
      sameReticulumPrivilegedRoles({ [ALICE]: 'admin' }, { [ALICE]: 'owner' })
    ).toBe(false);
    expect(sameReticulumPrivilegedRoles({}, { [ALICE]: 'admin' })).toBe(false);
  });
});
