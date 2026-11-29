import Base58Untyped from '../../encryption/Base58';
import { serializeArbitraryTx, type ArbitraryTx } from '../arbitraryTxBytes';

/**
 * Test helper: an unsigned ARBITRARY shaped the way Core's builder answers a
 * GO publish (group 0, nonce 0, PUT, no payments, a 32-byte hash). Tests that
 * stub /transactions/convert or an upload answer build their bytes here, so
 * GO's check (nodeTxCheck.ts) sees a real transaction.
 */

const Base58 = Base58Untyped as unknown as {
  encode(bytes: Uint8Array): string;
};

const filled = (length: number, value: number) =>
  new Uint8Array(length).fill(value);
const text = (value: string) => new TextEncoder().encode(value);

export function makeArbitraryTx(
  overrides: Partial<ArbitraryTx> & {
    nameText?: string | null;
    identifierText?: string | null;
  } = {}
): ArbitraryTx {
  const { nameText, identifierText, ...fields } = overrides;
  return {
    timestamp: BigInt(Date.now()),
    txGroupId: 0,
    reference: filled(64, 1),
    creatorPublicKey: filled(32, 2),
    nonce: 0,
    name:
      nameText === undefined
        ? text('Alice')
        : nameText === null
          ? null
          : text(nameText),
    identifier:
      identifierText === undefined
        ? text('vote-1')
        : identifierText === null
          ? null
          : text(identifierText),
    method: 0,
    secret: filled(32, 3),
    compression: 1,
    payments: [],
    service: 801,
    dataType: 'DATA_HASH',
    data: filled(32, 4),
    size: 976,
    metadataHash: filled(32, 5),
    fee: BigInt(1_000_000),
    ...fields,
  };
}

export function makeArbitraryBase58(
  overrides: Parameters<typeof makeArbitraryTx>[0] = {}
): string {
  return Base58.encode(serializeArbitraryTx(makeArbitraryTx(overrides)));
}
