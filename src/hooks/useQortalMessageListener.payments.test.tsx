import { renderHook } from '@testing-library/react';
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
vi.mock('i18next', () => ({ default: { t: (key: string) => key } }));

import { useQortalMessageListener } from './useQortalMessageListener';

// What a Q-App is told about its SEND_COIN: a QORT payment GO stopped
// waiting for may still go through, so it is neither sent nor failed.

const APP_ORIGIN = 'http://node.test';
const TIMED_OUT = {
  error: 'timeout',
  message: 'Request timed out after 30000 ms (action: SEND_COIN)',
};
let iframe: HTMLIFrameElement;
const originalSendMessage = window.sendMessage;

beforeEach(() => {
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
  vi.restoreAllMocks();
});

/** Sends a request as the Q-App does; returns what the app is told. */
const askFromApp = async (request: Record<string, unknown>) => {
  const port = { postMessage: vi.fn() };
  const event = new MessageEvent('message', {
    data: { ...request, requestedHandler: 'UI' },
    origin: APP_ORIGIN,
    source: iframe.contentWindow,
  });
  Object.defineProperty(event, 'ports', { value: [port] });
  window.dispatchEvent(event);
  await vi.waitFor(() => expect(port.postMessage).toHaveBeenCalledTimes(1));
  return port.postMessage.mock.calls[0][0];
};

describe('a Q-App payment GO stopped waiting for', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('tells the app GO cannot say whether a QORT payment went through', async () => {
    window.sendMessage = vi.fn(async () => {
      throw TIMED_OUT;
    }) as typeof window.sendMessage;
    expect(
      await askFromApp({
        action: 'SEND_COIN',
        coin: 'QORT',
        recipient: 'QExampleRecipient',
        amount: 1,
      })
    ).toEqual({
      result: null,
      error: {
        error: 'PAYMENT_OUTCOME_UNKNOWN',
        code: 'PAYMENT_OUTCOME_UNKNOWN',
        message: 'question:message.error.payment_outcome_unknown',
      },
    });
  });

  it('still tells the app that another request timed out', async () => {
    window.sendMessage = vi.fn(async () => {
      throw TIMED_OUT;
    }) as typeof window.sendMessage;
    const reply = await askFromApp({
      action: 'SEND_COIN',
      coin: 'LTC',
      recipient: 'ltc-receiver',
      amount: 1,
    });
    expect(JSON.stringify(reply)).toContain('timed out');
    expect(JSON.stringify(reply)).not.toContain('PAYMENT_OUTCOME_UNKNOWN');
  });
});

describe("a Q-App payment the node's answer doesn't show as sent", () => {
  it('passes the code on with the message', async () => {
    window.sendMessage = vi.fn(async () => ({
      error: 'PAYMENT_OUTCOME_UNKNOWN',
      code: 'PAYMENT_OUTCOME_UNKNOWN',
      message: "GO couldn't tell whether this payment went through.",
    })) as typeof window.sendMessage;
    expect(
      await askFromApp({
        action: 'SEND_COIN',
        coin: 'QORT',
        recipient: 'QExampleRecipient',
        amount: 1,
      })
    ).toEqual({
      result: null,
      error: {
        error: 'PAYMENT_OUTCOME_UNKNOWN',
        code: 'PAYMENT_OUTCOME_UNKNOWN',
        message: "GO couldn't tell whether this payment went through.",
      },
    });
  });

  it("gives the node's reason for a refusal as before", async () => {
    const reason = 'transaction invalid: insufficient balance (NO_BALANCE)';
    window.sendMessage = vi.fn(async () => ({
      error: reason,
      message: reason,
    })) as typeof window.sendMessage;
    expect(
      await askFromApp({
        action: 'SEND_COIN',
        coin: 'QORT',
        recipient: 'QExampleRecipient',
        amount: 1,
      })
    ).toEqual({ result: null, error: { error: reason, message: reason } });
  });
});
