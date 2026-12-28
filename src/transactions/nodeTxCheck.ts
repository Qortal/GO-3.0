import i18n from 'i18next';
import Base58Untyped from '../encryption/Base58';
import { encodeQdnPathSegment } from '../utils/qdnPath';
import { getClockState, rawNow } from '../utils/goClock';
import {
  ARBITRARY_TX_TYPE,
  arbitraryBytesForSigning,
  bytesForSigning,
  decodeBase58Strict,
  equalBytes,
  MAX_DATA_BYTES,
  MAX_IDENTIFIER_BYTES,
  MAX_NAME_BYTES,
  MIN_USER_TX_BYTES,
  parseArbitraryTx,
  txCreatorKey,
  txFee,
  txType,
  TxBytesError,
  USER_TX_TYPE_NAMES,
  type ArbitraryTx,
} from './arbitraryTxBytes';
import {
  formatAtomicAmount,
  MAX_VALUE_TRANSFER_FEE_QORT,
  parseDecimalAmount,
  PAYMENT_TX_TYPE,
} from './paymentSafety';
import { readValueTransfer, type ValueTransfer } from './valueTxBytes';

/**
 * A17: GO signs only the transaction it asked for.
 *
 * A QDN publish is built by the node: GO uploads the file and the node answers
 * the unsigned ARBITRARY. GO reads that transaction, refuses it unless it is
 * the one asked for, and works out the bytes to sign itself; the node's
 * /transactions/convert answer only has to agree. Nothing is signed after any
 * refusal.
 */

const Base58 = Base58Untyped as unknown as {
  encode(bytes: Uint8Array): string;
  decode(text: string): Uint8Array;
};

/** At most 0.1 QORT per publish (Core asks 0.01 today). */
export const MAX_PUBLISH_FEE_ATOMIC = BigInt(10_000_000);
/** MAX_VALUE_TRANSFER_FEE_QORT in 1e-8 QORT (A15). */
const MAX_VALUE_TRANSFER_FEE_ATOMIC = parseDecimalAmount(
  MAX_VALUE_TRANSFER_FEE_QORT
).atomic;
/**
 * Core takes a new transaction up to 30 min ahead of its clock and for 24 h
 * after. The node stamps a publish before it zips and encrypts the file, so a
 * big file can arrive hours old. Ahead, 3 h allows summer time and a few hours
 * of clock error on this device, but not a clock set to a wrong time zone far
 * away. It stays tight because QDN serves the newest publish by its time: a
 * signed publish dated far ahead could later replace newer ones.
 */
const TIMESTAMP_FUTURE_MS = 3 * 60 * 60 * 1000;
const TIMESTAMP_PAST_MS = 24 * 60 * 60 * 1000;
/** The largest ARBITRARY GO accepts is about 600 bytes (820 characters). */
const MAX_PUBLISH_TX_CHARS = 4096;
/**
 * About 48 KB of transaction: every type at Core's limits, except ISSUE_ASSET
 * and UPDATE_ASSET with more than that in their data (Core allows 400 KB).
 * GO's Base58 is quadratic: this size already takes about 20 s on a phone.
 */
const MAX_QAPP_TX_CHARS = 65536;

/** A SHA-256 hash or an AES-256 key. */
const HASH_OR_KEY_BYTES = 32;

const opts = (extra?: Record<string, unknown>) => ({
  postProcess: 'capitalizeFirstChar',
  ...(extra || {}),
});

export class NodeTxRefusedError extends Error {
  readonly code = 'NODE_TX_REFUSED';
  readonly reason: string;
  constructor(reason: string, message: string) {
    super(message);
    this.name = 'NodeTxRefusedError';
    this.reason = reason;
  }
}

export const isNodeTxRefusal = (error: unknown): boolean =>
  error instanceof NodeTxRefusedError ||
  (error as { code?: unknown } | null)?.code === 'NODE_TX_REFUSED';

const refuse = (reason: string, message: string): never => {
  throw new NodeTxRefusedError(reason, message);
};

const changed = (reason: string): never =>
  refuse(reason, i18n.t('core:qdn_publish.node_changed_transaction', opts()));

const unconfirmed = (reason: string): never =>
  refuse(reason, i18n.t('core:qdn_publish.node_tx_unconfirmed', opts()));

