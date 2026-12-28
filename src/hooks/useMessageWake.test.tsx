import { act, renderHook } from '@testing-library/react';
import { createStore, Provider, useAtomValue } from 'jotai';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  blockedAddressesAtom,
  dmFriendsByAddressAtom,
  type DmFriendStored,
  userInfoAtom,
} from '../atoms/global';
import { dmNotifyCursor } from '../utils/dmNotifyCursor';
import {
  forgetShownAlert,
  reticulumDmAlertKey,
  wasAlertShown,
} from '../utils/reticulumChatAlerts';
import { MESSAGE_WAKE_GIVE_UP_MS, useMessageWake } from './useMessageWake';

const mocks = vi.hoisted(() => ({
  android: true,
  alertsOff: null as boolean | null,
  setContext: vi.fn(async (_options: any) => ({ ok: true })),
  report: vi.fn(async (_options: any) => ({ ok: true })),
  wake: null as ((event: { from: string; cursor: string }) => void) | null,
  plainAlert: null as
    | ((event: { from: string; cursor: string }) => void)
    | null,
  inTray: [] as { from: string; cursor: string }[],
  dismiss: vi.fn(),
  askNode: vi.fn(async (_address: string) => ''),
  removed: vi.fn(),
}));

vi.mock('../utils/androidApp', () => ({ isAndroidApp: () => mocks.android }));
vi.mock('../background/background', () => ({
  getUserSettings: vi.fn(async () => mocks.alertsOff),
  dismissOsNotificationByKey: mocks.dismiss,
  getPublicKey: mocks.askNode,
}));
vi.mock('../encryption/addressKeyCheck', () => ({
  publicKeyBelongsToAddress: (key: unknown, address: unknown) =>
    key === `key-of-${String(address)}`,
  isValidQortalAddress: () => true,
}));
vi.mock('../plugins/QortalBackground', () => ({
  QortalBackground: {
    setMessageAlertContext: mocks.setContext,
    reportMessageWake: mocks.report,
    getMessageAlerts: vi.fn(async () => ({ alerts: mocks.inTray })),
    addListener: vi.fn(async (name: string, listener: never) => {
      if (name === 'messageWake') mocks.wake = listener;
      if (name === 'plainMessageAlert') mocks.plainAlert = listener;
      return { remove: mocks.removed };
    }),
  },
}));

const ME = 'Qme';
const ANNA = 'Qanna';
const BEN = 'Qben';

type Row = {
  eventId: string;
  eventType?: string;
  senderAddress: string;
  recipientAddress: string;
  senderPublicKey?: string;
  timestamp: number;
};

const rows: Record<string, Row[]> = {};
let silenced: string[] = [];
let unread: Record<string, number> = {};
let directListener: ((payload: { event: unknown }) => void) | null = null;
let summaryListener: ((payload: { peerAddress: string }) => void) | null = null;
let presenceListener:
  | ((updates: { address: string; online: boolean }[]) => void)
  | null = null;
/** Who is online now, and whose key the stored messages hold. */
let online: string[] = [];
let keysInMessages: string[] = [];
let hidden = true;
let alertsPending: string[] = [];

const friend = (address: string, more: Partial<DmFriendStored> = {}) => ({
  publicKey: `key-of-${address}`,
  addedAt: 1,
  ...more,
});
const message = (from: string, eventId: string, more: Partial<Row> = {}) => ({
  eventId,
  eventType: 'message',
  senderAddress: from,
  recipientAddress: from === ME ? ANNA : ME,
  timestamp: Date.now(),
  ...more,
});
const store = (peer: string, row: Row) => {
  rows[peer] = [...(rows[peer] ?? []), row];
};
/** Stored by the chat engine, and told to the page. */
const arrive = (peer: string, row: Row) => {
  store(peer, row);
  directListener?.({ event: row });
};

const settle = (ms = 0) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const setHidden = (value: boolean) => {
  hidden = value;
  document.dispatchEvent(new Event('visibilitychange'));
};
let wokenFor = '';
const wakeFor = (from: string, cursor: string) => {
  wokenFor = cursor;
  mocks.wake?.({ from, cursor });
};
/** What was reported about the event the page was woken for. */
const results = () =>
  mocks.report.mock.calls
    .filter(([options]) => options.cursor === wokenFor)
    .map(([options]) => options.result as string);
