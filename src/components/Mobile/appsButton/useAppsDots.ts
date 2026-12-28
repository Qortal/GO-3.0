import { useEffect, useState } from 'react';
import { appsDotsLayout, type DotPlace, MAX_APPS_DOTS } from './appsDotsLayout';

/** How long a dot takes back into the middle; it is removed after it. */
export const DOT_LEAVE_MS = 260;

export type AppsDot = {
  id: string;
  /** Null: on its way back into the middle. */
  place: DotPlace | null;
  /** Its turn among those that came with it; null: there from the start. */
  turn: number | null;
};

type Dots = {
  tabIds: readonly string[];
  /** The open tabs in the order they came: a dot keeps its place in it. */
  order: string[];
  leaving: string[];
  turns: Map<string, number>;
};

const shownOf = (order: string[]) => order.slice(0, MAX_APPS_DOTS);

const nextDots = (before: Dots, tabIds: readonly string[]): Dots => {
  const order = [
    ...before.order.filter((id) => tabIds.includes(id)),
    ...tabIds.filter((id) => !before.order.includes(id)),
  ];
  const shownBefore = shownOf(before.order);
  const shown = shownOf(order);
  const turns = new Map<string, number>();
  let turn = 0;
  shown.forEach((id) => {
    if (!shownBefore.includes(id)) {
      turns.set(id, turn);
      turn += 1;
    } else if (before.turns.has(id)) {
      turns.set(id, before.turns.get(id));
    }
  });
  return {
    tabIds,
    order,
    leaving: [...new Set([...before.leaving, ...shownBefore])].filter(
      (id) => !shown.includes(id)
    ),
    turns,
  };
};

/**
 * The dots of the Apps button: one for each open tab, and for a moment those
 * of tabs just closed.
 */
export const useAppsDots = (tabIds: readonly string[]): AppsDot[] => {
  const [dots, setDots] = useState<Dots>(() => ({
    tabIds,
    order: [...tabIds],
    leaving: [],
    turns: new Map(),
  }));
  const current = dots.tabIds === tabIds ? dots : nextDots(dots, tabIds);
  if (current !== dots) setDots(current);

  const { leaving, order, turns } = current;
  useEffect(() => {
    if (!leaving.length) return undefined;
    const timer = setTimeout(
      () => setDots((now) => ({ ...now, leaving: [] })),
      DOT_LEAVE_MS
    );
    return () => clearTimeout(timer);
  }, [leaving]);

  const shown = shownOf(order);
  const places = appsDotsLayout(shown.length);
  return [
    ...shown.map((id, index) => ({
      id,
      place: places[index],
      turn: turns.get(id) ?? null,
    })),
    ...leaving.map((id) => ({ id, place: null, turn: null })),
  ];
};
