/**
 * The search text Torq writes into a public post's QDN description (Torq
 * 2.0.1 "Search posts"). Torq's search asks the node for posts whose
 * description holds a word, then checks the post itself, so a post without
 * its words in the description is only found by its hashtags.
 *
 * Port of Torq's u4 (2.0.5): the keywords stay first; the post's plain text
 * follows on a new line when it fits the 240-byte description, otherwise a
 * `~+~` marker, the post's most telling words as `~k:…~` and an excerpt cut
 * at a word.
 */

/** QDN keeps 240 bytes of a resource's description. */
const DESCRIPTION_MAX_BYTES = 240;
/** Less room than this is not worth a search text. */
const MIN_ROOM_BYTES = 24;
const EXCERPT_MAX_BYTES = 160;
/** A cut-off last word this short is dropped rather than left half-written. */
const SHORT_TAIL_BYTES = 24;

const encoder = new TextEncoder();
const byteLength = (value: string) => encoder.encode(value).length;

/** Torq's stopwords: function words and link parts, never search words. */
const STOPWORDS = new Set(
  `a about above after again against all also am an and any are aren as at be
  because been before being below between both but by can could did didn do
  does doesn doing don done down during each else even ever every few for from
  further get gets got had has hasn have haven having he her here hers herself
  him himself his how i if in into is isn it its itself just let lets like ll
  me more most much must my myself no nor not now of off on once one only or
  other our ours ourselves out over own re really same she should so some still
  such than that thats the their theirs them themselves then there theres these
  they this those through to too under until up us very was wasn we were weren
  what when where which while who whom why will with won would yes yet you your
  yours yourself yourselves ve im ive id youre cant dont wont isnt yeah lol okay
  ok thanks thank please https http www com org net html htm utm`
    .split(/\s+/)
    .filter(Boolean)
);

/** Scripts where two characters already make a word. */
const DENSE_SCRIPT =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;

/** The post's words without links, `@{…}` braces or `~` (the keyword mark). */
export function torqSearchPlainText(text: string): string {
  return String(text ?? '')
    .replace(/\b(?:https?|qortal):\/\/\S+/gi, ' ')
    .replace(/@\{([^}]*)\}/g, '@$1')
    .replace(/~/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Whole characters of `text` up to `maxBytes`; when it had to cut, a short
 * last word is dropped so the excerpt ends at a word.
 */
export function cutAtWord(text: string, maxBytes: number): string {
  let kept = '';
  let used = 0;
  let cut = false;
  for (const char of text) {
    const size = byteLength(char);
    if (used + size > maxBytes) {
      cut = true;
      break;
    }
    kept += char;
    used += size;
  }
  if (!cut) return kept;
  const lastWord = kept.search(/\s\S*$/);
  return lastWord > 0 && byteLength(kept.slice(lastWord)) <= SHORT_TAIL_BYTES
    ? kept.slice(0, lastWord)
    : kept;
}

function isSearchWord(word: string): boolean {
  if (!word || STOPWORDS.has(word)) return false;
  if (/^\d+$/.test(word)) return word.length >= 4;
  return [...word].length >= (DENSE_SCRIPT.test(word) ? 2 : 3);
}

type Segmenter = new (
  locale?: string,
  options?: { granularity: 'word' }
) => {
  segment: (
    input: string
  ) => Iterable<{ segment: string; isWordLike?: boolean }>;
};

function wordSegments(text: string): string[] {
  const SegmenterClass = (Intl as unknown as { Segmenter?: Segmenter })
    .Segmenter;
  if (SegmenterClass) {
    return [
      ...new SegmenterClass(undefined, { granularity: 'word' }).segment(text),
    ]
      .filter((part) => part.isWordLike)
      .map((part) => part.segment);
  }
  return text.match(/[\p{L}\p{M}\p{N}'’._]+/gu) || [];
}

function countWords(text: string): Map<string, { n: number; at: number }> {
  const counts = new Map<string, { n: number; at: number }>();
  for (const segment of wordSegments(text)) {
    for (const piece of segment.split(/['’._]+/)) {
      const word = piece.toLowerCase();
      if (!isSearchWord(word)) continue;
      const entry = counts.get(word) || { n: 0, at: counts.size };
      entry.n += 1;
      counts.set(word, entry);
    }
  }
  return counts;
}

/**
 * The most used words of `text` that `excluded` does not already hold,
 * joined by spaces within `maxBytes`: most frequent first, then longest,
 * then first seen. A word inside a longer chosen word is left out.
 */
export function topSearchWords(
  text: string,
  excluded: string,
  maxBytes: number
): string {
  if (maxBytes <= 0) return '';
  const lowerExcluded = String(excluded ?? '').toLowerCase();
  const counts = countWords(String(text ?? ''));
  let words = [...counts.keys()].filter(
    (word) => !lowerExcluded.includes(word)
  );
  words = words.filter(
    (word) => !words.some((other) => other !== word && other.includes(word))
  );
  words.sort(
    (a, b) =>
      counts.get(b)!.n - counts.get(a)!.n ||
      byteLength(b) - byteLength(a) ||
      counts.get(a)!.at - counts.get(b)!.at
  );
  const chosen: string[] = [];
  let used = 0;
  for (const word of words) {
    const size = byteLength(word) + (chosen.length ? 1 : 0);
    if (used + size <= maxBytes) {
      chosen.push(word);
      used += size;
    }
  }
  return chosen.join(' ');
}

/**
 * A public post's description: `keywords` (hashtags and mention keys, as
 * they were) and the post's search text, within 240 UTF-8 bytes.
 */
export function buildTorqSearchDescription(
  keywords: string,
  text: string
): string {
  const plain = torqSearchPlainText(text);
  if (!plain) return keywords;
  const room =
    DESCRIPTION_MAX_BYTES - byteLength(keywords) - (keywords ? 1 : 0);
  if (room < MIN_ROOM_BYTES) return keywords;
  if (byteLength(plain) <= room) {
    return keywords ? `${keywords}\n${plain}` : plain;
  }
  const head = keywords ? `${keywords},~+~` : '~+~';
  const room2 = DESCRIPTION_MAX_BYTES - byteLength(head) - 1;
  if (room2 < MIN_ROOM_BYTES) return keywords;
  const excerpt = cutAtWord(
    plain,
    Math.min(EXCERPT_MAX_BYTES, Math.floor(0.7 * room2))
  );
  const words = topSearchWords(
    plain,
    `${head}\n${excerpt}`,
    room2 - byteLength(excerpt) - 5
  );
  return words
    ? `${head},~k:${words}~\n${excerpt}`
    : `${head}\n${cutAtWord(plain, room2)}`;
}
