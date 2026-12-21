/**
 * GO's task-list records of a join of a group: 'joining-group' while it is
 * being sent, then the join that was sent ('joined-group', or
 * 'joined-group-request' for a closed group) until it is done.
 */
export const JOIN_RECORD_TYPES: readonly string[] = [
  'joining-group',
  'joined-group',
  'joined-group-request',
];

type TaskRecord = { type?: string; done?: unknown; groupId?: unknown } | null;

/**
 * A join of `groupId` that GO's task list has on its way: one being sent, or
 * one sent whose record isn't done yet. The join window, Find groups, a
 * calendar event card and a chat invite card write these records and keep
 * their Join off while one is, so a join from one of them is not paid for
 * twice.
 */
export const isJoinOnItsWay = (
  txList: readonly TaskRecord[] | null | undefined,
  groupId: unknown
): boolean =>
  (txList || []).some(
    (record) =>
      JOIN_RECORD_TYPES.includes(record?.type) &&
      record?.done !== true &&
      Number(record?.groupId) === Number(groupId)
  );

/**
 * The record of a join being sent, on GO's task list from the moment its fee
 * is accepted until the node has answered: the record of the join that was
 * sent then takes its place, or it comes off when nothing was sent.
 */
export const joiningGroupRecord = (groupId: unknown, label: string) => ({
  type: 'joining-group',
  label,
  done: false,
  groupId,
});

/**
 * Whether the account's groups (memberGroupsAtom) have `groupId`: a join
 * checks this again after its confirmation, as the group may have come in
 * meanwhile.
 */
export const isMemberOfGroup = (
  memberGroups: readonly ({ groupId?: unknown } | null)[] | null | undefined,
  groupId: unknown
): boolean =>
  (memberGroups || []).some(
    (group) => Number(group?.groupId) === Number(groupId)
  );
