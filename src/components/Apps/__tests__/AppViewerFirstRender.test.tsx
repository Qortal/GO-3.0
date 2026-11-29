import { act, render } from '@testing-library/react';
import { getDefaultStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const NODE = 'http://127.0.0.1:12391';

// One resetHistory for every render, as the real hook's useCallback.
const resetHistory = vi.hoisted(() => vi.fn());

vi.mock('../../../App', () => ({ getBaseApiReact: () => NODE }));
vi.mock('react-frame-component', () => ({
  useFrame: () => ({ window }),
}));
vi.mock('../../../hooks/useQortalMessageListener', () => ({
  useQortalMessageListener: () => ({
    changeCurrentIndex: vi.fn(),
    history: { currentIndex: -1, customQDNHistoryPaths: [] },
    path: '',
    resetHistory,
  }),
}));
vi.mock('../../Theme/ThemeContext', () => ({
  useThemeContext: () => ({ themeMode: 'dark' }),
}));
vi.mock('../../Desktop/CustomTitleBar', () => ({ appHeighOffsetPx: '0px' }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ i18n: { language: 'en' }, t: (k: string) => k }),
}));
vi.mock('../../../atoms/global', async () => {
  const { atom } = await import('jotai');
  return {
    infoSnackGlobalAtom: atom(null),
    openSnackGlobalAtom: atom(false),
  };
});

import {
  infoSnackGlobalAtom,
  openSnackGlobalAtom,
} from '../../../atoms/global';
import { buildPreviewUrl } from '../appPreviewUrl';
import { AppViewer } from '../AppViewer';

const store = getDefaultStore();

/**
 * A ref that notes the frame's src when React attaches it: the moment the
 * frame is in the page, before any effect could have set an address.
 */
const attachRef = () => {
  const seen: {
    src: string | null | undefined;
    posted: unknown[];
  } = { src: undefined, posted: [] };
  let element: HTMLIFrameElement | null = null;
  const ref = {
    get current() {
      return element;
    },
    set current(value: HTMLIFrameElement | null) {
      if (value && seen.src === undefined) {
        seen.src = value.getAttribute('src');
        // What GO sends the frame from here on.
        const frameWindow = value.contentWindow as Window;
        vi.spyOn(frameWindow, 'postMessage').mockImplementation(
          (message: unknown) => {
            seen.posted.push(message);
          }
        );
      }
      element = value;
    },
  };
  return { ref, seen };
};

const renderViewer = (app: Record<string, unknown>, isDevMode = false) => {
  const { ref, seen } = attachRef();
  const view = render(
    <AppViewer
      app={{ tabId: 't1', ...app }}
      hide={false}
      isDevMode={isDevMode}
      ref={ref as never}
    />
  );
  return { ...view, ref, seen };
};

// The frame starts loading in the render that mounts it: its address is
// there when it is attached, not one render later.
describe('AppViewer first render', () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    store.set(infoSnackGlobalAtom, null);
    store.set(openSnackGlobalAtom, false);
    resetHistory.mockClear();
    consoleError = vi.spyOn(console, 'error');
  });

  afterEach(() => {
    // Not React's warning about an empty src.
    expect(
      consoleError.mock.calls.some((args) =>
        String(args[0]).includes('empty string')
      )
    ).toBe(false);
    consoleError.mockRestore();
  });

  it('has the node address when the frame is attached', () => {
    const { seen } = renderViewer({
      service: 'APP',
      name: 'Q-Tube',
      path: 'video/abc',
    });
    expect(seen.src).toBe(
      `${NODE}/render/APP/Q-Tube/video/abc?theme=dark&lang=en&identifier=`
    );
  });

  it('keeps a path query and the identifier', () => {
    const { seen } = renderViewer({
      service: 'WEBSITE',
      name: 'Site',
      path: 'page?x=1',
      identifier: 'a&b',
    });
    expect(seen.src).toBe(
      `${NODE}/render/WEBSITE/Site/page?x=1&theme=dark&lang=en&identifier=a%26b`
    );
  });

  it('starts a dev app at its own address', () => {
    const { seen } = renderViewer(
      { url: 'http://192.168.1.5:5173/', name: 'devapp' },
      true
    );
    expect(seen.src).toBe('http://192.168.1.5:5173/?theme=dark&lang=en');
  });

  it('starts a private app at its preview without resetting its history', () => {
    const url = 'https://localhost/_private/abc/index.html';
    const { seen, rerender, ref } = renderViewer({
      isPreview: true,
      url,
      name: 'Private',
    });
    expect(seen.src).toBe(
      buildPreviewUrl(url, { language: 'en', theme: 'dark' })
    );
    expect(resetHistory).not.toHaveBeenCalled();

    // A refresh builds it at a new address: history reset once, frame there.
    const next = 'https://localhost/_private/def/index.html';
    rerender(
      <AppViewer
        app={{ tabId: 't1', isPreview: true, url: next, name: 'Private' }}
        hide={false}
        isDevMode={false}
        ref={ref as never}
      />
    );
    expect(resetHistory).toHaveBeenCalledTimes(1);
    expect(ref.current?.getAttribute('src')).toBe(
      buildPreviewUrl(next, { language: 'en', theme: 'dark' })
    );
  });

  it('loads nothing for a refused name and says so once', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let opens = 0;
    const unsubscribe = store.sub(openSnackGlobalAtom, () => {
      if (store.get(openSnackGlobalAtom)) opens += 1;
    });
    const { seen, ref } = renderViewer({
      service: 'APP',
      name: '..',
      path: 'x',
    });
    expect(seen.src).toBeNull();
    expect(ref.current?.hasAttribute('src')).toBe(false);
    expect(store.get(infoSnackGlobalAtom)).toMatchObject({
      message: 'auth:message.error.invalid_qortal_link',
    });
    expect(opens).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);
    unsubscribe();
    warn.mockRestore();
  });

  // The address it opens at carries both; on mount these used to find no
  // address yet, and the app was not sent them.
  it('sends no theme or language change on mount', () => {
    let seen: { posted: unknown[] } = { posted: [] };
    act(() => {
      ({ seen } = renderViewer({ service: 'APP', name: 'Q-Tube' }));
    });
    expect(seen.posted).toEqual([]);
  });
});
