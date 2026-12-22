import { act, cleanup, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { createStore, Provider } from 'jotai';
import { Profiler } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../i18n/i18n';
import { nodeInfosAtom, userInfoAtom } from '../../../atoms/global';
import { lightTheme } from '../../../styles/theme-light';
import { InfoPreviewPanel } from './InfoPreviewPanel';

vi.mock('../../../App', () => ({ getBaseApiReact: () => 'http://node' }));
vi.mock('../../NotAuthenticated', () => ({ manifestData: { version: '3.0' } }));
vi.mock('../../Minting/MintingStats', () => ({
  accountTargetBlocks: () => 100,
}));
vi.mock('../../../hooks/useAuth', () => ({
  useAuth: () => ({ getBalanceFunc: vi.fn(), handleSaveNodeInfo: vi.fn() }),
}));
vi.mock('../../../hooks/useBlockUsers', () => ({
  useBlockedAddresses: () => ({ refreshBlockedUsers: vi.fn(async () => {}) }),
}));

// What the node's admin/status socket pushes, about once a second on a
// public node: the connection counts move between almost every push.
const status = (peers: number, qdn: number) => ({
  height: 2815131,
  isMintingPossible: false,
  isSynchronizing: false,
  numberOfConnections: peers,
  numberOfDataConnections: qdn,
  syncPercent: 100,
});

describe('InfoPreviewPanel while GO is in the background', () => {
  let frames: FrameRequestCallback[] = [];
  let hidden = false;
  let commits = 0;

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

  beforeEach(() => {
    frames = [];
    hidden = false;
    commits = 0;
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => hidden,
    });
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({}) }))
    );
    // The node menu's saved custom nodes.
    vi.stubGlobal(
      'sendMessage',
      vi.fn(async () => [])
    );
  });

  afterEach(() => {
    cleanup();
    delete (document as { hidden?: boolean }).hidden;
    vi.unstubAllGlobals();
  });

  const mount = async () => {
    const store = createStore();
    store.set(userInfoAtom, { address: 'QmeAddress' });
    store.set(nodeInfosAtom, status(371, 22));
    render(
      <Provider store={store}>
        <ThemeProvider theme={lightTheme}>
          <Profiler id="info-panel" onRender={() => (commits += 1)}>
            <InfoPreviewPanel />
          </Profiler>
        </ThemeProvider>
      </Provider>
    );
    // The first loads (core version, minter level) answer.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return store;
  };

  it('shows each status push at once while GO is on screen', async () => {
    const store = await mount();
    expect(screen.getByText('371')).toBeInTheDocument();
    act(() => store.set(nodeInfosAtom, status(372, 24)));
    expect(screen.getByText('372')).toBeInTheDocument();
    expect(screen.getByText('24')).toBeInTheDocument();
  });

  it('does not re-render for status pushes in the background, and shows the newest one after the first frame back', async () => {
    const store = await mount();
    act(() => setPageHidden(true));
    const commitsWhenHidden = commits;

    act(() => store.set(nodeInfosAtom, status(372, 24)));
    act(() => store.set(nodeInfosAtom, status(372, 27)));
    act(() => store.set(nodeInfosAtom, status(373, 29)));
    act(() => store.set(nodeInfosAtom, status(374, 30)));
    expect(commits).toBe(commitsWhenHidden);
    expect(screen.getByText('371')).toBeInTheDocument();

    act(() => setPageHidden(false));
    await paintFrame();
    expect(commits).toBe(commitsWhenHidden + 1);
    expect(screen.getByText('374')).toBeInTheDocument();
    expect(screen.getByText('30')).toBeInTheDocument();
  });
});
