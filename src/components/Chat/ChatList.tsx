import {
  useCallback,
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useMemo,
  useReducer,
} from 'react';
import { flushSync } from 'react-dom';
import type {
  PointerEvent as ReactPointerEvent,
  WheelEvent as ReactWheelEvent,
} from 'react';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import { MessageItem } from './MessageItem';
import { DirectCallHistoryRow } from './DirectCallHistoryRow';
import { DirectFriendEventRow } from './DirectFriendEventRow';
import type { ReticulumChannelLinkAccess } from './MessageDisplay';
import { subscribeToEvent, unsubscribeFromEvent } from '../../utils/events';
import {
  alpha,
  Box,
  Button,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import KeyboardArrowDownRoundedIcon from '@mui/icons-material/KeyboardArrowDownRounded';
import ChatBubbleRoundedIcon from '@mui/icons-material/ChatBubbleRounded';
import { useSetAtom } from 'jotai';
import { ChatOptions } from './ChatOptions';
import ErrorBoundary from '../../common/ErrorBoundary';
import { recordAppError } from '../../utils/appErrorRing';
import {
  heldVirtualItemSize,
  measureLaidOutVirtualItem,
  type MeasuringVirtualizer,
} from '../../utils/virtualMeasure';
import { describeChatRowShape } from './chatRowShape';
import { DeleteAlbumQuestion } from './files/DeleteAlbumQuestion';
import { useChatAlbums, useDeleteWithAlbum } from './files/useChatAlbums';
import { mergeEditTimes } from './editTimes';
import { useTranslation } from 'react-i18next';
import { mobileChatHeaderCollapsedAtom } from '../../atoms/global';
import { applyOwnReactions, isReactionQueueItem } from './optimisticReactions';
import { useOwnReactionChanges } from './useOwnReactionChanges';
import {
  ChatMediaGalleryContext,
  collectChatMedia,
  type ChatMediaGallerySource,
} from './chatMediaGallery';
import { ReadingPlace } from './ReadingPlace';
import { isGoLayout } from '../../layout/goLayout';
import { landscapeListPadFor } from './landscapeComposer';

type ReactionItem = {
  sender: string;
  senderName?: string;
};

export type ReactionsMap = {
  [reactionType: string]: ReactionItem[];
};

const RETICULUM_BOTTOM_PIN_THRESHOLD_PX = 16;
// How far above the newest message a reader can be parked and still have the
// end of the thread treated as what they are looking at. Inside this, a
// growing composer slides the messages up with it instead of eating them;
// beyond it the reader is somewhere they chose, and nothing moves.
const COMPOSER_KEEP_BOTTOM_PX = 240;

const getReactionLayoutSignature = (reactions: ReactionsMap | null) => {
  if (!reactions) return '';
  const visibleReactions = Object.entries(reactions)
    .map(([reaction, items]) => [reaction, items?.length ?? 0] as const)
    .filter(([, count]) => count > 0);
  return visibleReactions.length > 0 ? JSON.stringify(visibleReactions) : '';
};

// Any row fault is worth a redraw: a remount clears row state (an open
// who-reacted list), and ErrorBoundary caps the retries.
const recoverChatRowFault = () => true;

const getMessageTimestampMs = (message: any): number | null => {
  const value = Number(message?.timestamp);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value < 1_000_000_000_000 ? value * 1000 : value;
};

const messageHasReplyContext = (message: any): boolean => {
  const repliedTo =
    message?.repliedTo ||
    message?.message?.repliedTo ||
    message?.replyToEventId;
  return typeof repliedTo === 'string' && repliedTo.length > 0;
};

const messageLooksTall = (message: any): boolean => {
  if (!message || typeof message !== 'object') return false;
  if (messageHasReplyContext(message)) return true;
  const text = String(
    message?.messageText ??
      message?.text ??
      message?.message?.messageText ??
      message?.message?.text ??
      ''
  );
  if (text.includes('qortal://')) return true;
  if ((message?.images || message?.message?.images || [])?.length > 0)
    return true;
  if ((message?.attachments || message?.message?.attachments || [])?.length > 0)
    return true;
  return text.length > 180;
};

const estimateReticulumMessageHeight = (message: any): number => {
  let height = 72;
  if (messageHasReplyContext(message)) height += 96;
  const text = String(
    message?.messageText ??
      message?.text ??
      message?.message?.messageText ??
      message?.message?.text ??
      ''
  );
  if (text.includes('qortal://')) height += 64;
  if ((message?.images || message?.message?.images || [])?.length > 0)
    height += 160;
  if ((message?.attachments || message?.message?.attachments || [])?.length > 0)
    height += 72;
  // Long unbroken qortal links wrap into many lines on narrow phones.
  height += Math.min(160, Math.floor(text.length / 48) * 18);
  return height;
};

const isReticulumMessageContinuation = (
  previousMessage: any,
  message: any
): boolean => {
  if (
    !previousMessage ||
    !message ||
    previousMessage?.divide ||
    message?.divide
  ) {
    return false;
  }
  if (!previousMessage?.sender || previousMessage.sender !== message?.sender) {
    return false;
  }
  // Keep reply cards and the following text as separate visual blocks. On
  // phones, grouping buries short follow-ups like "Ok, fixed" under a tall
  // link/reply bubble so they look missing.
  if (
    messageHasReplyContext(previousMessage) ||
    messageHasReplyContext(message) ||
    messageLooksTall(previousMessage)
  ) {
    return false;
  }
  const previousSystemType =
    previousMessage?.qchatSystem?.type ||
    previousMessage?.decryptedData?.qchatSystem?.type;
  const systemType =
    message?.qchatSystem?.type || message?.decryptedData?.qchatSystem?.type;
  if (previousSystemType || systemType) return false;

  const previousTimestamp = getMessageTimestampMs(previousMessage);
  const timestamp = getMessageTimestampMs(message);
  if (previousTimestamp === null || timestamp === null) return false;

  const elapsed = timestamp - previousTimestamp;
  return elapsed >= 0 && elapsed <= 2 * 60 * 1000;
};

type ChatListProps = {
  [key: string]: any;
  initialMessages: any;
  myAddress: any;
  tempMessages: any;
  onReply: any;
  onEdit: any;
  onDelete?: any;
  /** Both get a given-up message's queue identifier (MessageQueueContext). */
  onRemoveFailedMessage?: (identifier: string) => void;
  onResendFailedMessage?: (identifier: string) => void;
  handleReaction: any;
  chatReferences: any;
  tempChatReferences: any;
  members?: any;
  myName?: any;
  selectedGroup?: any;
  enableMentions?: any;
  openQManager?: any;
  onAcceptQchatFileTransfer?: (message: any) => void;
  qchatFileTransferStates?: Record<string, any>;
  qchatCompletedTransfers?: Record<string, any>;
  hasSecretKey?: any;
  isPrivate?: any;
  /** Hide the floating ChatOptions trigger strip (triggers live in the mobile
   *  chat header instead). The search/mention panels still render. */
  chatOptionsHideTriggers?: boolean;
  reticulumChatEnabled?: boolean;
  reticulumInitialHistoryReady?: boolean;
  reticulumNavigationPending?: boolean;
  reticulumGroupAvatarOwnerName?: string;
  reticulumGroupDisplayName?: string;
  reticulumMentionUsers?: Record<
    string,
    { address: string; name?: string; role?: 'admin' | 'owner' }
  >;
  reticulumChannelLinkAccess?: ReticulumChannelLinkAccess;
  reticulumMemberJoinedByAddress?: Record<string, number>;
  reticulumMemberRolesByAddress?: Record<string, 'owner' | 'admin'>;
  reticulumMemberRolesReady?: boolean;
  reticulumUnreadCount?: number;
  onReticulumUnreadAcknowledged?: () => void;
  reticulumViewActive?: boolean;
  /** The messages missed while this device was away are still coming in. */
  reticulumCatchingUp?: boolean;
  reticulumReadEntryToken?: number;
  reticulumDiscussionReplyCounts?: Record<string, number>;
  onOpenReticulumDiscussion?: (message: any) => void;
  secretKeyObject?: any;
  compactScrollButton?: boolean;
  chatId?: any;
  hasOlderMessages?: boolean;
  hasNewerMessages?: boolean;
  isLoadingOlderMessages?: boolean;
  isLoadingNewerMessages?: boolean;
  onLoadOlder?: () =>
    | void
    | { added?: number }
    | Promise<void | { added?: number }>;
  onLoadNewer?: () =>
    | void
    | { added?: number }
    | Promise<void | { added?: number }>;
  onJumpToLatest?: () =>
    | void
    | { success?: boolean }
    | Promise<void | { success?: boolean }>;
  scrollToMessageId?: string;
  scrollToMessageNonce?: number;
};

export const ChatList = ({
  initialMessages,
  myAddress,
  tempMessages,
  onReply,
  onEdit,
  onDelete,
  onRemoveFailedMessage,
  onResendFailedMessage,
  handleReaction,
  chatReferences,
  tempChatReferences,
  members,
  myName,
  selectedGroup,
  enableMentions,
  openQManager,
  onAcceptQchatFileTransfer,
  qchatFileTransferStates,
  qchatCompletedTransfers,
  hasSecretKey,
  isPrivate,
  chatOptionsHideTriggers = false,
  reticulumChatEnabled = false,
  reticulumInitialHistoryReady = true,
  reticulumNavigationPending = false,
  reticulumGroupAvatarOwnerName,
  reticulumGroupDisplayName,
  reticulumMentionUsers,
  reticulumChannelLinkAccess,
  reticulumMemberJoinedByAddress,
  reticulumMemberRolesByAddress,
  reticulumMemberRolesReady = true,
  reticulumUnreadCount = 0,
  onReticulumUnreadAcknowledged,
  reticulumViewActive = true,
  reticulumCatchingUp = false,
  reticulumReadEntryToken,
  reticulumDiscussionReplyCounts,
  onOpenReticulumDiscussion,
  secretKeyObject,
  compactScrollButton = false,
  chatId,
  hasOlderMessages,
  hasNewerMessages = false,
  isLoadingOlderMessages = false,
  isLoadingNewerMessages = false,
  onLoadOlder,
  onLoadNewer,
  onJumpToLatest,
  scrollToMessageId,
  scrollToMessageNonce,
}: ChatListProps) => {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));
  const isLandscape = useMediaQuery('(orientation: landscape)');
  // Extra scroll room at the bottom so the last (possibly long) message can be
  // scrolled clear of the floating landscape composer / pen FAB (none on GO).
  const landscapeBottomPad = landscapeListPadFor({
    go: isGoLayout(),
    isMobile,
    isLandscape,
  });
  const parentRef = useRef(null);
  const [messages, setMessages] = useState(initialMessages);
  const appliedInitialMessagesRef = useRef(initialMessages);
  const appliedTempMessagesRef = useRef(tempMessages);
  const reticulumMessageInputsReadyRef = useRef(true);
  const [showScrollButton, setShowScrollButton] = useState(false);
  const [showScrollDownButton, setShowScrollDownButton] = useState(false);
  const scrollingIntervalRef = useRef<number | null>(null);
  const setHeaderCollapsed = useSetAtom(mobileChatHeaderCollapsedAtom);
  const headerCollapsedRef = useRef(false);

  // Collapse the group section tabs once the user scrolls into the
  // conversation; reveal them again near the top. Position-based with a wide
  // hysteresis band (collapse past 90px, expand under 24px) so it can't
  // flicker on momentum/elastic scrolling. The header only acts on this in
  // landscape, where vertical room is scarce.
  const handleListScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      const top = e.currentTarget.scrollTop;
      if (!headerCollapsedRef.current && top > 90) {
        headerCollapsedRef.current = true;
        setHeaderCollapsed(true);
      } else if (headerCollapsedRef.current && top < 24) {
        headerCollapsedRef.current = false;
        setHeaderCollapsed(false);
      }
    },
    [setHeaderCollapsed]
  );

  useEffect(() => {
    // Always start expanded when (re)entering a chat.
    headerCollapsedRef.current = false;
    setHeaderCollapsed(false);
    return () => {
      headerCollapsedRef.current = false;
      setHeaderCollapsed(false);
    };
  }, [chatId, setHeaderCollapsed]);
  // By their keys: a row's number changes with each message before it.
  const [highlightedMessageKey, setHighlightedMessageKey] = useState<
    string | null
  >(null);
  const [reticulumUnreadBoundaryKey, setReticulumUnreadBoundaryKey] = useState<
    string | null
  >(null);
  const hasLoadedInitialRef = useRef(false);
  const highlightTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  const scrollRetryTimeoutsRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const scrollRetryFrameRef = useRef<number | null>(null);
  const scrollRetrySequenceRef = useRef(0);
  const lastHandledScrollTargetRef = useRef('');
  const lastSeenUnreadMessageTimestamp = useRef(null);
  const loadingOlderFromScrollRef = useRef(false);
  const loadingNewerFromScrollRef = useRef(false);
  const lastAutoFillMessageCountRef = useRef(-1);
  const previousMessageCountRef = useRef(0);
  const previousFirstMessageKeyRef = useRef('');
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const readingPlaceRef = useRef<ReadingPlace | null>(null);
  const reticulumUnreadPromptShownRef = useRef(false);
  const lastReticulumReadEntryTokenRef = useRef<number | null>(null);
  const reticulumViewWasActiveRef = useRef(false);
  const reticulumPinnedToBottomRef = useRef(false);
  const reticulumFollowBottomRef = useRef(false);
  const reticulumReadingPositionLockedRef = useRef(false);
  const reticulumReaderGestureRef = useRef(false);
  // While missed messages come in, the end is not followed, unless the reader
  // asks for it: by the button, or with a message of their own.
  const reticulumCatchingUpRef = useRef(false);
  const reticulumAskedForEndRef = useRef(false);
  const reticulumHeldAtEndRef = useRef(false);
  const knownMessageKeysRef = useRef<Set<string>>(new Set());
  const newBelowKeysRef = useRef<Set<string>>(new Set());
  const [newBelowCount, setNewBelowCount] = useState(0);
  const reticulumReactionLayoutRef = useRef<{
    chatIdentity: string;
    signatures: Map<string, string>;
  }>({ chatIdentity: '', signatures: new Map() });
  const lastScrollMetricsRef = useRef({
    clientHeight: 0,
    scrollHeight: 0,
    scrollTop: 0,
  });
  const pendingInitialReticulumBottomRef = useRef(false);
  const pendingInitialReticulumUnreadIndexRef = useRef<number | null>(null);
  const initialReticulumRevealFrameRef = useRef<number | null>(null);
  const [positionedReticulumChatIdentity, setPositionedReticulumChatIdentity] =
    useState('');
  /** The chat whose list has been put where it opens. */
  const landedChatIdentityRef = useRef('');
  landedChatIdentityRef.current = positionedReticulumChatIdentity;
  const [
    positionedReticulumScrollTargetKey,
    setPositionedReticulumScrollTargetKey,
  ] = useState('');
  // Counts the shows of a parked chat (an <Activity> show runs effects again;
  // the first mount is not one), once any row has fallen on its error
  // fallback. Only the rows' error boundaries read it: a row left on
  // "invalid data" by something it is not keyed on (member roles, mention
  // users) gets another try on each return, as it did when marking the chat
  // seen gave every row a new message object. Healthy rows ignore it.
  const [rowRevealEpoch, setRowRevealEpoch] = useState(0);
  const rowRevealMountedRef = useRef(false);
  const rowFaultCaughtRef = useRef(false);
  useEffect(() => {
    if (!rowRevealMountedRef.current) {
      rowRevealMountedRef.current = true;
      return;
    }
    if (rowFaultCaughtRef.current) setRowRevealEpoch((epoch) => epoch + 1);
  }, []);

  // DM friend banners: who has an "added as a friend" event in this chat,
  // so an old "add them back" banner reads plainly once both did.
  const dmFriendEventActors = useMemo(() => {
    const actors = new Set<string>();
    if (!Array.isArray(initialMessages)) return actors;
    for (const message of initialMessages) {
      const actor = String(message?.dmFriendEvent?.actorAddress || '');
      if (actor) actors.add(actor);
    }
    return actors;
  }, [initialMessages]);

  const chatIdentity = useMemo(() => {
    if (chatId != null) {
      if (typeof chatId === 'object') {
        if (chatId.groupId != null) return `group:${chatId.groupId}`;
        if (chatId.id != null) return `chat:${chatId.id}`;
        if (chatId.address != null) return `direct:${chatId.address}`;
      }
      return String(chatId);
    }
    if (selectedGroup?.groupId != null) return `group:${selectedGroup.groupId}`;
    if (selectedGroup?.id != null) return `group:${selectedGroup.id}`;
    return 'chat';
  }, [chatId, selectedGroup?.groupId, selectedGroup?.id]);
  // Which double-tap reaction applies: one per group (all its channels share
  // it) and one per DM.
  const reactionChatKey = useMemo(() => {
    if (selectedGroup != null && typeof selectedGroup !== 'object') {
      return `group:${selectedGroup}`;
    }
    if (selectedGroup?.groupId != null) return `group:${selectedGroup.groupId}`;
    if (typeof chatId === 'string' && chatId) return `direct:${chatId}`;
    return undefined;
  }, [chatId, selectedGroup]);
  const mountedChatIdentityRef = useRef(chatIdentity);
  const reticulumScrollTargetKey = scrollToMessageId
    ? `${scrollToMessageId}:${scrollToMessageNonce ?? 0}`
    : '';
  const reticulumScrollTargetKeyRef = useRef(reticulumScrollTargetKey);
  reticulumScrollTargetKeyRef.current = reticulumScrollTargetKey;

  // Shared scroll button styling (memoized so Button sx refs stay stable)
  const scrollButtonSx = useMemo(
    () => ({
      position: 'absolute' as const,
      right: 20,
      bottom: 20,
      zIndex: 10,
      borderRadius: '24px',
      textTransform: 'none' as const,
      fontWeight: 600,
      fontSize: '0.875rem',
      px: 2,
      py: 1.25,
      boxShadow:
        theme.palette.mode === 'dark'
          ? '0 4px 20px rgba(0,0,0,0.4), 0 0 0 1px rgba(255,255,255,0.08)'
          : '0 4px 14px rgba(0,0,0,0.12), 0 0 0 1px rgba(0,0,0,0.06)',
      backgroundColor: theme.palette.background.paper,
      color: theme.palette.text.primary,
      border: `1px solid ${theme.palette.divider}`,
      transition:
        'box-shadow 0.2s ease, transform 0.15s ease, background-color 0.2s ease',
      '&:hover': {
        backgroundColor: theme.palette.action.hover,
        boxShadow:
          theme.palette.mode === 'dark'
            ? `0 6px 24px rgba(0,0,0,0.5), 0 0 0 1px ${theme.palette.primary.main}40`
            : `0 6px 20px rgba(0,0,0,0.15), 0 0 0 1px ${theme.palette.primary.light}60`,
      },
      '&:active': {
        transform: 'scale(0.98)',
      },
    }),
    [theme]
  );
  // Round arrow button: a full 44px touch target on phones.
  const scrollButtonCompactPx = isMobile ? 44 : 40;
  const scrollButtonCompactSx = useMemo(
    () => ({
      ...scrollButtonSx,
      right: 16,
      bottom: 16,
      borderRadius: '50%',
      px: 0,
      py: 0,
      minWidth: scrollButtonCompactPx,
      width: scrollButtonCompactPx,
      height: scrollButtonCompactPx,
      '& .MuiButton-startIcon': { margin: 0 },
    }),
    [scrollButtonSx, scrollButtonCompactPx]
  );
  // Phones don't have room for a labelled pill floating over the thread.
  const useCompactScrollButton = compactScrollButton || isMobile;
  const getMessageKey = useCallback(
    (message: any, index: number) =>
      message?.tempSignature ||
      message?.signature ||
      message?.identifier ||
      `${chatIdentity}:row:${index}`,
    [chatIdentity]
  );

  // A search/reply jump is still looking for its row, by the row's number.
  const positioningScrollTarget =
    reticulumChatEnabled &&
    reticulumScrollTargetKey !== '' &&
    positionedReticulumScrollTargetKey !== reticulumScrollTargetKey;

  const initialReticulumLandingIndex = useMemo(() => {
    if (
      !reticulumChatEnabled ||
      !reticulumInitialHistoryReady ||
      messages.length === 0
    ) {
      return -1;
    }
    if (scrollToMessageId) {
      const targetIndex = messages.findIndex(
        (message) =>
          message?.signature === scrollToMessageId ||
          message?.tempSignature === scrollToMessageId ||
          message?.identifier === scrollToMessageId ||
          message?.message?.signature === scrollToMessageId
      );
      if (targetIndex >= 0) return targetIndex;
    }
    const unreadCount = Math.max(0, Number(reticulumUnreadCount) || 0);
    if (unreadCount > 0) {
      const unreadIndexes = messages.reduce<number[]>(
        (indexes, message, index) => {
          if (
            !message?.chatReference &&
            !message?.isTemp &&
            message?.sender !== myAddress
          ) {
            indexes.push(index);
          }
          return indexes;
        },
        []
      );
      if (unreadIndexes.length > 0) {
        return unreadIndexes[Math.max(0, unreadIndexes.length - unreadCount)];
      }
    }
    return messages.length - 1;
  }, [
    messages,
    myAddress,
    reticulumChatEnabled,
    reticulumInitialHistoryReady,
    reticulumUnreadCount,
    scrollToMessageId,
  ]);

  const pendingReticulumScrollTargetIndex = useMemo(() => {
    if (
      !reticulumChatEnabled ||
      !scrollToMessageId ||
      !reticulumScrollTargetKey ||
      positionedReticulumScrollTargetKey === reticulumScrollTargetKey
    ) {
      return -1;
    }
    return messages.findIndex(
      (message) =>
        message?.signature === scrollToMessageId ||
        message?.tempSignature === scrollToMessageId ||
        message?.identifier === scrollToMessageId ||
        message?.message?.signature === scrollToMessageId
    );
  }, [
    messages,
    positionedReticulumScrollTargetKey,
    reticulumChatEnabled,
    reticulumScrollTargetKey,
    scrollToMessageId,
  ]);

  const extractVirtualRows = useCallback(
    (range: Parameters<typeof defaultRangeExtractor>[0]) => {
      const indexes = defaultRangeExtractor(range);
      if (
        pendingReticulumScrollTargetIndex < 0 ||
        indexes.includes(pendingReticulumScrollTargetIndex)
      ) {
        return indexes;
      }
      // A search target can be dozens of variable-height rows away from the
      // currently mounted range. Keep that one row mounted until positioning
      // completes so the first navigation has real DOM geometry to align to,
      // rather than depending on a cache populated by a previous click.
      return [...indexes, pendingReticulumScrollTargetIndex].sort(
        (left, right) => left - right
      );
    },
    [pendingReticulumScrollTargetIndex]
  );

  // A row that changes height after it mounted (an invite card or image
  // finishing, a reaction) is reported by the virtualizer's ResizeObserver.
  // TanStack moves scrollTop for rows above the viewport right there, but only
  // schedules the re-render that moves the rows, so one frame is painted with
  // everything shifted by the size change: a visible jump on phones. Render the
  // rows before that frame is painted instead.
  // A row out of the layout (the phone's chat pane hidden on Back to the
  // chat list, or any display:none ancestor while the list keeps running)
  // measures 0 for no real change: it keeps the size it has, which moves
  // nothing and draws nothing. Taken as a resize, it cost up to one
  // synchronous render per row on the hide, and the zeros kept made the next
  // show of the chat measure those rows again.
  const [, layoutVirtualRows] = useReducer((count: number) => count + 1, 0);
  const virtualRowResizedRef = useRef(false);
  const measureVirtualRowSize = useCallback(
    (
      element: Element,
      entry: ResizeObserverEntry | undefined,
      instance: MeasuringVirtualizer<Element>
    ) => {
      const size = measureLaidOutVirtualItem(element, entry, instance);
      if (size === null) return heldVirtualItemSize(element, instance);
      if (entry) {
        virtualRowResizedRef.current = true;
        queueMicrotask(() => {
          virtualRowResizedRef.current = false;
        });
      }
      return size;
    },
    []
  );
  const handleVirtualizerChange = useCallback(
    (_instance: unknown, sync: boolean) => {
      if (sync || !virtualRowResizedRef.current) return;
      virtualRowResizedRef.current = false;
      flushSync(layoutVirtualRows);
    },
    []
  );

  // The row that shows a message: the first of its album shows them all.
  const albumRowOfRef = useRef<(index: number) => number>((index) => index);

  // Initialize the virtualizer
  const rowVirtualizer = useVirtualizer({
    count: messages.length,
    getItemKey: (index) => getMessageKey(messages[index], index),
    getScrollElement: () => parentRef?.current,
    // Reply + long qortal:// rows are far taller than a plain chat line.
    // Under-estimating them on Android WebView causes absolute rows to overlap
    // (follow-up text looks glued under the link; middle messages vanish).
    estimateSize: useCallback(
      (index: number) =>
        albumRowOfRef.current(index) !== index
          ? 0
          : reticulumChatEnabled
            ? estimateReticulumMessageHeight(messages[index])
            : 80,
      [messages, reticulumChatEnabled]
    ),
    initialOffset:
      reticulumChatEnabled && initialReticulumLandingIndex >= 0
        ? initialReticulumLandingIndex *
          estimateReticulumMessageHeight(messages[initialReticulumLandingIndex])
        : 0,
    rangeExtractor: extractVirtualRows,
    measureElement: measureVirtualRowSize,
    onChange: handleVirtualizerChange,
    overscan: reticulumChatEnabled ? 5 : 10,
    useAnimationFrameWithResizeObserver: false,
  });
  // It follows its end, or a jump is still on its way: no place to hold.
  const reticulumListMovesItself = () =>
    reticulumFollowBottomRef.current ||
    positionedReticulumChatIdentity !== chatIdentity ||
    positioningScrollTarget;
  // ReadingPlace makes up for a row that changed its height. TanStack does it
  // one row at a time, from the place of the last scroll event: with rows
  // coming in and growing in the same step, that is no longer the reader's.
  rowVirtualizer.shouldAdjustScrollPositionOnItemSizeChange = (
    item,
    _delta,
    instance
  ) =>
    (!reticulumChatEnabled || reticulumListMovesItself()) &&
    item.start <
      // Its own rule, of what is private in its types.
      (instance as any).getScrollOffset() + (instance as any).scrollAdjustments;
  const virtualContentHeight = rowVirtualizer.getTotalSize();

  const clearScrollRetries = useCallback(() => {
    scrollRetrySequenceRef.current += 1;
    if (scrollRetryFrameRef.current !== null) {
      window.cancelAnimationFrame(scrollRetryFrameRef.current);
      scrollRetryFrameRef.current = null;
    }
    scrollRetryTimeoutsRef.current.forEach((timeoutId) => {
      window.clearTimeout(timeoutId);
    });
    scrollRetryTimeoutsRef.current = [];
  }, []);

  const clearInitialReticulumReveal = useCallback(() => {
    if (initialReticulumRevealFrameRef.current !== null) {
      window.cancelAnimationFrame(initialReticulumRevealFrameRef.current);
      initialReticulumRevealFrameRef.current = null;
    }
  }, []);

  useLayoutEffect(() => {
    if (
      !reticulumChatEnabled ||
      mountedChatIdentityRef.current === chatIdentity
    ) {
      return;
    }
    mountedChatIdentityRef.current = chatIdentity;
    clearScrollRetries();
    clearInitialReticulumReveal();
    if (highlightTimeoutRef.current) {
      window.clearTimeout(highlightTimeoutRef.current);
      highlightTimeoutRef.current = null;
    }
    hasLoadedInitialRef.current = false;
    lastHandledScrollTargetRef.current = '';
    lastSeenUnreadMessageTimestamp.current = null;
    loadingOlderFromScrollRef.current = false;
    loadingNewerFromScrollRef.current = false;
    lastAutoFillMessageCountRef.current = -1;
    previousMessageCountRef.current = 0;
    reticulumUnreadPromptShownRef.current = false;
    lastReticulumReadEntryTokenRef.current = null;
    reticulumViewWasActiveRef.current = false;
    reticulumPinnedToBottomRef.current = false;
    reticulumFollowBottomRef.current = false;
    reticulumReadingPositionLockedRef.current = false;
    reticulumReaderGestureRef.current = false;
    reticulumAskedForEndRef.current = false;
    reticulumHeldAtEndRef.current = false;
    newBelowKeysRef.current = new Set();
    setNewBelowCount(0);
    pendingInitialReticulumBottomRef.current = false;
    pendingInitialReticulumUnreadIndexRef.current = null;
    lastScrollMetricsRef.current = {
      clientHeight: 0,
      scrollHeight: 0,
      scrollTop: 0,
    };
    setHighlightedMessageKey(null);
    setReticulumUnreadBoundaryKey(null);
    setPositionedReticulumScrollTargetKey('');
    setShowScrollButton(false);
    setShowScrollDownButton(false);
  }, [
    chatIdentity,
    clearInitialReticulumReveal,
    clearScrollRetries,
    reticulumChatEnabled,
  ]);

  const scrollToIndexAfterMeasurements = useCallback(
    (
      index: number,
      align: 'start' | 'end' = 'end',
      retryDelays: number[] = [50, 150, 350, 700],
      rows: any[] = messagesRef.current
    ) => {
      if (index < 0) return;

      clearScrollRetries();
      const sequence = scrollRetrySequenceRef.current;
      const key = getMessageKey(rows[index], index);
      const scroll = () => {
        if (scrollRetrySequenceRef.current !== sequence) return;
        if (reticulumChatEnabled) {
          const scrollElement = parentRef.current as HTMLDivElement | null;
          // Other messages can come in before it between two tries.
          const indexNow = messagesRef.current.findIndex(
            (message, at) => getMessageKey(message, at) === key
          );
          const target = rowVirtualizer.getOffsetForIndex(
            indexNow < 0 ? index : indexNow,
            align
          );
          if (!scrollElement || !target) return;
          // Reticulum owns its measurement retries so reader input can cancel
          // them without issuing another programmatic scroll. TanStack's
          // scrollToIndex creates a private recursive timeout in dynamic mode.
          scrollElement.scrollTop = target[0];
          return;
        }
        rowVirtualizer.scrollToIndex(index, { align });
      };

      scroll();
      scrollRetryFrameRef.current = window.requestAnimationFrame(scroll);
      retryDelays.forEach((delay) => {
        const timeoutId = window.setTimeout(scroll, delay);
        scrollRetryTimeoutsRef.current.push(timeoutId);
      });
    },
    [clearScrollRetries, getMessageKey, reticulumChatEnabled, rowVirtualizer]
  );

  const scrollToIndexBeforeReveal = useCallback(
    (index: number, targetKey: string) => {
      if (index < 0 || !targetKey) return;

      clearScrollRetries();
      const sequence = scrollRetrySequenceRef.current;
      let previousOffset: number | null = null;
      let stableFrames = 0;
      let attempts = 0;

      // Let TanStack own the initial dynamic-row jump. Unlike a single
      // getOffsetForIndex call, scrollToIndex keeps correcting its estimate as
      // the replacement history window mounts and rows are measured. The
      // viewport stays hidden until the target DOM row is actually aligned,
      // so none of those measurement corrections are visible to the reader.
      rowVirtualizer.scrollToIndex(index, { align: 'start' });

      const positionAndMeasure = () => {
        if (
          scrollRetrySequenceRef.current !== sequence ||
          reticulumScrollTargetKeyRef.current !== targetKey
        ) {
          return;
        }
        const scrollElement = parentRef.current as HTMLDivElement | null;
        const target = rowVirtualizer.getOffsetForIndex(index, 'start');
        if (!scrollElement || !target) {
          attempts += 1;
          if (attempts >= 30) {
            scrollRetryFrameRef.current = null;
            if (scrollElement) {
              // Cancel any remaining private scrollToIndex measurement retry
              // before exposing the viewport.
              rowVirtualizer.scrollToOffset(scrollElement.scrollTop, {
                align: 'start',
              });
            }
            setPositionedReticulumScrollTargetKey(targetKey);
            return;
          }
          scrollRetryFrameRef.current =
            window.requestAnimationFrame(positionAndMeasure);
          return;
        }

        const nextOffset = target[0];
        // The estimated jump makes an off-window target mountable. Its actual
        // DOM geometry below is the authority for the final position.
        scrollElement.scrollTop = nextOffset;
        const targetRow = scrollElement.querySelector<HTMLElement>(
          `[data-index="${index}"]`
        );
        attempts += 1;
        const offsetIsStable =
          previousOffset !== null &&
          Math.abs(previousOffset - nextOffset) <= 0.5;
        let rowIsAligned = false;
        if (targetRow) {
          const viewportTop = scrollElement.getBoundingClientRect().top;
          const rowTop = targetRow.getBoundingClientRect().top;
          const correction = rowTop - viewportTop;
          if (Math.abs(correction) > 0.5) {
            scrollElement.scrollTop += correction;
          } else {
            rowIsAligned = true;
          }
        }
        if (targetRow && offsetIsStable && rowIsAligned) {
          stableFrames += 1;
        } else {
          stableFrames = 0;
        }
        previousOffset = nextOffset;

        // Dynamic rows are measured through an animation-frame ResizeObserver.
        // Do not reveal based only on a stable estimated offset: the real row
        // must be mounted and aligned for consecutive frames. The attempt cap
        // prevents an unexpected virtualizer failure from hiding chat forever.
        if (stableFrames >= 2 || attempts >= 30) {
          scrollRetryFrameRef.current = null;
          // scrollToOffset cancels TanStack's recursive scrollToIndex timeout.
          // Keeping the current offset makes that cancellation position-neutral.
          rowVirtualizer.scrollToOffset(scrollElement.scrollTop, {
            align: 'start',
          });
          setPositionedReticulumScrollTargetKey(targetKey);
          return;
        }
        scrollRetryFrameRef.current =
          window.requestAnimationFrame(positionAndMeasure);
      };

      positionAndMeasure();
    },
    [clearScrollRetries, rowVirtualizer]
  );

  useEffect(() => {
    // A parked chat shows again: with new messages still unseen further down,
    // the reader finds the place they left.
    const isShownAgain =
      landedChatIdentityRef.current === chatIdentity &&
      newBelowKeysRef.current.size > 0;
    if (isShownAgain) return;
    hasLoadedInitialRef.current = false;
    lastSeenUnreadMessageTimestamp.current = null;
    lastAutoFillMessageCountRef.current = -1;
    previousMessageCountRef.current = 0;
    reticulumUnreadPromptShownRef.current = false;
    reticulumPinnedToBottomRef.current = false;
    reticulumFollowBottomRef.current = false;
    reticulumReadingPositionLockedRef.current = false;
    reticulumReaderGestureRef.current = false;
    lastScrollMetricsRef.current = {
      clientHeight: 0,
      scrollHeight: 0,
      scrollTop: 0,
    };
    pendingInitialReticulumBottomRef.current = false;
    pendingInitialReticulumUnreadIndexRef.current = null;
    setReticulumUnreadBoundaryKey(null);
    setPositionedReticulumChatIdentity('');
    setPositionedReticulumScrollTargetKey('');
    clearInitialReticulumReveal();
    clearScrollRetries();
  }, [chatIdentity, clearInitialReticulumReveal, clearScrollRetries]);

  useEffect(() => {
    return () => {
      clearScrollRetries();
      clearInitialReticulumReveal();
    };
  }, [clearInitialReticulumReveal, clearScrollRetries]);

  const isPinnedToBottom = useCallback(() => {
    const scrollElement = parentRef.current as HTMLDivElement | null;
    if (!scrollElement) return false;

    // Reticulum follows only when the reader is actually at the end. A tiny
    // tolerance accounts for sub-pixel layout without treating an upward read
    // position as pinned.
    const isPinned =
      scrollElement.scrollHeight -
        scrollElement.scrollTop -
        scrollElement.clientHeight <=
      1;
    if (reticulumChatEnabled) {
      if (reticulumCatchingUpRef.current && !reticulumAskedForEndRef.current) {
        if (reticulumFollowBottomRef.current) {
          reticulumHeldAtEndRef.current = true;
        }
        reticulumFollowBottomRef.current = false;
        reticulumPinnedToBottomRef.current = false;
        return false;
      }
      const readingPositionLocked = reticulumReadingPositionLockedRef.current;
      reticulumPinnedToBottomRef.current = isPinned && !readingPositionLocked;
      if (isPinned && !readingPositionLocked) {
        reticulumFollowBottomRef.current = true;
      }
      // Once bottom-following is active, only an explicit reader gesture may
      // release it. A transient virtualizer offset during a state refresh must
      // still count as following the bottom.
      return (
        !readingPositionLocked && (isPinned || reticulumFollowBottomRef.current)
      );
    }
    return isPinned;
  }, [reticulumChatEnabled]);

  const loadOlderFromTop = useCallback(async () => {
    if (!onLoadOlder) return;
    if (hasOlderMessages === false) return;
    if (positioningScrollTarget) return;
    if (isLoadingOlderMessages || loadingOlderFromScrollRef.current) return;

    loadingOlderFromScrollRef.current = true;
    try {
      await onLoadOlder();
    } finally {
      loadingOlderFromScrollRef.current = false;
    }
  }, [
    hasOlderMessages,
    isLoadingOlderMessages,
    onLoadOlder,
    positioningScrollTarget,
  ]);

  // Of the messages that came in below the reader, those not seen yet.
  const updateNewBelow = useCallback(() => {
    const scrollElement = parentRef.current as HTMLDivElement | null;
    const newBelow = newBelowKeysRef.current;
    if (!scrollElement?.clientHeight || newBelow.size === 0) return;
    const viewBottom = scrollElement.scrollTop + scrollElement.clientHeight;
    let count = 0;
    for (const { end, key, start } of rowVirtualizer.measurementsCache) {
      if (!newBelow.has(String(key))) continue;
      // One without a height, at the very end, is not below it.
      if (start >= viewBottom - 1 && end > viewBottom + 1) count += 1;
      else newBelow.delete(String(key));
    }
    // Deleted meanwhile. One that is known but has no row is on its way in.
    newBelow.forEach((key) => {
      if (!knownMessageKeysRef.current.has(key)) newBelow.delete(key);
    });
    setNewBelowCount(count);
  }, [rowVirtualizer]);
  useLayoutEffect(updateNewBelow, [messages, updateNewBelow]);

  const handleReadingPlaceMoved = (scrollTop: number) => {
    const scrollElement = parentRef.current as HTMLDivElement | null;
    if (!scrollElement) return;
    lastScrollMetricsRef.current = {
      clientHeight: scrollElement.clientHeight,
      scrollHeight: scrollElement.scrollHeight,
      scrollTop,
    };
  };

  const loadNewerFromBottom = useCallback(async () => {
    if (!onLoadNewer || hasNewerMessages === false) return;
    if (isLoadingNewerMessages || loadingNewerFromScrollRef.current) return;
    loadingNewerFromScrollRef.current = true;
    try {
      await onLoadNewer();
    } finally {
      loadingNewerFromScrollRef.current = false;
    }
  }, [hasNewerMessages, isLoadingNewerMessages, onLoadNewer]);

  const handleScroll = useCallback(() => {
    const scrollElement = parentRef.current as HTMLDivElement | null;
    if (!scrollElement) return;
    if (reticulumChatEnabled) {
      const distanceFromBottom =
        scrollElement.scrollHeight -
        scrollElement.scrollTop -
        scrollElement.clientHeight;
      const physicallyAtBottom = distanceFromBottom <= 1;
      // An explicit reader gesture owns the viewport as soon as it starts,
      // even while it is still inside the normal near-bottom tolerance. Give
      // bottom-follow back only after that gesture actually reaches the end.
      // Programmatic search/history positioning also uses the reading lock,
      // but does not set the gesture flag, so a clamped target cannot
      // accidentally start forward pagination.
      if (
        reticulumReadingPositionLockedRef.current &&
        reticulumReaderGestureRef.current &&
        physicallyAtBottom
      ) {
        reticulumReadingPositionLockedRef.current = false;
        reticulumReaderGestureRef.current = false;
      }
      const isPinned = distanceFromBottom <= RETICULUM_BOTTOM_PIN_THRESHOLD_PX;
      const previousMetrics = lastScrollMetricsRef.current;
      const contentSizeChanged =
        previousMetrics.scrollHeight !== 0 &&
        (previousMetrics.scrollHeight !== scrollElement.scrollHeight ||
          previousMetrics.clientHeight !== scrollElement.clientHeight);

      reticulumPinnedToBottomRef.current =
        isPinned && !reticulumReadingPositionLockedRef.current;
      if (
        isPinned &&
        !hasNewerMessages &&
        !reticulumReadingPositionLockedRef.current
      ) {
        if (
          !reticulumCatchingUpRef.current ||
          reticulumAskedForEndRef.current
        ) {
          reticulumFollowBottomRef.current = true;
        } else {
          reticulumHeldAtEndRef.current = true;
        }
      } else if (hasNewerMessages) {
        reticulumFollowBottomRef.current = false;
      } else if (reticulumFollowBottomRef.current) {
        // Keep the last messages in view when the composer grows (more text,
        // Aa tray) and shrinks this viewport. Layout-only scroll events are
        // not reader intent; user gestures clear follow before they arrive.
        scrollElement.scrollTop = scrollElement.scrollHeight;
        reticulumPinnedToBottomRef.current = true;
      }
      if (isPinned) {
        setShowScrollButton(false);
        setShowScrollDownButton(false);
      }
      updateNewBelow();
    }
    if (scrollElement.scrollTop <= 160) {
      void loadOlderFromTop();
    }
    const distanceFromBottom =
      scrollElement.scrollHeight -
      scrollElement.scrollTop -
      scrollElement.clientHeight;
    if (
      distanceFromBottom <= 160 &&
      hasNewerMessages &&
      !reticulumReadingPositionLockedRef.current
    ) {
      void loadNewerFromBottom();
    }
    lastScrollMetricsRef.current = {
      clientHeight: scrollElement.clientHeight,
      scrollHeight: scrollElement.scrollHeight,
      scrollTop: scrollElement.scrollTop,
    };
  }, [
    hasNewerMessages,
    loadNewerFromBottom,
    loadOlderFromTop,
    reticulumChatEnabled,
    updateNewBelow,
  ]);

  // The reader stays where the missed messages begin while those come in, and
  // is back at the end afterwards when all of them fit on one screen.
  useLayoutEffect(() => {
    if (!reticulumChatEnabled) return;
    if (reticulumCatchingUp) {
      if (reticulumCatchingUpRef.current) return;
      reticulumCatchingUpRef.current = true;
      reticulumAskedForEndRef.current = false;
      isPinnedToBottom();
      if (reticulumHeldAtEndRef.current) clearScrollRetries();
      return;
    }
    reticulumCatchingUpRef.current = false;
    if (!reticulumViewActive || !reticulumHeldAtEndRef.current) return;
    reticulumHeldAtEndRef.current = false;
    const scrollElement = parentRef.current as HTMLDivElement | null;
    if (!scrollElement) return;
    const missed =
      scrollElement.scrollHeight -
      scrollElement.scrollTop -
      scrollElement.clientHeight;
    if (missed <= scrollElement.clientHeight) scrollToBottom();
  }, [
    clearScrollRetries,
    isPinnedToBottom,
    reticulumCatchingUp,
    reticulumChatEnabled,
    reticulumViewActive,
  ]);

  useLayoutEffect(() => {
    if (!reticulumChatEnabled || !reticulumFollowBottomRef.current) return;
    const scrollElement = parentRef.current as HTMLDivElement | null;
    if (!scrollElement) return;

    const pinToBottom = () => {
      const currentElement = parentRef.current as HTMLDivElement | null;
      if (!currentElement || !reticulumFollowBottomRef.current) return;
      currentElement.scrollTop = currentElement.scrollHeight;
      reticulumPinnedToBottomRef.current = true;
      lastScrollMetricsRef.current = {
        clientHeight: currentElement.clientHeight,
        scrollHeight: currentElement.scrollHeight,
        scrollTop: currentElement.scrollTop,
      };
    };

    pinToBottom();
    const frameId = window.requestAnimationFrame(pinToBottom);
    return () => window.cancelAnimationFrame(frameId);
  }, [reticulumChatEnabled, virtualContentHeight]);

  // Composer growth shrinks this viewport without changing message height.
  // Pin the thread so the last messages move up instead of sitting under the
  // typing box. Coalesce to one pin per frame so ResizeObserver and the
  // virtualizer cannot loop and freeze the WebView.
  useLayoutEffect(() => {
    const scrollElement = parentRef.current as HTMLDivElement | null;
    if (!scrollElement) return undefined;

    let pinFrame = 0;
    const pinIfFollowing = () => {
      if (pinFrame) return;
      pinFrame = window.requestAnimationFrame(() => {
        pinFrame = 0;
        if (typeof document !== 'undefined' && document.hidden) return;
        const currentElement = parentRef.current as HTMLDivElement | null;
        if (
          !currentElement ||
          currentElement.clientHeight < 8 ||
          currentElement.clientWidth < 8
        ) {
          return;
        }
        const previousMetrics = lastScrollMetricsRef.current;
        const viewportGrew =
          previousMetrics.clientHeight > 0 &&
          currentElement.clientHeight > previousMetrics.clientHeight + 8;
        const active = document.activeElement;
        const composerFocused =
          active instanceof HTMLElement &&
          Boolean(active.closest('.tiptap-chat-composer'));
        // Composer collapse grows this viewport and remounts virtualizer rows.
        // Skip the extra scroll write while the user is still typing.
        if (composerFocused && viewportGrew) {
          lastScrollMetricsRef.current = {
            clientHeight: currentElement.clientHeight,
            scrollHeight: currentElement.scrollHeight,
            scrollTop: currentElement.scrollTop,
          };
          return;
        }
        // A reader parked a little above the newest message is still reading
        // the end of the thread. The composer taking height off the bottom of
        // the viewport must not swallow what they were looking at, so hold the
        // distance to the end instead of the distance from the start and let
        // the messages slide up with the typing box. Being pinned is handled
        // below (that jumps to the end); further up the thread is a position
        // the reader chose, and nothing moves.
        const previousDistanceFromBottom =
          previousMetrics.scrollHeight -
          previousMetrics.scrollTop -
          previousMetrics.clientHeight;
        const followingBottom = reticulumChatEnabled
          ? reticulumFollowBottomRef.current
          : previousMetrics.clientHeight === 0 ||
            previousDistanceFromBottom <= RETICULUM_BOTTOM_PIN_THRESHOLD_PX;
        const shrankBy =
          previousMetrics.clientHeight > 0
            ? previousMetrics.clientHeight - currentElement.clientHeight
            : 0;
        if (
          !followingBottom &&
          shrankBy > 1 &&
          previousDistanceFromBottom <= COMPOSER_KEEP_BOTTOM_PX
        ) {
          currentElement.scrollTop = Math.min(
            currentElement.scrollHeight - currentElement.clientHeight,
            currentElement.scrollTop + shrankBy
          );
          lastScrollMetricsRef.current = {
            clientHeight: currentElement.clientHeight,
            scrollHeight: currentElement.scrollHeight,
            scrollTop: currentElement.scrollTop,
          };
          return;
        }
        if (reticulumChatEnabled) {
          if (!reticulumFollowBottomRef.current) {
            // Leaving the snapshot behind would measure the next resize
            // against a viewport two changes old.
            lastScrollMetricsRef.current = {
              clientHeight: currentElement.clientHeight,
              scrollHeight: currentElement.scrollHeight,
              scrollTop: currentElement.scrollTop,
            };
            return;
          }
        } else {
          const previous = lastScrollMetricsRef.current;
          const wasNearBottom =
            previous.clientHeight === 0 ||
            previous.scrollHeight -
              previous.scrollTop -
              previous.clientHeight <=
              16;
          if (!wasNearBottom) {
            lastScrollMetricsRef.current = {
              clientHeight: currentElement.clientHeight,
              scrollHeight: currentElement.scrollHeight,
              scrollTop: currentElement.scrollTop,
            };
            return;
          }
        }
        const distanceFromBottom =
          currentElement.scrollHeight -
          currentElement.scrollTop -
          currentElement.clientHeight;
        if (distanceFromBottom <= 4) return;
        currentElement.scrollTop = currentElement.scrollHeight;
        if (reticulumChatEnabled) {
          reticulumPinnedToBottomRef.current = true;
        }
        lastScrollMetricsRef.current = {
          clientHeight: currentElement.clientHeight,
          scrollHeight: currentElement.scrollHeight,
          scrollTop: currentElement.scrollTop,
        };
      });
    };

    const observer = new ResizeObserver(() => {
      readingPlaceRef.current?.shownAgain();
      pinIfFollowing();
    });
    observer.observe(scrollElement);
    return () => {
      observer.disconnect();
      if (pinFrame) window.cancelAnimationFrame(pinFrame);
    };
  }, [chatIdentity, reticulumChatEnabled]);

  const cancelReticulumScrollRetries = useCallback(() => {
    if (!reticulumChatEnabled) return;
    clearScrollRetries();
  }, [clearScrollRetries, reticulumChatEnabled]);

  const beginReticulumReaderScroll = useCallback(() => {
    reticulumReadingPositionLockedRef.current = true;
    reticulumReaderGestureRef.current = true;
    reticulumFollowBottomRef.current = false;
    reticulumPinnedToBottomRef.current = false;
    reticulumAskedForEndRef.current = false;
    reticulumHeldAtEndRef.current = false;
    pendingInitialReticulumBottomRef.current = false;
    cancelReticulumScrollRetries();
    // At the very top the gesture moves nothing, so no scroll event asks.
    if (parentRef.current?.scrollTop === 0) void loadOlderFromTop();
  }, [cancelReticulumScrollRetries, loadOlderFromTop]);

  const handleReticulumWheel = useCallback(
    (event: ReactWheelEvent<HTMLDivElement>) => {
      if (event.deltaY === 0) return;
      const scrollElement = event.currentTarget;
      const distanceFromBottom =
        scrollElement.scrollHeight -
        scrollElement.scrollTop -
        scrollElement.clientHeight;
      // A downward wheel while already at the end cannot move the viewport
      // and should not disable following future messages. The exception is a
      // deliberate gesture against an anchored search/history window: mark it
      // as reader-owned so the following scroll event can release that lock
      // and resume forward pagination.
      if (
        event.deltaY > 0 &&
        distanceFromBottom <= 1 &&
        !reticulumReadingPositionLockedRef.current
      ) {
        return;
      }
      beginReticulumReaderScroll();
    },
    [beginReticulumReaderScroll]
  );

  const handleReticulumPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      cancelReticulumScrollRetries();
      const scrollElement = event.currentTarget;
      const scrollbarWidth = Math.max(
        6,
        scrollElement.offsetWidth - scrollElement.clientWidth
      );
      const bounds = scrollElement.getBoundingClientRect();
      if (event.clientX >= bounds.right - scrollbarWidth - 2) {
        beginReticulumReaderScroll();
      }
    },
    [beginReticulumReaderScroll, cancelReticulumScrollRetries]
  );

  useEffect(() => {
    if (!onLoadOlder || hasOlderMessages === false) return;
    const scrollElement = parentRef.current as HTMLDivElement | null;
    // Off screen, or the rows are still on their way into the list: nothing
    // tells yet whether they fill it.
    if (!scrollElement || scrollElement.clientHeight === 0) return;
    if (messages.length === 0 && initialMessages?.length > 0) return;
    if (lastAutoFillMessageCountRef.current === messages.length) return;
    if (scrollElement.scrollHeight > scrollElement.clientHeight + 32) return;
    lastAutoFillMessageCountRef.current = messages.length;
    void loadOlderFromTop();
  }, [
    hasOlderMessages,
    initialMessages?.length,
    loadOlderFromTop,
    messages.length,
    onLoadOlder,
  ]);

  useEffect(() => {
    if (scrollingIntervalRef.current) {
      window.clearTimeout(scrollingIntervalRef.current);
      scrollingIntervalRef.current = null;
    }

    const scrollElement = parentRef.current as HTMLDivElement | null;
    if (!scrollElement || rowVirtualizer.isScrolling) {
      setShowScrollDownButton(false);
      return undefined;
    }

    const shouldShowScrollDownButton = () => {
      const currentElement = parentRef.current as HTMLDivElement | null;
      if (!currentElement) return false;
      const { scrollTop, scrollHeight, clientHeight } = currentElement;
      const hasScrollableOverflow = scrollHeight > clientHeight + 4;
      const distanceFromBottom = scrollHeight - scrollTop - clientHeight;
      return hasScrollableOverflow && distanceFromBottom > 4;
    };

    if (!shouldShowScrollDownButton()) {
      setShowScrollDownButton(false);
      return undefined;
    }

    scrollingIntervalRef.current = window.setTimeout(() => {
      scrollingIntervalRef.current = null;
      setShowScrollDownButton(shouldShowScrollDownButton());
    }, 250);

    return () => {
      if (scrollingIntervalRef.current) {
        window.clearTimeout(scrollingIntervalRef.current);
        scrollingIntervalRef.current = null;
      }
    };
  }, [
    chatIdentity,
    messages.length,
    rowVirtualizer.isScrolling,
    virtualContentHeight,
  ]);

  // Update message list with unique signatures and tempMessages
  useEffect(() => {
    if (reticulumChatEnabled && !reticulumInitialHistoryReady) {
      reticulumMessageInputsReadyRef.current = false;
      previousMessageCountRef.current = 0;
      // The viewport is already hidden for the new chat identity. Retaining
      // the old internal rows until the replacement history arrives avoids an
      // otherwise wasted empty-list render; they can never become visible
      // under the new channel.
      return;
    }

    const uniqueInitialMessagesMap = new Map();

    // Only add a message if it doesn't already exist in the Map
    initialMessages.forEach((message) => {
      if (!message || typeof message !== 'object') return;
      const signature = message.signature || message.tempSignature;
      if (!signature) return;
      if (!uniqueInitialMessagesMap.has(signature)) {
        uniqueInitialMessagesMap.set(signature, message);
      }
    });

    const uniqueInitialMessages = Array.from(uniqueInitialMessagesMap.values())
      .filter((message) => {
        const directType =
          message?.type ||
          message?.decryptedData?.type ||
          message?.decryptedData?.data?.type;
        const directStatus =
          message?.status ||
          message?.data?.status ||
          message?.decryptedData?.status ||
          message?.decryptedData?.data?.status ||
          message?.decryptedData?.data?.data?.status;
        return !(
          directType === 'qchat-dm-file-transfer' && directStatus === 'accepted'
        );
      })
      .sort((a, b) => a.timestamp - b.timestamp);
    const totalMessages = [
      ...uniqueInitialMessages,
      ...(tempMessages || []),
    ].filter(
      (message) =>
        message &&
        typeof message === 'object' &&
        (message.signature || message.tempSignature)
    );

    if (totalMessages.length === 0) {
      appliedInitialMessagesRef.current = initialMessages;
      appliedTempMessagesRef.current = tempMessages;
      reticulumMessageInputsReadyRef.current = true;
      previousMessageCountRef.current = 0;
      setMessages([]);
      setShowScrollButton(false);
      setShowScrollDownButton(false);
      if (reticulumChatEnabled) {
        setPositionedReticulumChatIdentity(chatIdentity);
      }
      return;
    }

    // Older messages, on top of the first one so far, are not new ones.
    const olderMessageCount = Math.max(
      0,
      totalMessages.findIndex(
        (message, index) =>
          String(getMessageKey(message, index)) ===
          previousFirstMessageKeyRef.current
      )
    );
    const hasNewMessages =
      hasLoadedInitialRef.current &&
      totalMessages.length - olderMessageCount >
        previousMessageCountRef.current;
    const scrollTargetRequestKey = scrollToMessageId
      ? `${scrollToMessageId}:${scrollToMessageNonce ?? 0}`
      : '';
    const hasPendingScrollTarget = Boolean(
      scrollTargetRequestKey &&
      lastHandledScrollTargetRef.current !== scrollTargetRequestKey &&
      totalMessages.some(
        (message) =>
          message?.signature === scrollToMessageId ||
          message?.tempSignature === scrollToMessageId ||
          message?.identifier === scrollToMessageId ||
          message?.message?.signature === scrollToMessageId
      )
    );
    const normalizedReticulumReadEntryToken =
      typeof reticulumReadEntryToken === 'number'
        ? reticulumReadEntryToken
        : null;
    const reticulumViewBecameActive =
      reticulumViewActive && !reticulumViewWasActiveRef.current;
    reticulumViewWasActiveRef.current = reticulumViewActive;
    if (
      reticulumViewBecameActive ||
      (normalizedReticulumReadEntryToken !== null &&
        normalizedReticulumReadEntryToken !==
          lastReticulumReadEntryTokenRef.current)
    ) {
      reticulumUnreadPromptShownRef.current = false;
    }
    if (normalizedReticulumReadEntryToken !== null) {
      lastReticulumReadEntryTokenRef.current =
        normalizedReticulumReadEntryToken;
    }
    const latestMessage = totalMessages[totalMessages.length - 1];
    const isLatestMessageMine =
      latestMessage?.sender === myAddress ||
      latestMessage?.message?.sender === myAddress;
    const followIncomingReticulumMessages =
      reticulumChatEnabled &&
      hasNewMessages &&
      !hasPendingScrollTarget &&
      isPinnedToBottom();
    previousMessageCountRef.current = totalMessages.length;
    previousFirstMessageKeyRef.current = String(
      getMessageKey(totalMessages[0], 0)
    );
    if (reticulumChatEnabled) {
      const knownKeys = knownMessageKeysRef.current;
      const keys = totalMessages.map((message, index) =>
        String(getMessageKey(message, index))
      );
      knownMessageKeysRef.current = new Set(keys);
      // Counted from the first missed one on, until the reader has seen all.
      if (
        hasLoadedInitialRef.current &&
        !hasNewerMessages &&
        !followIncomingReticulumMessages &&
        (reticulumCatchingUpRef.current || newBelowKeysRef.current.size > 0)
      ) {
        keys.forEach((key, index) => {
          const message = totalMessages[index];
          if (
            !knownKeys.has(key) &&
            !message.isTemp &&
            message.sender !== myAddress
          ) {
            newBelowKeysRef.current.add(key);
          }
        });
      }
    }

    appliedInitialMessagesRef.current = initialMessages;
    appliedTempMessagesRef.current = tempMessages;
    reticulumMessageInputsReadyRef.current = true;
    // The rows hold the parent's own objects (marking seen copies nothing),
    // so this also holds when the effect runs again as a parked chat shows.
    setMessages((currentMessages) =>
      currentMessages.length === totalMessages.length &&
      currentMessages.every(
        (message, index) => message === totalMessages[index]
      )
        ? currentMessages
        : totalMessages
    );

    const updatePosition = () => {
      if (followIncomingReticulumMessages) {
        scrollToBottom(totalMessages, undefined, true, isLatestMessageMine);
        return;
      }

      const isInitialLoad = !hasLoadedInitialRef.current;
      const initialReticulumUnreadCount = Math.max(
        0,
        Number(reticulumUnreadCount) || 0
      );
      const initialReticulumUnreadIndexes = totalMessages.reduce<number[]>(
        (indexes, message, index) => {
          if (
            !message?.chatReference &&
            !message?.isTemp &&
            message?.sender !== myAddress
          ) {
            indexes.push(index);
          }
          return indexes;
        },
        []
      );
      const shouldAcknowledgeInitialReticulumUnread =
        reticulumChatEnabled &&
        reticulumViewActive &&
        !reticulumUnreadPromptShownRef.current &&
        initialReticulumUnreadCount > 0 &&
        initialReticulumUnreadIndexes.length > 0;
      const firstReticulumUnreadIndex = shouldAcknowledgeInitialReticulumUnread
        ? initialReticulumUnreadIndexes[
            Math.max(
              0,
              initialReticulumUnreadIndexes.length - initialReticulumUnreadCount
            )
          ]
        : null;

      if (
        typeof firstReticulumUnreadIndex === 'number' &&
        Number.isInteger(firstReticulumUnreadIndex)
      ) {
        reticulumUnreadPromptShownRef.current = true;
        pendingInitialReticulumUnreadIndexRef.current =
          firstReticulumUnreadIndex;
        setReticulumUnreadBoundaryKey(
          String(
            getMessageKey(
              totalMessages[firstReticulumUnreadIndex],
              firstReticulumUnreadIndex
            )
          )
        );
        onReticulumUnreadAcknowledged?.();
      }

      const hasUnreadMessages = totalMessages.some(
        (msg) =>
          msg.unread &&
          !msg?.chatReference &&
          !msg?.isTemp &&
          ((!msg?.chatReference &&
            msg?.timestamp > lastSeenUnreadMessageTimestamp.current) ||
            0)
      );

      if (reticulumChatEnabled) {
        // Missed ones can all have come in above: only those below count.
        if (
          !isInitialLoad &&
          hasNewMessages &&
          !hasPendingScrollTarget &&
          !reticulumCatchingUpRef.current
        ) {
          setShowScrollButton(true);
          setShowScrollDownButton(false);
        }
      } else if (parentRef.current) {
        const { scrollTop, scrollHeight, clientHeight } = parentRef.current;
        const atBottom =
          scrollTop + clientHeight >= scrollHeight - 10 - landscapeBottomPad; // Adjust threshold as needed
        if (!atBottom && hasUnreadMessages) {
          setShowScrollButton(hasUnreadMessages);
        } else {
          handleMessageSeen();
        }
      }
      if (isInitialLoad) {
        if (scrollToMessageId && !reticulumChatEnabled) {
          hasLoadedInitialRef.current = true;
          return;
        }
        const reticulumScrollTargetIndex =
          reticulumChatEnabled && scrollToMessageId
            ? totalMessages.findIndex(
                (message) =>
                  message.signature === scrollToMessageId ||
                  message.tempSignature === scrollToMessageId ||
                  message.identifier === scrollToMessageId ||
                  message.message?.signature === scrollToMessageId
              )
            : -1;
        const findDivideIndex = totalMessages.findIndex(
          (item) => !!item?.divide
        );
        const divideIndex = reticulumChatEnabled
          ? undefined
          : findDivideIndex !== -1
            ? findDivideIndex
            : undefined;
        if (reticulumChatEnabled) {
          // Position the hidden Reticulum viewport before revealing it. This
          // prevents history, stale rows, and virtual row measurements from
          // becoming visible as a sequence of scroll jumps.
          const unreadIndex = pendingInitialReticulumUnreadIndexRef.current;
          pendingInitialReticulumUnreadIndexRef.current = null;
          const shouldLandAtBottom =
            reticulumScrollTargetIndex < 0 && typeof unreadIndex !== 'number';
          pendingInitialReticulumBottomRef.current = shouldLandAtBottom;
          reticulumPinnedToBottomRef.current = shouldLandAtBottom;
          reticulumFollowBottomRef.current = shouldLandAtBottom;
          if (reticulumScrollTargetIndex >= 0) {
            scrollToIndexBeforeReveal(
              reticulumScrollTargetIndex,
              scrollTargetRequestKey
            );
          } else if (typeof unreadIndex === 'number') {
            scrollToIndexAfterMeasurements(
              unreadIndex,
              'start',
              [],
              totalMessages
            );
          }
          clearInitialReticulumReveal();
          if (shouldLandAtBottom) {
            const pinAndRevealAtBottom = () => {
              const scrollElement = parentRef.current as HTMLDivElement | null;
              if (!scrollElement) {
                initialReticulumRevealFrameRef.current = null;
                return;
              }
              scrollElement.scrollTop = scrollElement.scrollHeight;
              reticulumPinnedToBottomRef.current = true;
              reticulumFollowBottomRef.current = true;
              lastScrollMetricsRef.current = {
                clientHeight: scrollElement.clientHeight,
                scrollHeight: scrollElement.scrollHeight,
                scrollTop: scrollElement.scrollTop,
              };
              // The virtualizer has already committed the new row window by
              // this frame. Reveal it now; ResizeObserver and the pinned-bottom
              // guards below keep following any later row measurements. Waiting
              // for several arbitrary frames made each channel switch inherit
              // multiple expensive layout passes before anything was visible.
              clearScrollRetries();
              pendingInitialReticulumBottomRef.current = false;
              setPositionedReticulumChatIdentity(chatIdentity);
              initialReticulumRevealFrameRef.current = null;
            };
            initialReticulumRevealFrameRef.current =
              window.requestAnimationFrame(pinAndRevealAtBottom);
          } else {
            initialReticulumRevealFrameRef.current =
              window.requestAnimationFrame(() => {
                // A cross-channel search target has its own measurement loop.
                // Cancelling it here leaves the loaded window at its default
                // offset, so the same result only works on a second click.
                if (reticulumScrollTargetIndex < 0) {
                  clearScrollRetries();
                }
                setPositionedReticulumChatIdentity(chatIdentity);
                initialReticulumRevealFrameRef.current = null;
              });
          }
        } else {
          scrollToBottom(totalMessages, divideIndex, true);
        }
        hasLoadedInitialRef.current = true;
      }
    };

    let updateTimeout: ReturnType<typeof setTimeout> | null = null;
    let updateFrame: number | null = null;
    if (reticulumChatEnabled) {
      updateFrame = window.requestAnimationFrame(updatePosition);
    } else {
      updateTimeout = window.setTimeout(updatePosition, 500);
    }

    return () => {
      if (updateTimeout !== null) window.clearTimeout(updateTimeout);
      if (updateFrame !== null) window.cancelAnimationFrame(updateFrame);
    };
  }, [
    chatIdentity,
    getMessageKey,
    hasNewerMessages,
    initialMessages,
    isPinnedToBottom,
    myAddress,
    onReticulumUnreadAcknowledged,
    reticulumReadEntryToken,
    reticulumChatEnabled,
    reticulumInitialHistoryReady,
    reticulumUnreadCount,
    reticulumViewActive,
    tempMessages,
    scrollToMessageId,
    scrollToMessageNonce,
    clearInitialReticulumReveal,
    clearScrollRetries,
    scrollToIndexAfterMeasurements,
    scrollToIndexBeforeReveal,
  ]);

  const scrollToBottom = (
    initialMsgs?: unknown[],
    divideIndex?: number,
    markSeen = true,
    settleReticulumLayout = false
  ) => {
    const index = initialMsgs ? initialMsgs.length - 1 : messages.length - 1;
    if (reticulumChatEnabled && divideIndex === undefined) {
      clearScrollRetries();
      reticulumReadingPositionLockedRef.current = false;
      reticulumReaderGestureRef.current = false;
      reticulumHeldAtEndRef.current = false;
      const pinToBottom = () => {
        const scrollElement = parentRef.current as HTMLDivElement | null;
        if (!scrollElement) return;
        reticulumPinnedToBottomRef.current = true;
        reticulumFollowBottomRef.current = true;
        // Directly pinning avoids scrollToIndex's recursive dynamic-size retry.
        // Scheduled calls below still follow late Reticulum row measurements.
        scrollElement.scrollTop = scrollElement.scrollHeight;
        lastScrollMetricsRef.current = {
          clientHeight: scrollElement.clientHeight,
          scrollHeight: scrollElement.scrollHeight,
          scrollTop: scrollElement.scrollTop,
        };
      };
      pinToBottom();
      scrollRetryFrameRef.current = window.requestAnimationFrame(() => {
        pinToBottom();
        scrollRetryFrameRef.current = window.requestAnimationFrame(pinToBottom);
      });
      // Invite previews and message media can finish measuring after the first
      // virtualizer pass. Only hold the initial channel landing at the bottom
      // long enough for those rows to settle; regular incoming messages keep
      // the immediate, non-intrusive follow behavior.
      if (settleReticulumLayout) {
        [80, 220, 500, 950, 1500].forEach((delay) => {
          const timeoutId = window.setTimeout(pinToBottom, delay);
          scrollRetryTimeoutsRef.current.push(timeoutId);
        });
      }
    } else if (rowVirtualizer) {
      if (divideIndex !== undefined) {
        scrollToIndexAfterMeasurements(divideIndex, 'start');
      } else {
        scrollToIndexAfterMeasurements(
          index,
          'end',
          reticulumChatEnabled && !initialMsgs ? [50] : [50, 150, 350, 700]
        );
      }
    }
    if (markSeen) handleMessageSeen();
  };

  // What has been seen is kept in lastSeenUnreadMessageTimestamp: the sync
  // effect reads `unread` only from the parent's messages, together with that
  // time, and nothing reads it from this list's own rows. So marking the chat
  // seen leaves the messages as they are. Copying each one with unread:false
  // gave every row a new object, so each row drew again and once more through
  // MessageItem's useDeferredValue. And the sync effect, which keeps rows only
  // when they are the parent's own objects, put the parent's back on every
  // return to the chat, ahead of the next copy.
  const handleMessageSeen = useCallback(() => {
    setShowScrollButton(false);
    lastSeenUnreadMessageTimestamp.current = Date.now();
  }, []);

  // Android drops the soft keyboard the moment focus leaves the composer, so
  // the jump buttons must never take it: catching up with the thread in the
  // middle of a sentence keeps both the keyboard and the draft.
  const keepComposerFocus = useCallback(
    (event: { preventDefault: () => void }) => {
      event.preventDefault();
    },
    []
  );

  const handleGoToLatest = async () => {
    if (hasNewerMessages && onJumpToLatest) {
      if (isLoadingNewerMessages) return;
      const result = await onJumpToLatest();
      if (result && result.success === false) return;
      reticulumAskedForEndRef.current = true;
      scrollToBottom(undefined, undefined, true, true);
      return;
    }
    reticulumAskedForEndRef.current = true;
    scrollToBottom();
  };

  const sentNewMessageGroupFunc = useCallback(
    (e?: CustomEvent) => {
      if (!parentRef.current) return;
      if (reticulumChatEnabled) {
        // The event is global, so only the thread the message was sent in may
        // move; other mounted lists must keep the reader where they are.
        const scope = e?.detail?.data?.scope;
        if (!scope || String(scope) !== chatIdentity) return;
        // A search/reply jump that is still positioning owns the viewport (it
        // is hidden until it lands); pulling it to the bottom now would strand
        // the reader on a blank list.
        const pendingTargetKey = reticulumScrollTargetKeyRef.current;
        if (
          pendingTargetKey &&
          lastHandledScrollTargetRef.current !== pendingTargetKey
        ) {
          return;
        }
        // Sending is an explicit request to be at the end of the thread, even
        // when the reader had scrolled up to reply to an older message. The
        // settle pass re-pins while the optimistic row and then the confirmed
        // one measure taller than estimated — reply quotes especially.
        reticulumAskedForEndRef.current = true;
        scrollToBottom(undefined, undefined, true, true);
        return;
      }
      const { scrollHeight, scrollTop, clientHeight } = parentRef.current;

      // Check if the user is within 200px from the bottom
      const distanceFromBottom = scrollHeight - scrollTop - clientHeight;
      if (distanceFromBottom <= 700) {
        scrollToBottom();
      }
    },
    [chatIdentity, messages, reticulumChatEnabled]
  );

  useEffect(() => {
    subscribeToEvent('sent-new-message-group', sentNewMessageGroupFunc);
    return () => {
      unsubscribeFromEvent('sent-new-message-group', sentNewMessageGroupFunc);
    };
  }, [sentNewMessageGroupFunc]);

  const goToMessage = useCallback(
    (wantedIndex: number, hiddenScrollTargetKey?: string) => {
      const idx = albumRowOfRef.current(wantedIndex);
      if (highlightTimeoutRef.current) {
        clearTimeout(highlightTimeoutRef.current);
        highlightTimeoutRef.current = null;
      }
      if (reticulumChatEnabled) {
        // A deliberate message jump is a new reading position. Release the
        // previous bottom-follow state before changing scrollTop; otherwise
        // the ensuing scroll event can interpret the jump as a virtual-row
        // correction and immediately snap the viewport back to the bottom.
        reticulumReadingPositionLockedRef.current = true;
        reticulumReaderGestureRef.current = false;
        reticulumFollowBottomRef.current = false;
        reticulumPinnedToBottomRef.current = false;
        reticulumAskedForEndRef.current = false;
        reticulumHeldAtEndRef.current = false;
        pendingInitialReticulumBottomRef.current = false;
        if (hiddenScrollTargetKey) {
          scrollToIndexBeforeReveal(idx, hiddenScrollTargetKey);
        } else {
          scrollToIndexAfterMeasurements(idx, 'start');
        }
      } else {
        rowVirtualizer.scrollToIndex(idx);
      }
      setHighlightedMessageKey(
        String(getMessageKey(messagesRef.current[idx], idx))
      );
      highlightTimeoutRef.current = setTimeout(() => {
        setHighlightedMessageKey(null);
        highlightTimeoutRef.current = null;
      }, 1200);
    },
    [
      getMessageKey,
      reticulumChatEnabled,
      rowVirtualizer,
      scrollToIndexAfterMeasurements,
      scrollToIndexBeforeReveal,
    ]
  );

  useLayoutEffect(() => {
    if (!scrollToMessageId) return;
    if (
      reticulumChatEnabled &&
      (reticulumNavigationPending ||
        !reticulumMessageInputsReadyRef.current ||
        appliedInitialMessagesRef.current !== initialMessages ||
        appliedTempMessagesRef.current !== tempMessages)
    ) {
      // The parent has opened the replacement history, but this list has not
      // committed those rows yet. Keep the request pending instead of marking
      // it handled against the stale window.
      return;
    }
    const targetRequestKey = `${scrollToMessageId}:${
      scrollToMessageNonce ?? 0
    }`;
    if (lastHandledScrollTargetRef.current === targetRequestKey) return;
    const targetIndex = messages.findIndex((message) => {
      if (!message || typeof message !== 'object') return false;
      return (
        message.signature === scrollToMessageId ||
        message.tempSignature === scrollToMessageId ||
        message.identifier === scrollToMessageId ||
        message.message?.signature === scrollToMessageId
      );
    });
    if (targetIndex === -1) return;
    lastHandledScrollTargetRef.current = targetRequestKey;
    goToMessage(
      targetIndex,
      reticulumChatEnabled ? targetRequestKey : undefined
    );
    handleMessageSeen();
  }, [
    goToMessage,
    handleMessageSeen,
    initialMessages,
    messages,
    reticulumNavigationPending,
    reticulumChatEnabled,
    scrollToMessageId,
    scrollToMessageNonce,
    tempMessages,
  ]);

  const ownReactionChanges = useOwnReactionChanges(
    tempChatReferences,
    chatReferences,
    myAddress
  );

  // Memoize per-row payload so MessageItem receives stable references and memo can skip re-renders
  const processedRows = useMemo(() => {
    const messageIndexBySignature = new Map<string, number>();
    messages.forEach((message, index) => {
      const signature = message?.signature;
      if (
        typeof signature === 'string' &&
        !messageIndexBySignature.has(signature)
      ) {
        messageIndexBySignature.set(signature, index);
      }
    });
    const updatingReferenceIds = new Set(
      (tempChatReferences || [])
        // A reaction shows on its own (see ownReactionChanges); dimming the
        // whole message while it sends only made the message blink. One that
        // failed for good still marks the message.
        .filter(
          (item) =>
            !isReactionQueueItem(item) || item?.status === 'failed-permanent'
        )
        .map((item) => item?.chatReference)
        .filter(
          (signature): signature is string => typeof signature === 'string'
        )
    );

    return messages.map((msg, index) => {
      let message = msg || null;
      let replyIndex = -1;
      let reply = null;
      let replyExpiredMeta = null;
      let reactions = null;
      let isUpdating = false;
      try {
        if (message) {
          const outerTempSignature =
            typeof message?.signature === 'string' ? message.signature : '';
          const outerTempIdentifier =
            typeof message?.identifier === 'string' ? message.identifier : '';
          replyIndex = message?.repliedTo
            ? (messageIndexBySignature.get(message.repliedTo) ?? -1)
            : -1;
          if (message?.repliedTo && replyIndex !== -1) {
            reply = { ...(messages[replyIndex] || {}) };
            // Optimistic queue rows nest the chat payload under `.message`.
            if (reply?.message && reply?.groupDirectId) {
              reply = {
                ...reply.message,
                messageText:
                  reply.message?.messageText ||
                  reply.message?.text ||
                  undefined,
                signature: reply.signature || reply.message?.signature,
                tempSignature: reply.signature,
              };
            }
            if (chatReferences?.[reply?.signature]?.edit) {
              const edit = chatReferences[reply?.signature]?.edit;
              reply.decryptedData = edit;
              reply.text = edit?.message;
              reply.messageText = edit?.messageText;
              reply.editTimestamp = edit?.timestamp;
              // The quote shows the edited pictures, like the edited row.
              if (Array.isArray(edit?.images)) reply.images = edit.images;
            }
          } else if (message?.repliedTo && replyIndex === -1) {
            const editMeta = chatReferences?.[message?.repliedTo]?.edit;
            const replyWasDeleted =
              message?.replyTargetDeleted === true ||
              chatReferences?.[message?.repliedTo]?.deleted === true;
            if (replyWasDeleted) {
              replyExpiredMeta = { deleted: true };
            } else if (editMeta) {
              replyExpiredMeta = {
                senderName: editMeta?.senderName,
                sender: editMeta?.sender,
                messageText:
                  editMeta?.messageText !== undefined
                    ? editMeta?.messageText
                    : undefined,
                text:
                  editMeta?.message !== undefined
                    ? editMeta?.message
                    : undefined,
                decryptedData: editMeta,
                editTimestamp: editMeta?.timestamp,
              };
            } else {
              replyExpiredMeta = { missing: true };
            }
          }
          if (message?.message && message?.groupDirectId) {
            replyIndex = message?.message?.repliedTo
              ? (messageIndexBySignature.get(message.message.repliedTo) ?? -1)
              : -1;
            if (message?.message?.repliedTo && replyIndex !== -1) {
              reply = messages[replyIndex] || null;
              if (reply?.message && reply?.groupDirectId) {
                reply = {
                  ...reply.message,
                  messageText:
                    reply.message?.messageText ||
                    reply.message?.text ||
                    undefined,
                  signature: reply.signature || reply.message?.signature,
                  tempSignature: reply.signature,
                };
              }
            }
            message = {
              ...(message?.message || {}),
              // Keep HTML body available under messageText so MessageItem's
              // primary renderer path matches confirmed Reticulum events.
              messageText:
                message?.message?.messageText ||
                message?.message?.text ||
                undefined,
              isTemp: true,
              unread: false,
              status: message?.status,
              sendError: message?.sendError,
              canResend: message?.canResend,
              signature:
                message?.message?.signature || outerTempSignature || undefined,
              tempSignature: outerTempSignature || undefined,
              identifier: outerTempIdentifier || message?.identifier,
            };
          }
          if (chatReferences?.[message.signature]) {
            reactions = chatReferences[message.signature]?.reactions || null;
            if (chatReferences[message.signature]?.edit) {
              message = {
                ...message,
                text: chatReferences[message.signature]?.edit?.message,
                messageText:
                  chatReferences[message.signature]?.edit?.messageText,
                images: chatReferences[message.signature]?.edit?.images,
                isEdit: true,
                editTimestamp:
                  chatReferences[message.signature]?.edit?.timestamp,
                editTimestamps: mergeEditTimes(
                  message.editTimestamps,
                  chatReferences[message.signature]?.editTimes,
                  chatReferences[message.signature]?.edit?.timestamp
                ),
                // A Reticulum DM's "Not encrypted" mark follows the edit shown.
                ...(typeof chatReferences[message.signature]?.edit
                  ?.reticulumNotEncrypted === 'boolean'
                  ? {
                      reticulumNotEncrypted:
                        chatReferences[message.signature].edit
                          .reticulumNotEncrypted,
                    }
                  : {}),
                // So does a Reticulum group message's, when the edit says.
                ...(typeof chatReferences[message.signature]?.edit
                  ?.isNotEncrypted === 'boolean'
                  ? {
                      isNotEncrypted:
                        chatReferences[message.signature].edit.isNotEncrypted,
                    }
                  : {}),
              };
            }
          }
          const ownChanges = ownReactionChanges.get(message?.signature);
          if (ownChanges) {
            reactions = applyOwnReactions(
              reactions,
              ownChanges,
              myAddress,
              typeof myName === 'string' ? myName : undefined
            );
          }
          if (updatingReferenceIds.has(message?.signature)) {
            isUpdating = true;
          }
          if (
            reticulumChatEnabled &&
            reticulumUnreadBoundaryKey !== null &&
            String(getMessageKey(msg, index)) === reticulumUnreadBoundaryKey
          ) {
            message = { ...message, divide: true };
          }
        }
      } catch (err) {
        message = null;
        reply = null;
        reactions = null;
      }
      return {
        message,
        reply,
        replyIndex,
        replyExpiredMeta,
        reactions,
        reactionLayoutSignature: getReactionLayoutSignature(reactions),
        isUpdating,
      };
    });
  }, [
    chatReferences,
    getMessageKey,
    messages,
    myAddress,
    myName,
    ownReactionChanges,
    reticulumChatEnabled,
    reticulumUnreadBoundaryKey,
    tempChatReferences,
  ]);

  // The full-screen viewer swipes through this chat's pictures and videos.
  const processedRowsRef = useRef(processedRows);
  processedRowsRef.current = processedRows;
  const mediaGallery = useMemo<ChatMediaGallerySource>(
    () => ({
      getItems: () =>
        collectChatMedia(processedRowsRef.current.map((row) => row.message)),
    }),
    []
  );

  // One that has answers of its own keeps a row of its own, for its button.
  const isAnswered = useCallback(
    (message: any) =>
      Boolean(
        reticulumDiscussionReplyCounts?.[String(message?.signature || '')]
      ),
    [reticulumDiscussionReplyCounts]
  );
  const albums = useChatAlbums(processedRows, myAddress, isAnswered);
  albumRowOfRef.current = albums.rowOf;
  const { answer, deleteWithAlbum, numberAsked } = useDeleteWithAlbum(
    onDelete,
    processedRows,
    albums
  );

  useLayoutEffect(() => {
    if (
      reticulumChatEnabled &&
      (appliedInitialMessagesRef.current !== initialMessages ||
        appliedTempMessagesRef.current !== tempMessages)
    ) {
      // The parent has supplied a replacement history/search window, but the
      // internal row state is still the previous window until the sync effect
      // runs. Do not measure that stale combination of rows and references.
      return;
    }
    const previous = reticulumReactionLayoutRef.current;
    const nextSignatures = new Map<string, string>();
    const changedIndexes: number[] = [];
    const canCompare =
      reticulumChatEnabled && previous.chatIdentity === chatIdentity;

    processedRows.forEach((row, index) => {
      const key = String(getMessageKey(messages[index], index));
      const message = row.message;
      // A key update note is drawn as one only once its sender's role is
      // known (MessageItem); its row is measured again when that changes.
      const keyUpdate =
        (message?.qchatSystem || message?.decryptedData?.qchatSystem)?.type ===
        'group-key-update';
      const signature = JSON.stringify([
        row.reactionLayoutSignature,
        albums.rowOf(index) === index,
        albums.albumAt(index)?.length ?? 0,
        ...(keyUpdate
          ? [
              reticulumMemberRolesReady,
              reticulumMemberRolesByAddress?.[message?.sender] ?? null,
            ]
          : []),
      ]);
      nextSignatures.set(key, signature);
      if (
        canCompare &&
        previous.signatures.has(key) &&
        previous.signatures.get(key) !== signature
      ) {
        changedIndexes.push(index);
      }
    });

    reticulumReactionLayoutRef.current = {
      chatIdentity,
      signatures: nextSignatures,
    };

    if (!reticulumChatEnabled || changedIndexes.length === 0) return;
    const scrollElement = parentRef.current as HTMLDivElement | null;
    if (!scrollElement) return;

    // Reactions, and a key update note drawn once its sender's role is known,
    // change a virtual message's real height. Measure only the
    // mounted rows that actually changed, before paint, so the following
    // absolute-positioned row never uses the previous cached height. Rows from
    // a new channel/history/search window establish a baseline above and do
    // not add work to initial positioning.
    changedIndexes.forEach((index) => {
      const row = scrollElement.querySelector<HTMLElement>(
        `[data-index="${index}"]`
      );
      if (row) rowVirtualizer.measureElement(row);
    });
  }, [
    albums,
    chatIdentity,
    getMessageKey,
    initialMessages,
    messages,
    processedRows,
    reticulumChatEnabled,
    reticulumMemberRolesByAddress,
    reticulumMemberRolesReady,
    rowVirtualizer,
    tempMessages,
  ]);

  const { t } = useTranslation(['auth', 'core', 'group', 'question']);

  return (
    <ChatMediaGalleryContext.Provider value={mediaGallery}>
      <Box
        data-reticulum-chat-root={reticulumChatEnabled ? 'true' : undefined}
        sx={{
          display: 'flex',
          flex: 1,
          height: '100%',
          minHeight: 0,
          minWidth: 0,
          // Anchor for the mobile ChatOptions overlay (floating strip + panels).
          position: 'relative',
          width: '100%',
        }}
      >
        <Box
          style={{
            display: 'flex',
            flexDirection: 'column',
            height: '100%',
            minHeight: 0,
            minWidth: 0,
            position: 'relative',
            width: '100%',
          }}
        >
          <Box
            data-reticulum-chat-scroll-viewport={
              reticulumChatEnabled ? 'true' : undefined
            }
            ref={parentRef}
            onScroll={handleScroll}
            onWheel={handleReticulumWheel}
            onTouchStart={cancelReticulumScrollRetries}
            onTouchMove={beginReticulumReaderScroll}
            onPointerDown={handleReticulumPointerDown}
            style={{
              display: 'flex',
              flexGrow: 1,
              height: '0px',
              overflow: 'auto',
              overflowAnchor: 'none',
              overflowX: reticulumChatEnabled ? 'hidden' : undefined,
              position: 'relative',
              visibility:
                reticulumChatEnabled &&
                (positionedReticulumChatIdentity !== chatIdentity ||
                  reticulumNavigationPending ||
                  positioningScrollTarget)
                  ? 'hidden'
                  : 'visible',
            }}
            sx={
              reticulumChatEnabled
                ? {
                    scrollbarColor: 'transparent transparent',
                    scrollbarWidth: 'thin',
                    '&::-webkit-scrollbar': { width: '6px' },
                    '&::-webkit-scrollbar-button, &::-webkit-scrollbar-button:single-button':
                      {
                        display: 'none',
                        height: 0,
                        width: 0,
                      },
                    '&::-webkit-scrollbar-track': {
                      backgroundColor: 'transparent',
                    },
                    '&::-webkit-scrollbar-thumb': {
                      backgroundColor: 'transparent',
                      backgroundClip: 'padding-box',
                      border: '1px solid transparent',
                      borderRadius: '999px',
                      minHeight: '40px',
                    },
                    '&:hover': {
                      scrollbarColor: `${alpha(theme.palette.text.secondary, 0.42)} transparent`,
                      '&::-webkit-scrollbar-thumb': {
                        backgroundColor: alpha(
                          theme.palette.text.secondary,
                          0.42
                        ),
                        backgroundClip: 'padding-box',
                      },
                      '&::-webkit-scrollbar-thumb:hover': {
                        backgroundColor: alpha(
                          theme.palette.text.secondary,
                          0.59
                        ),
                        backgroundClip: 'padding-box',
                      },
                    },
                  }
                : undefined
            }
          >
            <Box
              sx={{
                height: virtualContentHeight + landscapeBottomPad,
                width: '100%',
              }}
            >
              <Box
                sx={{
                  left: 0,
                  position: 'absolute',
                  top: 0,
                  width: '100%',
                }}
              >
                {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                  const index = virtualRow.index;
                  const rowPayload = processedRows[index];
                  if (!rowPayload) {
                    return (
                      <Box
                        key={virtualRow.index}
                        sx={{
                          alignItems: 'center',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '5px',
                          left: '50%',
                          padding: '10px 0',
                          position: 'absolute',
                          top: 0,
                          transform: `translateY(${virtualRow.start}px) translateX(-50%)`,
                          width: '100%',
                        }}
                      >
                        <Typography>
                          {t('core:message.error.message_loading', {
                            postProcess: 'capitalizeFirstChar',
                          })}
                        </Typography>
                      </Box>
                    );
                  }
                  const {
                    message,
                    reply,
                    replyIndex,
                    replyExpiredMeta,
                    reactions,
                    isUpdating,
                  } = rowPayload;
                  const isGroupedWithPrevious =
                    reticulumChatEnabled &&
                    isReticulumMessageContinuation(
                      processedRows[index - 1]?.message,
                      message
                    );
                  const rowKey = getMessageKey(
                    messages[virtualRow.index],
                    virtualRow.index
                  );
                  if (!message) {
                    return (
                      <Box
                        key={rowKey}
                        sx={{
                          alignItems: 'center',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '5px',
                          left: '50%',
                          padding: '10px 0',
                          position: 'absolute',
                          top: 0,
                          transform: `translateY(${virtualRow.start}px) translateX(-50%)`,
                          width: '100%',
                        }}
                      >
                        <Typography>
                          {t('core:message.error.message_loading', {
                            postProcess: 'capitalizeFirstChar',
                          })}
                        </Typography>
                      </Box>
                    );
                  }

                  if (albums.rowOf(index) !== index) {
                    // Its picture stands in the album of another row.
                    return (
                      <Box
                        data-index={virtualRow.index}
                        key={rowKey}
                        ref={rowVirtualizer.measureElement}
                        sx={{
                          height: 0,
                          position: 'absolute',
                          top: 0,
                          transform: `translateY(${virtualRow.start}px)`,
                        }}
                      />
                    );
                  }

                  return (
                    <Box
                      data-index={virtualRow.index} //needed for dynamic row height measurement
                      ref={rowVirtualizer.measureElement} //measure dynamic row height
                      key={rowKey}
                      sx={{
                        alignItems: 'center',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '5px',
                        left: '50%', // Move to the center horizontally
                        overscrollBehavior: 'none',
                        padding: reticulumChatEnabled ? '3px 0' : '10px 0',
                        position: 'absolute',
                        top: 0,
                        transform: `translateY(${virtualRow.start}px) translateX(-50%)`, // Adjust for centering
                        width: '100%',
                        maxWidth: '100%',
                        minWidth: 0,
                        boxSizing: 'border-box',
                      }}
                    >
                      {/* A row that throws is drawn again, at once a few
                          times, then whenever its data changes or a parked
                          chat shows again (at most 3 times a minute); the
                          fault and the row's content-free shape go to Copy
                          diagnostics. */}
                      <ErrorBoundary
                        name="chat-row"
                        isRecoverable={recoverChatRowFault}
                        resetKeys={[
                          message,
                          reactions,
                          reply,
                          replyExpiredMeta,
                          isUpdating,
                          rowRevealEpoch,
                        ]}
                        onCatch={(error, componentStack) => {
                          rowFaultCaughtRef.current = true;
                          recordAppError({
                            kind: 'caught',
                            error,
                            componentStack,
                            boundary: 'chat-row',
                            shape: describeChatRowShape({
                              message,
                              reactions,
                              reply,
                              replyExpiredMeta,
                              isUpdating,
                              isGroupedWithPrevious,
                              index,
                              total: messages.length,
                              chatIdentity,
                            }),
                          });
                        }}
                        fallback={
                          <Typography>
                            {t('group:message.generic.invalid_data', {
                              postProcess: 'capitalizeFirstChar',
                            })}
                          </Typography>
                        }
                        // While a timed retry is pending: an empty box of the
                        // row's last height, so the list does not jump.
                        retryFallback={
                          <Box
                            aria-hidden
                            sx={{
                              height: Math.max(
                                0,
                                virtualRow.size -
                                  (reticulumChatEnabled ? 6 : 20)
                              ),
                            }}
                          />
                        }
                      >
                        {message?.directCallHistory ? (
                          <DirectCallHistoryRow
                            record={message.directCallHistory}
                          />
                        ) : message?.type === 'dm_friend_added' ||
                          message?.dmFriendEvent ? (
                          <DirectFriendEventRow
                            message={message}
                            myAddress={myAddress}
                            mutual={dmFriendEventActors.has(
                              String(
                                message?.dmFriendEvent?.targetAddress || ''
                              )
                            )}
                          />
                        ) : (
                          <MessageItem
                            key={rowKey}
                            album={albums.albumAt(index)}
                            handleReaction={handleReaction}
                            isLast={index === albums.lastRow}
                            isGroupedWithPrevious={isGroupedWithPrevious}
                            isPrivate={isPrivate}
                            isScrollTarget={
                              highlightedMessageKey === String(rowKey)
                            }
                            isTemp={!!message?.isTemp}
                            isUpdating={isUpdating}
                            lastSignature={messages[albums.lastRow]?.signature}
                            message={message}
                            myAddress={myAddress}
                            selectedGroup={selectedGroup}
                            secretKeyObject={secretKeyObject}
                            onEdit={onEdit}
                            onDelete={deleteWithAlbum}
                            onReply={onReply}
                            onRemoveFailedMessage={onRemoveFailedMessage}
                            onResendFailedMessage={onResendFailedMessage}
                            onAcceptQchatFileTransfer={
                              onAcceptQchatFileTransfer
                            }
                            qchatFileTransferStates={qchatFileTransferStates}
                            qchatCompletedTransfers={qchatCompletedTransfers}
                            onSeen={handleMessageSeen}
                            reactions={reactions}
                            reply={reply}
                            replyIndex={replyIndex}
                            replyExpiredMeta={replyExpiredMeta}
                            reticulumChatEnabled={reticulumChatEnabled}
                            reticulumDiscussionReplyCount={
                              reticulumDiscussionReplyCounts?.[
                                String(message?.signature || '')
                              ] || 0
                            }
                            onOpenReticulumDiscussion={
                              onOpenReticulumDiscussion
                            }
                            reticulumGroupAvatarOwnerName={
                              reticulumGroupAvatarOwnerName
                            }
                            reticulumGroupDisplayName={
                              reticulumGroupDisplayName
                            }
                            reticulumMentionUsers={reticulumMentionUsers}
                            reticulumChannelLinkAccess={
                              reticulumChannelLinkAccess
                            }
                            reticulumMemberJoinedByAddress={
                              reticulumMemberJoinedByAddress
                            }
                            reticulumMemberRolesByAddress={
                              reticulumMemberRolesByAddress
                            }
                            reticulumMemberRolesReady={
                              reticulumMemberRolesReady
                            }
                            reactionChatKey={reactionChatKey}
                            scrollToItem={goToMessage}
                          />
                        )}
                      </ErrorBoundary>
                    </Box>
                  );
                })}
                {reticulumChatEnabled && (
                  <ReadingPlace
                    ref={readingPlaceRef}
                    isMovingItself={reticulumListMovesItself}
                    onMove={handleReadingPlaceMoved}
                    rows={rowVirtualizer.measurementsCache}
                    virtualizer={rowVirtualizer}
                  />
                )}
              </Box>
            </Box>
          </Box>

          {/* Always there: a screen reader says what comes into it. */}
          {reticulumChatEnabled && (
            <Box
              role="status"
              sx={{
                left: '50%',
                maxWidth: 'calc(100% - 32px)',
                pointerEvents: 'none',
                position: 'absolute',
                top: 8,
                transform: 'translateX(-50%)',
                width: 'max-content',
                zIndex: 10,
              }}
            >
              {reticulumCatchingUp && (
                <Box
                  sx={{
                    backgroundColor: theme.palette.background.paper,
                    border: `1px solid ${theme.palette.divider}`,
                    borderRadius: '999px',
                    color: theme.palette.text.secondary,
                    fontSize: '0.75rem',
                    lineHeight: 1.4,
                    px: 1.5,
                    py: 0.5,
                    textAlign: 'center',
                  }}
                >
                  <bdi dir="auto">
                    {t('group:message.generic.getting_missed_messages')}
                  </bdi>
                </Box>
              )}
            </Box>
          )}

          {newBelowCount > 0 && !hasNewerMessages && (
            <Button
              onClick={() => void handleGoToLatest()}
              onMouseDown={keepComposerFocus}
              onPointerDown={keepComposerFocus}
              startIcon={<KeyboardArrowDownRoundedIcon sx={{ fontSize: 20 }} />}
              sx={{
                ...scrollButtonSx,
                ...(useCompactScrollButton ? { bottom: 16, right: 16 } : {}),
                backgroundColor: theme.palette.primary.dark,
                color: theme.palette.primary.contrastText,
                border: `1px solid ${theme.palette.primary.main}`,
                '&:hover': {
                  ...scrollButtonSx['&:hover'],
                  backgroundColor: theme.palette.primary.main,
                  color: theme.palette.primary.contrastText,
                },
              }}
            >
              <bdi dir="auto">
                {t('group:groups_widget.reticulum_new_messages', {
                  count: newBelowCount,
                })}
              </bdi>
            </Button>
          )}

          {(showScrollButton || hasNewerMessages) &&
            (newBelowCount === 0 || hasNewerMessages) &&
            (useCompactScrollButton ? (
              <Button
                onClick={() => void handleGoToLatest()}
                onMouseDown={keepComposerFocus}
                onPointerDown={keepComposerFocus}
                disabled={hasNewerMessages && isLoadingNewerMessages}
                aria-label={
                  hasNewerMessages
                    ? t('group:action.jump_latest', {
                        defaultValue: 'Jump to latest',
                        postProcess: 'capitalizeFirstChar',
                      })
                    : t('group:action.scroll_unread_messages', {
                        postProcess: 'capitalizeFirstChar',
                      })
                }
                sx={{
                  ...scrollButtonCompactSx,
                  backgroundColor: theme.palette.primary.dark,
                  color: theme.palette.primary.contrastText,
                  border: `1px solid ${theme.palette.primary.main}`,
                }}
              >
                <KeyboardArrowDownRoundedIcon sx={{ fontSize: 22 }} />
              </Button>
            ) : (
              <Button
                onClick={() => void handleGoToLatest()}
                onMouseDown={keepComposerFocus}
                onPointerDown={keepComposerFocus}
                disabled={hasNewerMessages && isLoadingNewerMessages}
                startIcon={
                  <KeyboardArrowDownRoundedIcon sx={{ fontSize: 20 }} />
                }
                sx={{
                  ...scrollButtonSx,
                  backgroundColor: theme.palette.primary.dark,
                  color: theme.palette.primary.contrastText,
                  border: `1px solid ${theme.palette.primary.main}`,
                  '&:hover': {
                    ...scrollButtonSx['&:hover'],
                    backgroundColor: theme.palette.primary.main,
                    color: theme.palette.primary.contrastText,
                  },
                }}
              >
                {hasNewerMessages
                  ? t('group:action.jump_latest', {
                      defaultValue: 'Jump to latest',
                      postProcess: 'capitalizeFirstChar',
                    })
                  : t('group:action.scroll_unread_messages', {
                      postProcess: 'capitalizeFirstChar',
                    })}
              </Button>
            ))}

          {showScrollDownButton &&
            !showScrollButton &&
            !hasNewerMessages &&
            newBelowCount === 0 &&
            (useCompactScrollButton ? (
              <Button
                onClick={() => void handleGoToLatest()}
                onMouseDown={keepComposerFocus}
                onPointerDown={keepComposerFocus}
                aria-label={t('group:action.scroll_bottom', {
                  postProcess: 'capitalizeFirstChar',
                })}
                sx={scrollButtonCompactSx}
              >
                <KeyboardArrowDownRoundedIcon sx={{ fontSize: 22 }} />
              </Button>
            ) : (
              <Button
                onClick={() => void handleGoToLatest()}
                onMouseDown={keepComposerFocus}
                onPointerDown={keepComposerFocus}
                startIcon={
                  <KeyboardArrowDownRoundedIcon sx={{ fontSize: 20 }} />
                }
                sx={scrollButtonSx}
              >
                {t('group:action.scroll_bottom', {
                  postProcess: 'capitalizeFirstChar',
                })}
              </Button>
            ))}
        </Box>

        {enableMentions &&
          !reticulumChatEnabled &&
          (hasSecretKey || isPrivate === false) && (
            <ChatOptions
              goToMessage={goToMessage}
              isPrivate={isPrivate}
              members={members}
              messages={messages}
              myName={myName}
              openQManager={openQManager}
              hideTriggers={chatOptionsHideTriggers}
              reticulumChatEnabled={reticulumChatEnabled}
              selectedGroup={selectedGroup}
            />
          )}
      </Box>
      <DeleteAlbumQuestion number={numberAsked} onAnswer={answer} />
    </ChatMediaGalleryContext.Provider>
  );
};
