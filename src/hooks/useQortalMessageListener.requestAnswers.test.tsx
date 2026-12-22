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
vi.mock('i18next', () => ({
  default: { t: (key: string) => key },
}));

// Installs window.sendMessage, the bridge to GO's request handlers.
import '../messaging/MessagesToBackground';
import { useQortalMessageListener } from './useQortalMessageListener';
import { UNAVAILABLE_QAPP_ACTIONS } from '../qortal/qappUnavailableActions';

const APP_ORIGIN = 'http://node.test';
const SECOND = 1000;

let iframe: HTMLIFrameElement;

/** GO's request handlers: they answer each request after `delayMs`. */
const answerRequestsAfter = (
  delayMs: number,
  answer: (action: string) => Record<string, unknown> = (action) => ({
    payload: { answered: action },
  })
) =>
  vi.spyOn(window, 'postMessage').mockImplementation((message: any) => {
    if (message?.type !== 'backgroundMessage') return;
    setTimeout(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: window.location.origin,
          source: window,
          data: {
            type: 'backgroundMessageResponse',
            requestId: message.requestId,
            ...answer(message.action),
          },
        })
      );
    }, delayMs);
  });

/** Sends one request from the Q-App in the tab, returns what the app gets. */
const askFromApp = (request: Record<string, unknown>) => {
  const replies: unknown[] = [];
  const event = new MessageEvent('message', {
    data: { ...request, requestedHandler: 'UI' },
    origin: APP_ORIGIN,
    source: iframe.contentWindow,
  });
  Object.defineProperty(event, 'ports', {
    value: [{ postMessage: (reply: unknown) => replies.push(reply) }],
  });
  window.dispatchEvent(event);
  return replies;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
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
  vi.restoreAllMocks();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('a Q-App request that waits for the user', () => {
  it('gets the answer to a payment approved after 45 s', async () => {
    answerRequestsAfter(45 * SECOND);
    const replies = askFromApp({
      action: 'SEND_COIN',
      coin: 'QORT',
      recipient: 'QExampleRecipient',
      amount: 1,
    });

    await vi.advanceTimersByTimeAsync(45 * SECOND);

    expect(replies).toEqual([
      { result: { answered: 'SEND_COIN' }, error: null },
    ]);
  });

  it('gets the answer to a sign-in approved after 45 s', async () => {
    answerRequestsAfter(45 * SECOND);
    const replies = askFromApp({ action: 'GET_USER_ACCOUNT' });

    await vi.advanceTimersByTimeAsync(45 * SECOND);

    expect(replies).toEqual([
      { result: { answered: 'GET_USER_ACCOUNT' }, error: null },
    ]);
  });

  // Reading the fees, the approval and submitting them.
  it('gets the answer to a fee signing approved after 2 min', async () => {
    answerRequestsAfter(120 * SECOND);
    const replies = askFromApp({ action: 'SIGN_FOREIGN_FEES' });

    await vi.advanceTimersByTimeAsync(120 * SECOND);

    expect(replies).toEqual([
      { result: { answered: 'SIGN_FOREIGN_FEES' }, error: null },
    ]);
  });

  it('still tells the app after 30 s that a read did not come back', async () => {
    answerRequestsAfter(45 * SECOND);
    const replies = askFromApp({ action: 'GET_NODE_STATUS' });

    await vi.advanceTimersByTimeAsync(30 * SECOND);

    expect(replies).toHaveLength(1);
    expect(JSON.stringify(replies[0])).toContain('timed out');
  });

  // 30 min for each resource is more than a timer can hold from 1,194
  // resources on: a longer wait runs out at once.
  it('gets the answer to a batch of 1,200 publishes approved after 45 s', async () => {
    answerRequestsAfter(45 * SECOND);
    const replies = askFromApp({
      action: 'PUBLISH_MULTIPLE_QDN_RESOURCES',
      resources: Array.from({ length: 1200 }, () => ({})),
    });

    await vi.advanceTimersByTimeAsync(45 * SECOND);

    expect(replies).toEqual([
      { result: { answered: 'PUBLISH_MULTIPLE_QDN_RESOURCES' }, error: null },
    ]);
  });

  // Reads that GO shares between identical requests, and that ask the user
  // in the approval dialog before they answer.
  describe('a read that asks the user first', () => {
    it.each([
      ['GET_USER_WALLET', { coin: 'LTC' }],
      ['GET_USER_WALLET_INFO', { coin: 'LTC' }],
      ['GET_USER_WALLET_TRANSACTIONS', { coin: 'LTC' }],
      ['GET_LIST_ITEMS', { list_name: 'blockedNames' }],
      ['GET_HOSTED_DATA', {}],
    ])('gets the answer to %s approved after 45 s', async (action, payload) => {
      answerRequestsAfter(45 * SECOND);
      const replies = askFromApp({ action, ...payload });

      await vi.advanceTimersByTimeAsync(45 * SECOND);

      expect(replies).toEqual([{ result: { answered: action }, error: null }]);
    });

    // The app's own qortalRequest gives the balance alone two minutes.
    it('gets the answer to a balance that took 75 s after an approval at 50 s', async () => {
      answerRequestsAfter(125 * SECOND);
      const replies = askFromApp({
        action: 'GET_WALLET_BALANCE',
        coin: 'BTC',
      });

      await vi.advanceTimersByTimeAsync(125 * SECOND);

      expect(replies).toEqual([
        { result: { answered: 'GET_WALLET_BALANCE' }, error: null },
      ]);
    });
  });

  it('still tells the app that a request timed out after 5 min', async () => {
    answerRequestsAfter(6 * 60 * SECOND);
    const replies = askFromApp({
      action: 'SEND_COIN',
      coin: 'LTC',
      recipient: 'ltc-receiver',
      amount: 1,
    });

    await vi.advanceTimersByTimeAsync(5 * 60 * SECOND - SECOND);
    expect(replies).toEqual([]);
    await vi.advanceTimersByTimeAsync(2 * SECOND);

    expect(replies).toHaveLength(1);
    expect(JSON.stringify(replies[0])).toContain('timed out');
  });
});

describe('identical reads in flight', () => {
  it('both get the time-out, and nothing is left unhandled', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      answerRequestsAfter(45 * SECOND);
      const first = askFromApp({ action: 'GET_NODE_STATUS' });
      const second = askFromApp({ action: 'GET_NODE_STATUS' });

      await vi.advanceTimersByTimeAsync(30 * SECOND);
      vi.useRealTimers();
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(first).toHaveLength(1);
      expect(second).toHaveLength(1);
      expect(JSON.stringify(first[0])).toContain('timed out');
      expect(JSON.stringify(second[0])).toContain('timed out');
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});

describe('an answer with a code', () => {
  it('reaches the app with its code and message', async () => {
    answerRequestsAfter(SECOND, () => ({
      error: 'USER_DECLINED',
      code: 'USER_DECLINED',
      message: 'You declined',
    }));
    const replies = askFromApp({ action: 'JOIN_GROUP', groupId: 1 });

    await vi.advanceTimersByTimeAsync(SECOND);

    expect(replies).toEqual([
      {
        result: null,
        error: {
          error: 'USER_DECLINED',
          code: 'USER_DECLINED',
          message: 'You declined',
        },
      },
    ]);
  });

  it('reaches identical reads with its code too', async () => {
    answerRequestsAfter(SECOND, () => ({
      error: 'NODE_DOWN',
      code: 'NODE_DOWN',
      message: 'The node is down',
    }));
    const first = askFromApp({ action: 'GET_NODE_STATUS' });
    const second = askFromApp({ action: 'GET_NODE_STATUS' });

    await vi.advanceTimersByTimeAsync(SECOND);

    const expected = {
      result: null,
      error: {
        error: 'NODE_DOWN',
        code: 'NODE_DOWN',
        message: 'The node is down',
      },
    };
    expect(first).toEqual([expected]);
    expect(second).toEqual([expected]);
  });

  // GO's answer to a transaction it refused to sign (A17): `error` is the
  // message, as before, with the code beside it.
  it.each([
    ['PUBLISH_QDN_RESOURCE', { service: 'DOCUMENT', identifier: 'notes' }],
    ['SIGN_TRANSACTION', { unsignedBytes: 'abc' }],
  ])('reaches the app with NODE_TX_REFUSED for %s', async (action, payload) => {
    const refused = 'The node changed the transaction';
    answerRequestsAfter(SECOND, () => ({
      error: refused,
      code: 'NODE_TX_REFUSED',
    }));
    const replies = askFromApp({ action, ...payload });

    await vi.advanceTimersByTimeAsync(SECOND);

    expect(replies).toEqual([
      {
        result: null,
        error: { error: refused, code: 'NODE_TX_REFUSED', message: refused },
      },
    ]);
  });

  it('leaves an answer without a code as it was', async () => {
    answerRequestsAfter(SECOND, () => ({ error: 'Not enough QORT' }));
    const replies = askFromApp({ action: 'JOIN_GROUP', groupId: 1 });

    await vi.advanceTimersByTimeAsync(SECOND);

    expect(replies).toEqual([
      {
        result: null,
        error: { error: 'Not enough QORT', message: 'Not enough QORT' },
      },
    ]);
  });
});

describe('a desktop Hub action GO does not offer', () => {
  const coded = (code: string, message: string) => ({
    result: null,
    error: { error: code, code, message },
  });
  const plain = (message: string) => ({
    result: null,
    error: { error: message, message },
  });

  it.each([
    ...[
      'FILE_SAVE_OPEN',
      'FILE_SAVE_WRITE',
      'FILE_SAVE_FINISH',
      'FILE_SAVE_ABORT',
    ].map((action) => [
      action,
      coded('SAVE_UNAVAILABLE', 'question:stream_save.unavailable'),
    ]),
    ...['RNS_REQUEST', 'RNS_CONNECT', 'RNS_SEND', 'RNS_CLOSE'].map((action) => [
      action,
      plain('RNS_NATIVE_TRANSPORT_UNAVAILABLE'),
    ]),
    ...[
      'PRIVATE_CHANNEL_OPEN',
      'PRIVATE_CHANNEL_SEND',
      'PRIVATE_CHANNEL_CLOSE',
      'PRIVATE_CHANNEL_STATUS',
    ].map((action) => [
      action,
      coded(
        'PRIVATE_TRANSPORT_UNAVAILABLE',
        'Private channel transport is unavailable'
      ),
    ]),
    ...[
      'MOQ_SESSION_OPEN',
      'MOQ_SESSION_CLOSE',
      'MOQ_TRACK_SUBSCRIBE',
      'MOQ_OBJECT_PUBLISH',
      'MOQ_SESSION_METRICS',
    ].map((action) => [
      action,
      coded('MOQ_TRANSPORT_UNAVAILABLE', 'MOQT transport is unavailable'),
    ]),
    ['SCREEN_CAPTURE_SELECT', plain('SCREEN_CAPTURE_UNSUPPORTED')],
    ['SIGN_QAPP_IDENTITY', plain('RNS_NATIVE_TRANSPORT_UNAVAILABLE')],
  ])('answers %s at once', (action, expected) => {
    const sent = answerRequestsAfter(SECOND);
    const replies = askFromApp({ action });

    // Synchronously: no timer, no trip to GO's request handlers.
    expect(replies).toEqual([expected]);
    expect(sent).not.toHaveBeenCalled();
  });

  it('covers the 19 actions', () => {
    expect(new Set(UNAVAILABLE_QAPP_ACTIONS).size).toBe(19);
  });

  it('leaves anything else unanswered, as before', () => {
    const replies = askFromApp({ action: 'SOMETHING_NEW' });
    expect(replies).toEqual([]);
  });
});
