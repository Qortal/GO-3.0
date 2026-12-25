import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { I18nextProvider } from 'react-i18next';
import i18n from 'i18next';
import enCore from '../../../i18n/locales/en/core.json';

const mockExecuteEvent = vi.fn();
vi.mock('../../../utils/events', () => ({
  executeEvent: (...args: any[]) => mockExecuteEvent(...args),
  subscribeToEvent: vi.fn(),
  unsubscribeFromEvent: vi.fn(),
}));

i18n.init({
  lng: 'en',
  fallbackLng: 'en',
  defaultNS: 'core',
  ns: ['core'],
  resources: { en: { core: enCore } },
  interpolation: { escapeValue: false },
});

import {
  HomeQuickToolsPad,
  QUICK_TOOLS_NARROW_MAX_WIDTH_PX,
  QUICK_TOOLS_NARROW_MIN_HEIGHT_PX,
  QUICK_TOOL_DETAIL_UNDER_MIN_PX,
  QUICK_TOOL_NAME_UNDER_MIN_PX,
  quickToolKeySize,
} from '../HomeQuickToolsPad';

/** Accessible name (the tooltip), the name shown, the detail shown. */
const TOOLS = [
  ['Explorer', 'Explorer', 'Find a name or address'],
  ['Wallets', 'Wallets', 'QORT and other coins'],
  ['Apps', 'Apps', 'Browse and open Q-Apps'],
  ['Q-Chat', 'Q-Chat', 'Messages and groups'],
  ['Backup Wallet', 'Backup Wallet', 'Save your account file'],
  ['Minting', 'Minting', 'Minting status and keys'],
  ['Mute Notifications', 'Notifications', 'Phone notifications on'],
  ['QortalLand', 'QortalLand', 'Meet and play in groups'],
] as const;

/** GO's Home on a phone: 12 px either side of its windows. */
const phoneWindowWidth = (screenWidth: number) => screenWidth - 2 * 12;
/** The pad's own least height (its window follows it by default). */
const QUICK_TOOLS_DEFAULT_HEIGHT_PX = 164;

let storedMuted = false;

const renderPad = (fillHeight = true) =>
  render(
    <ThemeProvider theme={createTheme()}>
      <I18nextProvider i18n={i18n}>
        <HomeQuickToolsPad fillHeight={fillHeight} />
      </I18nextProvider>
    </ThemeProvider>
  );

/** The CSS emotion wrote for an element's own class, in all its rules. */
const cssOf = (element: Element) => {
  const name = Array.from(element.classList).find((item) =>
    item.startsWith('css-')
  );
  const text = Array.from(document.querySelectorAll('style'))
    .map((style) => style.textContent ?? '')
    .join('\n');
  return { name: name ?? '', text };
};

/** Half a phone's Home: the window beside another half (12 px apart). */
const phoneHalfWindowWidth = (screenWidth: number) =>
  (phoneWindowWidth(screenWidth) - 12) / 2;