const lastContext = () => mocks.setContext.mock.lastCall?.[0];

const mount = (
  friends: Record<string, DmFriendStored> = {
    [ANNA]: friend(ANNA, { name: ' Anna ' }),
    [BEN]: friend(BEN),
  },
  options: { blocked?: Record<string, boolean>; enabled?: boolean } = {}
) => {
  const jotai = createStore();
  jotai.set(blockedAddressesAtom, options.blocked ?? {});
  return renderHook(
    (props: { friends: Record<string, DmFriendStored>; enabled: boolean }) =>
      useMessageWake({
        myAddress: ME,
        enabled: props.enabled,
        friendsByAddress: props.friends,
        isAlertPending: (address) => alertsPending.includes(address),
      }),
    {
      initialProps: { friends, enabled: options.enabled ?? true },
      wrapper: ({ children }: { children: ReactNode }) => (
        <Provider store={jotai}>{children}</Provider>
      ),
    }
  );
};

/** With the friend list as it is saved, so a change of it comes back. */
const mountSaved = (friends: Record<string, DmFriendStored>) => {
  const jotai = createStore();
  jotai.set(userInfoAtom, { address: ME });
  jotai.set(dmFriendsByAddressAtom, friends);
  renderHook(
    () =>
      useMessageWake({
        myAddress: ME,
        enabled: true,
        friendsByAddress: useAtomValue(dmFriendsByAddressAtom),
        isAlertPending: () => false,
      }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <Provider store={jotai}>{children}</Provider>
      ),
    }
  );
  return () => jotai.get(dmFriendsByAddressAtom);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_800_000_000_000);
  vi.clearAllMocks();
  Object.assign(mocks, {
    android: true,
    alertsOff: null,
    wake: null,
    plainAlert: null,
    inTray: [],
  });
  forgetShownAlert(reticulumDmAlertKey(ANNA));
  unread = {};
  for (const key of Object.keys(rows)) delete rows[key];
  silenced = [];
  alertsPending = [];
  online = [];
  keysInMessages = [];
  hidden = true;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  window.reticulumChat = {
    onDirectEvent: vi.fn((listener) => {
      directListener = listener;
      return () => {
        directListener = null;
      };
    }),
    onDirectSummaryChanged: vi.fn((listener) => {
      summaryListener = listener;
      return () => {
        summaryListener = null;
      };
    }),
    getDirectSummaries: vi.fn(async (_me: string, peer?: string) =>
      Object.keys(rows)
        .filter((address) => !peer || address === peer)
        .map((address) => ({
          peerAddress: address,
          lastEvent: rows[address][rows[address].length - 1] ?? null,
          silenced: silenced.includes(address),
          unreadCount: unread[address] ?? 0,
        }))
    ),
    getDirectHistory: vi.fn(async (_me: string, peer: string, limit: number) =>
      (rows[peer] ?? []).slice(-limit)
    ),
    getDirectE2eState: vi.fn(async (_me: string, peer: string) => ({
      success: true,
      conversationId: 'c',
      encrypted: false,
      streams: [],
      peerPublicKey: keysInMessages.includes(peer) ? `key-of-${peer}` : null,
    })),
  } as unknown as typeof window.reticulumChat;
  window.presence = {
    getStatus: vi.fn(async (address: string) => ({
      sessions: online.includes(address)
        ? [{ publicKey: `key-of-${address}` }]
        : [],
    })),
    onUpdateBatch: vi.fn((listener) => {
      presenceListener = listener;
      return () => {
        presenceListener = null;
      };
    }),
  } as unknown as typeof window.presence;
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (window as { reticulumChat?: unknown }).reticulumChat;
  delete (window as { presence?: unknown }).presence;
  localStorage.clear();
});

