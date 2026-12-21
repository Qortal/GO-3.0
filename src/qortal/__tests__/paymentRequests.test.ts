import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';

// ── Module mocks (hoisted before any import) ────────────────────────────────
// Same factories as the other get.ts tests (see ./common.ts), plus
// resolveRecipient, the real Base58 and SHA-256 for the address checks, and
// an i18n stub that keeps the parameters so the dialog text can be checked.
// The tests of names with invisible characters use the real resolveRecipient
// from background.ts.

// src/test/setup.ts stubs asmcrypto out.
vi.mock('asmcrypto.js/asmcrypto.all.js', async (importOriginal) =>
  importOriginal()
);
vi.mock('../qortal-requests', async () =>
  (await import('./common')).qortalRequestsFactory()
);
vi.mock('../../background/background', async () => ({
  ...(await import('./common')).backgroundFactory(),
  ensureAltcoinKeyPair: vi.fn(),
  resolveRecipient: vi.fn(),
}));
vi.mock('../../encryption/encryption', async () =>
  (await import('./common')).encryptionFactory()
);
vi.mock('../../components/Chat/AdminSpaceInner', async () =>
  (await import('./common')).adminSpaceFactory()
);
vi.mock('../../components/Chat/MessageDisplay', async () =>
  (await import('./common')).messageDisplayFactory()
);
vi.mock('../../components/Group/groupApi', async () =>
  (await import('./common')).groupApiFactory()
);
vi.mock('../../components/Group/groupDataPublishes', async () =>
  (await import('./common')).groupDataPublishesFactory()
);
vi.mock('../../components/Group/groupValidation', async () =>
  (await import('./common')).groupValidationFactory()
);
vi.mock('../../qdn/encryption/group-encryption', async () =>
  (await import('./common')).groupEncryptionFactory()
);
vi.mock('../../qdn/publish/publish', async () =>
  (await import('./common')).publishFactory()
);
vi.mock('../../transactions/TradeBotCreateRequest', async () =>
  (await import('./common')).tradeBotCreateFactory()
);
vi.mock('../../transactions/TradeBotDeleteRequest', async () =>
  (await import('./common')).tradeBotDeleteFactory()
);
vi.mock('../../transactions/signTradeBotTransaction', async () =>
  (await import('./common')).signTradeBotFactory()
);
vi.mock('../../transactions/transactions', async () =>
  (await import('./common')).transactionsFactory()
);
vi.mock('../../utils/events', async () =>
  (await import('./common')).eventsFactory()
);
vi.mock('../../utils/fileReading/index', async () =>
  (await import('./common')).fileReadingFactory()
);
vi.mock('../../utils/memeTypes', async () =>
  (await import('./common')).mimeTypesFactory()
);
vi.mock('../../utils/queue/queue', async () =>
  (await import('./common')).queueFactory()
);
// utils/utils is the real one: publicKeyToAddress builds the test addresses
// with it.
vi.mock('short-unique-id', async () =>
  (await import('./common')).shortUidFactory()
);
vi.mock('../../utils/decode', async () =>
  (await import('./common')).decodeFactory()
);
const i18nStub = vi.hoisted(() => ({
  default: {
    t: (key: string, options?: Record<string, unknown>) => {
      const params = { ...(options || {}) };
      delete params.postProcess;
      return Object.keys(params).length
        ? `${key} ${JSON.stringify(params)}`
        : key;
    },
  },
}));
vi.mock('i18next', () => i18nStub);
// GO's i18n setup, which the real background.ts loads, is left out.
vi.mock('../../i18n/i18n', () => i18nStub);
vi.mock('aes-js', async () => (await import('./common')).aesFactory());
vi.mock('../../hooks/useQortalMessageListener', async () =>
  (await import('./common')).messageListenerFactory()
);
// The real background.ts is loaded below without its worker and its handlers
// for GO's own messages.
vi.mock('../../background/background-cases', () => ({}));
vi.mock('../../chatComputePow.worker.js?worker', () => ({
  default: class {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    postMessage() {}
  },
}));

// ── Imports (after mocks) ────────────────────────────────────────────────────

import {
  deployAt,
  multiPaymentWithPrivateData,
  payAppFeeAfterPublish,
  publishMultipleQDNResources,
  publishQDNResource,
  sendCoin,
  transferAssetRequest,
} from '../get';
import { hasSessionPermission, isRunningGateway } from '../qortal-requests';
import {
  createEndpoint,
  getAssetBalanceInfo,
  getAssetInfo,
  getBalanceInfo,
  getFee,
  getKeyPair,
  getPublicKey,
  getSaveWallet,
  resolveRecipient,
  sendCoin as sendCoinFunc,
  sendQortFee,
  transferAsset,
} from '../../background/background';
import { getAllUserNames, getNameInfo } from '../../encryption/encryption';
import {
  encryptDataGroup,
  objectToBase64,
} from '../../qdn/encryption/group-encryption';
import { publishData } from '../../qdn/publish/publish';
import { isValidBase64WithDecode } from '../../utils/decode';
import { executeEvent } from '../../utils/events';
import { serializeQortalRequestError } from '../qortal-request-errors';
import { checkValueTransferFee } from '../../transactions/paymentSafety';
import enAuth from '../../i18n/locales/en/auth.json';
import enCore from '../../i18n/locales/en/core.json';
import enQuestion from '../../i18n/locales/en/question.json';
import { capitalizeFirstChar } from '../../i18n/processors';
import { NodeTxRefusedError } from '../../transactions/nodeTxCheck';
import { Sha256 } from 'asmcrypto.js';
import Base58Untyped from '../../encryption/Base58';
import publicKeyToAddressUntyped from '../../utils/generateWallet/publicKeyToAddress';
import { createTransaction } from '../../transactions/transactions';

// ── Fixtures and helpers ─────────────────────────────────────────────────────

/* eslint-disable @typescript-eslint/no-explicit-any */
const Base58 = Base58Untyped as any;
const publicKeyToAddress = publicKeyToAddressUntyped as any;
/* eslint-enable @typescript-eslint/no-explicit-any */

/** A real account address ("Q…"), so GO's address checks accept it. */
function address(fill: number): string {
  return String(publicKeyToAddress(new Uint8Array(32).fill(fill)));
}

/** An AT (smart contract) address: version 23, so it starts with "A". */
function atAddress(fill: number): string {
  const body = new Uint8Array(21).fill(fill);
  body[0] = 23;
  const first = new Sha256().process(body).finish().result;
  const checksum = new Sha256().process(first).finish().result.slice(0, 4);
  const bytes = new Uint8Array(25);
  bytes.set(body);
  bytes.set(checksum, 21);
  return Base58.encode(bytes) as string;
}

// Alice and Bob are the registered names of ALICE and BOB; MALLORY owns the
// names with invisible characters.
const ALICE = address(31);
const BOB = address(32);
const MALLORY = address(34);
const CROWDFUND = atAddress(7);
const FEE = '0.01000000';
const OPENED_APP = { name: 'Q-Wallets', service: 'APP', tabId: 'tab-1' };

type Background = typeof import('../../background/background');
/** The real resolveRecipient; the module mock above stands in for it. */
let realResolveRecipient: Background['resolveRecipient'];

beforeAll(async () => {
  realResolveRecipient = (
    await vi.importActual<Background>('../../background/background')
  ).resolveRecipient;
});

/**
 * Answers every permission prompt and records its payload. `answer` is the
 * dialog's result, or just whether it was accepted.
 */
