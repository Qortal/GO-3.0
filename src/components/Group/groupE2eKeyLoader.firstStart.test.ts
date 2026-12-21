import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  bytesToBase64,
  keyFingerprint,
} from '../../../electron/src/reticulum-e2e';
import {
  GROUP_KEY_HANDOVER_RETRIES,
  GROUP_KEY_HANDOVER_RETRY_MS,
  GROUP_KEY_NEEDED_RETRY_LIMIT_MS,
  GROUP_KEY_RELOAD_MIN_MS,
  GROUP_KEY_RETRY_MS,
  GroupE2eKeyLoader,
  type GroupKeyLoaderDeps,
} from './groupE2eKeyLoader';
import type { GroupKeyUnionResult } from './groupKeyUnionLoader';
import type { GroupKeyUnionEntry } from './groupKeyUnion';

// A private group's key list loaded at the first start, while the chat
// engine refuses keys for longer than the quick hand-over tries last (busy
// first start, a call that timed out), with no `ready` in between.
const GROUP = 1228;
const keyBytes = (fill: number) => new Uint8Array(32).fill(fill);
const entry = (keyNumber: number): GroupKeyUnionEntry => ({
  keyNumber,
  fingerprint: keyFingerprint(keyBytes(keyNumber)),
  entry: { messageKey: bytesToBase64(keyBytes(keyNumber)) },
  publisher: 'Admin One',
  publishedAt: 100,
  current: true,
});
/** How long the quick tries last after the first hand-over. */
const QUICK_TRIES_MS = GROUP_KEY_HANDOVER_RETRY_MS * GROUP_KEY_HANDOVER_RETRIES;

let loader: GroupE2eKeyLoader | null = null;
let refusing: boolean;
let taken: number[];
let sendKeys: ReturnType<typeof vi.fn<GroupKeyLoaderDeps['sendKeys']>>;
let load: ReturnType<typeof vi.fn<GroupKeyLoaderDeps['load']>>;

const makeLoader = () => {
  loader = new GroupE2eKeyLoader({
    account: 'QaccountOne',
    load,
    sendKeys,
    getMarked: async () => ({ ok: true, groupIds: [GROUP] }),
    mark: async () => true,
    onStates: () => undefined,
    random: () => 0,
  });
  return loader;
};

/**
 * The first load and hand-over, then every quick try, all refused. Answers
 * when the first load ran.
 */
const refusedPastQuickTries = async () => {
  const start = Date.now();
  makeLoader().setGroups([{ groupId: GROUP, isAdmin: false }]);
  await vi.advanceTimersByTimeAsync(0);
  expect(sendKeys).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(QUICK_TRIES_MS);
  expect(sendKeys).toHaveBeenCalledTimes(GROUP_KEY_HANDOVER_RETRIES + 1);
  return start;
};

beforeEach(() => {
  vi.useFakeTimers();
  refusing = true;
  taken = [];
  sendKeys = vi.fn<GroupKeyLoaderDeps['sendKeys']>(async () => {
    if (refusing) return { ok: false, error: 'ipc_failed' };
    taken.push(Date.now());
    return { ok: true };
  });
  load = vi.fn<GroupKeyLoaderDeps['load']>(
    async (groupId, scope): Promise<GroupKeyUnionResult> => ({
      status: 'ok',
      groupId,
      scope,
      entries: [8, 7, 6].map(entry),
      collisions: [],
    })
  );
});

afterEach(() => {
  loader?.dispose();
  loader = null;
  vi.useRealTimers();
});

