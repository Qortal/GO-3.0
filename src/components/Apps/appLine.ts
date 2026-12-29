/**
 * The line between GO and one open app: what the app asks for comes in over
 * it, and GO's answers go back over it. What stands at the other end is the
 * line's own business. Today that is a frame in GO's page (frameLine.ts);
 * whoever answers knows only the line.
 *
 * Every kind of line keeps these promises:
 * - `app` is the app GO opened there, as GO knows it. It is the only word on
 *   who asks: nothing in a message says so, whatever the message claims. It
 *   never changes: another app in the same tab gets a line of its own.
 * - `listen` hears the page in that app's place, and only at the address GO
 *   opened. While there is no such page it hears nothing. Several may listen
 *   at once, and none is called before `listen` has returned.
 * - While GO is locked, only what is allowed then gets through (for frames,
 *   lib/appLockQappGate.ts sees to it).
 * - An answer goes to the page that asked, and `send` to the app at its own
 *   address. If it isn't there, the message goes nowhere.
 * - Everything arrives as it was given, files and bytes too. An answer that
 *   can't be carried throws, so the app can be told; one to an app that is
 *   gone does not.
 */

/** Which app GO opened at the other end of a line, and how. */
export type LineApp = Readonly<{
  tabId?: string;
  name?: string;
  service?: string;
  identifier?: string;
  /** Shown in Dev Mode, from a developer's own address. */
  isDevMode?: boolean;
  isPrivate?: boolean;
  /** A preview: a private app, or one that isn't published yet. */
  isPreview?: boolean;
}>;

type LineAnswer = { result: unknown; error: unknown };

/** Something the app's page said. */
export type LineMessage = {
  /** The app's own words: what it wants, never who it is. */
  data: any;
  /** Answers it. Not there when the page left no way to answer. */
  answer?: (answer: LineAnswer) => void;
};

export type AppLine = {
  readonly app: LineApp;
  /** Whether the app's page can be reached now. */
  isOpen: () => boolean;
  /**
   * Tells the app something; false when there is no page to tell. One that is
   * still loading may miss it.
   */
  send: (message: unknown) => boolean;
  /** @returns stops listening (safe to call more than once) */
  listen: (listener: (message: LineMessage) => void) => () => void;
};
