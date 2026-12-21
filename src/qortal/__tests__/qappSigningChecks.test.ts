import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';

// A17: SIGN_TRANSACTION signs bytes GO works out from the Q-App's own
// unsignedBytes, and the Q-App publishes sign the fee their dialog showed.

// ── Module mocks (hoisted before any import) ────────────────────────────────
// As in ./approvalAttribution.test.ts, except utils stays real (appendBuffer).

// src/test/setup.ts stubs asmcrypto out; address checks need the real SHA-256.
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
import { makeArbitraryTx } from '../../transactions/__fixtures__/makeArbitraryTx';
import { NodeTxRefusedError } from '../../transactions/nodeTxCheck';
import {
  addressBytes,
  addressOf,
  paymentTxBytes,
  transferAssetTxBytes,
} from '../../transactions/__fixtures__/makeValueTx';
import {
  arbitraryBytesForSigning,
  serializeArbitraryTx,
  type ArbitraryTx,
} from '../../transactions/arbitraryTxBytes';
import {
  publishMultipleQDNResources,
  publishQDNResource,
  signTransaction,
} from '../get';
import {
  createEndpoint,
  getAssetInfo,
  getBalanceInfo,
  getFee,
  getKeyPair,
  getNameInfoForOthers,
  processTransactionVersion2,
} from '../../background/background';
import { getAllUserNames, getNameInfo } from '../../encryption/encryption';
import { publishData } from '../../qdn/publish/publish';
import { isRunningGateway } from '../qortal-requests';

const Base58 = Base58Untyped as unknown as {
  encode(bytes: Uint8Array): string;
  decode(text: string): Uint8Array;
};

const PAIR = tweetnacl.sign.keyPair();
const APP_INFO = { name: 'Q-Wallets', service: 'APP', tabId: 'tab-1' };

