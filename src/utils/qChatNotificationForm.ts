import {
  DEFAULT_GLOBAL_NOTIF_FORM,
  type GlobalNotificationFormState,
} from '../atoms/global';
import { getGlobalNotificationSettings } from './qChatNotificationSettings';

/**
 * GO: the Notifications page of Q-Chat settings, per account.
 *
 * Hub keeps this form once per device. The settings behind it are saved per
 * account, and GO switches accounts on one phone, so one account's choices
 * showed as the other's (with Apply greyed out) and decided its welcome-post
 * alerts and hidden channels.
 *
 * The first four fields are the account's global settings
 * (`q-chat-notif-global`). The last two are the group options Apply writes
 * into every group; the last choice is kept under this key, so the page shows
 * it and a group with no value of its own (one joined later) follows it.
 */
export const QCHAT_NOTIFICATION_GROUP_DEFAULTS_KEY =
  'q-chat-notification-group-defaults';

type GroupDefaults = Pick<
  GlobalNotificationFormState,
  'notifyOnWelcomePosts' | 'hideMutedChannels'
>;

/** The form for the account signed in now. */
export async function loadGlobalNotificationForm(): Promise<GlobalNotificationFormState> {
  const [global, stored] = await Promise.all([
    getGlobalNotificationSettings(),
    window
      .sendMessage?.('getUserSettings', {
        key: QCHAT_NOTIFICATION_GROUP_DEFAULTS_KEY,
      })
      .catch(() => null),
  ]);
  const groupDefaults = (
    stored && typeof stored === 'object' ? stored : {}
  ) as Partial<GroupDefaults>;
  return {
    pushLevel: global.pushLevel,
    suppressEveryoneHere: global.suppressEveryoneHere,
    notifyOnReplies: global.notifyOnReplies,
    notifyOnReactions: global.notifyOnReactions,
    notifyOnWelcomePosts:
      typeof groupDefaults.notifyOnWelcomePosts === 'boolean'
        ? groupDefaults.notifyOnWelcomePosts
        : DEFAULT_GLOBAL_NOTIF_FORM.notifyOnWelcomePosts,
    hideMutedChannels:
      typeof groupDefaults.hideMutedChannels === 'boolean'
        ? groupDefaults.hideMutedChannels
        : DEFAULT_GLOBAL_NOTIF_FORM.hideMutedChannels,
  };
}

/** Saves the form's group options for the account signed in now. */
export async function saveNotificationGroupDefaults(
  form: GlobalNotificationFormState
): Promise<void> {
  const value: GroupDefaults = {
    notifyOnWelcomePosts: form.notifyOnWelcomePosts,
    hideMutedChannels: form.hideMutedChannels,
  };
  const saved = await window
    .sendMessage?.('addUserSettings', {
      keyValue: { key: QCHAT_NOTIFICATION_GROUP_DEFAULTS_KEY, value },
    })
    .catch(() => false);
  if (saved !== true) {
    throw new Error(
      `Failed to save notification setting: ${QCHAT_NOTIFICATION_GROUP_DEFAULTS_KEY}`
    );
  }
}
