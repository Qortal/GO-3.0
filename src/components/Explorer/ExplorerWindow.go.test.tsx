import { useState } from 'react';
import { Dialog } from '@mui/material';
import { ThemeProvider, type Theme } from '@mui/material/styles';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../App', () => ({
  getBaseApiReact: () => 'http://node.test',
}));

import '../../i18n/i18n';
import { userInfoAtom } from '../../atoms/global';
import { ANDROID_BACK_EVENT } from '../../bridge/capacitorBridge';
import { __setGoLayoutForTests } from '../../layout/goLayout';
import { darkTheme } from '../../styles/theme-dark';
import { executeEvent } from '../../utils/events';
import { ExplorerWindow } from './ExplorerWindow';
import { explorerGoTheme, TOUCH_SCREEN, TOUCH_TARGET_PX } from './goWindow';

vi.setConfig({ testTimeout: 20_000 });

// GO: the Explorer as a GO window on a phone (full screen, GO's header,
// Android Back), against a made-up node.

const READER = `Q${'R'.repeat(33)}`;
const PUBLISHER = `Q${'P'.repeat(33)}`;
const SECOND = `Q${'S'.repeat(33)}`;

type Answer = { status?: number; body: unknown };
type Route = (path: string) => Answer | undefined;
let routes: Route[] = [];

function quietAccount(address: string, name: string): Route {
  return (path) => {
    if (path === `/addresses/${address}`)
      return {
        body: {
          address,
          reference: 'ref',
          publicKey: 'k'.repeat(44),
          level: 3,
          blocksMinted: 250_000,
          blocksMintedAdjustment: 0,
          blocksMintedPenalty: 0,
        },
      };
    if (path === `/names/primary/${address}`)
      return { body: { name, owner: address } };
    if (path.startsWith(`/names/address/${address}`))
      return { body: [{ name, owner: address }] };
    if (path === `/groups/member/${address}`) return { body: [] };
    if (path === `/addresses/balance/${address}`) return { body: 12.5 };
    if (path.startsWith(`/blocks/signer/${address}`)) return { body: [] };
    if (path.startsWith('/transactions/search?') && path.includes(address))
      return { body: [] };
    return undefined;
  };
}

const commonRoutes: Route = (path) => {
  if (path === '/addresses/online') return { body: [] };
  if (path.startsWith('/groups/members/1?')) return { body: { members: [] } };
  if (path.startsWith('/names/search?')) return { body: [] };
  if (path.startsWith('/transactions/')) return { body: [] };
  if (path.startsWith('/assets')) return { body: [] };
  if (path.startsWith('/blocks/height')) return { body: 2_000_500 };
  if (path === '/blocks/last')
    return { body: { height: 2_000_500, timestamp: 2_000_000_000_000 } };
  if (path.startsWith('/blocks/byheight/'))
    return {
      body: { height: 1_999_060, timestamp: 2_000_000_000_000 - 86_400_000 },
    };
  return undefined;
};

function stubNode() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const path = String(url).slice('http://node.test'.length);
      for (const route of [...routes, commonRoutes]) {
        const answer = route(path);
        if (!answer) continue;
        const status = answer.status ?? 200;
        return {
          ok: status >= 200 && status < 300,
          status,
          text: async () => JSON.stringify(answer.body),
          json: async () => answer.body,
        } as Response;
      }
      return {
        ok: false,
        status: 404,
        text: async () => JSON.stringify({ error: 999, message: 'no route' }),
        json: async () => ({}),
      } as Response;
    })
  );
}

/** A GO phone, 360 px wide: width queries answer for it. */
function onPhone() {
  const width = 360;
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => {
      const max = /max-width:\s*([\d.]+)px/.exec(query);
      const min = /min-width:\s*([\d.]+)px/.exec(query);
      return {
        matches:
          (!!max || !!min) &&
          (!max || width <= Number(max[1])) &&
          (!min || width >= Number(min[1])),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      };
    })
  );
  __setGoLayoutForTests({ go: true, width, stableHeight: 780 });
}

