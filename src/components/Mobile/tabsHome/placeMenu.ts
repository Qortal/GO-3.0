type Box = { left: number; top: number; width: number; height: number };

/** How far below the top of a card its menu opens: under the card's title. */
const BELOW_TITLE_PX = 44;

/**
 * Where a card's menu goes in the `area` it may use: under the card's title
 * and centred on the card, moved as far as it takes to fit. Without a card,
 * in the middle.
 */
export function placeMenu(
  card: Box | null,
  menu: { width: number; height: number },
  area: Box
): { left: number; top: number } {
  const roomX = Math.max(0, area.width - menu.width);
  const roomY = Math.max(0, area.height - menu.height);
  if (!card) return { left: roomX / 2, top: roomY / 2 };
  const within = (value: number, room: number) =>
    Math.round(Math.min(Math.max(0, value), room));
  return {
    left: within(
      card.left + card.width / 2 - menu.width / 2 - area.left,
      roomX
    ),
    top: within(card.top + BELOW_TITLE_PX - area.top, roomY),
  };
}
