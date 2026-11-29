import { describe, expect, it, vi } from 'vitest';

// src/test/setup.ts stubs asmcrypto out; address checks need the real SHA-256.
vi.mock('asmcrypto.js/asmcrypto.all.js', async (importOriginal) =>
  importOriginal()
);
// Errors carry the i18n key, so a test can tell which refusal it got.
vi.mock('i18next', () => ({
  default: {
    t: (key: string, options?: Record<string, unknown>) => {
      const params = { ...(options || {}) };
      delete params.postProcess;
      return Object.keys(params).length
        ? `${key} ${JSON.stringify(params)}`
        : key;
    },
  },
}));

import { Sha256 } from 'asmcrypto.js';
import Base58Untyped from '../encryption/Base58';
import publicKeyToAddressUntyped from '../utils/generateWallet/publicKeyToAddress';
import {
  checkSignedTransactionFee,
  checkTransactionFee,
  checkValueTransferFee,
  FeeNotApprovedError,
  formatAtomicAmount,
  InvalidAmountError,
  InvalidAssetIdError,
  InvalidRecipientError,
  isLookupSafeName,
  isValidPaymentAddress,
  MAX_VALUE_TRANSFER_FEE_QORT,
  maxTransactionFeeQort,
  parseAssetId,
  parseDecimalAmount,
  recipientDisplayLabel,
  recipientFromNameRecord,
  TRANSFER_ASSET_TX_TYPE,
} from './paymentSafety';

/* eslint-disable @typescript-eslint/no-explicit-any */
const Base58 = Base58Untyped as any;
const publicKeyToAddress = publicKeyToAddressUntyped as any;
/* eslint-enable @typescript-eslint/no-explicit-any */

const ownerAddress = String(publicKeyToAddress(new Uint8Array(32).fill(7)));

/** 25 address bytes with `version` and a correct checksum, in Base58. */
function addressWithVersion(version: number, fill = 5): string {
  const body = new Uint8Array(21).fill(fill);
  body[0] = version;
  const first = new Sha256().process(body).finish().result;
  const checksum = new Sha256().process(first).finish().result.slice(0, 4);
  const bytes = new Uint8Array(25);
  bytes.set(body);
  bytes.set(checksum, 21);
  return Base58.encode(bytes) as string;
}

describe('isValidPaymentAddress (GO-20)', () => {
  it('accepts account ("Q") and AT ("A") addresses, as Core does', () => {
    const at = addressWithVersion(23);
    expect(at.startsWith('A')).toBe(true);
    expect(isValidPaymentAddress(at)).toBe(true);
    expect(isValidPaymentAddress(ownerAddress)).toBe(true);
    expect(isValidPaymentAddress(addressWithVersion(58))).toBe(true);
  });

  it('refuses other version bytes, broken checksums and non-addresses', () => {
    expect(isValidPaymentAddress(addressWithVersion(0))).toBe(false);
    expect(isValidPaymentAddress(addressWithVersion(57))).toBe(false);
    const bytes = Base58.decode(addressWithVersion(23)) as Uint8Array;
    const broken = new Uint8Array(bytes);
    broken[24] ^= 0x01;
    expect(isValidPaymentAddress(Base58.encode(broken))).toBe(false);
    expect(isValidPaymentAddress('alice')).toBe(false);
    expect(isValidPaymentAddress('')).toBe(false);
    expect(isValidPaymentAddress(undefined)).toBe(false);
  });
});

