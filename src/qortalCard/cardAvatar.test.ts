import { describe, expect, it, vi } from 'vitest';

// Addresses need the real SHA-256 (the global test setup mocks asmcrypto).
vi.mock('asmcrypto.js/asmcrypto.all.js', async (importOriginal) =>
  importOriginal()
);
vi.mock('../background/background', () => ({
  createEndpoint: async (path: string) => `http://node${path}`,
  processTransactionVersion2: vi.fn(),
}));

import { makeArbitraryTx } from '../transactions/__fixtures__/makeArbitraryTx';
import {
  arbitraryBytesForSigning,
  serializeArbitraryTx,
  type ArbitraryTx,
} from '../transactions/arbitraryTxBytes';
import { NodeTxRefusedError } from '../transactions/nodeTxCheck';
import { publishCardAvatar, type AvatarNode } from './cardAvatar';
import { cardAddress, cardKeyPairFromSeed, deriveCardSeed } from './cardKeys';
import { NodeError } from './cardNode';
import { Base58, nacl } from './cryptoDeps';

const MAIN = nacl.sign.keyPair().secretKey;
const INDEX = 4;
const CARD = cardKeyPairFromSeed(deriveCardSeed(MAIN, INDEX));
const CARD_ADDRESS = cardAddress(CARD.publicKey);

/** The unsigned ARBITRARY a node answers for the card's avatar. */
const avatarTx = (overrides: Partial<ArbitraryTx> = {}) =>
  makeArbitraryTx({
    creatorPublicKey: CARD.publicKey,
    nameText: 'Test Card',
    identifierText: 'qortal_avatar',
    service: 410,
    ...overrides,
  });

const encode = (tx: ArbitraryTx) => Base58.encode(serializeArbitraryTx(tx));

function fakeNode(
  tx: ArbitraryTx,
  options: { accepted?: boolean; convertAnswer?: string } = {}
) {
  const { accepted = true } = options;
  const node = {
    upload: vi.fn(async () => encode(tx)),
    convert: vi.fn(
      async () =>
        options.convertAnswer ?? Base58.encode(arbitraryBytesForSigning(tx))
    ),
    broadcast: vi.fn(async (_signed: string) =>
      accepted
        ? { ok: true as const, signature: 'sig' }
        : {
            ok: false as const,
            outcome: 'refused' as const,
            message: 'NAME_UNKNOWN',
          }
    ),
  } satisfies AvatarNode;
  return node;
}

const request = {
  mainPrivateKey: MAIN,
  index: INDEX,
  address: CARD_ADDRESS,
  name: 'Test Card',
  base64: 'aGVsbG8=',
  fee: 1000000n,
};

async function refusal(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as NodeTxRefusedError;
  }
  throw new Error('not refused');
}

describe('publishing a card avatar', () => {
  it('signs the transaction GO checked, with the card key, over its own bytes', async () => {
    const tx = avatarTx();
    const node = fakeNode(tx);
    await publishCardAvatar(request, node);

    expect(node.upload).toHaveBeenCalledWith('Test Card', 'aGVsbG8=', 1000000n);
    const unsigned = serializeArbitraryTx(tx);
    const sent = Base58.decode(node.broadcast.mock.calls[0][0]);
    expect(sent.slice(0, unsigned.length)).toEqual(unsigned);
    const signature = sent.slice(unsigned.length);
    expect(
      nacl.sign.detached.verify(
        arbitraryBytesForSigning(tx),
        signature,
        CARD.publicKey
      )
    ).toBe(true);
  });

  it('signs nothing the node made out to someone else', async () => {
    const node = fakeNode(
      avatarTx({ creatorPublicKey: nacl.sign.keyPair().publicKey })
    );
    const error = await refusal(publishCardAvatar(request, node));
    expect(error.code).toBe('NODE_TX_REFUSED');
    expect(error.reason).toBe('creator');
    expect(node.broadcast).not.toHaveBeenCalled();
  });

  it('signs nothing when convert agrees on the first 112 bytes only', async () => {
    const tx = avatarTx();
    // Same 112-byte head, but the tail of a transaction with a payment.
    const withPayment = avatarTx({
      payments: [
        {
          recipient: new Uint8Array(25).fill(58),
          assetId: 0n,
          amount: 100_000_000_000n,
        },
      ],
    });
    const node = fakeNode(tx, {
      convertAnswer: Base58.encode(arbitraryBytesForSigning(withPayment)),
    });
    const error = await refusal(publishCardAvatar(request, node));
    expect(error.reason).toBe('convert');
    expect(node.broadcast).not.toHaveBeenCalled();
  });

  it('signs nothing with a payment in the upload answer', async () => {
    const node = fakeNode(
      avatarTx({
        payments: [
          { recipient: new Uint8Array(25).fill(58), assetId: 0n, amount: 1n },
        ],
      })
    );
    const error = await refusal(publishCardAvatar(request, node));
    expect(error.reason).toBe('payments');
    expect(node.convert).not.toHaveBeenCalled();
    expect(node.broadcast).not.toHaveBeenCalled();
  });

  it('signs nothing with a fee other than the one asked for', async () => {
    const node = fakeNode(avatarTx({ fee: 2000000n }));
    const error = await refusal(publishCardAvatar(request, node));
    expect(error.reason).toBe('fee');
    expect(node.broadcast).not.toHaveBeenCalled();
  });

  it('uploads nothing with a fee above the limit', async () => {
    const node = fakeNode(avatarTx({ fee: 100000000n }));
    const error = await refusal(
      publishCardAvatar({ ...request, fee: 100000000n }, node)
    );
    expect(error.reason).toBe('fee_limit');
    expect(node.upload).not.toHaveBeenCalled();
  });

  it('refuses a key that does not open the card, before uploading', async () => {
    const node = fakeNode(avatarTx());
    await expect(
      publishCardAvatar({ ...request, index: INDEX + 1 }, node)
    ).rejects.toThrow('KEY_MISMATCH');
    expect(node.upload).not.toHaveBeenCalled();
    expect(node.broadcast).not.toHaveBeenCalled();
  });

  it('passes on the node’s own reason when it says no', async () => {
    const node = fakeNode(avatarTx(), { accepted: false });
    const failure = publishCardAvatar(request, node);
    await expect(failure).rejects.toBeInstanceOf(NodeError);
    await expect(failure).rejects.toThrow('NAME_UNKNOWN');
  });
});
