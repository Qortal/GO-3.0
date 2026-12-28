import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// GO: a Q-App's publish in the phone shell's ongoing transactions window,
// with the real publish store, and the ring around the account picture.
vi.mock('../../App', () => ({ getBaseApiReact: () => 'http://node.test' }));
vi.mock('../../utils/globalApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/globalApi')>()),
  getBaseApiReact: () => 'http://node.test',
}));
vi.mock('../Chat/reticulumJoinUnreadBaseline', () => ({
  applyReticulumJoinUnreadBaseline: vi.fn(),
  resolveReticulumMembershipJoinedAt: vi.fn(async () => null),
}));

import '../../i18n/i18n';
import { userInfoAtom } from '../../atoms/global';
import { appLockedAtom } from '../../atoms/presence';
import { ANDROID_BACK_EVENT } from '../../bridge/capacitorBridge';
import {
  beginPublishJob,
  finishPublishJob,
  getPublishWindowSnapshot,
  noteAppGone,
  noteAppWindow,
  notePublishProgress,
  notePublishRowFailed,
  notePublishRowPublished,
  offerToTryAgain,
  PUBLISHED_LINGER_EXPANDED_MS,
  resetPublishWindowForTests,
} from '../../qdn/publish/publishJobs';
import {
  executeEvent,
  subscribeToEvent,
  unsubscribeFromEvent,
} from '../../utils/events';
import { qappTabOnScreenAtom } from '../Mobile/mobileQappFrame';
import { AvatarTxRing } from './AvatarTxRing';
import { PhoneOngoingTransactions } from './PhoneOngoingTransactions';
import {
  taskWindowOpenAtom,
  txFailedAtom,
  txPendingCountAtom,
} from './taskWindowState';

const MB = 1024 * 1024;
const snacks: { message: string; type: string }[] = [];
const onSnack = (event: CustomEvent) => snacks.push(event.detail);