describe('parseDecimalAmount', () => {
  it.each([
    ['1.5', '1.5', BigInt(150000000)],
    [' 2 ', '2', BigInt(200000000)],
    ['00012.50', '12.5', BigInt(1250000000)],
    ['.5', '0.5', BigInt(50000000)],
    ['3.', '3', BigInt(300000000)],
    ['0.00000001', '0.00000001', BigInt(1)],
    ['12345678.12345678', '12345678.12345678', BigInt('1234567812345678')],
  ])('parses the string %j as %s', (input, text, atomic) => {
    const parsed = parseDecimalAmount(input);
    expect(parsed.text).toBe(text);
    expect(parsed.atomic).toBe(atomic);
    expect(Math.round(parsed.value * 1e8)).toBe(Number(atomic));
  });

  it('rounds numbers to 8 places, as the transaction builders do', () => {
    expect(parseDecimalAmount(1.5).text).toBe('1.5');
    expect(parseDecimalAmount(0.1 + 0.2).text).toBe('0.3');
    expect(parseDecimalAmount(0.1 + 0.2).value).toBe(0.3);
    expect(parseDecimalAmount(0.00000001).text).toBe('0.00000001');
    expect(parseDecimalAmount(1000).text).toBe('1000');
  });

  it.each([
    '1e3',
    '0x10',
    '0b11',
    'Infinity',
    'NaN',
    '-1',
    '+1',
    '1,5',
    '1.2.3',
    '',
    '   ',
    '.',
    '1.123456789',
    '١٢', // Arabic-Indic digits
    '9999999999999999999',
  ])('refuses the string %j', (input) => {
    expect(() => parseDecimalAmount(input)).toThrow(InvalidAmountError);
  });

  it.each([
    [Number.NaN],
    [Number.POSITIVE_INFINITY],
    [-1],
    [1e21],
    [null],
    [undefined],
    [{}],
    [[1]],
    [true],
  ])('refuses %j', (input) => {
    expect(() => parseDecimalAmount(input)).toThrow(InvalidAmountError);
  });

  it('refuses zero unless allowed', () => {
    expect(() => parseDecimalAmount('0')).toThrow(InvalidAmountError);
    expect(() => parseDecimalAmount(0)).toThrow(InvalidAmountError);
    expect(() => parseDecimalAmount(0.000000001)).toThrow(InvalidAmountError);
    expect(parseDecimalAmount('0', { allowZero: true }).atomic).toBe(BigInt(0));
  });

  it('formats atomic amounts without trailing zeros', () => {
    expect(formatAtomicAmount(BigInt(0))).toBe('0');
    expect(formatAtomicAmount(BigInt(100000000))).toBe('1');
    expect(formatAtomicAmount(BigInt(1000001))).toBe('0.01000001');
  });
});

describe('checkValueTransferFee (GO-19)', () => {
  it('returns the node fee unchanged when it matches or is below the approved fee', () => {
    expect(checkValueTransferFee('0.01000000', '0.01000000')).toBe(
      '0.01000000'
    );
    expect(checkValueTransferFee('0.00500000', '0.01')).toBe('0.00500000');
    expect(checkValueTransferFee(0.01, 0.01)).toBe(0.01);
  });

  it('refuses a fee above the approved one', () => {
    expect(() => checkValueTransferFee('0.02000000', '0.01000000')).toThrow(
      FeeNotApprovedError
    );
    expect(() => checkValueTransferFee('0.02000000', '0.01000000')).toThrow(
      /fee_above_approved.*"fee":"0.02".*"approved":"0.01"/
    );
  });

  it('refuses a fee above the ceiling, with or without an approved fee', () => {
    expect(() => checkValueTransferFee('950.00000000')).toThrow(
      /fee_above_limit/
    );
    expect(() => checkValueTransferFee('950', '1000')).toThrow(
      /fee_above_limit/
    );
    expect(checkValueTransferFee(MAX_VALUE_TRANSFER_FEE_QORT)).toBe(
      MAX_VALUE_TRANSFER_FEE_QORT
    );
  });

  it('applies only the ceiling when no fee was approved', () => {
    for (const approved of [undefined, null, '']) {
      expect(checkValueTransferFee('0.01000000', approved)).toBe('0.01000000');
    }
  });

  it.each([['NaN'], ['-0.01'], ['1e-2'], [undefined], [{}]])(
    'refuses an unreadable node fee %j',
    (nodeFee) => {
      expect(() => checkValueTransferFee(nodeFee, '0.01')).toThrow(
        /fee_invalid/
      );
    }
  );

  it('refuses an unreadable approved fee', () => {
    expect(() => checkValueTransferFee('0.01', 'abc')).toThrow(/fee_invalid/);
  });
});

