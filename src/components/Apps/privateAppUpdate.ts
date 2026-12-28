import { base64ToUint8Array } from '../../qdn/encryption/group-encryption';
import { isPinOfPrivateApp } from '../../hooks/privatePinnedApps';
import { isValidBase64 } from '../../utils/decode.ts';
import type { PinnedApp } from '../../utils/pinnedAppsSettings';
import { getGroupAdminsAddress } from '../Group/groupApi';
import { buildPrivateAppDataUrl, PrivateAppTarget } from './privateAppMetadata';

export type PrivateAppCurrentVersion = {
  appName: string;
  /** Base64 image, as the app's payload stores it. */
  logo: string | null;
};

export type GroupAdminStatus = 'checking' | 'admin' | 'not_admin' | 'unknown';

/** How long the node may take to name the group's admins. */
export const ADMIN_CHECK_TIMEOUT_MS = 15_000;

/** The base64 part of a data: address, or null for anything else. */
const base64OfDataUrl = (value: unknown): string | null => {
  if (typeof value !== 'string' || !value.startsWith('data:')) return null;
  const start = value.indexOf(';base64,');
  return start === -1 ? null : value.slice(start + ';base64,'.length) || null;
};

export type PinnedPrivateAppVersion = PrivateAppCurrentVersion & {
  /** When that version was published, if it was here. */
  publishedAt?: number;
};

/**
 * The app name and logo its pin shows, as they were when it was last opened
 * or published here, or null when it isn't pinned. A pin that came from QDN
 * has no logo until its app is opened.
 */
export const pinnedPrivateAppVersion = (
  pins: PinnedApp[] | null | undefined,
  app: PrivateAppTarget
): PinnedPrivateAppVersion | null => {
  const pin = (pins ?? []).find((entry) => isPinOfPrivateApp(entry, app));
  if (!pin) return null;
  return {
    appName: pin.privateAppProperties?.appName ?? '',
    logo: base64OfDataUrl(pin.privateAppProperties?.logo),
    publishedAt: pin.privateAppProperties?.publishedAt,
  };
};

/**
 * Whether the pin shows the version that is published now, `publishedAt` being
 * when QDN says that was. No when it can't be told: the app may have a newer
 * version from elsewhere, with another name or logo.
 */
export const isPinnedVersionCurrent = (
  pinned: PinnedPrivateAppVersion | null,
  publishedAt: number | null
): boolean =>
  !!pinned?.appName &&
  !!pinned.logo &&
  !!pinned.publishedAt &&
  !!publishedAt &&
  publishedAt <= pinned.publishedAt;

type FetchLike = (
  input: string
) => Promise<{ ok: boolean; status?: number; text: () => Promise<string> }>;

type Decrypt = (base64: string, groupId: number) => Promise<unknown>;

const decryptWithGroupKey: Decrypt = (base64, groupId) =>
  window.sendMessage('DECRYPT_QORTAL_GROUP_DATA', { base64, groupId });

/**
 * The app name and logo of the published version, decrypted as Open does it,
 * or null when the node hasn't got it or it can't be decrypted. This loads
 * the whole app; its files are dropped at once.
 */
export const loadPrivateAppCurrentVersion = async (
  baseUrl: string,
  app: PrivateAppTarget,
  {
    fetchFn = fetch as unknown as FetchLike,
    decrypt = decryptWithGroupKey,
  }: { fetchFn?: FetchLike; decrypt?: Decrypt } = {}
): Promise<PrivateAppCurrentVersion | null> => {
  const response = await fetchFn(buildPrivateAppDataUrl(baseUrl, app));
  const encrypted = response.ok ? (await response.text()).trim() : '';
  if (!encrypted || !isValidBase64(encrypted)) return null;
  const decrypted = await decrypt(encrypted, app.groupId);
  if (typeof decrypted !== 'string' || !decrypted) return null;
  // { app, logo, name }, as it is packed for publishing.
  const payload = JSON.parse(
    new TextDecoder().decode(base64ToUint8Array(decrypted))
  );
  return {
    appName: typeof payload?.name === 'string' ? payload.name : '',
    logo:
      typeof payload?.logo === 'string' && payload.logo ? payload.logo : null,
  };
};

/**
 * Whether `address` is still an admin of the group, asked of the node with
 * the lookup the group pages use. Every group has an admin, so an empty,
 * failed or late answer proves nothing: the admin groups loaded at sign-in
 * decide then, and the answer is 'unknown' if they don't list the group.
 */
export const checkGroupAdmin = async (
  groupId: number,
  address: string,
  {
    getAdmins = getGroupAdminsAddress,
    knownAdminGroupIds = [],
    timeoutMs = ADMIN_CHECK_TIMEOUT_MS,
  }: {
    getAdmins?: (groupId: number) => Promise<string[]>;
    knownAdminGroupIds?: unknown[];
    timeoutMs?: number;
  } = {}
): Promise<Exclude<GroupAdminStatus, 'checking'>> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const admins = await Promise.race([
      getAdmins(groupId),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error('no answer in time')),
          timeoutMs
        );
      }),
    ]);
    if (Array.isArray(admins) && admins.length > 0) {
      return admins.includes(address) ? 'admin' : 'not_admin';
    }
  } catch (error) {
    console.warn('Group admins could not be loaded', error);
  } finally {
    clearTimeout(timer);
  }
  return knownAdminGroupIds.some((id) => Number(id) === Number(groupId))
    ? 'admin'
    : 'unknown';
};
