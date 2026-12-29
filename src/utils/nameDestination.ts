import { findOwnDefaultResource } from '../components/Apps/appPublishPrefill';
import { namesOwnResources } from '../components/Apps/libraryResources';
import { isValidQortalAddress } from '../encryption/addressKeyCheck';
import { isAtAddress, isSignature } from '../lib/explorer/addresses';
import {
  ACCOUNT_NAME_MAX_BYTES,
  CHAIN_NAME_MIN_BYTES,
  cleanChainName,
} from './chainNames';
import { getBaseApiReact } from './globalApi';
import { utf8ByteLength } from './qdnMetadataLimits';

type Service = 'APP' | 'WEBSITE';

/** A name's own app or website; from the library with all it knows of it. */
export type PublishedApp = { service: Service; name: string };

/** Where a name leads. */
export type NameDestination =
  /** What it has published: its app, or else its website. */
  | { kind: 'published'; app: PublishedApp }
  /** Registered, with neither: the name's page in the Explorer. */
  | { kind: 'explorer'; name: string }
  /** Nobody has the name, as far as the node knows the chain. */
  | { kind: 'free'; isNodeBehind: boolean }
  /** The node gave no answer. */
  | { kind: 'failed' };

/** How long the node has to answer, all in all. */
export const NAME_LOOKUP_LIMIT_MS = 3_000;
/** A node whose newest block is this old lags behind the chain. */
const NODE_BEHIND_MS = 5 * 60_000;
/** Core's error number for a name nobody has. */
const NAME_UNKNOWN = 401;
/** Lists of their own under /names/, but only in small letters. */
const NAME_ROUTES = new Set(['search', 'forsale']);

const isSameName = (left: unknown, right: string): boolean =>
  String(left ?? '').toLowerCase() === right.toLowerCase();

/**
 * An address or a transaction: the Explorer's own, never a name. A few names
 * only look like an address; its checksum tells them apart.
 */
export const isChainId = (text: string): boolean =>
  isValidQortalAddress(text) || isAtAddress(text) || isSignature(text);

/** `text` as Core writes a name, or null for what no name can be. */
export function nameTyped(text: string): string | null {
  const name = cleanChainName(text);
  const bytes = utf8ByteLength(name);
  return bytes >= CHAIN_NAME_MIN_BYTES && bytes <= ACCOUNT_NAME_MAX_BYTES
    ? name
    : null;
}

/** The name's app in the library, or else its website there. */
export function findListedApp<T extends { service?: unknown; name?: unknown }>(
  name: string,
  library: readonly T[]
): T | undefined {
  const listed = (service: Service) =>
    library.find(
      (app) =>
        String(app?.service ?? '').toUpperCase() === service &&
        isSameName(app?.name, name)
    );
  return listed('APP') ?? listed('WEBSITE');
}

/** The name's own app or website as the node knows it; null for none. */
async function readPublished(
  service: Service,
  name: string,
  signal: AbortSignal
): Promise<PublishedApp | null> {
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
  const answer = await response.json();
  if (!Array.isArray(answer)) throw new Error('The node answered no list');
  const found = findOwnDefaultResource(
    namesOwnResources(answer),
    service,
    name
  );
  return found ? { ...found, service, name: String(found.name) } : null;
}

/**
 * The name as its owner wrote it; null when nobody has it. Core takes names
 * that look alike for one ("t0rq" and "Torq"), as only one of them can be
 * registered: the answer can be another spelling than the one asked for.
 */
async function readRegistered(
  name: string,
  signal: AbortSignal
): Promise<string | null> {
  const asked = NAME_ROUTES.has(name.toLowerCase()) ? name.toUpperCase() : name;
  const response = await fetch(
    `${getBaseApiReact()}/names/${encodeURIComponent(asked)}`,
    { signal }
  );
  const body = await response.json().catch(() => null);
  if (response.ok && typeof body?.owner === 'string') {
    return typeof body.name === 'string' && body.name ? body.name : name;
  }
  if (response.status === 404 && body?.error === NAME_UNKNOWN) return null;
  throw new Error(`The node answered ${response.status}`);
}

/** Whether the node lags behind the chain: its newest block is an old one. */
async function readNodeBehind(signal: AbortSignal): Promise<boolean> {
  const response = await fetch(`${getBaseApiReact()}/blocks/last`, { signal });
  if (!response.ok) throw new Error(`The node answered ${response.status}`);
  const { timestamp } = await response.json();
  return Date.now() - Number(timestamp) >= NODE_BEHIND_MS;
}

type Read = <A>(from: (signal: AbortSignal) => Promise<A>) => Promise<A>;

async function askNode(
  name: string,
  library: readonly any[],
  read: Read,
  isTaken = false
): Promise<NameDestination> {
  // All three at once, but only waited for as far as it takes.
  const app = read((signal) => readPublished('APP', name, signal));
  const website = read((signal) => readPublished('WEBSITE', name, signal));
  const registered = isTaken
    ? Promise.resolve(name)
    : read((signal) => readRegistered(name, signal));
  try {
    // Without an answer about the app, the website may be the wrong one.
    const published = (await app) ?? (await website);
    if (published) return { kind: 'published', app: published };
  } catch (error) {
    // A name nobody has published nothing, whatever that answer was.
    if ((await registered) !== null) throw error;
  }
  const owned = await registered;
  if (owned === null) {
    const isNodeBehind = await read(readNodeBehind).catch(() => false);
    return { kind: 'free', isNodeBehind };
  }
  if (isSameName(owned, name)) return { kind: 'explorer', name: owned };
  // Taken in another spelling: what that name has published.
  const listed = findListedApp(owned, library);
  if (listed) return { kind: 'published', app: listed };
  return askNode(owned, library, read, true);
}

/**
 * What a name opens, wherever it was typed or clicked: its app, also when it
 * has a website too; without an app its website; with neither its page in the
 * Explorer. The library's list is asked first, and the node only for a name
 * that is not in it. "Nobody has it" is only ever the node's own answer.
 */
export async function findNameDestination(
  name: string,
  library: readonly any[],
  signal?: AbortSignal
): Promise<NameDestination> {
  if (isChainId(name)) return { kind: 'explorer', name };
  const own = findListedApp(name, library);
  if (own) return { kind: 'published', app: own };

  // The time is up, or the caller has ended it: every read fails.
  const limit = new AbortController();
  const stop = () => limit.abort();
  signal?.addEventListener('abort', stop);
  const timer = setTimeout(stop, NAME_LOOKUP_LIMIT_MS);
  try {
    return await askNode(name, library, (from) => {
      const reading = from(limit.signal);
      // Not every read is waited for.
      reading.catch(() => undefined);
      return reading;
    });
  } catch {
    return { kind: 'failed' };
  } finally {
    stop();
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}
