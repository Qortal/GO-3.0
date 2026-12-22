import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { GO_WIDGET_LIMIT } from '../../Mobile/widgets/goWidgets';
import {
  GRID_DEFAULT_H,
  GRID_MAX_H,
  GRID_MIN_H,
} from '../../Mobile/widgets/widgetGrid';
import {
  HOME_WINDOW_ORDER_DEFAULT,
  type HomeModuleId,
  type HomeWindowId,
  completeHomeWindowOrder,
  parseHomeWindowOrder,
  readHomeModuleVisibility,
  readHomeWindowOrder,
} from './homeLayout';

/**
 * GO's Home arrangement, per account (GO only): which windows show, in which
 * order, how big, and the widget windows mixed in with Home's own.
 *
 * Saved in localStorage under `go-home-layout-v1:<address>`, never on QDN:
 * the Hub's `homeLayout` part of the saved settings holds the desktop's
 * arrangement, and GO never writes it.
 *
 * Sizes are in GO's own units, the same on every screen:
 * - `w`: quarters of Home's width (1 to 4). A phone's grid has 4 columns,
 *   one per quarter; a tablet's has 8, two per quarter.
 * - `h`: rows of the widgets' grid, 40 px apart by 12 (2 rows are 92 px).
 *   A window without `h` has its default height: its content's, or its
 *   frame's fixed one.
 *
 * An account without an arrangement starts from the device-wide order and
 * module switches the earlier versions kept (homeLayout).
 */

export type GoHomeWidgetWindowId = `widget:${string}`;
export type GoHomeWindowId = HomeWindowId | GoHomeWidgetWindowId;
/**
 * What Home can hide: its windows. Not the account card: it holds the
 * settings, so hiding it would hide the way back (as on the Hub).
 */
export type GoHomeHideableId = Exclude<HomeWindowId, 'account'>;

export type GoHomeSizedBy = 'default' | 'user';

/** A window's size; a missing part is the window's default. */
export interface GoHomeWindowSize {
  w?: number;
  h?: number;
  sizedBy: GoHomeSizedBy;
}

/**
 * A widget in a Home window of its own. `sizedBy` as on the Widgets screen
 * (goWidgets): GO's default, the widget (GO_WIDGET_SET_SIZE) or the user,
 * whose size a widget never overrides.
 */
export interface GoHomeWidgetWindow {
  name: string;
  identifier: string | null;
  title?: string;
  w: number;
  h: number;
  sizedBy: 'default' | 'widget' | 'user';
}

/**
 * The arrangement's version. 2: Qortino has a window of his own. In a 1,
 * he was in the workspace window, so hiding that window hid him too.
 */
export const GO_HOME_ARRANGEMENT_VERSION = 2;

export interface GoHomeArrangement {
  v: typeof GO_HOME_ARRANGEMENT_VERSION;
  order: GoHomeWindowId[];
  hidden: GoHomeHideableId[];
  sizes: Partial<Record<HomeWindowId, GoHomeWindowSize>>;
  widgetWindows: GoHomeWidgetWindow[];
  /** When it last changed (ms), 0 for one never saved. */
  changedAt: number;
}

export const GO_HOME_LAYOUT_STORAGE_PREFIX = 'go-home-layout-v1:';
const GO_HOME_LAYOUT_CHANGE_EVENT = 'go-home-layout-change';

export const goHomeLayoutStorageKey = (address: string) =>
  `${GO_HOME_LAYOUT_STORAGE_PREFIX}${address}`;

/** The widths a window may have, in quarters of Home. */
export const GO_HOME_MIN_W = 1;
export const GO_HOME_MAX_W = 4;
/** A new widget window: as on the Widgets screen, full width, 5 rows. */
export const GO_HOME_WIDGET_DEFAULT_W = 4;
export const GO_HOME_WIDGET_DEFAULT_H = GRID_DEFAULT_H;

/**
 * How a window's height works, and its bounds in rows:
 * - `content`: it follows its content; only its width changes.
 * - `box`: set, the window is that tall and its content fills it.
 * - `frame`: set, its frame's list is that tall (the frame's own height
 *   setting); the window follows the frame.
 */
export type GoHomeHeightMode = 'content' | 'box' | 'frame';

