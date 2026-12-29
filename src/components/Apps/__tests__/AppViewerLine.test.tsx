import { act, render } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const NODE = 'http://127.0.0.1:12391';

const changeCurrentIndex = vi.hoisted(() => vi.fn());
/** GO's own colours and language. */
const look = vi.hoisted(() => ({ language: 'en', themeMode: 'dark' }));
/** The line the viewer hands to the part that answers. */
const answering = vi.hoisted(() => ({ line: null as AppLine | null }));
/** The window around the app's frame, not GO's own. */
const around = vi.hoisted(() => ({ window: null as Window | null }));
vi.mock('../../../App', () => ({ getBaseApiReact: () => NODE }));
vi.mock('react-frame-component', () => ({
  useFrame: () => ({ window: around.window }),
}));
vi.mock('../../../hooks/useQortalMessageListener', () => ({
  useQortalMessageListener: (line: AppLine) => {
    answering.line = line;
    return {
      changeCurrentIndex,
      history: { currentIndex: 1, customQDNHistoryPaths: ['/one', '/two'] },
      path: '/two',
      resetHistory: vi.fn(),
    };
  },
}));
vi.mock('../../Theme/ThemeContext', () => ({
  useThemeContext: () => ({ themeMode: look.themeMode }),
}));
vi.mock('../../Desktop/CustomTitleBar', () => ({ appHeighOffsetPx: '0px' }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: look.language },
    t: (k: string) => k,
  }),
}));
vi.mock('../../../atoms/global', async () => {
  const { atom } = await import('jotai');
  return {
    infoSnackGlobalAtom: atom(null),
    openSnackGlobalAtom: atom(false),
  };
});

import { executeEvent } from '../../../utils/events';
import type { AppLine } from '../appLine';
import { AppViewer } from '../AppViewer';

const TAB = { tabId: 't1', service: 'APP', name: 'Q-Tube' };

/** An open app, and what GO tells its page. */
const openApp = (app: Record<string, unknown> = TAB, isDevMode = false) => {
  const ref = createRef<HTMLIFrameElement>();
  const viewer = () => (
    <AppViewer app={app} hide={false} isDevMode={isDevMode} ref={ref} />
  );
  const { rerender } = render(viewer());
  const iframe = ref.current as HTMLIFrameElement;
  const toApp = vi.spyOn(iframe.contentWindow as Window, 'postMessage');
  return {
    iframe,
    address: () => iframe.getAttribute('src'),
    told: () => toApp.mock.calls,
    drawAgain: () => rerender(viewer()),
  };
};

const says = (iframe: HTMLIFrameElement, data: unknown, origin = NODE) =>
  around.window?.dispatchEvent(
    new MessageEvent('message', {
      data,
      origin,
      source: iframe.contentWindow,
    })
  );

const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

const wrapped = () => {
  const wrapper = document.createElement('iframe');
  document.body.appendChild(wrapper);
  around.window = wrapper.contentWindow;
  answering.line = null;
};
const unwrap = () =>
  document.querySelectorAll('iframe').forEach((frame) => frame.remove());

