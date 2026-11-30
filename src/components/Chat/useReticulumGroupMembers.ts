import { useEffect, useRef, useState } from 'react';
import { getBaseApiReact } from '../../App';
import { useEffectOnKeyChange } from '../../hooks/useEffectOnKeyChange';
import { writeWarmNames } from '../../reticulumChat/chatWarmCache';
import { getGroupAdminsAddress, getGroupMembers } from '../Group/groupApi';

export type ReticulumGroupMember = {
  name: string;
  address: string;
  joined?: number;
  role?: 'owner' | 'admin';
};

export type ReticulumPrivilegedRoles = Record<string, 'owner' | 'admin'>;

export const RETICULUM_MEMBER_REFRESH_MS = 60_000;

const NO_MEMBERS: ReticulumGroupMember[] = [];
const NO_ROLES: ReticulumPrivilegedRoles = {};

// A read that failed, told apart from one that answered with nothing.
const READ_FAILED = Symbol('read failed');

const groupIdOf = (selectedGroup: unknown): number | null => {
  const groupId = Number(selectedGroup);
  return Number.isInteger(groupId) && groupId > 0 ? groupId : null;
};

export const sameReticulumMembers = (
  left: readonly ReticulumGroupMember[],
  right: readonly ReticulumGroupMember[]
): boolean =>
  left.length === right.length &&
  left.every((member, index) => {
    const other = right[index];
    return (
      other?.address === member.address &&
      other?.name === member.name &&
      other?.joined === member.joined &&
      other?.role === member.role
    );
  });

export const sameReticulumPrivilegedRoles = (
  left: ReticulumPrivilegedRoles,
  right: ReticulumPrivilegedRoles
): boolean => {
  const leftKeys = Object.keys(left);
  return (
    leftKeys.length === Object.keys(right).length &&
    leftKeys.every((address) => left[address] === right[address])
  );
};

/**
 * The open group's members (for mentions and role badges), its owner and
 * admins, and whether those roles are known yet.
 *
 * The phone's Chat section is parked in an <Activity>, and showing it again
 * runs every effect anew. The reset (owner, the group the data is for, roles
 * ready) therefore runs on a group change only, still before the new
 * group's data is asked for. The fetch still runs on every show, so roles
 * changed meanwhile do show, but it stores only what changed, and a part of
 * it that fails on a show (the members, the admins or the group's details)
 * keeps what that part already had: a return to Chat with nothing new
 * changes nothing, so the hook sets no state and the chat does not render
 * for it again.
 */
