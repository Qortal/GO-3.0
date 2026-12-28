import i18n from 'i18next';
import Base58Untyped from '../encryption/Base58';
import publicKeyToAddressUntyped from '../utils/generateWallet/publicKeyToAddress';
import {
  decodeBase58Strict,
  equalBytes,
  TxBytesError,
} from './arbitraryTxBytes';
import {
  checkTxTimestamp,
  MAX_PUBLISH_FEE_ATOMIC,
  NodeTxRefusedError,
  txCheckNow,
} from './nodeTxCheck';
import {
  formatAtomicAmount,
  InvalidAmountError,
  parseDecimalAmount,
} from './paymentSafety';
import { ADDRESS_BYTES, parseDeployAtTx, parseMessageTx } from './tradeTxBytes';

/**
 * GO signs only the trade-bot transaction it asked for (A17, sell orders).
 *
 * To sell QORT, GO asks the node's trade bot to build a DEPLOY_AT; to cancel,
 * a MESSAGE to the trade's AT. The node answers unsigned bytes. GO reads them
 * and refuses to sign unless they are what it asked for, so a node cannot
 * get any other transaction (a PAYMENT of the balance, a higher fee) signed.
 * The fees are bounded too: the sell fee is the 0.02 QORT the dialog shows,
 * and the cancel fee, which the node itself tells GO, is refused above
 * 0.1 QORT before the dialog.
 *
 * What stays the node's: the AT's code and its trade key. Core's trade bot
 * runs the trade on the node, so the QORT put up for sale is in the node's
 * hands either way; GO makes sure that is all it is.
 */

const Base58 = Base58Untyped as unknown as {
  encode(bytes: Uint8Array): string;
  decode(text: string): Uint8Array;
};
const publicKeyToAddress = publicKeyToAddressUntyped as unknown as (
  publicKey: Uint8Array,
  qora?: boolean
) => string;

/** What GO adds to the QORT for sale, so the AT can pay its own fees. */
export const SELL_ORDER_AT_FEES_ATOMIC = BigInt(1_000_000);
/**
 * The fee the sell dialog shows. Core asks 0.02 QORT for a trade's DEPLOY_AT
 * (two 0.01 units for its ~1,300 bytes).
 */
export const SELL_ORDER_FEE_ATOMIC = BigInt(2_000_000);
/** Core's trade-bot transactions are about 1,300 bytes (1,800 characters). */
const MAX_TRADE_TX_CHARS = 8192;
/**
 * At most 0.1 QORT for a cancel, as for a publish (Core asks 0.01 today). The
 * fee shown comes from the same node that builds the cancel.
 */
export const MAX_CANCEL_FEE_ATOMIC = MAX_PUBLISH_FEE_ATOMIC;
/** ACCT buildCancelMessage: the AT creator's address, zero-padded. */
const CANCEL_MESSAGE_BYTES = 32;

const refuse = (
  reason: string,
  key: string,
  values?: Record<string, unknown>
): never => {
  throw new NodeTxRefusedError(
    reason,
    i18n.t(key, { postProcess: 'capitalizeFirstChar', ...(values || {}) })
  );
};

const changed = (reason: string): never =>
  refuse(reason, 'core:qdn_publish.node_changed_transaction');

const otherAccount = (): never =>
  refuse('creator', 'core:qdn_publish.tx_other_account');

function readTradeTx<T>(
  unsignedBase58: unknown,
  parse: (unsigned: Uint8Array) => T
): { unsigned: Uint8Array; tx: T } {
  try {
    const unsigned = decodeBase58Strict(unsignedBase58, MAX_TRADE_TX_CHARS);
    return { unsigned, tx: parse(unsigned) };
  } catch (error) {
    if (error instanceof TxBytesError) return changed(error.problem);
    throw error;
  }
}

/** A JSON number that Core reads as exactly `atomic` 1e-8 QORT. */
function exactJsonAmount(atomic: bigint): number {
  const text = formatAtomicAmount(atomic);
  const value = Number(text);
  if (JSON.stringify(value) !== text) throw new InvalidAmountError();
  return value;
}

export interface SellOrderAmounts {
  /** The amount for sale, as the dialog shows it. */
  readonly qortText: string;
  /** The two numbers GO sends to /crosschain/tradebot/create. */
  readonly qortAmount: number;
  readonly fundingQortAmount: number;
  /** What the DEPLOY_AT must fund the AT with, in 1e-8 QORT. */
  readonly fundingAtomic: bigint;
}

