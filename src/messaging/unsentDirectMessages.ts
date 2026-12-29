import type { LibraryGif } from '../components/Chat/gifs/libraryGifs';
import {
  releaseWaitingFiles,
  type WaitingChatFile,
} from '../components/Chat/files/waitingFiles';
import type { SignedDirectMessage } from '../hooks/useReticulumDirectChat';
import {
  getChatDraft,
  isEmptyChatHtml,
  setChatDraft,
} from '../utils/chatPersistence';
import { subscribeToEvent } from '../utils/events';

/**
 * Direct messages that did not go out, kept so they can be sent again. In
 * memory only: gone at logout and when GO closes. A message's text is not
 * here but in its conversation's draft.
 */

/** What a message held in the composer besides its text. */
export type UnsentDirectMessage = {
  /** Set for an edit. Its text is never a draft: that would be posted anew. */
  edit?: { html: string; message: any };
  files: WaitingChatFile[];
  gif: LibraryGif | null;
  reply: any;
};

/** One person's direct messages, by the key of their draft. */
export type DirectConversation = { account: string; key: string };

/** A message that did not go out; `unsent` is missing for a later part. */
export type ReturnedDirectMessage = {
  html: string;
  unsent?: UnsentDirectMessage;
};

/** A direct message box on the screen. */
export type DirectComposer = {
  isOpenOn: (conversation: DirectConversation) => boolean;
  showError: (error: unknown) => void;
  /** False when it holds an older message being edited. */
  takeBack: (message: ReturnedDirectMessage) => boolean;
};

const composers = new Set<DirectComposer>();

/** Returns the function that takes it off again. */
export const addDirectComposer = (composer: DirectComposer) => {
  composers.add(composer);
  return () => {
    composers.delete(composer);
  };
};

/**
 * The box open on that conversation now. Not always the one a message was
 * sent from: leaving a chat and opening it again makes a new one.
 */
export const directComposerOn = (conversation: DirectConversation) =>
  [...composers].find((composer) => composer.isOpenOn(conversation));

/** How long the same message sent again counts as the one without an answer. */
const UNANSWERED_MS = 10 * 60_000;
/** The chat engine refuses an event from further ahead than this. */
const MAX_AHEAD_MS = 5 * 60_000;

const unsent = new Map<string, UnsentDirectMessage>();
const unanswered = new Map<
  string,
  { at: number; contentKey: string; message: SignedDirectMessage }
>();
let clearedAtLogout = false;

export const forgetUnsentDirectMessages = () => {
  unsent.forEach((message) => releaseWaitingFiles(message.files));
  unsent.clear();
  unanswered.clear();
};

const clearAtLogout = () => {
  if (clearedAtLogout) return;
  clearedAtLogout = true;
  subscribeToEvent('logout-event', forgetUnsentDirectMessages);
};

const keyOf = (account: string, conversation: string) =>
  `${account}:${conversation}`;

/** Kept until that conversation's composer can take it back. */
export const keepUnsentDirectMessage = (
  account: string,
  conversation: string,
  message: UnsentDirectMessage
) => {
  clearAtLogout();
  const older = takeUnsentDirectMessage(account, conversation);
  const others = (older?.files ?? []).filter(
    (file) => !message.files.includes(file)
  );
  // Files picked after it was sent follow it; an edit takes no others.
  const isJoined = others.length > 0 && !message.edit && !older?.edit;
  if (!isJoined) releaseWaitingFiles(others);
  unsent.set(
    keyOf(account, conversation),
    isJoined
      ? { ...message, files: [...message.files, ...others], gif: null }
      : message
  );
};

/**
 * Gives a message that did not go out back: to the box open on its
 * conversation, or to that conversation's draft, with the rest kept beside it.
 */
export const returnUnsentDirectMessage = (
  conversation: DirectConversation,
  message: ReturnedDirectMessage
) => {
  if (directComposerOn(conversation)?.takeBack(message)) return;
  const { account, key } = conversation;
  const { html, unsent: held } = message;
  if (held) keepUnsentDirectMessage(account, key, held);
  if (held?.edit || isEmptyChatHtml(html)) return;
  const draft = getChatDraft(account, key);
  setChatDraft(account, key, html + (isEmptyChatHtml(draft) ? '' : draft));
};

export const takeUnsentDirectMessage = (
  account: string,
  conversation: string
): UnsentDirectMessage | null => {
  const key = keyOf(account, conversation);
  const message = unsent.get(key) ?? null;
  unsent.delete(key);
  return message;
};

/**
 * A signed message whose send got no answer in time. It may be on its way
 * already, so the same content sent again must be the very same event.
 */
export const keepUnansweredDirectMessage = (
  peer: string,
  contentKey: string,
  message: SignedDirectMessage
) => {
  clearAtLogout();
  unanswered.set(keyOf(message.event.senderAddress, peer), {
    at: Date.now(),
    contentKey,
    message,
  });
};

/**
 * The message without an answer, if this is the same content again. Anything
 * else sent to that person (or thrown away, without a `contentKey`) ends it:
 * the same words are a new message from then on. So does a time the engine
 * would refuse, as when GO's time was set back after signing.
 */
export const takeUnansweredDirectMessage = (
  account: string,
  peer: string,
  contentKey?: string
): SignedDirectMessage | null => {
  const key = keyOf(account, peer);
  const kept = unanswered.get(key);
  unanswered.delete(key);
  return kept &&
    kept.contentKey === contentKey &&
    Date.now() - kept.at < UNANSWERED_MS &&
    kept.message.event.timestamp <= Date.now() + MAX_AHEAD_MS
    ? kept.message
    : null;
};
