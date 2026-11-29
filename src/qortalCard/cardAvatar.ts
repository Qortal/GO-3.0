import { concatBytes } from '@noble/hashes/utils.js';
import {
  checkPublishRequest,
  publishBytesToSign,
} from '../transactions/nodeTxCheck';
import { cardAddress, cardKeyPairFromSeed, deriveCardSeed } from './cardKeys';
import {
  broadcastSignedTx,
  CARD_AVATAR_IDENTIFIER,
  CARD_AVATAR_SERVICE,
  convertForSigning,
  NodeError,
  uploadAvatarForSigning,
  type BroadcastResult,
} from './cardNode';
import { CardError } from './cardProtocol';
import { Base58, nacl } from './cryptoDeps';

export interface AvatarNode {
  upload: (name: string, base64: string, fee: bigint) => Promise<string>;
  convert: (unsignedBase58: string) => Promise<string>;
  broadcast: (signedBase58: string) => Promise<BroadcastResult>;
}

const defaultAvatarNode: AvatarNode = {
  upload: uploadAvatarForSigning,
  convert: convertForSigning,
  broadcast: broadcastSignedTx,
};

interface CardAvatarRequest {
  mainPrivateKey: Uint8Array;
  /** The card's wallet card-key index. */
  index: number;
  /** The card's address: the key must open it. */
  address: string;
  /** The card's name on chain. */
  name: string;
  /** The picture, Base64 without a data: prefix. */
  base64: string;
  /** In 1e-8 QORT, paid from the card. */
  fee: bigint;
}

/** Rebuilds the card key for one use and wipes it straight after. */
function withCardKey<T>(
  request: CardAvatarRequest,
  use: (pair: ReturnType<typeof cardKeyPairFromSeed>) => T
): T {
  const seed = deriveCardSeed(request.mainPrivateKey, request.index);
  const pair = cardKeyPairFromSeed(seed);
  try {
    if (cardAddress(pair.publicKey) !== request.address) {
      throw new CardError('KEY_MISMATCH');
    }
    return use(pair);
  } finally {
    seed.fill(0);
    pair.privateKey.fill(0);
  }
}

/**
 * Publishes a picture as the avatar of a wallet-key card's name, the way Hub
 * publishes the account's own avatar (THUMBNAIL / qortal_avatar), except GO
 * signs with the card key rebuilt from the wallet. The node's whole
 * transaction is checked first (made out to this card, the name, the fee, no
 * payments; transactions/nodeTxCheck.ts) and GO works out the bytes to sign
 * itself. Cards with a key of their own cannot do this: the transaction is
 * longer than a card signs.
 */
export async function publishCardAvatar(
  request: CardAvatarRequest,
  node: AvatarNode = defaultAvatarNode
): Promise<void> {
  // The fee limit, the service and the name, before anything is uploaded.
  const expected = checkPublishRequest({
    service: CARD_AVATAR_SERVICE,
    name: request.name,
    identifier: CARD_AVATAR_IDENTIFIER,
    fee: request.fee,
  });
  // No private key is kept while the node answers.
  const cardPublicKey = withCardKey(request, (pair) => pair.publicKey.slice());
  const unsignedBase58 = await node.upload(
    request.name,
    request.base64,
    request.fee
  );
  const forSigning = Base58.decode(
    await publishBytesToSign(unsignedBase58, {
      request: expected,
      publicKey: cardPublicKey,
      nodeConvert: node.convert,
    })
  );
  const signed = withCardKey(request, (pair) =>
    concatBytes(
      Base58.decode(unsignedBase58),
      nacl.sign.detached(forSigning, pair.privateKey)
    )
  );
  const result = await node.broadcast(Base58.encode(signed));
  if (result.ok === false) throw new NodeError(result.message);
}
