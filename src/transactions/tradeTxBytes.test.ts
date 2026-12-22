import { describe, expect, it } from 'vitest';
import nacl from 'tweetnacl';
import Base58Untyped from '../encryption/Base58';
import vectors from './__fixtures__/tradeTxVectors.json';
import { deployAtBytes, messageBytes } from './__fixtures__/makeTradeTx';
import { TxBytesError, bytesForSigning } from './arbitraryTxBytes';
import { parseDeployAtTx, parseMessageTx } from './tradeTxBytes';

const Base58 = Base58Untyped as unknown as {
  encode(bytes: Uint8Array): string;
  decode(text: string): Uint8Array;
};

function problemOf(run: () => unknown): string | null {
  try {
    run();
    return null;
  } catch (error) {
    if (error instanceof TxBytesError) return error.problem;
    throw error;
  }
}

const withInt = (bytes: Uint8Array, offset: number, value: number) => {
  const out = bytes.slice();
  new DataView(out.buffer).setInt32(offset, value);
  return out;
};

describe('real mainnet sell orders (DEPLOY_AT)', () => {
  it.each(vectors.deployAt.map((vector) => [vector.note, vector]))(
    '%s',
    (_note, vector) => {
      const unsigned = Base58.decode(vector.unsigned58);
      const signature = Base58.decode(vector.signature58);
      const creator = Base58.decode(vector.creator58);
      const tx = parseDeployAtTx(unsigned);

      expect(tx.creatorPublicKey).toEqual(creator);
      expect(tx.amount).toBe(BigInt(vector.amountAtomic));
      expect(tx.fee).toBe(BigInt(vector.feeAtomic));
      expect(tx.assetId).toBe(BigInt(0));
      expect(tx.txGroupId).toBe(0);
      // Signed over the unsigned bytes as they are.
      expect(nacl.sign.detached.verify(unsigned, signature, creator)).toBe(
        true
      );
      expect(bytesForSigning(unsigned)).toEqual(unsigned);
    }
  );
});

describe('a real mainnet cancel (MESSAGE)', () => {
  it.each(vectors.cancelMessage.map((vector) => [vector.note, vector]))(
    '%s',
    (_note, vector) => {
      const unsigned = Base58.decode(vector.unsigned58);
      const signature = Base58.decode(vector.signature58);
      const creator = Base58.decode(vector.creator58);
      const tx = parseMessageTx(unsigned);

      expect(tx.creatorPublicKey).toEqual(creator);
      expect(tx.recipient).toEqual(Base58.decode(vector.atAddress));
      expect(tx.amount).toBe(BigInt(0));
      expect(tx.assetId).toBeNull();
      // Core's cancel: the creator's address, zero-padded to 32 bytes.
      const data = new Uint8Array(32);
      data.set(Base58.decode(vector.creatorAddress));
      expect(tx.data).toEqual(data);
      expect(tx.isEncrypted).toBe(false);
      expect(tx.isText).toBe(false);
      expect(tx.fee).toBe(BigInt(vector.feeAtomic));
      expect(nacl.sign.detached.verify(unsigned, signature, creator)).toBe(
        true
      );
    }
  );
});