let store: ReturnType<typeof createStore>;
let view: ReturnType<typeof render>;
const show = () => {
  view = render(
    <Provider store={store}>
      <AvatarTxRing labelId="ring" />
      <PhoneOngoingTransactions getUserInfo={async () => undefined} />
    </Provider>
  );
};

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}', { status: 500 }))
  );
  resetPublishWindowForTests();
  store = createStore();
  store.set(userInfoAtom, { address: `Q${'P'.repeat(33)}` } as never);
  snacks.length = 0;
  subscribeToEvent('openGlobalSnackBar', onSnack);
  show();
});
afterEach(() => {
  act(() => resetPublishWindowForTests());
  unsubscribeFromEvent('openGlobalSnackBar', onSnack);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const FILES = [
  { service: 'VIDEO', label: 'holiday.mp4', bytes: 40 * MB },
  { service: 'DOCUMENT', label: 'qshare_details', bytes: 900 },
];

/** A publish of `appName`; `hidden`: GO hid the app's own window. */
const publish = ({
  appName = 'Q-Share',
  tabId = 'tab-1',
  hidden = true,
  rows = FILES,
} = {}) => {
  let id = '';
  act(() => {
    id = beginPublishJob({ tabId, appName, appService: 'APP', rows });
    noteAppWindow(id, hidden ? 'hidden' : 'none');
  });
  return id;
};
const upload = (id: string, sentChunks: number) =>
  act(() =>
    notePublishProgress(id, 0, {
      stage: 'uploading',
      sentChunks,
      totalChunks: 8,
    })
  );
/** The first file fails, and the app waits for what the person says. */
const fail = (id: string) => {
  let answer: Promise<boolean> | null = null;
  act(() => {
    notePublishRowPublished(id, 1);
    notePublishRowFailed(id, 0, 'node did not answer');
    answer = offerToTryAgain(id);
  });
  return answer as unknown as Promise<boolean>;
};
const succeed = (id: string) =>
  act(() => {
    notePublishRowPublished(id, 0);
    notePublishRowPublished(id, 1);
    finishPublishJob(id);
  });

const isOpen = () => store.get(taskWindowOpenAtom);
const setOpen = (open: boolean) =>
  act(() => store.set(taskWindowOpenAtom, open));
const jobs = () => screen.getAllByTestId('publish-job');
const ring = () => screen.getByTestId('AvatarTxRing');
const ringWords = () => document.getElementById('ring')?.textContent;

describe('a publish of a Q-App', () => {
  it('opens the window in place of the app’s own one', () => {
    const id = publish();
    expect(isOpen()).toBe(true);
    upload(id, 4);
    const card = screen.getByRole('group', { name: 'Q-Share · 2 files' });
    expect(card).toHaveTextContent('49%');
    expect(card).toHaveTextContent('20.0 MB of 40.0 MB');
    expect(card).toHaveTextContent('holiday.mp4');
  });

  it('goes on behind the app, and the ring shows how far it is', () => {
    const id = publish();
    fireEvent.click(screen.getByRole('button', { name: 'Keep using Q-Share' }));
    expect(isOpen()).toBe(false);
    expect(getPublishWindowSnapshot().view).toBe('minimized');
    upload(id, 4);
    expect(ring()).toHaveAttribute('data-state', 'pending');
    expect(ring()).toHaveAttribute('data-progress', '0.490');
    expect(ringWords()).toBe('Publishing to QDN, 49%');
    expect(store.get(txPendingCountAtom)).toBe(1);
    expect(store.get(txFailedAtom)).toBe(false);

    setOpen(true);
    expect(jobs()).toHaveLength(1);
  });

  it('opens nothing when the app showed nothing to hide', () => {
    publish({ hidden: false });
    expect(isOpen()).toBe(false);
    expect(ring()).toHaveAttribute('data-state', 'pending');
  });

  it('takes the window along when all of it went through', () => {
    vi.useFakeTimers();
    const id = publish();
    succeed(id);
    expect(jobs()[0]).toHaveTextContent('Published to QDN');
    act(() => {
      vi.advanceTimersByTime(PUBLISHED_LINGER_EXPANDED_MS);
    });
    expect(isOpen()).toBe(false);
    expect(ring()).toHaveAttribute('data-state', 'idle');
  });

  it('leaves a window the person opened as it is', () => {
    vi.useFakeTimers();
    const id = publish({ hidden: false });
    setOpen(true);
    succeed(id);
    act(() => {
      vi.advanceTimersByTime(PUBLISHED_LINGER_EXPANDED_MS);
    });
    expect(isOpen()).toBe(true);
    expect(screen.queryByTestId('publish-job')).toBeNull();
    expect(screen.getByText('No transactions yet')).toBeInTheDocument();
  });

  it('that failed says so once, stays red, and can be tried again', async () => {
    const id = publish();
    setOpen(false);
    const answer = fail(id);
    expect(isOpen()).toBe(false);
    expect(snacks).toEqual([
      {
        message:
          'The publish from Q-Share failed. Tap your picture, then Ongoing transactions, to try again.',
        type: 'error',
      },
    ]);
    expect(ring()).toHaveAttribute('data-state', 'failed');
    expect(ringWords()).toBe('Publish failed');
    // The row in the account menu is red with it.
    expect(store.get(txFailedAtom)).toBe(true);

    setOpen(true);
    const card = jobs()[0];
    expect(card).toHaveTextContent('1 of 2 files published');
    expect(card).toHaveTextContent('node did not answer');
    // What failed comes first.
    expect(
      within(card)
        .getAllByTestId('qdn-publish-row')
        .map((row) => row.textContent)
    ).toEqual([
      expect.stringContaining('holiday.mp4'),
      expect.stringContaining('qshare_details'),
    ]);
    fireEvent.click(within(card).getByRole('button', { name: 'Try again' }));
    await expect(answer).resolves.toBe(true);
    expect(ring()).toHaveAttribute('data-state', 'pending');
    expect(snacks).toHaveLength(1);
  });

  it('that failed waits in the window when it is closed', async () => {
    const id = publish();
    const answer = fail(id);
    // In front of the person already: nothing more to say.
    expect(snacks).toEqual([]);
    setOpen(false);
    expect(ring()).toHaveAttribute('data-state', 'failed');
    setOpen(true);
    fireEvent.click(screen.getByRole('button', { name: 'Back to Q-Share' }));
    await expect(answer).resolves.toBe(false);
  });

  it('that cannot be tried again is gone once it was seen', () => {
    const id = publish();
    act(() => {
      notePublishRowFailed(id, 0, 'invalid name');
      finishPublishJob(id);
    });
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(
      within(jobs()[0]).getByRole('button', { name: 'Close' })
    ).toBeInTheDocument();
    setOpen(false);
    expect(ring()).toHaveAttribute('data-state', 'idle');
    expect(getPublishWindowSnapshot().jobs).toHaveLength(0);
  });

  it('is one of several: each has its own Try again', async () => {
    const first = publish();
    const second = publish({ appName: 'Torq', tabId: 'tab-2' });
    const answer = fail(first);
    upload(second, 2);
    // The one that waits for an answer is on top.
    expect(jobs().map((card) => card.getAttribute('aria-labelledby'))).toEqual([
      expect.any(String),
      expect.any(String),
    ]);
    expect(jobs()[0]).toHaveTextContent('Q-Share · 2 files');
    expect(jobs()[1]).toHaveTextContent('Torq · 2 files');
    expect(ring()).toHaveAttribute('data-state', 'failed');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await expect(answer).resolves.toBe(true);
  });

  it('with many files lists the ones at work, and all of them on a tap', () => {
    const id = publish({
      rows: Array.from({ length: 12 }, (_, index) => ({
        service: 'IMAGE',
        label: `photo-${index + 1}.webp`,
        bytes: MB,
      })),
    });
    act(() => notePublishRowPublished(id, 0));
    act(() =>
      notePublishProgress(id, 1, {
        stage: 'uploading',
        sentChunks: 0,
        totalChunks: 1,
      })
    );
    const files = () => screen.getAllByTestId('qdn-publish-row');
    expect(files()).toHaveLength(1);
    expect(files()[0]).toHaveTextContent('photo-2.webp');
    const all = screen.getByRole('button', { name: 'All files' });
    expect(all).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(all);
    expect(files()).toHaveLength(12);
  });

  it('that needs the node’s key leads to the node settings', () => {
    const opened = vi.fn();
    subscribeToEvent('openNodeSettings', opened);
    const id = publish({ hidden: false });
    act(() => {
      notePublishRowFailed(id, 0, 'key', { needsNodeKey: true });
      finishPublishJob(id);
    });
    setOpen(true);
    fireEvent.click(screen.getByRole('button', { name: 'Open node settings' }));
    unsubscribeFromEvent('openNodeSettings', opened);
    expect(opened).toHaveBeenCalledTimes(1);
    expect(isOpen()).toBe(false);
  });

  it('leads back to its app when that is not on screen', () => {
    const selected = vi.fn();
    subscribeToEvent('setSelectedTab', selected);
    act(() =>
      executeEvent('setTabsToNav', {
        data: {
          tabs: [{ tabId: 'tab-1', name: 'Q-Share', service: 'APP' }],
          // Still the chosen tab on Home and in Chat.
          selectedTab: { tabId: 'tab-1', name: 'Q-Share', service: 'APP' },
        },
      })
    );
    act(() => store.set(qappTabOnScreenAtom, 'tab-1'));
    publish();
    expect(screen.queryByRole('button', { name: 'Open Q-Share' })).toBeNull();
    act(() => store.set(qappTabOnScreenAtom, null));
    fireEvent.click(screen.getByRole('button', { name: 'Open Q-Share' }));
    unsubscribeFromEvent('setSelectedTab', selected);
    expect(selected).toHaveBeenCalledTimes(1);
    expect(isOpen()).toBe(false);
    act(() =>
      executeEvent('setTabsToNav', { data: { tabs: [], selectedTab: null } })
    );
  });

  it('leaves the window to Android back, and goes on', () => {
    publish();
    act(() => {
      window.dispatchEvent(
        new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true })
      );
    });
    expect(isOpen()).toBe(false);
    expect(getPublishWindowSnapshot().view).toBe('minimized');
  });

  it('opens nothing over the lock screen, but after it', () => {
    act(() => store.set(appLockedAtom, true));
    publish();
    expect(isOpen()).toBe(false);
    act(() => store.set(appLockedAtom, false));
    expect(isOpen()).toBe(true);
  });

  it('is not shown to who signs in after a sign-out', () => {
    const id = publish();
    fail(id);
    setOpen(false);
    // What App does: the event, then the screens of the account go.
    act(() => executeEvent('logout-event', {}));
    view.unmount();
    store.set(userInfoAtom, { address: `Q${'R'.repeat(33)}` } as never);
    show();
    expect(isOpen()).toBe(false);
    expect(ring()).toHaveAttribute('data-state', 'idle');
    expect(snacks).toEqual([]);
  });

  it('that went through leaves no sign of an error', () => {
    const id = publish();
    succeed(id);
    expect(jobs()[0]).toHaveTextContent('Published to QDN');
    expect(screen.queryByTestId('ErrorOutlineIcon')).toBeNull();
    // Nothing is under way any more.
    expect(screen.queryByRole('heading', { level: 3 })).toBeNull();
  });

  it('is said once when it failed, also after its app was closed', () => {
    const id = publish();
    setOpen(false);
    fail(id);
    expect(snacks).toHaveLength(1);
    act(() => {
      noteAppGone('tab-1');
      finishPublishJob(id);
    });
    expect(ring()).toHaveAttribute('data-state', 'failed');
    expect(snacks).toHaveLength(1);
  });

  it('is not read out again with every part that is up', () => {
    const id = publish();
    const said = () => jobs()[0].querySelector('[aria-live]')?.textContent;
    upload(id, 1);
    const before = said();
    upload(id, 2);
    expect(jobs()[0]).toHaveTextContent('10.0 MB of 40.0 MB');
    expect(said()).toBe(before);
    fail(id);
    expect(said()).not.toBe(before);
  });

  it('is not shown to the next account', () => {
    const id = publish();
    fail(id);
    act(() =>
      store.set(userInfoAtom, { address: `Q${'R'.repeat(33)}` } as never)
    );
    expect(getPublishWindowSnapshot().jobs).toHaveLength(0);
    expect(isOpen()).toBe(false);
  });
});
