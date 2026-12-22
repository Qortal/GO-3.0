import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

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

import { useQortalMessageListener } from './useQortalMessageListener';

const APP_ORIGIN = 'http://node.test';
let iframe: HTMLIFrameElement;
const originalSendMessage = window.sendMessage;

beforeEach(() => {
  window.sendMessage = vi.fn(async () => true) as any;
  iframe = document.createElement('iframe');
  document.body.appendChild(iframe);
  Object.defineProperty(iframe, 'src', {
    configurable: true,
    get: () => `${APP_ORIGIN}/render/APP/Some-App`,
  });
  renderHook(() =>
    useQortalMessageListener(
      window,
      { current: iframe },
      'tab-1',
      false,
      'Some-App',
      'APP',
      undefined
    )
  );
});

afterEach(() => {
  iframe.remove();
  window.sendMessage = originalSendMessage;
});

const request = async (action: string) => {
  const event = new MessageEvent('message', {
    data: { action, requestedHandler: 'UI' },
    origin: APP_ORIGIN,
    source: iframe.contentWindow,
  });
  Object.defineProperty(event, 'ports', {
    value: [{ postMessage: vi.fn() }],
  });
  window.dispatchEvent(event);
  await Promise.resolve();
  return vi
    .mocked(window.sendMessage)
    .mock.calls.find(([sent]) => sent === action)?.[2];
};

// Reading the fees (30 s), the approval (60 s) and submitting (30 s).
it('waits longer for a fee signing than its longest run', async () => {
  expect(await request('SIGN_FOREIGN_FEES')).toBeGreaterThan(120_000);
});

it('leaves the other requests as they are', async () => {
  expect(await request('GET_NODE_STATUS')).toBe(30_000);
});
