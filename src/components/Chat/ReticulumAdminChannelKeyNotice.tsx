import { Box, Button, Typography } from '@mui/material';
import type { MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * Under a channel's access options in the create and settings dialogs: an
 * admins-only channel picked while the group has no admin key yet. Its
 * settings are sealed with that key, so it can't be made until an admin
 * creates the key in the group's Admin keys panel, which the button opens.
 */
export function ReticulumAdminChannelKeyNotice({
  adminsOnly,
  needsAdminKey,
  onOpenAdminKeys,
}: {
  /** The access picked is admins only. */
  adminsOnly: boolean;
  /** An admin of a group that has no admin key yet. */
  needsAdminKey: boolean;
  onOpenAdminKeys: (event: MouseEvent<HTMLElement>) => void;
}) {
  const { t } = useTranslation(['group']);
  if (!adminsOnly || !needsAdminKey) return null;
  return (
    <Box
      data-testid="admin-channel-needs-admin-key"
      sx={{
        alignItems: 'center',
        display: 'flex',
        flexWrap: 'wrap',
        gap: 1,
        mt: 1.5,
      }}
    >
      <Typography sx={{ color: 'text.secondary', fontSize: 13 }}>
        {t('group:chat_e2e.admin_channel_needs_admin_key')}
      </Typography>
      <Button onClick={onOpenAdminKeys} size="small" variant="outlined">
        {t('group:admin_space.title', { postProcess: 'capitalizeFirstChar' })}
      </Button>
    </Box>
  );
}
