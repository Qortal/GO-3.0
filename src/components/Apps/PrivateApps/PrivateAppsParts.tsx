import type { FormEvent, ReactNode } from 'react';
import {
  Box,
  Button,
  type ButtonProps,
  CircularProgress,
  Typography,
  useTheme,
} from '@mui/material';
import { alpha, type Theme } from '@mui/material/styles';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import ErrorOutlineRoundedIcon from '@mui/icons-material/ErrorOutlineRounded';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import LockRoundedIcon from '@mui/icons-material/LockRounded';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import { SAFE_AREA_BOTTOM } from '../../../utils/mobileSafeArea';

/**
 * A window too low for a header, a form and its buttons at once (a phone on
 * its side, with the keyboard up): everything scrolls as one there.
 */
export const LOW_WINDOW = '@media (max-height: 460px)';

export const fieldSx = {
  '& .MuiOutlinedInput-root': { borderRadius: '14px' },
} as const;

/** Names and identifiers: no capital, no correction by the keyboard. */
export const exactTextProps = {
  autoCapitalize: 'none',
  autoComplete: 'off',
  autoCorrect: 'off',
  spellCheck: false,
} as const;

export const bigButtonSx = {
  borderRadius: '14px',
  fontWeight: 700,
  minHeight: 46,
  minWidth: 0,
  textTransform: 'none',
} as const;

/** The theme's blue, dark enough to be read on the light theme's paper. */
export const accentText = (theme: Theme) =>
  theme.palette.mode === 'dark'
    ? theme.palette.primary.light
    : theme.palette.primary.dark;

/** The button beside or in place of the main one. */
export const SecondaryButton = ({
  children,
  sx,
  ...props
}: Omit<ButtonProps, 'variant'>) => (
  <Button
    {...props}
    sx={[
      bigButtonSx,
      (theme) => ({
        '&:not(.Mui-disabled)': {
          borderColor: alpha(accentText(theme), 0.6),
          color: 'text.primary',
        },
      }),
      ...(Array.isArray(sx) ? sx : [sx]),
    ]}
    variant="outlined"
  >
    {children}
  </Button>
);

/** A page of the window: what scrolls, and its buttons under it. */
export const PrivateAppsPage = ({
  children,
  footer,
  hidden,
  id,
  isTab = true,
  labelledBy,
  onSubmit,
}: {
  children: ReactNode;
  footer?: ReactNode;
  /** Kept, with what was typed in it, while another page is shown. */
  hidden: boolean;
  id: string;
  isTab?: boolean;
  labelledBy: string;
  /** For a page the keyboard's Go button finishes. */
  onSubmit?: () => void;
}) => (
  <Box
    aria-labelledby={labelledBy}
    component={onSubmit ? 'form' : 'div'}
    hidden={hidden}
    id={id}
    noValidate={onSubmit ? true : undefined}
    onSubmit={
      onSubmit
        ? (event: FormEvent) => {
            event.preventDefault();
            onSubmit();
          }
        : undefined
    }
    role={isTab ? 'tabpanel' : 'region'}
    sx={{
      display: hidden ? 'none' : 'flex',
      flex: '1 1 auto',
      flexDirection: 'column',
      minHeight: 0,
      [LOW_WINDOW]: { flex: 'none' },
    }}
  >
    <Box
      sx={{
        flex: '1 1 auto',
        minHeight: 0,
        overflowX: 'hidden',
        overflowY: 'auto',
        overscrollBehavior: 'contain',
        pb: footer ? 2 : `calc(${SAFE_AREA_BOTTOM} + 16px)`,
        pt: 1,
        px: 2,
        [LOW_WINDOW]: { flex: 'none', overflowY: 'visible' },
      }}
    >
      {children}
    </Box>
    {footer ? (
      <Box
        sx={{
          backgroundColor: 'background.default',
          borderTop: 1,
          borderTopColor: 'divider',
          flexShrink: 0,
          pb: `calc(${SAFE_AREA_BOTTOM} + 12px)`,
          pt: 1.5,
          px: 2,
        }}
      >
        {footer}
      </Box>
    ) : null}
  </Box>
);

/** On a notice, for where its margin is not wanted. */
const NOTICE_ATTR = 'data-notice';

/** What the page is for, in a sentence under the buttons. */
export const PageIntro = ({ children }: { children: ReactNode }) => (
  <Typography
    sx={{
      color: 'text.secondary',
      fontSize: '0.88rem',
      lineHeight: 1.45,
      mb: 1.75,
      px: 0.5,
    }}
  >
    {children}
  </Typography>
);

