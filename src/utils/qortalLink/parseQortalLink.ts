import { QORTAL_PROTOCOL } from '../../constants/constants';
import { parseAppPageLink } from '../../components/Apps/AppPage/appPageLink';
import { parseQortalUseGroupLink } from '../qortalGroupLinks';
import {
  decodeQappName,
  isSafeQappName,
  isSafeQappPath,
  isSafeQappService,
} from '../qappPath';

/**
 * Reading qortal:// links: one parser for every place in GO that opens them
 * (chat, the top bar and its search, Qortino, a Q-App's OPEN_NEW_TAB,
 * notifications and links from other apps), so a link opens the same way from
 * all of them. `openQortalLink.ts` opens what this reads.
 */

// The protocol is read in any case: QORTAL://APP/Q-Tube works too.
const QORTAL_LINK_PATTERN = /^qortal:\/\//i;

/** "Name?x=1" → ["Name", "?x=1"], "Name#x" → ["Name", "#x"]. */
const splitNameSuffix = (value: string): [string, string] => {
  const cut = value.search(/[?#]/);
  return cut === -1 ? [value, ''] : [value.slice(0, cut), value.slice(cut)];
};

/** What older links put after the whole page: "#top&identifier=v1". */
const OLDER_IDENTIFIER = /&identifier=([^&#?]+)$/;

/**
 * A link's address, its query and its fragment: "APP/X/page?q=1#top" →
 * ["APP/X/page", "q=1", "#top"]. The query ends at a "#" after it, so
 * "?identifier=x#/route" names the resource x and opens its route. A "#"
 * before any "?" stays in the address with what follows it, and the "?" part
 * is read as the query: GO writes a hash route's identifier after the route
 * ("#/route?identifier=x", buildQortalResourceLink).
 *
 * Links GO 0.0.21 and Hub 3.1 wrote for a page with a query and a fragment
 * have the identifier after the fragment ("page?q=1#top&identifier=v1"). A
 * fragment with no query of its own ends in one only that way, so it is read
 * as the link's when the query names none.
 */
const splitQuery = (value: string): [string, string, string] => {
  const queryAt = value.indexOf('?');
  if (queryAt === -1) return [value, '', ''];
  const hashAt = value.indexOf('#');
  if (hashAt === -1 || hashAt < queryAt) {
    return [value.slice(0, queryAt), value.slice(queryAt + 1), ''];
  }
  const query = value.slice(queryAt + 1, hashAt);
  const fragment = value.slice(hashAt);
  const older = OLDER_IDENTIFIER.exec(fragment);
  if (
    older &&
    !fragment.includes('?') &&
    !new URLSearchParams(query).has('identifier')
  ) {
    return [
      value.slice(0, queryAt),
      `${query}&identifier=${older[1]}`,
      fragment.slice(0, older.index),
    ];
  }
  return [value.slice(0, queryAt), query, fragment];
};

/**
 * A Q-App's or website's link, read: GO's own reader (audit GO-21), which
 * refuses a name or path that could leave /render/<SERVICE>/<name>/.
 */
export const extractComponents = (url: string) => {
  if (!url || !url.startsWith(QORTAL_PROTOCOL)) {
    return null;
  }

  // Skip links starting with "qortal://use-"
  if (url.startsWith(QORTAL_PROTOCOL + 'use-')) {
    return null;
  }

  // Remove protocol prefix
  url = url.replace(/^qortal:\/\/?/i, '').trim();

  // If nothing meaningful left (e.g., "qortal://", "qortal:////"), return null
  if (!/[^/]/.test(url)) return null;

  // Case 1: url contains a slash -> already service-based
  if (url.includes('/')) {
    // Identifier is part of QDN resource identity when present. Keep older
    // links without identifier working, and route future reopen flows here.
    const [basePart, queryString, queryFragment] = splitQuery(url);
    const parts = basePart.split('/');
    const service = parts[0].toUpperCase();
    parts.shift();
    const [name, fragment] = splitNameSuffix(parts[0] ?? '');
    parts.shift();

    const params = new URLSearchParams(queryString);
    const identifier = params.get('identifier') || undefined;
    if (identifier) {
      params.delete('identifier');
    }

    const remainingQuery = params.toString();
    // "qortal://APP/Q-Blog#/post/x": everything after the "#" is the fragment.
    const basePath = fragment
      ? [fragment, ...parts].join('/')
      : parts.join('/');
    const path = `${basePath}${remainingQuery ? `?${remainingQuery}` : ''}${queryFragment}`;

    // GO-21: a name or path that could leave /render/<SERVICE>/<name>/
    // ("..", "%2e%2e", "\", "..;") would open another app under this name.
    if (
      !isSafeQappService(service) ||
      !isSafeQappName(name) ||
      !isSafeQappPath(basePath)
    ) {
      return null;
    }

    return { service, name: decodeQappName(name), identifier, path };
  }

  // Case 2: url is just a username -> default to WEBSITE. A "?query" or
  // "#fragment" after it stays with the site, as the browser always read it.
  const [name, suffix] = splitNameSuffix(url);
  if (!isSafeQappName(name)) return null;
  return {
    service: 'WEBSITE',
    name: decodeQappName(name),
    identifier: undefined,
    path: suffix,
  };
};

/**
 * A link with only a name, "qortal://torq": it does not say whether the
 * name's app or its website is meant. The reader above gives the website;
 * resolveNameOnlyLink (openQortalLink.ts) finds which one it is.
 */
export const isNameOnlyLink = (link: string): boolean => {
  const text = link.trim();
  return (
    QORTAL_LINK_PATTERN.test(text) &&
    !text.replace(QORTAL_LINK_PATTERN, '').includes('/')
  );
};

/** A Q-App, website or other resource a link opens in a tab. */
export type QortalResource = {
  service: string;
  name: string;
  identifier?: string;
  path: string;
};

/** A qortal:// link, read: what it opens. */
export type QortalLink =
  | ({ kind: 'resource'; link: string } & QortalResource)
  /** An app's or website's page in the library: qortal://use-app-page/… */
  | { kind: 'page'; link: string; service: string; name: string }
  /** A group's link, to join it or to an event of its calendar. */
  | { kind: 'group'; link: string };

/**
 * What a qortal:// link opens, or null for anything else (search words, web
 * links, embeds). The protocol may be in any letter case.
 */
export const parseQortalLink = (
  input: string | null | undefined
): QortalLink | null => {
  // Only text is read: a list or an object is no link.
  const text = typeof input === 'string' ? input.trim() : '';
  if (!QORTAL_LINK_PATTERN.test(text)) return null;
  const link = QORTAL_PROTOCOL + text.replace(QORTAL_LINK_PATTERN, '');

  const page = parseAppPageLink(link);
  if (page) return { kind: 'page', link, ...page };
  if (parseQortalUseGroupLink(link)) return { kind: 'group', link };

  const parts = extractComponents(link);
  if (!parts?.service || !parts?.name) return null;
  return {
    kind: 'resource',
    link,
    service: parts.service,
    name: parts.name,
    identifier: parts.identifier,
    path: parts.path,
  };
};
