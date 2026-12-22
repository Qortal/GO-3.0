import { useState, useEffect } from 'react';
import { useAtomValue } from 'jotai';
import { Checkbox, Divider, MenuItem, Radio, Typography } from '@mui/material';
import NotificationsRoundedIcon from '@mui/icons-material/NotificationsRounded';
import { useTranslation } from 'react-i18next';
import {
  type EffectiveNotificationSettings,
  type PushLevel,
  type ScopeDescriptor,
  getEffectiveNotificationSettings,
  getGroupNotificationStore,
  getScopeChannelIds,
  resolveScopedNotificationSettings,
  setScopeNotificationSettings,
  DEFAULT_NOTIFICATION_SETTINGS,
} from '../utils/qChatNotificationSettings';
import { globalNotificationFormAtom } from '../atoms/global';
import { GoSubmenu } from './GoSubmenu';

const controlSx = {
  mr: 1.5,
  pointerEvents: 'none',
  padding: 0,
  '& .MuiSvgIcon-root': { fontSize: 18 },
} as const;

export interface NotificationSettingsSubmenuProps {
  scope: ScopeDescriptor;
  /**
   * Channels the scope contains, when the caller knows them.
   *
   * A group or section menu has no override of its own, so its displayed state
   * has to be derived from its channels. Without this the menu resolved global
   * defaults and showed "Mentions" even when every channel was set to "None".
   */
  channelIds?: readonly string[];
}

/**
 * Notification level and options for a group, a section or a channel.
 *
 * GO: Hub 3.1's submenu with the same reads and writes, drawn with GO's MUI
 * menus (see GoSubmenu) instead of react-contexify.
 */
export function NotificationSettingsSubmenu({
  scope,
  channelIds,
}: NotificationSettingsSubmenuProps) {
  const [settings, setSettings] = useState<EffectiveNotificationSettings>(
    DEFAULT_NOTIFICATION_SETTINGS
  );
  // Fields the channels in scope disagree on. Each shows no selection rather
  // than picking one and looking right when it is wrong.
  const [mixedFields, setMixedFields] = useState<
    Array<keyof EffectiveNotificationSettings>
  >([]);
  const globalNotifForm = useAtomValue(globalNotificationFormAtom);
  const { t } = useTranslation(['group']);

  useEffect(() => {
    let cancelled = false;
    // A channel menu has a single target and needs no scope resolution.
    if (scope.channelId == null) {
      const resolveScope = async () => {
        // Callers that already know the channels pass them; the group menu does
        // not, so ask. A null result means the lookup failed, in which case the
        // previous state is better than a guess.
        const ids =
          channelIds ??
          (await getScopeChannelIds(scope.groupId, scope.sectionId));
        if (cancelled || ids == null) return;
        const store = await getGroupNotificationStore(scope.groupId);
        if (cancelled) return;
        const resolved = resolveScopedNotificationSettings(
          store,
          ids,
          globalNotifForm
        );
        setSettings(resolved.settings);
        setMixedFields(resolved.mixedFields);
      };
      void resolveScope().catch(() => {
        // Leaving the previous state is better than claiming the wrong one.
      });
      return () => {
        cancelled = true;
      };
    }
    setMixedFields([]);
    void getEffectiveNotificationSettings(
      scope.groupId,
      scope.sectionId,
      scope.channelId,
      globalNotifForm
    ).then((result) => {
      if (!cancelled) setSettings(result);
    });
    return () => {
      cancelled = true;
    };
  }, [
    scope.groupId,
    scope.sectionId,
    scope.channelId,
    globalNotifForm,
    channelIds,
  ]);

  const updateSettings = (partial: Partial<EffectiveNotificationSettings>) => {
    const next = { ...settings, ...partial };
    setSettings(next);
    // A bulk write makes the scope uniform again, so the mixed markers no longer
    // apply.
    setMixedFields([]);
    void setScopeNotificationSettings(scope, partial).catch(() => {
      setSettings(settings);
    });
  };

  // With mixed channel states no single radio is the saved answer, so none is
  // shown. Picking one writes it to every channel in scope.
  const checkedLevel = (level: PushLevel) =>
    !mixedFields.includes('pushLevel') && settings.pushLevel === level;
  const optionsDisabled = settings.pushLevel === 'all';

  const levelItem = (level: PushLevel, labelKey: string) => (
    <MenuItem
      key={level}
      onClick={() => updateSettings({ pushLevel: level })}
      role="menuitemradio"
      aria-checked={checkedLevel(level)}
    >
      <Radio size="small" checked={checkedLevel(level)} sx={controlSx} />
      <Typography component="span" sx={{ fontSize: '14px', fontWeight: 600 }}>
        {t(labelKey)}
      </Typography>
    </MenuItem>
  );

  const optionItem = (
    field:
      | 'suppressEveryoneHere'
      | 'notifyOnReplies'
      | 'notifyOnReactions'
      | 'notifyOnWelcomePosts',
    labelKey: string
  ) => (
    <MenuItem
      key={field}
      onClick={() => {
        if (optionsDisabled) return;
        updateSettings({ [field]: !settings[field] });
      }}
      role="menuitemcheckbox"
      aria-checked={settings[field]}
      aria-disabled={optionsDisabled}
    >
      <Checkbox
        size="small"
        checked={settings[field]}
        indeterminate={mixedFields.includes(field)}
        disabled={optionsDisabled}
        sx={controlSx}
      />
      <Typography
        component="span"
        sx={{
          fontSize: '14px',
          fontWeight: 600,
          opacity: optionsDisabled ? 0.4 : 1,
        }}
      >
        {t(labelKey)}
      </Typography>
    </MenuItem>
  );

  return (
    <GoSubmenu
      icon={<NotificationsRoundedIcon fontSize="small" />}
      label={t('group:context_menu.notification_settings')}
    >
      {levelItem('all', 'group:notification_settings.all_messages')}
      {levelItem('mentions', 'group:notification_settings.only_mentions')}
      {levelItem('none', 'group:notification_settings.none')}
      <Divider sx={{ my: 0.5 }} />
      {optionItem(
        'suppressEveryoneHere',
        'group:notification_settings.suppress_everyone_here'
      )}
      {optionItem(
        'notifyOnReplies',
        'group:notification_settings.notify_on_replies'
      )}
      {optionItem(
        'notifyOnReactions',
        'group:notification_settings.notify_on_reactions'
      )}
      {scope.sectionId == null &&
        scope.channelId == null &&
        optionItem(
          'notifyOnWelcomePosts',
          'group:notification_settings.notify_on_welcome_posts'
        )}
    </GoSubmenu>
  );
}
