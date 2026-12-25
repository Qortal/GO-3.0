import { useCallback, useEffect, useLayoutEffect, useMemo } from 'react';
import { useAtomValue, useStore } from 'jotai';
import {
  blockedAddressesAtom,
  blockedNamesAtom,
  blockedUsersAtom,
  rawWalletAtom,
  selectedNodeInfoAtom,
} from '../atoms/global';
import {
  accountBlocks,
  addressesNamed,
  effectiveBlocked,
  namesToUnblock,
  nodeBlocks,
  normalizeListItems,
  ownNodeKey,
  withAddressName,
  withBlocked,
  withNodeList,
  withUnblocked,
  type BlockedUsers,
  type NodeBlocks,
} from '../lib/blocking/blockedUsers';
import type { ApiKey } from '../types/auth';
import { getData } from '../utils/chromeStorage';
import { executeEvent } from '../utils/events';
import { getBaseApiReact } from '../utils/globalApi';

type JotaiStore = ReturnType<typeof useStore>;

const LIST_NAMES = {
  addresses: 'blockedAddresses',
  names: 'blockedNames',
} as const;

type ListKind = keyof typeof LIST_NAMES;

const sendListAction = async (
  type: 'get' | 'add' | 'remove',
  kind: ListKind,
  items?: string[]
): Promise<unknown> => {
  const response = await window.sendMessage('listActions', {
    type,
    listName: LIST_NAMES[kind],
    ...(items ? { items } : {}),
  });
  if (response?.error) {
    throw new Error(response.message || response.error);
  }
  return response;
};

/**
 * The key of the own node in use, or null on a public node. Read where the
 * list requests read their node, so an answer is never kept for another node.
 */
const currentOwnNodeKey = async (): Promise<string | null> => {
  const node = await getData<ApiKey>('apiKey').catch(() => null);
  return ownNodeKey(node?.url);
};

/** An owner that comes later than this is not worth waiting for. */
const OWNER_LOOKUP_TIMEOUT_MS = 5_000;

/** The address that owns a name, or null without an answer. */
const lookUpOwner = async (name: string): Promise<string | null> => {
  try {
    const response = await fetch(
      `${getBaseApiReact()}/names/${encodeURIComponent(name)}`,
      { signal: AbortSignal.timeout(OWNER_LOOKUP_TIMEOUT_MS) }
    );
    return (await response.json())?.owner || null;
  } catch {
    return null;
  }
};

const signedInAddress = (store: JotaiStore): string =>
  store.get(rawWalletAtom)?.address0 || '';

const sameKeys = (
  a: Record<string, boolean>,
  b: Record<string, boolean>
): boolean => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => b[key]);
};

/** Puts everyone blocked for the signed-in account into the two atoms. */
const applyBlockedUsers = (store: JotaiStore) => {
  const account = signedInAddress(store);
  if (!account) return;
  const { addresses, names } = effectiveBlocked(
    store.get(blockedUsersAtom),
    account,
    ownNodeKey(store.get(selectedNodeInfoAtom)?.url)
  );
  // Open chats rebuild when the record changes: keep it while it is equal.
  if (!sameKeys(store.get(blockedAddressesAtom), addresses)) {
    store.set(blockedAddressesAtom, addresses);
  }
  if (!sameKeys(store.get(blockedNamesAtom), names)) {
    store.set(blockedNamesAtom, names);
  }
};

const storeBlockedUsers = (store: JotaiStore, next: BlockedUsers) => {
  if (next === store.get(blockedUsersAtom)) return;
  try {
    // Throws when the phone's storage is full; the block then still holds
    // until GO is closed, and the caller tells the person.
    store.set(blockedUsersAtom, next);
  } finally {
    applyBlockedUsers(store);
  }
};

/** Changes when a change to the node's list starts and again when it ends. */
let nodeListRevision = 0;

