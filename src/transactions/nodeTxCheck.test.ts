import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GoClockState } from '../plugins/QortalBackground';

const clock = vi.hoisted(() => ({
  offsetMs: 0,
  state: null as GoClockState | null,
}));
vi.mock('../utils/goClock', () => ({
  rawNow: () => Date.now() + clock.offsetMs,
  getClockState: () => clock.state,
}));

// src/test/setup.ts stubs asmcrypto out; address checks need the real SHA-256.
vi.mock('asmcrypto.js/asmcrypto.all.js', async (importOriginal) =>
  importOriginal()
);
// Errors carry the i18n key, so a test can tell which refusal it got.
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

import nacl from 'tweetnacl';
import Base58Untyped from '../encryption/Base58';
import {
  makeArbitraryBase58,
  makeArbitraryTx,
} from './__fixtures__/makeArbitraryTx';
import {
  addressBytes,
  addressOf,
  paymentTxBytes,
  transferAssetTxBytes,
} from './__fixtures__/makeValueTx';
import {
  arbitraryBytesForSigning,
  serializeArbitraryTx,
  type ArbitraryTx,
} from './arbitraryTxBytes';
import {
  checkPublishRequest,
  checkQappTransaction,
  checkShownPublishFee,
  confirmQappTransaction,
  isNodeTxRefusal,
  MAX_PUBLISH_FEE_ATOMIC,
  NodeTxRefusedError,
  publishBytesToSign,
  QDN_SERVICE_NUMBERS,
  qappBytesToSign,
} from './nodeTxCheck';
import en from '../i18n/locales/en/core.json';

const Base58 = Base58Untyped as unknown as {
  encode(bytes: Uint8Array): string;
  decode(text: string): Uint8Array;
};

const KEYS = nacl.sign.keyPair();
const OTHER = nacl.sign.keyPair();
const NOW = Date.now();

const request = () =>
  checkPublishRequest({
    service: 'DOCUMENT_PRIVATE',
    name: encodeURIComponent('Alice'),
    identifier: encodeURIComponent('vote-1'),
    fee: 1000000,
  });

const honestTx = (overrides: Parameters<typeof makeArbitraryTx>[0] = {}) =>
  makeArbitraryTx({
    creatorPublicKey: KEYS.publicKey,
    timestamp: BigInt(NOW),
    ...overrides,
  });

const b58 = (tx: ArbitraryTx) => Base58.encode(serializeArbitraryTx(tx));
const signingB58 = (tx: ArbitraryTx) =>
  Base58.encode(arbitraryBytesForSigning(tx));

/** A node whose convert answers what Core would. */
const coreConvert = vi.fn(async (unsigned58: string) => {
  const { parseArbitraryTx } = await import('./arbitraryTxBytes');
  return signingB58(parseArbitraryTx(Base58.decode(unsigned58)));
});

function refusalOfSync(run: () => unknown) {
  try {
    run();
  } catch (error) {
    if (error instanceof NodeTxRefusedError) return error;
    throw error;
  }
  throw new Error('not refused');
}

async function refusalOf(run: () => Promise<unknown> | unknown) {
  try {
    await run();
  } catch (error) {
    if (error instanceof NodeTxRefusedError) return error;
    throw error;
  }
  throw new Error('not refused');
}