describe('HomeQuickToolsPad', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    storedMuted = false;
    window.sendMessage = vi.fn(async (action: string) =>
      action === 'getUserSettings' ? storedMuted : {}
    ) as typeof window.sendMessage;
  });

  it('keeps each tool’s label as its accessible name', async () => {
    renderPad();
    for (const [label] of TOOLS) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    }
    expect(screen.getAllByRole('button')).toHaveLength(TOOLS.length);
    // Let the stored setting arrive inside the test.
    await screen.findByRole('button', { name: 'Mute Notifications' });
  });

  it('puts each tool’s name and a detail on its button', async () => {
    renderPad();
    await screen.findByRole('button', { name: 'Mute Notifications' });

    for (const [label, name, detail] of TOOLS) {
      const button = screen.getByRole('button', { name: label });
      expect(button.querySelector('.quick-tool-name')).toHaveTextContent(
        new RegExp(`^${name}$`)
      );
      expect(button.querySelector('.quick-tool-detail')).toHaveTextContent(
        new RegExp(`^${detail}$`)
      );
    }
  });

  it('shows only the icon until the button has room (container queries)', async () => {
    renderPad();
    await screen.findByRole('button', { name: 'Mute Notifications' });

    // jsdom doesn't evaluate the "quick-tool" container queries, so this is
    // the button at its smallest.
    for (const [label] of TOOLS) {
      const button = screen.getByRole('button', { name: label });
      const text = button.querySelector('.quick-tool-text') as HTMLElement;
      const detail = button.querySelector('.quick-tool-detail') as HTMLElement;
      expect(window.getComputedStyle(text).display).toBe('none');
      expect(window.getComputedStyle(detail).display).toBe('none');
    }
  });

  it('shows the names on a phone at the default size, and the details once the window is bigger', () => {
    const name = QUICK_TOOL_NAME_UNDER_MIN_PX;
    const detail = QUICK_TOOL_DETAIL_UNDER_MIN_PX;
    // Phones 320 to 430 px wide, the window as tall as the pad.
    for (const screenWidth of [320, 360, 412, 430]) {
      const key = quickToolKeySize(
        phoneWindowWidth(screenWidth),
        QUICK_TOOLS_DEFAULT_HEIGHT_PX
      );
      expect(key.width).toBeGreaterThanOrEqual(name.width);
      expect(key.height).toBeGreaterThanOrEqual(name.height);
      // The details wait for a bigger window.
      expect(key.width).toBeLessThan(detail.width);
      expect(key.height).toBeLessThan(detail.height);
    }
    // GO's Home on a tablet (760 px), the window 260 px tall: details.
    const bigger = quickToolKeySize(760 - 2 * 12, 260);
    expect(bigger.width).toBeGreaterThanOrEqual(detail.width);
    expect(bigger.height).toBeGreaterThanOrEqual(detail.height);
  });

  it('keeps the names at half a phone’s width: 2 columns, and taller', () => {
    const name = QUICK_TOOL_NAME_UNDER_MIN_PX;
    // Phones of 360 to 430 px: half of Home is narrow, and 4 keys across
    // would leave no room for a name.
    for (const screenWidth of [360, 375, 411, 430]) {
      const width = phoneHalfWindowWidth(screenWidth);
      expect(width).toBeLessThan(QUICK_TOOLS_NARROW_MAX_WIDTH_PX);
      expect(
        quickToolKeySize(width, QUICK_TOOLS_DEFAULT_HEIGHT_PX).width
      ).toBeLessThan(name.width);
      const key = quickToolKeySize(
        width,
        QUICK_TOOLS_NARROW_MIN_HEIGHT_PX,
        2,
        4
      );
      expect(key.width).toBeGreaterThanOrEqual(name.width);
      expect(key.height).toBeGreaterThanOrEqual(name.height);
    }
    // A whole phone's Home is never that narrow.
    expect(phoneWindowWidth(320)).toBeGreaterThanOrEqual(
      QUICK_TOOLS_NARROW_MAX_WIDTH_PX
    );
  });

  it('goes to 2 columns by its width alone only without a set height', async () => {
    const query = `@container home-window (width < ${QUICK_TOOLS_NARROW_MAX_WIDTH_PX}px)`;
    const narrowRule = (pad: HTMLElement) => {
      const grid = within(pad).getByRole('button', {
        name: 'Explorer',
      }).parentElement as HTMLElement;
      const { name, text } = cssOf(grid);
      return new RegExp(
        `${query.replace(/[()]/g, '\\$&')}\\{\\.${name}\\{[^}]*grid-template-columns:repeat\\(2`
      ).test(text);
    };
    const followsContent = renderPad(false);
    await screen.findByRole('button', { name: 'Mute Notifications' });
    expect(narrowRule(followsContent.container)).toBe(true);
    followsContent.unmount();
    const sized = renderPad(true);
    await screen.findByRole('button', { name: 'Mute Notifications' });
    expect(narrowRule(sized.container)).toBe(false);
  });

  it('names notifications by what they are, and their state', async () => {
    renderPad();
    const button = await screen.findByRole('button', {
      name: 'Mute Notifications',
    });
    expect(within(button).getByText('Notifications')).toBeInTheDocument();
    expect(
      within(button).getByText('Phone notifications on')
    ).toBeInTheDocument();

    fireEvent.click(button);

    const muted = await screen.findByRole('button', {
      name: 'Enable Notifications',
    });
    expect(window.sendMessage).toHaveBeenCalledWith('addUserSettings', {
      keyValue: { key: 'disable-push-notifications', value: true },
    });
    expect(within(muted).getByText('Notifications')).toBeInTheDocument();
    expect(
      within(muted).getByText('Phone notifications muted')
    ).toBeInTheDocument();
    expect(
      within(muted).queryByText('Phone notifications on')
    ).not.toBeInTheDocument();
  });

  it('starts muted when the setting says so', async () => {
    storedMuted = true;
    renderPad();

    const button = await screen.findByRole('button', {
      name: 'Enable Notifications',
    });
    expect(
      within(button).getByText('Phone notifications muted')
    ).toBeInTheDocument();
  });
});

describe('the tools’ tooltips', () => {
  /** A touch screen (a coarse pointer), or a mouse. */
  const pointer = (coarse: boolean) =>
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches: coarse && query.includes('pointer: coarse'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }))
    );

  /**
   * The focus given back to a tool as the window it opened closes, after
   * typing in it: the browser shows that focus (:focus-visible).
   */
  const focusAsAfterTyping = async (button: HTMLElement) => {
    const matches = Element.prototype.matches;
    vi.spyOn(Element.prototype, 'matches').mockImplementation(function (
      this: Element,
      selector: string
    ) {
      if (selector === ':focus-visible') return this === document.activeElement;
      return matches.call(this, selector);
    });
    act(() => button.focus());
    // Past the tooltip's delay.
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
  };

  beforeEach(() => {
    window.sendMessage = vi.fn(async () => false) as typeof window.sendMessage;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('leaves no tooltip over Home on a touch screen when the focus comes back to a tool', async () => {
    pointer(true);
    renderPad();
    const explorer = await screen.findByRole('button', { name: 'Explorer' });
    await focusAsAfterTyping(explorer);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('still names a tool focused from the keyboard with a mouse', async () => {
    pointer(false);
    renderPad();
    const explorer = await screen.findByRole('button', { name: 'Explorer' });
    await focusAsAfterTyping(explorer);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Explorer');
  });
});