function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <ExplorerWindow isOpenDrawerLookup={open} setIsOpenDrawerLookup={setOpen} />
  );
}

function renderWindow() {
  const store = createStore();
  store.set(userInfoAtom, { address: READER, name: 'Reader' } as never);
  render(
    <Provider store={store}>
      <ThemeProvider theme={darkTheme}>
        <Harness />
      </ThemeProvider>
    </Provider>
  );
}

const lookUp = (addressOrName?: string) =>
  act(() => {
    executeEvent(
      'openUserLookupDrawer',
      addressOrName ? { addressOrName } : {}
    );
  });

/** Android's Back key, as the bridge sends it: whether something took it. */
const pressBack = () => {
  const event = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
  act(() => {
    window.dispatchEvent(event);
  });
  return event.defaultPrevented;
};

const dialog = () => screen.getByRole('dialog');
const heading = (name: string) =>
  within(dialog()).findByRole('heading', { level: 2, name });

beforeEach(() => {
  routes = [];
  window.localStorage.clear();
  stubNode();
  onPhone();
});

afterEach(() => {
  __setGoLayoutForTests(null);
  vi.unstubAllGlobals();
});

describe('the Explorer on a GO phone', () => {
  it('is a full-screen window with GO’s header: no full-window toggle, Back only with a page to go back to', async () => {
    routes.push(quietAccount(PUBLISHER, 'Publisher'));
    renderWindow();
    await lookUp();
    expect(dialog().className).toContain('MuiDialog-paperFullScreen');
    expect(
      within(dialog()).queryByRole('button', { name: /full window/i })
    ).toBeNull();
    // The start page: nothing to go back to.
    expect(within(dialog()).queryByRole('button', { name: 'Back' })).toBeNull();
    expect(
      within(dialog()).getByRole('heading', { level: 1, name: 'Explorer' })
    ).toBeInTheDocument();

    await lookUp(PUBLISHER);
    await heading('Publisher');
    expect(
      within(dialog()).getByRole('button', { name: 'Back' })
    ).toBeInTheDocument();
    // Its search is on a row of its own.
    expect(
      within(dialog()).getByRole('combobox', { name: /search the explorer/i })
    ).toBeInTheDocument();
  });

  it('lets the start page’s subtitle wrap rather than cut it short', async () => {
    renderWindow();
    await lookUp();
    const subtitle = within(dialog()).getByText(
      'Look up any Qortal account or transaction'
    );
    expect(subtitle.className).not.toContain('MuiTypography-noWrap');
    expect(getComputedStyle(subtitle).whiteSpace).not.toBe('nowrap');
    expect(getComputedStyle(subtitle).textOverflow).not.toBe('ellipsis');
  });

  it('steps back through its pages with Android Back, then closes', async () => {
    routes.push(
      quietAccount(PUBLISHER, 'Publisher'),
      quietAccount(SECOND, 'Second')
    );
    renderWindow();
    await lookUp();
    await lookUp(PUBLISHER);
    await heading('Publisher');
    await lookUp(SECOND);
    await heading('Second');

    expect(pressBack()).toBe(true);
    expect(await heading('Publisher')).toBeInTheDocument();
    expect(pressBack()).toBe(true);
    expect(
      await within(dialog()).findByRole('combobox', {
        name: /find an account/i,
      })
    ).toBeInTheDocument();
    expect(pressBack()).toBe(true);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Closed: Back is no longer the Explorer's.
    expect(pressBack()).toBe(false);
  });

  it('closes with Android Back when it was opened straight to an account, never showing its start page', async () => {
    routes.push(quietAccount(PUBLISHER, 'Publisher'));
    renderWindow();
    // A member's card, a name in a Q-App, See in Explorer: the window opens on the account.
    await lookUp(PUBLISHER);
    await heading('Publisher');
    // Nothing to go back to in the Explorer.
    expect(within(dialog()).queryByRole('button', { name: 'Back' })).toBeNull();

    expect(pressBack()).toBe(true);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(
      screen.queryByRole('combobox', { name: /find an account/i })
    ).toBeNull();
  });

  it('steps back only through the pages opened in it after opening on an account', async () => {
    routes.push(
      quietAccount(PUBLISHER, 'Publisher'),
      quietAccount(SECOND, 'Second')
    );
    renderWindow();
    await lookUp(PUBLISHER);
    await heading('Publisher');
    await lookUp(SECOND);
    await heading('Second');

    expect(pressBack()).toBe(true);
    expect(await heading('Publisher')).toBeInTheDocument();
    expect(pressBack()).toBe(true);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it.each([
    ['Android Back', () => expect(pressBack()).toBe(true)],
    [
      'the header’s back arrow',
      () =>
        fireEvent.click(within(dialog()).getByRole('button', { name: 'Back' })),
    ],
  ])(
    'leaves the search alone on the start page reached by %s',
    async (_way, goBack) => {
      routes.push(quietAccount(PUBLISHER, 'Publisher'));
      renderWindow();
      // Opened from Home's quick tool: its start page's search takes the focus.
      await lookUp();
      const first = await within(dialog()).findByRole('combobox', {
        name: /find an account/i,
      });
      await waitFor(() => expect(document.activeElement).toBe(first));

      await lookUp(PUBLISHER);
      await heading('Publisher');
      goBack();
      const search = await within(dialog()).findByRole('combobox', {
        name: /find an account/i,
      });
      // Give a focus on mount its chance to happen.
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(document.activeElement).not.toBe(search);
    }
  );

  describe('with a search field’s suggestions showing', () => {
    const suggestNames = () =>
      routes.push((path) =>
        path.startsWith('/names/search?')
          ? {
              body: [
                { name: 'Publisher', owner: PUBLISHER },
                { name: 'Pubby', owner: SECOND },
              ],
            }
          : undefined
      );
    const typeIn = async (box: HTMLElement) => {
      act(() => box.focus());
      fireEvent.change(box, { target: { value: 'Pu' } });
      expect(await screen.findByRole('listbox')).toBeInTheDocument();
    };

    it('closes them with Android Back first, and the Explorer stays open', async () => {
      suggestNames();
      renderWindow();
      await lookUp();
      await typeIn(
        await within(dialog()).findByRole('combobox', {
          name: /find an account/i,
        })
      );

      expect(pressBack()).toBe(true);
      await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
      expect(
        within(dialog()).getByRole('heading', { level: 1, name: 'Explorer' })
      ).toBeInTheDocument();
      // The next press closes the Explorer.
      expect(pressBack()).toBe(true);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('closes them with Android Back first, and stays on its page', async () => {
      suggestNames();
      routes.push(
        quietAccount(PUBLISHER, 'Publisher'),
        quietAccount(SECOND, 'Second')
      );
      renderWindow();
      await lookUp(PUBLISHER);
      await heading('Publisher');
      await lookUp(SECOND);
      await heading('Second');
      await typeIn(
        within(dialog()).getByRole('combobox', {
          name: /search the explorer/i,
        })
      );

      expect(pressBack()).toBe(true);
      await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
      expect(await heading('Second')).toBeInTheDocument();
      // The next press steps back.
      expect(pressBack()).toBe(true);
      expect(await heading('Publisher')).toBeInTheDocument();
    });
  });

  describe('with a search field narrower than its placeholder', () => {
    /** Every character 8 px wide, in a field `width` px wide. */
    const narrowFields = (width: number) => {
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
        () =>
          ({
            font: '',
            letterSpacing: '0px',
            measureText: (text: string) => ({
              width: Array.from(text).length * 8,
            }),
          }) as never
      );
      vi.spyOn(
        HTMLInputElement.prototype,
        'clientWidth',
        'get'
      ).mockReturnValue(width);
    };
    /** Cut after a whole word, and ends with "…". */
    const expectCutAtAWord = (shown: string | null, whole: string) => {
      expect(shown).toMatch(/…$/);
      const kept = (shown ?? '').slice(0, -1);
      expect(kept.length).toBeGreaterThan(0);
      expect(whole.startsWith(kept)).toBe(true);
      expect([' ', ',']).toContain(whole.charAt(kept.length));
    };

    afterEach(() => vi.restoreAllMocks());

    it('ends the start page’s placeholder with “…” after a whole word', async () => {
      narrowFields(280);
      renderWindow();
      await lookUp();
      const search = await within(dialog()).findByRole('combobox', {
        name: /find an account/i,
      });
      await waitFor(() =>
        expect(search.getAttribute('placeholder')).toMatch(/…$/)
      );
      expectCutAtAWord(
        search.getAttribute('placeholder'),
        'Name, address or transaction signature'
      );
    });

    it('ends the bar’s placeholder with “…” too, and keeps its whole name', async () => {
      narrowFields(120);
      routes.push(quietAccount(PUBLISHER, 'Publisher'));
      renderWindow();
      await lookUp(PUBLISHER);
      await heading('Publisher');
      const search = within(dialog()).getByRole('combobox', {
        name: 'Search the Explorer',
      });
      await waitFor(() =>
        expect(search.getAttribute('placeholder')).toMatch(/…$/)
      );
      expectCutAtAWord(
        search.getAttribute('placeholder'),
        'Search the Explorer'
      );
    });
  });

  it('closes its settings menu with Android Back first, and stays on its page', async () => {
    routes.push(quietAccount(PUBLISHER, 'Publisher'));
    renderWindow();
    await lookUp(PUBLISHER);
    await heading('Publisher');
    fireEvent.click(
      within(dialog()).getByRole('button', { name: 'Explorer settings' })
    );
    expect(await screen.findByRole('menu')).toBeInTheDocument();

    expect(pressBack()).toBe(true);
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(await heading('Publisher')).toBeInTheDocument();
  });
});

describe('the theme inside the Explorer', () => {
  const renderDialog = (theme: (outer: Theme) => Theme) =>
    render(
      <ThemeProvider theme={darkTheme}>
        <ThemeProvider theme={theme}>
          <Dialog open aria-label="inner">
            inner
          </Dialog>
        </ThemeProvider>
      </ThemeProvider>
    );

  it('opens its own windows full screen on a phone, and centred elsewhere', () => {
    renderDialog((outer) => explorerGoTheme(outer, true));
    expect(screen.getByRole('dialog').className).toContain(
      'MuiDialog-paperFullScreen'
    );
  });

  it('keeps a window centred when it isn’t a phone', () => {
    renderDialog((outer) => explorerGoTheme(outer, false));
    expect(screen.getByRole('dialog').className).not.toContain(
      'MuiDialog-paperFullScreen'
    );
  });

  it('makes its controls 44 px on a touch screen', () => {
    const theme = explorerGoTheme(darkTheme, true);
    const root = (name: string, slot = 'root') =>
      (
        theme.components as Record<
          string,
          { styleOverrides: Record<string, Record<string, unknown>> }
        >
      )[name].styleOverrides[slot][TOUCH_SCREEN] as Record<string, number>;
    expect(root('MuiIconButton')).toEqual({
      minHeight: TOUCH_TARGET_PX,
      minWidth: TOUCH_TARGET_PX,
    });
    expect(root('MuiButton').minHeight).toBe(44);
    expect(root('MuiTab').minHeight).toBe(44);
    expect(root('MuiInputBase').minHeight).toBe(44);
    expect(root('MuiChip', 'clickable').minHeight).toBe(44);
  });
});