export const GO_HOME_WINDOW_HEIGHTS: Record<
  HomeWindowId,
  { mode: GoHomeHeightMode; minH: number; maxH: number }
> = {
  workspace: { mode: 'content', minH: 0, maxH: 0 },
  qortino: { mode: 'content', minH: 0, maxH: 0 },
  account: { mode: 'content', minH: 0, maxH: 0 },
  tools: { mode: 'box', minH: 3, maxH: 10 },
  featured: { mode: 'box', minH: 6, maxH: 14 },
  status: { mode: 'content', minH: 0, maxH: 0 },
  wallet: { mode: 'box', minH: 4, maxH: 12 },
  groupActivity: { mode: 'frame', minH: 6, maxH: 16 },
  feed: { mode: 'frame', minH: 6, maxH: 16 },
};

/** A widget window's rows: those of a widget on the Widgets screen. */
export const GO_HOME_WIDGET_HEIGHTS = {
  mode: 'box' as GoHomeHeightMode,
  minH: GRID_MIN_H,
  maxH: GRID_MAX_H,
};

const HOME_MODULE_IDS: readonly HomeModuleId[] = [
  'qortino',
  'featured',
  'status',
  'groupActivity',
  'feed',
];

const HIDEABLE_IDS: readonly GoHomeHideableId[] =
  HOME_WINDOW_ORDER_DEFAULT.filter(
    (id): id is GoHomeHideableId => id !== 'account'
  );

/** Whether Home can hide it (every window but the account card). */
export const isGoHomeHideable = (value: unknown): value is GoHomeHideableId =>
  (HIDEABLE_IDS as readonly unknown[]).includes(value);

const isHomeWindowId = (value: unknown): value is HomeWindowId =>
  typeof value === 'string' &&
  (HOME_WINDOW_ORDER_DEFAULT as readonly string[]).includes(value);

/** The key of a widget's own window (the Hub's format). */
export const homeWidgetWindowId = (widget: {
  name: string;
  identifier: string | null;
}): GoHomeWidgetWindowId =>
  `widget:${encodeURIComponent(widget.name)}:${encodeURIComponent(
    widget.identifier ?? ''
  )}`;

export const isGoHomeWidgetWindowId = (
  value: unknown
): value is GoHomeWidgetWindowId =>
  typeof value === 'string' && value.startsWith('widget:');

const toInt = (value: unknown): number | null => {
  const n = typeof value === 'number' ? value : Number(value);
  return typeof value !== 'boolean' &&
    value !== null &&
    value !== '' &&
    Number.isFinite(n)
    ? Math.round(n)
    : null;
};

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

const normalizeIdentifier = (identifier: unknown): string | null =>
  typeof identifier === 'string' &&
  identifier.trim() !== '' &&
  identifier !== 'default'
    ? identifier
    : null;

const normalizeWidgetWindows = (value: unknown): GoHomeWidgetWindow[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: GoHomeWidgetWindow[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const entry = raw as Partial<GoHomeWidgetWindow>;
    const name = typeof entry.name === 'string' ? entry.name.trim() : '';
    if (!name) continue;
    const window: GoHomeWidgetWindow = {
      name,
      identifier: normalizeIdentifier(entry.identifier),
      w: clamp(
        toInt(entry.w) ?? GO_HOME_WIDGET_DEFAULT_W,
        GO_HOME_MIN_W,
        GO_HOME_MAX_W
      ),
      h: clamp(
        toInt(entry.h) ?? GO_HOME_WIDGET_DEFAULT_H,
        GO_HOME_WIDGET_HEIGHTS.minH,
        GO_HOME_WIDGET_HEIGHTS.maxH
      ),
      sizedBy:
        entry.sizedBy === 'user' || entry.sizedBy === 'widget'
          ? entry.sizedBy
          : 'default',
    };
    if (typeof entry.title === 'string' && entry.title.trim()) {
      window.title = entry.title.trim().slice(0, 80);
    }
    const id = homeWidgetWindowId(window);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(window);
    if (out.length >= GO_WIDGET_LIMIT) break;
  }
  return out;
};

