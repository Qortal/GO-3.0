import i18n from 'i18next';
import { codedQortalRequestError } from './qortal-request-errors';

/**
 * Q-App actions of the desktop Hub that GO does not offer: streaming file
 * saves, the Q-App Reticulum transport, private channels, MoQ, screen capture
 * and the Q-App identity proof. GO answers each one at once with the answer
 * Hub gives where the feature is not available, so the app can fall back
 * (for example to SAVE_FILE) instead of waiting for its own timeout.
 *
 * None of them is listed in SHOW_ACTIONS, and widgets keep refusing them.
 */
const FILE_SAVE_ACTIONS = [
  'FILE_SAVE_OPEN',
  'FILE_SAVE_WRITE',
  'FILE_SAVE_FINISH',
  'FILE_SAVE_ABORT',
];

const RETICULUM_ACTIONS = [
  'RNS_CLOSE',
  'RNS_CONNECT',
  'RNS_REQUEST',
  'RNS_SEND',
];

const PRIVATE_CHANNEL_ACTIONS = [
  'PRIVATE_CHANNEL_CLOSE',
  'PRIVATE_CHANNEL_OPEN',
  'PRIVATE_CHANNEL_SEND',
  'PRIVATE_CHANNEL_STATUS',
];

const MOQ_ACTIONS = [
  'MOQ_OBJECT_PUBLISH',
  'MOQ_SESSION_CLOSE',
  'MOQ_SESSION_METRICS',
  'MOQ_SESSION_OPEN',
  'MOQ_TRACK_SUBSCRIBE',
];

export const UNAVAILABLE_QAPP_ACTIONS: readonly string[] = [
  ...FILE_SAVE_ACTIONS,
  ...RETICULUM_ACTIONS,
  ...PRIVATE_CHANNEL_ACTIONS,
  ...MOQ_ACTIONS,
  'SCREEN_CAPTURE_SELECT',
  // Proves the app's identity to a backend reached over the Q-App Reticulum
  // transport, which GO doesn't have.
  'SIGN_QAPP_IDENTITY',
];

/**
 * Session permissions of the desktop Hub that only cover actions above
 * (PRIVATE_DATA_CHANNEL: private channels and MoQ). SESSION_PERMISSIONS leaves
 * them out instead of refusing the whole request.
 */
export const UNAVAILABLE_SESSION_PERMISSIONS: readonly string[] = [
  'PRIVATE_DATA_CHANNEL',
];

/**
 * The error a Q-App gets for an action GO does not offer, in the shape Hub
 * uses (coded where Hub codes it), or null for any other action.
 */
export function unavailableQappActionError(action: unknown): Error | null {
  if (typeof action !== 'string') return null;
  if (FILE_SAVE_ACTIONS.includes(action)) {
    return codedQortalRequestError(
      'SAVE_UNAVAILABLE',
      i18n.t('question:stream_save.unavailable')
    );
  }
  if (PRIVATE_CHANNEL_ACTIONS.includes(action)) {
    return codedQortalRequestError(
      'PRIVATE_TRANSPORT_UNAVAILABLE',
      'Private channel transport is unavailable'
    );
  }
  if (MOQ_ACTIONS.includes(action)) {
    return codedQortalRequestError(
      'MOQ_TRANSPORT_UNAVAILABLE',
      'MOQT transport is unavailable'
    );
  }
  if (RETICULUM_ACTIONS.includes(action) || action === 'SIGN_QAPP_IDENTITY') {
    return new Error('RNS_NATIVE_TRANSPORT_UNAVAILABLE');
  }
  if (action === 'SCREEN_CAPTURE_SELECT') {
    return new Error('SCREEN_CAPTURE_UNSUPPORTED');
  }
  return null;
}
