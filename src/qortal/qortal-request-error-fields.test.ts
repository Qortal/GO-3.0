import { describe, expect, it, vi } from 'vitest';

vi.mock('i18next', () => ({
  default: { t: vi.fn((key: string) => key) },
}));

import { qortalRequestErrorFields } from './qortal-request-error-fields';
import { codedQortalRequestError } from './qortal-request-errors';
import { NodeTxRefusedError } from '../transactions/nodeTxCheck';

const UNKNOWN = 'question:message.error.unknown_error';

describe('error fields that keep the message in error', () => {
  it('adds the code of a transaction GO refused, error stays the message', () => {
    expect(
      qortalRequestErrorFields(
        new NodeTxRefusedError('creator', 'The node changed the transaction')
      )
    ).toEqual({
      error: 'The node changed the transaction',
      code: 'NODE_TX_REFUSED',
    });
  });

  it('gives an error without a code its message alone, as before', () => {
    expect(qortalRequestErrorFields(new Error('Upload failed'))).toEqual({
      error: 'Upload failed',
    });
  });

  it('answers a text thrown as it is', () => {
    expect(qortalRequestErrorFields('Upload failed')).toEqual({
      error: 'Upload failed',
    });
  });

  it.each([
    ['an empty message', new Error('')],
    ['no error at all', undefined],
    ['null', null],
    ['a message that is not text', { message: 42 }],
  ])('answers "Unknown error" in GO\'s language for %s', (_label, error) => {
    expect(qortalRequestErrorFields(error)).toEqual({ error: UNKNOWN });
  });

  it('keeps the code of a coded error with no message', () => {
    expect(
      qortalRequestErrorFields(codedQortalRequestError('NODE_TX_REFUSED', ''))
    ).toEqual({ error: UNKNOWN, code: 'NODE_TX_REFUSED' });
  });
});
