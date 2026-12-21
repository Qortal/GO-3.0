/**
 * A private group's members as Core lists them, for comparing them with the
 * addresses a group key was sealed for (the key update note).
 */

export type GroupMemberRow = { address: string; joined?: number };

/** Core's `/groups/members/<id>` answer as rows, or null when it isn't one. */
export function parseGroupMemberRows(data: unknown): GroupMemberRow[] | null {
  const members = (data as { members?: unknown })?.members;
  if (!Array.isArray(members)) return null;
  const rows: GroupMemberRow[] = [];
  const seen = new Set<string>();
  for (const item of members) {
    const address = (item as { member?: unknown })?.member;
    if (typeof address !== 'string' || !address || seen.has(address)) continue;
    seen.add(address);
    const joined = Number((item as { joined?: unknown })?.joined);
    rows.push(Number.isFinite(joined) ? { address, joined } : { address });
  }
  return rows;
}
