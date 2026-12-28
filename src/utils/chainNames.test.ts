import { describe, expect, it } from 'vitest';
import { cleanChainName } from './chainNames';

describe('cleanChainName', () => {
  it.each([
    ['Qortal devs', 'Qortal devs'],
    // The space a phone keyboard adds after a suggested word.
    ['Qortal devs ', 'Qortal devs'],
    ['  powdered \t to\u200bast  ', 'powdered toast'],
    ['two\u00a0\u3000spaces', 'two spaces'],
    ['a\u200cb\u200dc\u2060d\ufeffe', 'abcde'],
    ['ﬁsh Ａ', 'fish A'],
    ['Team™', 'TeamTM'],
    [' \u200b ', ''],
  ])('%j becomes %j', (typed, sent) => {
    expect(cleanChainName(typed)).toBe(sent);
  });

  it('is done in one go, also with an invisible character before an accent', () => {
    const cleaned = cleanChainName('e\u200b\u0301cole');
    expect(cleaned).toBe('\u00e9cole');
    expect(cleanChainName(cleaned)).toBe(cleaned);
  });
});
