import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256 } from '@noble/hashes/sha2.js';
import nacl from 'tweetnacl';
import legacyBase58 from '../encryption/Base58';
import {
  MAX_FOREIGN_FEE_BATCH,
  signValidatedForeignFees,
  validateForeignFeeBatch,
  type ForeignFeeSigningContext,
} from './foreign-fee-signing';

// Each guard on its own. foreign-fee-signing.test.ts (the Hub's) changes one
// field and leaves the node's data as it was, so the comparison of the bytes
// refuses those entries whether the guard is there or not. Here the data
// matches the entry, and nothing but the guard is left to refuse it.

const Base58 = legacyBase58 as {
  encode(bytes: Uint8Array): string;
  decode(value: string): Uint8Array;
};

function atAddress(id: number, { version = 23, checksumOff = 0 } = {}) {
  const bytes = new Uint8Array(25);
  bytes[0] = version;
  new DataView(bytes.buffer).setUint32(1, id, false);
  bytes.set(sha256(sha256(bytes.subarray(0, 21))).subarray(0, 4), 21);
  bytes[24] ^= checksumOff;
  return Base58.encode(bytes);
}

/** An entry whose data holds exactly its values, wrapped as a node would. */
function entry({
  timestamp = 1700000000123,
  fee = 250,
  address = atAddress(1),
}: { timestamp?: number; fee?: number; address?: string } = {}) {
  const bytes = new Uint8Array(37);
  const view = new DataView(bytes.buffer);
  view.setBigInt64(0, BigInt(Math.trunc(timestamp)), false);
  bytes.set(Base58.decode(address), 8);
  view.setInt32(33, fee, false);
  return { timestamp, atAddress: address, fee, data: Base58.encode(bytes) };
}

const user = nacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(17));
const other = nacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(29));
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status });

