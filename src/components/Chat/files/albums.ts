import { albumFileOf } from './albumFile';

/*
 * Pictures and videos that are sent at once are a message each, so every app
 * shows them all. They say in a small field that they belong together, and
 * are drawn as one album by the first of them.
 */

export const SMALLEST_ALBUM = 2;
export const LARGEST_ALBUM = 10;
/** Further apart, messages weren't sent at once. */
const LONGEST_APART_MS = 10 * 60_000;

/** The name of a new album, said by each of its pictures and videos. */
export const newTogetherId = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(9)), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');

/** Which album the picture or video of a message belongs to. */
const albumIdOf = (message: any, myAddress: string): string | null => {
  const file = albumFileOf(message, { myAddress });
  const id = file?.manifest.metadata?.together?.id;
  return typeof id === 'string' && /^[\w-]{8,40}$/.test(id) ? id : null;
};

const isEmptyDocument = (value: any): boolean =>
  !value ||
  (typeof value === 'object' &&
    (value.type === 'doc' || value.type === 'paragraph') &&
    (value.content ?? []).every(isEmptyDocument));

const isEmptyHtml = (value: unknown): boolean =>
  !value ||
  (typeof value === 'string' &&
    !/<img\b/i.test(value) &&
    value.replace(/<[^>]*>/g, '').trim() === '');

const messageHasWords = ({ messageText, text }: any): boolean =>
  ![messageText, text].every((value) =>
    typeof value === 'object' ? isEmptyDocument(value) : isEmptyHtml(value)
  );

/**
 * The albums among a chat's messages: for the index of each message that
 * draws one, the indexes of the messages it draws with its own. One that has
 * more to show than its picture stands for itself and begins another album.
 */
export function albumsOf(
  rows: { message: any; reactions?: object | null }[],
  myAddress: string,
  isAnswered: (message: any) => boolean = () => false
): Map<number, number[]> {
  const albums = new Map<number, number[]>();
  const open = new Map<string, number>();
  rows.forEach(({ message, reactions }, index) => {
    if (!message || message.reticulumPayloadPending) return;
    const id = albumIdOf(message, myAddress);
    if (id === null) return;
    const key = JSON.stringify([id, message.sender]);
    const first = open.get(key);
    const album = first === undefined ? null : (albums.get(first) ?? []);
    const isBare =
      !messageHasWords(message) &&
      !message.divide &&
      !message.isEdit &&
      message.status !== 'failed-permanent' &&
      Object.keys(reactions ?? {}).length === 0 &&
      !isAnswered(message);
    const begins = first === undefined ? null : rows[first].message;
    const isWithIt =
      begins !== null &&
      // Only the first of them says what they are a reply to.
      (!message.repliedTo || message.repliedTo === begins.repliedTo) &&
      Math.abs(message.timestamp - begins.timestamp) <= LONGEST_APART_MS;
    if (album && isBare && isWithIt && album.length < LARGEST_ALBUM - 1) {
      albums.set(first!, [...album, index]);
    } else {
      open.set(key, index);
    }
  });
  return albums;
}

/** How many pictures stand in each row, by how wide each is for its height. */
export function albumRows(ratios: number[]): number[] {
  const count = ratios.length;
  if (count < 3) return [count];
  if (count === 3) return ratios.every((ratio) => ratio < 1) ? [3] : [1, 2];
  const inTwos = [0, 2, 1][count % 3];
  return [
    ...Array<number>(inTwos).fill(2),
    ...Array<number>((count - inTwos * 2) / 3).fill(3),
  ];
}
