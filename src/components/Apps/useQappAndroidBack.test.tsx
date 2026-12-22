import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { createStore, Provider } from 'jotai';

const app = vi.hoisted(() => ({ minimizeApp: vi.fn(async () => undefined) }));
vi.mock('@capacitor/app', () => ({ App: app }));

import { navigationControllerAtom } from '../../atoms/global';
import { ANDROID_BACK_EVENT } from '../../bridge/capacitorBridge';
import {
  BACK_PRIORITY,
  registerAndroidBackHandler,
} from '../../utils/androidBack';
import { subscribeToEvent, unsubscribeFromEvent } from '../../utils/events';
import {
  QAPP_BACK_TIMEOUT_MS,
  resetQappBackForTests,
  setQappListensForBack,
  settleQappBack,
} from './qappBack';
import {
  QAPP_BOUNCE_LEAVE_MS,
  QAPP_BOUNCE_MS,
  useQappAndroidBack,
} from './useQappAndroidBack';

const TAB = 'tab-1';
const LINK = 'qortal://APP/Q-Tube';

type Entry = { pageIndex: number; hasBack: boolean; currentLink: string };

describe('Android Back in a Q-App', () => {
  let store: ReturnType<typeof createStore>;
  let cleanups: Array<() => void>;
  const pageBack = vi.fn();
  const home = vi.fn(() => true);
  const postMessage = vi.fn();
  const frame = {
    src: 'http://node.test/render/APP/Q-Tube',
    contentWindow: { postMessage },
  } as unknown as HTMLIFrameElement;

  const at = (pageIndex: number, path: string, tabId = TAB) =>
    act(() => {
      const entry: Entry = {
        pageIndex,
        hasBack: pageIndex > 0,
        currentLink: `${LINK}${path}`,
      };
      store.set(navigationControllerAtom, (prev) => ({
        ...prev,
        [tabId]: entry,
      }));
    });

  /** True when GO took the press (it does not go to the background). */
  const press = () => {
    const event = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
    act(() => void window.dispatchEvent(event));
    return event.defaultPrevented;
  };

  const show = (tabId: string | null) => {
    const hook = renderHook(
      (props: { tabId: string | null }) =>
        useQappAndroidBack(props.tabId, () => frame),
      {
        initialProps: { tabId },
        wrapper: ({ children }: { children: ReactNode }) => (
          <Provider store={store}>{children}</Provider>
        ),
      }
    );
    return {
      ...hook,
      show: (id: string | null) => hook.rerender({ tabId: id }),
    };
  };

  const answer = async (consumed: boolean) => {
    const { requestId } = postMessage.mock.lastCall?.[0] ?? {};
    await act(async () => settleQappBack(TAB, requestId, consumed));
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    resetQappBackForTests();
    store = createStore();
    cleanups = [registerAndroidBackHandler(home, BACK_PRIORITY.root)];
    subscribeToEvent(`navigateBackApp-${TAB}`, pageBack);
    cleanups.push(() =>
      unsubscribeFromEvent(`navigateBackApp-${TAB}`, pageBack)
    );
  });
  afterEach(() => {
    cleanup();
    cleanups.forEach((undo) => undo());
    vi.useRealTimers();
  });

  it('goes back a page, and Home from the first page', () => {
    show(TAB);
    at(1, '/video/1');
    expect(press()).toBe(true);
    expect(pageBack).toHaveBeenCalledTimes(1);
    expect(home).not.toHaveBeenCalled();

    at(0, '/');
    expect(press()).toBe(true);
    expect(pageBack).toHaveBeenCalledTimes(1);
    expect(home).toHaveBeenCalledTimes(1);
  });

  it('goes Home from an app that never reported a page', () => {
    show(TAB);
    press();
    expect(pageBack).not.toHaveBeenCalled();
    expect(home).toHaveBeenCalledTimes(1);
  });

  it('leaves the press alone while no app is on screen', () => {
    const { show: showTab } = show(TAB);
    at(3, '/deep');
    showTab(null);
    press();
    expect(pageBack).not.toHaveBeenCalled();
    expect(home).toHaveBeenCalledTimes(1);
  });

  it('gets the press before a conversation, after a menu or dialog', () => {
    const detail = vi.fn(() => true);
    const menu = vi.fn(() => true);
    cleanups.push(registerAndroidBackHandler(detail, BACK_PRIORITY.detail));
    show(TAB);
    at(1, '/video/1');
    press();
    expect(pageBack).toHaveBeenCalledTimes(1);
    expect(detail).not.toHaveBeenCalled();

    cleanups.push(registerAndroidBackHandler(menu, BACK_PRIORITY.dialog));
    press();
    expect(menu).toHaveBeenCalledTimes(1);
    expect(pageBack).toHaveBeenCalledTimes(1);
  });

  describe('an app that jumps straight back to the page it was sent from', () => {
    const goBackAndBounce = (after = 100) => {
      at(1, '/home');
      press();
      at(0, '/');
      act(() => void vi.advanceTimersByTime(after));
      at(1, '/home');
    };

    it('is left at the next press', () => {
      show(TAB);
      goBackAndBounce();
      expect(pageBack).toHaveBeenCalledTimes(1);
      press();
      expect(pageBack).toHaveBeenCalledTimes(1);
      expect(home).toHaveBeenCalledTimes(1);
    });

    it('still goes back from pages opened after that', () => {
      show(TAB);
      goBackAndBounce();
      at(2, '/video/1');
      press();
      expect(pageBack).toHaveBeenCalledTimes(2);
      expect(home).not.toHaveBeenCalled();
    });

    it('goes back a page again from one reopened with a quick tap', () => {
      show(TAB);
      goBackAndBounce();
      act(() => void vi.advanceTimersByTime(QAPP_BOUNCE_LEAVE_MS + 1));
      press();
      expect(pageBack).toHaveBeenCalledTimes(2);
      expect(home).not.toHaveBeenCalled();
    });

    it('is left at the next press each time the user returns to it', () => {
      const { show: showTab } = show(TAB);
      goBackAndBounce();
      press();
      showTab(null);
      act(() => void vi.advanceTimersByTime(60_000));
      showTab(TAB);
      goBackAndBounce();
      expect(home).toHaveBeenCalledTimes(1);
      press();
      expect(home).toHaveBeenCalledTimes(2);
    });

    it('does not count in another tab', () => {
      const { show: showTab } = show(TAB);
      goBackAndBounce();
      const otherBack = vi.fn();
      subscribeToEvent('navigateBackApp-tab-2', otherBack);
      cleanups.push(() =>
        unsubscribeFromEvent('navigateBackApp-tab-2', otherBack)
      );
      showTab('tab-2');
      at(1, '/home', 'tab-2');
      press();
      expect(otherBack).toHaveBeenCalledTimes(1);
      expect(home).not.toHaveBeenCalled();
    });

    it('is not one the user reopened the page in', () => {
      show(TAB);
      goBackAndBounce(QAPP_BOUNCE_MS + 1);
      press();
      expect(pageBack).toHaveBeenCalledTimes(2);
      expect(home).not.toHaveBeenCalled();
    });

    it('is not one that has not moved yet', () => {
      show(TAB);
      at(3, '/video/1');
      press();
      press();
      expect(pageBack).toHaveBeenCalledTimes(2);
      expect(home).not.toHaveBeenCalled();
    });
  });

  describe('an app that asked to see Back first', () => {
    beforeEach(() => setQappListensForBack(TAB, true));

    it('keeps its page when it closed something', async () => {
      show(TAB);
      at(1, '/video/1');
      expect(press()).toBe(true);
      expect(postMessage).toHaveBeenCalledTimes(1);
      await answer(true);
      expect(pageBack).not.toHaveBeenCalled();
      expect(home).not.toHaveBeenCalled();
    });

    it('goes back a page when it had nothing to close', async () => {
      show(TAB);
      at(1, '/video/1');
      press();
      await answer(false);
      expect(pageBack).toHaveBeenCalledTimes(1);
    });

    it('goes Home when it had nothing to close and no page', async () => {
      show(TAB);
      at(0, '/');
      press();
      await answer(false);
      expect(home).toHaveBeenCalledTimes(1);
      expect(app.minimizeApp).not.toHaveBeenCalled();
    });

    it('goes on without it when it does not answer in time', async () => {
      show(TAB);
      at(1, '/video/1');
      press();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(QAPP_BACK_TIMEOUT_MS);
      });
      expect(pageBack).toHaveBeenCalledTimes(1);
    });

    it('is asked once while it still thinks', () => {
      show(TAB);
      at(1, '/video/1');
      press();
      expect(press()).toBe(true);
      expect(postMessage).toHaveBeenCalledTimes(1);
      expect(home).not.toHaveBeenCalled();
    });

    it.each([
      ['another section', null],
      ['another tab', 'tab-2'],
    ])('drops the press once %s is on screen', async (_where, next) => {
      const { show: showTab } = show(TAB);
      at(1, '/video/1');
      press();
      showTab(next);
      await answer(false);
      expect(pageBack).not.toHaveBeenCalled();
      expect(home).not.toHaveBeenCalled();
      expect(app.minimizeApp).not.toHaveBeenCalled();
    });

    it('drops the press once the Apps screen is gone', async () => {
      const { unmount } = show(TAB);
      at(0, '/');
      press();
      unmount();
      await answer(false);
      expect(home).not.toHaveBeenCalled();
      expect(app.minimizeApp).not.toHaveBeenCalled();
    });
  });
});
