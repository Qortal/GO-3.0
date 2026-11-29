import { sha256 } from '@noble/hashes/sha2.js';
import Base58Untyped from '../../encryption/Base58';

/**
 * Test builders for PAYMENT and TRANSFER_ASSET, written field by field as
 * GO's builders write them (see valueTxBytes.ts). Tests only.
 */

const Base58 = Base58Untyped as unknown as {
  encode(bytes: Uint8Array): string;
};

/** Version bytes: "Q" account, "A" AT. */
export const ACCOUNT_VERSION = 58;
export const AT_VERSION = 23;

/** A valid 25-byte address: version, a 20-byte hash of `fill`, checksum. */
export function addressBytes(fill: number, version = ACCOUNT_VERSION) {
  const body = new Uint8Array(21).fill(fill);
  body[0] = version;
  const checksum = sha256(sha256(body)).slice(0, 4);
  return Uint8Array.from([...body, ...checksum]);
}

export const addressOf = (fill: number, version = ACCOUNT_VERSION) =>
  Base58.encode(addressBytes(fill, version));

export interface ValueTxFields {
  type: number;
  timestamp: bigint;
  txGroupId: number;
  reference: Uint8Array;
  creatorPublicKey: Uint8Array;
  recipient: Uint8Array;
  /** Written for TRANSFER_ASSET only. */
  assetId: bigint;
  amount: bigint;
  fee: bigint;
}

function write(tx: ValueTxFields, withAsset: boolean): Uint8Array {
  const out = new Uint8Array(
    4 + 8 + 4 + 64 + 32 + tx.recipient.length + (withAsset ? 24 : 16)
  );
  const view = new DataView(out.buffer);
  let at = 0;
  view.setInt32(at, tx.type);
  view.setBigInt64((at += 4), tx.timestamp);
  view.setInt32((at += 8), tx.txGroupId);
  out.set(tx.reference, (at += 4));
  out.set(tx.creatorPublicKey, (at += 64));
  out.set(tx.recipient, (at += 32));
  at += tx.recipient.length;
  if (withAsset) {
    view.setBigInt64(at, tx.assetId);
    at += 8;
  }
  view.setBigInt64(at, tx.amount);
  view.setBigInt64(at + 8, tx.fee);
  return out;
}

const defaults = (type: number): ValueTxFields => ({
  type,
  timestamp: BigInt(1764400000000),
  txGroupId: 0,
  reference: new Uint8Array(64).fill(3),
  creatorPublicKey: new Uint8Array(32).fill(4),
  recipient: addressBytes(7),
  assetId: BigInt(0),
  amount: BigInt(500000000),
  fee: BigInt(1000000),
});

/** A PAYMENT of 5 QORT to addressOf(7), fee 0.01, unless overridden. */
export const paymentTxBytes = (overrides: Partial<ValueTxFields> = {}) =>
  write({ ...defaults(2), ...overrides }, false);

/** A TRANSFER_ASSET of 5 of asset 0 to addressOf(7), unless overridden. */
export const transferAssetTxBytes = (overrides: Partial<ValueTxFields> = {}) =>
  write({ ...defaults(12), ...overrides }, true);