const normalizeSizes = (
  value: unknown
): Partial<Record<HomeWindowId, GoHomeWindowSize>> => {
  const sizes: Partial<Record<HomeWindowId, GoHomeWindowSize>> = {};
  if (!value || typeof value !== 'object') return sizes;
  for (const id of HOME_WINDOW_ORDER_DEFAULT) {
    const raw = (value as Record<string, unknown>)[id];
    if (!raw || typeof raw !== 'object') continue;
    const entry = raw as Partial<GoHomeWindowSize>;
    const size: GoHomeWindowSize = { sizedBy: 'user' };
    const w = toInt(entry.w);
    if (w !== null) size.w = clamp(w, GO_HOME_MIN_W, GO_HOME_MAX_W);
    const bounds = GO_HOME_WINDOW_HEIGHTS[id];
    const h = toInt(entry.h);
    if (h !== null && bounds.mode !== 'content') {
      size.h = clamp(h, bounds.minH, bounds.maxH);
    }
    if (size.w === undefined && size.h === undefined) continue;
    sizes[id] = size;
  }
  return sizes;
};

/**
 * An order made whole: Home's windows completed as completeHomeWindowOrder
 * does, each widget window kept after the window it followed, and widget
 * windows the order doesn't list yet added at the end.
 */
const normalizeOrder = (
  value: unknown,
  widgetWindows: readonly GoHomeWidgetWindow[],
  fallback: readonly HomeWindowId[]
): GoHomeWindowId[] => {
  const stored = Array.isArray(value) ? value : [];
  const widgetIds = new Set(widgetWindows.map(homeWidgetWindowId));
  const fixed = completeHomeWindowOrder(
    stored.filter(isHomeWindowId),
    fallback
  );
  // An order from before Qortino's own window: his window comes right after
  // the workspace's, and what followed the workspace window (him at its
  // bottom) follows him.
  const qortinoAfterWorkspace = !stored.includes('qortino');
  // Each widget window placed after the Home window before it (null: first).
  const after = new Map<HomeWindowId | null, GoHomeWidgetWindowId[]>();
  const placed = new Set<string>();
  let anchor: HomeWindowId | null = null;
  for (const id of stored) {
    if (isHomeWindowId(id)) {
      anchor = id === 'workspace' && qortinoAfterWorkspace ? 'qortino' : id;
    } else if (
      isGoHomeWidgetWindowId(id) &&
      widgetIds.has(id) &&
      !placed.has(id)
    ) {
      placed.add(id);
      after.set(anchor, [...(after.get(anchor) ?? []), id]);
    }
  }
  const order: GoHomeWindowId[] = [...(after.get(null) ?? [])];
  for (const id of fixed) {
    order.push(id, ...(after.get(id) ?? []));
  }
  for (const id of widgetIds) {
    if (!placed.has(id)) order.push(id);
  }
  return order;
};

const defaultOrder = (): HomeWindowId[] => parseHomeWindowOrder(null);

/** An arrangement read from storage, cleaned; `start` fills what it lacks. */
export const normalizeGoHomeArrangement = (
  value: unknown,
  start?: GoHomeArrangement
): GoHomeArrangement => {
  const raw =
    value && typeof value === 'object'
      ? (value as Partial<GoHomeArrangement>)
      : {};
  const widgetWindows = normalizeWidgetWindows(
    raw.widgetWindows ?? start?.widgetWindows
  );
  const fallback = defaultOrder();
  const order = normalizeOrder(
    raw.order ?? start?.order,
    widgetWindows,
    fallback
  );
  const hiddenSource: unknown[] = [
    ...(Array.isArray(raw.hidden) ? raw.hidden : (start?.hidden ?? [])),
  ];
  const sizes = normalizeSizes(raw.sizes ?? start?.sizes);
  // Saved before Qortino had a window of his own: he was at the bottom of
  // the workspace window, so he was hidden with it and as wide as it. On a
  // phone both windows are whole, so he shows under it as before; on a
  // wider Home a part-width workspace has him beside it (the grid holds an
  // order and widths, not columns of windows).
  if ((raw as { v?: unknown }).v === 1) {
    if (hiddenSource.includes('workspace')) {
      hiddenSource.push('qortino');
    }
    const workspace = sizes.workspace;
    if (workspace?.w !== undefined && !sizes.qortino) {
      sizes.qortino = { w: workspace.w, sizedBy: workspace.sizedBy };
    }
  }
  const hidden = HIDEABLE_IDS.filter((id) => hiddenSource.includes(id));
  const changedAt = toInt(raw.changedAt);
  return {
    v: GO_HOME_ARRANGEMENT_VERSION,
    order,
    hidden,
    sizes,
    widgetWindows,
    changedAt: changedAt !== null && changedAt > 0 ? changedAt : 0,
  };
};