describe('publishBytesToSign', () => {
  it('signs the honest transaction over the bytes GO works out', async () => {
    coreConvert.mockClear();
    const tx = honestTx();
    const toSign58 = await publishBytesToSign(b58(tx), {
      request: request(),
      publicKey: Base58.encode(KEYS.publicKey),
      nodeConvert: coreConvert,
      now: NOW,
    });
    expect(toSign58).toBe(signingB58(tx));
    const signature = nacl.sign.detached(
      Base58.decode(toSign58),
      KEYS.secretKey
    );
    expect(
      nacl.sign.detached.verify(
        arbitraryBytesForSigning(tx),
        signature,
        KEYS.publicKey
      )
    ).toBe(true);
    expect(coreConvert).toHaveBeenCalledTimes(1);
    expect(coreConvert).toHaveBeenCalledWith(b58(tx));
  });

  const recipient = new Uint8Array(25).fill(58);
  it.each<[string, string | (() => string), string, string?]>([
    [
      'a payment added',
      () =>
        b58(
          honestTx({
            payments: [
              {
                recipient,
                assetId: BigInt(0),
                amount: BigInt(100_000_000_000),
              },
            ],
          })
        ),
      'payments',
    ],
    [
      'another creator',
      () => b58(honestTx({ creatorPublicKey: OTHER.publicKey })),
      'creator',
      'core:qdn_publish.name_not_yours {"name":"Alice"}',
    ],
    ['fee + 1', () => b58(honestTx({ fee: BigInt(1000001) })), 'fee'],
    ['fee 1 QORT', () => b58(honestTx({ fee: BigInt(100000000) })), 'fee'],
    ['name Alicf', () => b58(honestTx({ nameText: 'Alicf' })), 'name'],
    ['name alice', () => b58(honestTx({ nameText: 'alice' })), 'name'],
    ['no name', () => b58(honestTx({ nameText: null })), 'name'],
    [
      'another identifier',
      () => b58(honestTx({ identifierText: 'vote-2' })),
      'identifier',
    ],
    [
      'no identifier',
      () => b58(honestTx({ identifierText: null })),
      'identifier',
    ],
    ['service DOCUMENT', () => b58(honestTx({ service: 800 })), 'service'],
    ['group 1', () => b58(honestTx({ txGroupId: 1 })), 'group'],
    ['nonce 1', () => b58(honestTx({ nonce: 1 })), 'nonce'],
    ['PATCH', () => b58(honestTx({ method: 1 })), 'method'],
    [
      'timestamp 3 h 1 min ahead',
      () => b58(honestTx({ timestamp: BigInt(NOW + 181 * 60 * 1000) })),
      'timestamp',
      'core:qdn_publish.clock_off',
    ],
    [
      'timestamp 25 h old',
      () => b58(honestTx({ timestamp: BigInt(NOW - 25 * 3600 * 1000) })),
      'timestamp',
      'core:qdn_publish.clock_off',
    ],
    [
      'a v4 timestamp',
      () => b58(honestTx({ timestamp: BigInt(1600000000000) })),
      'version',
      'core:qdn_publish.node_tx_unconfirmed',
    ],
    [
      'a 36-byte DATA_HASH (a RAW twin could share its signing bytes)',
      () => b58(honestTx({ data: new Uint8Array(36).fill(1) })),
      'data',
    ],
    [
      'RAW whose size is not its length',
      () =>
        b58(
          honestTx({
            dataType: 'RAW_DATA',
            data: new Uint8Array(40).fill(1),
            size: 41,
          })
        ),
      'data',
    ],
    [
      'RAW with no data',
      () =>
        b58(
          honestTx({ dataType: 'RAW_DATA', data: new Uint8Array(0), size: 0 })
        ),
      'data',
    ],
    [
      'a 16-byte secret',
      () => b58(honestTx({ secret: new Uint8Array(16) })),
      'secret',
    ],
    [
      'a 20-byte metadata hash',
      () => b58(honestTx({ metadataHash: new Uint8Array(20) })),
      'metadata',
    ],
    [
      'a trailing byte',
      () =>
        Base58.encode(new Uint8Array([...serializeArbitraryTx(honestTx()), 0])),
      'trailing',
    ],
    [
      'truncated',
      () => Base58.encode(serializeArbitraryTx(honestTx()).slice(0, -3)),
      'parse',
    ],
    [
      'a PAYMENT',
      () => {
        const bytes = serializeArbitraryTx(honestTx());
        new DataView(bytes.buffer).setInt32(0, 2);
        return Base58.encode(bytes);
      },
      'type',
    ],
    ['an empty answer', '', 'base58'],
    ['text that is not Base58', '0O', 'base58'],
    ['a very long answer', '2'.repeat(5000), 'base58'],
  ])(
    'refuses %s, without asking convert',
    async (_label, make, reason, message) => {
      coreConvert.mockClear();
      const unsigned = typeof make === 'function' ? make() : make;
      const error = await refusalOf(() =>
        publishBytesToSign(unsigned, {
          request: request(),
          publicKey: KEYS.publicKey,
          nodeConvert: coreConvert,
          now: NOW,
        })
      );
      expect(error.reason).toBe(reason);
      expect(error.code).toBe('NODE_TX_REFUSED');
      if (message) expect(error.message).toBe(message);
      else
        expect(error.message).toMatch(
          /^core:qdn_publish\.node_changed_transaction$/
        );
      expect(coreConvert).not.toHaveBeenCalled();
    }
  );

  it('refuses a JSON error object as the upload answer', async () => {
    const error = await refusalOf(() =>
      publishBytesToSign(
        { error: 1 },
        {
          request: request(),
          publicKey: KEYS.publicKey,
          nodeConvert: coreConvert,
        }
      )
    );
    expect(error.reason).toBe('base58');
  });

  const paymentTx = honestTx({
    payments: [{ recipient, assetId: BigInt(0), amount: BigInt(1) }],
  });
  it.each<[string, unknown]>([
    ['the signing bytes of a payment-added transaction', signingB58(paymentTx)],
    ['the unsigned bytes', b58(honestTx())],
    ['null', null],
    ['an error object', { error: 'nope' }],
    ['an empty text', ''],
  ])('refuses when convert answers %s', async (_label, answer) => {
    const error = await refusalOf(() =>
      publishBytesToSign(b58(honestTx()), {
        request: request(),
        publicKey: KEYS.publicKey,
        nodeConvert: async () => answer,
        now: NOW,
      })
    );
    expect(error.reason).toBe('convert');
    expect(error.message).toBe('core:qdn_publish.node_tx_unconfirmed');
  });

  it('accepts a convert answer in quotes or with a newline', async () => {
    const tx = honestTx();
    await expect(
      publishBytesToSign(b58(tx), {
        request: request(),
        publicKey: KEYS.publicKey,
        nodeConvert: async () => `"${signingB58(tx)}"\n`,
        now: NOW,
      })
    ).resolves.toBe(signingB58(tx));
  });

  it('passes on a convert that did not answer, and signs nothing', async () => {
    const failure = new Error('Failed to make request');
    await expect(
      publishBytesToSign(b58(honestTx()), {
        request: request(),
        publicKey: KEYS.publicKey,
        nodeConvert: async () => {
          throw failure;
        },
        now: NOW,
      })
    ).rejects.toBe(failure);
  });

  it('refuses when there is no request (no fee)', async () => {
    const error = await refusalOf(() =>
      publishBytesToSign(b58(honestTx()), {
        request: null,
        publicKey: KEYS.publicKey,
        nodeConvert: coreConvert,
      })
    );
    expect(error.reason).toBe('request');
  });

  it('takes a raw identifier the way encryption.ts passes it', async () => {
    const tx = honestTx({
      identifierText: 'symmetric-qchat-group-12',
      service: 801,
    });
    await expect(
      publishBytesToSign(b58(tx), {
        request: checkPublishRequest({
          service: 'DOCUMENT_PRIVATE',
          name: 'Alice',
          identifier: 'symmetric-qchat-group-12',
          fee: 1000000,
        }),
        publicKey: KEYS.publicKey,
        nodeConvert: coreConvert,
        now: NOW,
      })
    ).resolves.toBe(signingB58(tx));
  });

  it('matches non-ASCII names by their UTF-8 bytes', async () => {
    const tx = honestTx({
      nameText: 'Tëst ΑΩ 名前',
      identifierText: 'a b/ü',
    });
    await expect(
      publishBytesToSign(b58(tx), {
        request: checkPublishRequest({
          service: 'DOCUMENT_PRIVATE',
          name: encodeURIComponent('Tëst ΑΩ 名前'),
          identifier: encodeURIComponent('a b/ü'),
          fee: 1000000,
        }),
        publicKey: KEYS.publicKey,
        nodeConvert: coreConvert,
        now: NOW,
      })
    ).resolves.toBe(signingB58(tx));
  });

  it('expects no identifier when the request had "default"', async () => {
    const withDefault = checkPublishRequest({
      service: 'DOCUMENT_PRIVATE',
      name: 'Alice',
      identifier: 'default',
      fee: 1000000,
    });
    const present = await refusalOf(() =>
      publishBytesToSign(b58(honestTx({ identifierText: 'default' })), {
        request: withDefault,
        publicKey: KEYS.publicKey,
        nodeConvert: coreConvert,
        now: NOW,
      })
    );
    expect(present.reason).toBe('identifier');
    const tx = honestTx({ identifierText: null });
    await expect(
      publishBytesToSign(b58(tx), {
        request: withDefault,
        publicKey: KEYS.publicKey,
        nodeConvert: coreConvert,
        now: NOW,
      })
    ).resolves.toBe(signingB58(tx));
  });

  it('builds the honest fixture through the shared helper', () => {
    expect(makeArbitraryBase58({ creatorPublicKey: KEYS.publicKey })).toMatch(
      /^[1-9A-HJ-NP-Za-km-z]+$/
    );
  });
});

