import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Avatar,
  Box,
  Button,
  CircularProgress,
  Skeleton,
  Tooltip,
  Typography,
  alpha,
  useTheme,
} from '@mui/material';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import ErrorOutlineRoundedIcon from '@mui/icons-material/ErrorOutlineRounded';
import GroupAddRoundedIcon from '@mui/icons-material/GroupAddRounded';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import LockRoundedIcon from '@mui/icons-material/LockRounded';
import PublicRoundedIcon from '@mui/icons-material/PublicRounded';
import ScheduleRoundedIcon from '@mui/icons-material/ScheduleRounded';
import { useSetAtom, useStore } from 'jotai';
import { QORTAL_APP_CONTEXT } from '../../App';
import { getFee } from '../../background/background';
import { memberGroupsAtom, txListAtom } from '../../atoms/global';
import { useEffectUntilDone } from '../../hooks/useEffectOnKeyChange';
import { useParkedAtomValue } from '../../hooks/useParkedAtomValue';
import { FeeNotApprovedError } from '../../transactions/paymentSafety';
import { executeEvent } from '../../utils/events';
import { useQdnGroupAvatar } from '../../lib/qdnAvatars';
import { getReticulumGroupMetadata } from '../Group/ReticulumGroupAbout';
import { getNameInfo } from '../Group/groupApi';
import { useGroupAvatarName } from '../Group/useGroupAvatarNames';
import { keepsSignedInAccount } from '../GlobalActions/joinAccount';
import {
  isJoinOnItsWay,
  isMemberOfGroup,
  joiningGroupRecord,
} from '../GlobalActions/joinRecords';
import { GroupScoreBadge } from '../Group/ReticulumGroupLevel';
import {
  getReticulumGroupScoreColor,
  useReticulumGroupScore,
} from '../Group/reticulumGroupScore';
import qortalOfficialLogo from '../../assets/sidebar/qortal-logo-official.webp';
import { parseQortalUseGroupLink } from '../../utils/qortalGroupLinks';
import { useTranslation } from 'react-i18next';

const inviteActionStorageKey = (groupId: string) =>
  `reticulum-group-invite-action:${groupId}`;

const readStoredInviteAction = (
  groupId: string
): 'idle' | 'joined' | 'pending' => {
  try {
    const stored = window.localStorage.getItem(inviteActionStorageKey(groupId));
    return stored === 'joined' || stored === 'pending' ? stored : 'idle';
  } catch {
    return 'idle';
  }
};

const persistInviteAction = (
  groupId: string,
  nextState: 'idle' | 'joined' | 'pending'
) => {
  try {
    if (nextState === 'idle') {
      window.localStorage.removeItem(inviteActionStorageKey(groupId));
    } else {
      window.localStorage.setItem(inviteActionStorageKey(groupId), nextState);
    }
  } catch {
    // Invite actions remain usable when persistent browser storage is unavailable.
  }
};

const textWithoutCodeBlocks = (source: string) => {
  if (!source) return '';
  if (typeof DOMParser === 'undefined') return source;
  const documentNode = new DOMParser().parseFromString(source, 'text/html');
  const walker = documentNode.createTreeWalker(
    documentNode.body,
    NodeFilter.SHOW_TEXT
  );
  const output: string[] = [];
  let node = walker.nextNode();
  while (node) {
    const element = node.parentElement;
    if (!element?.closest('code, pre')) output.push(node.textContent || '');
    node = walker.nextNode();
  }
  return output.join(' ');
};

