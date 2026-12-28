import { ThemeProvider } from '@mui/material/styles';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// GO: the ring around the account avatar and the window it stands for, with
// the phone shell's real TaskManager (no button of its own) against a
// made-up node.
vi.mock('../../App', () => ({
  getBaseApiReact: () => 'http://node.test',
}));
vi.mock('../../utils/globalApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/globalApi')>()),
  getBaseApiReact: () => 'http://node.test',
}));
vi.mock('../Chat/reticulumJoinUnreadBaseline', () => ({
  applyReticulumJoinUnreadBaseline: vi.fn(),
  resolveReticulumMembershipJoinedAt: vi.fn(async () => null),
}));

import '../../i18n/i18n';
import { txListAtom, userInfoAtom } from '../../atoms/global';
import { ANDROID_BACK_EVENT } from '../../bridge/capacitorBridge';
import { lightTheme } from '../../styles/theme-light';
import { closeGoWindows } from '../../utils/closeGoWindows';
import { subscribeToEvent, unsubscribeFromEvent } from '../../utils/events';
import { touchRules } from '../Explorer/touchRules';
import { AvatarTxRing } from './AvatarTxRing';
import { PhoneOngoingTransactions } from './PhoneOngoingTransactions';
import {
  CONFIRMED_SHOWN_MS,
  SENT_CHECK_INTERVAL_MS,
  SENT_DROPPED_AFTER_MS,
} from './TaskManager';
import {
  IDLE_TX_INDICATOR,
  taskWindowOpenAtom,
  txIndicatorAtom,
  txPendingCountAtom,
} from './taskWindowState';
import { RING_AT_END, ringProgressOf } from './txTimer';
import { SENT_KIND } from './txWindowData';
import { TIP_POLL_MS } from './useTxChainStatus';

const SIG = '4'.repeat(88);
const ACCOUNT = `Q${'P'.repeat(33)}`;
const LABEL_ID = 'ring-words';

let node: {
  height: number;
  txs: Record<string, Record<string, unknown> | 'unknown'>;
  tipTime: number | null;
  interval: number;
};

beforeEach(() => {
  node = { height: 2_816_751, txs: {}, tipTime: null, interval: 60_000 };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const path = String(input).slice('http://node.test'.length);
      if (path === '/blocks/height') return new Response(String(node.height));
      if (path.startsWith('/blocks/summaries?')) {
        if (node.tipTime == null) return new Response('{}', { status: 500 });
        const query = new URLSearchParams(path.split('?')[1]);
        const blocks = [];
        const end = Math.min(Number(query.get('end')), node.height + 1);
        for (let height = Number(query.get('start')); height < end; height++)
          blocks.push({
            height,
            timestamp: node.tipTime - (node.height - height) * node.interval,
          });
        return new Response(JSON.stringify(blocks));
      }
      if (path.startsWith('/transactions/signature/')) {
        const tx = node.txs[path.slice('/transactions/signature/'.length)];
        if (!tx || tx === 'unknown')
          return new Response(
            JSON.stringify({ error: 311, message: 'transaction unknown' }),
            { status: 404 }
          );
        return new Response(JSON.stringify(tx));
      }
      return new Response('{}');
    })
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute('data-hub-ui-animations');
});

const payment = (timestamp = Date.now()) => ({
  signature: SIG,
  type: SENT_KIND,
  txType: 'PAYMENT',
  label: 'Payment of 5 QORT',
  done: false,
  timestamp,
});
const paymentTx = {
  type: 'PAYMENT',
  signature: SIG,
  fee: '0.01000000',
  amount: '5',
  creatorAddress: ACCOUNT,
};

/** The avatar's corner with its ring, and the phone shell's TaskManager. */
const renderShell = (records: object[] = [], withManager = true) => {
  const store = createStore();
  store.set(userInfoAtom, { address: ACCOUNT, name: 'Viewer' });
  store.set(txListAtom, records as never);
  const view = render(
    <Provider store={store}>
      <ThemeProvider theme={lightTheme}>
        <div data-go-notifications-anchor="" style={{ position: 'relative' }}>
          <button aria-describedby={LABEL_ID} type="button">
            Account menu
          </button>
          <AvatarTxRing labelId={LABEL_ID} />
        </div>
        {withManager && (
          <PhoneOngoingTransactions getUserInfo={vi.fn(async () => {})} />
        )}
      </ThemeProvider>
    </Provider>
  );
  return { store, view };
};

const ring = () => screen.getByTestId('AvatarTxRing');
const ringState = () => ring().getAttribute('data-state');
const ringProgress = () => Number(ring().getAttribute('data-progress'));
const ringColour = () => getComputedStyle(ring()).color;
const ringOpacity = () => getComputedStyle(ring()).opacity;
const words = () => document.getElementById(LABEL_ID)?.textContent ?? null;
const arcOffset = () =>
  ring().querySelector('.tx-ring-arc')?.getAttribute('stroke-dashoffset');
