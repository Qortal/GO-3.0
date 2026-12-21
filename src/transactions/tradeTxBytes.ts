import { TxBytesError, TxReader, txFlag } from './arbitraryTxBytes';

/**
 * The two transactions Core's trade bot builds for a seller to sign, read the
 * way Core reads them (Core 6.1.x, all big-endian). Both are signed over their
 * unsigned bytes as they are; checked against 300 mainnet DEPLOY_AT and 500
 * MESSAGE signatures.
 *
 * DEPLOY_AT (DeployAtTransactionTransformer.java): type, timestamp, txGroupId,
 * reference(64), creator key(32), name, description, AT type, tags (each an
 * int32 length then UTF-8), creation bytes (int32 length then bytes), amount,
 * asset id, fee.
 *
 * MESSAGE (MessageTransactionTransformer.java): type, timestamp, txGroupId,
 * reference(64), sender key(32), nonce, has-recipient byte, recipient(25)
 * when set, amount, asset id only when the amount is not 0, data (int32
 * length then bytes), isEncrypted byte, isText byte, fee.
 */

export const DEPLOY_AT_TX_TYPE = 16;
export const MESSAGE_TX_TYPE = 17;

/** DeployAtTransaction.MAX_*_SIZE. */
const MAX_AT_NAME_BYTES = 200;
const MAX_AT_DESCRIPTION_BYTES = 2000;
const MAX_AT_TYPE_BYTES = 200;
const MAX_AT_TAGS_BYTES = 200;
const MAX_AT_CREATION_BYTES = 4096;
/** MessageTransaction.MAX_DATA_SIZE. */
const MAX_MESSAGE_DATA_BYTES = 4000;
export const ADDRESS_BYTES = 25;

/** The part every user transaction starts with. */
export interface TxHead {
  readonly timestamp: bigint;
  readonly txGroupId: number;
  readonly reference: Uint8Array;
  readonly creatorPublicKey: Uint8Array;
}

export interface DeployAtTx extends TxHead {
  readonly name: Uint8Array | null;
  readonly description: Uint8Array | null;
  readonly atType: Uint8Array | null;
  readonly tags: Uint8Array | null;
  readonly creationBytes: Uint8Array;
  /** What the new AT is funded with, in 1e-8 of `assetId`. */
  readonly amount: bigint;
  readonly assetId: bigint;
  readonly fee: bigint;
}

export interface MessageTx extends TxHead {
  readonly nonce: number;
  readonly recipient: Uint8Array | null;
  readonly amount: bigint;
  /** Null when the amount is 0 (Core writes no asset id then). */
  readonly assetId: bigint | null;
  readonly data: Uint8Array;
  readonly isEncrypted: boolean;
  readonly isText: boolean;
  readonly fee: bigint;
}

/** Reads the common head of a transaction of `type`. */
export function readHead(r: TxReader, type: number): TxHead {
  if (r.int32() !== type) throw new TxBytesError('type');
  return {
    timestamp: r.int64(),
    txGroupId: r.int32(),
    reference: r.take(64),
    creatorPublicKey: r.take(32),
  };
}

/** The strict reader over `unsigned`, at least a type long. */
export function readerFor(unsigned: Uint8Array): TxReader {
  if (unsigned.length < 4) throw new TxBytesError('short');
  return new TxReader(unsigned);
}

/** Reads an unsigned DEPLOY_AT strictly: Core's caps, no trailing bytes. */
export function parseDeployAtTx(unsigned: Uint8Array): DeployAtTx {
  const r = readerFor(unsigned);
  const head = readHead(r, DEPLOY_AT_TX_TYPE);
  const name = r.sized(MAX_AT_NAME_BYTES);
  const description = r.sized(MAX_AT_DESCRIPTION_BYTES);
  const atType = r.sized(MAX_AT_TYPE_BYTES);
  const tags = r.sized(MAX_AT_TAGS_BYTES);
  const creationBytes = r.sized(MAX_AT_CREATION_BYTES);
  if (!creationBytes) throw new TxBytesError('parse', 'no creation bytes');
  const amount = r.int64();
  const assetId = r.int64();
  const fee = r.int64();
  if (r.remaining() !== 0) throw new TxBytesError('trailing');
  return {
    ...head,
    name,
    description,
    atType,
    tags,
    creationBytes,
    amount,
    assetId,
    fee,
  };
}

/**
 * Reads an unsigned MESSAGE strictly: flags only 0 or 1, Core's data cap, no
 * trailing bytes.
 */
export function parseMessageTx(unsigned: Uint8Array): MessageTx {
  const r = readerFor(unsigned);
  const head = readHead(r, MESSAGE_TX_TYPE);
  const nonce = r.int32();
  const recipient = txFlag(r.byte()) === 1 ? r.take(ADDRESS_BYTES) : null;
  const amount = r.int64();
  const assetId = amount !== BigInt(0) ? r.int64() : null;
  const data = r.sized(MAX_MESSAGE_DATA_BYTES) ?? new Uint8Array(0);
  const isEncrypted = txFlag(r.byte()) === 1;
  const isText = txFlag(r.byte()) === 1;
  const fee = r.int64();
  if (r.remaining() !== 0) throw new TxBytesError('trailing');
  return {
    ...head,
    nonce,
    recipient,
    amount,
    assetId,
    data,
    isEncrypted,
    isText,
    fee,
  };
}
