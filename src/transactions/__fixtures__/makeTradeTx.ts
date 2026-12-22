/**
 * Test builders for the two trade-bot transactions, written field by field as
 * Core's transformers write them (see tradeTxBytes.ts). Tests only.
 */

export interface DeployAtFields {
  type: number;
  timestamp: bigint;
  txGroupId: number;
  reference: Uint8Array;
  creatorPublicKey: Uint8Array;
  name: string;
  description: string;
  atType: string;
  tags: string;
  creationBytes: Uint8Array;
  amount: bigint;
  assetId: bigint;
  fee: bigint;
}

export interface MessageFields {
  type: number;
  timestamp: bigint;
  txGroupId: number;
  reference: Uint8Array;
  creatorPublicKey: Uint8Array;
  nonce: number;
  /** Null: no recipient (flag 0). */
  recipient: Uint8Array | null;
  amount: bigint;
  /** Written only when the amount is not 0. */
  assetId: bigint;
  data: Uint8Array;
  isEncrypted: number;
  isText: number;
  fee: bigint;
}

class Out {
  private parts: number[] = [];
  int32(value: number) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setInt32(0, value);
    this.parts.push(...b);
  }
  int64(value: bigint) {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigInt64(0, value);
    this.parts.push(...b);
  }
  byte(value: number) {
    this.parts.push(value & 0xff);
  }
  bytes(value: Uint8Array) {
    this.parts.push(...value);
  }
  sized(value: Uint8Array) {
    this.int32(value.length);
    this.bytes(value);
  }
  done() {
    return new Uint8Array(this.parts);
  }
}

const text = (value: string) => new TextEncoder().encode(value);

function head(out: Out, tx: DeployAtFields | MessageFields) {
  out.int32(tx.type);
  out.int64(tx.timestamp);
  out.int32(tx.txGroupId);
  out.bytes(tx.reference);
  out.bytes(tx.creatorPublicKey);
}

/** A sell order's DEPLOY_AT as Core's trade bot builds it. */
export function deployAtBytes(overrides: Partial<DeployAtFields> = {}) {
  const tx: DeployAtFields = {
    type: 16,
    timestamp: BigInt(Date.now()),
    txGroupId: 0,
    reference: new Uint8Array(64).fill(1),
    creatorPublicKey: new Uint8Array(32).fill(2),
    name: 'QORT/LTC ACCT',
    description: 'QORT/LTC cross-chain trade',
    atType: 'ACCT',
    tags: 'ACCT QORT LTC',
    creationBytes: new Uint8Array(1034).fill(3),
    amount: BigInt(5_601_000_000),
    assetId: BigInt(0),
    fee: BigInt(2_000_000),
    ...overrides,
  };
  const out = new Out();
  head(out, tx);
  out.sized(text(tx.name));
  out.sized(text(tx.description));
  out.sized(text(tx.atType));
  out.sized(text(tx.tags));
  out.sized(tx.creationBytes);
  out.int64(tx.amount);
  out.int64(tx.assetId);
  out.int64(tx.fee);
  return out.done();
}

/** A MESSAGE to an AT as Core's /crosschain/tradeoffer builds it. */
export function messageBytes(overrides: Partial<MessageFields> = {}) {
  const tx: MessageFields = {
    type: 17,
    timestamp: BigInt(Date.now()),
    txGroupId: 0,
    reference: new Uint8Array(64).fill(1),
    creatorPublicKey: new Uint8Array(32).fill(2),
    nonce: 0,
    recipient: new Uint8Array(25).fill(23),
    amount: BigInt(0),
    assetId: BigInt(0),
    data: new Uint8Array(32),
    isEncrypted: 0,
    isText: 0,
    fee: BigInt(1_000_000),
    ...overrides,
  };
  const out = new Out();
  head(out, tx);
  out.int32(tx.nonce);
  if (tx.recipient) {
    out.byte(1);
    out.bytes(tx.recipient);
  } else {
    out.byte(0);
  }
  out.int64(tx.amount);
  if (tx.amount !== BigInt(0)) out.int64(tx.assetId);
  out.sized(tx.data);
  out.byte(tx.isEncrypted);
  out.byte(tx.isText);
  out.int64(tx.fee);
  return out.done();
}
