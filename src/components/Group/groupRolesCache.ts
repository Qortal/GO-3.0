// Last known admins and owner of each group, per account, so re-opening a
// group starts with them instead of empty lists that a refetch then replaces
// (one more Group and ChatGroup redraw for each). Only a performance help:
// Core and Reticulum still enforce the rights, and the refetch on every open
// corrects roles that changed since.

export type GroupAdminEntry = {
  name: string;
  address: string;
  joined?: number;
};

export type GroupRoles = {
  addresses?: string[];
  both?: GroupAdminEntry[];
  ownerAddress?: string | null;
};

export type GroupRolesCache = Map<string, GroupRoles>;

export const groupRolesKey = (
  account: string | null | undefined,
  groupId: string | number | null | undefined
): string => `${account || ''}:${String(groupId ?? '')}`;

/** Same addresses in the same order (the admin list shows them in order). */
export const sameAddresses = (
  a: readonly string[] | null | undefined,
  b: readonly string[] | null | undefined
): boolean => {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
    return false;
  }
  return a.every((address, index) => address === b[index]);
};

/** Same admins in the same order, with the same names and join times. */
export const sameAdminEntries = (
  a: readonly GroupAdminEntry[] | null | undefined,
  b: readonly GroupAdminEntry[] | null | undefined
): boolean => {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
    return false;
  }
  return a.every((entry, index) => {
    const other = b[index];
    return (
      entry?.address === other?.address &&
      entry?.name === other?.name &&
      entry?.joined === other?.joined
    );
  });
};

/** Only the owner's address is ever read from the owner state. */
export const sameGroupOwner = (
  a: { owner?: string | null } | null | undefined,
  b: { owner?: string | null } | null | undefined
): boolean => (a?.owner || null) === (b?.owner || null);

/**
 * Whether Group's isPrivate will be known for this group. When it is not, the
 * roles are not fetched on that visit, so nothing would correct a primed
 * value: leave the roles empty then, as before.
 */
export const groupPrivacyKnown = (
  groupsProperties: Record<string, unknown> | null | undefined,
  groupId: string | number | null | undefined
): boolean => {
  if (groupId === null || groupId === undefined || groupId === '') {
    return false;
  }
  const property = groupsProperties?.[String(groupId)] as
    | { isOpen?: unknown }
    | undefined;
  return typeof property?.isOpen === 'boolean';
};

/**
 * Stores a fetched admin list and returns the arrays to put in state: the
 * cached ones when nothing changed, so a primed state keeps its identity.
 */
export const rememberGroupAdmins = (
  cache: GroupRolesCache,
  key: string,
  addresses: string[],
  both: GroupAdminEntry[]
): { addresses: string[]; both: GroupAdminEntry[] } => {
  const cached = cache.get(key);
  const next = {
    addresses:
      cached?.addresses && sameAddresses(cached.addresses, addresses)
        ? cached.addresses
        : addresses,
    both:
      cached?.both && sameAdminEntries(cached.both, both) ? cached.both : both,
  };
  cache.set(key, { ...cached, ...next });
  return next;
};

/** Stores the owner's address of a fetched group (null when it has none). */
export const rememberGroupOwner = (
  cache: GroupRolesCache,
  key: string,
  ownerAddress: unknown
) => {
  cache.set(key, {
    ...cache.get(key),
    ownerAddress:
      typeof ownerAddress === 'string' && ownerAddress ? ownerAddress : null,
  });
};
