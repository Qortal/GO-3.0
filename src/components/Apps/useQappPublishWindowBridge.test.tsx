import { act, renderHook } from '@testing-library/react';
import { Provider, createStore } from 'jotai';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  QDN_PUBLISH_APP_WINDOW_EVENT,
  resetPublishWindowForTests,
} from '../../qdn/publish/publishJobs';
import { executeEvent } from '../../utils/events';
import { QAPP_PUBLISH_UI_MESSAGE_KEY } from '../../utils/qappPublishUi';
import {
  qappFullScreenOnHoldAtom,
  qappFullScreenTabAtom,
  qappHidesBarsAtom,
} from '../Mobile/mobileQappFrame';
import { useQappPublishWindowBridge } from './useQappPublishWindowBridge';

const TAB = 'tab-torq';

describe("an app's full screen while GO shows its publish", () => {
  let iframe: HTMLIFrameElement;
  let store: ReturnType<typeof createStore>;
  let unmount: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    store = createStore();
    iframe = document.createElement('iframe');
    document.body.appendChild(iframe);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );
    ({ unmount } = renderHook(
      () => useQappPublishWindowBridge({ current: iframe }, TAB),
      { wrapper }
    ));
  });
  afterEach(() => {
    unmount();
    iframe.remove();
    resetPublishWindowForTests();
    vi.useRealTimers();
  });

  const says = (event: string, jobId = 'one') =>
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { [QAPP_PUBLISH_UI_MESSAGE_KEY]: 1, event, jobId, layers: 2 },
          source: iframe.contentWindow,
        })
      );
    });
  const goSays = (command: 'hide' | 'release', jobId = 'one') =>
    act(() =>
      executeEvent(QDN_PUBLISH_APP_WINDOW_EVENT, {
        tabId: TAB,
        jobId,
        command,
      })
    );
  const barsHidden = () => store.get(qappHidesBarsAtom);

  it('is on hold until the app has its window back', () => {
    store.set(qappFullScreenTabAtom, TAB);
    expect(barsHidden()).toBe(true);
    says('hidden');
    expect(barsHidden()).toBe(false);
    // The app still has its full screen: nothing was taken from it.
    expect(store.get(qappFullScreenTabAtom)).toBe(TAB);
    says('revealed');
    expect(barsHidden()).toBe(true);
  });

  it('is on hold until the last of its publishes is done', () => {
    store.set(qappFullScreenTabAtom, TAB);
    says('hidden', 'one');
    says('hidden', 'two');
    says('gone', 'one');
    expect(barsHidden()).toBe(false);
    says('gone', 'two');
    expect(barsHidden()).toBe(true);
  });

  it('is on hold too when the app showed nothing to hide', () => {
    store.set(qappFullScreenTabAtom, TAB);
    goSays('hide');
    says('none');
    expect(barsHidden()).toBe(false);
    goSays('release');
    // Nothing to wait for: the app has its full screen at once.
    expect(barsHidden()).toBe(true);
  });

  it('of another tab is left alone', () => {
    store.set(qappFullScreenTabAtom, 'tab-other');
    goSays('hide');
    expect(barsHidden()).toBe(true);
  });

  it('that comes later, for a video say, is its own', () => {
    says('hidden');
    store.set(qappFullScreenTabAtom, TAB);
    expect(barsHidden()).toBe(true);
  });

  it('is not on hold for good when the page was loaded again', () => {
    store.set(qappFullScreenTabAtom, TAB);
    says('hidden');
    goSays('release');
    expect(barsHidden()).toBe(false);
    act(() => {
      vi.advanceTimersByTime(6_000);
    });
    expect(store.get(qappFullScreenOnHoldAtom)).toBeNull();
  });

  it('is over with its tab', () => {
    store.set(qappFullScreenTabAtom, TAB);
    says('hidden');
    unmount();
    expect(store.get(qappFullScreenOnHoldAtom)).toBeNull();
  });
});
