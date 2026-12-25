import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';

// A17: CREATE_TRADE_SELL_ORDER and CANCEL_TRADE_SELL_ORDER sign only the
// trade-bot transaction GO asked the node for. The trade-bot request builders
// and the signer stay real here.

// ── Module mocks (hoisted before any import) ────────────────────────────────

// Addresses need the real SHA-256 (the global test setup mocks asmcrypto).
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
vi.mock('short-unique-id', async () =>
  (await import('./common')).shortUidFactory()
);
vi.mock('../../utils/decode', async () =>
  (await import('./common')).decodeFactory()
);
vi.mock('i18next', () => ({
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
vi.mock('aes-js', async () => (await import('./common')).aesFactory());
vi.mock('../../hooks/useQortalMessageListener', async () =>
  (await import('./common')).messageListenerFactory()
);

// ── Imports (after mocks) ────────────────────────────────────────────────────

import tweetnacl from 'tweetnacl';
import Base58Untyped from '../../encryption/Base58';
import { nacl } from '../../qortalCard/cryptoDeps';
import {
  deployAtBytes,
  messageBytes,
} from '../../transactions/__fixtures__/makeTradeTx';
import { cancelMessageData } from '../../transactions/tradeBotTxCheck';
import { cancelSellOrder, createSellOrder } from '../get';
import {
  createEndpoint,
  ensureAltcoinKeyPair,
  getFee,
  getKeyPair,
  getSaveWallet,
  processTransactionVersion2,
} from '../../background/background';
import { isRunningGateway } from '../qortal-requests';

const Base58 = Base58Untyped as unknown as {
  encode(bytes: Uint8Array): string;
  decode(text: string): Uint8Array;
};

const PAIR = tweetnacl.sign.keyPair();
const APP_INFO = { name: 'Q-Trade', service: 'APP', tabId: 'tab-1' };
const AT = new Uint8Array(25).fill(23);
const AT_ADDRESS = Base58.encode(AT);

/** Accepts every prompt; returns the prompts shown. */
function acceptPrompts() {
  const shown: Array<Record<string, unknown>> = [];
  const listener = (event: MessageEvent) => {
    if (event.data?.action !== 'QORTAL_REQUEST_PERMISSION') return;
    shown.push(event.data.payload);
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          action: 'QORTAL_REQUEST_PERMISSION_RESPONSE',
          requestId: event.data.requestId,
          result: { accepted: true },
        },
        origin: window.location.origin,
        source: window,
      })
    );
  };
  window.addEventListener('message', listener);
  onTestFinished(() => window.removeEventListener('message', listener));
  return shown;
}

/** A PAYMENT of 1,000 QORT from this key. */
function paymentBytes() {
  const bytes = new Uint8Array(112 + 25 + 8 + 8);
  const view = new DataView(bytes.buffer);
  view.setInt32(0, 2);
  view.setBigInt64(4, BigInt(Date.now()));
  bytes.set(PAIR.publicKey, 80);
  bytes.set(new Uint8Array(25).fill(58), 112);
  view.setBigInt64(137, BigInt(100_000_000_000));
  view.setBigInt64(145, BigInt(1_000_000));
  return bytes;
}

