import { describe, expect, it } from 'vitest';
import { checkSeedPhrase, SEED_PHRASE_WORD_COUNT } from './checkSeedPhrase';
import { generateRandomSentence } from './generateWallet';
import { getPastTense } from './verb-past-tense';
import { adjectives, adverbs, nouns, verbs } from './wordlists';

const PHRASE =
  'ably abase abacus abject abbey airily abate access abrupt actor absent abducted absurd advice';

describe('checkSeedPhrase', () => {
  it('accepts every phrase GO makes, unchanged', () => {
    for (let i = 0; i < 200; i += 1) {
      const made = generateRandomSentence();
      expect(checkSeedPhrase(made)).toEqual({
        phrase: made,
        unknownWords: [],
        wordCount: SEED_PHRASE_WORD_COUNT,
      });
    }
  });

  it('knows every word a phrase can have, however it is spelled there', () => {
    const all = [
      ...verbs,
      ...verbs.map((verb) => getPastTense(verb)),
      ...nouns,
      ...adverbs,
      ...adjectives,
    ];
    for (let i = 0; i < all.length; i += SEED_PHRASE_WORD_COUNT) {
      const words = all.slice(i, i + SEED_PHRASE_WORD_COUNT);
      while (words.length < SEED_PHRASE_WORD_COUNT) words.push('abase');
      expect(checkSeedPhrase(words.join(' ')).phrase).toBe(words.join(' '));
    }
  });

  it('puts capitals, extra spaces and line breaks right', () => {
    const typed = ` ${PHRASE.replace('ably', 'Ably')
      .replace('abbey ', 'ABBEY  ')
      .replace('abject ', 'abject\n')} `;
    expect(checkSeedPhrase(typed).phrase).toBe(PHRASE);
    // The one word whose capitals belong to it.
    const withCapitals = PHRASE.replace('abacus', 'SUV');
    expect(checkSeedPhrase(withCapitals.toLowerCase()).phrase).toBe(
      withCapitals
    );
  });

  it('names the words that are not in the lists, and where they are', () => {
    expect(
      checkSeedPhrase(
        PHRASE.replace('abbey', 'abbbey').replace('advice', 'Advicce')
      )
    ).toEqual({
      phrase: null,
      unknownWords: [
        { word: 'abbbey', position: 5 },
        { word: 'Advicce', position: 14 },
      ],
      wordCount: 14,
    });
  });

  it('notices a missing word', () => {
    expect(checkSeedPhrase(PHRASE.replace('ably ', ''))).toEqual({
      phrase: null,
      unknownWords: [],
      wordCount: 13,
    });
  });
});
