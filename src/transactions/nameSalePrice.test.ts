import { describe, expect, it } from 'vitest';
import nacl from 'tweetnacl';
import { createTransaction } from './transactions';

const KEYS = nacl.sign.keyPair();
const NAME = 'goodname';
const SELL_NAME = 5;
const BUY_NAME = 7;
/** Type, timestamp, group, reference, public key, name length and name. */
const PRICE_AT = 4 + 8 + 4 + 64 + 32 + 4 + NAME.length;

/** The price in the bytes GO signs, in units of 0.00000001 QORT. */
const signedPrice = (type: number, sellPrice: number) => {
  const tx = createTransaction(
    type,
    { publicKey: KEYS.publicKey, privateKey: KEYS.secretKey },
    {
      fee: 0.01,
      name: NAME,
      sellPrice,
      lastReference: new Uint8Array(64).fill(9),
      timestamp: 1764400000000,
      ...(type === BUY_NAME ? { recipient: new Uint8Array(25).fill(1) } : {}),
    }
  );
  const bytes = Uint8Array.from(tx.generateBase());
  return new DataView(bytes.buffer).getBigInt64(PRICE_AT);
};

describe.each([
  ['SELL_NAME', SELL_NAME],
  ['BUY_NAME', BUY_NAME],
])('%s', (_name, type) => {
  it.each([
    [2.3, 230000000n],
    [0.29, 29000000n],
    [2.00999999, 200999999n],
    [0.00000001, 1n],
    [5, 500000000n],
  ])('signs a price of %d QORT exactly', (price, units) => {
    expect(signedPrice(type, price)).toBe(units);
  });

  it('signs every price with two decimals exactly', () => {
    const wrong = [];
    // Every 0.07 QORT up to 140: enough to hit each kind of rounding.
    for (let cents = 7; cents <= 14000; cents += 7) {
      if (signedPrice(type, cents / 100) !== BigInt(cents) * 1000000n) {
        wrong.push(cents / 100);
      }
    }
    expect(wrong).toEqual([]);
  });
});