/** Core Service.java (identical in 6.1.4 and 6.1.9). */
export const QDN_SERVICE_NUMBERS: ReadonlyMap<string, number> = new Map([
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

export interface PublishRequest {
  readonly service: number;
  readonly serviceName: string;
  readonly name: string;
  /** Null when Core stores none (missing, '' or 'default'). */
  readonly identifier: string | null;
  /** In 1e-8 QORT, the `?fee=` GO sends. */
  readonly fee: bigint;
}

const utf8Bytes = (text: string) => new TextEncoder().encode(text);

/** The value Core reads from one path segment GO wrote (qdnResourcePath). */
const segmentValue = (value: unknown): string =>
  decodeURIComponent(encodeQdnPathSegment(value));

function feeAboveLimit(fee: bigint): never {
  return refuse(
    'fee_limit',
    i18n.t(
      'question:message.error.fee_above_limit',
      opts({
        fee: formatAtomicAmount(fee),
        limit: formatAtomicAmount(MAX_PUBLISH_FEE_ATOMIC),
      })
    )
  );
}

const feeInvalid = (): never =>
  refuse('fee_invalid', i18n.t('question:message.error.fee_invalid', opts()));

function checkFeeAtomic(fee: bigint): bigint {
  if (fee <= BigInt(0)) feeInvalid();
  if (fee > MAX_PUBLISH_FEE_ATOMIC) feeAboveLimit(fee);
  return fee;
}

/**
 * The ARBITRARY fee a publish dialog is about to show (QORT text from
 * getFee), checked before the dialog: more than zero and no more than the
 * limit. Returns it in 1e-8 QORT.
 */
export function checkShownPublishFee(feeText: unknown): bigint {
  let atomic: bigint;
  try {
    atomic = parseDecimalAmount(feeText, { allowZero: true }).atomic;
  } catch {
    return feeInvalid();
  }
  return checkFeeAtomic(atomic);
}

/**
 * What GO asks the node to build, from the values publishData puts in the
 * upload URL. Checked before anything is uploaded. Null when there is no fee
 * (nothing is signed then).
 */
export function checkPublishRequest(input: {
  service: unknown;
  name: unknown;
  identifier: unknown;
  fee: unknown;
}): PublishRequest | null {
  if (input.fee === null || input.fee === undefined) return null;
  let fee: bigint;
  if (typeof input.fee === 'bigint') {
    fee = input.fee;
  } else if (typeof input.fee === 'number' && Number.isSafeInteger(input.fee)) {
    fee = BigInt(input.fee);
  } else {
    return feeInvalid();
  }
  checkFeeAtomic(fee);

  const serviceName = segmentValue(input.service);
  const service = QDN_SERVICE_NUMBERS.get(serviceName);
  if (service === undefined) {
    refuse(
      'unknown_service',
      i18n.t(
        'core:qdn_publish.unknown_service',
        opts({ service: serviceName.slice(0, 40) })
      )
    );
  }

  const name = segmentValue(input.name);
  const nameLength = utf8Bytes(name).length;
  if (nameLength === 0 || nameLength > MAX_NAME_BYTES) {
    refuse('name_length', i18n.t('core:qdn_publish.name_too_long', opts()));
  }

  // publishData adds the identifier to the URL only when it is not blank;
  // Core then stores '' and 'default' as none.
  const raw = input.identifier;
  let identifier =
    typeof raw === 'string' && raw.trim().length > 0 ? segmentValue(raw) : null;
  if (identifier === '' || identifier === 'default') identifier = null;
  if (identifier && utf8Bytes(identifier).length > MAX_IDENTIFIER_BYTES) {
    refuse(
      'identifier_length',
      i18n.t('core:qdn_publish.identifier_too_long', opts())
    );
  }

  return Object.freeze({ service, serviceName, name, identifier, fee });
}

/**
 * The time a node's transaction is held against. GO's time comes from that
 * same node, so it counts only once a second one confirmed it; else a node
 * could move the clock and date a transaction to match.
 */
export const txCheckNow = (): number =>
  getClockState()?.confirmed ? Date.now() : rawNow();

/** Refuses a node's transaction dated more than 24 h before or 3 h after. */
export function checkTxTimestamp(timestamp: bigint, now: number): void {
  const time = Number(timestamp);
  if (
    !(time > now - TIMESTAMP_PAST_MS) ||
    !(time <= now + TIMESTAMP_FUTURE_MS)
  ) {
    refuse('timestamp', i18n.t('core:qdn_publish.clock_off', opts()));
  }
}

/**
 * The node's unsigned publish must be the one asked for: this key, no group,
 * no nonce, PUT, no payments, the service, name, identifier and fee GO sent,
 * a current time, and content fields of the shape Core's builder writes.
 * Throws NodeTxRefusedError on the first field that differs.
 */
export function checkNodePublishTx(
  tx: ArbitraryTx,
  request: PublishRequest,
  ownPublicKey: Uint8Array,
  now: number = txCheckNow()
): void {
  if (!equalBytes(tx.creatorPublicKey, ownPublicKey)) {
    refuse(
      'creator',
      i18n.t('core:qdn_publish.name_not_yours', opts({ name: request.name }))
    );
  }
  checkTxTimestamp(tx.timestamp, now);
  if (tx.txGroupId !== 0) changed('group');
  if (tx.nonce !== 0) changed('nonce');
  if (tx.method !== 0) changed('method');
  if (tx.payments.length !== 0) changed('payments');
  if (tx.service !== request.service) changed('service');
  if (!tx.name || !equalBytes(tx.name, utf8Bytes(request.name))) {
    changed('name');
  }
  if (request.identifier === null) {
    if (tx.identifier !== null) changed('identifier');
  } else if (
    !tx.identifier ||
    !equalBytes(tx.identifier, utf8Bytes(request.identifier))
  ) {
    changed('identifier');
  }
  if (tx.fee !== request.fee) changed('fee');

  // Content stays the node's to choose, but only in the shapes Core's builder
  // writes: a 32-byte hash, or 1..256 raw bytes whose size is their length.
  // Other shapes can share signing bytes with a different transaction.
  if (tx.dataType === 'DATA_HASH') {
    if (tx.data.length !== HASH_OR_KEY_BYTES) changed('data');
  } else if (
    tx.data.length < 1 ||
    tx.data.length > MAX_DATA_BYTES ||
    tx.size !== tx.data.length
  ) {
    changed('data');
  }
  if (tx.secret && tx.secret.length !== HASH_OR_KEY_BYTES) changed('secret');
  if (tx.metadataHash && tx.metadataHash.length !== HASH_OR_KEY_BYTES) {
    changed('metadata');
  }
}

const cleanAnswer = (answer: unknown): unknown =>
  typeof answer === 'string' ? answer.trim().replace(/^"|"$/g, '') : answer;

/** The node's /transactions/convert answer must be exactly GO's bytes. */
function matchNodeConvert(toSign58: string, answer: unknown): void {
  if (cleanAnswer(answer) !== toSign58) unconfirmed('convert');
}

function readArbitrary(unsigned: Uint8Array): ArbitraryTx {
  try {
    return parseArbitraryTx(unsigned);
  } catch (error) {
    if (error instanceof TxBytesError) {
      return error.problem === 'version'
        ? unconfirmed('version')
        : changed(error.problem);
    }
    throw error;
  }
}

/**
 * The bytes GO signs for a publish, as Base58: the node's unsigned
 * transaction (`unsignedBase58`) checked against `request`, its signing bytes
 * worked out here, and the node's convert answer compared with them.
 */
export async function publishBytesToSign(
  unsignedBase58: unknown,
  options: {
    request: PublishRequest | null;
    publicKey: Uint8Array | string;
    nodeConvert: (unsignedBase58: string) => Promise<unknown>;
    now?: number;
  }
): Promise<string> {
  const { request, publicKey, nodeConvert, now } = options;
  if (!request) return changed('request');
  let own: Uint8Array;
  let unsigned: Uint8Array;
  try {
    own =
      typeof publicKey === 'string'
        ? decodeBase58Strict(publicKey, 64)
        : publicKey;
    unsigned = decodeBase58Strict(unsignedBase58, MAX_PUBLISH_TX_CHARS);
  } catch (error) {
    if (error instanceof TxBytesError) return changed(error.problem);
    throw error;
  }
  const tx = readArbitrary(unsigned);
  checkNodePublishTx(tx, request, own, now);
  const toSign58 = Base58.encode(arbitraryBytesForSigning(tx));
  matchNodeConvert(toSign58, await nodeConvert(unsignedBase58 as string));
  return toSign58;
}

const decodeFailed = (reason: string): never =>
  refuse(reason, i18n.t('question:message.error.decode_transaction', opts()));

/**
 * The node's /transactions/decode answer: `type` as Core's name ("PAYMENT"),
 * `fee` as QORT text; a PAYMENT and a TRANSFER_ASSET also have `recipient`
 * (the address) and `amount` (decimal text), and a TRANSFER_ASSET `assetId`
 * (a number). (The creator's key has a different name per type, so it is
 * checked against the bytes instead.)
 */
interface ShownTransaction {
  type?: unknown;
  fee?: unknown;
  recipient?: unknown;
  amount?: unknown;
  assetId?: unknown;
}

const AMOUNT_TEXT = /^\d+(?:\.\d{1,8})?$/;
const ATOMIC_PER_QORT = BigInt(100000000);

/**
 * Core's amount text ("5.00000000") in 1e-8 units, exactly, at any size (an
 * asset's quantity can pass 2^53 units, which parseDecimalAmount refuses);
 * else null.
 */
function amountTextAtomic(value: unknown): bigint | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!AMOUNT_TEXT.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  return BigInt(whole) * ATOMIC_PER_QORT + BigInt(fraction.padEnd(8, '0'));
}

function shownMatches(
  shown: ShownTransaction | null | undefined,
  type: number,
  fee: bigint | null
): boolean {
  if (!shown || typeof shown !== 'object') return false;
  if (shown.type !== USER_TX_TYPE_NAMES.get(type)) return false;
  if (fee === null) return true;
  try {
    return parseDecimalAmount(shown.fee, { allowZero: true }).atomic === fee;
  } catch {
    return false;
  }
}

/** The decode's asset id: a whole number, or its digits as text; else null. */
function assetIdOf(value: unknown): bigint | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;
  }
  return typeof value === 'string' && /^\d+$/.test(value)
    ? BigInt(value)
    : null;
}

