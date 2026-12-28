/** Where a dot of the Apps button sits, in its icon's 24 units. */
export type DotPlace = { x: number; y: number; r: number };

/** More open apps than this show as many dots. */
export const MAX_APPS_DOTS = 19;

const CENTRE = 12;
/** The dots stay within this circle: the button is round. */
const OUTER_RADIUS = 10.5;
const ONLY_DOT_RADIUS = 4.6;
const MAX_DOT_RADIUS = 4;
/** A dot's radius, for a distance of 1 between neighbours. */
const RADIUS_RATIO = 0.34;

/** How many dots each row has, from the top, for 1 to 19 dots. */
const ROWS: number[][] = [
  [1],
  [2],
  [1, 2],
  [2, 2],
  [2, 1, 2],
  [3, 3],
  [2, 3, 2],
  [3, 2, 3],
  [3, 3, 3],
  [3, 4, 3],
  [4, 3, 4],
  [2, 4, 4, 2],
  [3, 2, 3, 2, 3],
  [3, 4, 4, 3],
  [4, 4, 4, 3],
  [4, 4, 4, 4],
  [3, 4, 3, 4, 3],
  [4, 3, 4, 3, 4],
  [3, 4, 5, 4, 3],
];

/** Like the five on a die: every second row sits in the gaps of a square. */
const DIAGONAL = new Set([5, 13]);

const place = (count: number): DotPlace[] => {
  if (count === 1) return [{ x: CENTRE, y: CENTRE, r: ONLY_DOT_RADIUS }];
  const rows = ROWS[count - 1];
  const isDiagonal = DIAGONAL.has(count);
  const across = isDiagonal ? Math.SQRT2 : 1;
  const points: { x: number; y: number }[] = [];
  let y = 0;
  rows.forEach((dots, row) => {
    if (row > 0) {
      // A row in the gaps of the one above comes closer to it.
      const isBetween = (dots - rows[row - 1]) % 2 !== 0;
      if (isDiagonal) y += Math.SQRT1_2;
      else y += isBetween ? Math.sqrt(3) / 2 : 1;
    }
    for (let dot = 0; dot < dots; dot += 1) {
      points.push({ x: (dot - (dots - 1) / 2) * across, y });
    }
  });
  // Centred as a group; a triangle by its corners, not by its height.
  const middle =
    count === 3 ? points.reduce((sum, p) => sum + p.y, 0) / count : y / 2;
  const reach = Math.max(...points.map((p) => Math.hypot(p.x, p.y - middle)));
  const step = OUTER_RADIUS / (reach + RADIUS_RATIO);
  const r = Math.min(MAX_DOT_RADIUS, step * RADIUS_RATIO);
  return points.map((p) => ({
    x: CENTRE + p.x * step,
    y: CENTRE + (p.y - middle) * step,
    r,
  }));
};

const known = new Map<number, DotPlace[]>();

/** The places of `count` dots, from the top left. */
export const appsDotsLayout = (count: number): DotPlace[] => {
  const shown = Math.min(Math.max(0, Math.floor(count)), MAX_APPS_DOTS);
  if (!shown) return [];
  if (!known.has(shown)) known.set(shown, place(shown));
  return known.get(shown);
};