describe('parseAssetId', () => {
  it.each([
    [0, 0],
    [5, 5],
    ['0', 0],
    ['17', 17],
  ])('reads %j as asset %j', (input, id) => {
    expect(parseAssetId(input)).toBe(id);
  });

  it.each([
    ['abc'],
    [''],
    [' 5'],
    ['5abc'],
    ['1e3'],
    ['-1'],
    [-1],
    [1.5],
    [Number.NaN],
    [Number.MAX_SAFE_INTEGER + 1],
    ['9007199254740993'],
    [null],
    [undefined],
    [{}],
  ])('refuses %j', (input) => {
    expect(() => parseAssetId(input)).toThrow(InvalidAssetIdError);
    expect(() => parseAssetId(input)).toThrow(
      'question:message.error.invalid_asset_id'
    );
  });
});

describe('isLookupSafeName (GO-20)', () => {
  it.each([
    'alice',
    'Alice Smith',
    'Who?',
    'a#b',
    'Q-App 2',
    'ü'.repeat(20), // 40 UTF-8 bytes
    '...',
  ])('accepts %j', (name) => {
    expect(isLookupSafeName(name)).toBe(true);
  });

  it.each([
    '',
    ' alice',
    'alice ',
    'a  b',
    'a\tb',
    'a\nb',
    'a/b',
    '../admin/stop',
    'a\\b',
    '.',
    '..',
    'a\u200bb',
    'a\u202eb',
    'a\u0000b',
    'x'.repeat(41),
    'ü'.repeat(21),
  ])('refuses %j', (name) => {
    expect(isLookupSafeName(name)).toBe(false);
  });

  it('refuses non-strings', () => {
    expect(isLookupSafeName(undefined)).toBe(false);
    expect(isLookupSafeName(5)).toBe(false);
  });
});

describe('recipientFromNameRecord (GO-20)', () => {
  it('uses the owner address and the name as Core spells it', () => {
    expect(
      recipientFromNameRecord('alice', { name: 'Alice', owner: ownerAddress })
    ).toEqual({ address: ownerAddress, name: 'Alice' });
    expect(recipientFromNameRecord('alice', { owner: ownerAddress })).toEqual({
      address: ownerAddress,
      name: 'alice',
    });
  });

  it.each([
    [{}],
    [null],
    ['not json'],
    [{ owner: '' }],
    [{ owner: 'Qnotanaddress' }],
    [{ owner: '../admin' }],
    [{ owner: 12 }],
  ])('refuses a record without a valid owner: %j', (record) => {
    expect(() => recipientFromNameRecord('alice', record)).toThrow(
      InvalidRecipientError
    );
  });

  it('refuses an AT address as a name owner (only accounts own names)', () => {
    expect(() =>
      recipientFromNameRecord('alice', { owner: addressWithVersion(23) })
    ).toThrow(InvalidRecipientError);
  });

  it('refuses an owner with a broken checksum', () => {
    const bytes = Base58.decode(ownerAddress) as Uint8Array;
    const broken = new Uint8Array(bytes);
    broken[24] ^= 0xff;
    expect(() =>
      recipientFromNameRecord('alice', { owner: Base58.encode(broken) })
    ).toThrow(InvalidRecipientError);
  });
});

describe('recipientDisplayLabel', () => {
  it('shows name and full address for a name, the address otherwise', () => {
    const t = (_key: string, options?: Record<string, unknown>) =>
      `${options?.name} (${options?.address})`;
    expect(
      recipientDisplayLabel({ address: ownerAddress, name: 'Alice' }, t)
    ).toBe(`Alice (${ownerAddress})`);
    expect(recipientDisplayLabel({ address: ownerAddress, name: '' }, t)).toBe(
      ownerAddress
    );
  });
});

