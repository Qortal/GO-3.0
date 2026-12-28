import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Box, ButtonBase, Paper, Typography, useTheme } from '@mui/material';
import { alpha } from '@mui/material/styles';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import FolderRoundedIcon from '@mui/icons-material/FolderRounded';
import LanguageRoundedIcon from '@mui/icons-material/LanguageRounded';
import LinkRoundedIcon from '@mui/icons-material/LinkRounded';
import PushPinOutlinedIcon from '@mui/icons-material/PushPinOutlined';
import PushPinRoundedIcon from '@mui/icons-material/PushPinRounded';
import QrCode2RoundedIcon from '@mui/icons-material/QrCode2Rounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import ShareRoundedIcon from '@mui/icons-material/ShareRounded';
import type { SvgIconComponent } from '@mui/icons-material';
import { useStore } from 'jotai';
import { useTranslation } from 'react-i18next';
import QRCode from 'react-qr-code';
import { executeEvent } from '../../../utils/events';
import { shareLink } from '../../../utils/shareLink';
import { WEB_GATEWAY_HOST, webLinkOf } from '../../../utils/webGatewayLink';
import { ActionTile } from '../ActionTile';
import { openFolderInAppsWindow } from '../tabsHome/folderToOpen';
import type { OpenTab } from '../useOpenTabs';
import { useTopBarPin } from '../useTopBarPin';

type LinkKind = 'qortal' | 'web';

const LinkKindButton = ({
  icon: Icon,
  label,
  selected,
  onClick,
}: {
  icon: SvgIconComponent;
  label: string;
  selected: boolean;
  onClick: () => void;
}) => (
  <ButtonBase
    aria-checked={selected}
    onClick={onClick}
    role="radio"
    sx={{
      backgroundColor: selected ? 'primary.main' : 'transparent',
      borderRadius: 999,
      color: selected ? 'primary.contrastText' : 'text.secondary',
      flex: '1 1 0',
      gap: 0.75,
      height: 40,
      minWidth: 0,
      px: 1,
      transition: 'background-color 160ms ease, color 160ms ease',
    }}
  >
    <Icon sx={{ flexShrink: 0, fontSize: 18 }} />
    <Typography noWrap sx={{ fontSize: '0.82rem', fontWeight: 700 }}>
      {label}
    </Typography>
  </ButtonBase>
);

type LinkWindowProps = {
  /** The tab on screen, and the address of the page it shows. */
  tab: OpenTab | null;
  url: string;
  title: string;
  onClose: () => void;
  /** Loads the page again; missing while there is no tab to load. */
  onReload?: () => void;
  /** Room for more than the buttons is needed: the keyboard may go. */
  onNeedsRoom?: () => void;
};

/**
 * What can be done with the page on screen, under its address once that is
 * tapped: pin its app, share or copy its link, show it as a QR code, load it
 * again. The link is a qortal:// one, or turned into a web link that opens in
 * any browser, for people without Qortal. An app that is in a folder of the
 * Apps window has the folder's name here, which opens it there.
 */
