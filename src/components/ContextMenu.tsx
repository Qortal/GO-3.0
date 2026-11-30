import { useState, useRef, useMemo, useContext, useEffect } from 'react';
import {
  Box,
  Divider,
  ListItemIcon,
  Menu,
  MenuItem,
  Typography,
  styled,
  useTheme,
} from '@mui/material';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import NotificationsOffIcon from '@mui/icons-material/NotificationsOff';
import DoneAllRoundedIcon from '@mui/icons-material/DoneAllRounded';
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import LogoutRoundedIcon from '@mui/icons-material/LogoutRounded';
import UploadRoundedIcon from '@mui/icons-material/UploadRounded';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import FolderRoundedIcon from '@mui/icons-material/FolderRounded';
import ForumRoundedIcon from '@mui/icons-material/ForumRounded';
import VisibilityOffRoundedIcon from '@mui/icons-material/VisibilityOffRounded';
import { useTranslation } from 'react-i18next';
import { executeEvent } from '../utils/events';
import { BACK_PRIORITY, useAndroidBack } from '../utils/androidBack';
import { mutedGroupsAtom, txListAtom } from '../atoms/global';
import { useSetAtom } from 'jotai';
import { useParkedAtomValue } from '../hooks/useParkedAtomValue';
import { getBaseApiReact, QORTAL_APP_CONTEXT } from '../App';
import { getFee } from '../background/background.ts';
import { QORTAL_PROTOCOL } from '../constants/constants.ts';
import { CustomizedSnackbars } from './Snackbar/Snackbar';
import { openReticulumGroupAbout } from './Group/ReticulumGroupAbout';
import { GroupScoreBadge } from './Group/ReticulumGroupLevel';
import { useReticulumGroupScore } from './Group/reticulumGroupScore';
import PushPinRoundedIcon from '@mui/icons-material/PushPinRounded';
import {
  isGroupPinned,
  loadPinnedGroupIds,
  subscribePinnedGroups,
  togglePinnedGroup,
} from '../utils/pinnedGroups';
import { isGroupMuted, toggleGroupMute } from '../utils/mutedGroups';

export const CustomStyledMenu = styled(Menu, {
  shouldForwardProp: (prop) => prop !== 'reticulumMenu',
})(({ theme, reticulumMenu }) => ({
  '& .MuiPaper-root': {
    ...(reticulumMenu
      ? {
          backgroundColor: `color-mix(in srgb, ${theme.palette.background.surface} 70%, #000)`,
          backgroundImage: 'none',
          border: `1px solid ${theme.palette.divider}`,
          borderRadius: '8px',
          boxShadow: '0 12px 28px rgba(0, 0, 0, 0.28)',
          minWidth: 220,
          padding: theme.spacing(0.65),
        }
      : {
          borderRadius: '12px',
          boxShadow: '0 5px 15px rgba(0, 0, 0, 0.2)',
          padding: theme.spacing(1),
        }),
  },
  '& .MuiMenuItem-root': {
    fontSize: '13px',
    ...(reticulumMenu
      ? {
          borderRadius: '6px',
          fontWeight: 600,
          minHeight: 36,
          padding: theme.spacing(0.65, 1),
          transition: 'background-color 120ms ease',
          // Finger-sized items on phones, as in the message menu.
          [theme.breakpoints.down('md')]: {
            minHeight: 44,
            '& .MuiSvgIcon-root': { fontSize: 22 },
          },
        }
      : { transition: '0.3s background-color' }),
    '&:hover': {
      backgroundColor: theme.palette.action.hover,
    },
  },
}));

const ReticulumMenuGroupScore = ({
  groupId,
  isPublic,
}: {
  groupId?: string | number;
  isPublic: boolean;
}) => {
  const score = useReticulumGroupScore(groupId, isPublic);
  if (!score) return null;
  return (
    <Box sx={{ px: 0.15, pt: 0.25 }}>
      <GroupScoreBadge score={score} size="menu" />
    </Box>
  );
};

