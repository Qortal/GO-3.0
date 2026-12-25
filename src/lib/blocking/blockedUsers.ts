import { isPublicQortalNodeHost } from '../../utils/publicQortalNodeHost';
import { validateAddress } from '../../utils/validateAddress';

/**
 * The block list kept on this phone. Two things are kept apart on purpose:
 * what an account blocked in GO, and the last good copy of the list on a node
 * the person runs. The node's list is shared by every account that uses the
 * node, so it must never be written into an account's own list.
 */
export type BlockedAddressEntry = {
  at: number;
  /** The person's name, to show in the list and to unblock along with them. */
  name?: string;
};

export type AccountBlocks = {
  addresses: Record<string, BlockedAddressEntry>;
  names: Record<string, { at: number }>;
};

export type NodeBlocks = { addresses: string[]; names: string[] };

export type BlockedUsers = {
  accounts: Record<string, AccountBlocks>;
  nodes: Record<string, NodeBlocks>;
};

type BlockTarget = { address?: string | null; name?: string | null };

export const EMPTY_BLOCKED_USERS: BlockedUsers = { accounts: {}, nodes: {} };

const NO_BLOCKS: AccountBlocks = { addresses: {}, names: {} };
const NO_NODE_BLOCKS: NodeBlocks = { addresses: [], names: [] };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const has = (record: object, key: string) =>
  Object.prototype.hasOwnProperty.call(record, key);

const cleanName = (name: unknown): string =>
  typeof name === 'string' ? name.trim() : '';

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

export const normalizeListItems = (items: unknown): string[] =>
  Array.isArray(items)
    ? [...new Set(items.map(cleanName).filter(Boolean))]
    : [];

const parseAccount = (raw: unknown): AccountBlocks => {
  const { addresses, names } = isRecord(raw) ? raw : ({} as any);
  return {
    addresses: Object.fromEntries(
      Object.entries(isRecord(addresses) ? addresses : {})
        .filter(
          ([address, entry]) =>
            validateAddress(address) && isRecord(entry) && isTime(entry.at)
        )
        .map(([address, entry]: [string, any]) => {
          const name = cleanName(entry.name);
          return [address, name ? { at: entry.at, name } : { at: entry.at }];
        })
    ),
    names: Object.fromEntries(
      Object.entries(isRecord(names) ? names : {})
        .filter(
          ([name, entry]) =>
            cleanName(name) && isRecord(entry) && isTime(entry.at)
        )
        .map(([name, entry]: [string, any]) => [
          cleanName(name),
          { at: entry.at },
        ])
    ),
  };
};

/** What is stored may be old, cut off or edited: keep the usable part. */
export const parseBlockedUsers = (raw: unknown): BlockedUsers => {
  let parsed = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return EMPTY_BLOCKED_USERS;
    }
  }
  if (!isRecord(parsed)) return EMPTY_BLOCKED_USERS;
  const { accounts, nodes } = parsed;
  return {
    accounts: Object.fromEntries(
      Object.entries(isRecord(accounts) ? accounts : {})
        .filter(([account]) => validateAddress(account))
        .map(([account, blocks]) => [account, parseAccount(blocks)])
    ),
    nodes: Object.fromEntries(
      Object.entries(isRecord(nodes) ? nodes : {})
        .filter(([, lists]) => isRecord(lists))
        .map(([url, lists]: [string, any]) => [
          url,
          {
            addresses: normalizeListItems(lists.addresses),
            names: normalizeListItems(lists.names),
          },
        ])
    ),
  };
};

/**
 * The key a node's list is kept under, or null for a public node: its list
 * belongs to whoever runs it, and it must not learn who the person blocks.
 */
export const ownNodeKey = (url: unknown): string | null => {
  if (typeof url !== 'string' || !url.trim()) return null;
  try {
    if (isPublicQortalNodeHost(new URL(url).hostname)) return null;
  } catch {
    return null;
  }
  return url.trim().replace(/\/+$/, '');
};

export const accountBlocks = (
  stored: BlockedUsers,
  account: string
): AccountBlocks =>
  has(stored.accounts, account) ? stored.accounts[account] : NO_BLOCKS;

export const nodeBlocks = (
  stored: BlockedUsers,
  nodeKey: string | null
): NodeBlocks =>
  nodeKey && has(stored.nodes, nodeKey)
    ? stored.nodes[nodeKey]
    : NO_NODE_BLOCKS;

/** Everyone who is blocked now: this account's list and the own node's. */
export const effectiveBlocked = (
  stored: BlockedUsers,
  account: string,
  nodeKey: string | null
): { addresses: Record<string, boolean>; names: Record<string, boolean> } => {
  const mine = accountBlocks(stored, account);
  const node = nodeBlocks(stored, nodeKey);
  const toRecord = (items: string[]): Record<string, boolean> =>
    Object.fromEntries(items.map((item) => [item, true]));
  return {
    addresses: toRecord(
      [...Object.keys(mine.addresses), ...node.addresses].filter(
        (address) => address !== account
      )
    ),
    names: toRecord([...Object.keys(mine.names), ...node.names]),
  };
};

