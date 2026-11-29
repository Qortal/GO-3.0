import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { Provider, atom, createStore } from 'jotai';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANDROID_BACK_EVENT } from '../../bridge/capacitorBridge';
import { registerAndroidBackHandler } from '../../utils/androidBack';
import { MobileTabBar } from './MobileTabBar';
import { MOBILE_TAB_ORDER_STORAGE_KEY } from './mobileTabOrder';
import { TAB_SWITCH_FRAME_BACKUP_MS } from './tabTapSwitch';

vi.mock('../../atoms/global', () => ({
  directChatHasUnreadAtom: atom(false),
  groupChatHasUnreadExcludingMutedAtom: atom(false),
}));

// The real navigation's stand-in: go() switches the mode the bar is given,
// and records the mode it was worked out from ("tab@mode").
const nav = vi.hoisted(() => ({
  calls: [] as string[],
  redirect: {} as Record<string, string>,
}));
vi.mock('./useMobileTabNavigation', () => ({
  useMobileTabNavigation: (mode: string, setMode: (next: string) => void) => ({
    active: mode === 'widgets' ? null : mode,
    go: (tab: string) => {
      nav.calls.push(`${tab}@${mode}`);
      setMode(nav.redirect[tab] ?? tab);
    },
  }),
}));

let setModeOutside: ((mode: string) => void) | null = null;

const Harness = ({
  variant,
  start = 'home',
}: {
  variant: 'bottom' | 'inline';
  start?: string;
}) => {
  const [mode, setMode] = useState(start);
  setModeOutside = setMode;
  return (
    <MobileTabBar
      desktopViewMode={mode}
      setDesktopViewMode={setMode}
      variant={variant}
      floating
    />
  );
};

const renderBar = (variant: 'bottom' | 'inline', start = 'home') =>
  render(
    <Provider store={createStore()}>
      <Harness variant={variant} start={start} />
    </Provider>
  );

/** The buttons marked current (aria-current="page"). */
const current = () =>
  screen
    .getAllByRole('button')
    .filter((button) => button.getAttribute('aria-current') === 'page')
    .map((button) => button.getAttribute('aria-label'));

const tap = (label: string) =>
  fireEvent.click(screen.getByRole('button', { name: label }));

/** The next frame, then the task after it. */
const nextFrame = () =>
  act(() => {
    vi.advanceTimersByTime(32);
  });

const variants = ['bottom', 'inline'] as const;

