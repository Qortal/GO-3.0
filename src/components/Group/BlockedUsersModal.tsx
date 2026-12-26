import {
  alpha,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Divider,
  IconButton,
  TextField,
  Typography,
  useTheme,
} from '@mui/material';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getBaseApiReact } from '../../App';

import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import InfoIcon from '@mui/icons-material/Info';
import LabelOutlinedIcon from '@mui/icons-material/LabelOutlined';
import ShieldOutlinedIcon from '@mui/icons-material/ShieldOutlined';

import { subscribeToEvent, unsubscribeFromEvent } from '../../utils/events';
import { listedBlocks, ownNodeKey } from '../../lib/blocking/blockedUsers';
import { validateAddress } from '../../utils/validateAddress';
import { getNameInfo } from './groupApi';
import { requestQueueMemberNames } from './groupQueues';
import { useModal } from '../../hooks/useModal';
import { useBlockedAddresses } from '../../hooks/useBlockUsers';
import {
  blockedAddressesAtom,
  blockedNamesAtom,
  blockedUsersAtom,
  infoSnackGlobalAtom,
  isOpenBlockedModalAtom,
  openSnackGlobalAtom,
  rawWalletAtom,
  selectedNodeInfoAtom,
} from '../../atoms/global';
import { useAtom, useAtomValue, useSetAtom, useStore } from 'jotai';
import { useTranslation } from 'react-i18next';
import {
  dialogActionsSx,
  dialogContentSx,
  dialogContentTextSx,
  dialogModalBackdropSx,
  dialogTitleSx,
  getDialogPaperSx,
  getDialogPrimaryButtonSx,
  getDialogSecondaryButtonSx,
} from '../App/dialogSurface';

const blockedListRowSx = (theme: ReturnType<typeof useTheme>) => ({
  alignItems: 'flex-start',
  backgroundColor: alpha('#FFFFFF', 0.035),
  border: '1px solid rgba(169,188,216,0.11)',
  borderRadius: '12px',
  display: 'flex',
  gap: 1.5,
  justifyContent: 'space-between',
  px: 1.5,
  py: 1.2,
});

const unblockButtonSx = (theme: ReturnType<typeof useTheme>) => ({
  ...getDialogSecondaryButtonSx(theme),
  flexShrink: 0,
  fontSize: '0.8rem',
  minHeight: 36,
  minWidth: 92,
  mt: '-2px',
  px: 1.4,
});

/** A name that comes later than this is not worth waiting for. */
const NAME_LOOKUP_TIMEOUT_MS = 5_000;

const lookUpName = (address: string): Promise<string> =>
  Promise.race([
    getNameInfo(address).catch(() => ''),
    new Promise<string>((resolve) => {
      setTimeout(() => resolve(''), NAME_LOOKUP_TIMEOUT_MS);
    }),
  ]);