export const LinkWindow = ({
  tab,
  url,
  title,
  onClose,
  onReload,
  onNeedsRoom,
}: LinkWindowProps) => {
  const theme = useTheme();
  const store = useStore();
  const { t } = useTranslation(['core']);
  const label = (key: string, values?: Record<string, string>) =>
    t(key, { ...values, postProcess: 'capitalizeFirstChar' }) as string;
  const pin = useTopBarPin(tab, url);
  const webLink = useMemo(() => webLinkOf(url), [url]);
  const [chosen, setChosen] = useState<LinkKind>('qortal');
  const [showQr, setShowQr] = useState(false);
  const qrRef = useRef<HTMLDivElement | null>(null);
  // On a low screen (landscape) it comes up below the edge.
  useEffect(() => {
    if (showQr) qrRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [showQr]);
  const kind: LinkKind = webLink ? chosen : 'qortal';
  const link = kind === 'web' && webLink ? webLink : url;
  const folder = pin?.folder ?? null;

  const copy = async () => {
    onClose();
    try {
      await navigator.clipboard.writeText(link);
      executeEvent('openGlobalSnackBar', {
        message: label('core:tabs_home.link_copied'),
        type: 'success',
      });
    } catch {
      executeEvent('openGlobalSnackBar', {
        message: label('core:tabs_home.copy_failed'),
        type: 'error',
      });
    }
  };

  const share = () => {
    // Closed first, so Android's sheet opens over the page.
    onClose();
    void shareLink(link, {
      title: title || 'Qortal',
      dialogTitle: label('core:link_window.share_link'),
    });
  };

  const openFolder = () => {
    if (!folder) return;
    onClose();
    void openFolderInAppsWindow(store, folder.id);
  };

  const line = (content: ReactNode) => (
    <Typography
      sx={{
        color: 'text.secondary',
        fontSize: '0.75rem',
        lineHeight: 1.35,
        px: 0.75,
      }}
    >
      {content}
    </Typography>
  );

  return (
    <Paper
      aria-label={label('core:link_window.title')}
      elevation={8}
      // A press on it is not one on the page or the address.
      onMouseDown={(event) => {
        // Nor does it take the keyboard down, which would move it.
        event.preventDefault();
        event.stopPropagation();
      }}
      role="dialog"
      sx={{
        backgroundColor: 'background.paper',
        backgroundImage: 'none',
        border: 1,
        borderColor: 'divider',
        borderRadius: '20px',
        display: 'flex',
        flexDirection: 'column',
        gap: 1,
        left: 0,
        maxHeight:
          'calc(100dvh - 100% - 20px - var(--safe-area-inset-top, 0px))',
        maxWidth: 440,
        ml: 'auto',
        overflowY: 'auto',
        overscrollBehavior: 'contain',
        p: 1.25,
        position: 'absolute',
        right: 0,
        top: 'calc(100% + 6px)',
        zIndex: 2,
      }}
    >
      {webLink ? (
        <>
          <Box
            aria-label={label('core:link_window.kind')}
            role="radiogroup"
            sx={{
              backgroundColor: alpha(theme.palette.text.primary, 0.06),
              borderRadius: 999,
              display: 'flex',
              flexShrink: 0,
              gap: 0.5,
              p: 0.5,
            }}
          >
            <LinkKindButton
              icon={LinkRoundedIcon}
              label={label('core:link_window.qortal_link')}
              onClick={() => setChosen('qortal')}
              selected={kind === 'qortal'}
            />
            <LinkKindButton
              icon={LanguageRoundedIcon}
              label={label('core:link_window.web_link')}
              onClick={() => setChosen('web')}
              selected={kind === 'web'}
            />
          </Box>
          {line(
            kind === 'web'
              ? label('core:link_window.web_hint', { host: WEB_GATEWAY_HOST })
              : label('core:link_window.qortal_hint')
          )}
        </>
      ) : null}

      <Box
        sx={{
          display: 'grid',
          flexShrink: 0,
          gridAutoColumns: 'minmax(0, 1fr)',
          gridAutoFlow: 'column',
          // Five names side by side need the width, in some languages.
          mx: -0.75,
        }}
      >
        {pin ? (
          <ActionTile
            icon={pin.pinned ? PushPinRoundedIcon : PushPinOutlinedIcon}
            label={label(pin.pinned ? 'core:action.unpin' : 'core:action.pin')}
            onClick={pin.toggle}
            pressed={pin.pinned}
          />
        ) : null}
        <ActionTile
          icon={ShareRoundedIcon}
          label={label('core:link_window.share')}
          onClick={share}
        />
        <ActionTile
          icon={ContentCopyRoundedIcon}
          label={label('core:action.copy')}
          onClick={() => void copy()}
        />
        <ActionTile
          icon={QrCode2RoundedIcon}
          label={label('core:link_window.qr_code')}
          onClick={() => {
            if (!showQr) onNeedsRoom?.();
            setShowQr((shown) => !shown);
          }}
          pressed={showQr}
        />
        <ActionTile
          disabled={!onReload}
          icon={RefreshRoundedIcon}
          label={label('core:link_window.reload')}
          onClick={() => {
            onReload?.();
            onClose();
          }}
        />
      </Box>

      {showQr ? (
        <Box
          data-testid="link-qr-code"
          ref={qrRef}
          sx={{
            alignItems: 'center',
            display: 'flex',
            flexDirection: 'column',
            flexShrink: 0,
            gap: 1,
            py: 0.5,
          }}
        >
          {/* Cameras read it dark on white, in the dark theme too. */}
          <Box
            sx={{
              backgroundColor: 'common.white',
              borderRadius: '16px',
              display: 'flex',
              p: 1.75,
            }}
          >
            <QRCode
              bgColor={theme.palette.common.white}
              fgColor={theme.palette.common.black}
              level="M"
              size={190}
              value={link}
            />
          </Box>
          <Typography
            sx={{
              color: 'text.secondary',
              fontSize: '0.72rem',
              maxWidth: '100%',
              overflowWrap: 'anywhere',
              textAlign: 'center',
            }}
          >
            {link}
          </Typography>
        </Box>
      ) : null}

      {folder ? (
        <ButtonBase
          aria-label={label('core:tabs_home.open_folder', {
            name: folder.name,
          })}
          onClick={openFolder}
          sx={{
            backgroundColor: alpha(theme.palette.text.primary, 0.05),
            borderRadius: '14px',
            flexShrink: 0,
            gap: 1.25,
            justifyContent: 'flex-start',
            minHeight: 48,
            px: 1.5,
            textAlign: 'left',
            '&:active': {
              backgroundColor: alpha(theme.palette.text.primary, 0.1),
            },
          }}
        >
          <FolderRoundedIcon
            sx={{ color: 'primary.main', flexShrink: 0, fontSize: 22 }}
          />
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography noWrap sx={{ fontSize: '0.88rem', fontWeight: 700 }}>
              {folder.name}
            </Typography>
            <Typography
              noWrap
              sx={{ color: 'text.secondary', fontSize: '0.72rem' }}
            >
              {label('core:link_window.in_folder')}
            </Typography>
          </Box>
          <ChevronRightRoundedIcon
            sx={{ color: 'text.secondary', flexShrink: 0, fontSize: 22 }}
          />
        </ButtonBase>
      ) : null}
    </Paper>
  );
};