export const ContextMenu = ({
  children,
  groupId,
  getUserSettings,
  myAddress = '',
  onMenuOpenChange,
  openOnClick = false,
  disabled = false,
  reticulumGroup = null,
  onChangeAvatar,
  onCreateCategory,
  onCreateChannel,
  onOpenHiddenUsers,
  showGroupInfo = true,
  showStandardActions = true,
}) => {
  const [menuPosition, setMenuPosition] = useState(null);
  const [groupInfo, setGroupInfo] = useState(null);
  const [openSnack, setOpenSnack] = useState(false);
  const [infoSnack, setInfoSnack] = useState(null);
  const longPressTimeout = useRef(null);
  const touchOrigin = useRef<{ x: number; y: number } | null>(null);
  const preventClick = useRef(false);
  const suppressContextMenuUntil = useRef(0);
  const menuOpenedAt = useRef(0);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const menuInstanceIdRef = useRef(
    crypto.randomUUID?.() || `group-menu-${Math.random()}`
  );
  const theme = useTheme();
  // Parked reader (see useParkedAtomValue): with jotai's own, every group
  // row's menu rendered again on each return to the parked Chat section.
  const mutedGroups = useParkedAtomValue(mutedGroupsAtom);
  const setMutedGroups = useSetAtom(mutedGroupsAtom);
  const setTxList = useSetAtom(txListAtom);
  const { show } = useContext(QORTAL_APP_CONTEXT);
  const { t } = useTranslation(['core', 'group', 'reticulum']);
  const isMenuOpen = Boolean(menuPosition);

  /**
   * The menu pops up directly under the finger, so the click that fires when
   * the long press is released lands on whichever row happens to be there —
   * silently running a menu action and closing the menu again. Keep the whole
   * popup inert until that stray click has come and gone.
   */
  const [menuArmed, setMenuArmed] = useState(false);
  useEffect(() => {
    if (!isMenuOpen) {
      setMenuArmed(false);
      return;
    }
    const timer = setTimeout(() => setMenuArmed(true), 400);
    return () => clearTimeout(timer);
  }, [isMenuOpen]);

  /**
   * The popup's own backdrop does not reliably register taps in the Android
   * WebView, which left the menu stuck open. Watch for a pointer landing
   * outside the menu surface instead.
   */
  useEffect(() => {
    if (!isMenuOpen || !menuArmed) return undefined;
    const dismissOnOutsidePointer = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      // Menu paper, or the About Group body portal (not MUI Paper).
      if (
        target?.closest('.MuiPaper-root') ||
        target?.closest('[data-reticulum-group-about]')
      ) {
        return;
      }
      setMenuPosition(null);
    };
    document.addEventListener('pointerdown', dismissOnOutsidePointer, true);
    return () =>
      document.removeEventListener(
        'pointerdown',
        dismissOnOutsidePointer,
        true
      );
  }, [isMenuOpen, menuArmed]);

  const isMuted = useMemo(
    () => isGroupMuted(mutedGroups, groupId),
    [mutedGroups, groupId]
  );

  const [pinned, setPinned] = useState(() => isGroupPinned(groupId));
  useEffect(() => {
    void loadPinnedGroupIds().then(() => setPinned(isGroupPinned(groupId)));
    return subscribePinnedGroups(() => setPinned(isGroupPinned(groupId)));
  }, [groupId]);

  const handleContextMenu = (event) => {
    if (disabled) return;
    if (!wrapperRef.current?.contains(event.target)) return;
    event.preventDefault();
    event.stopPropagation();

    preventClick.current = true;

    // Android fires its own `contextmenu` a moment after our long-press timer
    // already opened the menu. Without this window that native event lands on
    // the toggle below and snaps the menu shut again, which reads as "long
    // press only works sometimes".
    if (Date.now() < suppressContextMenuUntil.current) return;

    if (menuPosition) {
      setMenuPosition(null);
      return;
    }

    executeEvent('reticulumGroupContextMenuOpened', {
      instanceId: menuInstanceIdRef.current,
    });

    menuOpenedAt.current = Date.now();
    setMenuPosition({
      mouseX: event.clientX,
      mouseY: event.clientY,
    });
  };

  const handleClick = (event) => {
    if (disabled || !openOnClick) return;
    event.preventDefault();
    event.stopPropagation();
    const bounds = event.currentTarget.getBoundingClientRect();
    executeEvent('reticulumGroupContextMenuOpened', {
      instanceId: menuInstanceIdRef.current,
    });
    menuOpenedAt.current = Date.now();
    setMenuPosition({
      mouseX: bounds.left,
      mouseY: bounds.bottom + 4,
    });
  };

  const handleTouchStart = (event) => {
    if (disabled) return;
    const touch = event.touches[0];
    if (!touch) return;
    touchOrigin.current = { x: touch.clientX, y: touch.clientY };
    longPressTimeout.current = setTimeout(() => {
      longPressTimeout.current = null;
      preventClick.current = true;
      suppressContextMenuUntil.current = Date.now() + 1200;
      executeEvent('reticulumGroupContextMenuOpened', {
        instanceId: menuInstanceIdRef.current,
      });
      menuOpenedAt.current = Date.now();
      setMenuPosition({
        mouseX: touchOrigin.current?.x ?? touch.clientX,
        mouseY: touchOrigin.current?.y ?? touch.clientY,
      });
    }, 450);
  };

  // Scrolling a list must not arm the menu, so bail as soon as the finger
  // travels beyond a small slop radius.
  const handleTouchMove = (event) => {
    if (!longPressTimeout.current) return;
    const touch = event.touches[0];
    const origin = touchOrigin.current;
    if (!touch || !origin) return;
    if (
      Math.abs(touch.clientX - origin.x) > 10 ||
      Math.abs(touch.clientY - origin.y) > 10
    ) {
      clearTimeout(longPressTimeout.current);
      longPressTimeout.current = null;
    }
  };

  const handleTouchEnd = (event) => {
    clearTimeout(longPressTimeout.current);
    longPressTimeout.current = null;
    touchOrigin.current = null;

    if (preventClick.current) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  /**
   * `preventDefault` on touchend is not enough to stop the synthetic click on
   * every Android WebView, and letting it through activates whatever the row
   * does on tap — which closes the list and takes the just-opened menu with it.
   * Swallowing the click in the capture phase is the reliable guard.
   */
  const handleClickCapture = (event) => {
    if (!preventClick.current) return;
    preventClick.current = false;
    event.preventDefault();
    event.stopPropagation();
  };

  const handleSetGroupMute = () => {
    try {
      const value = toggleGroupMute(mutedGroups, groupId);
      // Alerts read this list: mute takes effect now, not after the reload
      // below (which some callers skip).
      setMutedGroups(value);
      window
        .sendMessage('addUserSettings', {
          keyValue: {
            key: 'mutedGroups',
            value,
          },
        })
        .then((response) => {
          if (response?.error) {
            console.error('Error adding user settings:', response.error);
          }
        })
        .catch((error) => {
          console.error(
            'Failed to add user settings:',
            error.message || 'An error occurred'
          );
        });

      setTimeout(() => {
        getUserSettings();
      }, 400);
    } catch (error) {
      console.error('Failed to update muted groups:', error);
    }
  };

  /**
   * Lifting the finger after a long press dispatches a synthetic click, and by
   * then the menu's own backdrop is what sits under that point — so the menu
   * dismisses itself the instant it appears. Ignore a backdrop dismiss that
   * arrives before the user could plausibly have aimed at it.
   */
  const handleMenuClose = (event?, reason?: string) => {
    if (reason === 'backdropClick' && Date.now() - menuOpenedAt.current < 500) {
      return;
    }
    handleClose(event);
  };

  const handleClose = (e?) => {
    e?.preventDefault?.();
    e?.stopPropagation?.();
    // A backdrop dismiss never reaches the wrapper, so the guard armed by the
    // long press would otherwise stay latched and eat the next real tap.
    preventClick.current = false;
    suppressContextMenuUntil.current = 0;
    setMenuPosition(null);
  };

  useAndroidBack(
    () => {
      handleClose();
      return true;
    },
    { priority: BACK_PRIORITY.dialog, enabled: isMenuOpen }
  );

  useEffect(() => {
    if (!reticulumGroup) return undefined;
    const closeOtherGroupMenu = (event: CustomEvent) => {
      if (event.detail?.instanceId === menuInstanceIdRef.current) return;
      // Each group row is wrapped by more than one menu instance (the rail and
      // the list both stay mounted), so the "close the others" broadcast can
      // land on the menu that is in the middle of opening. Never let a stray
      // broadcast close a menu the user just summoned.
      if (Date.now() - menuOpenedAt.current < 600) return;
      setMenuPosition(null);
    };
    document.addEventListener(
      'reticulumGroupContextMenuOpened',
      closeOtherGroupMenu as EventListener
    );
    return () => {
      document.removeEventListener(
        'reticulumGroupContextMenuOpened',
        closeOtherGroupMenu as EventListener
      );
    };
  }, [reticulumGroup]);

  // Tells the row only of a change. Sending the false on mount and on every
  // show of the parked Chat section rendered every row again. The false sent
  // on a hide or unmount counts as told, so a menu still open on the next
  // show is reported open again.
  const reportedMenuOpenRef = useRef(false);
  useEffect(() => {
    if (reportedMenuOpenRef.current !== isMenuOpen) {
      reportedMenuOpenRef.current = isMenuOpen;
      onMenuOpenChange?.(isMenuOpen);
    }
    return () => {
      if (!reportedMenuOpenRef.current) return;
      reportedMenuOpenRef.current = false;
      onMenuOpenChange?.(false);
    };
  }, [isMenuOpen, onMenuOpenChange]);

  useEffect(() => {
    if (!menuPosition || !reticulumGroup) return undefined;
    const closeOnOutsideRightClick = (event: MouseEvent) => {
      if (wrapperRef.current?.contains(event.target as Node)) return;
      event.preventDefault();
      setMenuPosition(null);
    };
    document.addEventListener('contextmenu', closeOnOutsideRightClick, true);
    return () => {
      document.removeEventListener(
        'contextmenu',
        closeOnOutsideRightClick,
        true
      );
    };
  }, [menuPosition, reticulumGroup]);

  useEffect(() => {
    if (!menuPosition || !reticulumGroup?.groupId) return undefined;
    const controller = new AbortController();
    fetch(`${getBaseApiReact()}/groups/${reticulumGroup.groupId}`, {
      signal: controller.signal,
    })
      .then((response) => {
        if (!response.ok) throw new Error('Unable to load group information');
        return response.json();
      })
      .then((data) => setGroupInfo(data))
      .catch((error) => {
        if (error?.name !== 'AbortError') {
          console.error('Failed to load group information:', error);
        }
      });
    return () => controller.abort();
  }, [menuPosition, reticulumGroup?.groupId]);

  const displayedGroupInfo = useMemo(
    () => ({
      ...reticulumGroup,
      ...groupInfo,
      groupId: groupInfo?.groupId ?? reticulumGroup?.groupId ?? groupId,
      groupName:
        groupInfo?.groupName ??
        reticulumGroup?.groupName ??
        reticulumGroup?.name ??
        t('reticulum:group_fallback_name'),
      memberCount: groupInfo?.memberCount ?? reticulumGroup?.memberCount ?? '-',
    }),
    [groupId, groupInfo, reticulumGroup, t]
  );
  const isGroupOwner =
    reticulumGroup?.isOwner === true ||
    Boolean(
      myAddress &&
      displayedGroupInfo?.owner &&
      displayedGroupInfo.owner === myAddress
    );
  const isClosedGroup =
    displayedGroupInfo?.isOpen === false ||
    Number(displayedGroupInfo?.groupType) === 1 ||
    displayedGroupInfo?.groupType === 'CLOSED';
  const groupTypeLabel = t(
    isClosedGroup ? 'reticulum:group_type.closed' : 'reticulum:group_type.open',
    { postProcess: 'capitalizeFirstChar' }
  );

  const copyInviteLink = async (event) => {
    handleClose(event);
    try {
      const link = `${QORTAL_PROTOCOL}use-group/action-join/groupid-${displayedGroupInfo.groupId}`;
      await navigator.clipboard.writeText(link);
      setInfoSnack({
        type: 'success',
        message: t('group:context_menu.invite_link_copied'),
      });
      setOpenSnack(true);
    } catch (error) {
      setInfoSnack({
        type: 'error',
        message: t('group:context_menu.invite_link_copy_failed'),
      });
      setOpenSnack(true);
    }
  };

  const leaveGroup = async (event) => {
    handleClose(event);
    try {
      const fee = await getFee('LEAVE_GROUP');
      await show({
        message: t('core:message.question.perform_transaction', {
          action: 'LEAVE_GROUP',
          postProcess: 'capitalizeFirstChar',
        }),
        publishFee: `${fee.fee} QORT`,
      });
      // A failure can come back as `{ error: undefined, message }` (see
      // sendMessageBackground), as in AddGroupList's join.
      const response = (await window.sendMessage('leaveGroup', {
        groupId: displayedGroupInfo.groupId,
        approvedFee: fee.fee,
      })) as
        | { error?: string; message?: string; [key: string]: unknown }
        | undefined;
      if (response?.error || response?.message) {
        throw new Error(response.error || response.message);
      }
      setTxList((previous) => [
        {
          ...response,
          type: 'leave-group',
          label: t('group:message.success.group_leave_name', {
            group_name: displayedGroupInfo.groupName,
            postProcess: 'capitalizeFirstChar',
          }),
          labelDone: t('group:message.success.group_leave_label', {
            group_name: displayedGroupInfo.groupName,
            postProcess: 'capitalizeFirstChar',
          }),
          done: false,
          groupId: displayedGroupInfo.groupId,
        },
        ...previous,
      ]);
      setInfoSnack({
        type: 'success',
        message: t('group:message.success.group_leave', {
          postProcess: 'capitalizeFirstChar',
        }),
      });
      setOpenSnack(true);
    } catch (error) {
      if (error?.message) {
        setInfoSnack({ type: 'error', message: error.message });
        setOpenSnack(true);
      }
    }
  };

  return (
    <>
      {/*
        Click-capture must NOT wrap the Menu. Menu content is portaled to
        document.body but still a React child — a capture handler on a common
        ancestor swallows the first tap on every MenuItem (including About).
      */}
      <div
        ref={wrapperRef}
        onContextMenu={handleContextMenu}
        onClick={handleClick}
        onClickCapture={handleClickCapture}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        style={{
          width: '100%',
          height: '100%',
          // Android's own selection callout hijacks the hold otherwise.
          WebkitTouchCallout: 'none',
          WebkitUserSelect: 'none',
          userSelect: 'none',
        }}
      >
        {children}
      </div>

      <CustomStyledMenu
        reticulumMenu={Boolean(reticulumGroup)}
        disableAutoFocus
        disableAutoFocusItem
        disableEnforceFocus
        disableRestoreFocus
        open={!!menuPosition}
        onClose={handleMenuClose}
        sx={{ pointerEvents: menuArmed ? 'auto' : 'none' }}
        anchorReference="anchorPosition"
        anchorPosition={
          menuPosition
            ? { top: menuPosition.mouseY, left: menuPosition.mouseX }
            : undefined
        }
        onClick={(e) => {
          e.stopPropagation();
        }}
      >
        {showStandardActions && [
          <MenuItem
            key="mark-group-read"
            onClick={(e) => {
              handleClose(e);
              executeEvent('markAsRead', { groupId });
            }}
          >
            <ListItemIcon sx={{ minWidth: '32px' }}>
              <MailOutlineIcon
                sx={{ color: theme.palette.text.primary }}
                fontSize="small"
              />
            </ListItemIcon>
            <Typography variant="inherit" sx={{ fontSize: '14px' }}>
              {t('group:context_menu.mark_as_read')}
            </Typography>
          </MenuItem>,
          <MenuItem
            key="pin-group"
            onClick={(e) => {
              handleClose(e);
              void togglePinnedGroup(groupId).then(setPinned);
            }}
          >
            <ListItemIcon sx={{ minWidth: '32px' }}>
              <PushPinRoundedIcon
                fontSize="small"
                sx={{
                  color: pinned
                    ? theme.palette.primary.main
                    : theme.palette.text.primary,
                }}
              />
            </ListItemIcon>
            <Typography
              variant="inherit"
              sx={{
                fontSize: '14px',
                color: pinned ? theme.palette.primary.main : undefined,
              }}
            >
              {pinned
                ? t('group:context_menu.unpin_group', {
                    defaultValue: 'Unpin group',
                  })
                : t('group:context_menu.pin_group', {
                    defaultValue: 'Pin group',
                  })}
            </Typography>
          </MenuItem>,
          <MenuItem
            key="mute-group"
            onClick={(e) => {
              handleClose(e);
              handleSetGroupMute();
            }}
          >
            <ListItemIcon sx={{ minWidth: '32px' }}>
              <NotificationsOffIcon
                fontSize="small"
                sx={{
                  color: isMuted ? 'red' : theme.palette.text.primary,
                }}
              />
            </ListItemIcon>
            <Typography
              variant="inherit"
              sx={{ fontSize: '14px', color: isMuted && 'red' }}
            >
              {isMuted
                ? t('group:context_menu.unmute_push_notifications')
                : t('group:context_menu.mute_push_notifications')}
            </Typography>
          </MenuItem>,
          <MenuItem
            key="mark-all-groups-read"
            onClick={(e) => {
              handleClose(e);
              executeEvent('markAllMemberGroupsRead', {});
            }}
          >
            <ListItemIcon sx={{ minWidth: '32px' }}>
              <DoneAllRoundedIcon
                fontSize="small"
                sx={{ color: theme.palette.text.primary }}
              />
            </ListItemIcon>
            <Typography variant="inherit" sx={{ fontSize: '14px' }}>
              {t('group:context_menu.mark_all_read')}
            </Typography>
          </MenuItem>,
        ]}
        {reticulumGroup && (
          <MenuItem onClick={copyInviteLink}>
            <ListItemIcon sx={{ minWidth: '32px' }}>
              <ContentCopyRoundedIcon fontSize="small" />
            </ListItemIcon>
            <Typography variant="inherit" sx={{ fontSize: '14px' }}>
              {t('reticulum:copy_invite_link', {
                postProcess: 'capitalizeFirstChar',
              })}
            </Typography>
          </MenuItem>
        )}
        {reticulumGroup && isGroupOwner && onChangeAvatar && (
          <MenuItem
            onClick={(event) => {
              handleClose(event);
              onChangeAvatar();
            }}
          >
            <ListItemIcon sx={{ minWidth: '32px' }}>
              <UploadRoundedIcon fontSize="small" />
            </ListItemIcon>
            <Typography variant="inherit" sx={{ fontSize: '14px' }}>
              {t('group:context_menu.change_group_avatar')}
            </Typography>
          </MenuItem>
        )}
        {reticulumGroup && onCreateChannel && (
          <MenuItem
            onClick={(event) => {
              handleClose(event);
              onCreateChannel();
            }}
          >
            <ListItemIcon sx={{ minWidth: '32px' }}>
              <ForumRoundedIcon fontSize="small" />
            </ListItemIcon>
            <Typography variant="inherit" sx={{ fontSize: '14px' }}>
              {t('group:context_menu.create_channel')}
            </Typography>
          </MenuItem>
        )}
        {reticulumGroup && onCreateCategory && (
          <MenuItem
            onClick={(event) => {
              handleClose(event);
              onCreateCategory();
            }}
          >
            <ListItemIcon sx={{ minWidth: '32px' }}>
              <FolderRoundedIcon fontSize="small" />
            </ListItemIcon>
            <Typography variant="inherit" sx={{ fontSize: '14px' }}>
              {t('group:context_menu.create_category')}
            </Typography>
          </MenuItem>
        )}
        {reticulumGroup && onOpenHiddenUsers && (
          <MenuItem
            onClick={(event) => {
              handleClose(event);
              onOpenHiddenUsers();
            }}
          >
            <ListItemIcon sx={{ minWidth: '32px' }}>
              <VisibilityOffRoundedIcon fontSize="small" />
            </ListItemIcon>
            <Typography variant="inherit" sx={{ fontSize: '14px' }}>
              {t('group:context_menu.hidden_users')}
            </Typography>
          </MenuItem>
        )}
        {reticulumGroup && !isGroupOwner && (
          <MenuItem onClick={leaveGroup} sx={{ color: 'error.main' }}>
            <ListItemIcon sx={{ color: 'inherit', minWidth: '32px' }}>
              <LogoutRoundedIcon fontSize="small" />
            </ListItemIcon>
            <Typography variant="inherit" sx={{ fontSize: '14px' }}>
              {t('group:context_menu.leave_group')}
            </Typography>
          </MenuItem>
        )}
        {reticulumGroup && (
          <MenuItem
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              const group = displayedGroupInfo;
              handleClose(event);
              // Jotai + event — does not rely on a listener that may remount.
              openReticulumGroupAbout(group);
            }}
            sx={{
              backgroundColor:
                theme.palette.mode === 'dark'
                  ? 'rgba(76, 141, 255, 0.12)'
                  : 'rgba(37, 99, 235, 0.1)',
              color: theme.palette.mode === 'dark' ? '#d7e6ff' : '#1e40af',
              '&:hover': {
                backgroundColor:
                  theme.palette.mode === 'dark'
                    ? 'rgba(76, 141, 255, 0.2)'
                    : 'rgba(37, 99, 235, 0.16)',
              },
            }}
          >
            <ListItemIcon
              sx={{
                color: theme.palette.mode === 'dark' ? '#a9c9ff' : '#1e40af',
                minWidth: '32px',
              }}
            >
              <InfoOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <Typography variant="inherit" sx={{ fontSize: '14px' }}>
              {t('group:context_menu.about_group')}
            </Typography>
          </MenuItem>
        )}
        {reticulumGroup && isMenuOpen && !isClosedGroup && (
          <ReticulumMenuGroupScore
            groupId={displayedGroupInfo.groupId}
            isPublic
          />
        )}
        {reticulumGroup && showGroupInfo && (
          <>
            <Divider
              sx={{
                borderColor: theme.palette.divider,
                marginX: 0.75,
                marginY: 1,
              }}
            />
            <Box
              sx={{
                display: 'grid',
                gap: 0.75,
                minWidth: 230,
                px: 1.25,
                py: 0.5,
              }}
            >
              {[
                {
                  id: 'group-name',
                  label: t('group:group.name'),
                  value: displayedGroupInfo.groupName,
                },
                {
                  id: 'members',
                  label: t('group:group.member_other'),
                  value: displayedGroupInfo.memberCount,
                },
                {
                  id: 'group-type',
                  label: t('group:group.type'),
                  value: groupTypeLabel,
                },
                {
                  id: 'group-id',
                  label: t('group:group.id'),
                  value: displayedGroupInfo.groupId,
                },
              ].map(({ id, label, value }) => (
                <Box
                  key={id}
                  sx={{
                    alignItems: 'center',
                    display: 'flex',
                    gap: 2,
                    justifyContent: 'space-between',
                  }}
                >
                  <Typography
                    sx={{
                      color: 'text.secondary',
                      fontSize: 10,
                      fontWeight: 800,
                      textTransform: 'uppercase',
                    }}
                  >
                    {label}
                  </Typography>
                  <Typography
                    title={String(value ?? '-')}
                    sx={{
                      fontSize: 12,
                      fontWeight: 700,
                      maxWidth: 145,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {value ?? '-'}
                  </Typography>
                </Box>
              ))}
            </Box>
          </>
        )}
      </CustomStyledMenu>
      <CustomizedSnackbars
        open={openSnack}
        setOpen={setOpenSnack}
        info={infoSnack}
        setInfo={setInfoSnack}
      />
    </>
  );
};
