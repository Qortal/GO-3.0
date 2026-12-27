import { parseQortalLink } from './qortalLink/parseQortalLink';

/**
 * The website that shows Q-Apps and websites from QDN in any browser, for
 * people without GO or the desktop Hub: https://qortal.name/APP/Q-Tube/…
 */
export const WEB_GATEWAY_HOST = 'qortal.name';

/** What the gateway shows as a page of its own. */
const SHOWN_SERVICES = new Set(['APP', 'WEBSITE']);

/**
 * A qortal:// link as an ordinary web link, or null for one the gateway has
 * no page for: a private app, a group's link, a GO page of its own.
 *
 * The gateway reads a resource's identifier from the address, after the name
 * (Core's GatewayResource), not from the query.
 */
export function webLinkOf(link: string | null | undefined): string | null {
  const parsed = parseQortalLink(link);
  if (parsed?.kind !== 'resource' || !SHOWN_SERVICES.has(parsed.service)) {
    return null;
  }
  const { service, name, identifier } = parsed;
  const base = [service, name, ...(identifier ? [identifier] : [])]
    .map(encodeURIComponent)
    .join('/');
  const path = parsed.path.replace(/^\/+/, '');
  const joint = !path || /^[?#]/.test(path) ? '' : '/';
  try {
    // It escapes what a web address can't hold (spaces, other alphabets) and
    // leaves alone what is escaped already.
    return new URL(`https://${WEB_GATEWAY_HOST}/${base}${joint}${path}`).href;
  } catch {
    return null;
  }
}
