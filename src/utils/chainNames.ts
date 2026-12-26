/**
 * What Qortal Core accepts as a name and as a group description. Lengths are
 * counted in UTF-8 bytes: a letter with an accent or from another alphabet
 * takes 2 or 3, an emoji 4 or more.
 */
export const CHAIN_NAME_MIN_BYTES = 3;
export const GROUP_NAME_MAX_BYTES = 32;
export const ACCOUNT_NAME_MAX_BYTES = 40;
export const GROUP_DESCRIPTION_MAX_BYTES = 128;

/**
 * `name` the way Core wants it (its Unicode.normalize): no invisible
 * characters, no space at either end, single spaces in between. Core refuses
 * any other spelling, such as the space phone keyboards add after a word.
 *
 * Visible characters can change too: ™ becomes TM, ² becomes 2 and full-width
 * letters become ordinary ones. So show this spelling before anyone pays for
 * the name.
 */
export const cleanChainName = (name: string): string =>
  name
    .replace(/\u200B|\u200C|\u200D|\u2060|\uFEFF/g, '')
    .normalize('NFKC')
    .replace(/[\s\u0085]+/g, ' ')
    .trim();
