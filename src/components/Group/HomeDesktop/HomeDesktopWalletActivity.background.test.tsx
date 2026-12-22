import { act, cleanup, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { createStore, Provider } from 'jotai';
import { Activity, Profiler, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../i18n/i18n';
import { balanceAtom, userInfoAtom } from '../../../atoms/global';
import { lightTheme } from '../../../styles/theme-light';
import { HomeDesktopWalletActivity } from './HomeDesktopWalletActivity';

vi.mock('../../../App', () => ({ getBaseApiReact: () => 'http://node' }));

const ME = 'QmeAddress000000000000000000000000';
const ALICE = 'QaliceAddress00000000000000000000';
const MINUTE = 60_000;

describe('HomeDesktopWalletActivity while GO is in the background', () => {
  let frames: FrameRequestCallback[] = [];
  let hidden = false;
  let commits = 0;
  let clock = 0;
  let ticks: Array<() => void> = [];

  const setPageHidden = (next: boolean) => {
    hidden = next;
    document.dispatchEvent(new Event('visibilitychange'));
  };

  // The first frame back, then the task after it (afterNextPaint).
  const paintFrame = async () => {
    await act(async () => {
      const pending = frames;
      frames = [];
      for (const callback of pending) callback(0);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  };

  // The relative time's once-a-minute interval, fired by hand.
  const minutePasses = () => {
    clock += MINUTE;
    act(() => ticks.forEach((tick) => tick()));
  };

  beforeEach(() => {
    frames = [];
    hidden = false;
    commits = 0;
    ticks = [];
    clock = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
    const setInterval = window.setInterval.bind(window);
    const clearInterval = window.clearInterval.bind(window);
    // Minute intervals by id, so a cleared one stops ticking.
    const minuteIntervals = new Map<number, () => void>();
    let nextMinuteInterval = -1;
    vi.spyOn(window, 'setInterval').mockImplementation(((
      handler: () => void,
      ms?: number
    ) => {
      if (ms === MINUTE) {
        ticks.push(handler);
        minuteIntervals.set(nextMinuteInterval, handler);
        return nextMinuteInterval--;
      }
      return setInterval(handler, ms);
    }) as typeof window.setInterval);
    vi.spyOn(window, 'clearInterval').mockImplementation((id?: number) => {
      const handler = minuteIntervals.get(id as number);
      if (!handler) return clearInterval(id);
      minuteIntervals.delete(id as number);
      ticks = ticks.filter((tick) => tick !== handler);
    });
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => hidden,
    });
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    // One payment from Alice, five minutes ago.
    const sentAt = clock - 5 * MINUTE;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => ({
        ok: true,
        json: async () =>
          String(url).includes('/names/primary/')
            ? { name: 'Alice' }
            : String(url).includes('/transactions/search')
              ? [
                  {
                    amount: '1',
                    creatorAddress: ALICE,
                    recipient: ME,
                    signature: 'sig1',
                    timestamp: sentAt,
                    type: 'PAYMENT',
                  },
                ]
              : [],
      }))
    );
  });

  afterEach(() => {
    cleanup();
    delete (document as { hidden?: boolean }).hidden;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const mount = async () => {
    const store = createStore();
    store.set(userInfoAtom, { address: ME });
    store.set(balanceAtom, 5);
    render(
      <Provider store={store}>
        <ThemeProvider theme={lightTheme}>
          <Profiler id="wallet" onRender={() => (commits += 1)}>
            <HomeDesktopWalletActivity />
          </Profiler>
        </ThemeProvider>
      </Provider>
    );
    expect(await screen.findByText('5 minutes ago')).toBeInTheDocument();
  };

  // Inside Home's <Activity>, which a switch to another section hides while
  // GO stays on screen: its effects, the minute interval with them, stop.
  const mountInHome = async () => {
    const store = createStore();
    store.set(userInfoAtom, { address: ME });
    store.set(balanceAtom, 5);
    let setHomeVisible: (visible: boolean) => void = () => undefined;
    const Home = () => {
      const [visible, setVisible] = useState(true);
      setHomeVisible = setVisible;
      return (
        <Activity mode={visible ? 'visible' : 'hidden'}>
          <HomeDesktopWalletActivity />
        </Activity>
      );
    };
    render(
      <Provider store={store}>
        <ThemeProvider theme={lightTheme}>
          <Profiler id="wallet" onRender={() => (commits += 1)}>
            <Home />
          </Profiler>
        </ThemeProvider>
      </Provider>
    );
    expect(await screen.findByText('5 minutes ago')).toBeInTheDocument();
    return {
      hideHome: () => act(() => setHomeVisible(false)),
      showHome: () => act(() => setHomeVisible(true)),
    };
  };

  it('moves the relative time on each minute while GO is on screen', async () => {
    await mount();
    minutePasses();
    expect(screen.getByText('6 minutes ago')).toBeInTheDocument();
  });

  it('does not re-render in the background, and catches up after the first frame back', async () => {
    await mount();
    act(() => setPageHidden(true));
    const commitsWhenHidden = commits;

    minutePasses();
    minutePasses();
    minutePasses();
    expect(commits).toBe(commitsWhenHidden);

    act(() => setPageHidden(false));
    await paintFrame();
    expect(commits).toBe(commitsWhenHidden + 1);
    expect(screen.getByText('8 minutes ago')).toBeInTheDocument();
  });

  it('shows the right minute after two short trips past a tick', async () => {
    await mount();
    const start = clock;

    act(() => setPageHidden(true));
    clock = start + MINUTE;
    act(() => ticks.forEach((tick) => tick()));
    clock = start + 65_000;
    act(() => setPageHidden(false));
    await paintFrame();
    expect(screen.getByText('6 minutes ago')).toBeInTheDocument();

    // 59 s after the time shown, but a tick was skipped again.
    act(() => setPageHidden(true));
    clock = start + 2 * MINUTE;
    act(() => ticks.forEach((tick) => tick()));
    clock = start + 124_000;
    act(() => setPageHidden(false));
    await paintFrame();
    expect(screen.getByText('7 minutes ago')).toBeInTheDocument();
  });

  it('catches up the minutes Home was hidden, after the first frame back', async () => {
    const { hideHome, showHome } = await mountInHome();

    hideHome();
    expect(ticks).toHaveLength(0);
    clock += 3 * MINUTE;
    showHome();
    const commitsOnShow = commits;
    await paintFrame();

    expect(screen.getByText('8 minutes ago')).toBeInTheDocument();
    expect(commits).toBe(commitsOnShow + 1);

    // From then on, a minute a tick again.
    minutePasses();
    expect(screen.getByText('9 minutes ago')).toBeInTheDocument();
  });

  it('does not re-render for a show of Home within the minute', async () => {
    const { hideHome, showHome } = await mountInHome();

    hideHome();
    clock += 20_000;
    showHome();
    const commitsOnShow = commits;
    await paintFrame();

    expect(commits).toBe(commitsOnShow);
    expect(screen.getByText('5 minutes ago')).toBeInTheDocument();
  });

  it('catches up after GO comes back when its timers were held in the background', async () => {
    await mount();
    // Android held the interval: no tick, skipped or not, while hidden.
    act(() => setPageHidden(true));
    clock += 2 * MINUTE;
    act(() => setPageHidden(false));
    await paintFrame();

    expect(screen.getByText('7 minutes ago')).toBeInTheDocument();
  });

  it('does not re-render for a return within the minute', async () => {
    await mount();
    const before = commits;
    act(() => setPageHidden(true));
    clock += 20_000;
    act(() => setPageHidden(false));
    await paintFrame();
    expect(commits).toBe(before);
  });
});