describe('keys main refused at the first start', () => {
  it('reach main within 2 minutes once it takes keys again, with no load', async () => {
    const start = await refusedPastQuickTries();

    // Main takes keys again; no `ready` is sent (it never stopped).
    refusing = false;
    const since = Date.now();
    await vi.advanceTimersByTimeAsync(GROUP_KEY_RETRY_MS);
    expect(taken).toHaveLength(1);
    expect(taken[0] - since).toBeLessThanOrEqual(GROUP_KEY_RETRY_MS);
    // Handed over from the keys held here: the node was asked once.
    expect(load).toHaveBeenCalledTimes(1);

    // Taken: not handed over again before the list's next load.
    const calls = sendKeys.mock.calls.length;
    await vi.advanceTimersByTimeAsync(
      start + GROUP_KEY_RELOAD_MIN_MS - 1 - Date.now()
    );
    expect(sendKeys).toHaveBeenCalledTimes(calls);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('are handed over every 2 minutes while main refuses, never loaded sooner', async () => {
    await refusedPastQuickTries();
    await vi.advanceTimersByTimeAsync(GROUP_KEY_RETRY_MS * 3);
    expect(sendKeys).toHaveBeenCalledTimes(GROUP_KEY_HANDOVER_RETRIES + 4);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('are tried quickly again when main says it is ready', async () => {
    await refusedPastQuickTries();
    await loader!.resendKeys();
    const calls = sendKeys.mock.calls.length;
    refusing = false;
    await vi.advanceTimersByTimeAsync(GROUP_KEY_HANDOVER_RETRY_MS);
    expect(sendKeys).toHaveBeenCalledTimes(calls + 1);
    expect(taken).toHaveLength(1);
  });

  it('stop on lock', async () => {
    await refusedPastQuickTries();
    loader!.setLocked(true);
    const calls = sendKeys.mock.calls.length;
    await vi.advanceTimersByTimeAsync(GROUP_KEY_RETRY_MS * 3);
    expect(sendKeys).toHaveBeenCalledTimes(calls);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stop on sign-out, account switch and unmount', async () => {
    await refusedPastQuickTries();
    loader!.dispose();
    const calls = sendKeys.mock.calls.length;
    await vi.advanceTimersByTimeAsync(GROUP_KEY_RETRY_MS * 3);
    expect(sendKeys).toHaveBeenCalledTimes(calls);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stop for a list no longer loaded here', async () => {
    await refusedPastQuickTries();
    loader!.setGroups([]);
    const calls = sendKeys.mock.calls.length;
    await vi.advanceTimersByTimeAsync(GROUP_KEY_RETRY_MS * 3);
    expect(sendKeys).toHaveBeenCalledTimes(calls);
  });
});

describe('a request for keys main makes before the group is known here', () => {
  // Main names key 9; the admins' files hold up to 8 so far.
  const need = (scope: 'g' | 'a') => ({
    groupId: GROUP,
    scope,
    keyNumber: 9,
  });
  const loadsOf = (scope: 'g' | 'a') =>
    load.mock.calls.filter(([, s]) => s === scope).length;

  beforeEach(() => {
    refusing = false;
  });

  it("is served by the list's first load, then looked for every 2 minutes", async () => {
    makeLoader().keysNeeded(need('g'));
    loader!.setGroups([{ groupId: GROUP, isAdmin: false }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(loadsOf('g')).toBe(1);
    await vi.advanceTimersByTimeAsync(GROUP_KEY_RETRY_MS);
    expect(loadsOf('g')).toBe(2);
  });

  it('for the admin key is served once the account is known as an admin', async () => {
    makeLoader().setGroups([{ groupId: GROUP, isAdmin: false }]);
    await vi.advanceTimersByTimeAsync(0);
    loader!.keysNeeded(need('a'));
    loader!.setGroups([{ groupId: GROUP, isAdmin: true }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(loadsOf('a')).toBe(1);
    await vi.advanceTimersByTimeAsync(GROUP_KEY_RETRY_MS);
    expect(loadsOf('a')).toBe(2);
    expect(loadsOf('g')).toBe(1);
  });

  it('is dropped on lock', async () => {
    makeLoader().keysNeeded(need('g'));
    loader!.setLocked(true);
    loader!.setLocked(false);
    loader!.setGroups([{ groupId: GROUP, isAdmin: false }]);
    await vi.advanceTimersByTimeAsync(GROUP_KEY_RETRY_MS);
    expect(loadsOf('g')).toBe(1);
  });

  it('is kept for 30 minutes at most', async () => {
    makeLoader().keysNeeded(need('g'));
    await vi.advanceTimersByTimeAsync(GROUP_KEY_NEEDED_RETRY_LIMIT_MS);
    loader!.setGroups([{ groupId: GROUP, isAdmin: false }]);
    await vi.advanceTimersByTimeAsync(GROUP_KEY_RETRY_MS);
    expect(loadsOf('g')).toBe(1);
  });
});
