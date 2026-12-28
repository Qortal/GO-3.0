import { alpha, Box, Button, ButtonBase, Typography } from '@mui/material';
import { useTranslation } from 'react-i18next';
import { executeEvent } from '../../../utils/events';
import { AppRating } from '../AppRating';
import { AppThumbnailAvatar } from '../AppThumbnailAvatar';

const capital = { postProcess: 'capitalizeFirstChar' } as const;

interface PublishedAppCardProps {
  app: any;
  myName?: string;
  onUpdate: () => void;
}

/**
 * One of the account's own apps or websites: it opens the app's page, and
 * Update opens the publish form for it.
 */
export const PublishedAppCard = ({
  app,
  myName,
  onUpdate,
}: PublishedAppCardProps) => {
  const { t, i18n } = useTranslation(['core']);
  const title = app?.metadata?.title || app?.name;
  const published = app?.updated || app?.created;

  return (
    <Box
      sx={{
        alignItems: 'center',
        backgroundColor: 'background.paper',
        border: (theme) =>
          `1px solid ${alpha(theme.palette.text.primary, 0.1)}`,
        borderRadius: '16px',
        boxSizing: 'border-box',
        display: 'flex',
        gap: 1,
        minWidth: 0,
        p: 1,
        width: '100%',
      }}
    >
      <ButtonBase
        component="div"
        onClick={() => executeEvent('selectedAppInfo', { data: app })}
        sx={{
          borderRadius: '12px',
          flex: 1,
          gap: 1.5,
          justifyContent: 'flex-start',
          minHeight: 56,
          minWidth: 0,
          p: 0.5,
          textAlign: 'start',
        }}
      >
        <Box
          sx={{
            alignItems: 'center',
            backgroundColor: (theme) => alpha(theme.palette.text.primary, 0.05),
            borderRadius: '12px',
            display: 'flex',
            flexShrink: 0,
            height: 48,
            justifyContent: 'center',
            overflow: 'hidden',
            width: 48,
          }}
        >
          <AppThumbnailAvatar
            alt=""
            appName={app?.name}
            fallbackSize={24}
            sx={{ height: '40px', width: '40px' }}
          />
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography
            sx={{
              display: '-webkit-box',
              fontSize: '15px',
              fontWeight: 600,
              lineHeight: 1.3,
              overflow: 'hidden',
              overflowWrap: 'anywhere',
              WebkitBoxOrient: 'vertical',
              WebkitLineClamp: 2,
            }}
          >
            {title}
          </Typography>
          <Typography
            noWrap
            sx={{
              color: 'text.secondary',
              fontSize: '12.5px',
              mt: 0.25,
            }}
          >
            {[
              published &&
                new Date(published).toLocaleDateString(i18n?.language, {
                  dateStyle: 'medium',
                }),
              `@${app?.name}`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Typography>
          <Box
            sx={{
              mt: 0.25,
              // The count brings the page's own background with it.
              '& .MuiTypography-root': {
                backgroundColor: 'transparent',
                ml: 0.5,
              },
            }}
          >
            <AppRating app={app} myName={myName} />
          </Box>
        </Box>
      </ButtonBase>
      <Button
        disableElevation
        onClick={onUpdate}
        sx={{
          borderRadius: '12px',
          flexShrink: 0,
          fontWeight: 600,
          minHeight: 44,
          mr: 0.5,
          px: 2,
          textTransform: 'none',
        }}
        variant="contained"
      >
        {t('core:developer.update', capital)}
      </Button>
    </Box>
  );
};
