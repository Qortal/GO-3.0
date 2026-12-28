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
const back = vi.hoisted(() => ({
  handlers: [] as Array<{ handler: () => boolean; enabled: boolean }>,
}));
vi.mock('../utils/androidBack', () => ({
  BACK_PRIORITY: { overlay: 70 },
  useAndroidBack: (handler: () => boolean, options?: { enabled?: boolean }) => {
    back.handlers.push({ handler, enabled: options?.enabled ?? true });
  },
}));

import { useQortalMessageListener } from './useQortalMessageListener';
import {
  askQappToTakeBack,
  qappListensForBack,
  resetQappBackForTests,
} from '../components/Apps/qappBack';

const APP_ORIGIN = 'http://node.test';

describe('Android Back messages from a Q-App', () => {
  let iframe: HTMLIFrameElement;

  beforeEach(() => {
    back.handlers = [];
    resetQappBackForTests();
    const store = createStore();
    iframe = document.createElement('iframe');
    document.body.appendChild(iframe);
    Object.defineProperty(iframe, 'src', {
      configurable: true,
      get: () => `${APP_ORIGIN}/render/APP/Q-Tube`,
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );
    renderHook(
      () =>
        useQortalMessageListener(
          window,
          { current: iframe },
          'tab-qtube',
          false,
          'Q-Tube',
          'APP',
          undefined
        ),
      { wrapper }
    );
  });

  afterEach(() => {
    iframe.remove();
  });

  const send = async (data: Record<string, unknown>, origin = APP_ORIGIN) => {
    const port = { postMessage: vi.fn() };
    const event = new MessageEvent('message', {
      data: { requestedHandler: 'UI', ...data },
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

  it('SET_BACK_HANDLER turns listening on and off for this tab', async () => {
    const port = await send({ action: 'SET_BACK_HANDLER', enabled: true });
    expect(qappListensForBack('tab-qtube')).toBe(true);
    expect(port.postMessage).toHaveBeenCalledWith({
      result: true,
      error: null,
    });
    await send({ action: 'SET_BACK_HANDLER', payload: { enabled: false } });
    expect(qappListensForBack('tab-qtube')).toBe(false);
  });

  it('ANDROID_BACK_RESULT answers the press GO sent', async () => {
    const toApp = vi.spyOn(iframe.contentWindow as Window, 'postMessage');
    const answer = askQappToTakeBack('tab-qtube', iframe);
    const { requestId } = toApp.mock.calls[0][0] as { requestId: string };
    await send({ action: 'ANDROID_BACK_RESULT', requestId, consumed: true });
    await expect(answer).resolves.toBe(true);
    toApp.mockRestore();
  });

  it('an answer from another origin does not count', async () => {
    vi.useFakeTimers();
    try {
      const toApp = vi.spyOn(iframe.contentWindow as Window, 'postMessage');
      const answer = askQappToTakeBack('tab-qtube', iframe);
      const { requestId } = toApp.mock.calls[0][0] as { requestId: string };
      await send(
        { action: 'ANDROID_BACK_RESULT', requestId, consumed: true },
        'http://evil.test'
      );
      vi.runAllTimers();
      await expect(answer).resolves.toBe(false);
      toApp.mockRestore();
    } finally {
      vi.useRealTimers();
    }
  });
});