export const parseReticulumGroupInviteLinks = (source: string) => {
  const text = textWithoutCodeBlocks(source);
  const candidates =
    text.match(/qortal:\/\/use-group\/action-join\/[^\s<>"']+/gi) || [];
  const seen = new Set<string>();
  return candidates
    .filter((link) => {
      const key = link.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((link) => {
      const parsed = parseQortalUseGroupLink(link);
      const groupId = parsed?.action === 'join' ? String(parsed.groupId) : null;
      return { link, groupId, validSyntax: Boolean(groupId) };
    });
};

function InvalidInvitePreview() {
  return (
    <Box
      sx={{
        alignItems: 'center',
        backgroundColor: 'rgba(255,83,100,0.045)',
        border: '1px solid rgba(255,83,100,0.36)',
        borderLeft: '3px solid #c9616c',
        borderRadius: '9px',
        display: 'flex',
        gap: 1,
        maxWidth: 'min(420px, 100%)',
        mt: 1,
        p: 1.25,
      }}
    >
      <ErrorOutlineRoundedIcon sx={{ color: '#d97a83', fontSize: 20 }} />
      <Box>
        <Typography
          sx={{
            color: 'text.secondary',
            fontSize: 10,
            fontWeight: 800,
            letterSpacing: '0.1em',
          }}
        >
          INVALID GROUP INVITATION
        </Typography>
        <Typography sx={{ fontSize: 13, mt: 0.2 }}>
          Ruh-roh, looks like your invite link is not right.
        </Typography>
      </Box>
    </Box>
  );
}

function InviteCard({ groupId }: { groupId: string }) {
  const theme = useTheme();
  const { t } = useTranslation(['core', 'group', 'reticulum']);
  const { show } = useContext(QORTAL_APP_CONTEXT);
  // Parked: the card sits in the chat of the phone's Chat section.
  const memberGroups = useParkedAtomValue(memberGroupsAtom);
  const txList = useParkedAtomValue(txListAtom);
  const setTxList = useSetAtom(txListAtom);
  // GO: a join of the group on its way, from here or from elsewhere (the join
  // window, Find groups, a calendar event card, another invite card of the
  // group), keeps Join off.
  const onItsWay = isJoinOnItsWay(txList, groupId);
  const store = useStore();
  const [state, setState] = useState<'loading' | 'ready' | 'invalid' | 'error'>(
    'loading'
  );
  const [group, setGroup] = useState<any>(null);
  const [ownerName, setOwnerName] = useState('');
  const [avatarLoaded, setAvatarLoaded] = useState(false);
  const [isJoining, setIsJoining] = useState(false);
  const [actionState, setActionState] = useState<'idle' | 'joined' | 'pending'>(
    () => readStoredInviteAction(groupId)
  );
  const descriptionRef = useRef<HTMLParagraphElement | null>(null);
  const [descriptionOverflowing, setDescriptionOverflowing] = useState(false);

  // `onSettled` is told once the card shows its group, or that the group
  // does not exist; not after an error, so that one is tried again.
  const load = useCallback(
    async (force = false, onSettled?: () => void) => {
      setState('loading');
      const next = await getReticulumGroupMetadata(groupId, force);
      if (next?.__reticulumGroupMissing) {
        setState('invalid');
        onSettled?.();
        return;
      }
      if (next?.__reticulumGroupLoadError && !next?.groupName) {
        setState('error');
        return;
      }
      setGroup(next);
      setState('ready');
      onSettled?.();
      const resolvedOwner =
        next?.ownerPrimaryName ||
        (next?.owner ? await getNameInfo(next.owner).catch(() => '') : '');
      setOwnerName(resolvedOwner || '');
    },
    [groupId]
  );

  // Once per group: a show of the parked Chat section does not load it
  // again, which swapped the card for its skeleton and back (two row
  // resizes) on every return.
  useEffectUntilDone(
    (done) => {
      void load(false, done);
    },
    [load]
  );
  useEffect(() => {
    const element = descriptionRef.current;
    if (!element) return;
    const measure = () => {
      const nextOverflowing = element.scrollHeight > element.clientHeight + 1;
      setDescriptionOverflowing((current) =>
        current === nextOverflowing ? current : nextOverflowing
      );
    };
    measure();
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(measure);
    observer?.observe(element);
    return () => observer?.disconnect();
  }, [group?.description, group?.groupDescription]);

  const isMember = useMemo(
    () =>
      (memberGroups || []).some(
        (entry: any) => String(entry?.groupId) === String(groupId)
      ),
    [groupId, memberGroups]
  );
  const isOpen =
    group?.isOpen === true ||
    group?.groupType === 0 ||
    group?.groupType === 'OPEN';
  const description = group?.description ?? group?.groupDescription ?? '';
  const memberCount = Number(group?.memberCount) || 0;
  const groupScore = useReticulumGroupScore(groupId, isOpen);
  const groupScoreColor = groupScore
    ? getReticulumGroupScoreColor(groupScore.score)
    : 'rgba(151,161,178,0.38)';
  // The name whose picture is the group's avatar: the owner's, or for a
  // group owned by the null account a current admin's (groupAvatarName.ts).
  const avatarName = useGroupAvatarName(groupId, group?.owner, ownerName);
  // Cached on the device, so it shows at once also on a slow node.
  const { src: avatarUrl } = useQdnGroupAvatar(avatarName, groupId);

  const updateActionState = useCallback(
    (nextState: 'idle' | 'joined' | 'pending') => {
      persistInviteAction(groupId, nextState);
      setActionState(nextState);
    },
    [groupId]
  );

  useEffect(() => {
    if (isMember && actionState !== 'joined') {
      updateActionState('joined');
    }
  }, [actionState, isMember, updateActionState]);

  const join = useCallback(async () => {
    if (!group || isJoining || isMember || onItsWay || actionState !== 'idle')
      return;
    // The join goes on only for the account that pressed Join.
    const sameAccount = keepsSignedInAccount(store);
    // GO: why the join didn't go, told to that account only.
    const sayNotJoined = (message: string) => {
      if (sameAccount()) {
        executeEvent('openGlobalSnackBar', { message, type: 'error' });
      }
    };
    // GO: this join's record in the task list while it is being sent.
    let sending: object | null = null;
    try {
      setIsJoining(true);
      const fee = await getFee('JOIN_GROUP');
      if (!sameAccount()) return;
      await show({
        message: isOpen
          ? t('reticulum:join_group_question', {
              postProcess: 'capitalizeFirstChar',
            })
          : t('reticulum:invite.apply_question', {
              postProcess: 'capitalizeFirstChar',
            }),
        publishFee: `${fee.fee} QORT`,
      });
      if (!sameAccount()) return;
      // GO: another join of this group went out while this one waited, or
      // the account is in the group now: nothing more to send.
      if (
        isJoinOnItsWay(store.get(txListAtom), groupId) ||
        isMemberOfGroup(store.get(memberGroupsAtom), groupId)
      )
        return;
      // GO: on the task list from now on, before the node has answered, as
      // the join window's join is, so no other Join of the group is offered
      // meanwhile; the record of the join that was sent takes its place.
      const record = joiningGroupRecord(
        Number(groupId),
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
      const response = (await window.sendMessage('joinGroup', {
        groupId: Number(groupId),
        approvedFee: fee.fee,
      })) as
        | { error?: unknown; code?: unknown; [key: string]: unknown }
        | undefined;
      if (response?.error) {
        // GO: says it once. GO's own fee refusal says why, in GO's
        // language; the node's or the connection's text ("Failed to fetch")
        // is not, so it goes to the console and the card says the join
        // didn't go.
        console.error('Unable to join group from invite preview', response);
        sayNotJoined(
          response.code === 'FEE_NOT_APPROVED'
            ? String(response.error)
            : t('group:find_groups.join_error')
        );
        return;
      }
      const sent = sending;
      sending = null;
      if (!sameAccount()) {
        // GO: another account's list now: the join isn't one of its tasks,
        // and the card's Join state isn't its either.
        setTxList((prev) => prev.filter((item) => item !== sent));
        return;
      }
      setTxList((prev) => [
        isOpen
          ? {
              ...response,
              type: 'joined-group',
              label: t('group:message.success.group_join_name', {
                group_name: group?.groupName,
                postProcess: 'capitalizeFirstChar',
              }),
              labelDone: t('group:message.success.group_join_label', {
                group_name: group?.groupName,
                postProcess: 'capitalizeFirstChar',
              }),
              done: false,
              groupId: Number(groupId),
            }
          : {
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
              groupId: Number(groupId),
            },
        ...prev.filter((item) => item !== sent),
      ]);
      updateActionState(isOpen ? 'joined' : 'pending');
    } catch (error) {
      console.error('Unable to join group from invite preview', error);
      // GO: a decline says nothing. A fee GO refuses (above its ceiling, or
      // one it can't read) says why; anything else says the join didn't go.
      if (!error?.isCanceled) {
        sayNotJoined(
          error instanceof FeeNotApprovedError
            ? error.message
            : t('group:find_groups.join_error')
        );
      }
    } finally {
      // GO: a join that wasn't sent comes off the task list.
      if (sending) {
        const failed = sending;
        setTxList((prev) => prev.filter((item) => item !== failed));
      }
      setIsJoining(false);
    }
  }, [
    actionState,
    group,
    groupId,
    isJoining,
    isMember,
    isOpen,
    onItsWay,
    setTxList,
    show,
    store,
    t,
    updateActionState,
  ]);

  if (state === 'invalid') return <InvalidInvitePreview />;
  if (state === 'error') {
    return (
      <Box sx={{ color: 'text.secondary', fontSize: 12, mt: 1 }}>
        Unable to load group invitation.{' '}
        <Button onClick={() => void load(true)} size="small">
          Retry
        </Button>
      </Box>
    );
  }
  if (state === 'loading' || !group) {
    return (
      <Box
        sx={{
          border: '1px solid rgba(255,255,255,0.09)',
          borderLeft: '3px solid #2563eb',
          borderRadius: '8px',
          boxSizing: 'border-box',
          display: 'grid',
          gap: 0.75,
          // Same minimum height as the loaded card, so the chat row does not
          // resize when the group details arrive.
          minHeight: 192,
          mt: 1,
          p: 1.15,
          width: 'min(510px, 100%)',
        }}
      >
        <Skeleton height={10} width="32%" />
        <Box sx={{ display: 'flex', gap: 2.1 }}>
          <Skeleton height={77} variant="rounded" width={77} />
          <Box sx={{ flex: 1 }}>
            <Skeleton height={21} width="52%" />
            <Skeleton height={33} width="86%" />
          </Box>
        </Box>
      </Box>
    );
  }

  const actionLabel =
    isMember || actionState === 'joined'
      ? t('reticulum:invite.joined', {
          postProcess: 'capitalizeFirstChar',
        })
      : actionState === 'pending' || onItsWay
        ? t('reticulum:invite.pending', {
            postProcess: 'capitalizeFirstChar',
          })
        : isOpen
          ? t('group:action.join_group', {
              postProcess: 'capitalizeFirstChar',
            })
          : t('reticulum:invite.apply', {
              postProcess: 'capitalizeFirstChar',
            });
  const actionDisabled =
    isMember || actionState !== 'idle' || isJoining || onItsWay;
  // Joined reads green, everything still to do (join, apply, pending) blue.
  const joinColor =
    isMember || actionState === 'joined'
      ? theme.palette.success.main
      : theme.palette.primary.main;
  return (
    <Box
      sx={{
        backgroundColor: 'background.paper',
        backgroundImage:
          theme.palette.mode === 'dark'
            ? 'linear-gradient(180deg, rgba(17,20,25,0.76) 0%, rgba(13,16,20,0.76) 100%)'
            : 'none',
        border: '1px solid',
        borderColor: 'divider',
        borderLeft: isOpen
          ? `3px solid ${groupScoreColor}`
          : `1px solid ${theme.palette.divider}`,
        borderRadius: '8px',
        boxShadow: '0 6px 15px rgba(0,0,0,0.18)',
        boxSizing: 'border-box',
        minHeight: 192,
        mt: 1,
        overflow: 'hidden',
        width: 'min(510px, 100%)',
      }}
    >
      <Box
        sx={{
          alignItems: 'center',
          borderBottom: '1px solid',
          borderColor: 'divider',
          color: 'text.secondary',
          display: 'flex',
          fontSize: 12,
          fontWeight: 700,
          height: 38,
          letterSpacing: '0.1em',
          px: 2,
        }}
      >
        <Typography
          sx={{
            color: 'inherit',
            fontSize: 'inherit',
            fontWeight: 'inherit',
            letterSpacing: 'inherit',
          }}
        >
          GROUP INVITATION
        </Typography>
      </Box>
      <Box
        sx={{
          alignItems: 'flex-start',
          boxSizing: 'border-box',
          display: 'flex',
          gap: 1.5,
          px: 2,
          py: 1.6,
        }}
      >
        <Avatar
          alt={group.groupName}
          imgProps={{
            onError: () => setAvatarLoaded(false),
            onLoad: () => setAvatarLoaded(true),
          }}
          src={avatarUrl}
          sx={{
            backgroundColor: 'action.hover',
            border: 0,
            borderRadius: '16px',
            flexShrink: 0,
            fontSize: 21,
            fontWeight: 800,
            height: 62,
            width: 62,
          }}
        >
          {!avatarLoaded ? (
            <Box
              alt=""
              aria-hidden
              component="img"
              src={qortalOfficialLogo}
              sx={{
                height: '42%',
                objectFit: 'contain',
                opacity: theme.palette.mode === 'dark' ? 0.28 : 0.5,
                width: '42%',
              }}
            />
          ) : null}
        </Avatar>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography
            sx={{
              display: '-webkit-box',
              fontSize: 17,
              fontWeight: 650,
              lineHeight: 1.25,
              overflow: 'hidden',
              overflowWrap: 'anywhere',
              WebkitBoxOrient: 'vertical',
              WebkitLineClamp: 2,
            }}
          >
            {group.groupName}
            {isOpen ? (
              <PublicRoundedIcon
                aria-label={t('reticulum:invite.open_group', {
                  postProcess: 'capitalizeFirstChar',
                })}
                sx={{
                  color: 'text.secondary',
                  fontSize: 15,
                  ml: 0.6,
                  verticalAlign: '-2px',
                }}
              />
            ) : (
              <LockRoundedIcon
                aria-label={t('reticulum:invite.closed_group', {
                  postProcess: 'capitalizeFirstChar',
                })}
                sx={{
                  color: 'text.secondary',
                  fontSize: 15,
                  ml: 0.6,
                  verticalAlign: '-2px',
                }}
              />
            )}
          </Typography>
          {description && (
            <Tooltip
              arrow
              disableHoverListener={!descriptionOverflowing}
              title={
                <Box
                  sx={{
                    maxHeight: 180,
                    maxWidth: 360,
                    overflow: 'auto',
                    whiteSpace: 'pre-wrap',
                  }}
                >
                  {description}
                </Box>
              }
            >
              <Typography
                ref={descriptionRef}
                tabIndex={descriptionOverflowing ? 0 : -1}
                sx={{
                  WebkitBoxOrient: 'vertical',
                  WebkitLineClamp: 2,
                  color: 'text.secondary',
                  display: '-webkit-box',
                  fontSize: 12.5,
                  letterSpacing: '0.01em',
                  lineHeight: 1.4,
                  mt: 0.4,
                  overflow: 'hidden',
                }}
              >
                {description}
              </Typography>
            </Tooltip>
          )}
          <Box
            sx={{
              alignItems: 'center',
              display: 'flex',
              // Join stays beside the score; on a very narrow card its label
              // shortens instead of dropping to its own line.
              flexWrap: 'nowrap',
              gap: 0.6,
              mt: 1,
              minWidth: 0,
            }}
          >
            <GroupScoreBadge score={groupScore} size="compact" />
            <Button
              disabled={actionDisabled}
              onClick={() => void join()}
              startIcon={
                isJoining ? (
                  <CircularProgress size={12} sx={{ color: 'inherit' }} />
                ) : isMember || actionState === 'joined' ? (
                  <CheckRoundedIcon />
                ) : actionState === 'pending' ? (
                  <ScheduleRoundedIcon />
                ) : (
                  <GroupAddRoundedIcon />
                )
              }
              sx={{
                backgroundColor: alpha(joinColor, 0.12),
                border: `0.75px solid ${alpha(joinColor, 0.78)}`,
                borderRadius: '6px',
                color: joinColor,
                flexShrink: 1,
                fontSize: 12,
                fontWeight: 600,
                height: 26,
                lineHeight: 1,
                minHeight: 26,
                minWidth: 0,
                overflow: 'hidden',
                px: 0.85,
                textOverflow: 'ellipsis',
                textTransform: 'none',
                whiteSpace: 'nowrap',
                '& .MuiButton-startIcon': { ml: 0, mr: 0.5 },
                '& .MuiButton-startIcon > svg': { fontSize: 15 },
                '&:hover': { backgroundColor: alpha(joinColor, 0.2) },
                '&.Mui-disabled': {
                  backgroundColor: alpha(joinColor, 0.06),
                  borderColor: alpha(joinColor, 0.4),
                  color: alpha(joinColor, 0.85),
                },
              }}
            >
              <Box
                component="span"
                sx={{ overflow: 'hidden', textOverflow: 'ellipsis' }}
              >
                {actionLabel}
              </Box>
            </Button>
          </Box>
          <Box
            sx={{
              alignItems: 'center',
              color: 'text.secondary',
              display: 'flex',
              gap: 0.5,
              mt: 0.9,
            }}
          >
            <GroupsRoundedIcon sx={{ fontSize: 14 }} />
            <Typography sx={{ fontSize: 12.5 }}>
              {memberCount} {memberCount === 1 ? 'member' : 'members'}
            </Typography>
          </Box>
        </Box>
      </Box>
    </Box>
  );
}

export function ReticulumGroupInvitePreviews({ source }: { source: string }) {
  const invites = useMemo(
    () => parseReticulumGroupInviteLinks(source),
    [source]
  );
  if (invites.length === 0) return null;
  return (
    <>
      {invites.map((invite) =>
        invite.validSyntax && invite.groupId ? (
          <InviteCard groupId={invite.groupId} key={invite.link} />
        ) : (
          <InvalidInvitePreview key={invite.link} />
        )
      )}
    </>
  );
}
