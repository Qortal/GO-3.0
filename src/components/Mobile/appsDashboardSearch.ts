import { parseQortalLink } from '../../utils/qortalLink/parseQortalLink';
import { openQortalLink } from '../../utils/qortalLink/openQortalLink';
import { QORTAL_PROTOCOL } from '../../constants/constants';
import { officialAppList } from '../Apps/config/officialApps';
import { executeEvent } from '../../utils/events';
import {
  findListedApp,
  isChainId,
  nameTyped,
} from '../../utils/nameDestination';
import { gatewayHttpsToQortalLink } from '../../utils/paymentLink';
import {
  getAppOpenCountKey,
  sortAppsByOpenCount,
  type AppOpenCounts,
} from './mobileAppOpenCounts';
import { getOpenTabKey } from './mobileTabOrganization';
import { getTabAppIdentity, isPrivateAppTab } from './privateAppTabIdentity';
import {
  canOpenTabAgain,
  launchAppWindow,
  openOrSelectTab,
  type OpenTab,
} from './useOpenTabs';

export const MOBILE_APPS_SEARCH_PLACEHOLDER = 'qortal://';

const MAX_SUGGESTIONS = 8;
const MAX_DEFAULT_APPS = 16;
/** Open tab rows shown at most. */
const MAX_TAB_SUGGESTIONS = 5;
/** Pinned app and bookmark rows shown at most, together. */
const MAX_SAVED_SUGGESTIONS = 3;
/** scoreAppSearchMatch: the name or title typed in full. */
const EXACT_SCORE = 900;

