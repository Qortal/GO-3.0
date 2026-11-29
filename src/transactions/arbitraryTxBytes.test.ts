import { describe, expect, it } from 'vitest';
import nacl from 'tweetnacl';
import { sha256 } from '@noble/hashes/sha2.js';
import Base58Untyped from '../encryption/Base58';
import vectors from './__fixtures__/arbitraryTxVectors.json';
import { makeArbitraryTx } from './__fixtures__/makeArbitraryTx';
import {
  arbitraryBytesForSigning,
  bytesForSigning,
  decodeBase58Strict,
  parseArbitraryTx,
  serializeArbitraryTx,
  txCreatorKey,
  txFee,
  txType,
  TxBytesError,
  type ArbitraryTx,
} from './arbitraryTxBytes';

const Base58 = Base58Untyped as unknown as {
  encode(bytes: Uint8Array): string;
  decode(text: string): Uint8Array;
};

const decode = (text: string) => Base58.decode(text);

function problemOf(run: () => unknown): string | null {
  try {
    run();
    return null;
  } catch (error) {
    if (error instanceof TxBytesError) return error.problem;
    throw error;
  }
}

const v5Mainnet = vectors.mainnet.filter(
  (vector) => !vector.note.startsWith('v4')
);

describe('signing bytes on real mainnet publishes', () => {
  it.each(v5Mainnet.map((vector) => [vector.note, vector]))(
    '%s',
    (_note, vector) => {
      const unsigned = decode(vector.unsigned58);
      const signature = decode(vector.signature58);
      const creator = decode(vector.creator58);
      const tx = parseArbitraryTx(unsigned);

      expect(serializeArbitraryTx(tx)).toEqual(unsigned);
      expect(tx.creatorPublicKey).toEqual(creator);
      const toSign = arbitraryBytesForSigning(tx);
      // The signature on chain verifies over GO's bytes...
      expect(nacl.sign.detached.verify(toSign, signature, creator)).toBe(true);
      // ...and not over the unsigned bytes as they are.
      expect(nacl.sign.detached.verify(unsigned, signature, creator)).toBe(
        false
      );
      expect(bytesForSigning(unsigned)).toEqual(toSign);
      if ('coreConvert58' in vector && vector.coreConvert58) {
        expect(Base58.encode(toSign)).toBe(vector.coreConvert58);
      }
    }
  );

  it('refuses the v4 layout as an unknown version', () => {
    const v4 = vectors.mainnet.find((vector) => vector.note.startsWith('v4'));
    expect(problemOf(() => parseArbitraryTx(decode(v4!.unsigned58)))).toBe(
      'version'
    );
  });
});

describe('signing bytes Core 6.1.9 answered for synthetic transactions', () => {
  it.each(vectors.synthetic.map((vector) => [vector.note, vector]))(
    '%s',
    (_note, vector) => {
      const unsigned = decode(vector.unsigned58);
      const tx = parseArbitraryTx(unsigned);
      expect(serializeArbitraryTx(tx)).toEqual(unsigned);
      expect(Base58.encode(arbitraryBytesForSigning(tx))).toBe(
        vector.coreConvert58
      );
    }
  );

  it('signs payments inside an ARBITRARY (41 bytes each)', () => {
    const vector = vectors.synthetic.find((v) => v.note.includes('payment'))!;
    const tx = parseArbitraryTx(decode(vector.unsigned58));
    expect(tx.payments).toHaveLength(1);
    expect(tx.payments[0].amount).toBe(BigInt(100_000_000));
    expect(tx.payments[0].recipient).toHaveLength(25);
  });

  it('a RAW 32-byte publish and its DATA_HASH twin share signing bytes (Core)', () => {
    const raw = vectors.synthetic.find((v) => v.note.startsWith('RAW 32'))!;
    const twin = vectors.synthetic.find((v) => v.note.startsWith('DATA_HASH'))!;
    expect(raw.unsigned58).not.toBe(twin.unsigned58);
    expect(raw.coreConvert58).toBe(twin.coreConvert58);
  });
});

