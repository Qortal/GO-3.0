import { sha256 } from '@noble/hashes/sha2.js';
import Base58Untyped from '../encryption/Base58';

/**
 * Qortal transaction bytes, read and written the way Core does, so GO can work
 * out what it signs instead of signing what a node says to sign (A17).
 *
 * ARBITRARY (QDN publish) is parsed in full here; DEPLOY_AT and MESSAGE (the
 * trade bot) in tradeTxBytes.ts with the same reader. Core's ARBITRARY layout, all
 * big-endian (ArbitraryTransactionTransformer.java, v5 since 1642176000000):
 * type, timestamp, txGroupId, reference(64), creator key(32), nonce,
 * name, identifier, method, secret, compression, payments, service, isRaw,
 * data, size, metadata hash, fee. Strings and byte fields are an int32 length
 * then the bytes (length 0 = none).
 *
 * The bytes an ARBITRARY is signed over are the same fields without the isRaw
 * byte; for RAW_DATA the data is replaced by its SHA-256 while the length int
 * keeps the raw length (toBytesForSigningImpl). Every other type is signed
 * over its unsigned bytes as they are (TransactionTransformer.java). Checked
 * against 898 mainnet ARBITRARY signatures.
 */

const Base58 = Base58Untyped as unknown as {
  encode(bytes: Uint8Array): string;
  decode(text: string): Uint8Array;
};

export const ARBITRARY_TX_TYPE = 10;
const CHAT_TX_TYPE = 18;
/** blockchain.json transactionV5Timestamp / transactionV6Timestamp. */
const V5_TIMESTAMP = BigInt('1642176000000');
const V6_TIMESTAMP = BigInt('9999999999999');

export const MAX_NAME_BYTES = 40; // Name.MAX_NAME_SIZE
export const MAX_IDENTIFIER_BYTES = 64; // ArbitraryTransaction.MAX_IDENTIFIER_LENGTH
const MAX_SECRET_BYTES = 32; // Core 6.1.9 parser cap
const MAX_METADATA_HASH_BYTES = 32; // Core 6.1.9 parser cap
export const MAX_DATA_BYTES = 256; // ArbitraryTransaction.MAX_DATA_SIZE
const PAYMENT_BYTES = 25 + 8 + 8; // address, asset id, amount

/** type + timestamp + group + reference + creator key. */
export const TX_COMMON_BYTES = 4 + 8 + 4 + 64 + 32;
export const TX_CREATOR_OFFSET = 4 + 8 + 4 + 64;
/** The shortest transaction a user signs: the common part and a fee. */
export const MIN_USER_TX_BYTES = TX_COMMON_BYTES + 8;

/**
 * Core's TransactionType names, for the types a user's key signs (no GENESIS,
 * AIRDROP, AT or ENABLE_FORGING: Core has no transformer for a user to build
 * them). /transactions/decode answers `type` as this name.
 */
export const USER_TX_TYPE_NAMES: ReadonlyMap<number, string> = new Map([
  [2, 'PAYMENT'],
  [3, 'REGISTER_NAME'],
  [4, 'UPDATE_NAME'],
  [5, 'SELL_NAME'],
  [6, 'CANCEL_SELL_NAME'],
  [7, 'BUY_NAME'],
  [8, 'CREATE_POLL'],
  [9, 'VOTE_ON_POLL'],
  [10, 'ARBITRARY'],
  [11, 'ISSUE_ASSET'],
  [12, 'TRANSFER_ASSET'],
  [13, 'CREATE_ASSET_ORDER'],
  [14, 'CANCEL_ASSET_ORDER'],
  [15, 'MULTI_PAYMENT'],
  [16, 'DEPLOY_AT'],
  [17, 'MESSAGE'],
  [18, 'CHAT'],
  [19, 'PUBLICIZE'],
  [22, 'CREATE_GROUP'],
  [23, 'UPDATE_GROUP'],
  [24, 'ADD_GROUP_ADMIN'],
  [25, 'REMOVE_GROUP_ADMIN'],
  [26, 'GROUP_BAN'],
  [27, 'CANCEL_GROUP_BAN'],
  [28, 'GROUP_KICK'],
  [29, 'GROUP_INVITE'],
  [30, 'CANCEL_GROUP_INVITE'],
  [31, 'JOIN_GROUP'],
  [32, 'LEAVE_GROUP'],
  [33, 'GROUP_APPROVAL'],
  [34, 'SET_GROUP'],
  [35, 'UPDATE_ASSET'],
  [36, 'ACCOUNT_FLAGS'],
  [38, 'REWARD_SHARE'],
  [39, 'ACCOUNT_LEVEL'],
  [40, 'TRANSFER_PRIVS'],
  [41, 'PRESENCE'],
]);

const BASE58_TEXT = /^[1-9A-HJ-NP-Za-km-z]+$/;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export type TxBytesProblem =
  | 'base58'
  | 'short'
  | 'type'
  | 'version'
  | 'parse'
  | 'trailing'
  | 'noncanonical';