/** A node whose trade bot answers `unsigned` (bytes) for create and cancel. */
function stubNode(answer: (body: Record<string, unknown>) => Uint8Array) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const { pathname } = new URL(url);
    if (pathname === '/crosschain/tradebot/create') {
      return new Response(
        Base58.encode(answer(JSON.parse(String(init?.body))))
      );
    }
    if (pathname === '/crosschain/tradeoffer' && init?.method === 'DELETE') {
      return new Response(
        Base58.encode(answer(JSON.parse(String(init?.body))))
      );
    }
    if (pathname === `/crosschain/trade/${AT_ADDRESS}`) {
      return new Response(
        JSON.stringify({
          qortalAtAddress: AT_ADDRESS,
          qortAmount: '123.45000000',
          expectedForeignAmount: '1.00000000',
          foreignBlockchain: 'LITECOIN',
        })
      );
    }
    return new Response('unexpected', { status: 500 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const bodiesTo = (fetchMock: ReturnType<typeof stubNode>, path: string) =>
  fetchMock.mock.calls
    .filter(([url]) => new URL(url).pathname === path)
    .map(([, init]) => JSON.parse(String(init?.body)));

/** The bytes broadcast, split into unsigned part and signature. */
function broadcast(unsignedLength: number) {
  const sent = Base58.decode(
    vi.mocked(processTransactionVersion2).mock.calls[0][0] as string
  );
  return {
    unsigned: sent.slice(0, unsignedLength),
    signature: sent.slice(unsignedLength),
  };
}

let detached: ReturnType<typeof vi.spyOn>;
let prompts: Array<Record<string, unknown>>;

beforeEach(() => {
  vi.mocked(isRunningGateway).mockResolvedValue(false);
  vi.mocked(createEndpoint).mockImplementation(
    async (path: string) => `http://127.0.0.1:12391${path}`
  );
  vi.mocked(getKeyPair).mockResolvedValue({
    privateKey: Base58.encode(PAIR.secretKey),
    publicKey: Base58.encode(PAIR.publicKey),
  });
  vi.mocked(ensureAltcoinKeyPair).mockResolvedValue({
    ltcAddress: 'LtestReceivingAddress',
  });
  vi.mocked(getSaveWallet).mockResolvedValue({ address0: 'Qtest' });
  vi.mocked(getFee).mockResolvedValue({ timestamp: 0, fee: '0.01000000' });
  vi.mocked(processTransactionVersion2).mockResolvedValue({
    signature: 'node-sig',
  });
  detached = vi.spyOn(nacl.sign, 'detached');
  prompts = acceptPrompts();
});

afterEach(() => {
  detached.mockRestore();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const SELL = {
  qortAmount: '123.45',
  foreignBlockchain: 'LITECOIN',
  foreignAmount: 1,
};

describe('CREATE_TRADE_SELL_ORDER (A17)', () => {
  it('sends exact amounts and signs the DEPLOY_AT that funds them', async () => {
    let unsigned = new Uint8Array(0);
    const fetchMock = stubNode(() => {
      unsigned = deployAtBytes({
        creatorPublicKey: PAIR.publicKey,
        amount: BigInt(12_346_000_000),
      });
      return unsigned;
    });

    await expect(createSellOrder(SELL, false, APP_INFO)).resolves.toEqual({
      signature: 'node-sig',
    });

    const [body] = bodiesTo(fetchMock, '/crosschain/tradebot/create');
    expect(body).toMatchObject({
      qortAmount: 123.45,
      fundingQortAmount: 123.46,
      creatorPublicKey: Base58.encode(PAIR.publicKey),
    });
    expect(prompts[0]).toMatchObject({ fee: '0.02' });
    expect(String(prompts[0].text2)).toContain('"qort_amount":"123.45"');
    const sent = broadcast(unsigned.length);
    expect(sent.unsigned).toEqual(unsigned);
    expect(
      tweetnacl.sign.detached.verify(unsigned, sent.signature, PAIR.publicKey)
    ).toBe(true);
  });

  it.each([
    ['a PAYMENT of the balance', () => paymentBytes()],
    [
      'a DEPLOY_AT funded with more',
      () =>
        deployAtBytes({
          creatorPublicKey: PAIR.publicKey,
          amount: BigInt(100_000_000_000),
        }),
    ],
    [
      'a DEPLOY_AT with a higher fee',
      () =>
        deployAtBytes({
          creatorPublicKey: PAIR.publicKey,
          amount: BigInt(12_346_000_000),
          fee: BigInt(10_000_000),
        }),
    ],
  ])('signs nothing when the node answers %s', async (_label, make) => {
    stubNode(make);
    // With its code, which the Q-App gets too.
    await expect(createSellOrder(SELL, false, APP_INFO)).rejects.toMatchObject({
      code: 'NODE_TX_REFUSED',
      message: 'core:qdn_publish.node_changed_transaction',
    });
    expect(detached).not.toHaveBeenCalled();
    expect(processTransactionVersion2).not.toHaveBeenCalled();
  });

  it('sends nothing to a public node chosen while the dialog is open', async () => {
    const fetchMock = stubNode(() => paymentBytes());
    const switchNode = (event: MessageEvent) => {
      if (event.data?.action !== 'QORTAL_REQUEST_PERMISSION') return;
      vi.mocked(createEndpoint).mockImplementation(
        async (path: string) => `https://ext-node.qortal.link${path}`
      );
    };
    window.addEventListener('message', switchNode);
    onTestFinished(() => window.removeEventListener('message', switchNode));

    await expect(createSellOrder(SELL, false, APP_INFO)).rejects.toThrow(
      'question:message.error.sell_order_public_node {"host":"ext-node.qortal.link"}'
    );

    expect(prompts).toHaveLength(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(detached).not.toHaveBeenCalled();
  });

  it('refuses an amount Core cannot read before the dialog', async () => {
    const fetchMock = stubNode(() => paymentBytes());
    await expect(
      createSellOrder({ ...SELL, qortAmount: '1.123456789' }, false, APP_INFO)
    ).rejects.toThrow('core:message.error.invalid_amount');
    expect(prompts).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('CANCEL_TRADE_SELL_ORDER (A17)', () => {
  const honestCancel = (fee = BigInt(1_000_000)) =>
    messageBytes({
      creatorPublicKey: PAIR.publicKey,
      recipient: AT,
      data: cancelMessageData(PAIR.publicKey),
      fee,
    });

  it('signs the cancel MESSAGE GO asked for', async () => {
    let unsigned = new Uint8Array(0);
    const fetchMock = stubNode(() => {
      unsigned = honestCancel();
      return unsigned;
    });

    await expect(
      cancelSellOrder({ atAddress: AT_ADDRESS }, false, APP_INFO)
    ).resolves.toEqual({ signature: 'node-sig' });

    expect(bodiesTo(fetchMock, '/crosschain/tradeoffer')[0]).toEqual({
      creatorPublicKey: Base58.encode(PAIR.publicKey),
      atAddress: AT_ADDRESS,
    });
    const sent = broadcast(unsigned.length);
    expect(sent.unsigned).toEqual(unsigned);
    expect(
      tweetnacl.sign.detached.verify(unsigned, sent.signature, PAIR.publicKey)
    ).toBe(true);
  });

  it('still cancels on a public node, where nothing moves coins', async () => {
    vi.mocked(createEndpoint).mockImplementation(
      async (path: string) => `https://ext-node.qortal.link${path}`
    );
    stubNode(() => honestCancel());

    await expect(
      cancelSellOrder({ atAddress: AT_ADDRESS }, false, APP_INFO)
    ).resolves.toEqual({ signature: 'node-sig' });
  });

  it.each([
    ['a PAYMENT of the balance', () => paymentBytes()],
    [
      'a MESSAGE to another address',
      () =>
        messageBytes({
          creatorPublicKey: PAIR.publicKey,
          recipient: new Uint8Array(25).fill(58),
          data: cancelMessageData(PAIR.publicKey),
        }),
    ],
    [
      'a MESSAGE that sends QORT',
      () =>
        messageBytes({
          creatorPublicKey: PAIR.publicKey,
          recipient: AT,
          amount: BigInt(100_000_000_000),
          data: cancelMessageData(PAIR.publicKey),
        }),
    ],
    ['a fee above the dialog', () => honestCancel(BigInt(5_000_000))],
  ])('signs nothing when the node answers %s', async (_label, make) => {
    stubNode(make);
    // With its code, which the Q-App gets too.
    await expect(
      cancelSellOrder({ atAddress: AT_ADDRESS }, false, APP_INFO)
    ).rejects.toMatchObject({
      code: 'NODE_TX_REFUSED',
      message: 'core:qdn_publish.node_changed_transaction',
    });
    expect(detached).not.toHaveBeenCalled();
    expect(processTransactionVersion2).not.toHaveBeenCalled();
  });

  it('refuses a fee it cannot read before the dialog', async () => {
    stubNode(() => honestCancel());
    vi.mocked(getFee).mockResolvedValue({ timestamp: 0, fee: 'NaN' });
    await expect(
      cancelSellOrder({ atAddress: AT_ADDRESS }, false, APP_INFO)
    ).rejects.toThrow('question:message.error.fee_invalid');
    expect(prompts).toHaveLength(0);
  });

  it('refuses a fee above 0.1 QORT from the node before the dialog', async () => {
    const fetchMock = stubNode(() => honestCancel(BigInt(100_000_000_000)));
    vi.mocked(getFee).mockResolvedValue({
      timestamp: 0,
      fee: '1000.00000000',
    });
    await expect(
      cancelSellOrder({ atAddress: AT_ADDRESS }, false, APP_INFO)
    ).rejects.toThrow(
      'question:message.error.fee_above_limit {"fee":"1000","limit":"0.1"}'
    );
    expect(prompts).toHaveLength(0);
    expect(bodiesTo(fetchMock, '/crosschain/tradeoffer')).toHaveLength(0);
    expect(detached).not.toHaveBeenCalled();
  });
});