describe('what native code is told', () => {
  it('names the friends and the newest event of each chat, whoever wrote it', async () => {
    store(ANNA, message(ANNA, 'old'));
    store(ANNA, message(ME, 'my-answer'));
    mount();
    await settle();
    expect(lastContext()).toEqual({
      address: ME,
      alertsOn: true,
      friends: [
        {
          address: ANNA,
          name: 'Anna',
          publicKey: `key-of-${ANNA}`,
          cursor: dmNotifyCursor(rows[ANNA][1]),
        },
        { address: BEN, name: '', publicKey: `key-of-${BEN}`, cursor: '' },
      ],
    });
  });

  it('leaves out silenced and blocked people and keys that are not theirs', async () => {
    store(ANNA, message(ANNA, 'one'));
    silenced = [ANNA];
    mount(
      {
        [ANNA]: friend(ANNA),
        [BEN]: friend(BEN),
        Qwrong: friend('Qwrong', { publicKey: 'key-of-Qother' }),
        Qcarl: friend('Qcarl'),
      },
      { blocked: { [BEN]: true } }
    );
    await settle();
    expect(lastContext().friends.map((one: any) => one.address)).toEqual([
      'Qcarl',
    ]);
  });

  it('takes a missing key from the last message of that friend', async () => {
    store(ANNA, message(ANNA, 'one', { senderPublicKey: `key-of-${ANNA}` }));
    mount({ [ANNA]: friend(ANNA, { publicKey: '' }) });
    await settle();
    expect(lastContext().friends[0].publicKey).toBe(`key-of-${ANNA}`);
  });

  it('is told when GO leaves the screen, not while it is on it', async () => {
    hidden = false;
    const view = mount();
    await settle(60_000);
    expect(mocks.setContext).not.toHaveBeenCalled();
    setHidden(true);
    await settle();
    expect(mocks.setContext).toHaveBeenCalledTimes(1);
    view.rerender({ friends: { [BEN]: friend(BEN) }, enabled: true });
    await settle();
    expect(lastContext().friends).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('says so when alerts are turned off, and when chat is', async () => {
    mocks.alertsOff = true;
    const view = mount();
    await settle();
    expect(lastContext().alertsOn).toBe(false);
    view.rerender({ friends: {}, enabled: false });
    await settle();
    expect(lastContext()).toEqual({
      address: '',
      alertsOn: false,
      friends: [],
    });
    expect(mocks.removed).toHaveBeenCalled();
  });

  it('does nothing outside the Android app', async () => {
    mocks.android = false;
    mount();
    await settle();
    expect(mocks.setContext).not.toHaveBeenCalled();
    expect(mocks.wake).toBeNull();
  });
});

describe('a friend saved without a key', () => {
  const keyless = () => ({
    [ANNA]: friend(ANNA, { name: 'Anna', publicKey: '' }),
    [BEN]: friend(BEN),
  });

  it('gets it from the stored messages when GO leaves the screen', async () => {
    store(ANNA, message(ANNA, 'hello'));
    store(ANNA, message(ME, 'my-answer'));
    keysInMessages = [ANNA];
    hidden = false;
    const saved = mountSaved(keyless());
    await settle(10);
    setHidden(true);
    await settle(10);
    expect(saved()[ANNA]).toEqual(friend(ANNA, { name: 'Anna' }));
    expect(lastContext().friends).toContainEqual({
      address: ANNA,
      name: 'Anna',
      publicKey: `key-of-${ANNA}`,
      cursor: dmNotifyCursor(rows[ANNA][1]),
    });
  });

  it('gets it from their first message, on screen as well', async () => {
    hidden = false;
    const saved = mountSaved(keyless());
    await settle(10);
    arrive(ANNA, message(ANNA, 'forged', { senderPublicKey: 'key-of-Qother' }));
    await settle(10);
    expect(saved()[ANNA].publicKey).toBe('');
    arrive(ANNA, message(ANNA, 'hi', { senderPublicKey: `key-of-${ANNA}` }));
    await settle(10);
    expect(saved()[ANNA].publicKey).toBe(`key-of-${ANNA}`);
  });

  it('gets it when they come online', async () => {
    hidden = false;
    const saved = mountSaved(keyless());
    await settle(10);
    online = [ANNA, BEN, 'Qstranger'];
    presenceListener?.(online.map((address) => ({ address, online: true })));
    await settle(10);
    expect(Object.keys(saved())).toEqual([ANNA, BEN]);
    expect(saved()[ANNA].publicKey).toBe(`key-of-${ANNA}`);
    expect(window.presence?.getStatus).toHaveBeenCalledTimes(1);
  });

  it('is looked for once each time GO leaves the screen', async () => {
    mountSaved({ ...keyless(), Qcarl: friend('Qcarl', { publicKey: '' }) });
    keysInMessages = [ANNA];
    await settle(10);
    // Anna's key was found and the friends were told again meanwhile.
    expect(lastContext().friends).toHaveLength(2);
    expect(mocks.askNode.mock.calls).toEqual([['Qcarl']]);
    setHidden(false);
    mocks.askNode.mockResolvedValueOnce('key-of-Qcarl');
    setHidden(true);
    await settle(10);
    expect(mocks.askNode).toHaveBeenCalledTimes(2);
    expect(lastContext().friends).toHaveLength(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('is looked for again after a quick look at GO', async () => {
    hidden = false;
    mountSaved(keyless());
    let told = () => {};
    mocks.setContext.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          told = () => resolve({ ok: true });
        })
    );
    setHidden(true);
    await settle(10);
    // Back on screen before native code had taken the friends.
    setHidden(false);
    told();
    await settle(10);
    setHidden(true);
    await settle(10);
    expect(mocks.askNode.mock.calls).toEqual([[ANNA], [ANNA]]);
  });
});

describe('a wake', () => {
  it('ends as soon as the message is here', async () => {
    mount();
    const row = message(ANNA, 'new');
    wakeFor(ANNA, dmNotifyCursor(row));
    await settle(3_000);
    expect(results()).toEqual([]);
    arrive(ANNA, row);
    await settle(1_000);
    expect(mocks.report.mock.calls).toEqual([
      [{ from: ANNA, cursor: dmNotifyCursor(row), result: 'held' }],
    ]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ends at once when the message is here already', async () => {
    const row = message(ANNA, 'new');
    store(ANNA, row);
    store(ANNA, message(ME, 'answered on another device'));
    mount();
    await settle();
    wakeFor(ANNA, dmNotifyCursor(row));
    await settle();
    expect(results()).toEqual(['held']);
  });

  it('also ends for a reaction, which has no alert', async () => {
    mount();
    const row = message(ANNA, 'smile', { eventType: 'reaction_add' });
    wakeFor(ANNA, dmNotifyCursor(row));
    await settle();
    arrive(ANNA, row);
    await settle(1_000);
    expect(results()).toEqual(['held']);
  });

  it('is kept up by a message with another name', async () => {
    mount();
    wakeFor(ANNA, 'AbCdEfGh01');
    await settle();
    arrive(ANNA, message(ANNA, 'older'));
    await settle(1_000);
    expect(results()).toEqual([]);
  });

  it('gives up on a message that never comes', async () => {
    mount();
    wakeFor(ANNA, 'AbCdEfGh01');
    await settle(MESSAGE_WAKE_GIVE_UP_MS - 1_000);
    expect(results()).toEqual([]);
    await settle(1_000);
    expect(results()).toEqual(['missing']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('looks at the end once more, for a message no event told of', async () => {
    mount();
    const row = message(ANNA, 'new');
    wakeFor(ANNA, dmNotifyCursor(row));
    await settle(10_000);
    store(ANNA, row);
    await settle(MESSAGE_WAKE_GIVE_UP_MS);
    expect(results()).toEqual(['held']);
  });

  it('goes on until an alert that waits its turn is out', async () => {
    mount();
    const row = message(ANNA, 'new', { timestamp: Date.now() - 90_000 });
    wakeFor(ANNA, dmNotifyCursor(row));
    await settle(2_000);
    alertsPending = [ANNA];
    arrive(ANNA, row);
    await settle(10_000);
    expect(results()).toEqual(['waiting']);
    alertsPending = [];
    await settle(1_000);
    expect(results()).toEqual(['waiting', 'held']);
  });

  it('also waits for the alert of a friend whose message came along', async () => {
    mount();
    const row = message(ANNA, 'new');
    wakeFor(ANNA, dmNotifyCursor(row));
    await settle();
    alertsPending = [BEN];
    arrive(BEN, message(BEN, 'from ben'));
    arrive(ANNA, row);
    await settle(5_000);
    expect(results()).toContain('waiting');
    expect(results()).not.toContain('missing');
    expect(
      mocks.report.mock.calls.some(
        ([one]) => one.from === ANNA && one.result === 'held'
      )
    ).toBe(false);
    alertsPending = [];
    await settle(1_000);
    expect(mocks.report.mock.lastCall?.[0]).toMatchObject({
      from: ANNA,
      result: 'held',
    });
  });

  it('does not wait for an alert for ever', async () => {
    mount();
    const row = message(ANNA, 'new');
    alertsPending = [ANNA];
    wakeFor(ANNA, dmNotifyCursor(row));
    arrive(ANNA, row);
    await settle(80_000);
    expect(results()).toEqual(['waiting', 'held']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('without a name ends with anything new from that friend', async () => {
    mount();
    wakeFor(ANNA, '');
    await settle(1_000);
    expect(results()).toEqual([]);
    arrive(ANNA, message(ANNA, 'new'));
    await settle(1_000);
    expect(results()).toEqual(['held']);
  });

  it('is over when GO comes on screen', async () => {
    mount();
    wakeFor(ANNA, 'AbCdEfGh01');
    await settle(1_000);
    setHidden(false);
    await settle(60_000);
    expect(results()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('off screen without a wake', () => {
  it('tells native what came in, so a repeat does not wake the page', async () => {
    mount();
    await settle();
    const row = message(ANNA, 'new');
    arrive(ANNA, row);
    expect(mocks.report).toHaveBeenLastCalledWith({
      from: ANNA,
      cursor: dmNotifyCursor(row),
      result: 'held',
    });
    mocks.report.mockClear();
    arrive('Qstranger', message('Qstranger', 'hi'));
    arrive(ANNA, message(ME, 'mine'));
    setHidden(false);
    arrive(ANNA, message(ANNA, 'on screen'));
    expect(mocks.report).not.toHaveBeenCalled();
  });
});

describe('an alert native code posted', () => {
  const alertKey = reticulumDmAlertKey(ANNA);

  it('stays until its message is here and read', async () => {
    store(ANNA, message(ANNA, 'read before'));
    mount();
    const row = message(ANNA, 'new');
    mocks.plainAlert?.({ from: ANNA, cursor: dmNotifyCursor(row) });
    await settle();
    // The chat changes while the message is still missing: nothing is unread.
    summaryListener?.({ peerAddress: ANNA });
    await settle();
    expect(mocks.dismiss).not.toHaveBeenCalled();
    expect(wasAlertShown(alertKey)).toBe(false);

    unread = { [ANNA]: 1 };
    arrive(ANNA, row);
    await settle();
    expect(mocks.dismiss).not.toHaveBeenCalled();
    // From now on the usual check takes it back once the chat is read.
    expect(wasAlertShown(alertKey)).toBe(true);
  });

  it('goes when the event was no message, or was read on another device', async () => {
    mount();
    const row = message(ANNA, 'smile', { eventType: 'reaction_add' });
    mocks.plainAlert?.({ from: ANNA, cursor: dmNotifyCursor(row) });
    await settle();
    arrive(ANNA, row);
    await settle();
    expect(mocks.dismiss).toHaveBeenCalledWith(alertKey);
  });

  it('is found by a page that starts later, and when GO comes on screen', async () => {
    store(ANNA, message(ANNA, 'read on the Hub'));
    mocks.inTray = [{ from: ANNA, cursor: '' }];
    mount();
    await settle();
    expect(mocks.dismiss).toHaveBeenCalledWith(alertKey);

    mocks.dismiss.mockClear();
    forgetShownAlert(alertKey);
    mocks.inTray = [{ from: ANNA, cursor: dmNotifyCursor(rows[ANNA][0]) }];
    setHidden(false);
    await settle();
    expect(mocks.dismiss).toHaveBeenCalledWith(alertKey);
  });

  it('is left alone before the chat engine knows the chat', async () => {
    mocks.inTray = [{ from: ANNA, cursor: '' }];
    mount();
    await settle();
    expect(mocks.dismiss).not.toHaveBeenCalled();
    unread = { [ANNA]: 1 };
    store(ANNA, message(ANNA, 'unread'));
    summaryListener?.({ peerAddress: ANNA });
    await settle();
    expect(mocks.dismiss).not.toHaveBeenCalled();
    expect(wasAlertShown(alertKey)).toBe(true);
  });
});
