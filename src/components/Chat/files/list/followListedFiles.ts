import {
  type ReticulumChatFilesCursor,
  type ReticulumChatFilesEntry,
  type ReticulumChatFilesOptions,
  type ReticulumChatFilesPage,
} from '../../../../../electron/src/reticulum-chat-files';
import {
  type ListedBase,
  type ListedItem,
  listedItemsOf,
  type ListedPlace,
  newestFirst,
} from './listedFileItems';

export type ListedFilesState<Item extends ListedBase = ListedItem> = {
  /** Newest first. */
  items: Item[];
  /** 'loading' while it still goes through the messages held here. */
  status: 'loading' | 'ready' | 'failed';
  /** When the oldest message was sent that it went through. */
  reachedAt: number | null;
  /** Whether other members are asked for older messages, or had none. */
  further: 'idle' | 'looking' | 'nothing';
};

/** What is read out of a chat's messages. */
export type ListedReading<Item extends ListedBase> = {
  /** Every message of a direct chat, not only those that hold a file or link. */
  everyText?: true;
  itemsOf: (
    entry: ReticulumChatFilesEntry,
    place: ListedPlace,
    myAddress: string
  ) => Item[];
};
export const FILES_AND_LINKS: ListedReading<ListedItem> = {
  itemsOf: listedItemsOf,
};

export const NO_LISTED_FILES: ListedFilesState<never> = {
  further: 'idle',
  items: [],
  reachedAt: null,
  status: 'loading',
};

/** Between two pages, so that neither process stands still for long. */
const REST_MS = 15;
/** How often a list that grows is drawn again. */
const TELL_EVERY_MS = 250;
/** What comes in a burst is asked for at once. */
const GATHER_MS = 400;
const MOST_AT_ONCE = 100;

const CONTENT_EVENTS = new Set([
  'message',
  'attachment_manifest',
  'edit',
  'delete',
]);

const rest = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

const ask = async (
  place: ListedPlace,
  options: ReticulumChatFilesOptions
): Promise<ReticulumChatFilesPage> => {
  const chat = window.reticulumChat;
  const page =
    place.type === 'direct'
      ? await chat?.listDirectFiles?.(
          place.myAddress,
          place.peerAddress,
          options
        )
      : await chat?.listGroupFiles?.(place.groupId, {
          ...options,
          channelId: place.channelId,
          discussionOf: place.discussionOf,
        });
  if (!page) throw new Error('This device has no list of files');
  return page;
};

/**
 * Reads the files and links of a chat, page by page, and keeps them current
 * until it is stopped. One question at a time, so that an answer is never
 * older than the one before it.
 */
