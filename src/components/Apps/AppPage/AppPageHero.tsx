import { useEffect, useState } from 'react';
import {
  alpha,
  Box,
  Button,
  Chip,
  CircularProgress,
  IconButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Tooltip,
  Typography,
  useTheme,
} from '@mui/material';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import PushPinRoundedIcon from '@mui/icons-material/PushPinRounded';
import PushPinOutlinedIcon from '@mui/icons-material/PushPinOutlined';
import ShareRoundedIcon from '@mui/icons-material/ShareRounded';
import LinkRoundedIcon from '@mui/icons-material/LinkRounded';
import AppsRoundedIcon from '@mui/icons-material/AppsRounded';
import StarRoundedIcon from '@mui/icons-material/StarRounded';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import { useTranslation } from 'react-i18next';
import LogoSelected from '../../../assets/svgs/LogoSelected.svg';
import { BACK_PRIORITY, useAndroidBack } from '../../../utils/androidBack';
import { useCloseWithGoWindows } from '../../../utils/closeGoWindows';
import { ReturnIcon } from '../../../assets/Icons/ReturnIcon';
import { executeEvent } from '../../../utils/events';
import { AppAvailabilityLabel } from '../AppAvailabilityLabel';
import type { AppNodeStatus } from '../appNodeStatus';
import { formatLongDate, formatRelative } from './AppPageParts';
import { buildAppOpenLink, buildAppPageLink } from './appPageLink';
import type { RatingSummary } from './appVotes';

/**
 * The top of an app's page: its icon, title, publisher, rating, and the
 * Open, Pin and Share buttons. Hub's header, with GO's own parts: the Open
 * button says how soon the app shows (GO asks the node, appNodeStatus.ts),
 * pins go where GO keeps them (useLibraryAppPin), and a Return button leads
 * back. On phones the icon sits beside the title, and the buttons take the
 * whole width below, so they are easy to reach. The publisher gets Edit page
 * and Update under them.
 */
const ownerButtonSx = {
  borderRadius: '14px',
  color: 'text.primary',
  flex: { xs: 1, sm: 'none' },
  lineHeight: 1.2,
  minWidth: 0,
  textTransform: 'none',
} as const;

interface AppPageHeroProps {
  app: any;
  /** The icon from GO's device cache; none yet shows the Qortal logo. */
  iconUrl?: string;
  accent: string | null;
  summary: RatingSummary;
  version: string;
  versionCurrent: boolean;
  /** Whether the node has the app, and how far its download is. */
  nodeStatus: AppNodeStatus;
  isPinned: boolean;
  /** The Pinned tab on phones, the dashboard on wider screens. */
  pinTarget: 'pinned' | 'dashboard';
  /** GO's Return button, back to where the page was opened from. */
  onBack?: () => void;
  /** The app's name belongs to the account: Edit page and Update show. */
  isPublisher?: boolean;
  /** What the editor starts from is still loading. */
  editLoading?: boolean;
  onEdit?: () => void;
  /** Opens the publish form for the app. */
  onUpdate?: () => void;
  onOpen: () => void;
  onTogglePin: () => void;
  onCopied: () => void;
  onRatingsClick: () => void;
}

