import {
  isAtAddress,
  isQortAddress,
  isSignature,
} from '../../../lib/explorer/addresses';
import { executeEvent } from '../../../utils/events';
import { getBaseApiReact } from '../../../utils/globalApi';
import { findOwnDefaultResource } from '../../Apps/appPublishPrefill';
import { openAppsSearchApp } from '../appsDashboardSearch';

/** Where a name typed in the search leads. */
export type NameDestination =
  /** What it has published: its app, or else its website. */
  | { kind: 'published'; app: { service: 'APP' | 'WEBSITE'; name: string } }
  /** Registered, with neither: the name's page in the Explorer. */
  | { kind: 'explorer'; name: string }
  /** Nobody has the name. */
  | { kind: 'free' }
  /** The node gave no answer. */
  | { kind: 'failed' };

const LOOKUP_TIMEOUT_MS = 15_000;
/** Core's error number for a name nobody has. */
const NAME_UNKNOWN = 401;
/** Lists of their own under /names/: the Explorer finds these names. */
const NAME_ROUTES = new Set(['search', 'forsale']);

/** The name's own app or website as the node knows it; null for none. */
async function readPublished(
  service: 'APP' | 'WEBSITE',
  name: string,
  signal: AbortSignal
): Promise<{ service: 'APP' | 'WEBSITE'; name: string } | null> {
  const params = new URLSearchParams({
    service,
    name,
    exactmatchnames: 'true',
    default: 'true',
    includemetadata: 'true',
    mode: 'ALL',
    // Some nodes match the name anywhere in others: checked again below.
    limit: '20',
  });
  const response = await fetch(
    `${getBaseApiReact()}/arbitrary/resources/search?${params}`,
    { signal }
  );
  if (!response.ok) throw new Error(`The node answered ${response.status}`);
  const found = findOwnDefaultResource(await response.json(), service, name);
  return found ? { ...found, service, name: String(found.name) } : null;
}

/** Whether anybody has the name. */
async function readRegistered(
  name: string,
  signal: AbortSignal
): Promise<boolean> {
  if (NAME_ROUTES.has(name.toLowerCase())) return true;
  const response = await fetch(
    `${getBaseApiReact()}/names/${encodeURIComponent(name)}`,
    { signal }
  );
  const body = await response.json().catch(() => null);
  if (response.ok && typeof body?.owner === 'string') return true;
  if (response.status === 404 && body?.error === NAME_UNKNOWN) return false;
  throw new Error(`The node answered ${response.status}`);
}

/**
 * What a name typed in the search opens: its app; without one its website;
 * with nothing published its page in the Explorer. The library's list is
 * asked first and the node only for a name it does not have.
 */
export async function findNameDestination(
  name: string,
  library: any[],
  signal: AbortSignal
): Promise<NameDestination> {
  // An address or a transaction: the Explorer's own, never a name.
  const isChainId = [isQortAddress, isAtAddress, isSignature].some((is) =>
    is(name)
  );
  if (isChainId) {
    return { kind: 'explorer', name };
  }
  const listed = (service: 'APP' | 'WEBSITE') =>
    library.find(
      (app) =>
        app?.service === service &&
        String(app?.name ?? '').toLowerCase() === name.toLowerCase()
    );
  const own = listed('APP') ?? listed('WEBSITE');
  if (own) return { kind: 'published', app: own };

  const limit = new AbortController();
  const stop = () => limit.abort();
  signal.addEventListener('abort', stop);
  if (signal.aborted) stop();
  const timer = setTimeout(stop, LOOKUP_TIMEOUT_MS);
  try {
    const [app, website, registered] = await Promise.allSettled([
      readPublished('APP', name, limit.signal),
      readPublished('WEBSITE', name, limit.signal),
      readRegistered(name, limit.signal),
    ]);
    if (app.status === 'fulfilled' && app.value) {
      return { kind: 'published', app: app.value };
    }
    // Without an answer about the app, the website may be the wrong one.
    if (app.status === 'rejected') return { kind: 'failed' };
    if (website.status === 'fulfilled' && website.value) {
      return { kind: 'published', app: website.value };
    }
    if (website.status === 'rejected' || registered.status === 'rejected') {
      return { kind: 'failed' };
    }
    return registered.value ? { kind: 'explorer', name } : { kind: 'free' };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}

/** Opens it. False for a name nobody has, or no answer: nothing to open. */
export function openNameDestination(destination: NameDestination): boolean {
  if (destination.kind === 'published') {
    openAppsSearchApp(destination.app);
    return true;
  }
  if (destination.kind === 'explorer') {
    executeEvent('openUserLookupDrawer', { addressOrName: destination.name });
    return true;
  }
  return false;
}
