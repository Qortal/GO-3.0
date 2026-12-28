import { useLayoutEffect, useRef, useState } from 'react';
import {
  Box,
  ButtonBase,
  Fade,
  Grow,
  Modal,
  Paper,
  Typography,
  useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import ClearAllRoundedIcon from '@mui/icons-material/ClearAllRounded';
import CreateNewFolderRoundedIcon from '@mui/icons-material/CreateNewFolderRounded';
import DriveFileRenameOutlineRoundedIcon from '@mui/icons-material/DriveFileRenameOutlineRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import FilterNoneRoundedIcon from '@mui/icons-material/FilterNoneRounded';
import FolderOffRoundedIcon from '@mui/icons-material/FolderOffRounded';
import FolderRoundedIcon from '@mui/icons-material/FolderRounded';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import LinkRoundedIcon from '@mui/icons-material/LinkRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import PushPinOutlinedIcon from '@mui/icons-material/PushPinOutlined';
import PushPinRoundedIcon from '@mui/icons-material/PushPinRounded';
import RestoreRoundedIcon from '@mui/icons-material/RestoreRounded';
import ShareRoundedIcon from '@mui/icons-material/ShareRounded';
import type { SvgIconComponent } from '@mui/icons-material';
import { useTranslation } from 'react-i18next';
import { useCloseWithGoWindows } from '../../../utils/closeGoWindows';
import {
  SAFE_AREA_BOTTOM,
  SAFE_AREA_LEFT,
  SAFE_AREA_RIGHT,
  SAFE_AREA_TOP,
} from '../../../utils/mobileSafeArea';
import { shareLink } from '../../../utils/shareLink';
import { ActionTile } from '../ActionTile';
import { isDevZipTab } from '../devMode/devModeApp';
import { MOBILE_TABS_DIALOG_Z } from '../mobileLayout';
import type { TabFolder } from '../mobileTabOrganization';
import { TabAvatar, colorFor } from '../MobileTabsOverlay.shared';
import { isPrivateAppTab } from '../privateAppTabIdentity';
import { canOpenTabAgain, type OpenTab } from '../useOpenTabs';
import { useTopBarPin } from '../useTopBarPin';
import { placeMenu } from './placeMenu';

const EDGE_PX = 12;

export type TabMenuTarget = {
  /** The tab its card shows. */
  tab: OpenTab;
  /** The card, for the menu to open at. */
  anchor: HTMLElement | null;
  /** The address of the page it is on. */
  url: string;
};

export type TabMenuActions = {
  onCloseTab: (tab: OpenTab) => void;
  onCloseOthers: (tab: OpenTab) => void;
  onCloseWindows: (tab: OpenTab) => void;
  onNewWindow: (tab: OpenTab) => void;
  onRename: (tab: OpenTab) => void;
  onChangeAddress: (tab: OpenTab) => void;
  onRestoreName: (tab: OpenTab) => void;
  onShowDetails: (tab: OpenTab) => void;
  onNewFolder: (tab: OpenTab) => void;
  onAddToFolder: (tab: OpenTab, folderId: string) => void;
  onRemoveFromFolder: (tab: OpenTab) => void;
};

type TabMenuBodyProps = {
  tab: OpenTab;
  title: string;
  url: string;
  /** How many windows its app has open. */
  windows: number;
  /** Other apps are open too. */
  hasOthers: boolean;
  hasCustomName: boolean;
  folders: TabFolder[];
  folderId: string | null;
  actions: TabMenuActions;
};

type TabMenuProps = Omit<TabMenuBodyProps, 'tab' | 'url'> & {
  target: TabMenuTarget | null;
  onClose: () => void;
};

const MenuRow = ({
  icon: Icon,
  label,
  note,
  onClick,
  expanded,
  inset,
  tone = 'primary.main',
}: {
  icon: SvgIconComponent;
  label: string;
  /** Under the label, smaller. */
  note?: string;
  onClick: () => void;
  /** For a row that has more below it: whether that shows. */
  expanded?: boolean;
  /** One of the rows below another. */
  inset?: boolean;
  tone?: string;
}) => (
  <ButtonBase
    aria-expanded={expanded}
    onClick={onClick}
    role="menuitem"
    sx={{
      gap: 1.5,
      justifyContent: 'flex-start',
      minHeight: 46,
      pl: inset ? 3.5 : 1.5,
      pr: 1.25,
      py: 0.5,
      textAlign: 'left',
      width: '100%',
      '&:active': {
        backgroundColor: (theme) => alpha(theme.palette.text.primary, 0.08),
      },
      '&:not(:first-of-type)': {
        borderTop: 1,
        borderColor: (theme) => alpha(theme.palette.text.primary, 0.06),
      },
    }}
  >
    <Icon sx={{ color: tone, flexShrink: 0, fontSize: 21 }} />
    <Box sx={{ flex: 1, minWidth: 0 }}>
      <Typography
        noWrap
        sx={{ color: 'text.primary', fontSize: '0.88rem', fontWeight: 600 }}
      >
        {label}
      </Typography>
      {note ? (
        <Typography noWrap sx={{ color: 'text.secondary', fontSize: '0.7rem' }}>
          {note}
        </Typography>
      ) : null}
    </Box>
    {expanded !== undefined ? (
      <ExpandMoreRoundedIcon
        sx={{
          color: 'text.secondary',
          flexShrink: 0,
          fontSize: 22,
          transform: expanded ? 'rotate(180deg)' : 'none',
          transition: 'transform 160ms ease',
        }}
      />
    ) : null}
  </ButtonBase>
);

function TabMenuBody({
  tab,
  title,
  url,
  windows,
  hasOthers,
  hasCustomName,
  folders,
  folderId,
  actions,
  onClose,
}: TabMenuBodyProps & { onClose: () => void }) {
  const theme = useTheme();
  const { t } = useTranslation(['core']);
  const label = (key: string, values?: Record<string, unknown>) =>
    t(key, { ...values, postProcess: 'capitalizeFirstChar' }) as string;
  const [showFolders, setShowFolders] = useState(false);

  const isInternal = Boolean(tab.internal);
  // A Dev Mode app lives in memory only: no folder, no qortal:// address.
  const isPublished = !isInternal && !isDevZipTab(tab);
  // No link opens a private app for somebody else, and no folder takes it.
  const isPublic = isPublished && !isPrivateAppTab(tab);
  const pin = useTopBarPin(isPublished ? tab : null, isPublic ? url : '');
  const folder = folders.find((item) => item.id === folderId) ?? null;
  const otherFolders = folders.filter((item) => item.id !== folderId);
  const canBeInFolder = isPublished && !isPrivateAppTab(tab);

  const run = (action: (tab: OpenTab) => void) => () => {
    onClose();
    action(tab);
  };

  return (
    <>
      <Box
        sx={{
          alignItems: 'center',
          display: 'flex',
          gap: 1.25,
          px: 0.75,
          pb: 1.25,
          pt: 0.5,
        }}
      >
        <TabAvatar
          color={colorFor(title)}
          radius={11}
          size={38}
          tab={tab}
          title={title}
        />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography noWrap sx={{ fontSize: '0.98rem', fontWeight: 700 }}>
            {title}
          </Typography>
          {isPublic ? (
            <Typography
              noWrap
              sx={{ color: 'text.secondary', fontSize: '0.72rem' }}
            >
              {url}
            </Typography>
          ) : null}
        </Box>
      </Box>

      <Box
        sx={{
          display: 'grid',
          gridAutoColumns: 'minmax(0, 1fr)',
          gridAutoFlow: 'column',
          mb: 1,
          mx: -0.5,
        }}
      >
        <ActionTile
          icon={CloseRoundedIcon}
          label={label('core:tabs_home.close_tab')}
          onClick={run(actions.onCloseTab)}
          tone="error"
        />
        {hasOthers ? (
          <ActionTile
            icon={ClearAllRoundedIcon}
            label={label('core:tabs_home.close_others')}
            onClick={run(actions.onCloseOthers)}
            tone="error"
          />
        ) : null}
        {pin ? (
          <ActionTile
            icon={pin.pinned ? PushPinRoundedIcon : PushPinOutlinedIcon}
            label={label(pin.pinned ? 'core:action.unpin' : 'core:action.pin')}
            onClick={pin.toggle}
            pressed={pin.pinned}
          />
        ) : null}
        {isPublic ? (
          <ActionTile
            icon={ShareRoundedIcon}
            label={label('core:link_window.share')}
            onClick={run(() => {
              void shareLink(url, {
                title,
                dialogTitle: label('core:link_window.share_link'),
              });
            })}
          />
        ) : null}
        {canOpenTabAgain(tab) ? (
          <ActionTile
            icon={OpenInNewRoundedIcon}
            label={label('core:tabs_home.new_window')}
            onClick={run(actions.onNewWindow)}
          />
        ) : null}
      </Box>

      <Box
        role="menu"
        sx={{
          backgroundColor: alpha(theme.palette.text.primary, 0.05),
          borderRadius: '14px',
          overflow: 'hidden',
        }}
      >
        {windows > 1 ? (
          <MenuRow
            icon={FilterNoneRoundedIcon}
            label={label('core:tabs_home.close_windows', { amount: windows })}
            onClick={run(actions.onCloseWindows)}
            tone="error.main"
          />
        ) : null}
        {canBeInFolder && folders.length > 0 ? (
          <MenuRow
            expanded={showFolders}
            icon={FolderRoundedIcon}
            label={folder ? folder.name : label('core:tabs_home.add_to_folder')}
            note={folder ? label('core:link_window.in_folder') : undefined}
            onClick={() => setShowFolders((shown) => !shown)}
          />
        ) : null}
        {showFolders
          ? otherFolders.map((item) => (
              <MenuRow
                icon={FolderRoundedIcon}
                inset
                key={item.id}
                label={item.name}
                onClick={run(() => actions.onAddToFolder(tab, item.id))}
                tone="text.secondary"
              />
            ))
          : null}
        {canBeInFolder && (showFolders || folders.length === 0) ? (
          <MenuRow
            icon={CreateNewFolderRoundedIcon}
            inset={showFolders}
            label={label('core:tabs_home.new_folder_with_tab')}
            onClick={run(actions.onNewFolder)}
          />
        ) : null}
        {showFolders && folder ? (
          <MenuRow
            icon={FolderOffRoundedIcon}
            inset
            label={label('core:tabs_home.remove_from_folder')}
            onClick={run(actions.onRemoveFromFolder)}
            tone="warning.main"
          />
        ) : null}
        <MenuRow
          icon={DriveFileRenameOutlineRoundedIcon}
          label={label('core:tabs_home.rename_tab')}
          onClick={run(actions.onRename)}
        />
        {hasCustomName ? (
          <MenuRow
            icon={RestoreRoundedIcon}
            label={label('core:tabs_home.restore_name')}
            onClick={run(actions.onRestoreName)}
          />
        ) : null}
        {isPublished ? (
          <MenuRow
            icon={LinkRoundedIcon}
            label={label('core:tabs_home.change_address')}
            onClick={run(actions.onChangeAddress)}
          />
        ) : null}
        {isPublished ? (
          <MenuRow
            icon={InfoOutlinedIcon}
            label={label('core:tabs_home.app_details')}
            onClick={run(actions.onShowDetails)}
          />
        ) : null}
      </Box>
    </>
  );
}

/**
 * What a long press on an open tab's card offers, at the card: close it or
 * the others, pin its app, share its page, open it once more; below that its
 * folder, name, address and details.
 */
export function TabMenu({ target, onClose, ...body }: TabMenuProps) {
  const { t } = useTranslation(['core']);
  useCloseWithGoWindows(Boolean(target), onClose);
  // Keeps what it shows while it fades out after a close.
  const lastRef = useRef<{ target: TabMenuTarget; body: typeof body } | null>(
    null
  );
  if (target) lastRef.current = { target, body };
  const shown = lastRef.current;

  const areaRef = useRef<HTMLDivElement | null>(null);
  const [paper, setPaper] = useState<HTMLDivElement | null>(null);
  const anchor = target?.anchor ?? null;
  useLayoutEffect(() => {
    if (!target || !paper) return undefined;
    const place = () => {
      const area = areaRef.current;
      if (!area) return;
      const { left, top } = placeMenu(
        anchor?.isConnected ? anchor.getBoundingClientRect() : null,
        // Not its box on screen: it is still growing.
        { width: paper.offsetWidth, height: paper.offsetHeight },
        area.getBoundingClientRect()
      );
      paper.style.left = `${left}px`;
      paper.style.top = `${top}px`;
    };
    place();
    // Its folders shown, the phone turned.
    const observer = new ResizeObserver(place);
    observer.observe(paper);
    if (areaRef.current) observer.observe(areaRef.current);
    return () => observer.disconnect();
  }, [anchor, paper, target]);

  return (
    <Modal
      closeAfterTransition
      onClose={onClose}
      open={Boolean(target)}
      slotProps={{
        backdrop: {
          sx: { backgroundColor: 'rgba(0, 0, 0, 0.55)' },
          transitionDuration: { enter: 130, exit: 90 },
        },
      }}
      sx={{ zIndex: MOBILE_TABS_DIALOG_Z }}
    >
      {/* The window's own transition: without one it would be gone at once.
          In it, where the menu may be: inside the status and navigation
          bars. */}
      <Fade in={Boolean(target)} timeout={{ enter: 130, exit: 90 }}>
        <Box
          ref={areaRef}
          sx={{
            bottom: `calc(${EDGE_PX}px + ${SAFE_AREA_BOTTOM})`,
            left: `calc(${EDGE_PX}px + ${SAFE_AREA_LEFT})`,
            outline: 'none',
            pointerEvents: 'none',
            position: 'absolute',
            right: `calc(${EDGE_PX}px + ${SAFE_AREA_RIGHT})`,
            top: `calc(${EDGE_PX}px + ${SAFE_AREA_TOP})`,
          }}
        >
          <Grow in={Boolean(target)} timeout={{ enter: 130, exit: 90 }}>
            <Paper
              aria-label={t('core:tabs_home.tab_options', {
                postProcess: 'capitalizeFirstChar',
              })}
              elevation={8}
              ref={setPaper}
              role="dialog"
              sx={{
                backgroundColor: 'background.paper',
                backgroundImage: 'none',
                border: 1,
                borderColor: 'divider',
                borderRadius: '20px',
                maxHeight: '100%',
                maxWidth: '100%',
                overflowY: 'auto',
                overscrollBehavior: 'contain',
                p: 1.25,
                pointerEvents: 'auto',
                position: 'absolute',
                userSelect: 'none',
                WebkitTouchCallout: 'none',
                WebkitUserSelect: 'none',
                width: 330,
              }}
            >
              {shown ? (
                <TabMenuBody
                  {...shown.body}
                  key={String(shown.target.tab.tabId ?? '')}
                  onClose={onClose}
                  tab={shown.target.tab}
                  url={shown.target.url}
                />
              ) : null}
            </Paper>
          </Grow>
        </Box>
      </Fade>
    </Modal>
  );
}
