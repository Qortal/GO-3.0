/**
 * A .zip opened with GO from another app ("Open with", while Dev Mode is on).
 * This module takes it from the native side and hands a request to
 * DevZipHost, which opens it like one picked with the Dev Mode button.
 */
import {
  isShareReceiverAvailable,
  ShareReceiver,
  type PendingDevZip,
} from '../../../plugins/ShareReceiver';
import { executeEvent } from '../../../utils/events';

/** Held while GO is locked (appLockEventGate) and delivered after unlock. */
export const DEV_ZIP_REQUEST_EVENT = 'dev-zip-request';

let initialized = false;
let pending: PendingDevZip | null = null;

/** DevZipHost takes (and clears) the zip waiting for it. */
export function takeDevZipRequest(): PendingDevZip | null {
  const request = pending;
  pending = null;
  return request;
}

/** The copy of a zip that is not opened after all. */
export function dropDevZip(zip: PendingDevZip | null): void {
  if (zip?.item) void ShareReceiver.consumeSharedFile(zip.item.path);
}

async function drainNativeQueue(): Promise<void> {
  const zip = await ShareReceiver.getPendingDevZip();
  if (!zip) return;
  // Only the newest is opened.
  dropDevZip(pending);
  pending = zip;
  executeEvent(DEV_ZIP_REQUEST_EVENT, {});
}

/** Start listening for zips opened with GO, once signed in. Idempotent. */
export function initDevZipIntake(): void {
  if (initialized || !isShareReceiverAvailable()) return;
  initialized = true;
  void drainNativeQueue().catch(() => undefined);
  void ShareReceiver.addShareListener((event) => {
    if (event?.kind !== 'devZip') return;
    void drainNativeQueue().catch(() => undefined);
  });
}

/** Test helper. */
export function resetDevZipIntake() {
  initialized = false;
  pending = null;
}
