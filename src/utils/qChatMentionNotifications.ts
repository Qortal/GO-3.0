/**
 * Constants for Q-Chat mention notifications.
 *
 * The single "Q-Chat → Mentions" switch that used to live here (stored as
 * `q-chat-mention-notifications-disabled`, mirrored across devices as the
 * `notif.mentions` record) gave way to notification levels per group,
 * category and channel (utils/qChatNotificationSettings.ts). Its stored value
 * is now read only once, by the move to those settings, which turns a
 * switched-off value into "None" for every channel.
 *
 * These constants stay: they identify the notification itself.
 */

export const QCHAT_MENTION_NOTIFICATION_APP_NAME = 'q-chat';
export const QCHAT_MENTION_NOTIFICATION_EVENT = 'Q_CHAT_MENTION';