export class TxBytesError extends Error {
  readonly problem: TxBytesProblem;
  constructor(problem: TxBytesProblem, detail?: string) {
    super(detail ? `${problem}: ${detail}` : problem);
    this.name = 'TxBytesError';
    this.problem = problem;
  }
}

export interface ArbitraryPayment {
  recipient: Uint8Array;
  assetId: bigint;
  amount: bigint;
}

export interface ArbitraryTx {
  timestamp: bigint;
  txGroupId: number;
  reference: Uint8Array;
  creatorPublicKey: Uint8Array;
  nonce: number;
  /** Raw UTF-8 bytes; null when the length is 0. */
  name: Uint8Array | null;
  identifier: Uint8Array | null;
  /** 0 PUT, 1 PATCH. */
  method: number;
  secret: Uint8Array | null;
  /** 0 NONE, 1 ZIP. */
  compression: number;
  payments: ArbitraryPayment[];
  service: number;
  dataType: 'RAW_DATA' | 'DATA_HASH';
  data: Uint8Array;
  size: number;
  metadataHash: Uint8Array | null;
  fee: bigint;
}

/**
 * Base58 text to bytes, strictly: a non-empty string of alphabet characters
 * that encodes back to itself, and no longer than `maxChars` (GO's decoder is
 * quadratic, so a huge answer must not reach it).
 */
export function decodeBase58Strict(
  text: unknown,
  maxChars: number
): Uint8Array {
  if (typeof text !== 'string' || text.length === 0) {
    throw new TxBytesError('base58');
  }
  if (text.length > maxChars) throw new TxBytesError('base58', 'too long');
  if (!BASE58_TEXT.test(text)) throw new TxBytesError('base58');
  let bytes: Uint8Array;
  try {
    bytes = Base58.decode(text);
  } catch {
    throw new TxBytesError('base58');
  }
  if (Base58.encode(bytes) !== text) throw new TxBytesError('base58');
  return bytes;
}

const view = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** The int32 type at the start of any transaction. */
export function txType(bytes: Uint8Array): number {
  if (bytes.length < 4) throw new TxBytesError('short');
  return view(bytes).getInt32(0);
}

/** The creator's public key, bytes 80..112 of any user transaction. */
export function txCreatorKey(bytes: Uint8Array): Uint8Array {
  if (bytes.length < TX_COMMON_BYTES) throw new TxBytesError('short');
  return bytes.slice(TX_CREATOR_OFFSET, TX_COMMON_BYTES);
}

/**
 * The fee of an unsigned transaction: its last 8 bytes for every type a user
 * signs except CHAT, which writes its chat reference after the fee. Null for
 * CHAT.
 */
export function txFee(bytes: Uint8Array): bigint | null {
  if (bytes.length < MIN_USER_TX_BYTES) throw new TxBytesError('short');
  if (txType(bytes) === CHAT_TX_TYPE) return null;
  return view(bytes).getBigInt64(bytes.length - 8);
}

class Reader {
  private offset = 0;
  private readonly data: DataView;
  constructor(private readonly bytes: Uint8Array) {
    this.data = view(bytes);
  }
  private need(count: number) {
    if (count < 0 || this.offset + count > this.bytes.length) {
      throw new TxBytesError('parse', `at ${this.offset}`);
    }
  }
  int32(): number {
    this.need(4);
    const value = this.data.getInt32(this.offset);
    this.offset += 4;
    return value;
  }
  int64(): bigint {
    this.need(8);
    const value = this.data.getBigInt64(this.offset);
    this.offset += 8;
    return value;
  }
  byte(): number {
    this.need(1);
    return this.bytes[this.offset++];
  }
  take(count: number): Uint8Array {
    this.need(count);
    const out = this.bytes.slice(this.offset, this.offset + count);
    this.offset += count;
    return out;
  }
  /** int32 length then bytes; 0 → null. */
  sized(max: number): Uint8Array | null {
    const length = this.int32();
    if (length < 0 || length > max) {
      throw new TxBytesError('parse', `length ${length}`);
    }
    return length === 0 ? null : this.take(length);
  }
  text(max: number): Uint8Array | null {
    const bytes = this.sized(max);
    if (bytes) {
      try {
        utf8.decode(bytes);
      } catch {
        throw new TxBytesError('parse', 'not UTF-8');
      }
    }
    return bytes;
  }
  remaining(): number {
    return this.bytes.length - this.offset;
  }
}

function zeroOrOne(value: number): number {
  if (value !== 0 && value !== 1) {
    throw new TxBytesError('parse', `flag ${value}`);
  }
  return value;
}

/**
 * Reads an unsigned v5 ARBITRARY transaction. Stricter than Core: no trailing
 * bytes, flags only 0 or 1, every length within Core's caps, and the bytes
 * must be exactly what Core would write for the fields read.
 */
