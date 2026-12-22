import { describe, expect, it, vi } from 'vitest';

// Addresses need the real SHA-256 (the global test setup mocks asmcrypto).
vi.mock('asmcrypto.js/asmcrypto.all.js', async (importOriginal) =>
  importOriginal()
);
vi.mock('i18next', () => ({
  default: {
    t: (key: string) => key,
  },
}));

import nacl from 'tweetnacl';
import Base58Untyped from '../encryption/Base58';
import publicKeyToAddressUntyped from '../utils/generateWallet/publicKeyToAddress';
import vectors from './__fixtures__/tradeTxVectors.json';
import { deployAtBytes, messageBytes } from './__fixtures__/makeTradeTx';
import { NodeTxRefusedError } from './nodeTxCheck';
import { InvalidAmountError } from './paymentSafety';
import {
  cancelMessageData,
  checkCancelOrderTx,
  checkSellOrderTx,
  checkShownCancelFee,
  MAX_CANCEL_FEE_ATOMIC,
  SELL_ORDER_FEE_ATOMIC,
  sellOrderAmounts,
} from './tradeBotTxCheck';

const Base58 = Base58Untyped as unknown as {
  encode(bytes: Uint8Array): string;
  decode(text: string): Uint8Array;
};
const publicKeyToAddress = publicKeyToAddressUntyped as unknown as (
  key: Uint8Array,
  qora?: boolean
) => string;

const PAIR = nacl.sign.keyPair();
const OWN = PAIR.publicKey;
const OTHER = nacl.sign.keyPair().publicKey;
const NOW = Date.now();
const HOUR = 60 * 60 * 1000;
const FUNDING = BigInt(5_601_000_000);

const AT = new Uint8Array(25).fill(23);
AT[0] = 23; // AT addresses start with 'A'
const AT_ADDRESS = Base58.encode(AT);

function refusal(run: () => unknown): NodeTxRefusedError {
  try {
    run();
  } catch (error) {
    if (error instanceof NodeTxRefusedError) return error;
    throw error;
  }
  throw new Error('not refused');
}

/** A PAYMENT of 1,000 QORT from this key: the transaction a node must not get signed. */
function paymentBytes(creator: Uint8Array) {
  const bytes = new Uint8Array(112 + 25 + 8 + 8);
  const view = new DataView(bytes.buffer);
  view.setInt32(0, 2);
  view.setBigInt64(4, BigInt(NOW));
  bytes.set(creator, 80);
  bytes.set(new Uint8Array(25).fill(58), 112);
  view.setBigInt64(137, BigInt(100_000_000_000));
  view.setBigInt64(145, BigInt(1_000_000));
  return bytes;
}

const sell = (overrides: Parameters<typeof deployAtBytes>[0] = {}) =>
  Base58.encode(
    deployAtBytes({
      creatorPublicKey: OWN,
      timestamp: BigInt(NOW),
      amount: FUNDING,
      ...overrides,
    })
  );

const checkSell = (unsigned58: unknown) =>
  checkSellOrderTx(unsigned58, {
    ownPublicKey: OWN,
    fundingAtomic: FUNDING,
    now: NOW,
  });

const cancel = (overrides: Parameters<typeof messageBytes>[0] = {}) =>
  Base58.encode(
    messageBytes({
      creatorPublicKey: OWN,
      timestamp: BigInt(NOW),
      recipient: AT,
      data: cancelMessageData(OWN),
      ...overrides,
    })
  );

const checkCancel = (unsigned58: unknown, shownFeeAtomic = BigInt(1_000_000)) =>
  checkCancelOrderTx(unsigned58, {
    ownPublicKey: OWN,
    atAddress: AT_ADDRESS,
    shownFeeAtomic,
    now: NOW,
  });