describe('checkSignedTransactionFee (A15)', () => {
  // The shape Core's /transactions/decode actually answers with: `type` is a
  // NAME STRING and `fee` is DECIMAL text. A guard written against a numeric
  // type and an atomic fee returns early on every real payload.
  it('refuses a decoded PAYMENT whose fee is above the ceiling', () => {
    expect(() =>
      checkSignedTransactionFee({ type: 'PAYMENT', fee: '500.00000000' })
    ).toThrow(FeeNotApprovedError);
  });

  it('refuses a decoded TRANSFER_ASSET above the ceiling', () => {
    expect(() =>
      checkSignedTransactionFee({ type: 'TRANSFER_ASSET', fee: '1.00000001' })
    ).toThrow('question:message.error.fee_above_limit');
  });

  it('accepts a decoded PAYMENT at a normal fee', () => {
    const tx = { type: 'PAYMENT', fee: '0.01000000' };
    expect(checkSignedTransactionFee(tx)).toBe(tx);
  });

  it('accepts a fee exactly at the ceiling and a zero fee', () => {
    for (const fee of ['1.00000000', '0.00000000']) {
      const tx = { type: 'PAYMENT', fee };
      expect(checkSignedTransactionFee(tx)).toBe(tx);
    }
  });

  it('also accepts the numeric type the builders use', () => {
    expect(() => checkSignedTransactionFee({ type: 2, fee: '9.00' })).toThrow(
      FeeNotApprovedError
    );
    expect(checkSignedTransactionFee({ type: 2, fee: '0.01' })).toEqual({
      type: 2,
      fee: '0.01',
    });
  });

  it('leaves a transaction that is not a valued transfer alone', () => {
    for (const type of ['DEPLOY_AT', 'ISSUE_ASSET', 16, 1]) {
      const tx = { type, fee: '999.00000000' };
      expect(checkSignedTransactionFee(tx)).toBe(tx);
    }
  });

  it('fails closed on a valued transaction whose fee it cannot read', () => {
    for (const fee of ['', 'abc', '-1', '-0.00000001', undefined, null]) {
      expect(() => checkSignedTransactionFee({ type: 'PAYMENT', fee })).toThrow(
        'question:message.error.fee_invalid'
      );
    }
  });

  it('uses 12 for TRANSFER_ASSET, not the AT neighbour 21', () => {
    expect(TRANSFER_ASSET_TX_TYPE).toBe(12);
    const atTx = { type: 21, fee: '999.00000000' };
    expect(checkSignedTransactionFee(atTx)).toBe(atTx);
  });
});

describe('checkTransactionFee (JOINFEE)', () => {
  it('passes the fee Core asks for every type through unchanged', () => {
    for (const type of ['JOIN_GROUP', 'GROUP_INVITE', 'CREATE_GROUP']) {
      expect(checkTransactionFee('0.01000000', type)).toBe('0.01000000');
    }
    expect(checkTransactionFee('1.25000000', 'REGISTER_NAME')).toBe(
      '1.25000000'
    );
  });

  it('refuses a fee above the ceiling for the type', () => {
    expect(() => checkTransactionFee('1.00000001', 'JOIN_GROUP')).toThrow(
      'question:message.error.fee_above_limit {"fee":"1.00000001","limit":"1"}'
    );
    expect(() => checkTransactionFee('5.00000001', 'REGISTER_NAME')).toThrow(
      'question:message.error.fee_above_limit {"fee":"5.00000001","limit":"5"}'
    );
  });

  it('gives a name registration its own, higher ceiling only', () => {
    expect(maxTransactionFeeQort('REGISTER_NAME')).toBe('5');
    expect(maxTransactionFeeQort('UPDATE_NAME')).toBe(
      MAX_VALUE_TRANSFER_FEE_QORT
    );
    expect(maxTransactionFeeQort(undefined)).toBe(MAX_VALUE_TRANSFER_FEE_QORT);
  });

  it('refuses a fee above the one the dialog showed', () => {
    expect(() =>
      checkTransactionFee('0.02000000', 'JOIN_GROUP', '0.01000000')
    ).toThrow('question:message.error.fee_above_approved');
    expect(checkTransactionFee('0.01000000', 'JOIN_GROUP', '0.01000000')).toBe(
      '0.01000000'
    );
  });

  it('refuses a fee that is no amount', () => {
    for (const fee of ['NaN', '', '-0.01000000', undefined]) {
      expect(() => checkTransactionFee(fee, 'JOIN_GROUP')).toThrow(
        'question:message.error.fee_invalid'
      );
    }
  });
});