export function useReticulumGroupMembers(
  selectedGroup: unknown,
  reticulumChatEnabled: boolean
) {
  const [groupMentionMembers, setGroupMentionMembers] =
    useState<ReticulumGroupMember[]>(NO_MEMBERS);
  const [reticulumGroupOwnerName, setReticulumGroupOwnerName] = useState('');
  const [reticulumMemberDataGroupId, setReticulumMemberDataGroupId] = useState<
    number | null
  >(null);
  const [
    reticulumPrivilegedMemberRolesByAddress,
    setReticulumPrivilegedMemberRolesByAddress,
  ] = useState<ReticulumPrivilegedRoles>(NO_ROLES);
  const [reticulumMemberRolesReady, setReticulumMemberRolesReady] =
    useState(false);
  // What was last set: every change of this state goes through `hold`, so
  // this is always its latest value, even before it renders. A value equal
  // to it is not set again at all, since even a set that changes nothing
  // can render the (large) chat once more before React notices.
  const heldRef = useRef({
    members: NO_MEMBERS,
    ownerName: '',
    // The group the held data is for.
    dataGroupId: null as number | null,
    roles: NO_ROLES,
    rolesReady: false,
  });
  const hold = (next: Partial<typeof heldRef.current>) => {
    const held = heldRef.current;
    if (
      next.members !== undefined &&
      !sameReticulumMembers(held.members, next.members)
    ) {
      held.members = next.members;
      setGroupMentionMembers(next.members);
    }
    if (next.ownerName !== undefined && next.ownerName !== held.ownerName) {
      held.ownerName = next.ownerName;
      setReticulumGroupOwnerName(next.ownerName);
    }
    if (
      next.dataGroupId !== undefined &&
      next.dataGroupId !== held.dataGroupId
    ) {
      held.dataGroupId = next.dataGroupId;
      setReticulumMemberDataGroupId(next.dataGroupId);
    }
    if (
      next.roles !== undefined &&
      !sameReticulumPrivilegedRoles(held.roles, next.roles)
    ) {
      held.roles = next.roles;
      setReticulumPrivilegedMemberRolesByAddress(next.roles);
    }
    if (next.rolesReady !== undefined && next.rolesReady !== held.rolesReady) {
      held.rolesReady = next.rolesReady;
      setReticulumMemberRolesReady(next.rolesReady);
    }
  };
  // Drops the owner, the group the data is for and roles ready, and with
  // `all` the members and roles too.
  const clearHeld = (all: boolean) =>
    hold({
      ownerName: '',
      dataGroupId: null,
      rolesReady: false,
      ...(all ? { members: NO_MEMBERS, roles: NO_ROLES } : {}),
    });

  // Before the fetch below in the same commit, so the new group's data is
  // asked for only after the old group's owner is dropped.
  useEffectOnKeyChange(String(selectedGroup ?? ''), () => {
    clearHeld(groupIdOf(selectedGroup) === null);
    // A real group keeps the previous members until its own arrive. The
    // owner name is only used for the group avatar: dropping it here means
    // no THUMBNAIL/<old owner>/<new group> avatar is asked for.
  });

  useEffect(() => {
    const groupId = groupIdOf(selectedGroup);
    if (groupId === null) return;
    let cancelled = false;
    void getGroupMembers(groupId)
      .then(async (data) => {
        if (cancelled) return;
        // A re-read of the group already shown (a show of the parked chat)
        // whose members answer is not a list (an error body): keep what it
        // shows, as for a members read that fails outright.
        if (
          !Array.isArray(data?.members) &&
          heldRef.current.dataGroupId === groupId
        ) {
          return;
        }
        const [adminRead, detailsRead] = await Promise.all([
          getGroupAdminsAddress(groupId).catch(
            (): typeof READ_FAILED => READ_FAILED
          ),
          fetch(`${getBaseApiReact()}/groups/${groupId}`)
            .then((response) => (response.ok ? response.json() : READ_FAILED))
            .catch((): typeof READ_FAILED => READ_FAILED),
        ]);
        if (cancelled) return;
        const held = heldRef.current;
        // On a re-read, a part that failed keeps what that part had (the
        // owner, or the admins) instead of dropping those badges until the
        // next read. On a first read it counts as empty, as before.
        const reread = held.dataGroupId === groupId;
        const heldAddressesWith = (role: 'owner' | 'admin') =>
          Object.keys(held.roles).filter(
            (address) => held.roles[address] === role
          );
        const adminAddresses: unknown[] =
          adminRead !== READ_FAILED
            ? adminRead
            : reread
              ? heldAddressesWith('admin')
              : [];
        const detailsFailed = detailsRead === READ_FAILED;
        const groupDetails = detailsFailed ? null : detailsRead;
        const adminAddressSet = new Set(adminAddresses);
        const ownerAddress =
          detailsFailed && reread
            ? (heldAddressesWith('owner')[0] ?? '')
            : typeof groupDetails?.owner === 'string'
              ? groupDetails.owner
              : '';
        const ownerName =
          detailsFailed && reread
            ? held.ownerName
            : typeof groupDetails?.ownerPrimaryName === 'string'
              ? groupDetails.ownerPrimaryName.trim()
              : '';
        const privilegedRoles: ReticulumPrivilegedRoles = {};
        if (ownerAddress) {
          privilegedRoles[ownerAddress] = 'owner';
        }
        for (const adminAddress of adminAddressSet) {
          const normalizedAdminAddress =
            typeof adminAddress === 'string' ? adminAddress.trim() : '';
          if (
            normalizedAdminAddress &&
            normalizedAdminAddress !== ownerAddress
          ) {
            privilegedRoles[normalizedAdminAddress] = 'admin';
          }
        }
        const membersWithNames: ReticulumGroupMember[] = Array.isArray(
          data?.members
        )
          ? data.members
              .map((member: any) => ({
                address:
                  typeof member?.member === 'string'
                    ? member.member.trim()
                    : '',
                name:
                  typeof member?.primaryName === 'string'
                    ? member.primaryName.trim()
                    : '',
                joined: Number.isFinite(Number(member?.joined))
                  ? Number(member.joined)
                  : undefined,
                role:
                  member?.member === ownerAddress
                    ? ('owner' as const)
                    : member?.isAdmin || adminAddressSet.has(member?.member)
                      ? ('admin' as const)
                      : undefined,
              }))
              .filter((member: ReticulumGroupMember) => member.address)
          : [];
        hold({
          ownerName,
          roles: privilegedRoles,
          members: membersWithNames,
        });
        // Known for the next chat that opens (shown at once, see
        // chatWarmCache), and for this one's next open.
        writeWarmNames(membersWithNames);
        if (ownerAddress && ownerName) {
          writeWarmNames([{ address: ownerAddress, name: ownerName }]);
        }
        hold({ dataGroupId: groupId, rolesReady: true });
      })
      .catch((error) => {
        if (cancelled) return;
        console.error('Failed to load group members for mentions:', error);
        // A re-read on a return that fails keeps what this group shows.
        if (heldRef.current.dataGroupId === groupId) return;
        clearHeld(true);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedGroup]);

  useEffect(() => {
    const groupId = groupIdOf(selectedGroup);
    if (!reticulumChatEnabled || groupId === null) return;
    let cancelled = false;
    let refreshInFlight = false;
    const refreshMembers = async () => {
      if (
        cancelled ||
        refreshInFlight ||
        document.visibilityState === 'hidden'
      ) {
        return;
      }
      refreshInFlight = true;
      try {
        const data = await getGroupMembers(groupId);
        if (cancelled || !Array.isArray(data?.members)) return;
        const current = heldRef.current.members;
        const currentByAddress = new Map(
          current.map((member) => [member.address, member])
        );
        const next: ReticulumGroupMember[] = data.members
          .map((member: any) => {
            const address =
              typeof member?.member === 'string' ? member.member.trim() : '';
            const previous = currentByAddress.get(address);
            return {
              address,
              name:
                typeof member?.primaryName === 'string'
                  ? member.primaryName.trim()
                  : previous?.name || '',
              joined: Number.isFinite(Number(member?.joined))
                ? Number(member.joined)
                : previous?.joined,
              role: previous?.role,
            };
          })
          .filter((member: ReticulumGroupMember) => member.address);
        hold({ members: next });
      } catch (error) {
        console.error('Failed to refresh Reticulum group members:', error);
      } finally {
        refreshInFlight = false;
      }
    };
    const interval = window.setInterval(
      () => void refreshMembers(),
      RETICULUM_MEMBER_REFRESH_MS
    );
    const refreshOnVisible = () => {
      if (document.visibilityState === 'visible') void refreshMembers();
    };
    document.addEventListener('visibilitychange', refreshOnVisible);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refreshOnVisible);
    };
  }, [reticulumChatEnabled, selectedGroup]);

  return {
    groupMentionMembers,
    reticulumGroupOwnerName,
    reticulumMemberDataGroupId,
    reticulumPrivilegedMemberRolesByAddress,
    reticulumMemberRolesReady,
  };
}