export function normalizeQortalInput(value: string) {
  const trimmed = (value || '').trim();
  if (!trimmed) return '';
  if (/^qortal:\/\//i.test(trimmed)) return trimmed;
  // A web link of a Qortal gateway, as GO's own "Web link" writes them.
  return gatewayHttpsToQortalLink(trimmed) ?? `${QORTAL_PROTOCOL}${trimmed}`;
}

/** Any qortal:// link GO opens: an app or website, an app's page, a group. */
export function canOpenQueryAsQortalLink(query: string) {
  const normalized = normalizeQortalInput(query);
  if (!normalized) return false;
  return !!parseQortalLink(normalized);
}

/** True when the query is a bare name (no service/path), e.g. "QWB". */
export function isBareQortalNameQuery(query: string): boolean {
  const trimmed = (query || '').trim();
  if (!trimmed) return false;
  if (/^qortal:\/\//i.test(trimmed)) {
    const rest = trimmed.replace(/^qortal:\/\//i, '').trim();
    return Boolean(rest) && !rest.includes('/');
  }
  return !trimmed.includes('/');
}

/**
 * How an address begins: a link with its "qortal://" or without ("APP/Torq"),
 * or a web address. "and/or" is none: a name can have a "/" in it.
 */
const ADDRESS_START =
  /^(?:(?:app|website|use-[a-z-]+)\/|[a-z][a-z0-9+.-]*:\/\/)/i;

/**
 * The name typed on its own ("torq", "qortal://torq"), or null: such a name
 * may stand for an app, a website or an account (findNameDestination). Text
 * without "qortal://" is the name as it stands, with any sign in it.
 */
export function typedNameOf(query: string): string | null {
  const typed = (query || '').trim();
  if (isChainId(typed)) return typed;
  if (/^qortal:\/\//i.test(typed)) {
    if (!isBareQortalNameQuery(typed)) return null;
    const link = parseQortalLink(typed);
    if (link?.kind !== 'resource' || link.path) return null;
    return isChainId(link.name) ? link.name : nameTyped(link.name);
  }
  return ADDRESS_START.test(typed) ? null : nameTyped(typed);
}

/** Whether a link was typed, not words too few or too many for a name ("to"). */
function isTypedLink(query: string): boolean {
  if (!ADDRESS_START.test(query.trim())) return false;
  const link = parseQortalLink(normalizeQortalInput(query));
  if (!link || !isBareQortalNameQuery(query)) return Boolean(link);
  return link.kind === 'resource' && Boolean(link.path);
}

/**
 * `text` split around the first place `query` appears in it (any case), for
 * drawing the matched letters differently. No match: all of it in `before`.
 */
export function splitFirstMatch(
  text: string,
  query: string
): { before: string; match: string; after: string } {
  const needle = (query || '').trim().toLowerCase();
  const at = needle ? text.toLowerCase().indexOf(needle) : -1;
  if (at < 0) return { before: text, match: '', after: '' };
  return {
    before: text.slice(0, at),
    match: text.slice(at, at + needle.length),
    after: text.slice(at + needle.length),
  };
}

/** An open tab, or a pinned app or bookmark, with the name GO shows for it. */
export type NamedTab = { tab: OpenTab; title: string };

export type AppsSearchSuggestion =
  | { type: 'link'; label: string }
  /** All of the library's apps and websites with these words. */
  | { type: 'library'; query: string }
  /** A name typed on its own: its app, website or page in the Explorer. */
  | { type: 'name'; name: string }
  /** `openTab`: the app is open, and the row goes to that tab. */
  | { type: 'app'; app: any; openTab?: OpenTab }
  | { type: 'tab'; tab: OpenTab; title: string }
  | { type: 'saved'; tab: OpenTab; title: string; openTab?: OpenTab };

/** What the search finds besides the library's apps and websites. */
export type AppsSearchSources = {
  tabs?: readonly NamedTab[];
  /** The pinned apps and bookmarks, as saved tabs (goLauncherOps). */
  saved?: readonly NamedTab[];
  /** The tab on screen: there is nothing to switch to. */
  onScreenTabId?: string;
};

function metadataTags(app: any): string[] {
  const tags = app?.metadata?.tags;
  if (!Array.isArray(tags)) return [];
  return tags
    .filter((tag): tag is string => typeof tag === 'string')
    .map((tag) => tag.toLowerCase());
}

/** Initials of title words — "Qortal Web Builder" → "qwb". */
export function titleAcronym(title: string): string {
  return (title || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((word) => word[0])
    .join('');
}

/**
 * Higher score = better match. 0 means no match.
 * Exact name beats title/tag/acronym hits so "QWB" surfaces the QWB app
 * ahead of looser description matches.
 */
export function scoreAppSearchMatch(app: any, query: string): number {
  const q = (query || '').trim().toLowerCase();
  if (!q) return 0;

  const name = String(app?.name ?? '').toLowerCase();
  const title = String(app?.metadata?.title ?? '').toLowerCase();
  const desc = String(app?.metadata?.description ?? '').toLowerCase();
  const tags = metadataTags(app);
  const acronym = titleAcronym(title);

  if (name === q) return 1000;
  if (title === q) return 900;
  if (tags.some((tag) => tag === q)) return 850;
  if (acronym === q) return 800;
  if (name.startsWith(q)) return 700;
  if (title.startsWith(q)) return 650;
  if (name.includes(q)) return 500;
  if (title.includes(q)) return 450;
  if (tags.some((tag) => tag.includes(q))) return 400;
  if (acronym.includes(q) && q.length >= 2) return 350;
  if (desc.includes(q)) return 200;
  return 0;
}

export function appMatchesSearchQuery(app: any, query: string): boolean {
  return scoreAppSearchMatch(app, query) > 0;
}

const isApp = (app: any): boolean =>
  String(app?.service ?? '').toUpperCase() === 'APP';

function sortMatchedApps(
  apps: any[],
  query: string,
  openCounts: AppOpenCounts
): any[] {
  return [...apps].sort((left, right) => {
    const scoreDiff =
      scoreAppSearchMatch(right, query) - scoreAppSearchMatch(left, query);
    if (scoreDiff !== 0) return scoreDiff;
    // A name's app comes before its website.
    if (
      String(left?.name ?? '').toLowerCase() ===
      String(right?.name ?? '').toLowerCase()
    ) {
      const appDiff = Number(isApp(right)) - Number(isApp(left));
      if (appDiff !== 0) return appDiff;
    }
    const countDiff =
      (openCounts[getAppOpenCountKey(right)] || 0) -
      (openCounts[getAppOpenCountKey(left)] || 0);
    if (countDiff !== 0) return countDiff;
    const titleLeft = String(left?.metadata?.title || left?.name || '');
    const titleRight = String(right?.metadata?.title || right?.name || '');
    return titleLeft.localeCompare(titleRight);
  });
}

/** How well any of `texts` matches, as an app's name or title does. */
function scoreTexts(texts: unknown[], query: string): number {
  return texts.reduce<number>((best, text) => {
    const value = typeof text === 'string' ? text.trim() : '';
    if (!value) return best;
    return Math.max(
      best,
      scoreAppSearchMatch({ name: value, metadata: { title: value } }, query)
    );
  }, 0);
}

/** The matching ones, best first; equal matches keep their order. */
function rankNamedTabs(
  items: readonly NamedTab[],
  query: string,
  textsOf: (item: NamedTab) => unknown[]
): (NamedTab & { score: number })[] {
  return items
    .map((item, order) => ({
      item,
      order,
      score: scoreTexts(textsOf(item), query),
    }))
    .filter(({ score }) => score > 0)
    .sort((left, right) => right.score - left.score || left.order - right.order)
    .map(({ item, score }) => ({ ...item, score }));
}

/**
 * The key of the app an open tab shows; null for one from Dev Mode: the
 * published app of its name is another.
 */
const tabAppKey = (tab: OpenTab): string | null =>
  tab.internal || isPrivateAppTab(tab) || canOpenTabAgain(tab)
    ? getOpenTabKey(tab)
    : null;

/** The app a row stands for; null for a page in one, or the typed link. */
const rowAppKey = (item: AppsSearchSuggestion): string | null => {
  if (item.type === 'app') return getAppOpenCountKey(item.app);
  if (item.type === 'tab') return tabAppKey(item.tab);
  if (item.type === 'saved' && !item.tab.path) return getOpenTabKey(item.tab);
  return null;
};

/**
 * What the search shows for `query`. The first row is the one Enter opens: a
 * name typed on its own has its app there, or else its website, wherever they
 * were in the list, and a name with neither here has the row that looks it up
 * (findNameDestination); a link has its own row. The rest is best first, as
 * the desktop Hub's search bar groups it: the open tabs, the pinned apps and
 * bookmarks, then the library's apps and websites. An app shows once, in the
 * first group that has it; one with its title typed in full comes before tabs
 * and pins that only hold the word. The last row searches the library for all
 * there is. With nothing typed: the official apps, most opened first.
 */
export function buildAppsSearchSuggestions(
  query: string,
  availableQapps: any[],
  openAsLinkLabel: string,
  openCounts: AppOpenCounts = {},
  { tabs = [], saved = [], onScreenTabId }: AppsSearchSources = {}
): AppsSearchSuggestion[] {
  // The tab on screen is none to go to: its app opens once more instead.
  const others = tabs.filter(
    ({ tab }) => !onScreenTabId || tab.tabId !== onScreenTabId
  );
  const onScreen = tabs.find(
    ({ tab }) => onScreenTabId && tab.tabId === onScreenTabId
  );
  const openByKey = new Map<string, OpenTab>();
  for (const { tab } of others) {
    const key = tabAppKey(tab);
    if (key && !openByKey.has(key)) openByKey.set(key, tab);
  }
  const appRow = (app: any): AppsSearchSuggestion => {
    const openTab = openByKey.get(getAppOpenCountKey(app));
    return openTab ? { type: 'app', app, openTab } : { type: 'app', app };
  };

  // "qortal://torq" finds what "torq" does.
  const typedName = typedNameOf(query);
  const q = (typedName ?? query ?? '').trim().toLowerCase();
  if (!q) {
    return sortAppsByOpenCount(
      availableQapps.filter((app) =>
        officialAppList.includes((app?.name ?? '').toLowerCase())
      ),
      openCounts
    )
      .slice(0, MAX_DEFAULT_APPS)
      .map(appRow);
  }

  const list: AppsSearchSuggestion[] = [];
  /** The apps listed already. */
  const shown = new Set<string>();

  /** The best match among the tabs, pinned apps and bookmarks. */
  let ownScore = 0;

  rankNamedTabs(others, q, ({ tab, title }) => [
    title,
    getTabAppIdentity(tab).name,
    (tab.metadata as { title?: unknown } | undefined)?.title,
  ])
    .slice(0, MAX_TAB_SUGGESTIONS)
    .forEach(({ tab, title, score }) => {
      ownScore = Math.max(ownScore, score);
      const key = tabAppKey(tab);
      if (key) shown.add(key);
      list.push({ type: 'tab', tab, title });
    });

  const matchedApps = sortMatchedApps(
    availableQapps.filter((app) => appMatchesSearchQuery(app, q)),
    q,
    openCounts
  );
  // Pinned, its tile would only take the page on screen back to its start;
  // the library's row opens it beside that.
  const onScreenKey = onScreen ? getOpenTabKey(onScreen.tab) : null;
  const libraryHasOnScreen =
    onScreenKey !== null &&
    matchedApps.some((app) => getAppOpenCountKey(app) === onScreenKey);

  let savedRows = 0;
  for (const { tab, title, score } of rankNamedTabs(saved, q, (item) => [
    item.title,
    getTabAppIdentity(item.tab).name,
  ])) {
    if (savedRows >= MAX_SAVED_SUGGESTIONS) break;
    // A bookmark of a page inside an app is not the app itself.
    const key = tab.path ? null : getOpenTabKey(tab);
    if (key && shown.has(key)) continue;
    if (key && key === onScreenKey && libraryHasOnScreen) continue;
    ownScore = Math.max(ownScore, score);
    if (key) shown.add(key);
    const openTab = key ? openByKey.get(key) : undefined;
    list.push(
      openTab
        ? { type: 'saved', tab, title, openTab }
        : { type: 'saved', tab, title }
    );
    savedRows += 1;
  }

  const own = typedName ? findListedApp(typedName, availableQapps) : undefined;
  const isLink = !typedName && isTypedLink(query);
  const appSlots = MAX_SUGGESTIONS - (isLink || (typedName && !own) ? 1 : 0);
  const appRows = matchedApps
    .filter((app) => !shown.has(getAppOpenCountKey(app)))
    .slice(0, appSlots);
  const bestScore = appRows[0] ? scoreAppSearchMatch(appRows[0], q) : 0;
  if (bestScore >= EXACT_SCORE && bestScore > ownScore) {
    list.unshift(appRow(appRows.shift()));
  }
  appRows.forEach((app) => list.push(appRow(app)));

  if (typedName) {
    const rowOf = (service: 'APP' | 'WEBSITE') => {
      const key = `${service}|${typedName}`.toLowerCase();
      return list.findIndex((item) => rowAppKey(item)?.toLowerCase() === key);
    };
    let at = rowOf('APP');
    // Only the library knows that there is no app.
    if (at < 0 && own && !isApp(own)) at = rowOf('WEBSITE');
    const [first] = at < 0 ? [] : list.splice(at, 1);
    list.unshift(first ?? { type: 'name', name: typedName });
  } else if (isLink) {
    list.unshift({ type: 'link', label: openAsLinkLabel });
  }
  list.push({ type: 'library', query: typedName ?? query.trim() });
  return list;
}

export function openAppsSearchApp(app: any) {
  executeEvent('recordAppOpen', { data: app });
  executeEvent('addTab', { data: app });
  executeEvent('open-apps-mode', {});
}

/** The open tab of a published app or website, other than the one on screen. */
export function findOpenTabOf(
  app: { service: string; name: string },
  tabs: readonly OpenTab[],
  onScreenTabId?: string
): OpenTab | undefined {
  const key = `${app.service}|${app.name}`.toLowerCase();
  return tabs.find(
    (tab) =>
      (!onScreenTabId || tab.tabId !== onScreenTabId) &&
      canOpenTabAgain(tab) &&
      getOpenTabKey(tab).toLowerCase() === key
  );
}

/** Goes to an open tab, or opens a pinned app or bookmark. */
export function openAppsSearchTab(tab: OpenTab) {
  openOrSelectTab(tab);
  executeEvent('open-apps-mode', {});
}

/** Opens the app of an open tab once more, beside it. */
export function openAppsSearchTabAgain(tab: OpenTab) {
  launchAppWindow(tab);
  executeEvent('open-apps-mode', {});
}

/** All of the library's apps and websites with these words, in the library. */
export function openLibrarySearch(query: string) {
  executeEvent('openAppsLibrarySearch', { data: { query } });
  executeEvent('open-apps-mode', {});
}

/** Opens what was typed as the link it is, of any kind (openQortalLink.ts). */
export function openAppsSearchLink(query: string): boolean {
  const link = parseQortalLink(normalizeQortalInput(query));
  if (!link) return false;
  void openQortalLink(link);
  return true;
}