const changeNodeList = async (
  type: 'add' | 'remove',
  kind: ListKind,
  items: string[]
) => {
  nodeListRevision += 1;
  try {
    await sendListAction(type, kind, items);
  } finally {
    nodeListRevision += 1;
  }
};

const setNodeItems = (
  store: JotaiStore,
  nodeKey: string,
  kind: ListKind,
  change: (items: string[]) => string[]
) => {
  const stored = store.get(blockedUsersAtom);
  const lists: NodeBlocks = nodeBlocks(stored, nodeKey);
  storeBlockedUsers(
    store,
    withNodeList(stored, nodeKey, { ...lists, [kind]: change(lists[kind]) })
  );
};

const removeFromNode = async (
  store: JotaiStore,
  nodeKey: string,
  kind: ListKind,
  wanted: string[]
) => {
  const held = nodeBlocks(store.get(blockedUsersAtom), nodeKey)[kind];
  const items = wanted.filter((item) => held.includes(item));
  if (!items.length) return;
  await changeNodeList('remove', kind, items);
  setNodeItems(store, nodeKey, kind, (current) =>
    current.filter((item) => !items.includes(item))
  );
};

/** Puts a block on the list of an own node too, as Hub does. */
const addToNode = async (
  store: JotaiStore,
  account: string,
  blocked: Array<readonly [ListKind, string]>
) => {
  const nodeKey = await currentOwnNodeKey();
  if (!nodeKey) return;
  for (const [kind, item] of blocked) {
    try {
      await changeNodeList('add', kind, [item]);
      setNodeItems(store, nodeKey, kind, (items) =>
        normalizeListItems([...items, item])
      );
      const mine = accountBlocks(store.get(blockedUsersAtom), account)[kind];
      // Unblocked again while the node was still answering.
      if (!Object.keys(mine).includes(item)) {
        await removeFromNode(store, nodeKey, kind, [item]);
      }
    } catch (error) {
      // The person is blocked on this phone all the same.
      console.warn('The node did not take over a block.', error);
    }
  }
};

/**
 * Takes over the list of an own node. The last copy stays when the node does
 * not answer, so its blocks also hold while the node is down.
 */
const refreshNodeList = async (store: JotaiStore): Promise<void> => {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const nodeKey = await currentOwnNodeKey();
    if (!nodeKey) return;
    const revision = nodeListRevision;
    const [addresses, names] = await Promise.all([
      sendListAction('get', 'addresses'),
      sendListAction('get', 'names'),
    ]);
    // An answer from before a block or unblock would undo it here.
    if (
      revision === nodeListRevision &&
      nodeKey === (await currentOwnNodeKey())
    ) {
      storeBlockedUsers(
        store,
        withNodeList(store.get(blockedUsersAtom), nodeKey, {
          addresses: normalizeListItems(addresses),
          names: normalizeListItems(names),
        })
      );
      return;
    }
  }
};

/**
 * Loads blocked list into atoms when authenticated. Does NOT subscribe to the
 * atoms, so the component that calls this will not re-render when the blocked
 * list changes. Use this in App/root; use useBlockedAddresses() in components
 * that need to read the list.
 */
export const useBlockedAddressesLoader = (isAuthenticated?: boolean) => {
  const store = useStore();
  const activeWalletAddress = useAtomValue(rawWalletAtom)?.address0 || '';
  const nodeUrl = useAtomValue(selectedNodeInfoAtom)?.url || '';

  // Before the effects of any child: chats and calls must never see a moment
  // without the list.
  useLayoutEffect(() => {
    if (!isAuthenticated || !activeWalletAddress) return;
    applyBlockedUsers(store);
  }, [activeWalletAddress, isAuthenticated, nodeUrl, store]);

  useEffect(() => {
    if (!isAuthenticated || !activeWalletAddress) return;
    refreshNodeList(store).catch((error) => {
      console.warn('The block list of the node could not be read.', error);
    });
  }, [activeWalletAddress, isAuthenticated, nodeUrl, store]);
};