/** Accepts every prompt; returns the prompts shown. */
function acceptPrompts() {
  const shown: unknown[] = [];
  const listener = (event: MessageEvent) => {
    if (event.data?.action !== 'QORTAL_REQUEST_PERMISSION') return;
    shown.push(event.data);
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

/** A PAYMENT of 5 QORT to addressOf(7): common part, recipient, amount, fee. */
function paymentBytes(creator: Uint8Array, fee = 1000000n) {
  const bytes = new Uint8Array(112 + 25 + 8 + 8);
  const view = new DataView(bytes.buffer);
  view.setInt32(0, 2);
  view.setBigInt64(4, BigInt(Date.now()));
  bytes.set(creator, 80);
  bytes.set(addressBytes(7), 112);
  view.setBigInt64(137, 500000000n);
  view.setBigInt64(145, fee);
  return bytes;
}

/** Core's decode of paymentBytes (or of a default paymentTxBytes). */
const paymentDecode = (fee = '0.01000000') => ({
  type: 'PAYMENT',
  fee,
  recipient: addressOf(7),
  amount: '5.00000000',
});

const arbitrary = (overrides: Partial<ArbitraryTx> = {}) =>
  makeArbitraryTx({
    creatorPublicKey: PAIR.publicKey,
    timestamp: BigInt(Date.now()),
    ...overrides,
  });

interface NodePlan {
  decoded: unknown;
  /** Text /transactions/convert answers; null = a 500. */
  convert: (unsigned58: string) => string | null;
}

function stubNode(plan: NodePlan) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const { pathname } = new URL(url);
    if (pathname === '/transactions/decode') {
      return new Response(JSON.stringify(plan.decoded));
    }
    if (pathname === '/transactions/convert') {
      const answer = plan.convert(String(init?.body));
      return answer === null
        ? new Response('oops', { status: 500 })
        : new Response(answer);
    }
    return new Response('unexpected', { status: 500 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const convertCalls = (fetchMock: ReturnType<typeof stubNode>) =>
  fetchMock.mock.calls.filter(
    ([url]) => new URL(url).pathname === '/transactions/convert'
  );

let detached: ReturnType<typeof vi.spyOn>;
let prompts: unknown[];

beforeEach(() => {
  vi.mocked(isRunningGateway).mockResolvedValue(false);
  vi.mocked(createEndpoint).mockImplementation(
    async (path: string) => `http://127.0.0.1:12391${path}`
  );
  vi.mocked(getKeyPair).mockResolvedValue({
    privateKey: Base58.encode(PAIR.secretKey),
    publicKey: Base58.encode(PAIR.publicKey),
  });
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

describe('SIGN_TRANSACTION signs the app’s bytes (A17)', () => {
  it('signs a PAYMENT over its own bytes once convert agrees', async () => {
    const bytes = paymentBytes(PAIR.publicKey);
    const fetchMock = stubNode({
      decoded: paymentDecode(),
      convert: (unsigned58) => unsigned58,
    });

    const signed58 = await signTransaction(
      { unsignedBytes: Base58.encode(bytes) },
      false,
      APP_INFO
    );

    const signed = Base58.decode(signed58 as string);
    expect(signed.slice(0, bytes.length)).toEqual(bytes);
    expect(
      tweetnacl.sign.detached.verify(
        bytes,
        signed.slice(bytes.length),
        PAIR.publicKey
      )
    ).toBe(true);
    expect(convertCalls(fetchMock)).toHaveLength(1);
    expect(detached).toHaveBeenCalledTimes(1);
  });

  it('signs an ARBITRARY over the bytes GO works out', async () => {
    const tx = arbitrary();
    stubNode({
      decoded: { type: 'ARBITRARY', fee: '0.01000000' },
      convert: () => Base58.encode(arbitraryBytesForSigning(tx)),
    });

    await expect(
      signTransaction(
        {
          unsignedBytes: Base58.encode(serializeArbitraryTx(tx)),
          process: true,
        },
        false,
        APP_INFO
      )
    ).resolves.toEqual({ signature: 'node-sig' });

    const sent = Base58.decode(
      vi.mocked(processTransactionVersion2).mock.calls[0][0] as string
    );
    const unsigned = serializeArbitraryTx(tx);
    expect(
      tweetnacl.sign.detached.verify(
        arbitraryBytesForSigning(tx),
        sent.slice(unsigned.length),
        PAIR.publicKey
      )
    ).toBe(true);
  });

  const withPayment = arbitrary({
    payments: [
      { recipient: new Uint8Array(25).fill(58), assetId: 0n, amount: 1n },
    ],
  });
  it.each<
    [string, () => { bytes: Uint8Array; plan: NodePlan }, string, number]
  >([
    [
      'convert answers another transaction’s signing bytes',
      () => ({
        bytes: serializeArbitraryTx(arbitrary()),
        plan: {
          decoded: { type: 'ARBITRARY', fee: '0.01' },
          convert: () => Base58.encode(arbitraryBytesForSigning(withPayment)),
        },
      }),
      'core:qdn_publish.node_tx_unconfirmed',
      1,
    ],
    [
      'convert fails (500)',
      () => ({
        bytes: paymentBytes(PAIR.publicKey),
        plan: {
          decoded: paymentDecode('0.01'),
          convert: () => null,
        },
      }),
      'core:qdn_publish.node_tx_unconfirmed',
      1,
    ],
    [
      'the dialog showed another type',
      () => ({
        bytes: paymentBytes(PAIR.publicKey),
        plan: {
          decoded: { type: 'JOIN_GROUP', fee: '0.01' },
          convert: (u) => u,
        },
      }),
      'core:qdn_publish.tx_not_as_shown',
      0,
    ],
    [
      'the dialog showed a lower fee',
      () => ({
        bytes: paymentBytes(PAIR.publicKey, 100000000n),
        plan: { decoded: { type: 'PAYMENT', fee: '0.01' }, convert: (u) => u },
      }),
      'core:qdn_publish.tx_not_as_shown',
      0,
    ],
    [
      'another account’s transaction',
      () => ({
        bytes: paymentBytes(tweetnacl.sign.keyPair().publicKey),
        plan: { decoded: { type: 'PAYMENT', fee: '0.01' }, convert: (u) => u },
      }),
      'core:qdn_publish.tx_other_account',
      0,
    ],
    [
      'the node decodes another recipient',
      () => ({
        bytes: paymentBytes(PAIR.publicKey),
        plan: {
          decoded: { ...paymentDecode(), recipient: addressOf(8) },
          convert: (u) => u,
        },
      }),
      'core:qdn_publish.node_tx_unconfirmed',
      0,
    ],
    [
      'the node decodes another amount',
      () => ({
        bytes: paymentBytes(PAIR.publicKey),
        plan: {
          decoded: { ...paymentDecode(), amount: '0.50000000' },
          convert: (u) => u,
        },
      }),
      'core:qdn_publish.node_tx_unconfirmed',
      0,
    ],
    [
      'the node leaves the recipient out',
      () => ({
        bytes: paymentBytes(PAIR.publicKey),
        plan: {
          decoded: { ...paymentDecode(), recipient: undefined },
          convert: (u) => u,
        },
      }),
      'core:qdn_publish.node_tx_unconfirmed',
      0,
    ],
    [
      'the node decodes another asset',
      () => ({
        bytes: transferAssetTxBytes({
          creatorPublicKey: PAIR.publicKey,
          assetId: 42n,
        }),
        plan: {
          decoded: {
            type: 'TRANSFER_ASSET',
            fee: '0.01',
            recipient: addressOf(7),
            assetId: 43,
            amount: '5',
          },
          convert: (u) => u,
        },
      }),
      'core:qdn_publish.node_tx_unconfirmed',
      0,
    ],
    ...(
      [
        [
          'a PAYMENT’s recipient has a bad checksum',
          () => {
            const recipient = addressBytes(7);
            recipient[24] ^= 1;
            return paymentTxBytes({
              creatorPublicKey: PAIR.publicKey,
              recipient,
            });
          },
        ],
        [
          'a PAYMENT has a trailing byte',
          () =>
            Uint8Array.from([
              ...paymentTxBytes({ creatorPublicKey: PAIR.publicKey }),
              0,
            ]),
        ],
        [
          'a PAYMENT moves nothing',
          () =>
            paymentTxBytes({ creatorPublicKey: PAIR.publicKey, amount: 0n }),
        ],
        [
          'a PAYMENT has a negative fee',
          () => paymentTxBytes({ creatorPublicKey: PAIR.publicKey, fee: -1n }),
        ],
        [
          'a TRANSFER_ASSET names a negative asset',
          () =>
            transferAssetTxBytes({
              creatorPublicKey: PAIR.publicKey,
              assetId: -1n,
            }),
        ],
        [
          'a TRANSFER_ASSET moves nothing',
          () =>
            transferAssetTxBytes({
              creatorPublicKey: PAIR.publicKey,
              amount: 0n,
            }),
        ],
      ] as [string, () => Uint8Array][]
    ).map(
      ([label, bytes]) =>
        [
          label,
          () => ({
            bytes: bytes(),
            // The node's decode would agree; GO's own reading refuses first.
            plan: {
              decoded: label.includes('TRANSFER_ASSET')
                ? {
                    type: 'TRANSFER_ASSET',
                    fee: '0.01',
                    recipient: addressOf(7),
                    assetId: 0,
                    amount: '5',
                  }
                : paymentDecode(),
              convert: (u: string) => u,
            },
          }),
          'question:message.error.decode_transaction',
          0,
        ] as [
          string,
          () => { bytes: Uint8Array; plan: NodePlan },
          string,
          number,
        ]
    ),
  ])(
    'signs and sends nothing when %s',
    async (_label, make, message, asked) => {
      const { bytes, plan } = make();
      stubNode(plan);

      await expect(
        signTransaction(
          { unsignedBytes: Base58.encode(bytes), process: true },
          false,
          APP_INFO
        )
      ).rejects.toThrow(message);

      // 0: refused before the dialog; 1: after it, at the convert compare.
      expect(prompts).toHaveLength(asked);
      expect(detached).not.toHaveBeenCalled();
      expect(processTransactionVersion2).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['PAYMENT', 2, 50000000000n, '500.00000000', '500'],
    ['PAYMENT', 2, 100000001n, '1.00000001', '1.00000001'],
    ['TRANSFER_ASSET', 12, 50000000000n, '500.00000000', '500'],
  ])(
    'refuses a %s whose own bytes carry a fee above 1 QORT, before the dialog (A15)',
    async (typeName, typeNumber, fee, feeText, feeSaid) => {
      // The node's decode agrees with the bytes, so only the fee cap stops it.
      const bytes =
        typeNumber === 2
          ? paymentBytes(PAIR.publicKey, fee)
          : transferAssetTxBytes({ creatorPublicKey: PAIR.publicKey, fee });
      const fetchMock = stubNode({
        decoded: { type: typeName, fee: feeText },
        convert: (u) => u,
      });

      await expect(
        signTransaction(
          { unsignedBytes: Base58.encode(bytes), process: true },
          false,
          APP_INFO
        )
      ).rejects.toThrow(
        `core:qdn_publish.tx_fee_above_limit {"fee":"${feeSaid}","limit":"1"}`
      );

      expect(prompts).toHaveLength(0);
      expect(convertCalls(fetchMock)).toHaveLength(0);
      expect(detached).not.toHaveBeenCalled();
      expect(processTransactionVersion2).not.toHaveBeenCalled();
    }
  );

  it('reads the fee cap from the bytes, not from the node’s decode (A15)', async () => {
    // A decode showing a normal fee does not let a 500 QORT fee through.
    const bytes = paymentBytes(PAIR.publicKey, 50000000000n);
    stubNode({
      decoded: { type: 'PAYMENT', fee: '0.01000000' },
      convert: (u) => u,
    });

    await expect(
      signTransaction({ unsignedBytes: Base58.encode(bytes) }, false, APP_INFO)
    ).rejects.toThrow('core:qdn_publish.tx_fee_above_limit');
    expect(prompts).toHaveLength(0);
    expect(detached).not.toHaveBeenCalled();
  });

  it('signs a PAYMENT at exactly the 1 QORT ceiling (A15)', async () => {
    const bytes = paymentBytes(PAIR.publicKey, 100000000n);
    stubNode({
      decoded: paymentDecode('1.00000000'),
      convert: (u) => u,
    });

    await expect(
      signTransaction({ unsignedBytes: Base58.encode(bytes) }, false, APP_INFO)
    ).resolves.toEqual(expect.any(String));
    expect(prompts).toHaveLength(1);
    expect(detached).toHaveBeenCalledTimes(1);
  });

  it('leaves the fee of other types to the dialog (A15)', async () => {
    // Only PAYMENT and TRANSFER_ASSET are capped; the dialog shows this fee.
    const bytes = paymentBytes(PAIR.publicKey, 200000000n);
    new DataView(bytes.buffer).setInt32(0, 31);
    stubNode({
      decoded: { type: 'JOIN_GROUP', fee: '2.00000000' },
      convert: (u) => u,
    });

    await signTransaction(
      { unsignedBytes: Base58.encode(bytes) },
      false,
      APP_INFO
    );
    expect(prompts).toHaveLength(1);
    expect(detached).toHaveBeenCalledTimes(1);
  });

  it('refuses a transaction too large to sign, before the dialog', async () => {
    stubNode({ decoded: { type: 'PAYMENT', fee: '0.01' }, convert: (u) => u });

    await expect(
      signTransaction({ unsignedBytes: '2'.repeat(70000) }, false, APP_INFO)
    ).rejects.toThrow('core:qdn_publish.tx_too_large');
    expect(prompts).toHaveLength(0);
  });

  it('signs nothing when the account changed while the dialog was open', async () => {
    const bytes = paymentBytes(PAIR.publicKey);
    stubNode({ decoded: paymentDecode('0.01'), convert: (u) => u });
    const other = tweetnacl.sign.keyPair();
    vi.mocked(getKeyPair)
      .mockResolvedValueOnce({
        privateKey: Base58.encode(PAIR.secretKey),
        publicKey: Base58.encode(PAIR.publicKey),
      })
      .mockResolvedValue({
        privateKey: Base58.encode(other.secretKey),
        publicKey: Base58.encode(other.publicKey),
      });

    await expect(
      signTransaction({ unsignedBytes: Base58.encode(bytes) }, false, APP_INFO)
    ).rejects.toThrow('core:qdn_publish.tx_other_account');
    expect(prompts).toHaveLength(1);
    expect(detached).not.toHaveBeenCalled();
  });

  it('refuses bytes that are no transaction', async () => {
    const fetchMock = stubNode({
      decoded: { type: 'PAYMENT', fee: '0.01' },
      convert: (u) => u,
    });

    await expect(
      signTransaction({ unsignedBytes: 'BYTES' }, false, APP_INFO)
    ).rejects.toThrow('question:message.error.decode_transaction');

    expect(prompts).toHaveLength(0);
    expect(convertCalls(fetchMock)).toHaveLength(0);
    expect(detached).not.toHaveBeenCalled();
  });
});

describe('SIGN_TRANSACTION shows what the bytes move', () => {
  const RECIPIENT = addressOf(7);
  const shown = (index = 0) =>
    (prompts[index] as { payload: Record<string, unknown> }).payload;
  const t = (key: string, params: Record<string, unknown>) =>
    `${key} ${JSON.stringify(params)}`;
  /** Core's decode of a default transferAssetTxBytes of `assetId`. */
  const assetDecode = (assetId: number | string) => ({
    type: 'TRANSFER_ASSET',
    fee: '0.01000000',
    recipient: RECIPIENT,
    assetId,
    amount: '5.00000000',
  });
  const signAsset = (assetId: bigint) =>
    signTransaction(
      {
        unsignedBytes: Base58.encode(
          transferAssetTxBytes({ creatorPublicKey: PAIR.publicKey, assetId })
        ),
      },
      false,
      APP_INFO
    );

  it('shows a PAYMENT’s recipient, amount and fee from its bytes, not the node’s JSON', async () => {
    const bytes = paymentBytes(PAIR.publicKey);
    stubNode({
      decoded: { ...paymentDecode(), note: 'node text' },
      convert: (u) => u,
    });

    await signTransaction(
      { unsignedBytes: Base58.encode(bytes) },
      false,
      APP_INFO
    );

    expect(shown()).toEqual({
      text1: 'question:permission.sign_transaction',
      text2: t('question:to_recipient', { recipient: RECIPIENT }),
      highlightedText: '5 QORT',
      fee: '0.01',
      confirmCheckbox: true,
    });
    // As SEND_COIN to an address: no name from the node in front of it.
    expect(getNameInfoForOthers).not.toHaveBeenCalled();
    expect(detached).toHaveBeenCalledTimes(1);
  });

  it('asks to sign and send a PAYMENT the app wants processed', async () => {
    stubNode({ decoded: paymentDecode(), convert: (u) => u });

    await signTransaction(
      {
        unsignedBytes: Base58.encode(paymentBytes(PAIR.publicKey)),
        process: true,
      },
      false,
      APP_INFO
    );

    expect(shown().text1).toBe('question:permission.sign_process_transaction');
    expect(shown().text2).toBe(
      t('question:to_recipient', { recipient: RECIPIENT })
    );
  });

  it('shows a TRANSFER_ASSET’s asset, recipient, amount and fee from its bytes', async () => {
    vi.mocked(getAssetInfo).mockResolvedValueOnce({ name: 'GOLD' });
    const bytes = transferAssetTxBytes({
      creatorPublicKey: PAIR.publicKey,
      timestamp: BigInt(Date.now()),
      recipient: addressBytes(9),
      assetId: 42n,
      amount: 250000000n,
    });
    stubNode({
      decoded: {
        ...assetDecode(42),
        recipient: addressOf(9),
        amount: '2.50000000',
      },
      convert: (u) => u,
    });

    await signTransaction(
      { unsignedBytes: Base58.encode(bytes) },
      false,
      APP_INFO
    );

    expect(getAssetInfo).toHaveBeenCalledWith(42);
    expect(shown()).toEqual({
      text1: 'question:permission.sign_transaction',
      text2: t('question:asset_name_id', { asset: 'GOLD', id: '42' }),
      text3: t('question:to_recipient', { recipient: addressOf(9) }),
      highlightedText: t('question:amount_qty', { quantity: '2.5' }),
      fee: '0.01',
      confirmCheckbox: true,
    });
  });

  it('shows asset 0 as QORT without asking the node', async () => {
    stubNode({ decoded: assetDecode(0), convert: (u) => u });

    await signAsset(0n);

    expect(getAssetInfo).not.toHaveBeenCalled();
    expect(shown().text2).toBe(
      t('question:asset_name_id', { asset: 'QORT', id: '0' })
    );
  });

  it.each<[string, () => void]>([
    [
      'the lookup fails',
      () => vi.mocked(getAssetInfo).mockRejectedValueOnce(new Error('none')),
    ],
    [
      'the node has no name for it',
      () => vi.mocked(getAssetInfo).mockResolvedValueOnce({}),
    ],
    [
      'the node calls it QORT',
      () => vi.mocked(getAssetInfo).mockResolvedValueOnce({ name: 'QORT' }),
    ],
    [
      'the node calls it qort',
      () => vi.mocked(getAssetInfo).mockResolvedValueOnce({ name: 'qort' }),
    ],
    [
      'the name has an invisible character',
      () => vi.mocked(getAssetInfo).mockResolvedValueOnce({ name: 'GO​LD' }),
    ],
  ])('shows the asset as an ID alone when %s', async (_label, arrange) => {
    arrange();
    stubNode({ decoded: assetDecode(7), convert: (u) => u });

    await signAsset(7n);

    expect(getAssetInfo).toHaveBeenCalledWith(7);
    expect(shown().text2).toBe(t('question:asset_id', { id: '7' }));
  });

  it('does not ask the node about an asset id beyond 2^53', async () => {
    stubNode({ decoded: assetDecode('9007199254740993'), convert: (u) => u });

    await signAsset(9007199254740993n);

    expect(getAssetInfo).not.toHaveBeenCalled();
    expect(shown().text2).toBe(
      t('question:asset_id', { id: '9007199254740993' })
    );
  });

  it('shows other types with the node’s JSON, saying GO did not check it', async () => {
    const bytes = paymentBytes(PAIR.publicKey);
    new DataView(bytes.buffer).setInt32(0, 31);
    const decoded = { type: 'JOIN_GROUP', fee: '0.01000000', groupId: 5 };
    stubNode({ decoded, convert: (u) => u });

    await signTransaction(
      { unsignedBytes: Base58.encode(bytes) },
      false,
      APP_INFO
    );

    expect(shown()).toEqual({
      text1: 'question:permission.sign_transaction',
      highlightedText: 'question:message.generic.read_transaction_carefully',
      text2: t('question:transaction_type', { type: 'JOIN_GROUP' }),
      text3: 'question:message.generic.node_details_unchecked',
      json: decoded,
      confirmCheckbox: true,
    });
    expect(getNameInfoForOthers).not.toHaveBeenCalled();
  });

  it('does not claim it checked a CHAT’s fee', async () => {
    // GO does not read a CHAT's fee (its chat reference is written after it).
    const bytes = paymentBytes(PAIR.publicKey);
    new DataView(bytes.buffer).setInt32(0, 18);
    const decoded = { type: 'CHAT', fee: '0.00000000' };
    stubNode({ decoded, convert: (u) => u });

    await signTransaction(
      { unsignedBytes: Base58.encode(bytes) },
      false,
      APP_INFO
    );

    expect(shown().text2).toBe(
      t('question:transaction_type', { type: 'CHAT' })
    );
    expect(shown().text3).toBe(
      'question:message.generic.node_details_unchecked_type_only'
    );
    expect(shown().json).toEqual(decoded);
  });

  it('never shows a PAYMENT the node decodes another way', async () => {
    const fetchMock = stubNode({
      decoded: { ...paymentDecode(), amount: '50.00000000' },
      convert: (u) => u,
    });

    await expect(
      signTransaction(
        { unsignedBytes: Base58.encode(paymentBytes(PAIR.publicKey)) },
        false,
        APP_INFO
      )
    ).rejects.toThrow('core:qdn_publish.node_tx_unconfirmed');
    expect(prompts).toHaveLength(0);
    expect(convertCalls(fetchMock)).toHaveLength(0);
    expect(detached).not.toHaveBeenCalled();
  });
});

describe('i18n of the SIGN_TRANSACTION lines', () => {
  const LANGUAGES = [
    'ar',
    'de',
    'es',
    'et',
    'fi',
    'fr',
    'it',
    'ja',
    'pt',
    'ru',
    'zh',
  ];
  interface Question {
    asset_id: string;
    transaction_type: string;
    message: {
      generic: {
        node_details_unchecked: string;
        node_details_unchecked_type_only: string;
      };
    };
  }
  const lines = (q: Question) => ({
    unchecked: q.message.generic.node_details_unchecked,
    typeOnly: q.message.generic.node_details_unchecked_type_only,
    assetId: q.asset_id,
    txType: q.transaction_type,
  });

  it.each(LANGUAGES)('%s has the lines, translated', async (lang) => {
    const en = lines(
      (await import('../../i18n/locales/en/question.json')).default
    );
    const locale = lines(
      (await import(`../../i18n/locales/${lang}/question.json`)).default
    );
    for (const [key, text] of Object.entries(locale)) {
      expect(text, key).toBeTruthy();
      expect(text, key).not.toBe(en[key as keyof typeof en]);
    }
    for (const text of [en.unchecked, en.typeOnly, locale.unchecked]) {
      expect(text).toContain('GO');
    }
    expect(locale.typeOnly).toContain('GO');
    expect(locale.typeOnly).not.toBe(locale.unchecked);
    expect(locale.assetId).toContain('{{ id }}');
    expect(locale.txType).toContain('{{ type }}');
    // The dialog would split "label: value" lines.
    expect(locale.unchecked).not.toMatch(/^[^:\n]{1,32}:[ \t]/);
    expect(locale.typeOnly).not.toMatch(/^[^:\n]{1,32}:[ \t]/);
  });
});

describe('Q-App publishes sign the fee their dialog showed (A17)', () => {
  const publishes: [string, () => Promise<unknown>][] = [
    [
      'PUBLISH_QDN_RESOURCE',
      () =>
        publishQDNResource(
          {
            service: 'DOCUMENT',
            identifier: 'notes',
            data64: 'QQ==',
            name: 'myname',
          },
          null,
          false,
          APP_INFO
        ),
    ],
    [
      'PUBLISH_MULTIPLE_QDN_RESOURCES',
      () =>
        publishMultipleQDNResources(
          {
            resources: [
              { service: 'DOCUMENT', identifier: 'notes', data64: 'QQ==' },
            ],
          },
          null,
          false,
          APP_INFO
        ),
    ],
  ];

  beforeEach(() => {
    vi.mocked(getNameInfo).mockResolvedValue('myname');
    vi.mocked(getAllUserNames).mockResolvedValue(['myname']);
    vi.mocked(getBalanceInfo).mockResolvedValue(100);
    vi.mocked(publishData).mockResolvedValue({ signature: 'PUBLISH_SIG' });
  });

  it.each(publishes)(
    '%s passes the fee shown to publishData',
    async (_k, run) => {
      vi.mocked(getFee).mockResolvedValue({ timestamp: 1, fee: '0.01000000' });

      await run();

      expect(prompts).toHaveLength(1);
      expect(publishData).toHaveBeenCalledWith(
        expect.objectContaining({ withFee: true, feeAmount: 1000000 })
      );
    }
  );

  it.each(
    publishes.flatMap(
      ([kind, run]) =>
        [
          [
            kind,
            'nothing',
            '0.00000000',
            'question:message.error.fee_invalid',
            run,
          ],
          [
            kind,
            'above the limit',
            '5.00000000',
            'question:message.error.fee_above_limit',
            run,
          ],
        ] as [string, string, string, string, () => Promise<unknown>][]
    )
  )(
    '%s refuses a fee of %s before the dialog',
    async (_k, _l, fee, message, run) => {
      vi.mocked(getFee).mockResolvedValue({ timestamp: 1, fee });

      await expect(run()).rejects.toThrow(message);

      expect(prompts).toHaveLength(0);
      expect(publishData).not.toHaveBeenCalled();
    }
  );

  // The Q-App's answer carries the code (qortal-requests.ts).
  describe('a transaction GO refused keeps its code NODE_TX_REFUSED', () => {
    const REFUSED = 'core:qdn_publish.node_changed_transaction';

    beforeEach(() => {
      vi.mocked(getFee).mockResolvedValue({ timestamp: 1, fee: '0.01000000' });
    });

    it('PUBLISH_QDN_RESOURCE rejects with the refusal itself', async () => {
      vi.mocked(publishData).mockRejectedValue(
        new NodeTxRefusedError('identifier', REFUSED)
      );

      await expect(publishes[0][1]()).rejects.toMatchObject({
        code: 'NODE_TX_REFUSED',
        message: REFUSED,
      });
    });

    it('PUBLISH_QDN_RESOURCE rejects with the message alone for another failure', async () => {
      vi.mocked(publishData).mockRejectedValue(new Error('Not enough QORT'));

      const error = await publishes[0][1]().then(
        () => null,
        (reason: Error) => reason
      );

      expect(error).toBeInstanceOf(Error);
      expect(error?.message).toBe('Not enough QORT');
      expect(error).not.toHaveProperty('code');
    });

    it('PUBLISH_MULTIPLE_QDN_RESOURCES gives the refused resource the code', async () => {
      vi.mocked(publishData)
        .mockRejectedValueOnce(new NodeTxRefusedError('identifier', REFUSED))
        .mockRejectedValueOnce(new Error('Not enough QORT'));

      const result = await publishMultipleQDNResources(
        {
          resources: [
            { service: 'DOCUMENT', identifier: 'one', data64: 'QQ==' },
            { service: 'DOCUMENT', identifier: 'two', data64: 'QQ==' },
          ],
        },
        null,
        false,
        APP_INFO
      );

      expect(result).toEqual({
        message: 'question:message.error.resources_publish',
        error: {
          unsuccessfulPublishes: [
            {
              reason: REFUSED,
              code: 'NODE_TX_REFUSED',
              identifier: 'one',
              service: 'DOCUMENT',
              name: 'myname',
            },
            {
              reason: 'Not enough QORT',
              identifier: 'two',
              service: 'DOCUMENT',
              name: 'myname',
            },
          ],
        },
      });
    });
  });
});

describe('SIGN_TRANSACTION and group key files', () => {
  it.each(['symmetric-qchat-group-7', ' Admins-Symmetric-Qchat-Group-7'])(
    'refuses to sign a publish under a group key file identifier (%j), before asking',
    async (identifier) => {
      // The publish would go out under the signed-in account's name, as a new
      // version of its group key file.
      const tx = arbitrary();
      const fetchMock = stubNode({
        decoded: {
          type: 'ARBITRARY',
          name: 'Publisher',
          service: 'DOCUMENT_PRIVATE',
          identifier,
          fee: '0.01000000',
        },
        convert: () => Base58.encode(arbitraryBytesForSigning(tx)),
      });

      await expect(
        signTransaction(
          {
            unsignedBytes: Base58.encode(serializeArbitraryTx(tx)),
            process: true,
          },
          false,
          APP_INFO
        )
      ).rejects.toThrow('group:message.generic.invalid_data');

      expect(prompts).toHaveLength(0);
      expect(convertCalls(fetchMock)).toHaveLength(0);
      expect(detached).not.toHaveBeenCalled();
      expect(processTransactionVersion2).not.toHaveBeenCalled();
    }
  );
});