describe('recipe shape', () => {
  it('DATA_HASH: the unsigned bytes without the isRaw byte', () => {
    const tx = makeArbitraryTx();
    const unsigned = serializeArbitraryTx(tx);
    const toSign = arbitraryBytesForSigning(tx);
    expect(toSign.length).toBe(unsigned.length - 1);
    // isRaw sits right before the data length (32) and the 32 data bytes,
    // size (4), metadata (4 + 32) and fee (8).
    const isRawAt = unsigned.length - (1 + 4 + 32 + 4 + 4 + 32 + 8);
    expect(unsigned[isRawAt]).toBe(0);
    expect(
      new Uint8Array([
        ...unsigned.slice(0, isRawAt),
        ...unsigned.slice(isRawAt + 1),
      ])
    ).toEqual(toSign);
  });

  it('RAW: the data becomes its SHA-256, the length int stays the raw length', () => {
    const data = new Uint8Array(100).fill(9);
    const tx = makeArbitraryTx({ dataType: 'RAW_DATA', data, size: 100 });
    const toSign = arbitraryBytesForSigning(tx);
    const tail = 4 + 32 + 4 + 4 + 32 + 8; // len, hash, size, meta len, meta, fee
    const region = toSign.slice(toSign.length - tail);
    expect(new DataView(region.buffer).getInt32(0)).toBe(100);
    expect(region.slice(4, 36)).toEqual(sha256(data));
  });

  it('a changed fee no longer verifies', () => {
    const pair = nacl.sign.keyPair();
    const tx = makeArbitraryTx({ creatorPublicKey: pair.publicKey });
    const signature = nacl.sign.detached(
      arbitraryBytesForSigning(tx),
      pair.secretKey
    );
    const dearer: ArbitraryTx = { ...tx, fee: tx.fee + BigInt(1) };
    expect(
      nacl.sign.detached.verify(
        arbitraryBytesForSigning(dearer),
        signature,
        pair.publicKey
      )
    ).toBe(false);
  });
});