export const useBlockedAddresses = (isAuthenticated?: boolean) => {
  const store = useStore();
  const activeWalletAddress = useAtomValue(rawWalletAtom)?.address0 || '';
  const blockedAddresses = useAtomValue(blockedAddressesAtom);
  const blockedNames = useAtomValue(blockedNamesAtom);

  const getAllBlockedUsers = useCallback(
    () => ({
      names: blockedNames,
      addresses: blockedAddresses,
    }),
    [blockedAddresses, blockedNames]
  );

  const refreshBlockedUsers = useCallback(async () => {
    if (!isAuthenticated || !activeWalletAddress) return;

    await refreshNodeList(store);
  }, [activeWalletAddress, isAuthenticated, store]);

  const isUserBlocked = useCallback(
    (address?: string | null) => !!address && !!blockedAddresses[address],
    [blockedAddresses]
  );

  /**
   * Works on any node: the phone's own list is what counts in GO, so this is
   * done once it holds the person and doesn't wait for an own node.
   */
  const addToBlockList = useCallback(
    async (address?: string | null, name?: string | null) => {
      const account = signedInAddress(store);
      if (!account) return;
      const before = store.get(blockedUsersAtom);
      const next = withBlocked(before, account, { address, name }, Date.now());
      if (next === before) return;
      void addToNode(store, account, [
        ...normalizeListItems([name]).map((item) => ['names', item] as const),
        ...normalizeListItems([address]).map(
          (item) => ['addresses', item] as const
        ),
      ]);
      try {
        storeBlockedUsers(store, next);
      } finally {
        executeEvent('updateChatMessagesWithBlocks', true);
      }
    },
    [store]
  );

  /** Throws when an own node keeps the person on its list. */
  const removeBlockFromList = useCallback(
    async (address?: string | null, name?: string | null) => {
      const account = signedInAddress(store);
      if (!account) return;
      const before = store.get(blockedUsersAtom);
      const names = namesToUnblock(before, account, { address, name });
      try {
        storeBlockedUsers(
          store,
          withUnblocked(before, account, { address, name })
        );

        const nodeKey = await currentOwnNodeKey();
        if (!nodeKey) return;
        await removeFromNode(store, nodeKey, 'names', names);
        await removeFromNode(
          store,
          nodeKey,
          'addresses',
          address ? [address] : []
        );
      } finally {
        executeEvent('updateChatMessagesWithBlocks', true);
      }
    },
    [store]
  );

  /**
   * For the places that know a person by name only: Block there also blocked
   * the owner's address, so both go. The name kept with an address may be one
   * its owner made up, so it only counts when the node doesn't answer.
   */
  const removeBlockByName = useCallback(
    async (name: string) => {
      const owner = await lookUpOwner(name);
      const addresses = owner
        ? [owner]
        : addressesNamed(
            store.get(blockedUsersAtom),
            signedInAddress(store),
            name
          );
      for (const address of addresses) await removeBlockFromList(address);
      await removeBlockFromList(undefined, name);
    },
    [removeBlockFromList, store]
  );

  /** Keeps a blocked person's name with the block, to show it in the list. */
  const nameBlockedAddress = useCallback(
    (address: string, name: string) => {
      const account = signedInAddress(store);
      if (!account) return;
      storeBlockedUsers(
        store,
        withAddressName(store.get(blockedUsersAtom), account, address, name)
      );
    },
    [store]
  );

  return useMemo(
    () => ({
      isUserBlocked,
      addToBlockList,
      removeBlockFromList,
      removeBlockByName,
      nameBlockedAddress,
      getAllBlockedUsers,
      refreshBlockedUsers,
    }),
    [
      isUserBlocked,
      addToBlockList,
      removeBlockFromList,
      removeBlockByName,
      nameBlockedAddress,
      getAllBlockedUsers,
      refreshBlockedUsers,
    ]
  );
};
