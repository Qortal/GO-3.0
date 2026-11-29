import { measureElement, type Virtualizer } from '@tanstack/react-virtual';

/**
 * Row measuring for TanStack virtualizers whose list can be out of the page
 * layout while still mounted and running: on phones, the chat pane hidden
 * (display:none) on Back to the chat list, or any other display:none
 * ancestor. Rows under it measure 0 in the observer pass of the frame that
 * hides them; the list's own size drops to 0 too, so the next render
 * unmounts its rows. Handed to TanStack, each of those zeros wrote a 0 size
 * into the virtualizer, moved its scroll adjustments and asked for a redraw
 * (ChatList draws such a resize at once: up to one synchronous render per
 * row on the hide), and the zeros it kept made the next show lay the rows
 * out wrong and measure them again.
 *
 * A parked <Activity> (Home, Q-Chat) stops the virtualizer's effects, which
 * disconnects its ResizeObserver, so nothing is measured there; lists inside
 * one use this too, for any row measured under display:none all the same.
 */

/** The virtualizer as TanStack's own measureElement takes it. */
export type MeasuringVirtualizer<TItemElement extends Element> = Virtualizer<
  any,
  TItemElement
>;

/** True when `element` has no layout box (it or an ancestor display:none). */
const isOutOfLayout = (element: Element): boolean =>
  element.getClientRects().length === 0;

/**
 * TanStack's measurement of `element`, or null when it read 0 only because
 * the row is out of the layout. A row measured at 0 while shown has a layout
 * box and still measures 0, but a row that becomes 0 high while out of the
 * layout keeps its previous size until it is measured again (its observer
 * already reported 0 at the hide, so 0 again on the show reports nothing).
 * The layout check runs only for a 0, so a normal resize costs nothing extra.
 */
export function measureLaidOutVirtualItem<TItemElement extends Element>(
  element: TItemElement,
  entry: ResizeObserverEntry | undefined,
  instance: MeasuringVirtualizer<TItemElement>
): number | null {
  const size = measureElement(element, entry, instance);
  if (size !== 0 || !isOutOfLayout(element)) return size;
  return null;
}

/**
 * The size the virtualizer holds for the row in `element`: exactly what
 * TanStack's resizeItem compares a measurement with (the measured size, else
 * the estimate), so measuring this changes nothing (no size, no scroll
 * adjustment, no redraw). The measured sizes are a private field of the
 * Virtualizer; without it, the row's entry in measurementsCache, which holds
 * the same value once the list has drawn.
 */
export function heldVirtualItemSize<TItemElement extends Element>(
  element: TItemElement,
  instance: MeasuringVirtualizer<TItemElement>
): number {
  const item = instance.measurementsCache[instance.indexFromElement(element)];
  if (!item) return 0;
  const measuredSizes = (instance as unknown as { itemSizeCache?: unknown })
    .itemSizeCache;
  const measured =
    measuredSizes instanceof Map ? measuredSizes.get(item.key) : undefined;
  return typeof measured === 'number' ? measured : item.size;
}

/**
 * `measureElement` for useVirtualizer: TanStack's own, except that a row out
 * of the layout keeps the size it has instead of becoming 0.
 */
export function measureVirtualItem<TItemElement extends Element>(
  element: TItemElement,
  entry: ResizeObserverEntry | undefined,
  instance: MeasuringVirtualizer<TItemElement>
): number {
  return (
    measureLaidOutVirtualItem(element, entry, instance) ??
    heldVirtualItemSize(element, instance)
  );
}
