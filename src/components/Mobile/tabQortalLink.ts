import { QORTAL_PROTOCOL } from '../../constants/constants';
import { buildQortalResourceLink } from '../../utils/qortalLink';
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
export function liveTabQortalUrl(
  tab: OpenTab,
  currentLink?: string
): string {
  const live = typeof currentLink === 'string' ? currentLink.trim() : '';
  return live || buildTabQortalUrl(tab);
}