describe('checkPublishRequest', () => {
  const base = { service: 'IMAGE', name: 'Alice', identifier: 'x' };

  it('is null without a fee (nothing is signed)', () => {
    expect(checkPublishRequest({ ...base, fee: null })).toBeNull();
    expect(checkPublishRequest({ ...base, fee: undefined })).toBeNull();
  });

  it.each([0, -1, 1.5, NaN, '1000000', {}])('refuses the fee %s', (fee) => {
    expect(() => checkPublishRequest({ ...base, fee })).toThrow(
      'question:message.error.fee_invalid'
    );
  });

  it('refuses a fee above 0.1 QORT, saying the limit', () => {
    expect(() => checkPublishRequest({ ...base, fee: 10000001 })).toThrow(
      'question:message.error.fee_above_limit {"fee":"0.10000001","limit":"0.1"}'
    );
  });

  it('takes 0.1 QORT and a bigint fee', () => {
    expect(checkPublishRequest({ ...base, fee: 10000000 })?.fee).toBe(
      MAX_PUBLISH_FEE_ATOMIC
    );
    expect(checkPublishRequest({ ...base, fee: BigInt(1000000) })?.fee).toBe(
      BigInt(1000000)
    );
  });

  it.each(['FOO', 'image', ''])('refuses the service %j', (service) => {
    const error = (() => {
      try {
        checkPublishRequest({ ...base, service, fee: 1000000 });
      } catch (e) {
        return e as NodeTxRefusedError;
      }
    })();
    expect(error?.reason).toBe('unknown_service');
  });

  it('reads an encoded service the way Core does', () => {
    expect(
      checkPublishRequest({ ...base, service: '%49MAGE', fee: 1 })?.service
    ).toBe(400);
  });

  it('refuses a name over 40 bytes and an identifier over 64 bytes', () => {
    expect(() =>
      checkPublishRequest({ ...base, name: 'ü'.repeat(21), fee: 1 })
    ).toThrow('core:qdn_publish.name_too_long');
    expect(() =>
      checkPublishRequest({ ...base, identifier: 'i'.repeat(65), fee: 1 })
    ).toThrow('core:qdn_publish.identifier_too_long');
    expect(
      checkPublishRequest({ ...base, identifier: 'i'.repeat(64), fee: 1 })
        ?.identifier
    ).toBe('i'.repeat(64));
  });

  it.each([
    ['default', null],
    ['', null],
    ['   ', null],
    [undefined, null],
    [encodeURIComponent('a b/ü'), 'a b/ü'],
    // Blank only after decoding: publishData puts it in the URL, Core keeps it.
    [encodeURIComponent('  '), '  '],
    ['symmetric-qchat-group-12', 'symmetric-qchat-group-12'],
  ])('identifier %j is %j for Core', (identifier, expected) => {
    expect(
      checkPublishRequest({ ...base, identifier, fee: 1 })?.identifier
    ).toBe(expected);
  });
});