const withAccount = (
  stored: BlockedUsers,
  account: string,
  blocks: AccountBlocks
): BlockedUsers => ({
  ...stored,
  accounts: { ...stored.accounts, [account]: blocks },
});

/** Blocks a person for this account; the own or a wrong address is refused. */
export const withBlocked = (
  stored: BlockedUsers,
  account: string,
  { address, name: givenName }: BlockTarget,
  now: number
): BlockedUsers => {
  const name = cleanName(givenName);
  if (address ? address === account || !validateAddress(address) : !name) {
    return stored;
  }
  const { addresses, names } = accountBlocks(stored, account);
  const knownName =
    name ||
    (address && has(addresses, address) ? addresses[address].name : undefined);
  return withAccount(stored, account, {
    addresses: address
      ? {
          ...addresses,
          [address]: knownName ? { at: now, name: knownName } : { at: now },
        }
      : addresses,
    names: name ? { ...names, [name]: { at: now } } : names,
  });
};

/** The name kept with a blocked address, for the list and for unblocking. */
export const withAddressName = (
  stored: BlockedUsers,
  account: string,
  address: string,
  name: string
): BlockedUsers => {
  const blocks = accountBlocks(stored, account);
  const clean = cleanName(name);
  if (!clean || !has(blocks.addresses, address)) return stored;
  if (blocks.addresses[address].name === clean) return stored;
  return withAccount(stored, account, {
    ...blocks,
    addresses: {
      ...blocks.addresses,
      [address]: { ...blocks.addresses[address], name: clean },
    },
  });
};

/**
 * The names an unblock removes: the one given, and the one kept with the
 * address, since the person may have a different name by now.
 */
export const namesToUnblock = (
  stored: BlockedUsers,
  account: string,
  { address, name }: BlockTarget
): string[] => {
  const { addresses } = accountBlocks(stored, account);
  return normalizeListItems([
    name,
    address && has(addresses, address) ? addresses[address].name : undefined,
  ]);
};

/** The addresses this account blocked that are kept with `name`. */
export const addressesNamed = (
  stored: BlockedUsers,
  account: string,
  name: string
): string[] =>
  Object.entries(accountBlocks(stored, account).addresses)
    .filter(([, entry]) => entry.name === cleanName(name))
    .map(([address]) => address);

const without = <T>(
  record: Record<string, T>,
  keys: string[]
): Record<string, T> =>
  Object.fromEntries(
    Object.entries(record).filter(([key]) => !keys.includes(key))
  );

export const withUnblocked = (
  stored: BlockedUsers,
  account: string,
  target: BlockTarget
): BlockedUsers => {
  const blocks = accountBlocks(stored, account);
  const names = namesToUnblock(stored, account, target);
  const addresses = target.address ? [target.address] : [];
  if (
    !addresses.some((address) => has(blocks.addresses, address)) &&
    !names.some((name) => has(blocks.names, name))
  ) {
    return stored;
  }
  return withAccount(stored, account, {
    addresses: without(blocks.addresses, addresses),
    names: without(blocks.names, names),
  });
};

const sameItems = (a: string[], b: string[]) =>
  a.length === b.length && a.every((item) => b.includes(item));

/** The own node's list as it answered it, or as a change to it left it. */
export const withNodeList = (
  stored: BlockedUsers,
  nodeKey: string,
  lists: NodeBlocks
): BlockedUsers => {
  const current = nodeBlocks(stored, nodeKey);
  if (
    has(stored.nodes, nodeKey) &&
    sameItems(current.addresses, lists.addresses) &&
    sameItems(current.names, lists.names)
  ) {
    return stored;
  }
  return { ...stored, nodes: { ...stored.nodes, [nodeKey]: lists } };
};

/**
 * The list as the screens show it. A name kept with a blocked address is not
 * listed again on its own: it goes when the address is unblocked.
 */
export const listedBlocks = (
  stored: BlockedUsers,
  account: string,
  addresses: Record<string, boolean>,
  names: Record<string, boolean>
): { people: Array<{ address: string; name?: string }>; names: string[] } => {
  const entries = accountBlocks(stored, account).addresses;
  const people = Object.keys(addresses || {}).map((address) => ({
    address,
    name: has(entries, address) ? entries[address].name : undefined,
  }));
  const shown = new Set(people.map(({ name }) => name));
  return {
    people,
    names: Object.keys(names || {}).filter((name) => !shown.has(name)),
  };
};