const rgb = (color: string) => {
  const probe = document.createElement('span');
  probe.style.color = color;
  return probe.style.color;
};
const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const pressBack = () => {
  const event = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
  act(() => {
    window.dispatchEvent(event);
  });
  return event.defaultPrevented;
};

describe('the ring around the account avatar', () => {
  it('is hidden with nothing on its way, and takes no taps', () => {
    renderShell([], false);
    expect(ringState()).toBe('idle');
    expect(ringOpacity()).toBe('0');
    expect(ring().getAttribute('aria-hidden')).toBe('true');
    expect(getComputedStyle(ring()).pointerEvents).toBe('none');
    expect(words()).toBeNull();
  });

  it('is orange and fills like a timer, on its own clock', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { store } = renderShell([], false);
    const run = {
      startAt: Date.now(),
      endAt: Date.now() + 60_000,
      interval: 60_000,
    };
    act(() => {
      store.set(txIndicatorAtom, {
        state: 'pending',
        run,
        pending: 1,
        publish: null,
      });
    });
    expect(ringState()).toBe('pending');
    expect(ringColour()).toBe(rgb(lightTheme.palette.warning.main));
    expect(ringOpacity()).toBe('1');
    expect(ringProgress()).toBeCloseTo(0, 1);
    expect(words()).toBe(
      'Ongoing transactions: on their way, in a block in about 60 sec'
    );

    await pass(30_000);
    expect(ringProgress()).toBeCloseTo(ringProgressOf(run, Date.now()), 2);
    expect(ringProgress()).toBeCloseTo(RING_AT_END / 2, 1);
    expect(words()).toBe(
      'Ongoing transactions: on their way, in a block in about 30 sec'
    );
  });

  it('turns a quarter of the ring when no time is known', () => {
    const { store } = renderShell([], false);
    act(() => {
      store.set(txIndicatorAtom, {
        state: 'pending',
        run: null,
        pending: 1,
        publish: null,
      });
    });
    expect(ringState()).toBe('pending');
    expect(ring().getAttribute('data-progress')).toBe('');
    expect(arcOffset()).toBe('75');
    expect(words()).toBe('Ongoing transactions: on their way');
  });

  it('closes green once done, and fades away keeping its colour', () => {
    const { store } = renderShell([], false);
    act(() => {
      store.set(txIndicatorAtom, {
        state: 'confirmed',
        run: null,
        pending: 0,
        publish: null,
      });
    });
    expect(ringColour()).toBe(rgb(lightTheme.palette.success.main));
    expect(arcOffset()).toBe('0');
    expect(words()).toBe('Ongoing transactions: all confirmed');
    act(() => {
      store.set(txIndicatorAtom, IDLE_TX_INDICATOR);
    });
    expect(ringState()).toBe('idle');
    expect(ringOpacity()).toBe('0');
    // Still green and closed while it fades.
    expect(ringColour()).toBe(rgb(lightTheme.palette.success.main));
    expect(arcOffset()).toBe('0');
    expect(words()).toBeNull();
  });

  it('has no motion when GO’s or the system’s reduced motion asks', () => {
    renderShell([], false);
    const css = Array.from(document.querySelectorAll('style'))
      .map((style) => style.textContent)
      .join('\n')
      .replace(/\s+/g, '');
    const ringClass = Array.from(ring().classList).find((name) =>
      name.startsWith('css-')
    );
    expect(ringClass).toBeTruthy();
    const still =
      '[^}]*transition:none!important;[^}]*animation:none!important;';
    expect(css).toMatch(
      new RegExp(
        `html\\[data-hub-ui-animations="off"\\]\\.${ringClass}\\{${still}`
      )
    );
    expect(css).toMatch(
      new RegExp(
        `@media\\(prefers-reduced-motion:reduce\\)\\{\\.${ringClass}\\{${still}`
      )
    );
  });
});

describe('the ring with the phone shell’s TaskManager', () => {
  it('is orange while a send is on its way, green once in a block, and gone 5 s later', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    node.tipTime = Date.now() - 10_000;
    node.txs = { [SIG]: paymentTx };
    const { store } = renderShell([payment()]);
    await pass(0);
    expect(ringState()).toBe('pending');
    expect(ringColour()).toBe(rgb(lightTheme.palette.warning.main));
    expect(store.get(txPendingCountAtom)).toBe(1);
    expect(ringProgress()).toBeGreaterThanOrEqual(0);

    // In the next block.
    node.height += 1;
    node.tipTime = Date.now();
    node.txs[SIG] = { ...paymentTx, blockHeight: node.height };
    await pass(TIP_POLL_MS);
    expect(ringState()).toBe('confirmed');
    expect(ringColour()).toBe(rgb(lightTheme.palette.success.main));
    expect(arcOffset()).toBe('0');
    expect(store.get(txPendingCountAtom)).toBe(0);

    await pass(CONFIRMED_SHOWN_MS - 500);
    expect(ringState()).toBe('confirmed');
    await pass(1_000);
    expect(ringState()).toBe('idle');
    expect(ringOpacity()).toBe('0');
  });

  it('stays red for a send the node dropped, until the window shows it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { store } = renderShell([payment()]);
    await pass(SENT_DROPPED_AFTER_MS + SENT_CHECK_INTERVAL_MS);
    expect(ringState()).toBe('failed');
    expect(ringColour()).toBe(rgb(lightTheme.palette.error.main));
    expect(words()).toBe('Dropped');
    await pass(CONFIRMED_SHOWN_MS * 2);
    expect(ringState()).toBe('failed');

    act(() => {
      store.set(taskWindowOpenAtom, true);
    });
    await waitFor(() => expect(ringState()).toBe('idle'));
  });
});