describe('checkShownPublishFee', () => {
  it('takes the fee a dialog shows', () => {
    expect(checkShownPublishFee('0.01000000')).toBe(BigInt(1000000));
  });
  it.each(['0', '0.00000000', 'abc', undefined, null])(
    'refuses %j before the dialog',
    (fee) => {
      expect(() => checkShownPublishFee(fee)).toThrow(
        'question:message.error.fee_invalid'
      );
    }
  );
  it('refuses a fee above the limit before the dialog', () => {
    expect(() => checkShownPublishFee('5')).toThrow(
      'question:message.error.fee_above_limit'
    );
  });
});

describe('the service table', () => {
  it('is Core 6.1.9 Service.java', () => {
    expect([...QDN_SERVICE_NUMBERS.entries()]).toEqual([
      ['AUTO_UPDATE', 1],
      ['ARBITRARY_DATA', 100],
      ['QCHAT_ATTACHMENT', 120],
      ['QCHAT_ATTACHMENT_PRIVATE', 121],
      ['ATTACHMENT', 130],
      ['ATTACHMENT_PRIVATE', 131],
      ['FILE', 140],
      ['FILE_PRIVATE', 141],
      ['FILES', 150],
      ['CHAIN_DATA', 160],
      ['WEBSITE', 200],
      ['GIT_REPOSITORY', 300],
      ['IMAGE', 400],
      ['IMAGE_PRIVATE', 401],
      ['THUMBNAIL', 410],
      ['QCHAT_IMAGE', 420],
      ['VIDEO', 500],
      ['VIDEO_PRIVATE', 501],
      ['AUDIO', 600],
      ['AUDIO_PRIVATE', 601],
      ['QCHAT_AUDIO', 610],
      ['QCHAT_VOICE', 620],
      ['VOICE', 630],
      ['VOICE_PRIVATE', 631],
      ['PODCAST', 640],
      ['BLOG', 700],
      ['BLOG_POST', 777],
      ['BLOG_COMMENT', 778],
      ['DOCUMENT', 800],
      ['DOCUMENT_PRIVATE', 801],
      ['LIST', 900],
      ['PLAYLIST', 910],
      ['APP', 1000],
      ['METADATA', 1100],
      ['JSON', 1110],
      ['GIF_REPOSITORY', 1200],
      ['STORE', 1300],
      ['PRODUCT', 1310],
      ['OFFER', 1330],
      ['COUPON', 1340],
      ['CODE', 1400],
      ['PLUGIN', 1410],
      ['EXTENSION', 1420],
      ['GAME', 1500],
      ['ITEM', 1510],
      ['NFT', 1600],
      ['DATABASE', 1700],
      ['SNAPSHOT', 1710],
      ['COMMENT', 1800],
      ['CHAIN_COMMENT', 1810],
      ['MAIL', 1900],
      ['MAIL_PRIVATE', 1901],
      ['MESSAGE', 1910],
      ['MESSAGE_PRIVATE', 1911],
    ]);
  });
});

