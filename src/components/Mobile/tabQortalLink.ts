import { QORTAL_PROTOCOL } from '../../constants/constants';
import { buildQortalResourceLink } from '../../utils/qortalLink';
import { parseQortalLink } from '../../utils/qortalLink/parseQortalLink';
import { getTabAppIdentity } from './privateAppTabIdentity';
import type { OpenTab } from './useOpenTabs';

/**
 * A tab's address, spelled as its live address is (buildQortalResourceLink),
 * so the top bar, the tab's details and its preview card show and copy one
 * link for it.
 */
export function buildTabQortalUrl(tab: OpenTab): string {
  if (tab.internal) return `${QORTAL_PROTOCOL}${tab.internal}`;
  const { service, name, identifier, path } = getTabAppIdentity(tab);
  return buildQortalResourceLink({
    service,
    name,
    path: path ? String(path) : '',
    identifier,
  });
}

/** Prefer the live QDN_RESOURCE_DISPLAYED path Hub already stores on the tab. */
export function liveTabQortalUrl(tab: OpenTab, currentLink?: string): string {
  const live = typeof currentLink === 'string' ? currentLink.trim() : '';
  return live || buildTabQortalUrl(tab);
}

/**
 * The page a tab shows, from its live address: the part after the app
 * (`post/abc`), or '' at its start page. Tells two tabs of one app apart.
 */
export function openTabPage(tab: OpenTab, currentLink?: string): string {
  const { service, name } = getTabAppIdentity(tab);
  const link = parseQortalLink(liveTabQortalUrl(tab, currentLink));
  if (
    link?.kind !== 'resource' ||
    link.service.toLowerCase() !== service.toLowerCase() ||
    link.name.toLowerCase() !== name.toLowerCase()
  ) {
    return '';
  }
  // The reader writes a query's spaces as "+".
  const queryAt = link.path.indexOf('?');
  const page = (
    queryAt === -1
      ? link.path
      : link.path.slice(0, queryAt) +
        link.path.slice(queryAt).replace(/\+/g, ' ')
  ).replace(/^[/?#]+|\/+$/g, '');
  try {
    return decodeURIComponent(page);
  } catch {
    return page;
  }
}