describe('the ongoing transactions window on GO', () => {
  it('has no button of its own and opens from its atom', async () => {
    const { store } = renderShell([
      { ...payment(), done: true, dropped: false },
    ]);
    expect(
      screen.queryByRole('button', { name: /Ongoing transactions/ })
    ).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => {
      store.set(taskWindowOpenAtom, true);
    });
    const dialog = await screen.findByRole('dialog', {
      name: 'Ongoing transactions',
    });
    expect(within(dialog).getByText('Payment of 5 QORT')).toBeTruthy();
  });

  it('opens a transaction in the Explorer and closes', async () => {
    const opened: unknown[] = [];
    const listener = (event: Event) =>
      opened.push((event as CustomEvent).detail);
    subscribeToEvent('openUserLookupDrawer', listener);
    try {
      node.txs = { [SIG]: { ...paymentTx, blockHeight: node.height } };
      const { store } = renderShell([
        { ...payment(), done: true, dropped: false },
      ]);
      act(() => {
        store.set(taskWindowOpenAtom, true);
      });
      const dialog = await screen.findByRole('dialog', {
        name: 'Ongoing transactions',
      });
      act(() => {
        within(dialog).getByRole('button', { name: 'See in Explorer' }).click();
      });
      expect(opened).toEqual([{ addressOrName: SIG }]);
      expect(store.get(taskWindowOpenAtom)).toBe(false);
    } finally {
      unsubscribeFromEvent('openUserLookupDrawer', listener);
    }
  });

  it('makes See in Explorer 44 px square on a touch screen', async () => {
    node.txs = { [SIG]: { ...paymentTx, blockHeight: node.height } };
    const { store } = renderShell([
      { ...payment(), done: true, dropped: false },
    ]);
    act(() => {
      store.set(taskWindowOpenAtom, true);
    });
    const dialog = await screen.findByRole('dialog', {
      name: 'Ongoing transactions',
    });
    const button = within(dialog).getByRole('button', {
      name: 'See in Explorer',
    });
    expect(touchRules(button)).toMatch(/min-height:44px/);
    expect(touchRules(button)).toMatch(/min-width:44px/);
  });

  it('offers no See in Explorer on a send the node dropped', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { store } = renderShell([payment()]);
    await pass(SENT_DROPPED_AFTER_MS + SENT_CHECK_INTERVAL_MS);
    act(() => {
      store.set(taskWindowOpenAtom, true);
    });
    const dialog = await screen.findByRole('dialog', {
      name: 'Ongoing transactions',
    });
    expect(within(dialog).getByText(/Dropped by/)).toBeTruthy();
    expect(
      within(dialog).queryByRole('button', { name: 'See in Explorer' })
    ).toBeNull();
  });

  it('closes with Android Back', async () => {
    const { store } = renderShell([]);
    act(() => {
      store.set(taskWindowOpenAtom, true);
    });
    await screen.findByRole('dialog', { name: 'Ongoing transactions' });
    expect(pressBack()).toBe(true);
    expect(store.get(taskWindowOpenAtom)).toBe(false);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Closed, it no longer takes the press.
    expect(pressBack()).toBe(false);
  });

  it('closes when GO’s windows close', async () => {
    const { store } = renderShell([]);
    act(() => {
      store.set(taskWindowOpenAtom, true);
    });
    await screen.findByRole('dialog', { name: 'Ongoing transactions' });
    act(() => {
      closeGoWindows();
    });
    expect(store.get(taskWindowOpenAtom)).toBe(false);
  });

  it('closes with its close button', async () => {
    const { store } = renderShell([]);
    act(() => {
      store.set(taskWindowOpenAtom, true);
    });
    const dialog = await screen.findByRole('dialog', {
      name: 'Ongoing transactions',
    });
    act(() => {
      within(dialog).getByRole('button', { name: 'Close' }).click();
    });
    expect(store.get(taskWindowOpenAtom)).toBe(false);
  });

  it('resets the ring when the phone shell’s TaskManager goes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { store, view } = renderShell([payment()]);
    await pass(0);
    expect(store.get(txIndicatorAtom).state).toBe('pending');
    view.unmount();
    expect(store.get(txIndicatorAtom)).toEqual(IDLE_TX_INDICATOR);
  });
});