describe('sell order (DEPLOY_AT)', () => {
  it('returns the node’s bytes when they are what GO asked for', () => {
    const unsigned58 = sell();
    expect(checkSell(unsigned58)).toEqual(Base58.decode(unsigned58));
  });

  it('accepts a real mainnet sell order', () => {
    const vector = vectors.deployAt[0];
    const unsigned = Base58.decode(vector.unsigned58);
    const timestamp = Number(new DataView(unsigned.buffer).getBigInt64(4));
    expect(
      checkSellOrderTx(vector.unsigned58, {
        ownPublicKey: Base58.decode(vector.creator58),
        fundingAtomic: BigInt(vector.amountAtomic),
        now: timestamp + 1000,
      })
    ).toEqual(unsigned);
  });

  it.each([
    [
      'a PAYMENT of the balance',
      () => Base58.encode(paymentBytes(OWN)),
      'type',
    ],
    ['a cancel MESSAGE', () => cancel(), 'type'],
    ['another creator', () => sell({ creatorPublicKey: OTHER }), 'creator'],
    [
      'a day old',
      () => sell({ timestamp: BigInt(NOW - 25 * HOUR) }),
      'timestamp',
    ],
    [
      '4 h ahead',
      () => sell({ timestamp: BigInt(NOW + 4 * HOUR) }),
      'timestamp',
    ],
    ['in a group', () => sell({ txGroupId: 5 }), 'group'],
    ['funded with another asset', () => sell({ assetId: BigInt(1) }), 'asset'],
    [
      'funded with 1e-8 more',
      () => sell({ amount: FUNDING + BigInt(1) }),
      'amount',
    ],
    [
      'funded with 1e-8 less',
      () => sell({ amount: FUNDING - BigInt(1) }),
      'amount',
    ],
    [
      'a fee above the dialog',
      () => sell({ fee: SELL_ORDER_FEE_ATOMIC + BigInt(1) }),
      'fee',
    ],
    ['no fee', () => sell({ fee: BigInt(0) }), 'fee'],
    ['a negative fee', () => sell({ fee: BigInt(-1) }), 'fee'],
    [
      'a trailing byte',
      () => Base58.encode(new Uint8Array([...Base58.decode(sell()), 0])),
      'trailing',
    ],
    ['not Base58', () => 'UNSIGNED_BYTES', 'base58'],
    ['a JSON error', () => '{"error":1201}', 'base58'],
    ['too long', () => '2'.repeat(8193), 'base58'],
  ])('signs nothing for %s', (_label, make, reason) => {
    const error = refusal(() => checkSell(make()));
    expect(error.reason).toBe(reason);
    expect(error.message).toBe(
      reason === 'creator'
        ? 'core:qdn_publish.tx_other_account'
        : reason === 'timestamp'
          ? 'core:qdn_publish.clock_off'
          : 'core:qdn_publish.node_changed_transaction'
    );
  });

  it('accepts a fee below the dialog’s', () => {
    expect(() => checkSell(sell({ fee: BigInt(1_000_000) }))).not.toThrow();
  });
});

describe('sell order amounts', () => {
  it.each([
    ['123.45', '123.45', 123.45, 123.46, BigInt(12_346_000_000)],
    [1, '1', 1, 1.01, BigInt(101_000_000)],
    ['56', '56', 56, 56.01, BigInt(5_601_000_000)],
    [0.1, '0.1', 0.1, 0.11, BigInt(11_000_000)],
    [' 2.5 ', '2.5', 2.5, 2.51, BigInt(251_000_000)],
  ])('%s', (input, text, qort, funding, atomic) => {
    const amounts = sellOrderAmounts(input);
    expect(amounts.qortText).toBe(text);
    expect(amounts.qortAmount).toBe(qort);
    expect(amounts.fundingQortAmount).toBe(funding);
    expect(amounts.fundingAtomic).toBe(atomic);
  });

  it('sends Core exact decimals where a float sum would not be', () => {
    // parseFloat(123.45) + 0.01 is 123.46000000000001, which Core refuses.
    expect(JSON.stringify(123.45 + 0.01)).toBe('123.46000000000001');
    const { qortAmount, fundingQortAmount } = sellOrderAmounts('123.45');
    const body = JSON.stringify({ qortAmount, fundingQortAmount });
    expect(body).toContain('"fundingQortAmount":123.46');
    expect(body).not.toContain('123.46000000000001');
  });

  it.each([
    ['nothing', undefined],
    ['zero', 0],
    ['negative', -1],
    ['text', 'abc'],
    ['9 places', '1.123456789'],
    ['above what a number holds exactly', '90071992.54740991'],
  ])('refuses %s', (_label, input) => {
    expect(() => sellOrderAmounts(input)).toThrow(InvalidAmountError);
  });
});

