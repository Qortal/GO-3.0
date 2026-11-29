/**
 * The limits Qortal Core applies to a QDN resource's metadata
 * (ArbitraryDataTransactionMetadata): the title and description are cut to
 * 80 and 240 UTF-8 **bytes**, and a tag longer than 20 UTF-16 units (a
 * JavaScript string's `length`) is dropped whole. Applying them while the user
 * types shows what Core will keep: an 80-character Cyrillic title keeps only
 * about 40 characters, and a CJK one about 26.
 *
 * The form cuts between whole characters as the reader sees them (grapheme
 * clusters): a flag, an emoji with a skin tone, a family joined by zero-width
 * joiners or a letter with its accents is kept whole or dropped whole. That is
 * never longer than Core's own cut, so Core keeps it as it is.
 */

export const QDN_TITLE_MAX_BYTES = 80;
export const QDN_DESCRIPTION_MAX_BYTES = 240;
export const QDN_TAG_MAX_LENGTH = 20;

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;

/** UTF-8 bytes of one code point; a lone surrogate is sent as U+FFFD (3). */
const codePointBytes = (codePoint: number): number => {
  if (codePoint < 0x80) return 1;
  if (codePoint < 0x800) return 2;
  if (codePoint < 0x10000) return 3;
  return 4;
};

export const utf8ByteLength = (value: string): number => {
  let bytes = 0;
  for (const char of value) bytes += codePointBytes(char.codePointAt(0));
  return bytes;
};

type GraphemeSegmenter = {
  segment(input: string): Iterable<{ segment: string }>;
};

const graphemeSegmenter = ((): GraphemeSegmenter | null => {
  try {
    const SegmenterCtor = (Intl as any)?.Segmenter;
    return typeof SegmenterCtor === 'function'
      ? new SegmenterCtor(undefined, { granularity: 'grapheme' })
      : null;
  } catch {
    return null;
  }
})();

/**
 * The characters of `value` as the reader sees them (grapheme clusters), or
 * its code points where Intl.Segmenter is missing (older WebViews).
 */
function* characters(value: string): Generator<string> {
  if (!graphemeSegmenter) {
    yield* value;
    return;
  }
  for (const { segment } of graphemeSegmenter.segment(value)) yield segment;
}

/** `value` cut to the longest run of whole characters that `fits`. */
const cutWhole = (
  value: string,
  fits: (character: string) => boolean
): string => {
  let end = 0;
  for (const character of characters(value)) {
    if (!fits(character)) break;
    end += character.length;
  }
  return value.slice(0, end);
};

/**
 * `value` cut to at most `maxBytes` UTF-8 bytes, between whole characters,
 * so no character is ever broken in half.
 */
export const truncateUtf8Bytes = (value: string, maxBytes: number): string => {
  let bytes = 0;
  return cutWhole(value, (character) => {
    bytes += utf8ByteLength(character);
    return bytes <= maxBytes;
  });
};

/**
 * `value` cut to at most `maxLength` UTF-16 units between whole characters,
 * and without a trailing half pair left by an earlier cut.
 */
export const truncateUtf16Length = (
  value: string,
  maxLength: number
): string => {
  let length = 0;
  let result =
    value.length > maxLength
      ? cutWhole(value, (character) => {
          length += character.length;
          return length <= maxLength;
        })
      : value;
  if (result && isHighSurrogate(result.charCodeAt(result.length - 1))) {
    result = result.slice(0, -1);
  }
  return result;
};

export const limitQdnTitle = (value: string) =>
  truncateUtf8Bytes(value, QDN_TITLE_MAX_BYTES);

export const limitQdnDescription = (value: string) =>
  truncateUtf8Bytes(value, QDN_DESCRIPTION_MAX_BYTES);

export const limitQdnTag = (value: string) =>
  truncateUtf16Length(value, QDN_TAG_MAX_LENGTH);

/**
 * An edit of a field that `limit` applies to: `next` as far as it fits. When
 * it doesn't, only what the edit added (typed, pasted or composed) is cut,
 * never the text that was already there, and `caret` is where what was kept
 * of it ends. `previous` must fit; `caret` is null when nothing was cut.
 */
export const fitEdit = (
  previous: string,
  next: string,
  limit: (value: string) => string
): { text: string; caret: number | null } => {
  if (limit(next) === next) return { text: next, caret: null };

  // The edit is what lies between the text the two values share at their
  // start and at their end.
  const shared = Math.min(previous.length, next.length);
  let start = 0;
  while (start < shared && previous[start] === next[start]) start += 1;
  let end = 0;
  while (
    end < shared - start &&
    previous[previous.length - 1 - end] === next[next.length - 1 - end]
  ) {
    end += 1;
  }
  const before = next.slice(0, start);
  const after = next.slice(next.length - end);

  let added = '';
  for (const character of characters(next.slice(start, next.length - end))) {
    const text = before + added + character + after;
    if (limit(text) !== text) break;
    added += character;
  }
  const text = before + added + after;
  // Only if `previous` didn't fit either.
  if (limit(text) !== text) return { text: limit(next), caret: null };
  return { text, caret: start + added.length };
};
