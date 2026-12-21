import { act, renderHook } from '@testing-library/react';
import { Provider, createStore } from 'jotai';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../qortal/get', () => ({ saveFile: vi.fn() }));
vi.mock('../utils/mobileFileSave', () => ({
  isSilentSaveFile: vi.fn(() => false),
  mobileSaveLocationLabelFor: vi.fn(() => ''),
  saveBlobToMobileDocuments: vi.fn(),
}));
vi.mock('../utils/qdnDownloadNotifications', () => ({
  beginQdnSaveNotification: vi.fn(),
  cancelQdnSaveNotification: vi.fn(),
  claimQappFetchForSave: vi.fn(() => null),
  continueQdnSaveNotification: vi.fn(),
  declineQdnSave: vi.fn(),
  failQdnSaveNotification: vi.fn(),
  finishQdnSaveNotification: vi.fn(),
  reportQdnTransferProgress: vi.fn(),
}));
vi.mock('../atoms/global', async () => {
  const { atom } = await import('jotai');
  return {
    infoSnackGlobalAtom: atom(null),
    navigationControllerAtom: atom({}),
    openSnackGlobalAtom: atom(false),
  };
});
vi.mock('../utils/androidBack', () => ({
  BACK_PRIORITY: { overlay: 70 },
  useAndroidBack: () => undefined,
}));

import {
  qappFrameOrigin,
  useQortalMessageListener,
} from './useQortalMessageListener';
import type { QappWidgetPolicy } from '../components/Mobile/widgets/widgetRequests';

const APP_ORIGIN = 'http://node.test';

describe('qappFrameOrigin', () => {
  const frameWithSrc = (src: string) =>
    ({ src }) as unknown as HTMLIFrameElement;

  it('gives the http(s) origin of the app address', () => {
    expect(qappFrameOrigin(frameWithSrc(`${APP_ORIGIN}/render/APP/X`))).toBe(
      APP_ORIGIN
    );
    expect(qappFrameOrigin(frameWithSrc('https://node.test:12391/a'))).toBe(
      'https://node.test:12391'
    );
  });

  it('gives null when the frame names no app', () => {
    expect(qappFrameOrigin(null)).toBeNull();
    expect(qappFrameOrigin(frameWithSrc(''))).toBeNull();
    expect(qappFrameOrigin(frameWithSrc('about:blank'))).toBeNull();
    expect(qappFrameOrigin(frameWithSrc('data:text/html,hi'))).toBeNull();
    expect(qappFrameOrigin(frameWithSrc('javascript:void 0'))).toBeNull();
    expect(qappFrameOrigin(frameWithSrc('not a url'))).toBeNull();
  });
});

describe('a Q-App frame request', () => {
  let iframe: HTMLIFrameElement;
  let src: string;
  let answer: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    const store = createStore();
    answer = vi.fn(() => ({ ok: true }));
    src = `${APP_ORIGIN}/render/APP/Torq`;
    iframe = document.createElement('iframe');
    document.body.appendChild(iframe);
    Object.defineProperty(iframe, 'src', {
      configurable: true,
      get: () => src,
    });
    // GO_WIDGET_INFO is answered by the policy itself, so `answer` shows
    // whether the request got past the origin check.
    const widget: QappWidgetPolicy = {
      isOnScreen: () => true,
      answer: answer as unknown as QappWidgetPolicy['answer'],
    };
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );
    renderHook(
      () =>
        useQortalMessageListener(
          window,
          { current: iframe },
          'go-widget:Torq:x',
          false,
          'Torq',
          'APP',
          'x',
          widget
        ),
      { wrapper }
    );
  });

  afterEach(() => {
    iframe.remove();
  });

  const send = async (origin: string) => {
    const port = { postMessage: vi.fn() };
    const event = new MessageEvent('message', {
      data: { action: 'GO_WIDGET_INFO', requestedHandler: 'UI' },
      origin,
      source: iframe.contentWindow,
    });
    Object.defineProperty(event, 'ports', { value: [port] });
    await act(async () => {
      window.dispatchEvent(event);
      await Promise.resolve();
    });
    return port;
  };

  it('is answered from the app origin', async () => {
    const port = await send(APP_ORIGIN);
    expect(answer).toHaveBeenCalledTimes(1);
    expect(port.postMessage).toHaveBeenCalled();
  });

  it('is not answered from another origin', async () => {
    const port = await send('http://evil.test');
    expect(answer).not.toHaveBeenCalled();
    expect(port.postMessage).not.toHaveBeenCalled();
  });

  it.each(['', 'about:blank', 'data:text/html,x'])(
    'is not answered while the frame src is %j, whatever the origin',
    async (value) => {
      src = value;
      for (const origin of [APP_ORIGIN, 'http://evil.test', 'null']) {
        const port = await send(origin);
        expect(port.postMessage).not.toHaveBeenCalled();
      }
      expect(answer).not.toHaveBeenCalled();
    }
  );
});

describe('a wrapper frame sent to another origin', () => {
  it('does not take GO down when its listener is removed', () => {
    const store = createStore();
    const iframe = document.createElement('iframe');
    const frameWindow = {
      addEventListener: vi.fn(),
      removeEventListener: () => {
        throw new DOMException(
          'Blocked a frame with origin "http://localhost" from accessing a cross-origin frame.',
          'SecurityError'
        );
      },
    } as unknown as Window;
    const { unmount } = renderHook(
      () =>
        useQortalMessageListener(
          frameWindow,
          { current: iframe },
          'tab-x',
          false,
          'Torq',
          'APP',
          undefined
        ),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <Provider store={store}>{children}</Provider>
        ),
      }
    );
    expect(frameWindow.addEventListener).toHaveBeenCalledWith(
      'message',
      expect.any(Function)
    );
    expect(() => unmount()).not.toThrow();
  });
});