describe('strict parse', () => {
  const honest = serializeArbitraryTx(makeArbitraryTx());

  /** Overwrite an int32 at `offset` of the honest bytes. */
  const withInt = (offset: number, value: number, base = honest) => {
    const out = base.slice();
    new DataView(out.buffer).setInt32(offset, value);
    return out;
  };
  // Offsets in the honest bytes (name 'Alice', identifier 'vote-1').
  const NAME_LEN = 116;
  const ID_LEN = NAME_LEN + 4 + 5;
  const METHOD = ID_LEN + 4 + 6;
  const SECRET_LEN = METHOD + 4;
  const COMPRESSION = SECRET_LEN + 4 + 32;
  const PAYMENTS = COMPRESSION + 4;
  const IS_RAW = PAYMENTS + 4 + 4;
  const DATA_LEN = IS_RAW + 1;
  const META_LEN = DATA_LEN + 4 + 32 + 4;

  it('reads the honest bytes', () => {
    expect(problemOf(() => parseArbitraryTx(honest))).toBeNull();
    expect(honest[IS_RAW]).toBe(0);
  });

  it.each([
    ['a trailing byte', () => new Uint8Array([...honest, 0]), 'trailing'],
    ['one byte short', () => honest.slice(0, -1), 'parse'],
    ['cut after the creator key', () => honest.slice(0, 112), 'parse'],
    ['cut in half', () => honest.slice(0, honest.length >> 1), 'parse'],
    ['empty', () => new Uint8Array(0), 'short'],
    ['a PAYMENT', () => withInt(0, 2), 'type'],
    ['name 41 bytes', () => withInt(NAME_LEN, 41), 'parse'],
    ['name length negative', () => withInt(NAME_LEN, -1), 'parse'],
    ['identifier 65 bytes', () => withInt(ID_LEN, 65), 'parse'],
    ['method 2', () => withInt(METHOD, 2), 'parse'],
    ['secret 33 bytes', () => withInt(SECRET_LEN, 33), 'parse'],
    ['secret length negative', () => withInt(SECRET_LEN, -5), 'parse'],
    ['compression 2', () => withInt(COMPRESSION, 2), 'parse'],
    ['payment count negative', () => withInt(PAYMENTS, -1), 'parse'],
    ['payments past the end', () => withInt(PAYMENTS, 1000), 'parse'],
    [
      'isRaw 2',
      () => {
        const out = honest.slice();
        out[IS_RAW] = 2;
        return out;
      },
      'parse',
    ],
    ['data 257 bytes', () => withInt(DATA_LEN, 257), 'parse'],
    ['metadata 33 bytes', () => withInt(META_LEN, 33), 'parse'],
  ])('refuses %s', (_label, make, problem) => {
    expect(problemOf(() => parseArbitraryTx(make()))).toBe(problem);
  });

  // These fields are well formed apart from their length, so only the cap
  // can refuse them.
  it.each([
    ['name', NAME_LEN, 41],
    ['identifier', ID_LEN, 65],
    ['secret', SECRET_LEN, 33],
    ['metadata hash', META_LEN, 33],
  ])('the %s cap refuses length %i itself', (_field, offset, length) => {
    let message = '';
    try {
      parseArbitraryTx(withInt(offset, length));
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toBe(`parse: length ${length}`);
  });

  it('refuses a name that is not UTF-8', () => {
    const bytes = serializeArbitraryTx(
      makeArbitraryTx({ name: new Uint8Array([0x41, 0xff, 0x41]) })
    );
    expect(problemOf(() => parseArbitraryTx(bytes))).toBe('parse');
  });

  it('refuses timestamps outside v5', () => {
    const v6 = serializeArbitraryTx(
      makeArbitraryTx({ timestamp: BigInt('9999999999999') })
    );
    const old = serializeArbitraryTx(
      makeArbitraryTx({ timestamp: BigInt('1642175999999') })
    );
    expect(problemOf(() => parseArbitraryTx(v6))).toBe('version');
    expect(problemOf(() => parseArbitraryTx(old))).toBe('version');
  });

  it('reads negative fees and amounts as Core does (signed)', () => {
    const tx = parseArbitraryTx(
      serializeArbitraryTx(makeArbitraryTx({ fee: BigInt(-1) }))
    );
    expect(tx.fee).toBe(BigInt(-1));
  });

  it('hands out copies, not views of the input', () => {
    const bytes = honest.slice();
    const tx = parseArbitraryTx(bytes);
    bytes.fill(0);
    expect(tx.creatorPublicKey).toEqual(new Uint8Array(32).fill(2));
  });
});

describe('other transaction types', () => {
  // A PAYMENT: common part, recipient, amount, fee.
  const payment = new Uint8Array(112 + 25 + 8 + 8);
  const pv = new DataView(payment.buffer);
  pv.setInt32(0, 2);
  pv.setBigInt64(4, BigInt(Date.now()));
  payment.set(new Uint8Array(32).fill(6), 80);
  pv.setBigInt64(payment.length - 8, BigInt(1_000_000));

  it('are signed over their unsigned bytes, copied', () => {
    const toSign = bytesForSigning(payment);
    expect(toSign).toEqual(payment);
    expect(toSign).not.toBe(payment);
  });

  it('expose type, creator and fee', () => {
    expect(txType(payment)).toBe(2);
    expect(txCreatorKey(payment)).toEqual(new Uint8Array(32).fill(6));
    expect(txFee(payment)).toBe(BigInt(1_000_000));
  });

  it('CHAT has no fee at the end', () => {
    const chat = payment.slice();
    new DataView(chat.buffer).setInt32(0, 18);
    expect(txFee(chat)).toBeNull();
  });
});

describe('decodeBase58Strict', () => {
  it.each([
    ['empty', ''],
    ['not Base58 (0 O I l)', '0OIl'],
    ['underscore', 'UNSIGNED_BYTES'],
    ['a number', 12345],
    ['JSON text', '{"error":1}'],
    ['too long', '2'.repeat(101)],
  ])('refuses %s', (_label, text) => {
    expect(problemOf(() => decodeBase58Strict(text, 100))).toBe('base58');
  });

  it('accepts what encodes back to itself', () => {
    const text = Base58.encode(new Uint8Array([0, 0, 1, 2, 3]));
    expect(decodeBase58Strict(text, 100)).toEqual(
      new Uint8Array([0, 0, 1, 2, 3])
    );
  });
});
