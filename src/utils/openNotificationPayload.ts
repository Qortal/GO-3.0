import { executeEvent } from './events';
import { openQWalletsTab } from './openQWalletsTab';
import {
  openQortalLink,
  type OpenQortalLinkOptions,
} from './qortalLink/openQortalLink';

/**
 * Opens what a clicked notification is about, from the payload it was shown
 * with (fireOsNotificationPayment).
 */
export const openNotificationPayload = (
  payload: any,
  linkOptions?: OpenQortalLinkOptions
): void => {
  if (payload?.reticulumDirectMessage) {
    executeEvent('openDirectMessageInternal', {
      address: payload.from,
      name: payload.name,
    });
  } else if (
    payload?.qChatMention ||
    payload?.qChatMessage ||
    payload?.qChatReply ||
    payload?.qChatWelcome ||
    payload?.qChatReaction
  ) {
    executeEvent('openGroupMessage', {
      channelId: payload.channelId,
      eventId: payload.eventId,
      from: payload.from,
    });
  } else if (payload?.openCalendar) {
    executeEvent('openGroupMessage', {
      from: payload.from,
      eventId: payload.eventId,
      occurrenceStart: payload.occurrenceStart,
      timezone: payload.timezone,
      openCalendar: true,
    });
  } else if (payload?.openWallets) {
    openQWalletsTab();
  } else if (payload?.link) {
    // Any kind of qortal:// link: a Q-App or website, an app's page,
    // or a group's link. A Q-App's own notification already points at
    // that Q-App (notificationOwnerApp.ts).
    void openQortalLink(payload.link, linkOptions);
  }
};
