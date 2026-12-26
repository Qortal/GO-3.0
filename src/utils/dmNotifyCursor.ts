import { sha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';

/**
 * The short name a direct-chat announcement (dm_notify) gives the event it is
 * about: the first 7 bytes of the SHA-256 of `<event id>:<time>` as Base64url,
 * exactly as `dmNotifyLatestCursor` in electron/src/reticulum-chat.ts makes it.
 */
export function dmNotifyCursor(event: {
  eventId?: unknown;
  timestamp?: unknown;
}): string {
  const eventId = String(event.eventId || '');
  if (!eventId) return '';
  const at = Math.max(0, Math.floor(Number(event.timestamp || 0)));
  const digest = sha256(utf8ToBytes(`${eventId}:${at}`));
  return btoa(String.fromCharCode(...digest.subarray(0, 7)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}
