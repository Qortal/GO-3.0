import { useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  executeEvent,
  subscribeToEvent,
  unsubscribeFromEvent,
} from '../../utils/events';
import {
  Box,
  Button,
  ButtonBase,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  Typography,
  useTheme,
} from '@mui/material';
import { CustomButtonAccept } from '../../styles/App-styles';
import { getBaseApiReact, QORTAL_APP_CONTEXT } from '../../App';
import { getFee } from '../../background/background.ts';
import { CustomizedSnackbars } from '../Snackbar/Snackbar';
import { LazyFidgetSpinner as FidgetSpinner } from '../../common/LazyFidgetSpinner';
import { useAtom, useAtomValue, useStore } from 'jotai';
import { memberGroupsAtom, txListAtom } from '../../atoms/global';
import { appLockedAtom } from '../../atoms/presence';
import { useTranslation } from 'react-i18next';
import { BACK_PRIORITY, useAndroidBack } from '../../utils/androidBack';
import {
  clearPendingJoinGroupRequest,
  getPendingJoinGroupRequest,
} from '../../utils/paymentLink';
import { MOBILE_TABS_DIALOG_Z } from '../Mobile/mobileLayout';
import { keepsSignedInAccount } from './joinAccount';
import { isJoinOnItsWay, joiningGroupRecord } from './joinRecords';
import { FeeNotApprovedError } from '../../transactions/paymentSafety';

/**
 * GO: a join link that waited for the wallet (a cold launch, the login or
 * lock screen; see useSendQortOverlay) is done once this window took it.
 */
const forgetWaitingLink = (groupId) => {
  const waiting = getPendingJoinGroupRequest();
  if (waiting !== null && String(waiting) === String(groupId)) {
    clearPendingJoinGroupRequest();
  }
};

type JoinGroupProps = {
  /** GO: drawn on a phone (App's phone layout), over the bars. */
  mobile?: boolean;
};

