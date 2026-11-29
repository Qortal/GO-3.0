import { describe, expect, it } from 'vitest';
import i18n from '../../i18n/i18n';
import { NodeError, NodeOutcomeUnknownError } from '../../qortalCard/cardNode';
import { NodeTxRefusedError } from '../../transactions/nodeTxCheck';
import { cardErrorText } from './cardErrorText';

describe('card error text', () => {
  it('turns a node NO_BALANCE into what to do next', () => {
    const t = i18n.t.bind(i18n);
    expect(
      cardErrorText(
        t,
        new NodeError('transaction invalid: insufficient balance (NO_BALANCE)')
      )
    ).toMatch(/wait for the next block/);
    expect(
      cardErrorText(t, new NodeError("Missing 'X-API-KEY' header"))
    ).toMatch(/Switch to your own node/);
    expect(cardErrorText(t, new NodeError('NAME_ALREADY_REGISTERED'))).toBe(
      'The node did not take it: NAME_ALREADY_REGISTERED'
    );
  });

  it('says only that GO cannot tell when the node did not say whether it was sent', () => {
    const t = i18n.t.bind(i18n);
    const unknown =
      "GO couldn't tell whether this payment went through. Check your transactions before trying again.";
    expect(cardErrorText(t, new NodeOutcomeUnknownError(unknown))).toBe(
      unknown
    );
  });

  it('shows why GO signed nothing when the node changed the transaction', () => {
    const t = i18n.t.bind(i18n);
    expect(
      cardErrorText(t, new NodeTxRefusedError('payments', 'GO signed nothing.'))
    ).toBe('GO signed nothing.');
    // Made out to another key: the card's own wording.
    expect(cardErrorText(t, new NodeTxRefusedError('creator', 'x'))).toBe(
      'The card did not use the expected key. Nothing was sent.'
    );
  });
});
