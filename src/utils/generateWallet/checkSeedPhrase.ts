import { getPastTense } from './verb-past-tense';
import { adjectives, adverbs, nouns, verbs } from './wordlists';

/** Every phrase GO and Hub make has this many words (generateRandomSentence). */
export const SEED_PHRASE_WORD_COUNT = 14;

/** The words phrases are made of, by their lower-case form. */
let listedWords: Map<string, string> | null = null;

const getListedWords = () => {
  if (!listedWords) {
    listedWords = new Map(
      [
        ...verbs,
        ...verbs.map((verb) => getPastTense(verb)),
        ...nouns,
        ...adverbs,
        ...adjectives,
      ].map((word) => [word.toLowerCase(), word])
    );
  }
  return listedWords;
};

export type SeedPhraseCheck = {
  /**
   * The phrase as it was made: one space between the words, each spelled as
   * in the lists. Null when the typed text is not such a phrase.
   */
  phrase: string | null;
  /** Words that are in no list, with their place in the phrase, from 1. */
  unknownWords: { word: string; position: number }[];
  wordCount: number;
};

/**
 * Compares a typed seed phrase with the words phrases are made of. The key
 * comes from the exact text, so one typo opens another account.
 */
export function checkSeedPhrase(typed: string): SeedPhraseCheck {
  const listed = getListedWords();
  const words = typed.split(/\s+/).filter(Boolean);
  const unknownWords = words
    .map((word, index) => ({ word, position: index + 1 }))
    .filter(({ word }) => !listed.has(word.toLowerCase()));
  const matches =
    unknownWords.length === 0 && words.length === SEED_PHRASE_WORD_COUNT;

  return {
    phrase: matches
      ? words.map((word) => listed.get(word.toLowerCase())).join(' ')
      : null,
    unknownWords,
    wordCount: words.length,
  };
}