function answerPrompts(answer: boolean | Record<string, unknown>) {
  const result = typeof answer === 'boolean' ? { accepted: answer } : answer;
  const payloads: Record<string, any>[] = [];
  const listener = (event: MessageEvent) => {
    if (event.data?.action !== 'QORTAL_REQUEST_PERMISSION') return;
    payloads.push(event.data.payload);
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          action: 'QORTAL_REQUEST_PERMISSION_RESPONSE',
          requestId: event.data.requestId,
          result,
        },
        origin: window.location.origin,
        source: window,
      })
    );
  };
  window.addEventListener('message', listener);
  onTestFinished(() => window.removeEventListener('message', listener));
  return payloads;
}

function stubBalance(balance: unknown) {
  const fetchMock = vi.fn(async () => ({
    ok: true,
    json: async () => balance,
    text: async () => String(balance),
    clone: () => ({
      json: async () => balance,
      text: async () => String(balance),
    }),
  }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/**
 * A node that answers a balance of 100 QORT, and gives `owner` as the owner
 * of any name looked up with /names/<name>.
 */
function stubNodeWithNamesOf(owner: string) {
  const fetchMock = vi.fn(async (url: string) => {
    const path = String(url);
    const body = path.includes('/names/')
      ? { name: decodeURIComponent(path.split('/names/')[1]), owner }
      : 100;
    const json = async () => body;
    const text = async () => JSON.stringify(body);
    return { ok: true, status: 200, json, text, clone: () => ({ json, text }) };
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const nameLookups = (fetchMock: ReturnType<typeof stubNodeWithNamesOf>) =>
  fetchMock.mock.calls
    .map(([url]) => String(url))
    .filter((url) => url.includes('/names/'));

/** Real i18next with the English strings, for this test only. */
async function useEnglish() {
  const { default: realI18next } =
    await vi.importActual<typeof import('i18next')>('i18next');
  const instance = realI18next
    .createInstance()
    .use({ ...capitalizeFirstChar, type: 'postProcessor' as const });
  await instance.init({
    lng: 'en',
    fallbackLng: 'en',
    ns: ['auth', 'core', 'question'],
    defaultNS: 'core',
    resources: {
      en: { auth: enAuth, core: enCore, question: enQuestion },
    },
    interpolation: { escapeValue: false },
  });
  const stubT = i18nStub.default.t;
  i18nStub.default.t = instance.t.bind(instance) as unknown as typeof stubT;
  onTestFinished(() => {
    i18nStub.default.t = stubT;
  });
}

/**
 * Runs `request` with fake timers, so its waits (the retries of a publish)
 * pass at once. Resolves to its result, or to the error it threw.
 */
async function withFakeTimers<T>(request: () => Promise<T>) {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const outcome = request().then(
    (value) => value,
    (error: Error) => error
  );
  await vi.runAllTimersAsync();
  return outcome;
}

beforeEach(() => {
  vi.mocked(isRunningGateway).mockResolvedValue(false);
  vi.mocked(createEndpoint).mockImplementation(
    async (path: string) => `http://127.0.0.1:12391${path}`
  );
  vi.mocked(getSaveWallet).mockResolvedValue({ address0: 'QmyAddress' });
  vi.mocked(getKeyPair).mockResolvedValue({
    privateKey: 'PRIV',
    publicKey: 'PUB',
  });
  vi.mocked(sendQortFee).mockResolvedValue(FEE);
  vi.mocked(getFee).mockResolvedValue({ timestamp: 1, fee: FEE });
  vi.mocked(getBalanceInfo).mockResolvedValue(100);
  vi.mocked(getAssetBalanceInfo).mockResolvedValue(100);
  vi.mocked(getAssetInfo).mockResolvedValue({ name: 'TESTASSET' });
  vi.mocked(resolveRecipient).mockImplementation(async (value: unknown) =>
    value === 'alice'
      ? { address: ALICE, name: 'Alice' }
      : value === 'bob'
        ? { address: BOB, name: 'Bob' }
        : { address: String(value), name: '' }
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

// ── SEND_COIN (QORT) ─────────────────────────────────────────────────────────

describe('SEND_COIN QORT (GO-19, GO-20)', () => {
  it('shows name, full address and the normalised amount, and pays that address with the shown fee', async () => {
    stubBalance(100);
    const payloads = answerPrompts(true);
    vi.mocked(sendCoinFunc).mockResolvedValue({
      res: { success: true, outcome: 'sent', data: { signature: 'SIG' } },
      validApi: null,
    });

    await expect(
      sendCoin({ coin: 'QORT', amount: '1.50', recipient: 'alice' }, false)
    ).resolves.toEqual({ signature: 'SIG' });

    expect(resolveRecipient).toHaveBeenCalledWith('alice');
    expect(payloads).toHaveLength(1);
    expect(payloads[0].text2).toContain('Alice');
    expect(payloads[0].text2).toContain(ALICE);
    expect(payloads[0].highlightedText).toBe('1.5 QORT');
    expect(payloads[0].fee).toBe(FEE);
    expect(sendCoinFunc).toHaveBeenCalledWith(
      { amount: 1.5, password: null, receiver: ALICE, approvedFee: FEE },
      true
    );
  });

  it.each(['1e3', '0x10', 'Infinity', '-1', '1.123456789'])(
    'refuses the amount %j before asking',
    async (amount) => {
      stubBalance(100);
      const payloads = answerPrompts(true);
      await expect(
        sendCoin({ coin: 'QORT', amount, recipient: 'alice' }, false)
      ).rejects.toThrow('core:message.error.invalid_amount');
      expect(payloads).toHaveLength(0);
      expect(sendCoinFunc).not.toHaveBeenCalled();
    }
  );

  // background.ts sendCoin reports `sent` only when the node's answer
  // carries the payment's signature.
  it("rejects with the node's reason when it refuses the payment", async () => {
    stubBalance(100);
    answerPrompts(true);
    vi.mocked(sendCoinFunc).mockResolvedValue({
      res: {
        success: false,
        outcome: 'refused',
        data: {
          error: 312,
          message: 'transaction invalid: insufficient balance (NO_BALANCE)',
        },
      },
      validApi: null,
    });
    const error = await sendCoin(
      { coin: 'QORT', amount: '1', recipient: ALICE },
      false
    ).catch((rejected) => rejected);
    expect(error).toBeInstanceOf(Error);
    expect(serializeQortalRequestError(error)).toEqual({
      error: 'transaction invalid: insufficient balance (NO_BALANCE)',
      message: 'transaction invalid: insufficient balance (NO_BALANCE)',
    });
  });

  it('rejects with PAYMENT_OUTCOME_UNKNOWN when the answer does not say whether the payment went through', async () => {
    stubBalance(100);
    answerPrompts(true);
    vi.mocked(sendCoinFunc).mockResolvedValue({
      res: {
        success: false,
        outcome: 'unknown',
        data: '<html><body><h1>502 Bad Gateway</h1></body></html>',
      },
      validApi: null,
    });
    const error = await sendCoin(
      { coin: 'QORT', amount: '1', recipient: ALICE },
      false
    ).catch((rejected) => rejected);
    expect(error).toBeInstanceOf(Error);
    // What the Q-App gets back (qortal-requests.ts serializes it).
    expect(serializeQortalRequestError(error)).toEqual({
      error: 'PAYMENT_OUTCOME_UNKNOWN',
      code: 'PAYMENT_OUTCOME_UNKNOWN',
      message: 'question:message.error.payment_outcome_unknown',
    });
    expect(sendCoinFunc).toHaveBeenCalledTimes(1);
  });

  it('accepts a send that spends the balance exactly, plus its fee (A15)', async () => {
    // 0.28 + 0.01 fee against exactly 0.29 QORT. The old check scaled the
    // balance through toFixed(0) but left `Number(amount) * 1e8` unrounded, so
    // the sum came out one float ulp over the balance and the send was refused
    // as insufficient.
    stubBalance('0.29000000');
    vi.mocked(sendCoinFunc).mockResolvedValue({
      res: { success: true, outcome: 'sent', data: { signature: 'SIG' } },
      validApi: null,
    });
    const payloads = answerPrompts(true);

    await sendCoin({ coin: 'QORT', amount: '0.28', recipient: ALICE }, false);

    expect(payloads).toHaveLength(1);
    expect(sendCoinFunc).toHaveBeenCalledTimes(1);
  });

  it('still refuses a send one unit past the balance (A15)', async () => {
    stubBalance('0.29000000');
    const payloads = answerPrompts(true);

    await expect(
      sendCoin({ coin: 'QORT', amount: '0.28000001', recipient: ALICE }, false)
    ).rejects.toThrow('question:message.error.insufficient_funds');

    expect(payloads).toHaveLength(0);
    expect(sendCoinFunc).not.toHaveBeenCalled();
  });

  it('refuses a node fee above the ceiling before asking (A15)', async () => {
    stubBalance(100);
    vi.mocked(sendQortFee).mockResolvedValue('3.00000000');
    const payloads = answerPrompts(true);

    await expect(
      sendCoin({ coin: 'QORT', amount: '1', recipient: ALICE }, false)
    ).rejects.toThrow('question:message.error.fee_above_limit');

    expect(payloads).toHaveLength(0);
    expect(sendCoinFunc).not.toHaveBeenCalled();
  });

  it('resolves the name before asking, so an unknown name never reaches a dialog', async () => {
    stubBalance(100);
    const payloads = answerPrompts(true);
    vi.mocked(resolveRecipient).mockRejectedValueOnce(
      new Error('name does not exist')
    );
    await expect(
      sendCoin({ coin: 'QORT', amount: 1, recipient: 'nobody' }, false)
    ).rejects.toThrow('name does not exist');
    expect(payloads).toHaveLength(0);
    expect(sendCoinFunc).not.toHaveBeenCalled();
  });
});

// ── SEND_COIN (foreign coins) ────────────────────────────────────────────────

describe('SEND_COIN foreign coins (GO-20)', () => {
  it.each(['BTC', 'LTC', 'DOGE', 'DGB', 'RVN', 'ARRR'])(
    '%s refuses amounts that are not plain decimals before asking',
    async (coin) => {
      const payloads = answerPrompts(true);
      for (const amount of ['0x10', '1e3', 'Infinity', '-1', '1.123456789']) {
        await expect(
          sendCoin({ coin, amount, recipient: 'some-address' }, false)
        ).rejects.toThrow('core:message.error.invalid_amount');
      }
      expect(payloads).toHaveLength(0);
    }
  );

  it.each([0.0000001, '0.0000001', ' 0.00000010 '])(
    'shows %j ARRR as a plain decimal, not "1e-7"',
    async (amount) => {
      const payloads = answerPrompts(false);
      await expect(
        sendCoin({ coin: 'ARRR', amount, recipient: 'zs1recipient' }, false)
      ).rejects.toThrow('question:message.generic.user_declined_request');
      expect(payloads).toHaveLength(1);
      expect(payloads[0].highlightedText).toBe('0.0000001 ARRR');
    }
  );
});

// ── App fee after a publish ──────────────────────────────────────────────────

describe('payAppFeeAfterPublish', () => {
  const payment = { amount: 1, receiver: 'appdev', approvedFee: FEE };

  it('pays the approved fee and says nothing when it goes through', async () => {
    vi.mocked(sendCoinFunc).mockResolvedValue({
      res: { success: true, outcome: 'sent', data: {} },
      validApi: null,
    });
    await expect(payAppFeeAfterPublish(payment)).resolves.toBeUndefined();
    expect(sendCoinFunc).toHaveBeenCalledWith(payment, true);
    expect(executeEvent).not.toHaveBeenCalled();
  });

  it("tells the user the node's reason when it refuses the fee payment", async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    onTestFinished(() => warn.mockRestore());
    vi.mocked(sendCoinFunc).mockResolvedValue({
      res: {
        success: false,
        outcome: 'refused',
        data: { error: 312, message: 'NO_BALANCE' },
      },
      validApi: null,
    });
    await expect(payAppFeeAfterPublish(payment)).resolves.toBeUndefined();
    expect(executeEvent).toHaveBeenCalledTimes(1);
    expect(executeEvent).toHaveBeenCalledWith(
      'openGlobalSnackBar',
      expect.objectContaining({
        type: 'error',
        message:
          'question:message.error.app_fee_not_sent {"error":"NO_BALANCE"}',
      })
    );
  });

  it('tells the user to check their transactions when the answer does not say whether the fee was paid', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    onTestFinished(() => warn.mockRestore());
    vi.mocked(sendCoinFunc).mockResolvedValue({
      res: {
        success: false,
        outcome: 'unknown',
        data: '<html><body><h1>502 Bad Gateway</h1></body></html>',
      },
      validApi: null,
    });
    await expect(payAppFeeAfterPublish(payment)).resolves.toBeUndefined();
    expect(sendCoinFunc).toHaveBeenCalledTimes(1);
    expect(executeEvent).toHaveBeenCalledTimes(1);
    expect(executeEvent).toHaveBeenCalledWith(
      'openGlobalSnackBar',
      expect.objectContaining({
        type: 'warning',
        message: 'question:message.error.app_fee_outcome_unknown',
      })
    );
  });

  it('tells the user when the fee payment is refused, without throwing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    onTestFinished(() => warn.mockRestore());
    vi.mocked(sendCoinFunc).mockRejectedValue(new Error('fee above approved'));
    await expect(payAppFeeAfterPublish(payment)).resolves.toBeUndefined();
    expect(executeEvent).toHaveBeenCalledWith(
      'openGlobalSnackBar',
      expect.objectContaining({
        type: 'error',
        message:
          'question:message.error.app_fee_not_sent {"error":"fee above approved"}',
      })
    );
  });
});

// ── TRANSFER_ASSET ───────────────────────────────────────────────────────────

describe('TRANSFER_ASSET (GO-19, GO-20)', () => {
  it('shows asset, recipient and the normalised amount, and transfers to that address with the shown fee', async () => {
    const payloads = answerPrompts(true);
    vi.mocked(transferAsset).mockResolvedValue({ signature: 'SIG' });

    await expect(
      transferAssetRequest(
        { amount: '2.50', assetId: '5', recipient: 'alice' },
        false
      )
    ).resolves.toEqual({ signature: 'SIG' });

    expect(payloads).toHaveLength(1);
    expect(payloads[0].text2).toContain('TESTASSET');
    expect(payloads[0].text2).toContain('"id":"5"');
    expect(payloads[0].text3).toContain('Alice');
    expect(payloads[0].text3).toContain(ALICE);
    expect(payloads[0].highlightedText).toContain('"quantity":"2.5"');
    expect(transferAsset).toHaveBeenCalledWith({
      amount: 2.5,
      recipient: ALICE,
      assetId: 5,
      approvedFee: FEE,
    });
  });

  it.each([
    [{ amount: '0x10', assetId: 0, recipient: 'alice' }, 'invalid_amount'],
    [{ amount: '1e3', assetId: 0, recipient: 'alice' }, 'invalid_amount'],
    [{ amount: 1, assetId: 'abc', recipient: 'alice' }, 'invalid_asset_id'],
    [{ amount: 1, assetId: 1.5, recipient: 'alice' }, 'invalid_asset_id'],
    [{ amount: 1, assetId: -1, recipient: 'alice' }, 'invalid_asset_id'],
    [{ amount: 1, assetId: '1e3', recipient: 'alice' }, 'invalid_asset_id'],
  ])(
    'refuses %j before asking, and asks the node nothing',
    async (data, reason) => {
      const payloads = answerPrompts(true);
      await expect(transferAssetRequest(data, false)).rejects.toThrow(
        reason === 'invalid_amount'
          ? 'core:message.error.invalid_amount'
          : 'question:message.error.invalid_asset_id'
      );
      expect(payloads).toHaveLength(0);
      expect(getFee).not.toHaveBeenCalled();
      expect(getAssetBalanceInfo).not.toHaveBeenCalled();
      expect(transferAsset).not.toHaveBeenCalled();
    }
  );

  it('refuses a node fee above the ceiling before asking', async () => {
    const payloads = answerPrompts(true);
    vi.mocked(getFee).mockResolvedValue({ timestamp: 1, fee: '3.00000000' });
    await expect(
      transferAssetRequest({ amount: 1, assetId: 0, recipient: 'alice' }, false)
    ).rejects.toThrow('question:message.error.fee_above_limit');
    expect(payloads).toHaveLength(0);
    expect(transferAsset).not.toHaveBeenCalled();
  });
});

// ── MULTI_ASSET_PAYMENT_WITH_PRIVATE_DATA ───────────────────────────────────

// ── DEPLOY_AT ────────────────────────────────────────────────────────────────

describe('DEPLOY_AT amount (A15)', () => {
  const request = {
    name: 'at',
    description: 'd',
    tags: 't',
    creationBytes: 'BYTES',
    assetId: 0,
    type: 'CODE',
  };

  it.each(['1e3', '0x10', 'Infinity', '-1'])(
    'refuses the amount %j before showing it',
    async (amount) => {
      // The dialog renders `amount` verbatim, while DeployAtTransaction does
      // Math.round(rAmount * 1e8): '1e3' read as "1e3 QORT" in the box the
      // user ticks, then funded the AT with 1000 QORT.
      const payloads = answerPrompts(false);

      await expect(
        deployAt({ ...request, amount }, false, OPENED_APP)
      ).rejects.toThrow('core:message.error.invalid_amount');

      expect(payloads).toHaveLength(0);
    }
  );

  it('shows the normalised amount the AT is funded with', async () => {
    const payloads = answerPrompts(false);

    await expect(
      deployAt({ ...request, amount: '2.50' }, false, OPENED_APP)
    ).rejects.toThrow();

    expect(payloads).toHaveLength(1);
    expect(payloads[0].highlightedText).toBe(
      'core:message.generic.amount_qort {"amount":"2.5"}'
    );
    // QORT, asked of no node.
    expect(payloads[0].text4).toBeUndefined();
    expect(getAssetInfo).not.toHaveBeenCalled();
  });

  it.each([
    ['0.0000001', '0.0000001'],
    [0.0000001, '0.0000001'],
    [0.00000005, '0.00000005'],
    ['0.10000000', '0.1'],
    [0, '0'],
  ])(
    'shows the amount %j as %s, never in exponent form',
    async (amount, shown) => {
      const payloads = answerPrompts(false);

      await expect(
        deployAt({ ...request, amount }, false, OPENED_APP)
      ).rejects.toThrow();

      expect(payloads[0].highlightedText).toBe(
        `core:message.generic.amount_qort {"amount":"${shown}"}`
      );
    }
  );

  it("shows another asset's name and ID with the amount, never QORT", async () => {
    vi.mocked(getAssetInfo).mockResolvedValue({ name: 'TESTASSET' });
    const payloads = answerPrompts(false);

    await expect(
      deployAt({ ...request, assetId: 1, amount: '5' }, false, OPENED_APP)
    ).rejects.toThrow();

    expect(getAssetInfo).toHaveBeenCalledWith(1);
    expect(payloads[0].highlightedText).toBe(
      'question:amount_qty {"quantity":"5"}'
    );
    expect(payloads[0].text4).toBe(
      'question:asset_name_id {"asset":"TESTASSET","id":"1"}'
    );
    expect(JSON.stringify(payloads[0])).not.toContain('amount_qort');
  });

  it("shows another asset's ID alone when the node gives no name for it", async () => {
    vi.mocked(getAssetInfo).mockRejectedValue(new Error('offline'));
    const payloads = answerPrompts(false);

    await expect(
      deployAt({ ...request, assetId: '7', amount: '5' }, false, OPENED_APP)
    ).rejects.toThrow();

    expect(payloads[0].highlightedText).toBe(
      'question:amount_qty {"quantity":"5"}'
    );
    expect(payloads[0].text4).toBe('question:asset_id {"id":"7"}');
  });

  it.each(['abc', '1.5', -1, 2 ** 53])(
    'refuses the asset ID %j, which the transaction would write as another asset',
    async (assetId) => {
      const payloads = answerPrompts(false);

      await expect(
        deployAt({ ...request, assetId, amount: '5' }, false, OPENED_APP)
      ).rejects.toThrow('question:message.error.invalid_asset_id');

      expect(payloads).toHaveLength(0);
    }
  );

  it('funds the AT with the number the dialog shows', async () => {
    answerPrompts(true);
    // Valid Base58, so the keys decode and the transaction is built.
    vi.mocked(getKeyPair).mockResolvedValue({
      privateKey: '2',
      publicKey: '3',
    });

    // The mocked builder returns nothing, so the request fails after it.
    await expect(
      deployAt({ ...request, amount: '0.0000001' }, false, OPENED_APP)
    ).rejects.toThrow();

    expect(createTransaction).toHaveBeenCalledWith(
      16,
      expect.anything(),
      expect.objectContaining({ rAmount: 0.0000001 })
    );
  });
});

// ── App fee with a publish grant ─────────────────────────────────────────────

describe('app fee under a publish grant (A15)', () => {
  const publishes: [string, (extra: Record<string, unknown>) => unknown][] = [
    [
      'PUBLISH_QDN_RESOURCE',
      (extra) =>
        publishQDNResource(
          {
            service: 'DOCUMENT',
            identifier: 'notes',
            data64: 'QQ==',
            name: 'myname',
            ...extra,
          },
          null,
          false,
          OPENED_APP
        ),
    ],
    [
      'PUBLISH_MULTIPLE_QDN_RESOURCES',
      (extra) =>
        publishMultipleQDNResources(
          {
            resources: [
              { service: 'DOCUMENT', identifier: 'notes', data64: 'QQ==' },
            ],
            ...extra,
          },
          null,
          false,
          OPENED_APP
        ),
    ],
  ];

  beforeEach(() => {
    vi.mocked(getNameInfo).mockResolvedValue('myname');
    vi.mocked(getAllUserNames).mockResolvedValue(['myname']);
    vi.mocked(publishData).mockResolvedValue({ signature: 'PUBLISH_SIG' });
    vi.mocked(sendCoinFunc).mockResolvedValue({
      res: { success: true, outcome: 'sent', data: {} },
      validApi: null,
    });
    vi.mocked(hasSessionPermission).mockReturnValue(true);
  });

  afterEach(() => {
    vi.mocked(hasSessionPermission).mockReset();
  });

  it.each(publishes)(
    '%s still shows the app fee when the tab holds the publish grant, and pays it',
    async (_kind, publish) => {
      // A session grant covers the publish, not the app fee: a separate amount
      // of QORT leaving the wallet. Skipping the dialog on a grant meant the
      // fee was never shown and `checkbox1` stayed false, so the app was never
      // paid either.
      const payloads = answerPrompts({ accepted: true, checkbox1: true });

      await publish({ appFee: '1.50', appFeeRecipient: ALICE });

      expect(payloads).toHaveLength(1);
      expect(payloads[0].appFee).toBe('1.51');
      expect(payloads[0].confirmCheckbox).toBe(true);
      expect(publishData).toHaveBeenCalledTimes(1);
      expect(sendCoinFunc).toHaveBeenCalledTimes(1);
      expect(sendCoinFunc).toHaveBeenCalledWith(
        expect.objectContaining({ amount: 1.5, receiver: ALICE }),
        true
      );
    }
  );

  it.each(publishes)(
    '%s publishes nothing when the app-fee dialog is declined under a grant',
    async (_kind, publish) => {
      const payloads = answerPrompts(false);

      await expect(
        publish({ appFee: '1.50', appFeeRecipient: ALICE })
      ).rejects.toThrow('question:message.generic.user_declined_request');

      expect(payloads).toHaveLength(1);
      expect(publishData).not.toHaveBeenCalled();
      expect(sendCoinFunc).not.toHaveBeenCalled();
    }
  );

  it.each(publishes)(
    '%s still skips the dialog on a grant when there is no app fee',
    async (_kind, publish) => {
      const payloads = answerPrompts(true);

      await publish({});

      expect(payloads).toHaveLength(0);
      expect(publishData).toHaveBeenCalledTimes(1);
      expect(sendCoinFunc).not.toHaveBeenCalled();
    }
  );
});

describe('app fee in a publish request (GO-19)', () => {
  // The publish requests that carry an app fee, each publishing one resource
  // as myname, and what each returns when it goes through.
  type Publish = (fee: {
    appFee?: unknown;
    appFeeRecipient?: unknown;
  }) => Promise<unknown>;
  const publishes: [string, Publish, unknown][] = [
    [
      'PUBLISH_QDN_RESOURCE',
      (fee) =>
        publishQDNResource(
          {
            service: 'DOCUMENT',
            identifier: 'notes',
            name: 'myname',
            data64: 'QQ==',
            ...fee,
          },
          null,
          false,
          OPENED_APP
        ),
      { signature: 'PUBLISH_SIG' },
    ],
    [
      'PUBLISH_MULTIPLE_QDN_RESOURCES',
      (fee) =>
        publishMultipleQDNResources(
          {
            resources: [
              { service: 'DOCUMENT', identifier: 'notes', data64: 'QQ==' },
            ],
            ...fee,
          },
          null,
          false,
          OPENED_APP
        ),
      [{ signature: 'PUBLISH_SIG' }],
    ],
  ];
  // GO reads app fees as it reads every amount: plain decimals with at most
  // 8 places, so '0.000000001' is refused, not rounded to no app fee.
  const malformedAppFees = publishes.flatMap(([kind, publish]) =>
    ['0x10', '1e3', 'Infinity', '-1', '1,5', '0.000000001'].map(
      (appFee): [string, string, Publish] => [kind, appFee, publish]
    )
  );
  // A zero app fee, or one without a recipient, is no app fee.
  const noAppFees = publishes.flatMap(([kind, publish]) =>
    [
      { appFee: 0, appFeeRecipient: 'alice' },
      { appFee: '0', appFeeRecipient: 'alice' },
      { appFee: '0.00', appFeeRecipient: 'alice' },
      { appFee: '', appFeeRecipient: 'alice' },
      { appFee: '1.5', appFeeRecipient: undefined },
    ].map((fee): [string, Parameters<Publish>[0], Publish] => [
      kind,
      fee,
      publish,
    ])
  );

  beforeEach(() => {
    vi.mocked(getNameInfo).mockResolvedValue('myname');
    vi.mocked(getAllUserNames).mockResolvedValue(['myname']);
    vi.mocked(publishData).mockResolvedValue({ signature: 'PUBLISH_SIG' });
    vi.mocked(sendCoinFunc).mockResolvedValue({
      res: { success: true, outcome: 'sent', data: {} },
      validApi: null,
    });
    vi.mocked(hasSessionPermission).mockReturnValue(false);
  });

  afterEach(() => {
    vi.mocked(hasSessionPermission).mockReset();
  });

  it.each(publishes)(
    '%s names who gets the app fee, then pays that address the amount shown with the fee it checked',
    async (_kind, publish, published) => {
      const payloads = answerPrompts({ accepted: true, checkbox1: true });

      await expect(
        publish({ appFee: '1.50', appFeeRecipient: 'alice' })
      ).resolves.toEqual(published);

      expect(resolveRecipient).toHaveBeenCalledWith('alice');
      expect(payloads).toHaveLength(1);
      expect(payloads[0].appFee).toBe('1.51');
      expect(payloads[0].checkbox1).toEqual({
        value: true,
        label: `question:accept_app_fee_to ${JSON.stringify({
          recipient: `question:recipient_name_address ${JSON.stringify({
            name: 'Alice',
            address: ALICE,
          })}`,
        })}`,
      });
      expect(payloads[0].confirmCheckbox).toBe(true);
      expect(sendCoinFunc).toHaveBeenCalledTimes(1);
      expect(sendCoinFunc).toHaveBeenCalledWith(
        { amount: 1.5, receiver: ALICE, approvedFee: FEE },
        true
      );
    }
  );

  it('names who gets the app fee in English', async () => {
    await useEnglish();
    const payloads = answerPrompts({ accepted: true, checkbox1: true });

    await publishes[0][1]({ appFee: '1.50', appFeeRecipient: 'alice' });

    expect(payloads[0].checkbox1.label).toBe(
      `Accept app fee, paid to Alice (${ALICE})`
    );
  });

  it.each(publishes)(
    '%s names an app fee recipient given as an address by that address',
    async (_kind, publish) => {
      const payloads = answerPrompts({ accepted: true, checkbox1: true });

      await publish({ appFee: 2, appFeeRecipient: BOB });

      expect(payloads[0].appFee).toBe('2.01');
      expect(payloads[0].checkbox1.label).toBe(
        `question:accept_app_fee_to ${JSON.stringify({ recipient: BOB })}`
      );
      expect(sendCoinFunc).toHaveBeenCalledWith(
        { amount: 2, receiver: BOB, approvedFee: FEE },
        true
      );
    }
  );

  it.each(malformedAppFees)(
    '%s refuses the app fee %j before asking',
    async (_kind, appFee, publish) => {
      const payloads = answerPrompts({ accepted: true, checkbox1: true });
      await expect(
        publish({ appFee, appFeeRecipient: 'alice' })
      ).rejects.toThrow('core:message.error.invalid_amount');
      expect(payloads).toHaveLength(0);
      expect(publishData).not.toHaveBeenCalled();
      expect(sendCoinFunc).not.toHaveBeenCalled();
    }
  );

  it.each(noAppFees)(
    '%s publishes %j without an app fee',
    async (_kind, fee, publish) => {
      const payloads = answerPrompts({ accepted: true, checkbox1: true });
      await publish(fee);
      expect(payloads).toHaveLength(1);
      expect(payloads[0].appFee).toBeUndefined();
      expect(payloads[0].checkbox1).toBeUndefined();
      expect(payloads[0].confirmCheckbox).toBeUndefined();
      expect(publishData).toHaveBeenCalled();
      expect(resolveRecipient).not.toHaveBeenCalled();
      expect(sendCoinFunc).not.toHaveBeenCalled();
    }
  );

  it.each(publishes)(
    '%s publishes without paying the app fee when its box is unticked',
    async (_kind, publish) => {
      const payloads = answerPrompts({ accepted: true, checkbox1: false });
      await publish({ appFee: '1.5', appFeeRecipient: 'alice' });
      expect(payloads[0].appFee).toBe('1.51');
      expect(publishData).toHaveBeenCalledTimes(1);
      expect(sendCoinFunc).not.toHaveBeenCalled();
    }
  );

  it('PUBLISH_MULTIPLE_QDN_RESOURCES counts the app fee and its fee in the balance it needs', async () => {
    const payloads = answerPrompts({ accepted: true, checkbox1: true });
    // 0.01 to publish, 1.5 app fee and 0.01 to pay it: 1.52 needed.
    vi.mocked(getBalanceInfo).mockResolvedValue(1.51);
    await expect(
      publishes[1][1]({ appFee: '1.5', appFeeRecipient: 'alice' })
    ).rejects.toThrow('question:message.error.insufficient_balance_qort');
    expect(payloads).toHaveLength(0);
    expect(publishData).not.toHaveBeenCalled();
  });

  it.each(publishes)(
    '%s refuses an app fee recipient that does not resolve, before asking',
    async (_kind, publish) => {
      const payloads = answerPrompts({ accepted: true, checkbox1: true });
      vi.mocked(resolveRecipient).mockRejectedValue(
        new Error('auth:message.error.name_not_existing')
      );
      await expect(
        publish({ appFee: 1, appFeeRecipient: 'nobody' })
      ).rejects.toThrow('auth:message.error.name_not_existing');
      expect(payloads).toHaveLength(0);
      expect(publishData).not.toHaveBeenCalled();
      expect(sendCoinFunc).not.toHaveBeenCalled();
    }
  );

  it.each(publishes)(
    '%s refuses a PAYMENT fee above the ceiling before asking',
    async (_kind, publish) => {
      const payloads = answerPrompts({ accepted: true, checkbox1: true });
      vi.mocked(getFee).mockImplementation(async (type: string) => ({
        timestamp: 1,
        fee: type === 'PAYMENT' ? '5.00000000' : FEE,
      }));
      await expect(
        publish({ appFee: 1, appFeeRecipient: ALICE })
      ).rejects.toThrow('question:message.error.fee_above_limit');
      expect(payloads).toHaveLength(0);
      expect(publishData).not.toHaveBeenCalled();
      expect(sendCoinFunc).not.toHaveBeenCalled();
    }
  );
});

describe('MULTI_ASSET_PAYMENT_WITH_PRIVATE_DATA (N-24)', () => {
  const request = {
    assetId: 0,
    payments: [
      {
        recipient: 'alice',
        amount: 1,
        arbitraryTxs: [
          { service: 'DOCUMENT_PRIVATE', identifier: 'a', base64: 'QQ==' },
        ],
      },
      {
        recipient: 'bob',
        amount: '2.25',
        arbitraryTxs: [
          { service: 'DOCUMENT_PRIVATE', identifier: 'b', base64: 'Qg==' },
        ],
      },
    ],
  };

  beforeEach(() => {
    vi.mocked(getNameInfo).mockResolvedValue('myname');
    vi.mocked(isValidBase64WithDecode).mockReturnValue(true);
    vi.mocked(getPublicKey).mockResolvedValue('RECIPIENT_PUBLIC_KEY');
    vi.mocked(objectToBase64).mockResolvedValue('BASE64');
    vi.mocked(encryptDataGroup).mockReturnValue('ENCRYPTED');
    vi.mocked(publishData).mockResolvedValue({ signature: 'PUBLISH_SIG' });
  });

  it('shows each recipient as name and address with normalised amounts', async () => {
    const payloads = answerPrompts(true);
    vi.mocked(transferAsset)
      .mockResolvedValueOnce({ signature: 'PAY_1' })
      .mockResolvedValueOnce({ signature: 'PAY_2' });

    await expect(multiPaymentWithPrivateData(request, false)).resolves.toEqual([
      'PAY_1',
      'PUBLISH_SIG',
      'PAY_2',
      'PUBLISH_SIG',
    ]);

    const details = payloads[0].details;
    expect(details.payments).toHaveLength(2);
    expect(details.payments[0].recipientAddress).toContain('Alice');
    expect(details.payments[0].recipientAddress).toContain(ALICE);
    expect(details.payments[1].amount).toBe('2.25');
    expect(payloads[0].highlightedText).toContain('"amount":"3.25"');
    expect(transferAsset).toHaveBeenNthCalledWith(1, {
      amount: 1,
      assetId: 0,
      recipient: ALICE,
      approvedFee: FEE,
    });
    expect(transferAsset).toHaveBeenNthCalledWith(2, {
      amount: 2.25,
      assetId: 0,
      recipient: BOB,
      approvedFee: FEE,
    });
  });

  it('calls each transfer once, with no automatic re-signing, and reports a partial result', async () => {
    answerPrompts(true);
    vi.mocked(transferAsset)
      .mockResolvedValueOnce({ signature: 'PAY_1' })
      .mockRejectedValueOnce(new Error('node unreachable'));

    await expect(multiPaymentWithPrivateData(request, false)).rejects.toThrow(
      'question:message.error.payments_partially_sent {"sent":1,"total":2,"error":"node unreachable"}'
    );
    expect(transferAsset).toHaveBeenCalledTimes(2);
  });

  it('passes the first failure through when nothing was sent', async () => {
    answerPrompts(true);
    vi.mocked(transferAsset).mockRejectedValueOnce(new Error('NO_BALANCE'));

    await expect(multiPaymentWithPrivateData(request, false)).rejects.toThrow(
      'NO_BALANCE'
    );
    expect(transferAsset).toHaveBeenCalledTimes(1);
    expect(publishData).not.toHaveBeenCalled();
  });

  it('does not try a failed transfer again', async () => {
    answerPrompts(true);
    vi.mocked(transferAsset)
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue({ signature: 'PAY_1' });

    const outcome = await withFakeTimers(() =>
      multiPaymentWithPrivateData(request, false)
    );

    expect(outcome).toBeInstanceOf(Error);
    expect((outcome as Error).message).toBe('Failed to fetch');
    expect(transferAsset).toHaveBeenCalledTimes(1);
    expect(publishData).not.toHaveBeenCalled();
  });

  it('says how many payments went through when the private data of a sent payment fails', async () => {
    answerPrompts(true);
    // The private data is published with retries, each one logged.
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => quiet.mockRestore());
    vi.mocked(transferAsset).mockResolvedValue({ signature: 'PAY_1' });
    vi.mocked(publishData).mockRejectedValue(new Error('publish failed'));

    const outcome = await withFakeTimers(() =>
      multiPaymentWithPrivateData(request, false)
    );

    expect((outcome as Error).message).toBe(
      `question:message.error.payments_partially_sent ${JSON.stringify({
        sent: 1,
        total: 2,
        error: 'publish failed',
      })}`
    );
    expect(transferAsset).toHaveBeenCalledTimes(1);
  });

  // [what fails, the request, the publishes that go through before it]
  const lastPublishFails: [string, Record<string, unknown>, number][] = [
    ["the last payment's private data", request, 1],
    [
      'the data published without a payment',
      {
        ...request,
        additionalArbitraryTxsWithoutPayment: [
          { service: 'DOCUMENT_PRIVATE', identifier: 'all', base64: 'Qw==' },
        ],
      },
      2,
    ],
  ];

  it.each(lastPublishFails)(
    'says both payments went through when %s fails after them',
    async (_label, data, publishesBefore) => {
      answerPrompts(true);
      const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
      onTestFinished(() => quiet.mockRestore());
      vi.mocked(transferAsset)
        .mockResolvedValueOnce({ signature: 'PAY_1' })
        .mockResolvedValueOnce({ signature: 'PAY_2' });
      for (let i = 0; i < publishesBefore; i++) {
        vi.mocked(publishData).mockResolvedValueOnce({
          signature: 'PUBLISH_SIG',
        });
      }
      vi.mocked(publishData).mockRejectedValue(new Error('publish failed'));

      const outcome = await withFakeTimers(() =>
        multiPaymentWithPrivateData(data, false)
      );

      expect((outcome as Error).message).toBe(
        `question:message.error.payments_partially_sent ${JSON.stringify({
          sent: 2,
          total: 2,
          error: 'publish failed',
        })}`
      );
      expect(transferAsset).toHaveBeenCalledTimes(2);
    }
  );

  it('keeps the code of a refusal that comes after a payment went through', async () => {
    answerPrompts(true);
    vi.mocked(transferAsset).mockResolvedValue({ signature: 'PAY_1' });
    // A17: the node built another transaction than the one asked for.
    vi.mocked(publishData).mockRejectedValue(
      new NodeTxRefusedError('creator', 'node changed it')
    );

    const error = await multiPaymentWithPrivateData(request, false).then(
      () => null,
      (rejected: Error & { code?: string }) => rejected
    );

    expect(error?.message).toBe(
      `question:message.error.payments_partially_sent ${JSON.stringify({
        sent: 1,
        total: 2,
        error: 'node changed it',
      })}`
    );
    expect(error?.code).toBe('NODE_TX_REFUSED');
    expect(transferAsset).toHaveBeenCalledTimes(1);
    // Not published again: asking the same node again gets the same answer.
    expect(publishData).toHaveBeenCalledTimes(1);
  });

  it('says in English how many went through, then why the next step failed', async () => {
    await useEnglish();
    answerPrompts(true);
    // The second transfer's node fee rose after the dialog: the real
    // transferAsset refuses it with checkValueTransferFee before signing.
    vi.mocked(transferAsset)
      .mockResolvedValueOnce({ signature: 'PAY_1' })
      .mockImplementationOnce(async ({ approvedFee }) => {
        checkValueTransferFee('0.05000000', approvedFee);
        throw new Error('the higher fee was not refused');
      });

    const error = await multiPaymentWithPrivateData(request, false).then(
      () => null,
      (e: Error) => e
    );

    // GO's refusal ends with "Nothing was sent.", which is about the step
    // that failed, not about the payment that went through before it.
    expect(error?.message).toBe(
      '1 of 2 payments went through. Check your transactions before ' +
        'trying again. The next step failed: The node asked for a fee of ' +
        '0.05 QORT, more than the 0.01 QORT you approved. Nothing was sent.'
    );
    expect(transferAsset).toHaveBeenCalledTimes(2);
  });

  it('names an AT recipient as an invalid recipient, not a missing public key', async () => {
    // The private data is encrypted to the recipient's public key, and an AT
    // has none: the real getPublicKey refuses it with an untranslated
    // "Cannot fetch recipient's public key".
    const payloads = answerPrompts(true);
    vi.mocked(getPublicKey).mockImplementation(async (address: unknown) => {
      if (address !== ALICE) {
        throw new Error("Cannot fetch recipient's public key");
      }
      return 'RECIPIENT_PUBLIC_KEY';
    });

    await expect(
      multiPaymentWithPrivateData(
        {
          ...request,
          payments: [
            { ...request.payments[0], recipient: ALICE },
            { ...request.payments[1], recipient: CROWDFUND },
          ],
        },
        false
      )
    ).rejects.toThrow(/^question:message\.error\.invalid_receiver$/);

    expect(resolveRecipient).toHaveBeenCalledWith(CROWDFUND);
    expect(getPublicKey).toHaveBeenCalledTimes(1);
    expect(getPublicKey).toHaveBeenCalledWith(ALICE);
    expect(payloads).toHaveLength(0);
    expect(transferAsset).not.toHaveBeenCalled();
  });

  it('refuses a text asset id before asking', async () => {
    const payloads = answerPrompts(true);
    await expect(
      multiPaymentWithPrivateData({ ...request, assetId: 'abc' }, false)
    ).rejects.toThrow('question:message.error.invalid_asset_id');
    expect(payloads).toHaveLength(0);
    expect(getAssetBalanceInfo).not.toHaveBeenCalled();
  });

  // A17: the publishes are signed with the fee the dialog showed.
  it('signs the publish fee the dialog showed', async () => {
    answerPrompts(true);
    vi.mocked(transferAsset).mockResolvedValue({ signature: 'PAY' });

    await multiPaymentWithPrivateData(request, false);

    expect(publishData).toHaveBeenCalledTimes(2);
    for (const [args] of vi.mocked(publishData).mock.calls) {
      expect(args).toMatchObject({ withFee: true, feeAmount: 1000000 });
    }
  });

  it.each([
    ['nothing', '0.00000000', 'question:message.error.fee_invalid'],
    ['above the limit', '5.00000000', 'question:message.error.fee_above_limit'],
  ])(
    'refuses a publish fee of %s before asking',
    async (_label, arbitraryFee, message) => {
      const payloads = answerPrompts(true);
      vi.mocked(getFee).mockImplementation(async (type: string) => ({
        timestamp: 1,
        fee: type === 'ARBITRARY' ? arbitraryFee : FEE,
      }));

      await expect(multiPaymentWithPrivateData(request, false)).rejects.toThrow(
        message
      );
      expect(payloads).toHaveLength(0);
      expect(transferAsset).not.toHaveBeenCalled();
      expect(publishData).not.toHaveBeenCalled();
    }
  );

  it('refuses a transfer fee above the ceiling before asking', async () => {
    const payloads = answerPrompts(true);
    // Only the transfers' fee is too high; the publishes' fee is fine.
    vi.mocked(getFee).mockImplementation(async (type: string) => ({
      timestamp: 1,
      fee: type === 'TRANSFER_ASSET' ? '2.00000000' : FEE,
    }));

    await expect(multiPaymentWithPrivateData(request, false)).rejects.toThrow(
      'question:message.error.fee_above_limit'
    );
    expect(payloads).toHaveLength(0);
    expect(transferAsset).not.toHaveBeenCalled();
  });

  // Its private data is published under the account's name with the
  // identifier given: a group key file's would replace that file on QDN.
  it.each([
    ['without a payment', 'symmetric-qchat-group-7'],
    ['without a payment', 'admins-symmetric-qchat-group-7'],
    ['with a payment', 'symmetric-qchat-group-7'],
    ['with a payment', ' Admins-Symmetric-Qchat-Group-7'],
  ])(
    'refuses a group key file (%s, %j) before asking, and pays and publishes nothing',
    async (how, identifier) => {
      const payloads = answerPrompts(true);
      vi.mocked(transferAsset).mockResolvedValue({ signature: 'PAY_1' });
      const resource = {
        service: 'DOCUMENT_PRIVATE',
        identifier,
        base64: 'QQ==',
      };
      const data =
        how === 'with a payment'
          ? {
              assetId: 0,
              payments: [
                { recipient: 'bob', amount: 1, arbitraryTxs: [resource] },
              ],
            }
          : {
              assetId: 0,
              payments: [],
              additionalArbitraryTxsWithoutPayment: [resource],
            };

      await expect(
        multiPaymentWithPrivateData(data, false, OPENED_APP)
      ).rejects.toThrow('group:message.generic.invalid_data');
      expect(payloads).toHaveLength(0);
      expect(transferAsset).not.toHaveBeenCalled();
      expect(publishData).not.toHaveBeenCalled();
    }
  );
});

// ── Group key files ──────────────────────────────────────────────────────────

describe('Q-App publishes never use a group key file identifier', () => {
  beforeEach(() => {
    vi.mocked(getNameInfo).mockResolvedValue('myname');
    vi.mocked(getAllUserNames).mockResolvedValue(['myname']);
    vi.mocked(publishData).mockResolvedValue({ signature: 'PUBLISH_SIG' });
  });

  it.each([
    'symmetric-qchat-group-7',
    'admins-symmetric-qchat-group-7',
    ' Symmetric-QChat-Group-7',
    ' ADMINS-symmetric-qchat-group-7 ',
  ])('PUBLISH_QDN_RESOURCE refuses %j before asking', async (identifier) => {
    const payloads = answerPrompts(true);

    await expect(
      publishQDNResource(
        {
          service: 'DOCUMENT_PRIVATE',
          identifier,
          data64: 'QQ==',
          name: 'myname',
        },
        null,
        false,
        OPENED_APP
      )
    ).rejects.toThrow('group:message.generic.invalid_data');
    expect(payloads).toHaveLength(0);
    expect(publishData).not.toHaveBeenCalled();
  });

  it.each(['admins-symmetric-qchat-group-7', ' Symmetric-QChat-Group-7'])(
    'PUBLISH_MULTIPLE_QDN_RESOURCES refuses %j among other resources, before asking',
    async (identifier) => {
      const payloads = answerPrompts(true);

      await expect(
        publishMultipleQDNResources(
          {
            resources: [
              { service: 'DOCUMENT', identifier: 'notes', data64: 'QQ==' },
              { service: 'DOCUMENT_PRIVATE', identifier, data64: 'QQ==' },
            ],
          },
          null,
          false,
          OPENED_APP
        )
      ).rejects.toThrow('group:message.generic.invalid_data');
      expect(payloads).toHaveLength(0);
      expect(publishData).not.toHaveBeenCalled();
    }
  );
});

// ── Names with invisible characters ─────────────────────────────────────────

describe('a recipient name with invisible characters', () => {
  // The node would answer that MALLORY owns each of these names.
  const invisibleNames = [
    ['a braille blank (U+2800)', 'Alice\u2800'],
    ['a zero-width space (U+200B)', 'Al\u200Bice'],
    ['a Hangul choseong filler (U+115F)', 'Alice\u115F'],
    ['a Hangul jungseong filler (U+1160)', 'Ali\u1160ce'],
    ['a Hangul filler (U+3164)', 'Alice\u3164'],
    ['a halfwidth Hangul filler (U+FFA0)', 'Al\uFFA0ice'],
  ];

  beforeEach(() => {
    vi.mocked(resolveRecipient).mockImplementation(realResolveRecipient);
    vi.mocked(getNameInfo).mockResolvedValue('myname');
    vi.mocked(isValidBase64WithDecode).mockReturnValue(true);
    vi.mocked(getPublicKey).mockResolvedValue('RECIPIENT_PUBLIC_KEY');
  });

  it.each(invisibleNames)(
    'is refused by SEND_COIN before asking: %s',
    async (_label, name) => {
      const fetchMock = stubNodeWithNamesOf(MALLORY);
      const payloads = answerPrompts(true);
      await expect(
        sendCoin(
          { coin: 'QORT', amount: 1, recipient: name },
          false,
          OPENED_APP
        )
      ).rejects.toThrow(
        'question:message.error.recipient_invisible_characters'
      );
      expect(payloads).toHaveLength(0);
      expect(nameLookups(fetchMock)).toEqual([]);
      expect(sendCoinFunc).not.toHaveBeenCalled();
    }
  );

  it.each(invisibleNames)(
    'is refused by TRANSFER_ASSET before asking: %s',
    async (_label, name) => {
      const fetchMock = stubNodeWithNamesOf(MALLORY);
      const payloads = answerPrompts(true);
      await expect(
        transferAssetRequest(
          { amount: 1, assetId: 0, recipient: name },
          false,
          OPENED_APP
        )
      ).rejects.toThrow(
        'question:message.error.recipient_invisible_characters'
      );
      expect(payloads).toHaveLength(0);
      expect(nameLookups(fetchMock)).toEqual([]);
      expect(transferAsset).not.toHaveBeenCalled();
    }
  );

  it.each(invisibleNames)(
    'is refused by a multi-payment before asking, also after a payment to an address: %s',
    async (_label, name) => {
      const fetchMock = stubNodeWithNamesOf(MALLORY);
      const payloads = answerPrompts(true);
      const arbitraryTxs = [
        { service: 'DOCUMENT_PRIVATE', identifier: 'a', base64: 'QQ==' },
      ];
      await expect(
        multiPaymentWithPrivateData(
          {
            assetId: 0,
            payments: [
              { recipient: ALICE, amount: 1, arbitraryTxs },
              { recipient: name, amount: 2, arbitraryTxs },
            ],
          },
          false,
          OPENED_APP
        )
      ).rejects.toThrow(
        'question:message.error.recipient_invisible_characters'
      );
      expect(payloads).toHaveLength(0);
      expect(nameLookups(fetchMock)).toEqual([]);
      expect(transferAsset).not.toHaveBeenCalled();
      expect(publishData).not.toHaveBeenCalled();
    }
  );

  it.each(invisibleNames)(
    'is refused as the app fee recipient before asking: %s',
    async (_label, name) => {
      const fetchMock = stubNodeWithNamesOf(MALLORY);
      const payloads = answerPrompts({ accepted: true, checkbox1: true });
      await expect(
        publishQDNResource(
          {
            service: 'DOCUMENT',
            identifier: 'notes',
            name: 'myname',
            data64: 'QQ==',
            appFee: 1,
            appFeeRecipient: name,
          },
          null,
          false,
          OPENED_APP
        )
      ).rejects.toThrow(
        'question:message.error.recipient_invisible_characters'
      );
      expect(payloads).toHaveLength(0);
      expect(nameLookups(fetchMock)).toEqual([]);
      expect(publishData).not.toHaveBeenCalled();
      expect(sendCoinFunc).not.toHaveBeenCalled();
    }
  );
});