describe('DEPLOY_AT strict parse', () => {
  const honest = deployAtBytes();
  // Offsets in the honest bytes: names 'QORT/LTC ACCT' (13),
  // 'QORT/LTC cross-chain trade' (26), 'ACCT' (4), 'ACCT QORT LTC' (13).
  const NAME_LEN = 112;
  const DESCRIPTION_LEN = NAME_LEN + 4 + 13;
  const TYPE_LEN = DESCRIPTION_LEN + 4 + 26;
  const TAGS_LEN = TYPE_LEN + 4 + 4;
  const CREATION_LEN = TAGS_LEN + 4 + 13;

  it('reads the honest bytes', () => {
    const tx = parseDeployAtTx(honest);
    expect(tx.amount).toBe(BigInt(5_601_000_000));
    expect(tx.creationBytes).toHaveLength(1034);
    expect(new TextDecoder().decode(tx.tags!)).toBe('ACCT QORT LTC');
  });

  it.each([
    ['a trailing byte', () => new Uint8Array([...honest, 0]), 'trailing'],
    ['one byte short', () => honest.slice(0, -1), 'parse'],
    ['empty', () => new Uint8Array(0), 'short'],
    ['a PAYMENT', () => withInt(honest, 0, 2), 'type'],
    ['a MESSAGE', () => messageBytes(), 'type'],
    ['name length negative', () => withInt(honest, NAME_LEN, -1), 'parse'],
    ['no creation bytes', () => withInt(honest, CREATION_LEN, 0), 'parse'],
    [
      'creation bytes 4097',
      () => deployAtBytes({ creationBytes: new Uint8Array(4097) }),
      'parse',
    ],
  ])('refuses %s', (_label, make, problem) => {
    expect(problemOf(() => parseDeployAtTx(make()))).toBe(problem);
  });

  // Each field one byte over Core's cap, everything else honest: only the cap
  // itself can refuse these, and one byte less parses.
  it.each([
    ['name', 200, (n: number) => deployAtBytes({ name: 'x'.repeat(n) })],
    [
      'description',
      2000,
      (n: number) => deployAtBytes({ description: 'x'.repeat(n) }),
    ],
    ['AT type', 200, (n: number) => deployAtBytes({ atType: 'x'.repeat(n) })],
    ['tags', 200, (n: number) => deployAtBytes({ tags: 'x'.repeat(n) })],
    [
      'creation bytes',
      4096,
      (n: number) => deployAtBytes({ creationBytes: new Uint8Array(n) }),
    ],
  ])('the %s cap is %i bytes', (_field, cap, make) => {
    expect(problemOf(() => parseDeployAtTx(make(cap)))).toBeNull();
    let message = '';
    try {
      parseDeployAtTx(make(cap + 1));
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toBe(`parse: length ${cap + 1}`);
  });
});

describe('MESSAGE strict parse', () => {
  const honest = messageBytes();
  const HAS_RECIPIENT = 116;
  const AMOUNT = HAS_RECIPIENT + 1 + 25;
  const DATA_LEN = AMOUNT + 8;
  const IS_ENCRYPTED = DATA_LEN + 4 + 32;

  it('reads the honest bytes', () => {
    const tx = parseMessageTx(honest);
    expect(tx.recipient).toEqual(new Uint8Array(25).fill(23));
    expect(tx.assetId).toBeNull();
    expect(tx.data).toHaveLength(32);
  });

  it('reads an asset id only when the amount is not 0', () => {
    const tx = parseMessageTx(
      messageBytes({ amount: BigInt(7), assetId: BigInt(3) })
    );
    expect(tx.amount).toBe(BigInt(7));
    expect(tx.assetId).toBe(BigInt(3));
  });

  it('reads a message with no recipient', () => {
    expect(parseMessageTx(messageBytes({ recipient: null })).recipient).toBe(
      null
    );
  });

  it.each([
    ['a trailing byte', () => new Uint8Array([...honest, 0]), 'trailing'],
    ['one byte short', () => honest.slice(0, -1), 'parse'],
    ['a DEPLOY_AT', () => deployAtBytes(), 'type'],
    [
      'has-recipient 2',
      () => {
        const out = honest.slice();
        out[HAS_RECIPIENT] = 2;
        return out;
      },
      'parse',
    ],
    [
      'data 4001 bytes',
      () => messageBytes({ data: new Uint8Array(4001) }),
      'parse',
    ],
    ['data length negative', () => withInt(honest, DATA_LEN, -1), 'parse'],
    [
      'isEncrypted 2',
      () => {
        const out = honest.slice();
        out[IS_ENCRYPTED] = 2;
        return out;
      },
      'parse',
    ],
    ['isText 2', () => messageBytes({ isText: 2 }), 'parse'],
  ])('refuses %s', (_label, make, problem) => {
    expect(problemOf(() => parseMessageTx(make()))).toBe(problem);
  });

  it('the data cap is 4000 bytes', () => {
    expect(
      problemOf(() =>
        parseMessageTx(messageBytes({ data: new Uint8Array(4000) }))
      )
    ).toBeNull();
    expect(() =>
      parseMessageTx(messageBytes({ data: new Uint8Array(4001) }))
    ).toThrow('parse: length 4001');
  });
});
