/**
 * What the list of a chat's pictures, files and links needs of a message.
 * The window asks for it page by page, newest first; who may read a message is
 * decided before (ReticulumChatManager.listGroupFiles / listDirectFiles).
 */

export type ReticulumChatFilesCursor = { timestamp: number; eventId: string };

export type ReticulumChatFilesOptions = {
  /** Only this channel. */
  channelId?: string;
  /** Only the discussion this message belongs to; needs `channelId`. */
  discussionOf?: string;
  /** Goes on from there, with older messages. */
  before?: ReticulumChatFilesCursor | null;
  /** Only these messages, as they are now. One that is gone doesn't come. */
  eventIds?: string[];
  /**
   * Every message that says something comes with all it says: for the search
   * in a direct chat, whose messages are in no index.
   */
  everyText?: boolean;
};

export type ReticulumChatFilesEntry = {
  eventId: string;
  channelId: string;
  authorAddress: string;
  timestamp: number;
  expiresAt: number | null;
  /** Only admins read the message. */
  adminsOnly: boolean;
  images: Record<string, unknown>[];
  attachments: Record<string, unknown>[];
  /** What was written, only when it could hold a link (or `everyText`). */
  text: unknown;
};

export type ReticulumChatFilesPage = {
  /** Newest first. */
  entries: ReticulumChatFilesEntry[];
  /** The oldest message that was looked at; the next page starts there. */
  oldest: ReticulumChatFilesCursor | null;
  /** This device may hold older ones. */
  hasMore: boolean;
};

/** How many messages one page looks at. */
export const RETICULUM_CHAT_FILES_SCAN = 250;
/** How many messages can be asked for by their number at once. */
export const RETICULUM_CHAT_FILES_MAX_IDS = 100;

export const EMPTY_RETICULUM_CHAT_FILES_PAGE: ReticulumChatFilesPage = {
  entries: [],
  oldest: null,
  hasMore: false,
};

/** The window's wishes, as far as they make sense. */
export const reticulumChatFilesOptions = (
  value: unknown
): ReticulumChatFilesOptions => {
  if (!value || typeof value !== 'object') return {};
  const wished = value as Record<string, any>;
  const text = (entry: unknown) =>
    typeof entry === 'string' && entry.trim() ? entry.trim() : undefined;
  const timestamp = Number(wished.before?.timestamp);
  const eventId = text(wished.before?.eventId);
  return {
    channelId: text(wished.channelId),
    discussionOf: text(wished.discussionOf),
    before:
      eventId && Number.isFinite(timestamp) ? { timestamp, eventId } : null,
    eventIds: Array.isArray(wished.eventIds)
      ? wished.eventIds.flatMap((entry) => text(entry) ?? [])
      : undefined,
    everyText: wished.everyText === true || undefined,
  };
};

const LINK = /https?:\/\/|\bwww\.|qortal:\/\//i;
const COULD_HOLD_SOMETHING = /"fileHash"|"identifier"|https?:|www\.|qortal:/i;

/**
 * A quick look at a readable payload, so that most messages are never read as
 * JSON.
 */
export const couldHoldReticulumChatFiles = (payload: string): boolean =>
  COULD_HOLD_SOMETHING.test(payload);

const records = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value)
    ? value.filter(
        (entry) =>
          !!entry &&
          typeof entry === 'object' &&
          !Array.isArray(entry) &&
          // A file that members pass on, or one on QDN.
          ((entry.reticulumResource === true &&
            typeof entry.fileHash === 'string') ||
            (typeof entry.service === 'string' &&
              typeof entry.identifier === 'string'))
      )
    : [];

const parsed = (
  payload: string | null,
  everyText = false
): Record<string, any> | null => {
  if (payload === null) return null;
  if (!everyText && !couldHoldReticulumChatFiles(payload)) return null;
  try {
    const value = JSON.parse(payload);
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value
      : null;
  } catch {
    // A payload that is only text.
    return { messageText: payload };
  }
};

const linkText = (value: unknown): unknown => {
  if (typeof value === 'string') return LINK.test(value) ? value : null;
  if (!value || typeof value !== 'object') return null;
  return LINK.test(JSON.stringify(value)) ? value : null;
};

type About = Omit<ReticulumChatFilesEntry, 'images' | 'attachments' | 'text'>;

const entryOf = (
  about: About,
  images: Record<string, unknown>[],
  attachments: Record<string, unknown>[],
  text: unknown
): ReticulumChatFilesEntry | null =>
  images.length || attachments.length || text !== null
    ? { ...about, images, attachments, text }
    : null;

/** `payload` is the readable one of the message as it is now. */
export const groupChatFilesEntry = (
  about: About,
  payload: string | null
): ReticulumChatFilesEntry | null => {
  const content = parsed(payload);
  if (!content) return null;
  return entryOf(
    about,
    records(content.images),
    records(content.attachments),
    linkText(content.message ?? content.messageText)
  );
};

/**
 * The edit of a direct message brings its text and its pictures; its files
 * stay those of the message.
 */
export const directChatFilesEntry = (
  about: About,
  payload: string | null,
  editPayload: string | null,
  everyText = false
): ReticulumChatFilesEntry | null => {
  const content = parsed(payload, everyText);
  const edit = parsed(editPayload, everyText);
  if (!content && !edit) return null;
  const shown = editPayload === null ? content : edit;
  return entryOf(
    about,
    records(shown?.otherData?.images),
    records(content?.otherData?.attachments),
    everyText ? shown?.messageText || null : linkText(shown?.messageText)
  );
};