export const JoinGroup = ({ mobile = false }: JoinGroupProps) => {
  const { show } = useContext(QORTAL_APP_CONTEXT);
  const [txList, setTxList] = useAtom(txListAtom);
  const titleId = useId();
  const descriptionId = useId();
  const [memberGroups] = useAtom(memberGroupsAtom);
  // Read when a join link opens, after the listener was set up.
  const memberGroupsRef = useRef(memberGroups);
  memberGroupsRef.current = memberGroups;
  const isAppLocked = useAtomValue(appLockedAtom);
  const isAppLockedRef = useRef(isAppLocked);
  isAppLockedRef.current = isAppLocked;
  const [openSnack, setOpenSnack] = useState(false);
  const [infoSnack, setInfoSnack] = useState(null);
  // Set only for a group the node knows: Join waits for it.
  const [groupInfo, setGroupInfo] = useState(null);
  // 'failed' when the node couldn't be read, 'missing' when it doesn't know
  // the group.
  const [loadError, setLoadError] = useState<'failed' | 'missing' | null>(null);
  // The group the window reads, read again by Retry.
  const shownGroupIdRef = useRef(null);
  const [isLoadingInfo, setIsLoadingInfo] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  // Read when a link opens, before the window has drawn.
  const isOpenRef = useRef(false);
  // Only the latest request's answer is shown; closing drops it.
  const requestRef = useRef(0);
  // The join whose fee confirmation is up, if any.
  const confirmingRef = useRef<object | null>(null);
  const windowRef = useRef<HTMLDivElement>(null);
  // Read after a join's waits, which can outlast this window (it goes when
  // the account signs out) and the account that pressed Join.
  const store = useStore();
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  // Another Hub dialog is open, such as a fee confirmation of a join started
  // elsewhere or a Q-App's request.
  const isOtherDialogOpen = () =>
    Array.from(
      document.querySelectorAll('.MuiDialog-root:not(.MuiModal-hidden)')
    ).some((dialog) => dialog !== windowRef.current);
  const showWindow = (open: boolean) => {
    isOpenRef.current = open;
    if (!open) {
      requestRef.current += 1;
      setIsLoadingInfo(false);
    }
    setIsOpen(open);
  };
  // GO: Android's Back closes the window, as Escape does, instead of acting
  // on the screen under it.
  useAndroidBack(
    () => {
      if (!isOpenRef.current) return false;
      showWindow(false);
      return true;
    },
    { priority: BACK_PRIORITY.dialog, enabled: isOpen }
  );
  const theme = useTheme();
  const { t } = useTranslation(['auth', 'core', 'group', 'question']);
  const [isLoadingJoinGroup, setIsLoadingJoinGroup] = useState(false);

  const handleJoinGroup = async (e) => {
    const groupId = e?.detail?.groupId;
    // A Q-App's or widget's link only opens this window, for members too,
    // never changes the group of a window that is open or of a join being
    // confirmed, and never opens over another Hub dialog or while Hub is
    // locked.
    const fromApp = !!e?.detail?.fromApp;
    if (
      fromApp &&
      (!groupId ||
        isAppLockedRef.current ||
        isOpenRef.current ||
        confirmingRef.current ||
        isOtherDialogOpen())
    )
      return;
    // A member opening the group's link goes to the group: there is nothing
    // to join.
    if (
      !fromApp &&
      groupId &&
      memberGroupsRef.current?.some((group) => +group?.groupId === +groupId)
    ) {
      forgetWaitingLink(groupId);
      executeEvent('openGroupMessage', { from: String(groupId) });
      return;
    }
    if (fromApp) e.detail.opened = true;
    if (groupId) forgetWaitingLink(groupId);
    setGroupInfo(null);
    if (groupId) {
      showWindow(true);
      await loadGroup(groupId);
    }
  };

  const loadGroup = async (groupId) => {
    const request = ++requestRef.current;
    shownGroupIdRef.current = groupId;
    setGroupInfo(null);
    setLoadError(null);
    setIsLoadingInfo(true);
    let group = null;
    let error: 'failed' | 'missing' | null = null;
    try {
      const response = await fetch(`${getBaseApiReact()}/groups/${groupId}`);
      const groupData = response.ok ? await response.json() : null;
      if (typeof groupData?.groupId === 'number') group = groupData;
      else error = response.status === 404 ? 'missing' : 'failed';
    } catch (err) {
      console.log(err);
      error = 'failed';
    }
    if (request !== requestRef.current) return;
    setGroupInfo(group);
    setLoadError(error);
    setIsLoadingInfo(false);
  };

  useEffect(() => {
    subscribeToEvent('globalActionJoinGroup', handleJoinGroup);

    return () => {
      unsubscribeFromEvent('globalActionJoinGroup', handleJoinGroup);
    };
  }, []);

  const isInGroup = useMemo(() => {
    return !!memberGroups.find(
      (item) => +item?.groupId === +groupInfo?.groupId
    );
  }, [memberGroups, groupInfo]);

  const joinGroup = async (group, isOpen) => {
    const confirming = {};
    const confirmed = () => {
      if (confirmingRef.current === confirming) confirmingRef.current = null;
    };
    // The join belongs to the account that pressed Join: after each wait it
    // goes on only for that account (joinAccount.ts), from this window.
    const sameAccount = keepsSignedInAccount(store);
    const stillItsJoin = () => mountedRef.current && sameAccount();
    // This join's record in Hub's task list while it is being sent.
    let sending: object | null = null;
    try {
      const groupId = group.groupId;
      confirmingRef.current = confirming;
      let fee;
      try {
        fee = await getFee('JOIN_GROUP');
      } catch (error) {
        // GO: a fee GO refuses (above its ceiling, or one it can't read)
        // says why; any other failed lookup says the join didn't go. Nothing
        // was asked or sent.
        if (stillItsJoin()) {
          setInfoSnack({
            type: 'error',
            message:
              error instanceof FeeNotApprovedError
                ? error.message
                : t('group:find_groups.join_error'),
          });
          setOpenSnack(true);
        }
        throw error;
      }
      // Signed out, or another account signed in, meanwhile: no confirmation.
      if (!stillItsJoin()) return;

      // GO's confirmations queue instead of replacing each other, and the
      // same confirmation asked again while one is up is declined (useModal).
      await show({
        message: t('core:message.question.perform_transaction', {
          action: 'JOIN_GROUP',
          postProcess: 'capitalizeFirstChar',
        }),
        publishFee: fee.fee + ' QORT',
      });
      confirmed();
      // The same while the confirmation was up: nothing is sent.
      if (!stillItsJoin()) return;
      // Another join of this group went out while this one waited (its link
      // opened again while this fee was looked up), or the account is in the
      // group now: nothing more to send.
      if (
        isJoinOnItsWay(store.get(txListAtom), groupId) ||
        (store.get(memberGroupsAtom) || []).some(
          (item) => +item?.groupId === +groupId
        )
      )
        return;
      // In Hub's task list from now on, before the node has answered; the
      // record of the join that was sent takes its place.
      const record = joiningGroupRecord(
        groupId,
        isOpen
          ? t('group:message.success.group_join_name', {
              group_name: group?.groupName,
              postProcess: 'capitalizeFirstChar',
            })
          : t('group:message.success.group_join_request', {
              group_name: group?.groupName,
              postProcess: 'capitalizeFirstChar',
            })
      );
      sending = record;
      setTxList((prev) => [record, ...prev]);

      setIsLoadingJoinGroup(true);

      await new Promise((res, rej) => {
        window
          .sendMessage('joinGroup', {
            groupId,
            approvedFee: fee.fee,
          })
          .then((response) => {
            if (!response?.error) {
              setInfoSnack({
                type: 'success',
                message: t('group:message.success.group_join', {
                  postProcess: 'capitalizeFirstChar',
                }),
              });

              // The join that was sent takes the place of its record, in the
              // task list of the account that sent it only.
              const sent = sending;
              sending = null;
              if (!sameAccount()) {
                // Another account's list now: the join isn't one of its
                // tasks, and its record of the join being sent goes.
                setTxList((prev) => prev.filter((item) => item !== sent));
              } else if (isOpen) {
                setTxList((prev) => [
                  {
                    ...response,
                    type: 'joined-group',
                    label: t('group:message.success.group_join_label', {
                      group_name: group?.groupName,
                      postProcess: 'capitalizeFirstChar',
                    }),
                    labelDone: t('group:message.success.group_join_label', {
                      group_name: group?.groupName,
                      postProcess: 'capitalizeFirstChar',
                    }),
                    done: false,
                    groupId,
                  },
                  ...prev.filter((item) => item !== sent),
                ]);
              } else {
                setTxList((prev) => [
                  {
                    ...response,
                    type: 'joined-group-request',
                    label: t('group:message.success.group_join_request', {
                      group_name: group?.groupName,
                      postProcess: 'capitalizeFirstChar',
                    }),
                    labelDone: t('group:message.success.group_join_outcome', {
                      group_name: group?.groupName,
                      postProcess: 'capitalizeFirstChar',
                    }),
                    done: false,
                    groupId,
                  },
                  ...prev.filter((item) => item !== sent),
                ]);
              }
              setOpenSnack(true);
              res(response);
              return;
            } else {
              setInfoSnack({
                type: 'error',
                message: response?.error,
              });
              setOpenSnack(true);
              rej(response.error);
            }
          })
          .catch((error) => {
            setInfoSnack({
              type: 'error',
              message:
                error.message ||
                t('core:message.error.generic', {
                  postProcess: 'capitalizeFirstChar',
                }),
            });
            setOpenSnack(true);
            rej(error);
          });
      });
      setIsLoadingJoinGroup(false);
    } catch (error) {
      console.log(error);
    } finally {
      confirmed();
      // A join that wasn't sent comes off Hub's task list.
      if (sending) {
        const failed = sending;
        setTxList((prev) => prev.filter((item) => item !== failed));
      }
      setIsLoadingJoinGroup(false);
    }
  };

  const onItsWay = !!groupInfo && isJoinOnItsWay(txList, groupInfo.groupId);
  const canJoin = !!groupInfo && !isInGroup && !onItsWay;
  const buttonFocusSx = {
    borderRadius: '5px',
    '&.Mui-focusVisible': {
      outline: `2px solid ${theme.palette.primary.main}`,
      outlineOffset: '2px',
    },
  };
  // GO: on a 360 px phone the window keeps a margin on both sides instead
  // of reaching past the screen's edges.
  const boxWidthSx = mobile
    ? { boxSizing: 'border-box' as const, maxWidth: '100%', width: '325px' }
    : { width: '325px' };

  return (
    <>
      <Dialog
        ref={windowRef}
        open={isOpen}
        onClose={(_event, reason) => {
          if (reason === 'escapeKeyDown') showWindow(false);
        }}
        // Named after its group, or what went wrong; "loading" while the
        // group is read.
        aria-labelledby={groupInfo || loadError ? titleId : undefined}
        // GO: on a phone, over the bars as the Apps window's dialogs are (a
        // link can open while one is up).
        sx={mobile ? { zIndex: MOBILE_TABS_DIALOG_Z } : undefined}
        slotProps={{
          paper: {
            ...(mobile && {
              sx: { margin: '16px', maxWidth: 'calc(100% - 32px)' },
            }),
            'aria-label':
              groupInfo || loadError
                ? undefined
                : t('core:loading.generic', {
                    postProcess: 'capitalizeFirstChar',
                  }),
          },
        }}
        aria-describedby={
          groupInfo?.description && !loadError ? descriptionId : undefined
        }
      >
        <DialogContent>
          {!groupInfo && !loadError && (
            <Box
              sx={{
                alignItems: 'center',
                display: 'flex',
                height: '150px',
                justifyContent: 'center',
                ...boxWidthSx,
              }}
            >
              <CircularProgress
                size={25}
                sx={{
                  color: theme.palette.text.primary,
                }}
              />
            </Box>
          )}
          {loadError && (
            <Box
              sx={{
                alignItems: 'center',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
                justifyContent: 'center',
                minHeight: '150px',
                ...boxWidthSx,
              }}
            >
              <Typography
                id={titleId}
                sx={{
                  fontSize: '15px',
                  fontWeight: 600,
                  textAlign: 'center',
                }}
              >
                {loadError === 'missing'
                  ? t('question:message.error.no_group_found', {
                      postProcess: 'capitalizeFirstChar',
                    })
                  : t('group:message.error.group_info', {
                      postProcess: 'capitalizeFirstChar',
                    })}
              </Typography>
              {loadError === 'failed' && (
                <Button onClick={() => loadGroup(shownGroupIdRef.current)}>
                  {t('core:retry', { postProcess: 'capitalizeFirstChar' })}
                </Button>
              )}
            </Box>
          )}
          <Box
            sx={{
              alignItems: 'center',
              display: !groupInfo ? 'none' : 'flex',
              flexDirection: 'column',
              gap: '10px',
              height: 'auto',
              maxHeight: '400px',
              padding: '10px',
              ...boxWidthSx,
            }}
          >
            <Typography
              id={loadError ? undefined : titleId}
              sx={{
                fontSize: '15px',
                fontWeight: 600,
              }}
            >
              {t('group:group.name', { postProcess: 'capitalizeFirstChar' })}:{' '}
              {` ${groupInfo?.groupName ?? ''}`}
            </Typography>

            <Typography
              sx={{
                fontSize: '15px',
                fontWeight: 600,
              }}
            >
              {t('group:group.member_number', {
                postProcess: 'capitalizeFirstChar',
              })}
              : {` ${groupInfo?.memberCount}`}
            </Typography>

            {groupInfo?.description && (
              <Typography
                id={descriptionId}
                sx={{
                  fontSize: '15px',
                  fontWeight: 600,
                }}
              >
                {groupInfo?.description}
              </Typography>
            )}
            {isInGroup && (
              <Typography
                sx={{
                  fontSize: '14px',
                  fontWeight: 600,
                }}
              >
                {t('group:message.generic.already_in_group', {
                  postProcess: 'capitalizeFirstChar',
                })}
              </Typography>
            )}
            {!isInGroup && groupInfo?.isOpen === false && (
              <Typography
                sx={{
                  fontSize: '14px',
                  fontWeight: 600,
                }}
              >
                {t('group:message.generic.closed_group', {
                  postProcess: 'capitalizeFirstChar',
                })}
              </Typography>
            )}
          </Box>
        </DialogContent>

        <DialogActions>
          <ButtonBase
            onClick={() => {
              joinGroup(groupInfo, groupInfo?.isOpen);

              showWindow(false);
            }}
            disabled={!canJoin}
            sx={buttonFocusSx}
          >
            <CustomButtonAccept
              customColor="black"
              customBgColor={theme.palette.other.positive}
              sx={{
                minWidth: '102px',
                height: '45px',
                fontSize: '16px',
                opacity: canJoin ? 1 : onItsWay ? 0.6 : 0.1,
              }}
            >
              {/* A join on its way says so, as Find groups does. */}
              {onItsWay
                ? t('group:find_groups.action_pending')
                : t('core:action.join', {
                    postProcess: 'capitalizeFirstChar',
                  })}
            </CustomButtonAccept>
          </ButtonBase>

          <ButtonBase onClick={() => showWindow(false)} sx={buttonFocusSx}>
            <CustomButtonAccept
              customColor="black"
              customBgColor={theme.palette.other.danger}
              sx={{
                minWidth: '102px',
                height: '45px',
              }}
            >
              {t('core:action.close', {
                postProcess: 'capitalizeFirstChar',
              })}
            </CustomButtonAccept>
          </ButtonBase>
        </DialogActions>
      </Dialog>

      <CustomizedSnackbars
        open={openSnack}
        setOpen={setOpenSnack}
        info={infoSnack}
        setInfo={setInfoSnack}
      />
      {isLoadingJoinGroup && (
        <Box
          sx={{
            alignItems: 'center',
            bottom: 0,
            display: 'flex',
            justifyContent: 'center',
            left: 0,
            position: 'absolute',
            right: 0,
            top: 0,
            // GO: on a phone over the whole screen, and the screen stays
            // usable while the node answers.
            ...(mobile && {
              pointerEvents: 'none',
              position: 'fixed',
              zIndex: MOBILE_TABS_DIALOG_Z,
            }),
          }}
        >
          <FidgetSpinner
            visible={true}
            height="80"
            width="80"
            ariaLabel="fidget-spinner-loading"
            wrapperStyle={{}}
            wrapperClass="fidget-spinner-wrapper"
          />
        </Box>
      )}
    </>
  );
};
