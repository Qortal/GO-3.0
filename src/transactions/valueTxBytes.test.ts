import { describe, expect, it, vi } from 'vitest';

// src/test/setup.ts stubs asmcrypto out; address checks need the real SHA-256.
vi.mock('asmcrypto.js/asmcrypto.all.js', async (importOriginal) =>
  importOriginal()
);

import nacl from 'tweetnacl';
import {
  addressBytes,
  addressOf,
  AT_VERSION,
  paymentTxBytes,
  transferAssetTxBytes,
} from './__fixtures__/makeValueTx';
import { bytesForSigning, TxBytesError } from './arbitraryTxBytes';
import { createTransaction } from './transactions';
import {
  parsePaymentTx,
  parseTransferAssetTx,
  readValueTransfer,
} from './valueTxBytes';

const KEYS = nacl.sign.keyPair();
const REFERENCE = new Uint8Array(64).fill(9);
const TIMESTAMP = 1764400000000;

function problemOf(run: () => unknown): string | null {
  try {
    run();
    return null;
  } catch (error) {
    if (error instanceof TxBytesError) return error.problem;
    throw error;
  }
}

/** The unsigned bytes GO's own builder writes. */
function built(type: 2 | 12, params: Record<string, unknown>): Uint8Array {
  const tx = createTransaction(
    type,
    { publicKey: KEYS.publicKey, privateKey: KEYS.secretKey },
    { lastReference: REFERENCE, timestamp: TIMESTAMP, ...params }
  );
  return Uint8Array.from(tx.generateBase());
}

describe('PAYMENT from GO’s builder', () => {
  it('reads recipient, amount and fee, 153 bytes in all', () => {
    const recipient = addressOf(11);
    const bytes = built(2, { recipient, amount: 2.5, fee: 0.01 });

    expect(bytes).toHaveLength(153);
    const tx = parsePaymentTx(bytes);
    expect(tx.recipient).toBe(recipient);
    expect(tx.amount).toBe(BigInt(250000000));
    expect(tx.fee).toBe(BigInt(1000000));
    expect(tx.timestamp).toBe(BigInt(TIMESTAMP));
    expect(tx.txGroupId).toBe(0);
    expect(tx.reference).toEqual(REFERENCE);
    expect(tx.creatorPublicKey).toEqual(KEYS.publicKey);
    // Signed over the unsigned bytes as they are.
    expect(bytesForSigning(bytes)).toEqual(bytes);
  });

  it('is what the hand-written fixture writes', () => {
    const bytes = built(2, { recipient: addressOf(7), amount: 5, fee: 0.01 });
    expect(bytes).toEqual(
      paymentTxBytes({
        timestamp: BigInt(TIMESTAMP),
        reference: REFERENCE,
        creatorPublicKey: KEYS.publicKey,
      })
    );
  });

  it('takes an AT ("A…") recipient', () => {
    const crowdfund = addressOf(12, AT_VERSION);
    expect(crowdfund.startsWith('A')).toBe(true);
    const bytes = built(2, { recipient: crowdfund, amount: 1, fee: 0.01 });
    expect(parsePaymentTx(bytes).recipient).toBe(crowdfund);
  });

  it('reads the smallest amount and a zero fee', () => {
    const tx = parsePaymentTx(
      paymentTxBytes({ amount: BigInt(1), fee: BigInt(0) })
    );
    expect(tx.amount).toBe(BigInt(1));
    expect(tx.fee).toBe(BigInt(0));
  });
});

describe('TRANSFER_ASSET from GO’s builder', () => {
  it('reads recipient, asset id, amount and fee, 161 bytes in all', () => {
    const recipient = addressOf(13);
    const bytes = built(12, { recipient, assetId: 1, amount: 2.5, fee: 0.01 });

    expect(bytes).toHaveLength(161);
    const tx = parseTransferAssetTx(bytes);
    expect(tx.recipient).toBe(recipient);
    expect(tx.assetId).toBe(BigInt(1));
    expect(tx.amount).toBe(BigInt(250000000));
    expect(tx.fee).toBe(BigInt(1000000));
    expect(tx.creatorPublicKey).toEqual(KEYS.publicKey);
    expect(bytesForSigning(bytes)).toEqual(bytes);
  });

  it('is what the hand-written fixture writes', () => {
    const bytes = built(12, {
      recipient: addressOf(7),
      assetId: 0,
      amount: 5,
      fee: 0.01,
    });
    expect(bytes).toEqual(
      transferAssetTxBytes({
        timestamp: BigInt(TIMESTAMP),
        reference: REFERENCE,
        creatorPublicKey: KEYS.publicKey,
      })
    );
  });

  it('takes asset 0 (QORT) and an asset id above 2^53', () => {
    expect(parseTransferAssetTx(transferAssetTxBytes()).assetId).toBe(
      BigInt(0)
    );
    const big = BigInt('9007199254740993');
    expect(
      parseTransferAssetTx(transferAssetTxBytes({ assetId: big })).assetId
    ).toBe(big);
  });
});