/**
 * The node's decode of a transfer must say what its bytes move: the same
 * `recipient` and `amount`, and for a TRANSFER_ASSET the same `assetId`. A
 * field left out counts as a difference, as a missing type or fee does.
 * The names and shapes are those of Core's PaymentTransactionData and
 * TransferAssetTransactionData (recipient text, amount as decimal text
 * through Core's AmountTypeAdapter, assetId a long); paymentAnswer.test.ts
 * has Core's PAYMENT JSON with `amount: '1.00000000'`. The amount is
 * compared as exact text: a number or "5e0" is not Core's answer. The dialog
 * shows the bytes either way; this is the node's second reading of them.
 */
function decodeAgrees(
  shown: ShownTransaction,
  transfer: ValueTransfer
): boolean {
  if (shown.recipient !== transfer.recipient) return false;
  if (amountTextAtomic(shown.amount) !== transfer.amount) return false;
  return (
    transfer.type === PAYMENT_TX_TYPE ||
    assetIdOf(shown.assetId) === transfer.assetId
  );
}

function valueFeeAboveLimit(fee: bigint): never {
  return refuse(
    'fee_limit',
    i18n.t(
      'core:qdn_publish.tx_fee_above_limit',
      opts({
        fee: formatAtomicAmount(fee),
        limit: formatAtomicAmount(MAX_VALUE_TRANSFER_FEE_ATOMIC),
      })
    )
  );
}