// Who asks is decided here: requests, "always" and budgets go by it.
describe('the app GO answers for', () => {
  beforeEach(wrapped);
  afterEach(unwrap);
  const PLAIN = { isDevMode: false, isPrivate: false, isPreview: false };

  it.each([
    [
      'an app',
      { ...TAB, identifier: 'one' },
      false,
      { ...TAB, identifier: 'one', ...PLAIN },
    ],
    [
      'a private app',
      { ...TAB, isPrivate: true },
      false,
      { ...TAB, ...PLAIN, isPrivate: true },
    ],
    [
      'a preview',
      { ...TAB, isPreview: true },
      false,
      { ...TAB, ...PLAIN, isPreview: true },
    ],
    [
      'an app in Dev Mode, which never goes by a name of its own',
      { ...TAB, url: 'http://127.0.0.1:5173' },
      true,
      { ...TAB, name: 'devapp', ...PLAIN, isDevMode: true },
    ],
  ])('is %s, as its tab says', (_, tab, isDevMode, app) => {
    openApp(tab, isDevMode);
    expect(answering.line?.app).toMatchObject(app);
  });

  it('is heard in the window around its frame', () => {
    const { iframe } = openApp();
    const heard = vi.fn();
    const stop = answering.line?.listen(heard);
    says(iframe, { action: 'WHICH_UI' });
    stop?.();
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

// What GO tells an open app goes to that app's page at its own address.
describe('what GO tells an open app', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    changeCurrentIndex.mockClear();
    wrapped();
  });
  afterEach(() => {
    unwrap();
    vi.useRealTimers();
  });

  it('to go back a page: the app does it itself', async () => {
    const { iframe, address, told } = openApp();
    const before = address();
    act(() => executeEvent('navigateBackApp-t1', {}));
    expect(told()).toEqual([
      [{ action: 'PERFORMING_NON_MANUAL', currentIndex: 0 }, NODE],
      [
        { action: 'NAVIGATE_TO_PATH', path: '/one', requestedHandler: 'UI' },
        NODE,
      ],
    ]);
    expect(changeCurrentIndex).toHaveBeenCalledWith(0);
    says(iframe, { action: 'NAVIGATION_SUCCESS', path: '/one' });
    await wait(1000);
    expect(address()).toBe(before);
  });

  it('to go back a page: GO loads it when the app says nothing', async () => {
    const { address } = openApp();
    act(() => executeEvent('navigateBackApp-t1', {}));
    await wait(199);
    expect(address()).not.toContain('/one');
    await wait(1);
    expect(address()).toMatch(`${NODE}/render/APP/Q-Tube/one?`);
  });

  it('to go to a page, and takes only the word of that app for it', async () => {
    const { iframe, address, told } = openApp();
    const other = document.createElement('iframe');
    document.body.appendChild(other);
    act(() => executeEvent('navigateToPath-t1', { path: 'video/abc' }));
    expect(told()).toEqual([
      [
        {
          action: 'NAVIGATE_TO_PATH',
          path: 'video/abc',
          requestedHandler: 'UI',
        },
        NODE,
      ],
    ]);
    // Another app, another address, another page.
    const there = { action: 'NAVIGATION_SUCCESS', path: 'video/abc' };
    says(other, there);
    says(iframe, there, 'http://evil.test');
    says(iframe, { ...there, path: 'video/other' });
    await wait(249);
    expect(address()).not.toContain('video/abc');
    await wait(1);
    expect(address()).toMatch(`${NODE}/render/APP/Q-Tube/video/abc?`);
  });

  it('to go to a page: nothing is loaded once the app is there', async () => {
    const { iframe, address } = openApp();
    const before = address();
    const listens = vi.spyOn(around.window as Window, 'addEventListener');
    const stops = vi.spyOn(around.window as Window, 'removeEventListener');
    act(() => executeEvent('navigateToPath-t1', { path: 'video/abc' }));
    says(iframe, { action: 'NAVIGATION_SUCCESS', path: 'video/abc' });
    await wait(1000);
    expect(address()).toBe(before);
    // Nobody goes on listening for it.
    expect(listens).toHaveBeenCalledTimes(1);
    expect(stops.mock.calls).toEqual(listens.mock.calls);
  });

  it('how its publish goes, not that of another tab', () => {
    const { told } = openApp();
    const publishLocation = { service: 'VIDEO', name: 'me', identifier: 'v1' };
    executeEvent('receiveChunks', { tabId: 't2', publishLocation });
    executeEvent('receiveChunks', { tabId: 't1' });
    expect(told()).toEqual([]);
    executeEvent('receiveChunks', {
      tabId: 't1',
      publishLocation,
      chunksSubmitted: 0,
      totalChunks: 5,
      filename: 'a.mp4',
    });
    expect(told()).toEqual([
      [
        {
          action: 'PUBLISH_STATUS',
          publishLocation,
          chunks: 0,
          totalChunks: 5,
          filename: 'a.mp4',
          requestedHandler: 'UI',
          processed: false,
        },
        NODE,
      ],
    ]);
  });

  it('the new colours and the new language, once each', () => {
    const { told, drawAgain } = openApp();
    look.themeMode = 'light';
    drawAgain();
    look.language = 'de';
    drawAgain();
    drawAgain();
    Object.assign(look, { language: 'en', themeMode: 'dark' });
    expect(told()).toEqual([
      [
        { action: 'THEME_CHANGED', theme: 'light', requestedHandler: 'UI' },
        NODE,
      ],
      [
        { action: 'LANGUAGE_CHANGED', language: 'de', requestedHandler: 'UI' },
        NODE,
      ],
    ]);
  });

  it('a message of its own', () => {
    const { told } = openApp();
    executeEvent('postToApp-t1', {});
    executeEvent('postToApp-t1', { message: { action: 'SHARED_FILE' } });
    expect(told()).toEqual([[{ action: 'SHARED_FILE' }, NODE]]);
  });

  it.each([
    ['a name no address can be built from', { ...TAB, name: '..' }],
    ['a preview that is not there yet', { ...TAB, isPreview: true }],
  ])('nothing while its tab has no address: %s', async (_, tab) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { address, told } = openApp(tab);
    // GO has said it once, on opening.
    warn.mockClear();
    act(() => {
      executeEvent('navigateBackApp-t1', {});
      executeEvent('navigateToPath-t1', { path: 'video/abc' });
      executeEvent('postToApp-t1', { message: { action: 'SHARED_FILE' } });
      executeEvent('receiveChunks', { tabId: 't1', publishLocation: {} });
    });
    await wait(1000);
    expect(told()).toEqual([]);
    expect(changeCurrentIndex).not.toHaveBeenCalled();
    // Nor is the published app opened in its place.
    expect(address()).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