describe('strict parse', () => {
  const payment = paymentTxBytes();
  const transfer = transferAssetTxBytes();

  it.each<[string, () => unknown, string]>([
    ['empty', () => parsePaymentTx(new Uint8Array(0)), 'short'],
    ['3 bytes', () => parseTransferAssetTx(new Uint8Array(3)), 'short'],
    [
      'a PAYMENT cut short',
      () => parsePaymentTx(payment.slice(0, 152)),
      'parse',
    ],
    [
      'a TRANSFER_ASSET cut short',
      () => parseTransferAssetTx(transfer.slice(0, 160)),
      'parse',
    ],
    [
      'a PAYMENT with a trailing byte',
      () => parsePaymentTx(Uint8Array.from([...payment, 0])),
      'trailing',
    ],
    [
      'a TRANSFER_ASSET with a trailing byte',
      () => parseTransferAssetTx(Uint8Array.from([...transfer, 0])),
      'trailing',
    ],
    ['a TRANSFER_ASSET as a PAYMENT', () => parsePaymentTx(transfer), 'type'],
    [
      'a PAYMENT as a TRANSFER_ASSET',
      () => parseTransferAssetTx(payment),
      'type',
    ],
    [
      'a recipient with a bad checksum',
      () => {
        const recipient = addressBytes(7);
        recipient[24] ^= 1;
        return parsePaymentTx(paymentTxBytes({ recipient }));
      },
      'parse',
    ],
    [
      'a recipient of another version',
      () => parsePaymentTx(paymentTxBytes({ recipient: addressBytes(7, 0) })),
      'parse',
    ],
    [
      'an asset transfer to a bad recipient',
      () =>
        parseTransferAssetTx(
          transferAssetTxBytes({ recipient: new Uint8Array(25).fill(58) })
        ),
      'parse',
    ],
    [
      'a zero amount',
      () => parsePaymentTx(paymentTxBytes({ amount: BigInt(0) })),
      'parse',
    ],
    [
      'a negative amount',
      () => parsePaymentTx(paymentTxBytes({ amount: BigInt(-500000000) })),
      'parse',
    ],
    [
      'a zero asset amount',
      () => parseTransferAssetTx(transferAssetTxBytes({ amount: BigInt(0) })),
      'parse',
    ],
    [
      'a negative asset amount',
      () => parseTransferAssetTx(transferAssetTxBytes({ amount: BigInt(-1) })),
      'parse',
    ],
    [
      'a negative asset id',
      () => parseTransferAssetTx(transferAssetTxBytes({ assetId: BigInt(-1) })),
      'parse',
    ],
    [
      'a negative payment fee',
      () => parsePaymentTx(paymentTxBytes({ fee: BigInt(-1) })),
      'parse',
    ],
    [
      'a negative transfer fee',
      () => parseTransferAssetTx(transferAssetTxBytes({ fee: BigInt(-1) })),
      'parse',
    ],
  ])('refuses %s', (_label, run, problem) => {
    expect(problemOf(run)).toBe(problem);
  });
});

describe('readValueTransfer', () => {
  it('reads a PAYMENT as QORT (no asset)', () => {
    const transfer = readValueTransfer(paymentTxBytes());
    expect(transfer).toEqual({
      type: 2,
      recipient: addressOf(7),
      amount: BigInt(500000000),
      assetId: null,
      fee: BigInt(1000000),
    });
    expect(Object.isFrozen(transfer)).toBe(true);
  });

  it('reads a TRANSFER_ASSET with its asset', () => {
    const transfer = readValueTransfer(
      transferAssetTxBytes({ assetId: BigInt(42), amount: BigInt(3) })
    );
    expect(transfer).toEqual({
      type: 12,
      recipient: addressOf(7),
      amount: BigInt(3),
      assetId: BigInt(42),
      fee: BigInt(1000000),
    });
    expect(Object.isFrozen(transfer)).toBe(true);
  });

  it('is null for any other type', () => {
    const joinGroup = paymentTxBytes();
    new DataView(joinGroup.buffer).setInt32(0, 31);
    expect(readValueTransfer(joinGroup)).toBeNull();
  });

  it('throws for a malformed PAYMENT or TRANSFER_ASSET', () => {
    expect(
      problemOf(() => readValueTransfer(paymentTxBytes().slice(0, 150)))
    ).toBe('parse');
    expect(
      problemOf(() =>
        readValueTransfer(transferAssetTxBytes({ amount: BigInt(0) }))
      )
    ).toBe('parse');
  });
});
