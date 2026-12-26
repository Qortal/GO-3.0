/**
 * How the screen is worked, for media queries. `hover` alone doesn't tell: the
 * Galaxy S8+, for one, reports `hover: hover` like a computer, although a
 * finger can't hover. The main pointer is "coarse" there, as on every phone.
 */

/** Worked with a finger: nothing may wait for a hover to show. */
export const TOUCH_QUERY = '(hover: none), (pointer: coarse)';

/**
 * Worked with a mouse. Hover colours go under this, because touch WebViews
 * keep `:hover` on the last tapped element.
 */
export const MOUSE_QUERY = '(hover: hover) and (pointer: fine)';