describe('MobileTabBar taps', () => {
  beforeEach(() => {
    nav.calls = [];
    nav.redirect = {};
    window.localStorage.removeItem(MOBILE_TAB_ORDER_STORAGE_KEY);
    vi.useFakeTimers({
      toFake: [
        'setTimeout',
        'clearTimeout',
        'requestAnimationFrame',
        'cancelAnimationFrame',
      ],
    });
  });

  afterEach(() => {
    // Nothing left waiting for the next test.
    act(() => {
      vi.runOnlyPendingTimers();
    });
    cleanup();
    // Stubs first: undone after the fake timers, a stubbed frame would put
    // back the fake clock's requestAnimationFrame for good.
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each(variants)(
    'lights the button tapped at once and switches after the frame (%s)',
    (variant) => {
      renderBar(variant);
      expect(current()).toEqual(['Home']);

      tap('Chat');
      expect(current()).toEqual(['Chat']);
      expect(nav.calls).toEqual([]);

      nextFrame();
      expect(nav.calls).toEqual(['chat@home']);
      expect(current()).toEqual(['Chat']);
    }
  );

  it.each(variants)('runs a re-tap at once, as before (%s)', (variant) => {
    renderBar(variant);
    tap('Home');
    expect(nav.calls).toEqual(['home@home']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(variants)('follows where the switch really went (%s)', (variant) => {
    nav.redirect = { apps: 'home' };
    renderBar(variant);
    tap('Apps');
    expect(current()).toEqual(['Apps']);
    nextFrame();
    expect(nav.calls).toEqual(['apps@home']);
    expect(current()).toEqual(['Home']);
  });

  it.each(variants)(
    'runs the first switch before a second tap, which then acts on where it went (%s)',
    (variant) => {
      renderBar(variant);
      tap('Chat');
      tap('Apps');
      expect(nav.calls).toEqual(['chat@home']);
      expect(current()).toEqual(['Apps']);

      nextFrame();
      expect(nav.calls).toEqual(['chat@home', 'apps@chat']);
      expect(current()).toEqual(['Apps']);
    }
  );

  it.each(variants)(
    'takes a tap back to the section left as an arrival, not a re-tap: the first switch runs first (%s)',
    (variant) => {
      renderBar(variant, 'chat');
      tap('Home');
      tap('Chat');
      // Home first, then Chat arriving from Home (resumes the open chat),
      // never Chat's re-tap from Chat (which would flip it to the list).
      expect(nav.calls).toEqual(['home@chat']);
      nextFrame();
      expect(nav.calls).toEqual(['home@chat', 'chat@home']);
      expect(current()).toEqual(['Chat']);
    }
  );

  it.each(variants)(
    'does not go again when something else got there first (%s)',
    (variant) => {
      renderBar(variant);
      tap('Chat');
      // A swipe or a notification switches to Chat in the meantime.
      act(() => setModeOutside?.('chat'));
      nextFrame();
      expect(nav.calls).toEqual([]);
      expect(current()).toEqual(['Chat']);

      // A tap now is Chat's re-tap again.
      tap('Chat');
      expect(nav.calls).toEqual(['chat@chat']);
    }
  );

  it.each(variants)(
    'switches before a finger down anywhere is handled (%s)',
    (variant) => {
      renderBar(variant);
      tap('Chat');
      fireEvent.pointerDown(document.body);
      expect(nav.calls).toEqual(['chat@home']);
      nextFrame();
      expect(nav.calls).toEqual(['chat@home']);
    }
  );

  it.each(variants)(
    "switches before Android's back press picks its handlers (%s)",
    (variant) => {
      const seen: string[][] = [];
      const unregister = registerAndroidBackHandler(() => {
        seen.push([...nav.calls]);
        return true;
      });
      try {
        renderBar(variant);
        tap('Chat');
        let event: CustomEvent | null = null;
        act(() => {
          event = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
          window.dispatchEvent(event);
        });
        expect(seen).toEqual([['chat@home']]);
        expect(event?.defaultPrevented).toBe(true);
        nextFrame();
        expect(nav.calls).toEqual(['chat@home']);
      } finally {
        unregister();
      }
    }
  );

  it.each(variants)('still switches when no frame comes (%s)', (variant) => {
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    renderBar(variant);
    tap('Chat');
    act(() => {
      vi.advanceTimersByTime(TAB_SWITCH_FRAME_BACKUP_MS - 1);
    });
    expect(nav.calls).toEqual([]);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(nav.calls).toEqual(['chat@home']);
    expect(current()).toEqual(['Chat']);
  });

  it.each(variants)(
    'still switches when the bar goes away before the frame (%s)',
    (variant) => {
      const { unmount } = renderBar(variant);
      tap('Chat');
      unmount();
      nextFrame();
      expect(nav.calls).toEqual(['chat@home']);
    }
  );

  it('lights up on the widgets screen, which has no button', () => {
    renderBar('bottom', 'widgets');
    expect(current()).toEqual([]);
    tap('Home');
    expect(current()).toEqual(['Home']);
    nextFrame();
    expect(nav.calls).toEqual(['home@widgets']);
    expect(current()).toEqual(['Home']);
  });

  it('changes the colours without their transitions while lit up ahead of the switch', () => {
    renderBar('bottom');
    const chat = screen.getByRole('button', { name: 'Chat' });
    expect(getComputedStyle(chat).transition).toContain('color');

    tap('Chat');
    expect(getComputedStyle(chat).transition).not.toContain('color');
    const icon = chat.querySelector('svg');
    expect(icon && getComputedStyle(icon).transition).toBe('none');

    nextFrame();
    expect(getComputedStyle(chat).transition).toContain('color');
  });
});