export function followListedFiles<Item extends ListedBase>(
  place: ListedPlace,
  myAddress: string,
  onChange: (state: ListedFilesState<Item>) => void,
  { everyText, itemsOf }: ListedReading<Item>
) {
  let isStopped = false;
  let isRunning = false;
  let shown = new Map<string, Item[]>();
  /** What is read from the start again takes its place once it is whole. */
  let next: Map<string, Item[]> | null = null;
  let oldest: ReticulumChatFilesCursor | null = null;
  let isComplete = false;
  let mustStartAgain = false;
  let status: ListedFilesState['status'] = 'loading';
  let further: ListedFilesState['further'] = 'idle';
  let toldAt = 0;
  const wanted = new Set<string>();
  let gathering: ReturnType<typeof setTimeout> | null = null;

  const tell = () => {
    if (isStopped) return;
    toldAt = Date.now();
    onChange({
      further,
      items: newestFirst([...shown.values()].flat()),
      reachedAt: oldest?.timestamp ?? null,
      status,
    });
  };

  const readWanted = async () => {
    const eventIds = [...wanted].slice(0, MOST_AT_ONCE);
    eventIds.forEach((eventId) => wanted.delete(eventId));
    const { entries } = await ask(place, { eventIds, everyText });
    if (mustStartAgain || isStopped) return;
    for (const messages of next ? [shown, next] : [shown]) {
      eventIds.forEach((eventId) => messages.delete(eventId));
      entries.forEach((entry) =>
        messages.set(entry.eventId, itemsOf(entry, place, myAddress))
      );
    }
    tell();
  };

  const readPage = async () => {
    const page = await ask(place, { before: oldest, everyText });
    if (mustStartAgain || isStopped) return;
    const messages = next ?? shown;
    page.entries.forEach((entry) => {
      messages.set(entry.eventId, itemsOf(entry, place, myAddress));
    });
    const isFirst = oldest === null;
    oldest = page.oldest ?? oldest;
    isComplete = !page.hasMore;
    if (isComplete) {
      if (next) shown = next;
      next = null;
      status = 'ready';
    }
    if (isComplete || isFirst || Date.now() - toldAt >= TELL_EVERY_MS) tell();
  };

  const run = async () => {
    if (isRunning || isStopped) return;
    isRunning = true;
    try {
      while (!isStopped) {
        if (mustStartAgain) {
          mustStartAgain = false;
          next = new Map();
          oldest = null;
          isComplete = false;
        }
        if (wanted.size > 0) await readWanted();
        else if (!isComplete) await readPage();
        else break;
        await rest(REST_MS);
      }
    } catch (error) {
      console.error('Could not read the files of this chat', error);
      // Whatever is read next is read from the start.
      mustStartAgain = true;
      status = 'failed';
      tell();
    } finally {
      isRunning = false;
    }
  };

  const gather = () => {
    gathering ??= setTimeout(() => {
      gathering = null;
      void run();
    }, GATHER_MS);
  };
  const startAgain = () => {
    mustStartAgain = true;
    gather();
  };

  const onEvent = (event: any) => {
    const type = String(event?.eventType ?? '');
    if (place.type === 'group') {
      if (Number(event?.groupId) !== place.groupId) return;
      // Who may read a channel may have changed.
      if (/^(channel|category)_/.test(type)) {
        startAgain();
        return;
      }
      if (place.channelId && event.channelId !== place.channelId) return;
    } else {
      const people = [event?.senderAddress, event?.recipientAddress];
      if (
        !people.includes(place.peerAddress) ||
        !people.includes(place.myAddress)
      ) {
        return;
      }
    }
    if (!CONTENT_EVENTS.has(type)) return;
    if (place.type === 'group' && place.discussionOf) {
      startAgain();
      return;
    }
    const eventId = event.targetEventId || event.eventId;
    if (typeof eventId !== 'string' || !eventId) return;
    wanted.add(eventId);
    gather();
  };

  const stops = [
    place.type === 'group'
      ? window.reticulumChat?.onEvent?.(({ event }) => onEvent(event))
      : window.reticulumChat?.onDirectEvent?.(({ event }) => onEvent(event)),
    window.reticulumChat?.onSilenceChanged?.((change) => {
      const isHere =
        place.type === 'group'
          ? change.scopeType === 'group' &&
            Number(change.scopeId) === place.groupId
          : change.scopeType === 'dm';
      if (!isHere) return;
      if (change.active) {
        // Gone at once; the rest is read again.
        for (const [eventId, [item]] of shown) {
          if (item?.authorAddress === change.targetAddress) {
            shown.delete(eventId);
          }
        }
        tell();
      }
      startAgain();
    }),
  ];
  void run();

  return {
    retry: () => {
      if (status !== 'failed') return;
      status = 'loading';
      tell();
      void run();
    },
    lookFurtherBack: async () => {
      if (place.type !== 'group' || further === 'looking' || isStopped) return;
      further = 'looking';
      tell();
      const found = await Promise.resolve(
        window.reticulumChat?.lookFurtherBackForFiles?.(
          place.groupId,
          place.channelId
        )
      ).catch(() => false);
      further = found ? 'idle' : 'nothing';
      if (found) isComplete = false;
      tell();
      if (found) void run();
    },
    stop: () => {
      isStopped = true;
      if (gathering) clearTimeout(gathering);
      stops.forEach((stop) => stop?.());
    },
  };
}