function fixture(list: unknown = [entry()]) {
  const context: ForeignFeeSigningContext = {
    address: 'synthetic-account',
    publicKey: Base58.encode(user.publicKey),
    unsignedUrl: 'https://core.invalid/unsignedfees/account',
    signedUrl: 'https://core.invalid/signedfees',
    revision: 0,
  };
  return {
    context,
    key: new Uint8Array(user.secretKey),
    getContext: vi.fn(async () => ({ ...context })),
    getPrivateKey: vi.fn(async () => new Uint8Array(user.secretKey)),
    approve: vi.fn(async (_fees) => true),
    fetch: vi.fn(async (_url, options?) =>
      options?.method === 'POST' ? json(true) : json(list)
    ),
    assertRevision: vi.fn((revision) => {
      if (revision !== context.revision) throw new Error('changed');
    }),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('each value on its own', () => {
  it('accepts the entries these cases are built from', () => {
    expect(validateForeignFeeBatch([entry()])).toHaveLength(1);
  });

  it.each([
    ['a negative fee', entry({ fee: -1 })],
    ['a fee above int32', entry({ fee: 0x80000000 })],
    ['a fee that wraps to a normal one', entry({ fee: 2 ** 32 + 250 })],
    ['a fraction shown for a whole fee', entry({ fee: 250.5 })],
    ['no time', entry({ timestamp: 0 })],
    ['a negative time', entry({ timestamp: -1 })],
    ['a time no number holds exactly', entry({ timestamp: 2 ** 53 })],
    [
      'an address that is not an AT',
      entry({ address: atAddress(1, { version: 58 }) }),
    ],
    [
      'an address with a wrong checksum',
      entry({ address: atAddress(1, { checksumOff: 1 }) }),
    ],
  ])('refuses %s, even when the data matches it', (_name, value) => {
    expect(() => validateForeignFeeBatch([value])).toThrow('invalid');
  });

  it('refuses more entries than the limit, each one valid', () => {
    const list = Array.from({ length: MAX_FOREIGN_FEE_BATCH + 1 }, (_, id) =>
      entry({ address: atAddress(id) })
    );
    expect(() => validateForeignFeeBatch(list)).toThrow('invalid');
    expect(validateForeignFeeBatch(list.slice(1))).toHaveLength(
      MAX_FOREIGN_FEE_BATCH
    );
  });

  it('never decodes a longer text than the value can have', () => {
    const decode = vi.spyOn(Base58, 'decode');
    expect(() =>
      validateForeignFeeBatch([{ ...entry(), data: '1'.repeat(100_000) }])
    ).toThrow('invalid');
    expect(() =>
      validateForeignFeeBatch([{ ...entry(), atAddress: '1'.repeat(100_000) }])
    ).toThrow('invalid');
    expect(
      decode.mock.calls.filter(([value]) => value.length > 51)
    ).toHaveLength(0);
  });

  it('refuses a valid list in an answer that is too large', async () => {
    const f = fixture();
    f.fetch.mockResolvedValue(
      new Response(JSON.stringify([entry()]) + ' '.repeat(512 * 1024))
    );
    await expect(signValidatedForeignFees(f)).rejects.toThrow('invalid');
    expect(f.approve).not.toHaveBeenCalled();
  });
});

describe('the whole run', () => {
  it('shows every fee, and signs each one over its own bytes', async () => {
    const list = [
      entry({ fee: 250, address: atAddress(1) }),
      entry({ fee: 9000, address: atAddress(2), timestamp: 1700000009999 }),
      entry({ fee: 1, address: atAddress(3) }),
    ];
    const f = fixture(list);
    await expect(signValidatedForeignFees(f)).resolves.toBe(true);
    expect(f.approve).toHaveBeenCalledWith(
      list.map(({ data: _data, ...shown }) => shown)
    );
    const posted = JSON.parse(f.fetch.mock.calls[1][1].body as string);
    expect(posted.map(({ data: _data, ...fee }) => fee)).toEqual(
      list.map(({ data: _data, ...fee }) => fee)
    );
    posted.forEach(({ data }, index) => {
      expect(
        nacl.sign.detached.verify(
          Base58.decode(list[index].data),
          Base58.decode(data),
          user.publicKey
        )
      ).toBe(true);
    });
  });

  it('reads and posts at the given addresses, with a time limit', async () => {
    const f = fixture();
    await signValidatedForeignFees(f);
    const [[readUrl, read], [postUrl, post]] = f.fetch.mock.calls;
    expect(readUrl).toBe(f.context.unsignedUrl);
    expect(read.signal).toBeInstanceOf(AbortSignal);
    expect(postUrl).toBe(f.context.signedUrl);
    expect(post.signal).toBeInstanceOf(AbortSignal);
    expect(post.headers['Content-Type']).toBe('application/json');
  });

  it.each([
    ['a list', [entry()]],
    ['an empty list', []],
  ])('stops when the account changed while %s was read', async (_n, list) => {
    const f = fixture(list);
    f.fetch.mockImplementation(async () => {
      f.context.revision++;
      return json(list);
    });
    await expect(signValidatedForeignFees(f)).rejects.toThrow('changed');
    expect(f.approve).not.toHaveBeenCalled();
    expect(f.getPrivateKey).not.toHaveBeenCalled();
  });

  it('checks the node again after the key was read', async () => {
    const f = fixture();
    f.getPrivateKey.mockImplementation(async () => {
      f.context.signedUrl = 'https://other.invalid/signedfees';
      return f.key;
    });
    await expect(signValidatedForeignFees(f)).rejects.toThrow('changed');
    expect(f.fetch).toHaveBeenCalledOnce();
    expect(f.key.every((byte) => byte === 0)).toBe(true);
  });

  it('checks the revision once more right before it submits', async () => {
    const f = fixture();
    f.getPrivateKey.mockImplementation(async () => f.key);
    f.assertRevision.mockImplementation(() => {
      // After the read, after the approval, after the key; then the last one.
      if (f.assertRevision.mock.calls.length === 4) throw new Error('changed');
    });
    await expect(signValidatedForeignFees(f)).rejects.toThrow('changed');
    expect(f.assertRevision).toHaveBeenCalledTimes(4);
    expect(f.fetch).toHaveBeenCalledOnce();
    expect(f.key.every((byte) => byte === 0)).toBe(true);
  });

  const join = (seed: Uint8Array, publicKey: Uint8Array) =>
    new Uint8Array([...seed.subarray(0, 32), ...publicKey]);
  it.each([
    [
      "another seed with this account's key",
      join(other.secretKey, user.publicKey),
    ],
    [
      "this seed with another account's key",
      join(user.secretKey, other.publicKey),
    ],
    ['only the seed', new Uint8Array(user.secretKey.subarray(0, 32))],
  ])('refuses %s', async (_name, key) => {
    const f = fixture();
    f.getPrivateKey.mockResolvedValue(key);
    await expect(signValidatedForeignFees(f)).rejects.toThrow('changed');
    expect(f.fetch).toHaveBeenCalledOnce();
    expect(key.every((byte) => byte === 0)).toBe(true);
  });

  // Signatures were sent, so this must not read "nothing was signed".
  it('calls an unreadable answer to the submission a failure', async () => {
    const f = fixture();
    f.fetch.mockImplementation(async (_url, options) =>
      options?.method === 'POST' ? new Response('not json') : json([entry()])
    );
    await expect(signValidatedForeignFees(f)).rejects.toThrow('failed');
  });
});
