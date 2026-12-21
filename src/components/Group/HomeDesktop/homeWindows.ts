/**
 * Container queries for content in one of Home's windows. GO's Home window
 * stack makes each window a container named "home-window" (HomeWindowStack),
 * as the Hub's HomeGrid does, so content shared with the Hub sizes itself
 * the same way. Only these three helpers of Hub 3.1's homeWindows.ts: the
 * rest of that file works on the Hub's desktop grid.
 */

/** Applies while the window is at least `px` wide. */
export const homeWindowWiderThan = (px: number) =>
  `@container home-window (min-width: ${px}px)`;

/** Applies while the window is less than `px` wide. */
export const homeWindowNarrowerThan = (px: number) =>
  `@container home-window (width < ${px}px)`;

/**
 * Applies while the window is less than `px` tall. Only a window with a set
 * height (one the user resized) is a container for its height.
 */
export const homeWindowShorterThan = (px: number) =>
  `@container home-window (height < ${px}px)`;