export const BlockedUsersModal = () => {
  const theme = useTheme();
  const { t } = useTranslation([
    'auth',
    'core',
    'explorer',
    'group',
    'question',
  ]);
  const store = useStore();
  const [isOpenBlockedModal, setIsOpenBlockedModal] = useAtom(
    isOpenBlockedModalAtom
  );
  const [value, setValue] = useState('');
  const [addressesWithNames, setAddressesWithNames] = useState<
    Record<string, string>
  >({});
  const { isShow, onCancel, onOk, show, message } = useModal();
  // Kept while the question fades out, when the modal's data is gone already.
  const questionRef = useRef(message);
  if (isShow) questionRef.current = message;
  const question = questionRef.current;
  const questionName = question?.userName || question?.userAddress;
  const {
    addToBlockList,
    nameBlockedAddress,
    refreshBlockedUsers,
    removeBlockFromList,
  } = useBlockedAddresses(true);
  const blockedUsers = useAtomValue(blockedUsersAtom);
  const blockedAddresses = useAtomValue(blockedAddressesAtom);
  const blockedNames = useAtomValue(blockedNamesAtom);
  const ownAddress = useAtomValue(rawWalletAtom)?.address0 || '';
  // Only an own node can also block names and transactions.
  const usesOwnNode = !!ownNodeKey(useAtomValue(selectedNodeInfoAtom)?.url);
  const setOpenSnackGlobal = useSetAtom(openSnackGlobalAtom);
  const setInfoSnackCustom = useSetAtom(infoSnackGlobalAtom);

  const { people, names: nameKeys } = useMemo(
    () =>
      listedBlocks(blockedUsers, ownAddress, blockedAddresses, blockedNames),
    [blockedAddresses, blockedNames, blockedUsers, ownAddress]
  );
  const nameOf = (person: { address: string; name?: string }) =>
    person.name || addressesWithNames[person.address];
  const hasMissingNames = people.some((person) => !nameOf(person));

  const say = (type: 'success' | 'error', message: string) => {
    setInfoSnackCustom({ type, message });
    setOpenSnackGlobal(true);
  };

  const handleCloseMain = () => {
    setIsOpenBlockedModal(false);
  };

  const getNames = async () => {
    const found: Record<string, string> = {};
    await Promise.all(
      people
        .filter((person) => !nameOf(person))
        .map(async ({ address }) => {
          try {
            const name = await requestQueueMemberNames.enqueue(() =>
              getNameInfo(address)
            );
            if (typeof name !== 'string' || !name) return;
            found[address] = name;
            nameBlockedAddress(address, name);
          } catch (error) {
            console.warn('The name of a blocked address was not found.', error);
          }
        })
    );
    setAddressesWithNames((current) => ({ ...current, ...found }));
  };

  const unblock = async (address?: string, name?: string) => {
    try {
      await removeBlockFromList(address, name);
    } catch (error) {
      console.error(error);
      say(
        'error',
        t('auth:message.error.unblock_user', {
          postProcess: 'capitalizeFirstChar',
        })
      );
    }
  };

  /** The address is blocked already; its name follows when the node has it. */
  const addNameLater = async (address: string, blockName: boolean) => {
    try {
      const name = await lookUpName(address);
      // Unblocked again meanwhile.
      if (!name || !store.get(blockedAddressesAtom)[address]) return;
      if (blockName) await addToBlockList(null, name);
      nameBlockedAddress(address, name);
    } catch (error) {
      console.warn('The name of a blocked address was not kept.', error);
    }
  };

  /**
   * `shownName` is the name the person goes by where Block was pressed. It may
   * be made up, so it is only shown; the name blocked is the node's answer.
   */
  const blockUser = async (user?: string, shownName?: string) => {
    const target = (user || value).trim();
    if (!target) return;
    let userAddress = target;
    let registeredName: string | null = null;
    try {
      if (!validateAddress(target)) {
        const response = await fetch(
          `${getBaseApiReact()}/names/${encodeURIComponent(target)}`
        );
        const data = await response.json();
        if (!data?.owner) {
          say(
            'error',
            t('auth:message.error.name_not_existing', {
              postProcess: 'capitalizeFirstChar',
            })
          );
          return;
        }
        userAddress = data.owner;
        registeredName = data.name || target;
      }
      if (userAddress === ownAddress) {
        say(
          'error',
          t('core:account_lookup.tooltip_block_self', {
            postProcess: 'capitalizeFirstChar',
          })
        );
        return;
      }
      const userName =
        registeredName ||
        (shownName && !validateAddress(shownName) ? shownName : null);
      let blockedName: string | null = null;
      const choice = await show({
        askWhat: usesOwnNode && !!userName,
        userName,
        userAddress,
      });
      if (choice === 'name') {
        const name = registeredName || (await lookUpName(userAddress));
        if (!name) throw new Error('The name of the address was not found.');
        await addToBlockList(null, name);
        blockedName = name;
      } else {
        await addToBlockList(
          userAddress,
          choice === 'both' ? registeredName : null
        );
        if (userName) nameBlockedAddress(userAddress, userName);
        if (!registeredName) {
          void addNameLater(userAddress, choice === 'both');
        }
      }
      setValue('');
      // Chats and calls go by the address: a name alone doesn't stop them.
      const onlyName =
        blockedName && !store.get(blockedAddressesAtom)[userAddress];
      say(
        'success',
        onlyName
          ? t('auth:message.success.blocked_name', { name: blockedName })
          : t('explorer:header.blocked', { postProcess: 'capitalizeFirstChar' })
      );
    } catch (error) {
      if (error?.isCanceled) {
        // user pressed Escape or canceled — do nothing
        return;
      }
      console.error(error);
      say(
        'error',
        t('auth:message.error.block_user', {
          postProcess: 'capitalizeFirstChar',
        })
      );
    }
  };

  const blockUserRef = useRef(blockUser);
  blockUserRef.current = blockUser;

  useEffect(() => {
    // Only the question is shown, not the whole list behind it.
    const handler = (e: Event) => {
      const { user, name } =
        (e as CustomEvent<{ user?: string; name?: string }>).detail ?? {};
      if (user) void blockUserRef.current(user, name);
    };
    subscribeToEvent('blockUserFromOutside', handler);
    return () => {
      unsubscribeFromEvent('blockUserFromOutside', handler);
    };
  }, []);

  useEffect(() => {
    if (!isOpenBlockedModal) return;

    setAddressesWithNames({});
    refreshBlockedUsers().catch((error) => {
      console.error('Unable to refresh blocked users.', error);
    });
  }, [isOpenBlockedModal, refreshBlockedUsers]);

  const paperSx = {
    ...getDialogPaperSx(theme, { maxWidth: 544 }),
    maxHeight: 'min(620px, calc(100vh - 48px))',
    width: 'calc(100% - 40px)',
  };

  const textFieldSx = {
    '& .MuiOutlinedInput-root': {
      backgroundColor: alpha('#FFFFFF', 0.04),
      borderRadius: '11px',
      '& fieldset': {
        borderColor: 'rgba(169,188,216,0.16)',
      },
      '&:hover fieldset': {
        borderColor: 'rgba(169,188,216,0.24)',
      },
      '&.Mui-focused fieldset': {
        borderColor: alpha(theme.palette.primary.main, 0.55),
      },
    },
  };

  const sectionHeadingSx = {
    alignItems: 'center',
    color: 'rgba(214,221,233,0.78)',
    display: 'flex',
    flexWrap: 'wrap',
    gap: 0.75,
    fontSize: '0.72rem',
    fontWeight: 700,
    letterSpacing: '0.06em',
    lineHeight: 1.35,
    mb: 0.85,
    textTransform: 'uppercase',
  };

  const sectionSubtitleSx = {
    ...dialogContentTextSx,
    fontSize: '0.82rem',
    lineHeight: 1.55,
    mb: 1.15,
    mt: 0,
    opacity: 0.92,
  };

  return (
    <>
      <Dialog
        aria-describedby="blocked-users-description"
        aria-labelledby="blocked-users-title"
        open={isOpenBlockedModal}
        onClose={handleCloseMain}
        slotProps={{
          backdrop: {
            sx: dialogModalBackdropSx,
          },
          paper: {
            sx: paperSx,
          },
        }}
        fullWidth
        maxWidth="sm"
      >
        <Box
          sx={{
            alignItems: 'center',
            borderBottom: '1px solid rgba(169,188,216,0.1)',
            display: 'flex',
            justifyContent: 'space-between',
            pl: 1,
            position: 'relative',
            pr: 1,
            py: 1.5,
          }}
        >
          <Box sx={{ width: 40 }} />
          <Typography
            component="h2"
            id="blocked-users-title"
            sx={{
              flex: 1,
              fontSize: '1.05rem',
              fontWeight: 700,
              letterSpacing: '-0.01em',
              lineHeight: 1.25,
              px: 1,
              textAlign: 'center',
            }}
          >
            {t('auth:blocked_users', { postProcess: 'capitalizeAll' })}
          </Typography>
          <IconButton
            aria-label={t('core:action.close', {
              postProcess: 'capitalizeFirstChar',
            })}
            edge="end"
            onClick={handleCloseMain}
            size="small"
            sx={{
              color: theme.palette.text.secondary,
              mr: -0.5,
              '&:hover': {
                color: theme.palette.text.primary,
              },
            }}
          >
            <CloseRoundedIcon sx={{ fontSize: 22 }} />
          </IconButton>
        </Box>

        <DialogContent sx={{ ...dialogContentSx, pt: 2.5, pb: 1.75 }}>
          <Typography
            id="blocked-users-description"
            sx={{ ...dialogContentTextSx, mb: 1.35 }}
          >
            {t('auth:message.generic.block_list_intro', {
              postProcess: 'capitalizeFirstChar',
            })}
          </Typography>

          <Box
            sx={{
              alignItems: 'stretch',
              display: 'flex',
              flexDirection: { xs: 'column', sm: 'row' },
              gap: 1.25,
            }}
          >
            <TextField
              fullWidth
              placeholder={t('auth:message.generic.name_address', {
                postProcess: 'capitalizeFirstChar',
              })}
              size="small"
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void blockUser();
                }
              }}
              sx={textFieldSx}
            />
            <Button
              sx={{
                ...getDialogPrimaryButtonSx(theme),
                flexShrink: 0,
                minHeight: 40,
                px: 2.4,
                width: { xs: '100%', sm: 'auto' },
              }}
              variant="contained"
              onClick={() => void blockUser()}
            >
              {t('auth:action.block', { postProcess: 'capitalizeFirstChar' })}
            </Button>
          </Box>

          {(people.length > 0 || nameKeys.length > 0) && (
            <Divider
              sx={{
                borderColor: 'rgba(169,188,216,0.1)',
                my: 2.25,
              }}
            />
          )}

          <Box
            sx={{
              display: 'flex',
              flexDirection: 'column',
              gap: 1.25,
              maxHeight: people.length + nameKeys.length > 6 ? 280 : 'none',
              overflowY:
                people.length + nameKeys.length > 6 ? 'auto' : 'visible',
              pr: people.length + nameKeys.length > 6 ? 0.5 : 0,
            }}
          >
            {people.length > 0 && (
              <Box>
                <Typography component="div" sx={sectionHeadingSx}>
                  <ShieldOutlinedIcon sx={{ fontSize: 17, opacity: 0.85 }} />
                  {t('auth:message.generic.blocked_addresses', {
                    postProcess: 'capitalizeFirstChar',
                  })}
                </Typography>
                {usesOwnNode && (
                  <Typography sx={sectionSubtitleSx}>
                    {t('auth:message.generic.blocked_addresses_hint', {
                      postProcess: 'capitalizeFirstChar',
                    })}
                  </Typography>
                )}

                {hasMissingNames && (
                  <Button
                    sx={{
                      ...getDialogSecondaryButtonSx(theme),
                      fontSize: '0.82rem',
                      mb: 1,
                      minHeight: 38,
                      py: 0.75,
                    }}
                    variant="contained"
                    onClick={getNames}
                  >
                    {t('auth:action.fetch_names', {
                      postProcess: 'capitalizeFirstChar',
                    })}
                  </Button>
                )}

                <Box
                  sx={{ display: 'flex', flexDirection: 'column', gap: 0.85 }}
                >
                  {people.map((person) => {
                    const { address } = person;
                    const name = nameOf(person);
                    return (
                      <Box key={address} sx={blockedListRowSx(theme)}>
                        <Box sx={{ flex: '1 1 auto', minWidth: 0, pt: '3px' }}>
                          <Typography
                            sx={{
                              fontFamily: name
                                ? 'inherit'
                                : 'ui-monospace, monospace',
                              fontSize: name ? '0.93rem' : '0.78rem',
                              fontWeight: 600,
                              lineHeight: 1.45,
                              wordBreak: 'break-all',
                            }}
                          >
                            {name || address}
                          </Typography>
                          {name && (
                            <Typography
                              sx={{
                                color: 'rgba(214,221,233,0.55)',
                                fontFamily: 'ui-monospace, monospace',
                                fontSize: '0.72rem',
                                lineHeight: 1.4,
                                mt: 0.35,
                                wordBreak: 'break-all',
                              }}
                            >
                              {address}
                            </Typography>
                          )}
                        </Box>
                        <Button
                          sx={unblockButtonSx(theme)}
                          variant="contained"
                          onClick={() => void unblock(address)}
                        >
                          {t('auth:action.unblock', {
                            postProcess: 'capitalizeFirstChar',
                          })}
                        </Button>
                      </Box>
                    );
                  })}
                </Box>
              </Box>
            )}

            {people.length > 0 && nameKeys.length > 0 && (
              <Divider sx={{ borderColor: 'rgba(169,188,216,0.08)' }} />
            )}

            {nameKeys.length > 0 && (
              <Box>
                <Typography component="div" sx={sectionHeadingSx}>
                  <LabelOutlinedIcon sx={{ fontSize: 17, opacity: 0.85 }} />
                  {t('auth:message.generic.blocked_names', {
                    postProcess: 'capitalizeFirstChar',
                  })}
                </Typography>
                <Typography sx={sectionSubtitleSx}>
                  {t('auth:message.generic.blocked_names_hint', {
                    postProcess: 'capitalizeFirstChar',
                  })}
                </Typography>

                <Box
                  sx={{ display: 'flex', flexDirection: 'column', gap: 0.85 }}
                >
                  {nameKeys.map((key) => (
                    <Box key={key} sx={blockedListRowSx(theme)}>
                      <Typography
                        sx={{
                          flex: '1 1 auto',
                          fontSize: '0.93rem',
                          fontWeight: 600,
                          lineHeight: 1.45,
                          minWidth: 0,
                          pt: '3px',
                          wordBreak: 'break-word',
                        }}
                      >
                        {key}
                      </Typography>
                      <Button
                        sx={unblockButtonSx(theme)}
                        variant="contained"
                        onClick={() => void unblock(undefined, key)}
                      >
                        {t('auth:action.unblock', {
                          postProcess: 'capitalizeFirstChar',
                        })}
                      </Button>
                    </Box>
                  ))}
                </Box>
              </Box>
            )}
          </Box>

          {people.length === 0 && nameKeys.length === 0 && (
            <Box
              sx={{
                alignItems: 'center',
                backgroundColor: alpha('#FFFFFF', 0.035),
                border: '1px dashed rgba(169,188,216,0.18)',
                borderRadius: '12px',
                color: 'rgba(214,221,233,0.72)',
                display: 'flex',
                fontSize: '0.86rem',
                justifyContent: 'center',
                lineHeight: 1.55,
                mt: 2,
                px: 2,
                py: 2.25,
                textAlign: 'center',
              }}
            >
              <Typography sx={{ fontSize: 'inherit', lineHeight: 'inherit' }}>
                {t('auth:message.generic.no_blocked_users', {
                  postProcess: 'capitalizeFirstChar',
                })}
              </Typography>
            </Box>
          )}
        </DialogContent>

        <DialogActions sx={dialogActionsSx}>
          <Button
            sx={getDialogSecondaryButtonSx(theme)}
            variant="contained"
            onClick={handleCloseMain}
          >
            {t('core:action.close', { postProcess: 'capitalizeFirstChar' })}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        aria-describedby="decide-block-description"
        aria-labelledby="decide-block-title"
        open={isShow}
        onClose={onCancel}
        slotProps={{
          backdrop: {
            sx: dialogModalBackdropSx,
          },
          paper: {
            sx: {
              ...getDialogPaperSx(theme, { maxWidth: 440 }),
              position: 'relative',
              width: 'calc(100% - 40px)',
            },
          },
        }}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle
          id="decide-block-title"
          sx={{
            ...dialogTitleSx,
            overflowWrap: 'anywhere',
            pr: 6,
            textAlign: 'center',
          }}
        >
          {question?.askWhat
            ? t('auth:message.generic.decide_block', {
                postProcess: 'capitalizeAll',
              })
            : t('auth:message.generic.block_person', {
                name: questionName,
              })}
        </DialogTitle>
        <IconButton
          aria-label={t('core:action.close', {
            postProcess: 'capitalizeFirstChar',
          })}
          onClick={onCancel}
          sx={{
            color: theme.palette.text.secondary,
            position: 'absolute',
            right: 10,
            top: 14,
            '&:hover': {
              color: theme.palette.text.primary,
            },
          }}
        >
          <CloseRoundedIcon sx={{ fontSize: 22 }} />
        </IconButton>
        <DialogContent sx={dialogContentSx}>
          <DialogContentText
            id="decide-block-description"
            sx={dialogContentTextSx}
          >
            {question?.askWhat
              ? t('auth:message.generic.blocking', {
                  name: questionName,
                  postProcess: 'capitalizeFirstChar',
                })
              : t('auth:message.generic.block_list_intro', {
                  postProcess: 'capitalizeFirstChar',
                })}
          </DialogContentText>

          {question?.askWhat && (
            <Box
              sx={{
                alignItems: 'flex-start',
                backgroundColor: '#1A212C',
                border: '1px solid rgba(169,188,216,0.13)',
                borderRadius: '12px',
                display: 'flex',
                gap: 1.2,
                mt: 2,
                px: 1.45,
                py: 1.25,
              }}
            >
              <InfoIcon
                sx={{
                  color: theme.palette.primary.main,
                  flexShrink: 0,
                  fontSize: 22,
                  mt: '1px',
                }}
              />
              <Typography sx={{ ...dialogContentTextSx, fontSize: '0.88rem' }}>
                {t('auth:message.generic.choose_block', {
                  postProcess: 'capitalizeFirstChar',
                })}
              </Typography>
            </Box>
          )}
        </DialogContent>

        <DialogActions
          disableSpacing
          sx={{
            ...dialogActionsSx,
            flexWrap: 'wrap',
            justifyContent: 'stretch',
          }}
        >
          {question?.askWhat ? (
            <>
              <Button
                fullWidth
                sx={getDialogSecondaryButtonSx(theme)}
                variant="contained"
                onClick={() => {
                  onOk('address');
                }}
              >
                {t('auth:action.block_txs', {
                  postProcess: 'capitalizeFirstChar',
                })}
              </Button>
              <Button
                fullWidth
                sx={getDialogSecondaryButtonSx(theme)}
                variant="contained"
                onClick={() => {
                  onOk('name');
                }}
              >
                {t('auth:action.block_data', {
                  postProcess: 'capitalizeFirstChar',
                })}
              </Button>
            </>
          ) : (
            <Button
              fullWidth
              sx={getDialogSecondaryButtonSx(theme)}
              variant="contained"
              onClick={onCancel}
            >
              {t('core:action.cancel', { postProcess: 'capitalizeFirstChar' })}
            </Button>
          )}
          <Button
            fullWidth
            sx={getDialogPrimaryButtonSx(theme)}
            variant="contained"
            onClick={() => {
              onOk('both');
            }}
          >
            {question?.askWhat
              ? t('auth:action.block_all', {
                  postProcess: 'capitalizeFirstChar',
                })
              : t('auth:action.block', { postProcess: 'capitalizeFirstChar' })}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
};