describe('qappBytesToSign (SIGN_TRANSACTION)', () => {
  /** A PAYMENT: common part, recipient, amount, fee. */
  function paymentBytes(creator: Uint8Array, fee = BigInt(1000000)) {
    const bytes = new Uint8Array(112 + 25 + 8 + 8);
    const view = new DataView(bytes.buffer);
    view.setInt32(0, 2);
    view.setBigInt64(4, BigInt(NOW));
    bytes.set(creator, 80);
    bytes.set(addressBytes(7), 112);
    view.setBigInt64(137, BigInt(5_00000000));
    view.setBigInt64(145, fee);
    return bytes;
  }
  /** Core's decode of paymentBytes. */
  const shownPayment = {
    type: 'PAYMENT',
    fee: '0.01000000',
    recipient: addressOf(7),
    amount: '5.00000000',
  };
  const echoConvert = vi.fn(async (unsigned58: string) => unsigned58);

  it('signs a PAYMENT over the app’s own bytes, after convert agrees', async () => {
    echoConvert.mockClear();
    const bytes = paymentBytes(KEYS.publicKey);
    const result = await qappBytesToSign(Base58.encode(bytes), {
      ownPublicKey: KEYS.publicKey,
      shown: shownPayment,
      nodeConvert: echoConvert,
    });
    expect(result.unsigned).toEqual(bytes);
    expect(result.bytesToSign).toEqual(bytes);
    expect(echoConvert).toHaveBeenCalledTimes(1);
  });

  it('signs an ARBITRARY over the recipe bytes', async () => {
    const tx = honestTx();
    const result = await qappBytesToSign(b58(tx), {
      ownPublicKey: KEYS.publicKey,
      shown: { type: 'ARBITRARY', fee: '0.01' },
      nodeConvert: coreConvert,
    });
    expect(result.bytesToSign).toEqual(arbitraryBytesForSigning(tx));
  });

  it('refuses when convert answers other bytes', async () => {
    const error = await refusalOf(() =>
      qappBytesToSign(Base58.encode(paymentBytes(KEYS.publicKey)), {
        ownPublicKey: KEYS.publicKey,
        shown: shownPayment,
        nodeConvert: async () =>
          Base58.encode(paymentBytes(KEYS.publicKey, BigInt(2))),
      })
    );
    expect(error.reason).toBe('convert');
  });

  it("refuses another account's transaction", async () => {
    const error = await refusalOf(() =>
      qappBytesToSign(Base58.encode(paymentBytes(OTHER.publicKey)), {
        ownPublicKey: KEYS.publicKey,
        shown: shownPayment,
        nodeConvert: echoConvert,
      })
    );
    expect(error.reason).toBe('creator');
    expect(error.message).toBe('core:qdn_publish.tx_other_account');
  });

  it.each<[string, unknown]>([
    ['another type', { type: 'CREATE_GROUP', fee: '0.01' }],
    ['another fee', { type: 'PAYMENT', fee: '0.001' }],
    ['no fee', { type: 'PAYMENT' }],
    ['nothing', null],
  ])(
    'refuses bytes that are not what the dialog showed: %s',
    async (_l, shown) => {
      const error = await refusalOf(() =>
        qappBytesToSign(Base58.encode(paymentBytes(KEYS.publicKey)), {
          ownPublicKey: KEYS.publicKey,
          shown: shown as never,
          nodeConvert: echoConvert,
        })
      );
      expect(error.reason).toBe('shown');
      expect(error.message).toBe('core:qdn_publish.tx_not_as_shown');
    }
  );

  it.each<[string, unknown]>([
    ["'BYTES' (4 bytes)", 'BYTES'],
    [
      '120 bytes of GENESIS',
      Base58.encode(
        new Uint8Array(120).fill(0).map((_, i) => (i === 3 ? 1 : 0))
      ),
    ],
    [
      'an ARBITRARY with a trailing byte',
      Base58.encode(new Uint8Array([...serializeArbitraryTx(honestTx()), 0])),
    ],
    ['not Base58', 'UNSIGNED_BYTES'],
    ['a number', 12345],
  ])('refuses %s as undecodable', async (_l, unsigned) => {
    const error = await refusalOf(() =>
      qappBytesToSign(unsigned, {
        ownPublicKey: KEYS.publicKey,
        shown: shownPayment,
        nodeConvert: echoConvert,
      })
    );
    expect(error.message).toBe('question:message.error.decode_transaction');
  });

  it('refuses a transaction too large to sign, before decoding it', async () => {
    const error = await refusalOf(() =>
      checkQappTransaction('2'.repeat(65537), {
        ownPublicKey: KEYS.publicKey,
        shown: shownPayment,
      })
    );
    expect(error.reason).toBe('size');
    expect(error.message).toBe('core:qdn_publish.tx_too_large');
  });

  it('refuses after approval when the account changed meanwhile', async () => {
    const checked = checkQappTransaction(
      Base58.encode(paymentBytes(KEYS.publicKey)),
      { ownPublicKey: KEYS.publicKey, shown: shownPayment }
    );
    const error = await refusalOf(() =>
      confirmQappTransaction(checked, {
        ownPublicKey: OTHER.publicKey,
        nodeConvert: echoConvert,
      })
    );
    expect(error.reason).toBe('creator');
  });

  it('sends the app’s own text to convert, as it came', async () => {
    echoConvert.mockClear();
    const text = Base58.encode(paymentBytes(KEYS.publicKey));
    await qappBytesToSign(text, {
      ownPublicKey: KEYS.publicKey,
      shown: shownPayment,
      nodeConvert: echoConvert,
    });
    expect(echoConvert).toHaveBeenCalledWith(text);
  });

  it('hands the dialog what a PAYMENT’s bytes move', () => {
    const checked = checkQappTransaction(
      Base58.encode(paymentBytes(KEYS.publicKey)),
      { ownPublicKey: KEYS.publicKey, shown: shownPayment }
    );
    expect(checked.transfer).toEqual({
      type: 2,
      recipient: addressOf(7),
      amount: BigInt(5_00000000),
      assetId: null,
      fee: BigInt(1000000),
    });
    expect(Object.isFrozen(checked.transfer)).toBe(true);
    expect(checked.feeChecked).toBe(true);
  });

  /** A TRANSFER_ASSET of 2.5 of asset 42 to addressOf(9). */
  const assetBytes = (assetId = BigInt(42)) =>
    transferAssetTxBytes({
      creatorPublicKey: KEYS.publicKey,
      recipient: addressBytes(9),
      assetId,
      amount: BigInt(250000000),
    });
  /** Core's decode of assetBytes(). */
  const shownAsset = {
    type: 'TRANSFER_ASSET',
    fee: '0.01000000',
    recipient: addressOf(9),
    assetId: 42,
    amount: '2.50000000',
  };

  it('hands the dialog what a TRANSFER_ASSET’s bytes move', () => {
    const checked = checkQappTransaction(Base58.encode(assetBytes()), {
      ownPublicKey: KEYS.publicKey,
      shown: shownAsset,
    });
    expect(checked.transfer).toEqual({
      type: 12,
      recipient: addressOf(9),
      amount: BigInt(250000000),
      assetId: BigInt(42),
      fee: BigInt(1000000),
    });
  });

  it('hands no transfer for other types', () => {
    const checked = checkQappTransaction(b58(honestTx()), {
      ownPublicKey: KEYS.publicKey,
      shown: { type: 'ARBITRARY', fee: '0.01' },
    });
    expect(checked.transfer).toBeNull();
    expect(checked.feeChecked).toBe(true);
  });

  it('says a CHAT’s fee was not matched with the decode', () => {
    // GO does not read a CHAT's fee: its chat reference is written after it.
    const chat = paymentTxBytes({ type: 18, creatorPublicKey: KEYS.publicKey });
    const checked = checkQappTransaction(Base58.encode(chat), {
      ownPublicKey: KEYS.publicKey,
      shown: { type: 'CHAT', fee: '9' },
    });
    expect(checked.feeChecked).toBe(false);
    expect(checked.transfer).toBeNull();
  });

  it.each<[string, Record<string, unknown>]>([
    ['the same recipient and amount', {}],
    ['the amount without its zeros', { amount: '5' }],
  ])('signs a PAYMENT whose decode has %s', async (_l, extra) => {
    const bytes = paymentBytes(KEYS.publicKey);
    const result = await qappBytesToSign(Base58.encode(bytes), {
      ownPublicKey: KEYS.publicKey,
      shown: { ...shownPayment, ...extra },
      nodeConvert: echoConvert,
    });
    expect(result.bytesToSign).toEqual(bytes);
  });

  it.each(['2.5', '2.50', '2.50000000'])(
    'signs a PAYMENT of 2.5 QORT the node decodes as "%s"',
    async (amount) => {
      const bytes = paymentTxBytes({
        creatorPublicKey: KEYS.publicKey,
        amount: BigInt(250000000),
      });
      const result = await qappBytesToSign(Base58.encode(bytes), {
        ownPublicKey: KEYS.publicKey,
        shown: { ...shownPayment, amount },
        nodeConvert: echoConvert,
      });
      expect(result.bytesToSign).toEqual(bytes);
    }
  );

  it.each<[string, Record<string, unknown>]>([
    ['another recipient', { recipient: addressOf(8) }],
    ['no recipient', { recipient: undefined }],
    ['no recipient (null)', { recipient: null }],
    ['another amount', { amount: '50.00000000' }],
    ['one unit more', { amount: '5.00000001' }],
    ['a tenth more', { amount: '5.1' }],
    ['nine decimal places', { amount: '5.000000000' }],
    ['an amount as a number', { amount: 5 }],
    ['an amount in another form', { amount: '5e0' }],
    ['no amount', { amount: undefined }],
    ['no amount (null)', { amount: null }],
  ])(
    'refuses a PAYMENT the node decodes with %s, before the dialog',
    async (_l, extra) => {
      const nodeConvert = vi.fn(async (unsigned58: string) => unsigned58);
      const error = await refusalOf(() =>
        qappBytesToSign(Base58.encode(paymentBytes(KEYS.publicKey)), {
          ownPublicKey: KEYS.publicKey,
          shown: { ...shownPayment, ...extra },
          nodeConvert,
        })
      );
      expect(error.reason).toBe('decode');
      expect(error.message).toBe('core:qdn_publish.node_tx_unconfirmed');
      expect(nodeConvert).not.toHaveBeenCalled();
    }
  );

  it.each<[string, Record<string, unknown>]>([
    ['the same recipient, asset and amount', {}],
    ['the amount without its zeros', { amount: '2.5' }],
    ['the asset id as text', { assetId: '42' }],
  ])('signs a TRANSFER_ASSET whose decode has %s', async (_l, extra) => {
    const bytes = assetBytes();
    const result = await qappBytesToSign(Base58.encode(bytes), {
      ownPublicKey: KEYS.publicKey,
      shown: { ...shownAsset, ...extra },
      nodeConvert: echoConvert,
    });
    expect(result.bytesToSign).toEqual(bytes);
  });

  it.each<[string, Record<string, unknown>]>([
    ['another recipient', { recipient: addressOf(7) }],
    ['no recipient', { recipient: undefined }],
    ['another asset', { assetId: 43 }],
    ['QORT as the asset', { assetId: 0 }],
    ['no asset', { assetId: undefined }],
    ['an asset id with a fraction', { assetId: 42.5 }],
    ['a negative asset id', { assetId: -42 }],
    ['an asset id in another form', { assetId: '4.2e1' }],
    ['another amount', { amount: '25.00000000' }],
    ['the amount as a number', { amount: 2.5 }],
    ['no amount', { amount: undefined }],
  ])(
    'refuses a TRANSFER_ASSET the node decodes with %s, before the dialog',
    async (_l, extra) => {
      const nodeConvert = vi.fn(async (unsigned58: string) => unsigned58);
      const error = await refusalOf(() =>
        qappBytesToSign(Base58.encode(assetBytes()), {
          ownPublicKey: KEYS.publicKey,
          shown: { ...shownAsset, ...extra },
          nodeConvert,
        })
      );
      expect(error.reason).toBe('decode');
      expect(error.message).toBe('core:qdn_publish.node_tx_unconfirmed');
      expect(nodeConvert).not.toHaveBeenCalled();
    }
  );

  it('compares an asset id beyond 2^53 exactly', () => {
    const bytes = Base58.encode(assetBytes(BigInt('9007199254740993')));
    const options = (assetId: unknown) => ({
      ownPublicKey: KEYS.publicKey,
      shown: { ...shownAsset, assetId },
    });
    expect(
      checkQappTransaction(bytes, options('9007199254740993')).transfer?.assetId
    ).toBe(BigInt('9007199254740993'));
    // As a JSON number it reads as ...992, so it cannot be confirmed.
    expect(
      refusalOfSync(() =>
        checkQappTransaction(bytes, options(Number('9007199254740993')))
      ).reason
    ).toBe('decode');
  });

  it.each<[string, Uint8Array]>([
    [
      'a PAYMENT to a bad address',
      paymentTxBytes({
        creatorPublicKey: KEYS.publicKey,
        recipient: new Uint8Array(25).fill(58),
      }),
    ],
    [
      'a PAYMENT of nothing',
      paymentTxBytes({ creatorPublicKey: KEYS.publicKey, amount: BigInt(0) }),
    ],
    [
      'a PAYMENT with a negative fee',
      paymentTxBytes({ creatorPublicKey: KEYS.publicKey, fee: BigInt(-1) }),
    ],
    [
      'a PAYMENT with a trailing byte',
      Uint8Array.from([
        ...paymentTxBytes({ creatorPublicKey: KEYS.publicKey }),
        0,
      ]),
    ],
    [
      'a TRANSFER_ASSET of a negative asset',
      transferAssetTxBytes({
        creatorPublicKey: KEYS.publicKey,
        assetId: BigInt(-1),
      }),
    ],
    [
      'a TRANSFER_ASSET written as a PAYMENT',
      paymentTxBytes({ type: 12, creatorPublicKey: KEYS.publicKey }),
    ],
  ])('refuses %s as undecodable', (_l, bytes) => {
    const shownType = new DataView(bytes.buffer).getInt32(0) === 2;
    const error = refusalOfSync(() =>
      checkQappTransaction(Base58.encode(bytes), {
        ownPublicKey: KEYS.publicKey,
        shown: {
          type: shownType ? 'PAYMENT' : 'TRANSFER_ASSET',
          fee: '0.01',
        },
      })
    );
    expect(error.message).toBe('question:message.error.decode_transaction');
  });

  it('refuses a transfer whose own fee is above 1 QORT, in words for a transaction', () => {
    const bytes = transferAssetTxBytes({
      creatorPublicKey: KEYS.publicKey,
      fee: BigInt(100000001),
    });
    const error = refusalOfSync(() =>
      checkQappTransaction(Base58.encode(bytes), {
        ownPublicKey: KEYS.publicKey,
        shown: { type: 'TRANSFER_ASSET', fee: '1.00000001' },
      })
    );
    expect(error.reason).toBe('fee_limit');
    expect(error.message).toBe(
      'core:qdn_publish.tx_fee_above_limit {"fee":"1.00000001","limit":"1"}'
    );
  });

  it.each<[string, Uint8Array, string, string]>([
    [
      'a PAYMENT at exactly 1 QORT',
      paymentTxBytes({
        creatorPublicKey: KEYS.publicKey,
        fee: BigInt(100000000),
      }),
      'PAYMENT',
      '1.00000000',
    ],
    [
      'a TRANSFER_ASSET at exactly 1 QORT',
      transferAssetTxBytes({
        creatorPublicKey: KEYS.publicKey,
        fee: BigInt(100000000),
      }),
      'TRANSFER_ASSET',
      '1.00000000',
    ],
    [
      'a PAYMENT with no fee',
      paymentTxBytes({ creatorPublicKey: KEYS.publicKey, fee: BigInt(0) }),
      'PAYMENT',
      '0.00000000',
    ],
  ])('takes the fee of %s', (_l, bytes, type, feeText) => {
    const fee = new DataView(bytes.buffer).getBigInt64(bytes.length - 8);
    const checked = checkQappTransaction(Base58.encode(bytes), {
      ownPublicKey: KEYS.publicKey,
      shown: {
        type,
        fee: feeText,
        recipient: addressOf(7),
        amount: '5.00000000',
        assetId: 0,
      },
    });
    expect(checked.transfer?.fee).toBe(fee);
  });

  it('holds no other type to the transfer fee ceiling', () => {
    const joinGroup = paymentTxBytes({
      type: 31,
      creatorPublicKey: KEYS.publicKey,
      fee: BigInt(500000000),
    });
    const checked = checkQappTransaction(Base58.encode(joinGroup), {
      ownPublicKey: KEYS.publicKey,
      shown: { type: 'JOIN_GROUP', fee: '5.00000000' },
    });
    expect(checked.transfer).toBeNull();
  });

  it('a refusal is recognised by its code', () => {
    expect(isNodeTxRefusal(new NodeTxRefusedError('x', 'y'))).toBe(true);
    expect(isNodeTxRefusal({ code: 'NODE_TX_REFUSED' })).toBe(true);
    expect(isNodeTxRefusal(new Error('x'))).toBe(false);
    expect(isNodeTxRefusal(null)).toBe(false);
  });
});