export function parseArbitraryTx(unsigned: Uint8Array): ArbitraryTx {
  if (unsigned.length < 4) throw new TxBytesError('short');
  const r = new Reader(unsigned);
  if (r.int32() !== ARBITRARY_TX_TYPE) throw new TxBytesError('type');
  const timestamp = r.int64();
  if (timestamp < V5_TIMESTAMP || timestamp >= V6_TIMESTAMP) {
    throw new TxBytesError('version');
  }
  const txGroupId = r.int32();
  const reference = r.take(64);
  const creatorPublicKey = r.take(32);
  const nonce = r.int32();
  const name = r.text(MAX_NAME_BYTES);
  const identifier = r.text(MAX_IDENTIFIER_BYTES);
  const method = zeroOrOne(r.int32());
  const secret = r.sized(MAX_SECRET_BYTES);
  const compression = zeroOrOne(r.int32());
  const paymentCount = r.int32();
  if (paymentCount < 0 || paymentCount * PAYMENT_BYTES > r.remaining()) {
    throw new TxBytesError('parse', `payments ${paymentCount}`);
  }
  const payments: ArbitraryPayment[] = [];
  for (let index = 0; index < paymentCount; index += 1) {
    payments.push({
      recipient: r.take(25),
      assetId: r.int64(),
      amount: r.int64(),
    });
  }
  const service = r.int32();
  const isRaw = zeroOrOne(r.byte());
  const dataLength = r.int32();
  if (dataLength < 0 || dataLength > MAX_DATA_BYTES) {
    throw new TxBytesError('parse', `data ${dataLength}`);
  }
  const data = r.take(dataLength);
  const size = r.int32();
  const metadataHash = r.sized(MAX_METADATA_HASH_BYTES);
  const fee = r.int64();
  if (r.remaining() !== 0) throw new TxBytesError('trailing');

  const tx: ArbitraryTx = {
    timestamp,
    txGroupId,
    reference,
    creatorPublicKey,
    nonce,
    name,
    identifier,
    method,
    secret,
    compression,
    payments,
    service,
    dataType: isRaw === 1 ? 'RAW_DATA' : 'DATA_HASH',
    data,
    size,
    metadataHash,
    fee,
  };
  if (!equalBytes(serializeArbitraryTx(tx), unsigned)) {
    throw new TxBytesError('noncanonical');
  }
  return tx;
}

class Writer {
  private readonly parts: Uint8Array[] = [];
  private length = 0;
  bytes(value: Uint8Array) {
    this.parts.push(value);
    this.length += value.length;
  }
  int32(value: number) {
    const out = new Uint8Array(4);
    view(out).setInt32(0, value);
    this.bytes(out);
  }
  int64(value: bigint) {
    const out = new Uint8Array(8);
    view(out).setBigInt64(0, value);
    this.bytes(out);
  }
  byte(value: number) {
    this.bytes(Uint8Array.of(value));
  }
  sized(value: Uint8Array | null) {
    this.int32(value ? value.length : 0);
    if (value) this.bytes(value);
  }
  done(): Uint8Array {
    const out = new Uint8Array(this.length);
    let offset = 0;
    for (const part of this.parts) {
      out.set(part, offset);
      offset += part.length;
    }
    return out;
  }
}

function writeArbitrary(tx: ArbitraryTx, forSigning: boolean): Uint8Array {
  const w = new Writer();
  w.int32(ARBITRARY_TX_TYPE);
  w.int64(tx.timestamp);
  w.int32(tx.txGroupId);
  w.bytes(tx.reference);
  w.bytes(tx.creatorPublicKey);
  w.int32(tx.nonce);
  w.sized(tx.name);
  w.sized(tx.identifier);
  w.int32(tx.method);
  w.sized(tx.secret);
  w.int32(tx.compression);
  w.int32(tx.payments.length);
  for (const payment of tx.payments) {
    w.bytes(payment.recipient);
    w.int64(payment.assetId);
    w.int64(payment.amount);
  }
  w.int32(tx.service);
  const raw = tx.dataType === 'RAW_DATA';
  if (!forSigning) w.byte(raw ? 1 : 0);
  w.int32(tx.data.length);
  w.bytes(forSigning && raw ? sha256(tx.data) : tx.data);
  w.int32(tx.size);
  w.sized(tx.metadataHash);
  w.int64(tx.fee);
  return w.done();
}

/** Core's toBytes for an unsigned ARBITRARY. */
export function serializeArbitraryTx(tx: ArbitraryTx): Uint8Array {
  return writeArbitrary(tx, false);
}

/** Core's toBytesForSigningImpl for an ARBITRARY. */
export function arbitraryBytesForSigning(tx: ArbitraryTx): Uint8Array {
  return writeArbitrary(tx, true);
}

/**
 * The bytes any unsigned transaction is signed over. ARBITRARY is parsed and
 * recomputed; every other type is its unsigned bytes, copied.
 */
export function bytesForSigning(unsigned: Uint8Array): Uint8Array {
  if (txType(unsigned) === ARBITRARY_TX_TYPE) {
    return arbitraryBytesForSigning(parseArbitraryTx(unsigned));
  }
  return unsigned.slice();
}

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) diff |= a[index] ^ b[index];
  return diff === 0;
}

/** The strict reader, for the other transaction types GO parses. */
export { Reader as TxReader, zeroOrOne as txFlag };
