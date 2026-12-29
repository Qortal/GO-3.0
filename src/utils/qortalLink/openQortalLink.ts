import { getDefaultStore } from 'jotai';
import { availableQappsAtom } from '../../atoms/appsAtoms';
import { userInfoAtom } from '../../atoms/global';
import { appLockedAtom } from '../../atoms/presence';
import { openAppPage } from '../../components/Apps/AppPage/appPageLink';
import { executeEvent } from '../events';
import { openHttpUrlExternally } from '../openExternalHttp';
import { findNameDestination } from '../nameDestination';
import { openQortalUseGroupLink } from '../openQortalUseGroupLink';
import {
  isNameOnlyLink,
  parseQortalLink,
  type QortalLink,
  type QortalResource,
} from './parseQortalLink';

/**
 * Opening qortal:// links: one opener for every place in GO that opens them,
 * so each kind of link works the same from all of them, and a new kind is
 * added here once.
 *
 * Nothing a link opens acts by itself. A Q-App or website, or an app's page,
 * only shows; a group's link opens the group for its members, and for anyone
 * else a window that asks before joining and shows the fee. A group's link a
 * Q-App opens (OPEN_NEW_TAB, `fromApp`) only opens that window, for members
 * too, and never one in place of a window that is open. Keep it so for any
 * kind added here.
 */

export type OpenQortalLinkOptions = {
  /** How a Q-App or website opens from here; by default in a tab of its own. */
  openResource?: (resource: QortalResource) => void;
  /** How an app's page opens from here; by default in the apps view. */
  openPage?: (page: { service: string; name: string }) => void;
  /** An app that is open already shows the link's page in its tab. */
  navigateIfAlreadyOpen?: boolean;
  /**
   * Opened at a Q-App's or a Home widget's request (OPEN_NEW_TAB), not by the
   * user: a group's link then only opens the group's join window.
   */
  fromApp?: boolean;
};

/** A Q-App or website in a tab of its own, as GO opens one from a link. */
export const openResourceInTab = (
  resource: QortalResource,
  navigateIfAlreadyOpen = false
) => {
  const { service, name, identifier, path } = resource;
  executeEvent('addTab', {
    data: {
      service,
      name,
      identifier,
      path,
      ...(navigateIfAlreadyOpen ? { navigateIfAlreadyOpen: true } : {}),
    },
  });
  executeEvent('open-apps-mode', {});
};

/** Links being looked up: clicked again meanwhile, one opens only once. */
const lookingUp = new Set<string>();

/**
 * What `read` from `link` stands for when the link has only a name: the app
 * of that name, or else its website, as when the name is typed in a search.
 * With neither, or no answer from the node, it stays the website it was read
 * as, whose page says that it is not there. Any other link stays as it is.
 * Null when nothing may come of it any more: it was clicked twice, or GO was
 * locked or signed in to another account while the node was asked.
 */
export async function resolveNameOnlyLink<
  T extends { service: string; name: string },
>(link: string, read: T): Promise<T | null> {
  if (!isNameOnlyLink(link)) return read;
  if (lookingUp.has(link)) return null;
  const store = getDefaultStore();
  const wasLocked = store.get(appLockedAtom);
  const address = store.get(userInfoAtom)?.address;
  lookingUp.add(link);
  try {
    const library = store.get(availableQappsAtom);
    const found = await findNameDestination(read.name, library);
    if (!wasLocked && store.get(appLockedAtom)) return null;
    // A link opened with the login itself is there before the address is.
    if (address && store.get(userInfoAtom)?.address !== address) return null;
    if (found.kind !== 'published') return read;
    return { ...read, service: found.app.service, name: found.app.name };
  } finally {
    lookingUp.delete(link);
  }
}

/**
 * Opens a qortal:// link of any kind: a Q-App or website, an app's page, or
 * a group's link (join, calendar event). Resolves false when the text is no
 * qortal:// link GO opens, or when a group's link couldn't open.
 */
export async function openQortalLink(
  input: string | QortalLink | null | undefined,
  options: OpenQortalLinkOptions = {}
): Promise<boolean> {
  // A link read before is read again from its text, so only what the parser
  // reads opens, whatever else was passed in (a Q-App's request, a node's
  // notification).
  const link = parseQortalLink(typeof input === 'string' ? input : input?.link);
  if (!link) return false;

  if (link.kind === 'page') {
    (options.openPage ?? openAppPage)({
      service: link.service,
      name: link.name,
    });
    return true;
  }

  if (link.kind === 'group') {
    try {
      if (options.fromApp) {
        return await openQortalUseGroupLink(link.link, { fromApp: true });
      }
      return await openQortalUseGroupLink(link.link);
    } catch (error) {
      console.error('Could not open the group link', error);
      return false;
    }
  }

  // Only a link with nothing but a name has something to wait for.
  const resource = isNameOnlyLink(link.link)
    ? await resolveNameOnlyLink(link.link, link)
    : link;
  if (!resource) return true;
  if (options.openResource) options.openResource(resource);
  else openResourceInTab(resource, options.navigateIfAlreadyOpen);
  return true;
}

/**
 * A link in a text, such as an app page's About or its publisher's links:
 * qortal:// links open in GO, web links in the browser.
 */
export async function openTextLink(
  href: string,
  options: OpenQortalLinkOptions = {}
): Promise<void> {
  if (await openQortalLink(href, options)) return;
  if (/^https?:\/\//i.test(href)) openHttpUrlExternally(href);
}