/** A Q-App's transaction GO is ready to sign, once the user approves it. */
export interface CheckedQappTx {
  /** The Q-App's Base58 text, checked to be exactly `unsigned`. */
  readonly text: string;
  readonly unsigned: Uint8Array;
  readonly bytesToSign: Uint8Array;
  /**
   * A PAYMENT's or TRANSFER_ASSET's recipient, amount, asset and fee, read
   * from `unsigned`, for the dialog; null for every other type.
   */
  readonly transfer: ValueTransfer | null;
  /**
   * Whether the fee in the bytes was matched with the decode's: false for a
   * CHAT, whose fee GO does not read.
   */
  readonly feeChecked: boolean;
}

/**
 * SIGN_TRANSACTION, before the dialog: the Q-App's own unsigned bytes must be
 * a transaction of this account, of the type and fee the node's decode
 * (`shown`) has. A PAYMENT or TRANSFER_ASSET is read in full: it must be
 * well formed, carry no more than MAX_VALUE_TRANSFER_FEE_QORT, and agree with
 * the decode (decodeAgrees); its dialog then shows what the bytes move. GO
 * works out the signing bytes itself. Nothing else of other types is checked:
 * the Q-App built them and their dialog says the rest is the node's reading.
 */
export function checkQappTransaction(
  unsignedBase58: unknown,
  options: {
    /** The bytes, or Base58 as GO stores it. */
    ownPublicKey: Uint8Array | string;
    shown: ShownTransaction | null | undefined;
  }
): CheckedQappTx {
  if (
    typeof unsignedBase58 === 'string' &&
    unsignedBase58.length > MAX_QAPP_TX_CHARS
  ) {
    refuse('size', i18n.t('core:qdn_publish.tx_too_large', opts()));
  }
  let own: Uint8Array;
  let unsigned: Uint8Array;
  let type: number;
  let toSign: Uint8Array;
  let fee: bigint | null;
  let transfer: ValueTransfer | null;
  try {
    own =
      typeof options.ownPublicKey === 'string'
        ? decodeBase58Strict(options.ownPublicKey, 64)
        : options.ownPublicKey;
    unsigned = decodeBase58Strict(unsignedBase58, MAX_QAPP_TX_CHARS);
    type = txType(unsigned);
    if (unsigned.length < MIN_USER_TX_BYTES || !USER_TX_TYPE_NAMES.has(type)) {
      return decodeFailed('type');
    }
    fee = txFee(unsigned);
    toSign = bytesForSigning(unsigned);
    transfer = readValueTransfer(unsigned);
  } catch (error) {
    if (error instanceof TxBytesError) return decodeFailed(error.problem);
    throw error;
  }
  if (!equalBytes(txCreatorKey(unsigned), own)) {
    refuse('creator', i18n.t('core:qdn_publish.tx_other_account', opts()));
  }
  // A15: a PAYMENT or TRANSFER_ASSET carries at most the value-transfer fee
  // ceiling. Read from the bytes, which are what gets signed.
  if (transfer && transfer.fee > MAX_VALUE_TRANSFER_FEE_ATOMIC) {
    valueFeeAboveLimit(transfer.fee);
  }
  if (!shownMatches(options.shown, type, fee)) {
    refuse('shown', i18n.t('core:qdn_publish.tx_not_as_shown', opts()));
  }
  if (transfer && !decodeAgrees(options.shown, transfer)) {
    unconfirmed('decode');
  }
  return Object.freeze({
    text: unsignedBase58 as string,
    unsigned,
    bytesToSign: toSign,
    transfer,
    feeChecked: fee !== null,
  });
}

