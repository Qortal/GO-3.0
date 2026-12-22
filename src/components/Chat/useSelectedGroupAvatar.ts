import {
  groupPropertySelector,
  groupsOwnerNamesSelector,
} from '../../atoms/global';
import { useGroupAvatarName } from '../Group/useGroupAvatarNames';
import { useParkedAtomValue } from '../../hooks/useParkedAtomValue';
import { useQdnAvatarSrc } from '../../hooks/useQdnAvatarSrc';
import { qdnGroupAvatarIdentifier } from '../../lib/qdnAvatars';

const cleanName = (value: unknown) =>
  typeof value === 'string' ? value.trim() : '';

/**
 * Owner name for the open group's avatar: the one from the groups list
 * (known at once, so a cached avatar shows before the member fetch ends),
 * else the one from the member fetch, but only when that fetch was for this
 * group. Right after a switch the fetch result still belongs to the previous
 * group; its owner must never be paired with the new group id.
 */
export function pickGroupAvatarOwnerName(options: {
  selectedGroup: string | number | null | undefined;
  listedOwnerName: unknown;
  fetchedOwnerName: string | null | undefined;
  fetchedForGroupId: number | null | undefined;
}): string {
  const listed = cleanName(options.listedOwnerName);
  if (listed) return listed;
  const { fetchedForGroupId, selectedGroup } = options;
  if (fetchedForGroupId == null || selectedGroup == null) return '';
  if (fetchedForGroupId !== Number(selectedGroup)) return '';
  return cleanName(options.fetchedOwnerName);
}

/**
 * Avatar of the open group from the device cache. Returns only the src, so
 * a status-only change (a retry on a slow node) does not re-render the
 * (large) chat component. `ownerName` is the name whose picture is the
 * group's avatar: the owner's, or for a group owned by the null account a
 * current admin's (see `groupAvatarName.ts`); '' while none is known.
 */
export function useSelectedGroupAvatar(
  selectedGroup: string | number | null | undefined,
  fetchedOwnerName: string | null | undefined,
  fetchedForGroupId: number | null | undefined,
  fetchedOwnerAddress?: string | null
): { ownerName: string; src: string | undefined } {
  const hasGroup = selectedGroup != null && String(selectedGroup).trim() !== '';
  // Parked: the chat reads it in the phone's Chat section, and a plain
  // useAtomValue renders the chat once more on every show.
  const listedOwnerName = useParkedAtomValue(
    groupsOwnerNamesSelector(hasGroup ? selectedGroup : '')
  );
  const listedGroup = useParkedAtomValue(
    groupPropertySelector(hasGroup ? selectedGroup : '')
  ) as { owner?: unknown } | null;
  const ownerName = pickGroupAvatarOwnerName({
    selectedGroup,
    listedOwnerName,
    fetchedOwnerName,
    fetchedForGroupId,
  });
  const fetchedForThisGroup =
    hasGroup &&
    fetchedForGroupId != null &&
    fetchedForGroupId === Number(selectedGroup);
  const listedOwner =
    typeof listedGroup?.owner === 'string' ? listedGroup.owner : '';
  const owner =
    listedOwner || (fetchedForThisGroup ? cleanName(fetchedOwnerAddress) : '');
  const avatarName =
    useGroupAvatarName(hasGroup ? selectedGroup : null, owner, ownerName) ?? '';
  const src = useQdnAvatarSrc(avatarName, {
    identifier: hasGroup ? qdnGroupAvatarIdentifier(selectedGroup) : null,
    enabled: hasGroup,
  });
  return { ownerName: avatarName, src };
}
