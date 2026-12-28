import { getData, storeData } from '../../utils/chromeStorage';
import type { PublishPrefill } from './appPublishPrefill';

/**
 * What this phone remembers of the last publish of each app and website, per
 * account: when it was and the details that were sent, which fill in the form
 * when the node has none to give. The zip isn't kept, nor where it was. When
 * the store can't be read there is no profile, and publishing works as ever.
 */

export const DEFAULT_IDENTIFIER = 'default';

export type PublishProfileKey = {
  address: string;
  service: string;
  name: string;
  identifier: string;
};

export type PublishProfile = {
  publishedAt?: number;
  metadata?: {
    title: string;
    description: string;
    category: string;
    tags: string[];
  };
  signature?: string;
};

type StoredProfiles = Record<string, PublishProfile>;

/** The oldest go once an account has more. */
const MAX_PROFILES = 50;

const storageKey = (address: string) => `go_publish_profiles_${address}`;

/** A name is the same in any case; no name holds a line break. */
const resourceKey = ({ service, name, identifier }: PublishProfileKey) =>
  [service, name.toLowerCase(), identifier].join('\n');

export const publishProfileKey = (
  address: string | null | undefined,
  service: string | null | undefined,
  name: string | null | undefined,
  identifier?: string | null
): PublishProfileKey | null =>
  address && service && name
    ? { address, service, name, identifier: identifier || DEFAULT_IDENTIFIER }
    : null;

const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** A profile as it should be, or null: the store may hold anything. */
const asProfile = (value: unknown): PublishProfile | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { publishedAt, metadata, signature } = value as PublishProfile;
  return {
    ...(Number.isFinite(publishedAt) ? { publishedAt } : {}),
    ...(metadata && typeof metadata === 'object'
      ? {
          metadata: {
            title: text(metadata.title),
            description: text(metadata.description),
            category: text(metadata.category),
            tags: Array.isArray(metadata.tags)
              ? metadata.tags.filter((tag) => typeof tag === 'string')
              : [],
          },
        }
      : {}),
    ...(text(signature) ? { signature } : {}),
  };
};

const readProfiles = async (address: string): Promise<StoredProfiles> => {
  const stored = await getData<StoredProfiles>(storageKey(address));
  return stored && typeof stored === 'object' && !Array.isArray(stored)
    ? stored
    : {};
};

/** This phone's profile for the resource, or null. Never throws. */
export const loadPublishProfile = async (
  key: PublishProfileKey | null
): Promise<PublishProfile | null> => {
  if (!key) return null;
  try {
    return asProfile((await readProfiles(key.address))[resourceKey(key)]);
  } catch (error) {
    console.warn('Publish profile could not be read', error);
    return null;
  }
};

// One save at a time: each reads what the one before it wrote.
let lastSave: Promise<void> = Promise.resolve();

/** Saves what a publish used. A failure here never affects the publish. */
export const savePublishProfile = (
  key: PublishProfileKey | null,
  patch: PublishProfile
): Promise<void> => {
  if (!key) return Promise.resolve();
  lastSave = lastSave.then(async () => {
    try {
      const profiles = await readProfiles(key.address);
      const own = resourceKey(key);
      const next = Object.entries({
        ...profiles,
        [own]: asProfile({ ...profiles[own], ...patch }),
      })
        .sort((a, b) => (b[1]?.publishedAt ?? 0) - (a[1]?.publishedAt ?? 0))
        .slice(0, MAX_PROFILES);
      await storeData(storageKey(key.address), Object.fromEntries(next));
    } catch (error) {
      console.warn('Publish profile could not be saved', error);
    }
  });
  return lastSave;
};

/** The details sent with the last publish from this phone, as a prefill. */
export const prefillFromProfile = (
  profile: PublishProfile | null
): PublishPrefill | null => {
  const metadata = profile?.metadata;
  if (!metadata) return null;
  return {
    title: metadata.title ?? '',
    description: metadata.description ?? '',
    category: metadata.category ?? '',
    tags: Array.isArray(metadata.tags) ? metadata.tags : [],
  };
};

/** The transaction signature in a publish's answer, when it has one. */
export const publishSignature = (response: unknown): string | undefined => {
  const signature = (response as { signature?: unknown } | null)?.signature;
  return typeof signature === 'string' && signature ? signature : undefined;
};
