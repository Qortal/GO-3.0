import { act, fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { Provider, createStore } from 'jotai';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.mock('../../utils/chromeStorage', () => ({
  getData: vi.fn(async () => null),
  storeData: vi.fn(async () => 'Data saved successfully'),
}));
vi.mock('../Chat/MessageDisplay', () => ({ extractComponents: vi.fn() }));
vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

import {
  executeEvent,
  subscribeToEvent,
  unsubscribeFromEvent,
} from '../../utils/events';
import { MobileTabsOverlay } from './MobileTabsOverlay';

const showTabs = (tabs: Record<string, unknown>[]) => {
  act(() => {
    executeEvent('setTabsToNav', {
      data: { tabs, selectedTab: tabs[tabs.length - 1] ?? null },
    });
  });
};

/** The cards in the grid: each one's outer box (the part that animates). */
const cards = () =>
  Array.from(document.querySelectorAll('[data-overlay-card] > div')).map(
    (card) => card as HTMLElement
  );
const cardTitles = () =>
  cards().map((card) =>
    card.querySelector('[role="button"]')?.getAttribute('aria-label')
  );
const isClosing = (card: HTMLElement) => {
  const style = getComputedStyle(card);
  return (
    style.animation.includes('goTabCardOut') || style.pointerEvents === 'none'
  );
};

const wait = async (ms: number) => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
};

let closeAllCount = 0;
const countCloseAll = () => {
  closeAllCount += 1;
};

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  closeAllCount = 0;
  subscribeToEvent('closeAllTabs', countCloseAll);
});

afterEach(() => {
  unsubscribeFromEvent('closeAllTabs', countCloseAll);
});

const renderOverlay = () => {
  const onClose = vi.fn();
  render(
    <Provider store={createStore()}>
      <ThemeProvider theme={createTheme()}>
        <MobileTabsOverlay open onClose={onClose} />
      </ThemeProvider>
    </Provider>
  );
  return onClose;
};

describe('MobileTabsOverlay Close all', () => {
  it('closes the Tabs grid once every tab is closed', () => {
    const onClose = renderOverlay();
    showTabs([
      { tabId: 'a', service: 'APP', name: 'Q-Tube' },
      { tabId: 'b', service: 'APP', name: 'Q-Mail' },
    ]);

    fireEvent.click(screen.getByText('core:tabs_home.close_all'));

    expect(closeAllCount).toBe(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('stays open when a locked tab is kept, to show what is left', () => {
    const onClose = renderOverlay();
    showTabs([
      { tabId: 'a', service: 'APP', name: 'Q-Tube', lock: true },
      { tabId: 'b', service: 'APP', name: 'Q-Mail' },
    ]);

    fireEvent.click(screen.getByText('core:tabs_home.close_all'));

    expect(closeAllCount).toBe(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('shows the locked card that is left; its X asks without hiding the card', async () => {
    const onClose = renderOverlay();
    const locked = { tabId: 'a', service: 'APP', name: 'Q-Tube', lock: true };
    showTabs([locked, { tabId: 'b', service: 'APP', name: 'Q-Mail' }]);

    fireEvent.click(screen.getByText('core:tabs_home.close_all'));
    // What AppsDesktop sends at once: only the locked tab is left.
    showTabs([locked]);
    expect(cardTitles()).toEqual(['Q-Tube']);

    const removed: unknown[] = [];
    const listen = (e: CustomEvent) => removed.push(e.detail?.data?.tabId);
    subscribeToEvent('removeTab', listen);
    fireEvent.click(screen.getByLabelText('core:tabs_home.close_tab'));
    // AppsDesktop asks first; Cancel keeps the tab, so no new list comes.
    await wait(400);
    unsubscribeFromEvent('removeTab', listen);

    expect(removed).toEqual(['a']);
    expect(cardTitles()).toEqual(['Q-Tube']);
    expect(isClosing(cards()[0])).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('an unlocked card still shrinks away before it closes', async () => {
    renderOverlay();
    showTabs([{ tabId: 'b', service: 'APP', name: 'Q-Mail' }]);

    const removed: unknown[] = [];
    const listen = (e: CustomEvent) => removed.push(e.detail?.data?.tabId);
    subscribeToEvent('removeTab', listen);
    fireEvent.click(screen.getByLabelText('core:tabs_home.close_tab'));

    expect(removed).toEqual([]);
    expect(isClosing(cards()[0])).toBe(true);
    await wait(400);
    unsubscribeFromEvent('removeTab', listen);
    expect(removed).toEqual(['b']);
  });
});
