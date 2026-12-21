import type {
  EffectiveNotificationSettings,
  GroupNotificationStore,
} from './qChatNotificationSettings';

/**
 * GO: GO 3.0's two Q-Chat alert choices, a group's "Mute push notifications"
 * (`mutedGroups`) and the Mentions switch, until they have moved.
 *
 * `migrateNotificationSettings` turns either one into "None" for the
 * group's channels and then marks the group (`legacyMigratedAt`). It can only
 * do that once the chat engine lists the group's channels, which can take
 * until well after start. Until a group carries the marker, its old choice
 * still holds for the alerts, in the same way the move will apply it.
 *
 * `mutedGroups` also holds the groups muted "until I turn it back on" from
 * the group menu (the store mirrors that mute into it), which fits: such a
 * group stays quiet either way.
 */
const OLD_MENTION_DISABLED_KEY = 'q-chat-mention-notifications-disabled';
const OLD_MUTED_GROUPS_KEY = 'mutedGroups';

const readUserSetting = async (key: string): Promise<unknown> => {
  try {
    return await window.sendMessage?.('getUserSettings', { key });
  } catch {
    return null;
  }
};

/** True while the group's old choices still turn its alerts down to "None". */
export async function legacyNotificationsOffForGroup(
  groupId: number | string,
  store: GroupNotificationStore | null | undefined
): Promise<boolean> {
  if (store?.legacyMigratedAt !== undefined) return false;
  const [mentionsDisabled, mutedGroups] = await Promise.all([
    readUserSetting(OLD_MENTION_DISABLED_KEY),
    readUserSetting(OLD_MUTED_GROUPS_KEY),
  ]);
  if (mentionsDisabled === true) return true;
  return (
    Array.isArray(mutedGroups) &&
    mutedGroups.some((id) => String(id) === String(groupId))
  );
}

/** `settings`, at "None" while the group's old choices still apply. */
export async function withLegacyNotificationFallback(
  groupId: number | string,
  settings: EffectiveNotificationSettings,
  store: GroupNotificationStore | null | undefined
): Promise<EffectiveNotificationSettings> {
  return (await legacyNotificationsOffForGroup(groupId, store))
    ? { ...settings, pushLevel: 'none' }
    : settings;
}