describe('cancel (MESSAGE)', () => {
  it('returns the node’s bytes when they are what GO asked for', () => {
    const unsigned58 = cancel();
    expect(checkCancel(unsigned58)).toEqual(Base58.decode(unsigned58));
  });

  it('accepts the proof-of-work form (fee 0, a nonce)', () => {
    expect(() =>
      checkCancel(cancel({ fee: BigInt(0), nonce: 123456 }))
    ).not.toThrow();
  });

  it('accepts a real mainnet cancel', () => {
    const vector = vectors.cancelMessage[0];
    const unsigned = Base58.decode(vector.unsigned58);
    const timestamp = Number(new DataView(unsigned.buffer).getBigInt64(4));
    expect(
      checkCancelOrderTx(vector.unsigned58, {
        ownPublicKey: Base58.decode(vector.creator58),
        atAddress: vector.atAddress,
        shownFeeAtomic: BigInt(vector.feeAtomic),
        now: timestamp + 1000,
      })
    ).toEqual(unsigned);
  });

  it('works out Core’s cancel data from the key', () => {
    const vector = vectors.cancelMessage[0];
    const data = cancelMessageData(Base58.decode(vector.creator58));
    expect(data.slice(0, 25)).toEqual(Base58.decode(vector.creatorAddress));
    expect(data.slice(25)).toEqual(new Uint8Array(7));
    expect(publicKeyToAddress(OWN, false)).toBe(
      Base58.encode(cancelMessageData(OWN).slice(0, 25))
    );
  });

  const OTHER_AT = new Uint8Array(25).fill(24);
  it.each([
    [
      'a PAYMENT of the balance',
      () => Base58.encode(paymentBytes(OWN)),
      'type',
    ],
    ['a sell order', () => sell(), 'type'],
    ['another sender', () => cancel({ creatorPublicKey: OTHER }), 'creator'],
    [
      'a day old',
      () => cancel({ timestamp: BigInt(NOW - 25 * HOUR) }),
      'timestamp',
    ],
    ['in a group', () => cancel({ txGroupId: 1 }), 'group'],
    ['to another AT', () => cancel({ recipient: OTHER_AT }), 'recipient'],
    ['to no one', () => cancel({ recipient: null }), 'recipient'],
    ['sending QORT', () => cancel({ amount: BigInt(1) }), 'amount'],
    [
      'sending an asset',
      () => cancel({ amount: BigInt(1), assetId: BigInt(2) }),
      'amount',
    ],
    ['encrypted', () => cancel({ isEncrypted: 1 }), 'flags'],
    ['as text', () => cancel({ isText: 1 }), 'flags'],
    ['other data', () => cancel({ data: new Uint8Array(32).fill(9) }), 'data'],
    [
      'another account’s cancel',
      () => cancel({ data: cancelMessageData(OTHER) }),
      'data',
    ],
    ['no data', () => cancel({ data: new Uint8Array(0) }), 'data'],
    ['a fee above the dialog', () => cancel({ fee: BigInt(1_000_001) }), 'fee'],
    ['a negative fee', () => cancel({ fee: BigInt(-1) }), 'fee'],
    ['not Base58', () => 'nope_', 'base58'],
  ])('signs nothing for %s', (_label, make, reason) => {
    expect(refusal(() => checkCancel(make())).reason).toBe(reason);
  });

  it.each([
    ['not Base58', 'A0OIl'],
    ['too short', Base58.encode(AT.slice(0, 24))],
    ['missing', undefined],
  ])('signs nothing when the AT address is %s', (_label, atAddress) => {
    const error = refusal(() =>
      checkCancelOrderTx(cancel(), {
        ownPublicKey: OWN,
        atAddress,
        shownFeeAtomic: BigInt(1_000_000),
        now: NOW,
      })
    );
    expect(error.reason).toBe('recipient');
  });
});

describe('the cancel fee the dialog shows', () => {
  it('is read in 1e-8 QORT', () => {
    expect(checkShownCancelFee('0.01000000')).toBe(BigInt(1_000_000));
    expect(checkShownCancelFee('0')).toBe(BigInt(0));
    expect(checkShownCancelFee('0.10000000')).toBe(MAX_CANCEL_FEE_ATOMIC);
  });

  it.each(['0.10000001', '1000.00000000', '90000000.00000000'])(
    'refuses %s, above the limit, before the dialog',
    (fee) => {
      const error = refusal(() => checkShownCancelFee(fee));
      expect(error.reason).toBe('fee_limit');
      expect(error.message).toBe('question:message.error.fee_above_limit');
    }
  );

  it.each([undefined, 'NaN', '-0.01', '0.000000001'])(
    'refuses %s before the dialog',
    (fee) => {
      const error = refusal(() => checkShownCancelFee(fee));
      expect(error.reason).toBe('fee_invalid');
      expect(error.message).toBe('question:message.error.fee_invalid');
    }
  );
});
