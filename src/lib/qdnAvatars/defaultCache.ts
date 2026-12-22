/**
 * The app-wide avatar cache instance, created on first use (nothing runs at
 * import time). The node URL comes from utils/globalApi.ts, which registers
 * itself with setQdnAvatarApiBaseResolver: importing it here would pull
 * background/background.ts into every avatar component.
 */
import { observePublicNodeFetch } from '../../publicNode/publicNodeWatch';
import { createQdnAvatarCache, type QdnAvatarCache } from './avatarCache';
import { qdnAvatarSeedUrlForKey } from './seeds';

let instance: QdnAvatarCache | null = null;
let apiBaseResolver: (() => string) | null = null;

/**
 * Tells the cache how to read the current node URL (read at each fetch).
 * Meant for utils/globalApi.ts, like setCurrentNodeBaseResolver.
 */
export function setQdnAvatarApiBaseResolver(
  resolver: (() => string) | null
): void {
  apiBaseResolver = typeof resolver === 'function' ? resolver : null;
}

// '' until globalApi.ts has loaded: the cache then backs off, no request.
const readApiBase = (): string => (apiBaseResolver ? apiBaseResolver() : '');

/**
 * The node URL avatars are read from, for code that must stay as light to
 * import as the avatar components: '' until globalApi.ts has loaded, and
 * when it can't be read (as the cache itself takes it).
 */
export function getQdnAvatarApiBase(): string {
  try {
    return readApiBase() || '';
  } catch {
    return '';
  }
}

export function getQdnAvatarCache(): QdnAvatarCache {
  if (!instance) {
    instance = createQdnAvatarCache({
      // Avatar loads double as a sign of how the public node is doing.
      fetch: observePublicNodeFetch((input, init) =>
        globalThis.fetch(input, init)
      ),
      getApiBase: readApiBase,
      seedUrlFor: qdnAvatarSeedUrlForKey,
    });
  }
  return instance;
}

/** Tests only: swap the app-wide instance (null resets it). */
export function setQdnAvatarCacheForTests(cache: QdnAvatarCache | null): void {
  instance = cache;
}