/**
 * SIGN_TRANSACTION, after the user approved: still this account's
 * transaction, and the node's convert answer agrees with GO's signing bytes.
 */
export async function confirmQappTransaction(
  checked: CheckedQappTx,
  options: {
    ownPublicKey: Uint8Array;
    nodeConvert: (unsignedBase58: string) => Promise<unknown>;
  }
): Promise<{ unsigned: Uint8Array; bytesToSign: Uint8Array }> {
  if (!equalBytes(txCreatorKey(checked.unsigned), options.ownPublicKey)) {
    refuse('creator', i18n.t('core:qdn_publish.tx_other_account', opts()));
  }
  // Signed over the unsigned bytes as they are, except ARBITRARY: no need to
  // encode them again.
  const toSign58 =
    txType(checked.unsigned) === ARBITRARY_TX_TYPE
      ? Base58.encode(checked.bytesToSign)
      : checked.text;
  matchNodeConvert(toSign58, await options.nodeConvert(checked.text));
  return { unsigned: checked.unsigned, bytesToSign: checked.bytesToSign };
}

/** SIGN_TRANSACTION in one go: checkQappTransaction then confirm. */
export async function qappBytesToSign(
  unsignedBase58: unknown,
  options: {
    ownPublicKey: Uint8Array;
    shown: ShownTransaction | null | undefined;
    nodeConvert: (unsignedBase58: string) => Promise<unknown>;
  }
): Promise<{ unsigned: Uint8Array; bytesToSign: Uint8Array }> {
  return confirmQappTransaction(
    checkQappTransaction(unsignedBase58, options),
    options
  );
}
