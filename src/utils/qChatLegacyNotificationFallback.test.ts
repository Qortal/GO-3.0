import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  legacyNotificationsOffForGroup,
  withLegacyNotificationFallback,
} from './qChatLegacyNotificationFallback';
import { DEFAULT_NOTIFICATION_SETTINGS } from './qChatNotificationSettings';

const installOldSettings = (old: Record<string, unknown>) => {
  window.sendMessage = vi.fn(async (action: string, data?: unknown) =>
    action === 'getUserSettings'
      ? (old[(data as { key: string }).key] ?? null)
      : null
  );
};

afterEach(() => {
  delete (window as { sendMessage?: unknown }).sendMessage;
});

describe('GO 3.0 Q-Chat alert choices before they move', () => {
  it('turns a group muted in GO 3.0 down to "None", whatever the id type', async () => {
    installOldSettings({ mutedGroups: ['7', 9] });
    expect(await legacyNotificationsOffForGroup(7, { channels: {} })).toBe(
      true
    );
    expect(await legacyNotificationsOffForGroup('9', { channels: {} })).toBe(
      true
    );
    expect(await legacyNotificationsOffForGroup(8, { channels: {} })).toBe(
      false
    );
  });

  it('turns every group down while the old Mentions switch is off', async () => {
    installOldSettings({ 'q-chat-mention-notifications-disabled': true });
    const settings = await withLegacyNotificationFallback(
      3,
      { ...DEFAULT_NOTIFICATION_SETTINGS, pushLevel: 'all' },
      { channels: {} }
    );
    expect(settings).toEqual({
      ...DEFAULT_NOTIFICATION_SETTINGS,
      pushLevel: 'none',
    });
  });

  it('leaves a group alone once its settings have moved', async () => {
    installOldSettings({
      mutedGroups: [7],
      'q-chat-mention-notifications-disabled': true,
    });
    const settings = { ...DEFAULT_NOTIFICATION_SETTINGS, pushLevel: 'all' };
    expect(
      await withLegacyNotificationFallback(7, settings as never, {
        channels: {},
        legacyMigratedAt: 1,
      })
    ).toBe(settings);
    expect(window.sendMessage).not.toHaveBeenCalled();
  });

  it('changes nothing when the stored settings cannot be read', async () => {
    expect(await legacyNotificationsOffForGroup(7, null)).toBe(false);
    window.sendMessage = vi.fn(async () => {
      throw new Error('locked');
    });
    expect(await legacyNotificationsOffForGroup(7, null)).toBe(false);
  });
});