/**
 * The sell amounts, exact. Core reads each as decimal text and refuses more
 * than 8 places, so the funding is added in 1e-8 QORT rather than as a float
 * sum (123.45 + 0.01 is 123.46000000000001). Throws InvalidAmountError.
 */
export function sellOrderAmounts(qortAmount: unknown): SellOrderAmounts {
  const qort = parseDecimalAmount(qortAmount);
  const fundingAtomic = qort.atomic + SELL_ORDER_AT_FEES_ATOMIC;
  return Object.freeze({
    qortText: qort.text,
    qortAmount: exactJsonAmount(qort.atomic),
    fundingQortAmount: exactJsonAmount(fundingAtomic),
    fundingAtomic,
  });
}

/**
 * The node's unsigned DEPLOY_AT for a sell order: this account's, in no
 * group, dated now, funding the AT with exactly `fundingAtomic` QORT, for a
 * fee no higher than the dialog showed. Returns the bytes to sign, which are
 * exactly the bytes read.
 */
export function checkSellOrderTx(
  unsignedBase58: unknown,
  options: { ownPublicKey: Uint8Array; fundingAtomic: bigint; now?: number }
): Uint8Array {
  const { ownPublicKey, fundingAtomic, now = txCheckNow() } = options;
  const { unsigned, tx } = readTradeTx(unsignedBase58, parseDeployAtTx);
  if (!equalBytes(tx.creatorPublicKey, ownPublicKey)) otherAccount();
  checkTxTimestamp(tx.timestamp, now);
  if (tx.txGroupId !== 0) changed('group');
  if (tx.assetId !== BigInt(0)) changed('asset');
  if (tx.amount !== fundingAtomic) changed('amount');
  if (tx.fee <= BigInt(0) || tx.fee > SELL_ORDER_FEE_ATOMIC) changed('fee');
  return unsigned;
}

/**
 * The MESSAGE fee the cancel dialog is about to show (QORT text from getFee),
 * in 1e-8 QORT: readable and no more than MAX_CANCEL_FEE_ATOMIC. Checked
 * before the dialog.
 */
export function checkShownCancelFee(feeText: unknown): bigint {
  let fee: bigint;
  try {
    fee = parseDecimalAmount(feeText, { allowZero: true }).atomic;
  } catch {
    return refuse('fee_invalid', 'question:message.error.fee_invalid');
  }
  if (fee > MAX_CANCEL_FEE_ATOMIC) {
    refuse('fee_limit', 'question:message.error.fee_above_limit', {
      fee: formatAtomicAmount(fee),
      limit: formatAtomicAmount(MAX_CANCEL_FEE_ATOMIC),
    });
  }
  return fee;
}

/** The data of Core's cancel MESSAGE for an AT this key created. */
export function cancelMessageData(ownPublicKey: Uint8Array): Uint8Array {
  const data = new Uint8Array(CANCEL_MESSAGE_BYTES);
  data.set(Base58.decode(publicKeyToAddress(ownPublicKey, false)));
  return data;
}

/**
 * The node's unsigned cancel for a sell order: a MESSAGE from this account,
 * in no group, dated now, to `atAddress`, moving nothing, unencrypted, with
 * Core's cancel data, for a fee no higher than the dialog showed (0 when the
 * node did proof of work instead). Returns the bytes to sign.
 */
export function checkCancelOrderTx(
  unsignedBase58: unknown,
  options: {
    ownPublicKey: Uint8Array;
    atAddress: unknown;
    shownFeeAtomic: bigint;
    now?: number;
  }
): Uint8Array {
  const {
    ownPublicKey,
    atAddress,
    shownFeeAtomic,
    now = txCheckNow(),
  } = options;
  const { unsigned, tx } = readTradeTx(unsignedBase58, parseMessageTx);
  if (!equalBytes(tx.creatorPublicKey, ownPublicKey)) otherAccount();
  checkTxTimestamp(tx.timestamp, now);
  if (tx.txGroupId !== 0) changed('group');
  let at: Uint8Array | null = null;
  try {
    at = decodeBase58Strict(atAddress, 64);
  } catch (error) {
    if (!(error instanceof TxBytesError)) throw error;
  }
  if (
    !at ||
    at.length !== ADDRESS_BYTES ||
    !tx.recipient ||
    !equalBytes(tx.recipient, at)
  ) {
    changed('recipient');
  }
  if (tx.amount !== BigInt(0)) changed('amount');
  if (tx.isEncrypted || tx.isText) changed('flags');
  if (!equalBytes(tx.data, cancelMessageData(ownPublicKey))) changed('data');
  if (tx.fee < BigInt(0) || tx.fee > shownFeeAtomic) changed('fee');
  return unsigned;
}