/**
 * Where an account without an arrangement starts: the order and the module
 * switches earlier versions kept for the whole device.
 */
export const readDeviceGoHomeArrangement = (): GoHomeArrangement => {
  if (typeof window === 'undefined') return normalizeGoHomeArrangement(null);
  const visibility = readHomeModuleVisibility();
  return normalizeGoHomeArrangement({
    order: readHomeWindowOrder(),
    hidden: HOME_MODULE_IDS.filter((id) => !visibility[id]),
  });
};

const sameJson = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

/** Same content, whenever it changed. */
export const sameGoHomeArrangement = (
  a: GoHomeArrangement,
  b: GoHomeArrangement
) => sameJson({ ...a, changedAt: 0 }, { ...b, changedAt: 0 });

// The last read per address, so a read with nothing changed gives the same
// object (useSyncExternalStore needs that, and it spares re-renders).
const readCache = new Map<
  string,
  { raw: string | null; value: GoHomeArrangement }
>();

/** The account's arrangement, or where it starts when it has none yet. */
export const readGoHomeArrangement = (
  address?: string | null
): GoHomeArrangement => {
  const key = address || '';
  let raw: string | null = null;
  if (address && typeof window !== 'undefined') {
    try {
      raw = window.localStorage.getItem(goHomeLayoutStorageKey(address));
    } catch {
      raw = null;
    }
  }
  const cached = readCache.get(key);
  if (cached && raw !== null && cached.raw === raw) return cached.value;
  let value: GoHomeArrangement;
  if (raw === null) {
    value = readDeviceGoHomeArrangement();
  } else {
    try {
      value = normalizeGoHomeArrangement(
        JSON.parse(raw),
        readDeviceGoHomeArrangement()
      );
    } catch {
      value = readDeviceGoHomeArrangement();
    }
  }
  if (cached && sameJson(cached.value, value)) {
    readCache.set(key, { raw, value: cached.value });
    return cached.value;
  }
  readCache.set(key, { raw, value });
  return value;
};

/**
 * Saves the account's arrangement. One that changed is marked as changed
 * now (always later than the time it had). Without an address nothing is
 * saved.
 */
export const saveGoHomeArrangement = (
  address: string | null | undefined,
  next: GoHomeArrangement
) => {
  if (!address || typeof window === 'undefined') return;
  const before = readGoHomeArrangement(address);
  const normalized = normalizeGoHomeArrangement(next);
  if (sameGoHomeArrangement(before, normalized)) return;
  const saved: GoHomeArrangement = {
    ...normalized,
    changedAt: Math.max(Date.now(), before.changedAt + 1),
  };
  try {
    window.localStorage.setItem(
      goHomeLayoutStorageKey(address),
      JSON.stringify(saved)
    );
  } catch (error) {
    console.warn('Unable to persist the Home arrangement.', error);
  }
  window.dispatchEvent(
    new CustomEvent(GO_HOME_LAYOUT_CHANGE_EVENT, { detail: { address } })
  );
};

/** Changes the account's arrangement from the one it has now. */
export const updateGoHomeArrangement = (
  address: string | null | undefined,
  update: (current: GoHomeArrangement) => GoHomeArrangement
) => {
  if (!address) return;
  const current = readGoHomeArrangement(address);
  const next = update(current);
  if (next !== current) saveGoHomeArrangement(address, next);
};

