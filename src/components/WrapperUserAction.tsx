import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Popover,
  Button,
  Box,
  Divider,
  ListItemIcon,
  ListItemText,
  MenuItem,
  useTheme,
} from '@mui/material';
import ChatBubbleOutlineRoundedIcon from '@mui/icons-material/ChatBubbleOutlineRounded';
import AccountBalanceWalletRoundedIcon from '@mui/icons-material/AccountBalanceWalletRounded';
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import PersonSearchRoundedIcon from '@mui/icons-material/PersonSearchRounded';
import { executeEvent } from '../utils/events';
import { useBlockUserToggle } from '../hooks/useBlockUserToggle';
import { useLongPress } from '../hooks/useLongPress';
import { useMountOnceOpened } from '../hooks/useMountOnceOpened';
import { useTranslation } from 'react-i18next';
import { CustomStyledMenu } from './ContextMenu';
import { ReticulumUserCard } from './Chat/ReticulumUserCard';
import type { ReticulumUserCardData } from './Chat/ReticulumUserCard';
import { ReticulumBlockUserAction } from './Chat/ReticulumBlockUserAction';
import { ReticulumHideUserAction } from './Chat/ReticulumHideUserAction';

export const WrapperUserAction = ({
  children,
  address,
  name,
  disabled,
  reticulumMenu = false,
  reticulumUserCard,
  reticulumSilenceContext,
  trigger = 'click',
  fullWidth = false,
}) => {
  const theme = useTheme();
  const { t } = useTranslation(['auth', 'core', 'group', 'question']);
  const [anchorEl, setAnchorEl] = useState(null);
  const [cardAnchorEl, setCardAnchorEl] = useState(null);
  // Mounted on first opening: every message's avatar and name carry one, and
  // a closed card still ran its hooks and built its JSX with each render.
  // Once opened it stays, so its avatar preview can outlive the card.
  const cardMounted = useMountOnceOpened(Boolean(cardAnchorEl));
  const cardInstanceId = useRef(
    crypto.randomUUID?.() || `user-card-${Math.random()}`
  );

  const handleOpen = (event) => {
    if (trigger === 'contextMenu') event.preventDefault();
    event.stopPropagation(); // Prevent parent onClick from firing
    setAnchorEl(event.currentTarget);
  };

  // Handle closing the Popover
  const handleClose = useCallback(() => {
    setAnchorEl(null);
  }, []);

  const handleCardOpen = (event) => {
    event.stopPropagation();
    window.dispatchEvent(
      new CustomEvent('reticulum-user-card-open', {
        detail: cardInstanceId.current,
      })
    );
    setCardAnchorEl(event.currentTarget);
  };

  const handleCardClose = useCallback(() => {
    setCardAnchorEl(null);
  }, []);

  const wrapperRef = useRef<HTMLElement | null>(null);
  // The context-menu variant is unreachable by touch, so holding opens it.
  const longPress = useLongPress(
    () => {
      if (wrapperRef.current) setAnchorEl(wrapperRef.current);
    },
    { enabled: trigger === 'contextMenu', stopPropagation: true }
  );

  useEffect(() => {
    const closeOtherUserCards = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== cardInstanceId.current) {
        setCardAnchorEl(null);
      }
    };

    window.addEventListener('reticulum-user-card-open', closeOtherUserCards);
    return () => {
      window.removeEventListener(
        'reticulum-user-card-open',
        closeOtherUserCards
      );
    };
  }, []);

  // Determine if the popover is open
  const open = Boolean(anchorEl);
  const id = open ? address || name : undefined;

  if (disabled) {
    return children;
  }

  return (
    <>
      <Box
        ref={wrapperRef}
        {...(trigger === 'contextMenu' ? longPress : {})}
        onClick={
          reticulumUserCard && trigger !== 'hover'
            ? handleCardOpen
            : trigger === 'click'
              ? handleOpen
              : undefined
        }
        onContextMenu={trigger === 'contextMenu' ? handleOpen : undefined}
        onMouseEnter={
          reticulumUserCard && trigger === 'hover' ? handleCardOpen : undefined
        }
        sx={{
          alignItems: 'center',
          alignSelf: fullWidth ? 'stretch' : 'flex-start',
          cursor: 'pointer',
          display: fullWidth ? 'flex' : 'inline-flex',
          height: fullWidth ? 'auto' : 'fit-content',
          justifyContent: 'center',
          maxHeight: '100%', // Prevent flex shrink behavior in a flex container
          maxWidth: '100%', // Optional: Limit the width to avoid overflow
          padding: 0,
          width: fullWidth ? '100%' : 'fit-content',
        }}
      >
        {/* Render the child without altering dimensions */}
        {children}
      </Box>

      {reticulumUserCard && cardMounted && (
        <ReticulumUserCard
          anchorEl={cardAnchorEl}
          data={reticulumUserCard}
          onClose={handleCardClose}
          silenceContext={reticulumSilenceContext}
        />
      )}

      {/* Reticulum uses the same menu surface as the group controls. */}
      {open &&
        (reticulumMenu ? (
          <CustomStyledMenu
            id={id}
            reticulumMenu
            open={open}
            anchorEl={anchorEl}
            onClose={handleClose}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
            transformOrigin={{ vertical: 'top', horizontal: 'left' }}
            slotProps={{
              paper: {
                onClick: (event) => event.stopPropagation(),
                sx: {
                  // User actions intentionally keep their lighter surface.
                  backgroundColor: `${theme.palette.background.paper} !important`,
                  overflow: 'hidden',
                },
              },
            }}
          >
            <Box sx={{ display: 'flex', flexDirection: 'column' }}>
              {/* Option 1: Message */}
              <MenuItem
                onClick={() => {
                  handleClose();
                  setTimeout(() => {
                    executeEvent('openDirectMessageInternal', {
                      address,
                      name,
                    });
                  }, 200);
                }}
                sx={reticulumMenuItemSx}
              >
                <ListItemIcon>
                  <ChatBubbleOutlineRoundedIcon />
                </ListItemIcon>
                <ListItemText primary="Send Message" />
              </MenuItem>

              <MenuItem
                onClick={() => {
                  executeEvent('openPaymentInternal', { address, name });
                  handleClose();
                }}
                sx={reticulumMenuItemSx}
              >
                <ListItemIcon>
                  <AccountBalanceWalletRoundedIcon />
                </ListItemIcon>
                <ListItemText primary="Send QORT" />
              </MenuItem>

              <MenuItem
                onClick={() => {
                  navigator.clipboard.writeText(address || '');
                  handleClose();
                }}
                sx={reticulumMenuItemSx}
              >
                <ListItemIcon>
                  <ContentCopyRoundedIcon />
                </ListItemIcon>
                <ListItemText primary="Copy Address" />
              </MenuItem>

              <MenuItem
                onClick={() => {
                  executeEvent('openUserLookupDrawer', {
                    addressOrName: name || address,
                  });
                  handleClose();
                }}
                sx={reticulumMenuItemSx}
              >
                <ListItemIcon>
                  <PersonSearchRoundedIcon />
                </ListItemIcon>
                <ListItemText primary="User Details" />
              </MenuItem>

              {reticulumSilenceContext && (
                <Divider
                  sx={{ borderColor: theme.palette.divider, my: 0.45 }}
                />
              )}
              {reticulumSilenceContext && (
                <ReticulumHideUserAction
                  handleClose={handleClose}
                  address={address}
                  context={reticulumSilenceContext}
                  menuItemSx={reticulumMenuItemSx}
                />
              )}
              {address && (
                <ReticulumBlockUserAction
                  handleClose={handleClose}
                  address={address}
                  menuItemSx={reticulumMenuItemSx}
                  name={name}
                />
              )}
            </Box>
          </CustomStyledMenu>
        ) : (
          <Popover
            id={id}
            open={open}
            anchorEl={anchorEl}
            onClose={handleClose}
            anchorOrigin={{
              vertical: 'bottom',
              horizontal: 'center',
            }}
            transformOrigin={{
              vertical: 'top',
              horizontal: 'center',
            }}
            slotProps={{
              paper: {
                onClick: (event) => event.stopPropagation(),
              },
            }}
          >
            <Box
              sx={{ display: 'flex', flexDirection: 'column', gap: 1, p: 2 }}
            >
              {/* Option 1: Message */}
              <Button
                variant="text"
                onClick={() => {
                  handleClose();
                  setTimeout(() => {
                    executeEvent('openDirectMessageInternal', {
                      address,
                      name,
                    });
                  }, 200);
                }}
                sx={{
                  color: theme.palette.text.primary,
                  justifyContent: 'flex-start',
                }}
              >
                {t('core:message.message', {
                  postProcess: 'capitalizeFirstChar',
                })}
              </Button>

              {/* Option 2: Send QORT */}
              <Button
                variant="text"
                onClick={() => {
                  executeEvent('openPaymentInternal', {
                    address,
                    name,
                  });
                  handleClose();
                }}
                sx={{
                  color: theme.palette.text.primary,
                  justifyContent: 'flex-start',
                }}
              >
                {t('core:action.send_qort', {
                  postProcess: 'capitalizeFirstChar',
                })}
              </Button>

              <Button
                variant="text"
                onClick={() => {
                  navigator.clipboard.writeText(address || '');
                  handleClose();
                }}
                sx={{
                  color: theme.palette.text.primary,
                  justifyContent: 'flex-start',
                }}
              >
                {t('auth:action.copy_address', {
                  postProcess: 'capitalizeFirstChar',
                })}
              </Button>

              <Button
                variant="text"
                onClick={() => {
                  executeEvent('openUserLookupDrawer', {
                    addressOrName: name || address,
                  });
                  handleClose();
                }}
                sx={{
                  color: theme.palette.text.primary,
                  justifyContent: 'flex-start',
                }}
              >
                {t('core:user_lookup', {
                  postProcess: 'capitalizeFirstChar',
                })}
              </Button>

              <BlockUser
                handleClose={handleClose}
                address={address}
                name={name}
              />
            </Box>
          </Popover>
        ))}
    </>
  );
};

const reticulumMenuItemSx = {
  borderRadius: '6px',
  fontSize: 13,
  fontWeight: 600,
  minHeight: 36,
  px: 1,
  py: 0.65,
  transition: 'background-color 120ms ease',
  '&:hover': { backgroundColor: 'action.hover' },
  '& .MuiListItemIcon-root': {
    color: 'text.secondary',
    minWidth: 30,
  },
  '& .MuiSvgIcon-root': { fontSize: 18 },
};

const BlockUser = ({ address, name, handleClose }) => {
  const theme = useTheme();
  const { canBlock, label, toggleBlock } = useBlockUserToggle(
    address,
    name,
    handleClose
  );
  if (!canBlock) return null;

  return (
    <Button
      variant="text"
      onClick={() => void toggleBlock()}
      sx={{
        color: theme.palette.text.primary,
        justifyContent: 'flex-start',
      }}
    >
      {label}
    </Button>
  );
};