/** A part of a form, numbered when there are several. */
export const FormCard = ({
  children,
  hint,
  number,
  title,
}: {
  children: ReactNode;
  hint?: string;
  number?: number;
  title: string;
}) => {
  const theme = useTheme();
  return (
    <Box
      component="section"
      sx={{
        backgroundColor: 'background.paper',
        border: `1px solid ${theme.palette.divider}`,
        borderRadius: '18px',
        mb: 1.75,
        p: 2,
      }}
    >
      <Box sx={{ alignItems: 'flex-start', display: 'flex', gap: 1.25, mb: 2 }}>
        {number !== undefined ? (
          <Box
            aria-hidden
            sx={{
              alignItems: 'center',
              backgroundColor: alpha(theme.palette.primary.main, 0.18),
              borderRadius: '50%',
              color: accentText(theme),
              display: 'flex',
              flexShrink: 0,
              fontSize: 13,
              fontWeight: 700,
              height: 26,
              justifyContent: 'center',
              width: 26,
            }}
          >
            {number}
          </Box>
        ) : null}
        <Box sx={{ minWidth: 0 }}>
          <Typography
            component="h3"
            sx={{ fontSize: '1rem', fontWeight: 700, lineHeight: '26px' }}
          >
            {title}
          </Typography>
          {hint ? (
            <Typography
              sx={{
                color: 'text.secondary',
                fontSize: '0.82rem',
                lineHeight: 1.45,
              }}
            >
              {hint}
            </Typography>
          ) : null}
        </Box>
      </Box>
      <Box
        sx={{
          display: 'flex',
          flexDirection: 'column',
          gap: 2.25,
          [`& > [${NOTICE_ATTR}]`]: { mb: 0 },
        }}
      >
        {children}
      </Box>
    </Box>
  );
};

export type NoticeTone = 'busy' | 'info' | 'success' | 'warning' | 'error';

/**
 * A sentence in a tinted frame. The colour is in the frame and the icon; the
 * text stays the usual one, readable on both themes.
 */
export const Notice = ({
  action,
  children,
  role = 'status',
  tone,
}: {
  action?: ReactNode;
  children: ReactNode;
  role?: 'status' | 'alert';
  tone: NoticeTone;
}) => {
  const theme = useTheme();
  const color = {
    busy: theme.palette.text.secondary,
    error: theme.palette.error.main,
    info: accentText(theme),
    success: theme.palette.success.main,
    warning: theme.palette.warning.main,
  }[tone];
  const Icon = {
    error: ErrorOutlineRoundedIcon,
    info: InfoOutlinedIcon,
    success: CheckCircleRoundedIcon,
    warning: WarningAmberRoundedIcon,
  }[tone === 'busy' ? 'info' : tone];
  return (
    <Box
      {...{ [NOTICE_ATTR]: '' }}
      sx={{
        alignItems: 'flex-start',
        backgroundColor: alpha(color, 0.1),
        border: `1px solid ${alpha(color, 0.35)}`,
        borderRadius: '14px',
        display: 'flex',
        gap: 1.25,
        mb: 1.75,
        px: 1.75,
        py: 1.25,
      }}
    >
      {tone === 'busy' ? (
        <CircularProgress size={18} sx={{ flexShrink: 0, mt: '1px' }} />
      ) : (
        <Icon sx={{ color, flexShrink: 0, fontSize: 20 }} />
      )}
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography
          component="div"
          role={role}
          sx={{
            color: 'text.primary',
            fontSize: '0.88rem',
            lineHeight: 1.45,
            overflowWrap: 'anywhere',
          }}
        >
          {children}
        </Typography>
        {action ? <Box sx={{ mt: 1 }}>{action}</Box> : null}
      </Box>
    </Box>
  );
};

/** Under a field that has no text line of its own. */
export const FieldError = ({ children }: { children: ReactNode }) => (
  <Typography
    role="alert"
    sx={{ color: 'error.main', fontSize: '0.8rem', mt: 0.75, px: 1.75 }}
  >
    {children}
  </Typography>
);

/** A private app's logo, or a lock while it isn't known. */
export const PrivateAppLogo = ({
  size,
  src,
}: {
  size: number;
  src?: string | null;
}) => {
  const theme = useTheme();
  return (
    <Box
      aria-hidden
      sx={{
        alignItems: 'center',
        backgroundColor: alpha(theme.palette.primary.main, 0.16),
        borderRadius: `${Math.round(size * 0.27)}px`,
        color: accentText(theme),
        display: 'flex',
        flexShrink: 0,
        height: size,
        justifyContent: 'center',
        overflow: 'hidden',
        width: size,
      }}
    >
      {src ? (
        <Box
          alt=""
          component="img"
          src={src}
          sx={{ height: '100%', objectFit: 'cover', width: '100%' }}
        />
      ) : (
        <LockRoundedIcon sx={{ fontSize: Math.round(size * 0.5) }} />
      )}
    </Box>
  );
};

/** What a page is doing now, in place of its buttons' hints. */
export const BusyLine = ({ children }: { children: ReactNode }) => (
  <Box sx={{ alignItems: 'center', display: 'flex', gap: 1.25, mb: 1.25 }}>
    <CircularProgress size={18} sx={{ flexShrink: 0 }} />
    <Typography
      role="status"
      sx={{ fontSize: '0.88rem', lineHeight: 1.4, overflowWrap: 'anywhere' }}
    >
      {children}
    </Typography>
  </Box>
);
