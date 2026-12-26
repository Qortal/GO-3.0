/**
 * "This phone's clock is 59 min ahead": a card at the top of the bell panel
 * (GeneralNotifications), fed by clockNoticeStore.ts. It goes by itself once
 * the clock is right; X or a swipe closes it until the next start.
 */
import AccessTimeRoundedIcon from '@mui/icons-material/AccessTimeRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import { Box, IconButton, Typography, alpha, useTheme } from '@mui/material';
import { AnimatePresence } from 'framer-motion';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { SwipeToDismiss } from '../common/SwipeToDismiss';
import { closeClockNotice, useClockNotice } from './clockNoticeStore';

const MIN_TAP_PX = 44;

/** `59 min`, `3 hr`, `2 days` in the app's language. */
export const formatClockDifference = (ms: number, language: string): string => {
  const minutes = Math.max(1, Math.round(Math.abs(ms) / 60_000));
  const [value, unit] =
    minutes < 120
      ? [minutes, 'minute']
      : minutes < 48 * 60
        ? [Math.round(minutes / 60), 'hour']
        : [Math.round(minutes / 1_440), 'day'];
  return new Intl.NumberFormat(language, {
    style: 'unit',
    unit,
    unitDisplay: 'short',
  }).format(value);
};

const ClockNoticeCard = ({ offsetMs }: { offsetMs: number }) => {
  const theme = useTheme();
  const { t, i18n } = useTranslation(['core']);
  const titleId = useId();
  const accent = theme.palette.warning.main;
  const difference = formatClockDifference(offsetMs, i18n.language);

  return (
    <Box
      aria-labelledby={titleId}
      component="section"
      sx={{
        alignItems: 'flex-start',
        backgroundColor: alpha(accent, 0.11),
        border: `1px solid ${alpha(accent, 0.45)}`,
        borderRadius: '14px',
        display: 'flex',
        gap: 1.15,
        minWidth: 0,
        px: 1.35,
        py: 1.1,
        width: '100%',
      }}
    >
      <Box
        sx={{
          alignItems: 'center',
          backgroundColor: alpha(accent, 0.14),
          borderRadius: '10px',
          color: accent,
          display: 'flex',
          flexShrink: 0,
          height: 34,
          justifyContent: 'center',
          width: 34,
        }}
      >
        <AccessTimeRoundedIcon sx={{ fontSize: 20 }} />
      </Box>
      <Box sx={{ flex: 1, minWidth: 0, pt: 0.2 }}>
        <Typography
          component="h3"
          id={titleId}
          sx={{
            color: theme.palette.text.primary,
            fontSize: '0.9rem',
            fontWeight: 700,
            lineHeight: 1.3,
          }}
        >
          {offsetMs > 0
            ? t('core:clock_notice.title_ahead', { difference })
            : t('core:clock_notice.title_behind', { difference })}
        </Typography>
        <Typography
          sx={{
            color: alpha(theme.palette.text.secondary, 0.9),
            fontSize: '0.8125rem',
            lineHeight: 1.45,
            mt: 0.4,
          }}
        >
          {t('core:clock_notice.body')}
        </Typography>
      </Box>
      <IconButton
        aria-label={t('core:clock_notice.dismiss')}
        onClick={(event) => {
          event.stopPropagation();
          closeClockNotice();
        }}
        sx={{
          color: theme.palette.text.secondary,
          flexShrink: 0,
          height: MIN_TAP_PX,
          mr: -1,
          mt: -0.9,
          width: MIN_TAP_PX,
        }}
      >
        <CloseRoundedIcon fontSize="small" />
      </IconButton>
    </Box>
  );
};

export const ClockNotice = () => {
  const offsetMs = useClockNotice();
  return (
    <AnimatePresence initial={false}>
      {offsetMs !== null && (
        <SwipeToDismiss
          gapPx={8}
          key="clock-notice"
          onDismiss={closeClockNotice}
        >
          <ClockNoticeCard offsetMs={offsetMs} />
        </SwipeToDismiss>
      )}
    </AnimatePresence>
  );
};
