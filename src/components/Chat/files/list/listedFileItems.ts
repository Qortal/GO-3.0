import { type ReticulumChatFilesEntry } from '../../../../../electron/src/reticulum-chat-files';
import { type ChatLink, linksOf } from './chatLinks';
import { type ListedChatFile, listedChatFilesOf } from './listedChatFile';

/** The kinds a chat's files are sorted into, in the order they are shown. */
export const LISTED_KINDS = [
  'media',
  'files',
  'links',
  'sound',
  'gifs',
] as const;
export type ListedKind = (typeof LISTED_KINDS)[number];

/** Which chat the list is about, or which part of one. */
export type ListedPlace =
  | {
      type: 'group';
      groupId: number;
      channelId?: string;
      /** Any message of a discussion: only what belongs to it. */
      discussionOf?: string;
    }
  | { type: 'direct'; myAddress: string; peerAddress: string };

/** What everything has that is read out of a chat's messages. */
export type ListedBase = {
  key: string;
  eventId: string;
  channelId: string;
  authorAddress: string;
  sentAt: number;
  expiresAt: number | null;
};
export type ListedFile = ListedBase & {
  type: 'file';
  kind: Exclude<ListedKind, 'links'>;
  file: ListedChatFile;
  /** The message, as the chat's own parts read it. */
  message: Record<string, unknown>;
};
export type ListedLink = ListedBase & {
  type: 'link';
  kind: 'links';
  link: ChatLink;
  message: Record<string, unknown>;
};
export type ListedItem = ListedFile | ListedLink;

const listedKindOf = (file: ListedChatFile): ListedFile['kind'] => {
  if (file.isGif) return 'gifs';
  if (file.kind === 'image' || file.kind === 'video') return 'media';
  return file.kind === 'sound' ? 'sound' : 'files';
};

/** What a message brings into the list. */
export function listedItemsOf(
  entry: ReticulumChatFilesEntry,
  place: ListedPlace,
  myAddress: string
): ListedItem[] {
  const base = {
    authorAddress: entry.authorAddress,
    channelId: entry.channelId,
    eventId: entry.eventId,
    expiresAt: entry.expiresAt,
    sentAt: entry.timestamp,
  };
  const message = {
    attachments: entry.attachments,
    images: entry.images,
    sender: entry.authorAddress,
    signature: entry.eventId,
    timestamp: entry.timestamp,
    ...(place.type === 'group'
      ? {
          channelId: entry.channelId,
          e2eScope: entry.adminsOnly ? 'a' : undefined,
          groupId: place.groupId,
          reticulumChat: true,
        }
      : {
          recipientAddress:
            entry.authorAddress === place.myAddress
              ? place.peerAddress
              : place.myAddress,
          reticulumDirect: true,
        }),
  };
  return [
    ...listedChatFilesOf(message, myAddress).map(
      (file, index): ListedFile => ({
        ...base,
        file,
        key: `${entry.eventId}\n${index}\n${file.id}`,
        kind: listedKindOf(file),
        message,
        type: 'file',
      })
    ),
    ...linksOf(entry.text).map(
      (link): ListedLink => ({
        ...base,
        key: `${entry.eventId}\n${link.url}`,
        kind: 'links',
        link,
        message,
        type: 'link',
      })
    ),
  ];
}

export function countKinds(items: ListedItem[]): Record<ListedKind, number> {
  const counts = { files: 0, gifs: 0, links: 0, media: 0, sound: 0 };
  items.forEach(({ kind }) => {
    counts[kind] += 1;
  });
  return counts;
}

/** Who sent something, those with the most first. */
export function sendersOf(
  items: ListedItem[]
): { address: string; count: number }[] {
  const counts = new Map<string, number>();
  items.forEach(({ authorAddress }) => {
    counts.set(authorAddress, (counts.get(authorAddress) ?? 0) + 1);
  });
  return [...counts]
    .map(([address, count]) => ({ address, count }))
    .sort((left, right) => right.count - left.count);
}

const searchTextOf = (item: ListedItem, nameOf: (address: string) => string) =>
  [
    nameOf(item.authorAddress),
    ...(item.type === 'file'
      ? [item.file.fileName]
      : [item.link.text, item.link.place, item.link.path, item.link.url]),
  ]
    .join('\n')
    .toLowerCase();

/** What stays after the search and the choice of a person. */
export function findListed(
  items: ListedItem[],
  {
    nameOf,
    person,
    query,
  }: {
    nameOf: (address: string) => string;
    person: string | null;
    query: string;
  }
): ListedItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length && !person) return items;
  return items.filter((item) => {
    if (person && item.authorAddress !== person) return false;
    if (!words.length) return true;
    const text = searchTextOf(item, nameOf);
    return words.every((word) => text.includes(word));
  });
}

export type ListedRow =
  | { type: 'month'; key: string; at: number }
  | { type: 'items'; key: string; items: ListedItem[] };

/** Three in a panel of the normal width, and more in a wider one. */
export const tilesInRow = (width: number): number =>
  Math.max(3, Math.floor((width - 16) / (width < 600 ? 100 : 118)));

/** Newest first, under months, `perRow` side by side. */
export function listedRows(items: ListedItem[], perRow: number): ListedRow[] {
  const rows: ListedRow[] = [];
  let month = '';
  let count = 0;
  let row: ListedItem[] = [];
  for (const item of items) {
    const sent = new Date(item.sentAt);
    const itsMonth = `${sent.getFullYear()}-${sent.getMonth()}`;
    if (itsMonth !== month) {
      month = itsMonth;
      count = 0;
      row = [];
      rows.push({ at: item.sentAt, key: `month-${month}`, type: 'month' });
    }
    if (row.length === 0 || row.length >= perRow) {
      row = [];
      // By its place in the month: with the key of its first item, one new
      // picture would make every row below it a new one.
      const key = perRow > 1 ? `${month}-row-${++count}` : item.key;
      rows.push({ items: row, key, type: 'items' });
    }
    row.push(item);
  }
  return rows;
}

/** Newest first; what was sent at the same moment keeps its order. */
export const newestFirst = <Item extends ListedBase>(items: Item[]): Item[] =>
  [...items].sort(
    (left, right) =>
      right.sentAt - left.sentAt ||
      (left.eventId === right.eventId
        ? 0
        : right.eventId.localeCompare(left.eventId))
  );