export const AppPageHero = ({
  app,
  iconUrl,
  accent,
  summary,
  version,
  versionCurrent,
  nodeStatus,
  isPinned,
  pinTarget,
  onBack,
  isPublisher = false,
  editLoading = false,
  onEdit,
  onUpdate,
  onOpen,
  onTogglePin,
  onCopied,
  onRatingsClick,
}: AppPageHeroProps) => {
  const theme = useTheme();
  const { t, i18n } = useTranslation(['core']);
  const [iconFailed, setIconFailed] = useState(false);
  // The cache can swap a bundled icon for the published one: try that too.
  useEffect(() => setIconFailed(false), [iconUrl]);
  const [shareAnchor, setShareAnchor] = useState<HTMLElement | null>(null);
  // Android's Back closes the Share menu first; so do GO's other windows
  // closing (a share from another app), or the menu stays over the chats.
  useAndroidBack(
    () => {
      setShareAnchor(null);
      return true;
    },
    { priority: BACK_PRIORITY.dialog, enabled: !!shareAnchor }
  );
  useCloseWithGoWindows(!!shareAnchor, () => setShareAnchor(null));
  const glow = accent || theme.palette.primary.main;
  const isWebsite = app?.service === 'WEBSITE';
  const title = app?.metadata?.title || app?.name;
  const category = app?.metadata?.categoryName;
  const updated = app?.updated || app?.created || 0;
  const isOnNode = nodeStatus.availability === 'ready';
  const pinLabel = t(
    pinTarget === 'pinned'
      ? isPinned
        ? 'core:action.unpin'
        : 'core:action.pin'
      : isPinned
        ? 'core:action.unpin_from_dashboard'
        : 'core:action.pin_to_dashboard',
    { postProcess: 'capitalizeFirstChar' }
  );

  const copy = async (text: string) => {
    setShareAnchor(null);
    try {
      await navigator.clipboard.writeText(text);
      onCopied();
    } catch {
      // The clipboard can refuse; nothing else to do.
    }
  };

  return (
    <Box
      component="header"
      sx={{
        overflow: 'hidden',
        position: 'relative',
        pt: onBack ? { xs: 1, sm: 2 } : { xs: 3, sm: 5 },
        pb: { xs: 2.5, sm: 4 },
      }}
    >
      <Box
        aria-hidden
        sx={{
          background: `radial-gradient(120% 140% at 12% 0%, ${alpha(glow, 0.34)} 0%, ${alpha(glow, 0.1)} 45%, transparent 75%)`,
          inset: 0,
          pointerEvents: 'none',
          position: 'absolute',
          transition: 'background 400ms ease',
        }}
      />
      {onBack && (
        <Box
          sx={{
            maxWidth: '1080px',
            mb: { xs: 1.5, sm: 2.5 },
            mx: 'auto',
            position: 'relative',
            px: { xs: 1, sm: 2 },
          }}
        >
          {/* GO's other library pages' Return, as a real button. */}
          <Button
            onClick={onBack}
            startIcon={<ReturnIcon />}
            sx={{
              color: 'text.primary',
              fontFamily: 'Inter',
              fontSize: '18px',
              fontWeight: 500,
              gap: '2px',
              px: 1.5,
              textTransform: 'none',
            }}
          >
            {t('core:action.return', { postProcess: 'capitalizeFirstChar' })}
          </Button>
        </Box>
      )}
      {/* Wider screens: the icon beside the title, the facts and the
          buttons. Phones: the icon beside the title only; the facts and the
          buttons take the whole width below. */}
      <Box
        sx={{
          alignItems: 'center',
          columnGap: { xs: 2, sm: 3 },
          display: 'grid',
          gridTemplateAreas: {
            xs: '"icon title" "facts facts" "actions actions"',
            sm: '"icon title" "icon facts" "icon actions"',
          },
          gridTemplateColumns: {
            xs: '76px minmax(0, 1fr)',
            sm: '116px minmax(0, 1fr)',
          },
          maxWidth: '1080px',
          mx: 'auto',
          position: 'relative',
          px: { xs: 2, sm: 3 },
        }}
      >
        <Box
          sx={{
            alignItems: 'center',
            backgroundColor: theme.palette.background.paper,
            border: `1px solid ${alpha(theme.palette.text.primary, 0.08)}`,
            borderRadius: { xs: '22px', sm: '28px' },
            boxShadow: `0 14px 40px ${alpha(glow, 0.28)}, 0 2px 8px ${alpha(theme.palette.common.black, 0.25)}`,
            display: 'flex',
            gridArea: 'icon',
            height: { xs: 76, sm: 116 },
            justifyContent: 'center',
            overflow: 'hidden',
            width: { xs: 76, sm: 116 },
          }}
        >
          {iconFailed || !iconUrl ? (
            <img alt="" src={LogoSelected} style={{ width: '52%' }} />
          ) : (
            <img
              alt={t('core:app_page.hero.icon_alt', {
                name: title,
                postProcess: 'capitalizeFirstChar',
              })}
              onError={() => setIconFailed(true)}
              src={iconUrl}
              style={{ height: '100%', objectFit: 'cover', width: '100%' }}
            />
          )}
        </Box>

        <Box sx={{ alignSelf: { sm: 'end' }, gridArea: 'title', minWidth: 0 }}>
          <Typography
            component="h1"
            sx={{
              fontSize: { xs: '24px', sm: '32px' },
              fontWeight: 750,
              letterSpacing: '-0.02em',
              lineHeight: 1.15,
              overflowWrap: 'anywhere',
            }}
          >
            {title}
          </Typography>

          <Box
            sx={{
              alignItems: 'center',
              display: 'flex',
              flexWrap: 'wrap',
              gap: 1,
              mt: { xs: 0.5, sm: 1 },
            }}
          >
            <Button
              onClick={() =>
                executeEvent('openUserLookupDrawer', {
                  addressOrName: app?.name,
                })
              }
              size="small"
              sx={{
                color:
                  theme.palette.mode === 'dark'
                    ? theme.palette.primary.light
                    : theme.palette.primary.dark,
                fontSize: '14px',
                fontWeight: 600,
                minWidth: 0,
                overflowWrap: 'anywhere',
                px: 0.5,
                textAlign: 'start',
                textTransform: 'none',
              }}
            >
              {t('core:app_detail.by_developer', {
                developer: app?.name,
                postProcess: 'capitalizeFirstChar',
              })}
            </Button>
            <Chip
              icon={<AppsRoundedIcon sx={{ fontSize: 16 }} />}
              label={
                isWebsite
                  ? t('core:app_page.hero.type_website', {
                      postProcess: 'capitalizeFirstChar',
                    })
                  : t('core:app_page.hero.type_app')
              }
              size="small"
              sx={{ backgroundColor: alpha(glow, 0.16), fontWeight: 600 }}
            />
            {category && (
              <Chip
                label={category}
                size="small"
                sx={{
                  backgroundColor: alpha(theme.palette.text.primary, 0.07),
                }}
              />
            )}
          </Box>
        </Box>

        <Box sx={{ gridArea: 'facts', minWidth: 0 }}>
          <Box
            sx={{
              alignItems: 'center',
              color: 'text.secondary',
              columnGap: 1.5,
              display: 'flex',
              flexWrap: 'wrap',
              fontSize: '13.5px',
              mt: 1.25,
              rowGap: 0.5,
            }}
          >
            <Button
              onClick={onRatingsClick}
              size="small"
              startIcon={
                <StarRoundedIcon sx={{ color: theme.palette.warning.main }} />
              }
              sx={{
                color: 'text.primary',
                fontWeight: 650,
                minWidth: 0,
                px: 0.75,
                textTransform: 'none',
              }}
            >
              {summary.total > 0
                ? t('core:app_page.hero.rating_summary', {
                    average: summary.average.toFixed(1),
                    count: summary.total,
                  })
                : t('core:app_page.hero.no_ratings', {
                    postProcess: 'capitalizeFirstChar',
                  })}
            </Button>
            {updated > 0 && (
              <Tooltip
                enterTouchDelay={0}
                title={formatLongDate(updated, i18n.language)}
              >
                <Typography
                  component="time"
                  dateTime={new Date(updated).toISOString()}
                  sx={{ fontSize: 'inherit' }}
                >
                  {t('core:app_page.hero.updated_time', {
                    time: formatRelative(updated, i18n.language),
                    postProcess: 'capitalizeFirstChar',
                  })}
                </Typography>
              </Tooltip>
            )}
            {version && (
              <Box sx={{ alignItems: 'center', display: 'flex', gap: 0.5 }}>
                <Typography sx={{ fontSize: 'inherit' }}>
                  {t('core:app_page.hero.version', {
                    version,
                    postProcess: 'capitalizeFirstChar',
                  })}
                </Typography>
                {!versionCurrent && (
                  // A button, so keyboard and touch can open the note too.
                  <Tooltip
                    enterTouchDelay={0}
                    title={t('core:app_page.version_older', {
                      postProcess: 'capitalizeFirstChar',
                    })}
                  >
                    <IconButton
                      aria-label={t('core:app_page.version_older', {
                        postProcess: 'capitalizeFirstChar',
                      })}
                      size="small"
                      sx={{ color: 'inherit', p: 0.25 }}
                    >
                      <InfoOutlinedIcon sx={{ fontSize: 16 }} />
                    </IconButton>
                  </Tooltip>
                )}
              </Box>
            )}
          </Box>
        </Box>

        <Box
          sx={{
            alignItems: 'center',
            display: 'flex',
            flexWrap: 'wrap',
            gap: 1.25,
            gridArea: 'actions',
            minWidth: 0,
            mt: { xs: 1.75, sm: 2.25 },
          }}
        >
          <Button
            disableElevation
            onClick={onOpen}
            size="large"
            startIcon={
              isOnNode ? <OpenInNewRoundedIcon /> : <DownloadRoundedIcon />
            }
            sx={{
              borderRadius: '14px',
              flex: { xs: 1, sm: 'none' },
              fontWeight: 700,
              minWidth: { xs: 0, sm: '150px' },
              px: 3,
              textTransform: 'none',
            }}
            variant="contained"
          >
            <AppAvailabilityLabel status={nodeStatus} />
          </Button>
          <Button
            aria-pressed={isPinned}
            onClick={onTogglePin}
            size="large"
            startIcon={
              isPinned ? <PushPinRoundedIcon /> : <PushPinOutlinedIcon />
            }
            sx={{
              backgroundColor: isPinned
                ? alpha(theme.palette.primary.main, 0.14)
                : 'transparent',
              borderRadius: '14px',
              color: 'text.primary',
              flex: { xs: 1, sm: 'none' },
              lineHeight: 1.2,
              minWidth: 0,
              textTransform: 'none',
            }}
            variant="outlined"
          >
            {pinLabel}
          </Button>
          <Tooltip
            title={t('core:app_page.share.title', {
              postProcess: 'capitalizeFirstChar',
            })}
          >
            <IconButton
              aria-haspopup="menu"
              aria-label={t('core:app_page.share.title', {
                postProcess: 'capitalizeFirstChar',
              })}
              onClick={(event) => setShareAnchor(event.currentTarget)}
              sx={{
                border: `1px solid ${alpha(theme.palette.text.primary, 0.18)}`,
                borderRadius: '14px',
                height: 44,
                width: 44,
              }}
            >
              <ShareRoundedIcon fontSize="small" />
            </IconButton>
          </Tooltip>
          {isPublisher && (
            <Box
              sx={{
                display: 'flex',
                flexBasis: { xs: '100%', sm: 'auto' },
                gap: 1.25,
                minWidth: 0,
              }}
            >
              <Button
                disabled={editLoading}
                onClick={onEdit}
                size="large"
                startIcon={
                  editLoading ? (
                    <CircularProgress color="inherit" size={18} />
                  ) : (
                    <EditRoundedIcon />
                  )
                }
                sx={ownerButtonSx}
                variant="outlined"
              >
                {t('core:app_page.edit.open', {
                  postProcess: 'capitalizeFirstChar',
                })}
              </Button>
              <Button
                onClick={onUpdate}
                size="large"
                startIcon={<UploadFileRoundedIcon />}
                sx={ownerButtonSx}
                variant="outlined"
              >
                {t('core:developer.update', {
                  postProcess: 'capitalizeFirstChar',
                })}
              </Button>
            </Box>
          )}
        </Box>
      </Box>

      <Menu
        anchorEl={shareAnchor}
        onClose={() => setShareAnchor(null)}
        open={!!shareAnchor}
      >
        <MenuItem
          onClick={() => copy(buildAppOpenLink(app?.service, app?.name))}
        >
          <ListItemIcon>
            <LinkRoundedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText
            primary={t('core:app_page.share.copy_app_link', {
              postProcess: 'capitalizeFirstChar',
            })}
            secondary={buildAppOpenLink(app?.service, app?.name)}
            secondaryTypographyProps={{
              sx: { fontSize: '12.5px', overflowWrap: 'anywhere' },
            }}
          />
        </MenuItem>
        <MenuItem
          onClick={() => copy(buildAppPageLink(app?.service, app?.name))}
        >
          <ListItemIcon>
            <AppsRoundedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText
            primary={t('core:app_page.share.copy_page_link', {
              postProcess: 'capitalizeFirstChar',
            })}
            secondary={buildAppPageLink(app?.service, app?.name)}
            secondaryTypographyProps={{
              sx: { fontSize: '12.5px', overflowWrap: 'anywhere' },
            }}
          />
        </MenuItem>
      </Menu>
    </Box>
  );
};