/** Calls `onChange` after any account's arrangement changed. */
export const subscribeGoHomeLayout = (onChange: () => void) => {
  window.addEventListener(GO_HOME_LAYOUT_CHANGE_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(GO_HOME_LAYOUT_CHANGE_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
};

/**
 * A part of the account's arrangement, kept in sync. The part is the same
 * object until `keyOf` gives another key for it, so a change elsewhere in
 * the arrangement re-renders nothing here.
 */
export function useGoHomeArrangementPart<T>(
  address: string | null | undefined,
  select: (arrangement: GoHomeArrangement) => T,
  keyOf: (part: T) => string = (part) => JSON.stringify(part)
): T {
  const last = useRef<{ key: string; part: T } | null>(null);
  const selectRef = useRef(select);
  selectRef.current = select;
  const keyRef = useRef(keyOf);
  keyRef.current = keyOf;
  const getSnapshot = useCallback(() => {
    const part = selectRef.current(readGoHomeArrangement(address));
    const key = keyRef.current(part);
    if (last.current && last.current.key === key) return last.current.part;
    last.current = { key, part };
    return part;
  }, [address]);
  return useSyncExternalStore(subscribeGoHomeLayout, getSnapshot, getSnapshot);
}

const wholeArrangement = (arrangement: GoHomeArrangement) => arrangement;
const sameObjectKey = (() => {
  const ids = new WeakMap<object, string>();
  let next = 0;
  return (value: object) => {
    let id = ids.get(value);
    if (!id) {
      next += 1;
      id = String(next);
      ids.set(value, id);
    }
    return id;
  };
})();

/** The account's whole arrangement, kept in sync. */
export const useGoHomeArrangement = (
  address: string | null | undefined
): GoHomeArrangement =>
  useGoHomeArrangementPart<GoHomeArrangement>(
    address,
    wholeArrangement,
    sameObjectKey
  );

/** Which modules Home shows for the account. */
export const goHomeModuleVisibility = (
  arrangement: Pick<GoHomeArrangement, 'hidden'>
): Record<HomeModuleId, boolean> =>
  HOME_MODULE_IDS.reduce(
    (visibility, id) => {
      visibility[id] = !arrangement.hidden.includes(id);
      return visibility;
    },
    {} as Record<HomeModuleId, boolean>
  );

/** Which modules Home shows for the account, kept in sync. */
export const useGoHomeModuleVisibility = (address: string | null | undefined) =>
  useGoHomeArrangementPart(address, goHomeModuleVisibility);

/** The account's hidden windows, kept in sync. */
export const useGoHomeHidden = (address: string | null | undefined) =>
  useGoHomeArrangementPart(address, (arrangement) => arrangement.hidden);

// --- Changes (pure: each returns the arrangement to save) -----------------

/**
 * Shows or hides a window (or Qortino); it keeps its place in the order.
 * The account card always shows.
 */
export const withGoHomeHidden = (
  arrangement: GoHomeArrangement,
  id: GoHomeHideableId,
  hidden: boolean
): GoHomeArrangement => {
  if (!isGoHomeHideable(id)) return arrangement;
  const has = arrangement.hidden.includes(id);
  if (has === hidden) return arrangement;
  return {
    ...arrangement,
    hidden: hidden
      ? [...arrangement.hidden, id]
      : arrangement.hidden.filter((entry) => entry !== id),
  };
};

/**
 * The whole order after the shown windows were rearranged: windows not
 * among them (hidden ones) keep their places, the shown ones fill the
 * others in their new order.
 */
export const withGoHomeShownOrder = (
  arrangement: GoHomeArrangement,
  shownInNewOrder: readonly GoHomeWindowId[]
): GoHomeArrangement => {
  const known = new Set(arrangement.order);
  const moved = shownInNewOrder.filter((id) => known.has(id));
  const shown = new Set(moved);
  let next = 0;
  const order = arrangement.order.map((id) =>
    shown.has(id) ? moved[next++] : id
  );
  if (order.every((id, index) => id === arrangement.order[index])) {
    return arrangement;
  }
  return { ...arrangement, order };
};

/** The user sized a window (a missing part keeps what it had). */
export const withGoHomeWindowSize = (
  arrangement: GoHomeArrangement,
  id: GoHomeWindowId,
  size: { w?: number; h?: number }
): GoHomeArrangement => {
  if (isGoHomeWidgetWindowId(id)) {
    const widgetWindows = arrangement.widgetWindows.map((window) =>
      homeWidgetWindowId(window) === id
        ? {
            ...window,
            w: clamp(size.w ?? window.w, GO_HOME_MIN_W, GO_HOME_MAX_W),
            h: clamp(
              size.h ?? window.h,
              GO_HOME_WIDGET_HEIGHTS.minH,
              GO_HOME_WIDGET_HEIGHTS.maxH
            ),
            sizedBy: 'user' as const,
          }
        : window
    );
    return { ...arrangement, widgetWindows };
  }
  if (!isHomeWindowId(id)) return arrangement;
  const bounds = GO_HOME_WINDOW_HEIGHTS[id];
  const current = arrangement.sizes[id];
  const next: GoHomeWindowSize = { ...current, sizedBy: 'user' };
  if (size.w !== undefined) {
    next.w = clamp(Math.round(size.w), GO_HOME_MIN_W, GO_HOME_MAX_W);
  }
  if (size.h !== undefined && bounds.mode !== 'content') {
    next.h = clamp(Math.round(size.h), bounds.minH, bounds.maxH);
  }
  return { ...arrangement, sizes: { ...arrangement.sizes, [id]: next } };
};

/**
 * Adds a widget's window at the end of Home. `elsewhere` is how many
 * widgets the phone has outside this Home (goWidgetsElsewhere): all of
 * them share one limit. Unchanged when the widget already has a window or
 * the limit is reached.
 */
export const addGoHomeWidgetWindow = (
  arrangement: GoHomeArrangement,
  widget: {
    name: string;
    identifier: string | null;
    title?: string;
    w?: number;
    h?: number;
    sizedBy?: GoHomeWidgetWindow['sizedBy'];
  },
  elsewhere = 0
): GoHomeArrangement => {
  const id = homeWidgetWindowId(widget);
  if (arrangement.widgetWindows.some((w) => homeWidgetWindowId(w) === id)) {
    return arrangement;
  }
  if (arrangement.widgetWindows.length + elsewhere >= GO_WIDGET_LIMIT) {
    return arrangement;
  }
  const [window] = normalizeWidgetWindows([
    {
      name: widget.name,
      identifier: widget.identifier,
      title: widget.title,
      w: widget.w ?? GO_HOME_WIDGET_DEFAULT_W,
      h: widget.h ?? GO_HOME_WIDGET_DEFAULT_H,
      sizedBy: widget.sizedBy ?? 'default',
    },
  ]);
  if (!window) return arrangement;
  return {
    ...arrangement,
    order: [...arrangement.order, id],
    widgetWindows: [...arrangement.widgetWindows, window],
  };
};

export const removeGoHomeWidgetWindow = (
  arrangement: GoHomeArrangement,
  id: GoHomeWindowId
): GoHomeArrangement => {
  if (!arrangement.widgetWindows.some((w) => homeWidgetWindowId(w) === id)) {
    return arrangement;
  }
  return {
    ...arrangement,
    order: arrangement.order.filter((entry) => entry !== id),
    widgetWindows: arrangement.widgetWindows.filter(
      (w) => homeWidgetWindowId(w) !== id
    ),
  };
};

/**
 * The size a widget asks for (GO_WIDGET_SET_SIZE, `w` in quarters, `h` in
 * rows), taken only while the user hasn't sized its window. The same
 * arrangement back when nothing changes.
 */
export const applyGoHomeWidgetAskedSize = (
  arrangement: GoHomeArrangement,
  id: GoHomeWindowId,
  asked: { w?: number | null; h: number }
): GoHomeArrangement => {
  const window = arrangement.widgetWindows.find(
    (w) => homeWidgetWindowId(w) === id
  );
  if (!window || window.sizedBy === 'user') return arrangement;
  const w = clamp(asked.w ?? window.w, GO_HOME_MIN_W, GO_HOME_MAX_W);
  const h = clamp(
    Math.round(asked.h),
    GO_HOME_WIDGET_HEIGHTS.minH,
    GO_HOME_WIDGET_HEIGHTS.maxH
  );
  if (window.w === w && window.h === h) return arrangement;
  return {
    ...arrangement,
    widgetWindows: arrangement.widgetWindows.map((entry) =>
      entry === window ? { ...entry, w, h, sizedBy: 'widget' as const } : entry
    ),
  };
};

/**
 * Home as it first was: every window shown, in the default order, at its
 * default size. Widget windows stay, at the end, back to their default
 * size until the widget asks for one again.
 */
export const resetGoHomeArrangement = (
  arrangement: GoHomeArrangement
): GoHomeArrangement => {
  const widgetWindows = arrangement.widgetWindows.map((window) => ({
    ...window,
    w: GO_HOME_WIDGET_DEFAULT_W,
    h: GO_HOME_WIDGET_DEFAULT_H,
    sizedBy: 'default' as const,
  }));
  return {
    ...arrangement,
    order: [...defaultOrder(), ...widgetWindows.map(homeWidgetWindowId)],
    hidden: [],
    sizes: {},
    widgetWindows,
  };
};

/** Whether anything differs from Home as it first was. */
export const isDefaultGoHomeArrangement = (arrangement: GoHomeArrangement) =>
  sameGoHomeArrangement(arrangement, resetGoHomeArrangement(arrangement));

/** A widget, by what makes it one: its app's name and its identifier. */
export type GoWidgetRef = { name: string; identifier: string | null };

/**
 * Every widget in a Home window of any account on this device, once each
 * (by homeWidgetWindowId), in a fixed order. A widget has one place on the
 * phone, and the phone runs no more than GO_WIDGET_LIMIT of them: the
 * widgets screen is the whole device's, and so is this list.
 */
export const goHomeWidgetsOnDevice = (): GoWidgetRef[] => {
  if (typeof window === 'undefined') return [];
  const found = new Map<string, GoWidgetRef>();
  try {
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const storageKey = window.localStorage.key(index);
      if (!storageKey?.startsWith(GO_HOME_LAYOUT_STORAGE_PREFIX)) continue;
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) continue;
      try {
        normalizeWidgetWindows(JSON.parse(raw)?.widgetWindows).forEach(
          ({ name, identifier }) => {
            const id = homeWidgetWindowId({ name, identifier });
            if (!found.has(id)) found.set(id, { name, identifier });
          }
        );
      } catch {
        // Not readable: no widget of it runs.
      }
    }
  } catch {
    // Storage not readable: what was found so far.
  }
  return [...found.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, widget]) => widget);
};

