import Base58Untyped from '../encryption/Base58';
import { TxBytesError, TxReader, txType } from './arbitraryTxBytes';
import {
  isValidPaymentAddress,
  PAYMENT_TX_TYPE,
  TRANSFER_ASSET_TX_TYPE,
} from './paymentSafety';
import {
  ADDRESS_BYTES,
  readerFor,
  readHead,
  type TxHead,
} from './tradeTxBytes';

/**
 * PAYMENT and TRANSFER_ASSET, read from the bytes a Q-App asks GO to sign
 * (SIGN_TRANSACTION), so the dialog shows what is really signed. Both are
 * signed over their unsigned bytes as they are. All big-endian, as GO's own
 * builders write them (PaymentTransaction.ts, TransferAssetTransaction.ts):
 *
 * PAYMENT, 153 bytes: type, timestamp, txGroupId, reference(64), creator
 * key(32), recipient(25), amount, fee.
 *
 * TRANSFER_ASSET, 161 bytes: the same head, recipient(25), asset id, amount,
 * fee.
 *
 * Amounts are in 1e-8 units, of QORT or of the asset.
 */

const Base58 = Base58Untyped as unknown as {
  encode(bytes: Uint8Array): string;
};

export interface PaymentTx extends TxHead {
  /** Base58: an account ("Q…") or AT ("A…") address, checksum checked. */
  readonly recipient: string;
  /** More than 0, in 1e-8 QORT. */
  readonly amount: bigint;
  /** 0 or more, in 1e-8 QORT. */
  readonly fee: bigint;
}

export interface TransferAssetTx extends PaymentTx {
  /** 0 (QORT) or more. `amount` is in 1e-8 of this asset. */
  readonly assetId: bigint;
}

/** What a PAYMENT or TRANSFER_ASSET moves, as its bytes have it. */
export interface ValueTransfer {
  readonly type: typeof PAYMENT_TX_TYPE | typeof TRANSFER_ASSET_TX_TYPE;
  readonly recipient: string;
  readonly amount: bigint;
  /** Null for a PAYMENT, which moves QORT. */
  readonly assetId: bigint | null;
  readonly fee: bigint;
}

const ZERO = BigInt(0);

function readRecipient(r: TxReader): string {
  const address = Base58.encode(r.take(ADDRESS_BYTES));
  if (!isValidPaymentAddress(address)) {
    throw new TxBytesError('parse', 'recipient');
  }
  return address;
}

function readAmount(r: TxReader): bigint {
  const amount = r.int64();
  if (amount <= ZERO) throw new TxBytesError('parse', 'amount');
  return amount;
}

function readFee(r: TxReader): bigint {
  const fee = r.int64();
  if (fee < ZERO) throw new TxBytesError('parse', 'fee');
  return fee;
}

/**
 * Reads an unsigned PAYMENT strictly: exactly 153 bytes, a valid recipient
 * address, an amount above 0 and no negative fee.
 */
export function parsePaymentTx(unsigned: Uint8Array): PaymentTx {
  const r = readerFor(unsigned);
  const head = readHead(r, PAYMENT_TX_TYPE);
  const recipient = readRecipient(r);
  const amount = readAmount(r);
  const fee = readFee(r);
  if (r.remaining() !== 0) throw new TxBytesError('trailing');
  return { ...head, recipient, amount, fee };
}

/**
 * Reads an unsigned TRANSFER_ASSET strictly: exactly 161 bytes, a valid
 * recipient address, an asset id of 0 or more, an amount above 0 and no
 * negative fee.
 */
export function parseTransferAssetTx(unsigned: Uint8Array): TransferAssetTx {
  const r = readerFor(unsigned);
  const head = readHead(r, TRANSFER_ASSET_TX_TYPE);
  const recipient = readRecipient(r);
  const assetId = r.int64();
  if (assetId < ZERO) throw new TxBytesError('parse', 'asset id');
  const amount = readAmount(r);
  const fee = readFee(r);
  if (r.remaining() !== 0) throw new TxBytesError('trailing');
  return { ...head, recipient, assetId, amount, fee };
}

/**
 * The transfer of a PAYMENT or TRANSFER_ASSET, read strictly (throws
 * TxBytesError); null for any other type.
 */
export function readValueTransfer(unsigned: Uint8Array): ValueTransfer | null {
  const type = txType(unsigned);
  if (type === PAYMENT_TX_TYPE) {
    const { recipient, amount, fee } = parsePaymentTx(unsigned);
    return Object.freeze({ type, recipient, amount, assetId: null, fee });
  }
  if (type === TRANSFER_ASSET_TX_TYPE) {
    const { recipient, assetId, amount, fee } = parseTransferAssetTx(unsigned);
    return Object.freeze({ type, recipient, amount, assetId, fee });
  }
  return null;
}