describe('i18n', () => {
  const keys = [
    'clock_off',
    'identifier_too_long',
    'name_not_yours',
    'name_too_long',
    'node_changed_transaction',
    'node_tx_unconfirmed',
    'tx_fee_above_limit',
    'tx_not_as_shown',
    'tx_other_account',
    'tx_too_large',
    'unknown_service',
  ];
  const langs = [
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
  const placeholders = (text: string) =>
    (text.match(/\{\{\s*\w+\s*\}\}/g) || [])
      .map((p) => p.replace(/\s/g, ''))
      .sort();

  it.each(langs)('%s has every refusal text, translated', async (lang) => {
    const locale = (await import(`../i18n/locales/${lang}/core.json`)).default;
    for (const key of keys) {
      const source = (en.qdn_publish as Record<string, string>)[key];
      const text = locale.qdn_publish[key];
      expect(text, key).toBeTruthy();
      expect(text, key).not.toBe(source);
      expect(placeholders(text), key).toEqual(placeholders(source));
    }
  });
});

describe('the time a node’s publish is held against', () => {
  afterEach(() => {
    clock.offsetMs = 0;
    clock.state = null;
  });
  const HOUR = 3_600_000;
  /** The phone is behind, GO’s time is Date.now(). */
  const corrected = (hoursBehind: number, confirmed: boolean) => {
    const offsetMs = -hoursBehind * HOUR;
    clock.offsetMs = offsetMs;
    clock.state = {
      offsetMs,
      measuredOffsetMs: offsetMs,
      confirmed,
      autoTime: false,
      rev: 2,
    };
  };
  const signNow = () =>
    publishBytesToSign(
      b58(honestTx({ timestamp: BigInt(Date.now() + HOUR) })),
      {
        request: request(),
        publicKey: KEYS.publicKey,
        nodeConvert: coreConvert,
      }
    );

  it('is GO’s time once a second node confirmed it', async () => {
    corrected(2.5, true);
    await expect(signNow()).resolves.toEqual(expect.any(String));
  });

  it('stays the phone’s while only the node in use says so', async () => {
    corrected(2.5, false);
    expect((await refusalOf(signNow)).reason).toBe('timestamp');
  });
});