const widgetRefsKey = (widgets: readonly GoWidgetRef[]) =>
  widgets.map(homeWidgetWindowId).join('\n');

/**
 * goHomeWidgetsOnDevice, kept in sync: the same list until a widget window
 * comes or goes in some account (a resize changes nothing here).
 */
export const useGoHomeWidgetsOnDevice = (): GoWidgetRef[] => {
  const [widgets, setWidgets] = useState(goHomeWidgetsOnDevice);
  useEffect(() => {
    const read = () => {
      const next = goHomeWidgetsOnDevice();
      setWidgets((current) =>
        widgetRefsKey(current) === widgetRefsKey(next) ? current : next
      );
    };
    read();
    return subscribeGoHomeLayout(read);
  }, []);
  return widgets;
};

/**
 * How many widgets this phone has outside the account's Home: on the
 * widgets screen (switched off too: they come back with it) and in other
 * accounts' Home windows, each once. `except`, a widget on its way to this
 * Home, is not counted. For the one limit (addGoHomeWidgetWindow).
 */
export const goWidgetsElsewhere = (
  address: string | null | undefined,
  screen: readonly GoWidgetRef[],
  except?: GoWidgetRef
): number => {
  const here = new Set(
    readGoHomeArrangement(address).widgetWindows.map(homeWidgetWindowId)
  );
  if (except) here.add(homeWidgetWindowId(except));
  const elsewhere = new Set<string>();
  for (const widget of [...screen, ...goHomeWidgetsOnDevice()]) {
    const id = homeWidgetWindowId(widget);
    if (!here.has(id)) elsewhere.add(id);
  }
  return elsewhere.size;
};

export type GoHomeWidgetWindowName = Pick<
  GoHomeWidgetWindow,
  'name' | 'identifier' | 'title'
> & { id: GoHomeWidgetWindowId };

const selectWidgetWindowNames = (
  arrangement: GoHomeArrangement
): GoHomeWidgetWindowName[] =>
  arrangement.widgetWindows.map((window) => ({
    id: homeWidgetWindowId(window),
    name: window.name,
    identifier: window.identifier,
    ...(window.title ? { title: window.title } : {}),
  }));
const widgetWindowNamesKey = (names: GoHomeWidgetWindowName[]) =>
  JSON.stringify(names);

/**
 * Which widget windows the account has, kept in sync: the same list while
 * only their sizes change.
 */
export const useGoHomeWidgetWindowNames = (
  address: string | null | undefined
): GoHomeWidgetWindowName[] =>
  useGoHomeArrangementPart(
    address,
    selectWidgetWindowNames,
    widgetWindowNamesKey
  );
