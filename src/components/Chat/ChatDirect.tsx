import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import {
  userInfoAtom,
  balanceAtom,
  dmFriendsByAddressAtom,
  p2pHealthAtom,
  reticulumChatTextScaleAtom,
} from '../../atoms/global';
import { ChatList } from './ChatList';
import { useFullscreenComposerAttachmentSlot } from './composerSlots';
import { restoreComposerTyping } from './composerKeyboard';
import Tiptap, { composerHasSendableText } from './TipTap';
import { toChatImagePointer, type LibraryGif } from './gifs/libraryGifs';
import { GifImage } from './gifs/GifImage';
import ErrorBoundary from '../../common/ErrorBoundary';
import throttle from 'lodash/throttle';
import './chat.css';
import { CustomButton } from '../../styles/App-styles';
import CircularProgress from '@mui/material/CircularProgress';
import {
  Box,
  Button,
  ClickAwayListener,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  InputAdornment,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  Paper,
  SvgIcon,
  TextField,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import PersonAddRoundedIcon from '@mui/icons-material/PersonAddRounded';
import PersonRemoveRoundedIcon from '@mui/icons-material/PersonRemoveRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import SendIcon from '@mui/icons-material/Send';
import { LoadingSnackbar } from '../Snackbar/LoadingSnackbar';
import { getNameInfo } from '../Group/groupApi';
import { CustomizedSnackbars } from '../Snackbar/Snackbar';
import {
  getBaseApiReact,
  getBaseApiReactSocket,
  pauseAllQueues,
  resumeAllQueues,
} from '../../App';
import { getPublicKey } from '../../background/background.ts';
import { useMessageQueue } from '../../messaging/MessageQueueContext.tsx';
import { holdStoredFiles, isFileStored } from '../../messaging/storedFiles';
import {
  addDirectComposer,
  type DirectConversation,
  directComposerOn,
  keepUnsentDirectMessage,
  type PendingReticulumDirectFile,
  releasePendingReticulumFiles,
  type ReturnedDirectMessage,
  returnUnsentDirectMessage,
  takeUnansweredDirectMessage,
  takeUnsentDirectMessage,
  type UnsentDirectMessage,
} from '../../messaging/unsentDirectMessages';
import {
  executeEvent,
  subscribeToEvent,
  unsubscribeFromEvent,
} from '../../utils/events';
import { coreWebsocketPingMs } from '../../utils/coreWebsocketPing';
import {
  getChatDraft,
  setChatDraft,
  clearChatDraft,
  directDraftKey,
  isEmptyChatHtml,
} from '../../utils/chatPersistence';
import { insertSharedText, useChatShareInbox } from './share/chatShareInbox';
import { showChatShareNotices } from './share/chatShareNotices';
import { QdnNameAvatar } from '../common/QdnNameAvatar';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import CreateRoundedIcon from '@mui/icons-material/CreateRounded';
import ShortUniqueId from 'short-unique-id';
import { ExitIcon } from '../../assets/Icons/ExitIcon';
import { ReplyPreview } from './MessageItem';
import { ComposerDiscardButton } from './ComposerDiscardButton';
import { ComposerReplyPreview } from './ComposerReplyPreview';
import { ComposerEditBanner } from './ComposerEditBanner';
import { ChatFilesDialog } from './files/list/ChatFilesDialog';
import { type ListedItem } from './files/list/listedFileItems';
import { DirectChatHeader } from './DirectChatHeader';
import {
  COMPOSER_SEND_BUTTON_PX,
  COMPOSER_SEND_ICON_PX,
} from './composerCornerLayout';
import { ComposerDismissButton } from './ComposerDismissButton';
import { ComposerNotices } from './ComposerNotices';
import { Trans, useTranslation } from 'react-i18next';
import { useBlockUserToggle } from '../../hooks/useBlockUserToggle';
import { useNameSearch } from '../../hooks/useNameSearch';
import { validateAddress } from '../../utils/validateAddress';
import { getQchatFileApi } from '../../utils/qchatFileApi';
import { resolveDirectTarget } from '../../lib/dm/resolveDirectTarget';
import { findPeerPublicKey } from '../../lib/dm/peerPublicKey';
import { isValidQortalAddress } from '../../encryption/addressKeyCheck';
import {
  isOwnFriendAddDeleted,
  restoreDmFriendFromHistory,
  withTimeout,
} from '../../lib/dm/dmFriendRestore';
import { useCallReachable } from '../../lib/call/recentCallEndpoint';
import {
  MAX_SIZE_MESSAGE,
  MAX_SPLIT_MESSAGE_PARTS,
  MESSAGE_LIMIT_WARNING,
  MIN_REQUIRED_QORTS,
  TIME_MONTHS_1_IN_MILLISECONDS,
  TIME_MINUTES_2_IN_MILLISECONDS,
} from '../../constants/constants.ts';
import {
  chatDocumentToHtml,
  splitChatDocument,
  utf8ByteLength,
  type ChatDocNode,
} from '../../utils/chat/splitLongMessage';
import { useVoiceCallContext } from '../../context/VoiceCallContext';
import { useCallSwitchGuard } from '../../contexts/CallSwitchGuardContext';
import { buildDirectVoiceCallChatId } from '../../lib/call/directVoiceCallChatId';
import { useIsOnline } from '../../hooks/usePresence';
import { useSoftKeyboardOpen } from '../../hooks/useSoftKeyboardOpen';
import { usePageVisible } from '../../hooks/usePageVisible';
import { isGoLayout, useShortLandscape } from '../../layout/goLayout';
import {
  composerFabModeFor,
  legacyComposerCompactFor,
} from './landscapeComposer';
import { hasInvisibleCharacters } from '../../utils/hasInvisibleCharacters';
import { useEffectOnKeyChange } from '../../hooks/useEffectOnKeyChange';
import { useLatestCallback } from '../../hooks/useLatestCallback';
import {
  useReticulumDirectChat,
  type ReticulumDirectPublishResult,
} from '../../hooks/useReticulumDirectChat';
import { fileToBase64 } from '../../utils/fileReading';
import { ReticulumGifCompressionStatus } from './ReticulumGifCompressionStatus';
import {
  MessageSizeLimitLip,
  type MessageSplitError,
} from './MessageSizeLimitLip';
import {
  compressReticulumImageFile,
  convertReticulumGifFile,
  isReticulumCompressibleImage,
  isReticulumGifFile,
} from './reticulumImagePreparation';
import { stageReticulumFilePath } from './reticulumFileStaging';
import { stripImageFileMetadata } from '../../utils/imageCompression';
import { ReticulumLargeImageDialog } from './ReticulumLargeImageDialog';
import { shouldBlockChatForLowBalance } from './chatTransportBalance';
import { ReticulumMessageExpiryButton } from './ReticulumMessageExpiryButton';
import {
  qchatMetaTextSize,
  reticulumChatTextScaleClassName,
} from './reticulumChatTextScale';
import { ReactionPicker } from '../ReactionPicker';
import {
  COMPOSER_SAFE_BOTTOM,
  withTabBarSpace,
} from '../Mobile/mobileBarHeights';
import {
  readWarmDirectCalls,
  writeWarmDirectCalls,
} from '../../reticulumChat/chatWarmCache';
import {
  directMessageJumpAtom,
  type DirectMessageJump,
} from './directMessageJump';

const uid = new ShortUniqueId({ length: 5 });
const RETICULUM_ACTIVE_BLUE = '#2563eb';
const RETICULUM_DIRECT_TYPING_STOP_MS = 2500;
const FRIEND_NAME_TIMEOUT_MS = 3_000;
const DM_EXPIRY_NOTICE_STORAGE_PREFIX = 'qchat-dm-expiry-notice-dismissed-v1';

const normalizeEditContent = (raw: unknown): string => {
  if (raw == null) return '<p></p>';
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed.length ? trimmed : '<p></p>';
  }
  return '<p></p>';
};
const QCHAT_FILE_DEFAULT_EXPIRY_HOURS = 2;
const QCHAT_FILE_COMPLETED_CACHE_KEY = 'qchat-dm-file-transfer-completed-v1';
const QCHAT_FILE_COMPLETED_CACHE_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
const QCHAT_FILE_COMPLETED_CACHE_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;

type ReticulumDirectSilenceState = {
  ownerAddress: string;
  targetAddress: string;
  scopeType: 'group' | 'dm';
  scopeId: string;
  expiresAt: number | null;
  ignoredThrough: number;
  active: boolean;
};

const isReticulumChatInternalTransferEvent = (payload: any): boolean => {
  const resourceType = String(
    payload?.resourceType ??
      payload?.resource_type ??
      payload?.metadata?.resourceType ??
      payload?.metadata?.logicalResourceType ??
      ''
  ).trim();
  if (
    resourceType === 'reticulum_chat_event' ||
    resourceType === 'reticulum_chat_event_page' ||
    resourceType === 'reticulum_chat_history_page' ||
    resourceType === 'reticulum_chat_dm_page' ||
    resourceType === 'reticulum_group_resource' ||
    resourceType === 'reticulum_group_resource_range' ||
    resourceType === 'reticulum_resource_dm' ||
    resourceType === 'reticulum_resource_dm_range'
  ) {
    return true;
  }
  return String(payload?.reason || '') === 'channel_read_forbidden';
};

const sha256Hex = async (value: string): Promise<string> => {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
};

const reticulumDirectConversationId = async (
  addressA: string,
  addressB: string
) => {
  const [a, b] = [
    String(addressA || '').trim(),
    String(addressB || '').trim(),
  ].sort();
  if (!a || !b) return '';
  return sha256Hex(`rchat-dm-v1:${a}:${b}`);
};

/** A new friend's registered name; '' when there is none or no answer. */
const friendNameFor = async (address: string): Promise<string> =>
  (await withTimeout(getNameInfo(address), FRIEND_NAME_TIMEOUT_MS).catch(
    () => null
  )) || '';

const formatQchatFileSize = (bytes?: number) => {
  const size = Number(bytes || 0);
  if (!Number.isFinite(size) || size <= 0) return '0 KB';
  if (size < 1024 * 1024) return `${Math.max(1, Math.ceil(size / 1024))} KB`;
  if (size < 1024 * 1024 * 1024) {
    return `${(size / (1024 * 1024)).toFixed(size < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  }
  return `${(size / (1024 * 1024 * 1024)).toFixed(1)} GB`;
};

const ReticulumFileTransferIcon = (props) => (
  <SvgIcon viewBox="0 0 24 24" {...props}>
    <circle cx="5" cy="12" r="2" fill="currentColor" />
    <circle cx="19" cy="6" r="2" fill="currentColor" />
    <circle cx="19" cy="18" r="2" fill="currentColor" />
    <path
      d="M7 12C12 12 12 6 17 6"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      opacity="0.45"
      fill="none"
    />
    <path
      d="M7 12C12 12 12 18 17 18"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      opacity="0.45"
      fill="none"
    />
    <path
      d="M8 12H15"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      fill="none"
    />
    <path
      d="M13 9L16 12L13 15"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    />
  </SvgIcon>
);

const loadQchatCompletedTransfers = (address?: string) => {
  if (!address || typeof window === 'undefined') return {};
  try {
    const parsed = JSON.parse(
      window.localStorage.getItem(QCHAT_FILE_COMPLETED_CACHE_KEY) || '{}'
    );
    const scoped = parsed?.[address] || {};
    const now = Date.now();
    const entries = Object.entries(scoped)
      .filter(([, value]: any) => {
        const expiresAt = Number(value?.expiresAt || 0);
        const completedAt = Number(value?.completedAt || 0);
        if (expiresAt)
          return expiresAt + QCHAT_FILE_COMPLETED_CACHE_GRACE_MS > now;
        return (
          !completedAt ||
          completedAt + QCHAT_FILE_COMPLETED_CACHE_MAX_AGE_MS > now
        );
      })
      .slice(-5000);
    return Object.fromEntries(entries);
  } catch {
    return {};
  }
};

const saveQchatCompletedTransfers = (
  address: string,
  records: Record<string, any>
) => {
  if (!address || typeof window === 'undefined') return;
  try {
    const parsed = JSON.parse(
      window.localStorage.getItem(QCHAT_FILE_COMPLETED_CACHE_KEY) || '{}'
    );
    parsed[address] = records;
    window.localStorage.setItem(
      QCHAT_FILE_COMPLETED_CACHE_KEY,
      JSON.stringify(parsed)
    );
  } catch {
    // Ignore storage failures; transfer state still works for the current session.
  }
};

const getQchatFileTransferData = (message: any) => {
  if (message?.decryptedData?.type === 'qchat-dm-file-transfer') {
    return {
      ...(message.decryptedData || {}),
      ...(message.decryptedData.data || {}),
    };
  }
  if (message?.decryptedData?.data?.type === 'qchat-dm-file-transfer') {
    return {
      ...(message.decryptedData.data || {}),
      ...(message.decryptedData.data.data || {}),
    };
  }
  if (message?.type === 'qchat-dm-file-transfer') {
    return { ...(message || {}), ...(message.data || {}) };
  }
  return null;
};

const buildQchatFileLinkAuthSignedFields = (payload: {
  transferId: string;
  senderAddress: string;
  downloaderAddress: string;
  downloaderPublicKey: string;
  downloaderReticulumDestinationHash: string;
  downloaderReticulumIdentityPublicKeyBase64: string;
  timestamp: number;
}) => ({
  type: 'QCHAT_FILE_LINK_AUTH',
  transferId: payload.transferId,
  senderAddress: payload.senderAddress,
  downloaderAddress: payload.downloaderAddress,
  downloaderPublicKey: payload.downloaderPublicKey,
  downloaderReticulumDestinationHash:
    payload.downloaderReticulumDestinationHash,
  downloaderReticulumIdentityPublicKeyBase64:
    payload.downloaderReticulumIdentityPublicKeyBase64,
  timestamp: payload.timestamp,
});

// What a DM carries beyond its HTML (the message JSON fields, the encryption
// MAC), as the composer has always counted it.
const DIRECT_MESSAGE_ENVELOPE_BYTES = 200;

/** A DM's size as the composer counts it: its HTML as a JSON string + envelope. */
export const directMessageHtmlSize = (html: string): number =>
  utf8ByteLength(JSON.stringify(html)) + DIRECT_MESSAGE_ENVELOPE_BYTES;

/** One message of a composer send; `doc` is set on the parts of a split. */
export type DirectMessagePart = { doc?: ChatDocNode; html: string };

export type DirectMessagePlan =
  | { parts: DirectMessagePart[]; error?: undefined }
  | { parts?: undefined; error: MessageSplitError };

/**
 * The messages a DM composer text goes out as. A text that fits is one
 * message with its HTML untouched. One over the limit is split into
 * consecutive messages that each fit, measured like the composer measures a
 * DM, or the plan says why it cannot be sent: an edit replaces one message,
 * so it is never split.
 */
export const planDirectMessageParts = ({
  html,
  getDoc,
  toHtml,
  isEdit = false,
  maximum = MAX_SIZE_MESSAGE,
  maxParts = MAX_SPLIT_MESSAGE_PARTS,
}: {
  /** The composer's HTML, what `toHtml(getDoc())` gives. */
  html: string;
  getDoc: () => ChatDocNode;
  toHtml: (doc: ChatDocNode) => string;
  isEdit?: boolean;
  maximum?: number;
  maxParts?: number;
}): DirectMessagePlan => {
  if (directMessageHtmlSize(html) <= maximum) return { parts: [{ html }] };
  if (isEdit) return { error: 'edit' };
  try {
    const doc = getDoc();
    const htmlOf = (part: ChatDocNode) => (part === doc ? html : toHtml(part));
    const result = splitChatDocument(
      doc,
      (part) => directMessageHtmlSize(htmlOf(part)) <= maximum,
      { maxParts }
    );
    if (result.error) return { error: result.error };
    return {
      parts: result.parts.map((part) => ({ doc: part, html: htmlOf(part) })),
    };
  } catch (error) {
    console.error('Could not split the direct message', error);
    return { error: 'unsplittable' };
  }
};

export type DirectMessagePartPayload = {
  messageText: string;
  otherData: Record<string, unknown>;
};

/**
 * The sendChatDirect fields of each message of one composer send. The first
 * carries the reply, the images and file attachments (and an edit's original
 * data); the later parts of a split text are plain text. Each gets its own
 * specialId, so the queue shows it as a message of its own.
 */
export const buildDirectMessagePartPayloads = ({
  texts,
  createSpecialId,
  editData,
  isEdit = false,
  repliedTo,
  images = [],
  attachments = [],
}: {
  texts: string[];
  createSpecialId: () => string;
  editData?: Record<string, unknown> | null;
  isEdit?: boolean;
  repliedTo?: string;
  images?: unknown[];
  attachments?: unknown[];
}): DirectMessagePartPayload[] =>
  texts.map((messageText, index) => {
    const first = index === 0;
    return {
      messageText,
      otherData: {
        ...((first && editData) || {}),
        specialId: createSpecialId(),
        repliedTo: first ? repliedTo : undefined,
        type: isEdit ? 'edit' : '',
        ...(first && images.length > 0 ? { images } : {}),
        ...(first && attachments.length > 0 ? { attachments } : {}),
      },
    };
  });

// nacl.secretbox's MAC, added to every encrypted legacy DM.
const LEGACY_DIRECT_MESSAGE_MAC_BYTES = 16;

/**
 * What a legacy on-chain DM carries beyond its HTML as a JSON string: the
 * rest of the JSON that background sendChatDirect encrypts,
 * `{message, version: 2, ...otherData}`, plus the encryption MAC.
 */
export const legacyDirectMessageOverhead = (
  otherData: Record<string, unknown>
): number =>
  // The empty message's '""' is counted in the HTML's JSON string instead.
  utf8ByteLength(JSON.stringify({ message: '', version: 2, ...otherData })) -
  2 +
  LEGACY_DIRECT_MESSAGE_MAC_BYTES;

/**
 * How big a DM may be as the composer counts it (directMessageHtmlSize). A
 * legacy on-chain DM carries its reply and GIF inside the same CHAT
 * transaction, whose data Core caps at MAX_SIZE_MESSAGE, so when the first
 * message's `otherData` needs more than the composer's envelope the text gets
 * that much less room. Reticulum DMs (null) keep the full maximum.
 */
export const directMessageSizeBudget = (
  legacyFirstOtherData: Record<string, unknown> | null,
  maximum = MAX_SIZE_MESSAGE
): number =>
  legacyFirstOtherData
    ? maximum -
      Math.max(
        0,
        legacyDirectMessageOverhead(legacyFirstOtherData) -
          DIRECT_MESSAGE_ENVELOPE_BYTES
      )
    : maximum;

/**
 * Sends the parts of one composer send one after another. Before each part
 * after the first it asks `canContinue`; when that says no, or a part fails,
 * it hands the index of the first unsent part to `keepUnsent` so the rest can
 * be sent again later, and resolves false or rejects with the failure.
 */
export const sendDirectMessagePartsInOrder = async ({
  sends,
  canContinue,
  keepUnsent,
}: {
  sends: Array<() => Promise<unknown>>;
  canContinue: () => boolean;
  keepUnsent: (fromIndex: number) => void;
}): Promise<boolean> => {
  let sent = 0;
  try {
    for (const send of sends) {
      if (sent > 0 && !canContinue()) {
        keepUnsent(sent);
        return false;
      }
      await send();
      sent += 1;
    }
    return true;
  } catch (error) {
    keepUnsent(sent);
    throw error;
  }
};

/**
 * Wraps the queue functions of one legacy send's parts. The message queue runs
 * them in order and moves on when it gives up on one, so a part that finds an
 * earlier part unsent drops itself (and the rows of the rest) instead of
 * leaving a hole in the text, and the first to do so hands the index of the
 * first unsent part to `keepUnsent`.
 */
export const guardLegacyDirectMessageParts = (
  sends: Array<() => Promise<unknown>>,
  keepUnsent: (fromIndex: number) => void
): Array<() => Promise<unknown>> => {
  let sent = 0;
  let stopped = false;
  return sends.map((send, index) => async () => {
    if (index > sent) {
      if (!stopped) {
        stopped = true;
        keepUnsent(sent);
      }
      return { success: true, clearQueueOnSuccess: true };
    }
    const result = await send();
    sent = index + 1;
    return result;
  });
};

type DirectComposerEditor = {
  getJSON: () => ChatDocNode;
  schema: Parameters<typeof chatDocumentToHtml>[1];
};

const planDirectComposerMessages = (
  editor: DirectComposerEditor,
  html: string,
  isEdit = false,
  maximum = MAX_SIZE_MESSAGE
): DirectMessagePlan =>
  planDirectMessageParts({
    html,
    getDoc: () => editor.getJSON(),
    toHtml: (doc) => chatDocumentToHtml(doc, editor.schema),
    isEdit,
    maximum,
  });

/** How an over-limit composer text will go out, for the size lip. */
type DirectMessageSplitState = {
  parts: number | null;
  error: MessageSplitError | null;
};

const NO_MESSAGE_SPLIT: DirectMessageSplitState = { parts: null, error: null };

const measureDirectComposerSplit = (
  editor: DirectComposerEditor | null,
  html: string,
  size: number,
  maximum = MAX_SIZE_MESSAGE
): DirectMessageSplitState => {
  if (!editor || size <= maximum) return NO_MESSAGE_SPLIT;
  const plan = planDirectComposerMessages(editor, html, false, maximum);
  return plan.error
    ? { parts: null, error: plan.error }
    : { parts: plan.parts.length, error: null };
};

// A state updater that keeps the previous state when nothing changed.
const nextMessageSplit =
  (next: DirectMessageSplitState) => (previous: DirectMessageSplitState) =>
    previous.parts === next.parts && previous.error === next.error
      ? previous
      : next;

export const ChatDirect = ({
  myAddress,
  isNewChat,
  selectedDirect,
  setSelectedDirect,
  setNewChat,
  getTimestampEnterChat,
  close,
  setMobileViewModeKeepOpen,
  isActive = true,
  reticulumEnabled = true,
  reticulumChatEnabled = false,
}) => {
  const userInfo = useAtomValue(userInfoAtom);
  const balance = useAtomValue(balanceAtom);
  const [dmFriendsByAddress, setDmFriendsByAddress] = useAtom(
    dmFriendsByAddressAtom
  );
  const myName = userInfo?.name;
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));
  const isLandscape = useMediaQuery('(orientation: landscape)');
  // In landscape the composer is hidden behind a pen FAB so it never covers
  // the last messages; tapping the FAB expands it from the corner. Not on
  // GO, whose composer stays in flow at every size.
  const composerFabMode = composerFabModeFor({
    go: isGoLayout(),
    isMobile,
    isLandscape,
  });
  const [composerOpenLandscape, setComposerOpenLandscape] = useState(false);
  // The rule TipTap keeps its expanded compose layout by.
  const composerShortLandscape = useShortLandscape();
  const keyboardOpen = useSoftKeyboardOpen();
  const p2pHealth = useAtomValue(p2pHealthAtom);
  // The Q-Chat text size reaches DMs as it does group chats.
  const reticulumChatTextScale = useAtomValue(reticulumChatTextScaleAtom);

  const {
    callState,
    activeCallChatId,
    initiateCall: initiateVoiceCall,
    hangUp,
  } = useVoiceCallContext();
  const { confirmCallSwitch } = useCallSwitchGuard();

  const peerOnline = useIsOnline(selectedDirect?.address);
  // GO: a friend heard within the hour can be rung even while shown
  // offline (their phone may just be asleep); lib/call/recentCallEndpoint.
  const peerCallable = useCallReachable(selectedDirect?.address, peerOnline);
  const isSelfDirect = Boolean(
    myAddress && selectedDirect?.address === myAddress
  );

  const directVoiceChatId = useMemo(() => {
    if (!myAddress || !selectedDirect?.address) return null;
    return buildDirectVoiceCallChatId(myAddress, selectedDirect.address);
  }, [myAddress, selectedDirect?.address]);

  const callMatchesThisDirect = Boolean(
    directVoiceChatId &&
    ((callState === 'calling' && activeCallChatId === directVoiceChatId) ||
      (callState === 'connected' && activeCallChatId === directVoiceChatId))
  );
  const p2pHealthGood = p2pHealth === 'good';
  const directVoiceBlockedByP2p = !callMatchesThisDirect && !p2pHealthGood;
  const directVoiceBlockedByFriend = Boolean(
    selectedDirect?.address && !dmFriendsByAddress[selectedDirect.address]
  );

  const signCallRequest = useCallback(
    async (fields: Record<string, unknown>) => {
      const res = await (window as any).sendMessage(
        'signPresenceMessage',
        fields,
        10_000
      );
      return {
        signature: res?.signature ?? '',
        publicKey: userInfo?.publicKey ?? '',
      };
    },
    [userInfo?.publicKey]
  );

  const signQchatFileFields = useCallback(
    async (fields: Record<string, unknown>) => {
      const res = await (window as any).sendMessage(
        'signPresenceMessage',
        fields,
        10_000
      );
      if (!res?.signature || !userInfo?.publicKey) {
        throw new Error('Unable to sign file transfer message');
      }
      return {
        signature: res.signature,
        publicKey: userInfo.publicKey,
      };
    },
    [userInfo?.publicKey]
  );

  const handleStartDirectVoiceCall = useCallback(async () => {
    if (!directVoiceChatId || !selectedDirect?.address) return;
    if (callMatchesThisDirect) return;
    if (!peerCallable) return;
    if (directVoiceBlockedByP2p) return;
    if (directVoiceBlockedByFriend) return;
    const confirmed = await confirmCallSwitch({
      type: 'direct',
      chatId: directVoiceChatId,
    });
    if (!confirmed) return;
    initiateVoiceCall(
      selectedDirect.address,
      directVoiceChatId,
      signCallRequest,
      selectedDirect.name && selectedDirect.name !== selectedDirect.address
        ? selectedDirect.name
        : undefined
    );
  }, [
    callMatchesThisDirect,
    confirmCallSwitch,
    directVoiceChatId,
    directVoiceBlockedByFriend,
    directVoiceBlockedByP2p,
    initiateVoiceCall,
    peerCallable,
    selectedDirect?.address,
    selectedDirect?.name,
    signCallRequest,
  ]);

  const { t } = useTranslation([
    'auth',
    'core',
    'group',
    'question',
    'tutorial',
  ]);
  const p2pHealthBadTooltip = t('core:p2p_health_bad_call_tooltip');
  const { queueChats, addToQueue, processWithNewMessages } = useMessageQueue();
  const [isFocusedParent, setIsFocusedParent] = useState(false);
  // Composer is focused but the soft keyboard is dismissed in portrait: keep it
  // compact and show the send/close/share buttons alongside the retained text.
  // A short landscape window keeps TipTap expanded, so not there.
  const composerCompact = legacyComposerCompactFor({
    isMobile,
    shortLandscape: composerShortLandscape,
    isFocusedParent,
    keyboardOpen,
  });
  const [onEditMessage, setOnEditMessage] = useState(null);
  const onEditMessageRef = useRef(onEditMessage);
  onEditMessageRef.current = onEditMessage;
  const [messages, setMessages] = useState([]);
  const [isSending, setIsSending] = useState(false);
  // Only while sendMessage still holds the composer's content. isSending stays
  // up until the queue has published, long after the composer was cleared;
  // the discard button must not wait for that.
  const [isPreparingSend, setIsPreparingSend] = useState(false);
  // React state alone cannot block double-taps / Enter+Send in the same tick.
  const isSendingRef = useRef(false);
  const lastSentFingerprintRef = useRef<{ key: string; at: number } | null>(
    null
  );
  const [directToValue, setDirectToValue] = useState('');
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const nameSearchInputRef = useRef<HTMLDivElement>(null);
  const searchQuery =
    directToValue.trim().length >= 1 ? directToValue.trim() : '';
  const { results: nameSearchResults, isLoading: nameSearchLoading } =
    useNameSearch(searchQuery, 15);
  const hasInitialized = useRef(false);
  const [isLoading, setIsLoading] = useState(false);
  const [openSnack, setOpenSnack] = useState(false);
  const [infoSnack, setInfoSnack] = useState(null);
  const [publicKeyOfRecipient, setPublicKeyOfRecipient] = useState('');
  const hasInitializedWebsocket = useRef(false);
  const [chatReferences, setChatReferences] = useState({});
  const chatRootRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef(null);
  // Mirrors editorRef as state so listener effects (draft saving, message-size
  // calc) re-run as soon as the editor instance is created.
  const [editorInstance, setEditorInstance] = useState(null);

  const openLandscapeComposer = useCallback(() => {
    setComposerOpenLandscape(true);
    setIsFocusedParent(true);
    setTimeout(() => {
      try {
        editorRef.current?.chain().focus().run();
      } catch {
        /* editor may not be ready yet */
      }
    }, 80);
  }, []);

  const closeLandscapeComposer = useCallback(() => {
    setComposerOpenLandscape(false);
    setIsFocusedParent(false);
    editorRef.current?.commands.blur();
  }, []);

  // Collapse the landscape composer back to the pen FAB only when switching
  // to a different conversation — NOT on focus/keyboard changes, so closing
  // the keyboard keeps the composer (and any typed text) open.
  useEffectOnKeyChange(String(selectedDirect?.address || ''), () => {
    setComposerOpenLandscape(false);
    setPendingLibraryGif(null);
  });

  const [formattingTrayResetKey, setFormattingTrayResetKey] = useState(0);
  // Drives the send button, which stays hidden until there is something to send.
  const [composerHasText, setComposerHasText] = useState(false);
  const socketRef = useRef(null);
  const timeoutIdRef = useRef(null);
  const [messageSize, setMessageSize] = useState(0);
  const [messageSplit, setMessageSplit] =
    useState<DirectMessageSplitState>(NO_MESSAGE_SPLIT);
  const [messageSizeLimitShakeKey, setMessageSizeLimitShakeKey] = useState(0);
  const [showDmExpiryNotice, setShowDmExpiryNotice] = useState(false);
  const groupSocketTimeoutRef = useRef(null);
  const [replyMessage, setReplyMessage] = useState(null);
  const [qchatFileTransferStates, setQchatFileTransferStates] = useState({});
  const [qchatCompletedTransfers, setQchatCompletedTransfers] = useState({});
  const [pendingReticulumFiles, setPendingReticulumFiles] = useState<
    PendingReticulumDirectFile[]
  >([]);
  const pendingReticulumFilesRef = useRef(pendingReticulumFiles);
  pendingReticulumFilesRef.current = pendingReticulumFiles;
  const [pendingLibraryGif, setPendingLibraryGif] = useState<LibraryGif | null>(
    null
  );
  const pendingLibraryGifRef = useRef(pendingLibraryGif);
  pendingLibraryGifRef.current = pendingLibraryGif;
  // Android drops the keyboard the moment the editor loses focus, so nothing in
  // the composer card may take it on the way to being tapped.
  const preventComposerBlur = useCallback(
    (event: { preventDefault: () => void }) => {
      event.preventDefault();
    },
    []
  );
  // The full-screen composer covers this card, attachments and all, so while it
  // is up the chip is rendered inside it instead.
  const composerAttachmentSlot = useFullscreenComposerAttachmentSlot();
  const renderComposerAttachments = (node: ReactNode) =>
    composerAttachmentSlot ? createPortal(node, composerAttachmentSlot) : node;
  const [isCompressingReticulumGif, setIsCompressingReticulumGif] =
    useState(false);
  const [reticulumImageChoice, setReticulumImageChoice] = useState<{
    file: File;
    filePath: string;
  } | null>(null);
  const [isCompressingReticulumImage, setIsCompressingReticulumImage] =
    useState(false);
  const reticulumImagePreparationSequenceRef = useRef(0);
  const reticulumGifConversionSequenceRef = useRef(0);
  const reticulumDirectPeerRef = useRef('');
  reticulumDirectPeerRef.current = String(selectedDirect?.address || '').trim();
  useEffect(() => {
    reticulumImagePreparationSequenceRef.current += 1;
    reticulumGifConversionSequenceRef.current += 1;
    setReticulumImageChoice(null);
    setIsCompressingReticulumImage(false);
    setIsCompressingReticulumGif(false);
  }, [selectedDirect?.address]);
  const {
    enabled: reticulumDirectEnabled,
    messages: reticulumDirectMessages,
    chatReferences: reticulumDirectChatReferences,
    initialHistoryReady: reticulumDirectInitialHistoryReady,
    typingUsers: reticulumDirectTypingUsers,
    publish: publishReticulumDirectEvent,
    markRead: markReticulumDirectRead,
    sendTyping: sendReticulumDirectTyping,
    loadHistoryFrom: loadReticulumDirectHistoryFrom,
    loadOlder: loadOlderReticulumDirectMessages,
    olderMessagesBefore: reticulumDirectOlderBefore,
    e2e: reticulumDirectE2e,
  } = useReticulumDirectChat(myAddress, selectedDirect?.address);
  // Friends are stored per device. When this device has no entry for the
  // open DM but the account's own signed "added as a friend" event is in the
  // DM history (added on another device of the account), restore it, so the
  // call button and the friend icon match (lib/dm/dmFriendRestore). Re-runs
  // when such an event arrives with the history.
  const directPeerAddress = selectedDirect?.address ?? '';
  const directPeerIsLocalFriend = Boolean(
    directPeerAddress && dmFriendsByAddress[directPeerAddress]
  );
  const ownDmFriendEventCount = useMemo(
    () =>
      myAddress && directPeerAddress && !directPeerIsLocalFriend
        ? reticulumDirectMessages.filter(
            (message: any) =>
              String(message?.dmFriendEvent?.actorAddress || '') ===
                myAddress &&
              String(message?.dmFriendEvent?.targetAddress || '') ===
                directPeerAddress
          ).length
        : 0,
    [
      myAddress,
      directPeerAddress,
      directPeerIsLocalFriend,
      reticulumDirectMessages,
    ]
  );
  // The other half: a stored friend whose add event this account deleted
  // (removed on another device) stops being a friend when the DM opens.
  const directPeerFriendEventId = directPeerAddress
    ? String(dmFriendsByAddress[directPeerAddress]?.eventId || '')
    : '';
  useEffect(() => {
    if (!myAddress || !directPeerAddress || !directPeerFriendEventId) return;
    let cancelled = false;
    void isOwnFriendAddDeleted(
      myAddress,
      directPeerAddress,
      directPeerFriendEventId
    ).then((deleted) => {
      if (cancelled || !deleted) return;
      setDmFriendsByAddress((prev) => {
        if (prev[directPeerAddress]?.eventId !== directPeerFriendEventId) {
          return prev;
        }
        const next = { ...prev };
        delete next[directPeerAddress];
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [
    myAddress,
    directPeerAddress,
    directPeerFriendEventId,
    setDmFriendsByAddress,
  ]);
  // Friends are saved under the account info's address: until that is in, a
  // friend can't be saved (the write would be lost).
  const friendsCanBeSaved = Boolean(
    myAddress && userInfo?.address === myAddress
  );
  useEffect(() => {
    if (!friendsCanBeSaved || !directPeerAddress) return;
    if (directPeerAddress === myAddress || directPeerIsLocalFriend) return;
    // GO's engine finds an own add however old (one small local query); with
    // no such query only an add in the loaded messages can be restored.
    const ownEventsReadable =
      typeof window.reticulumChat?.getOwnDirectFriendEvents === 'function';
    if (ownDmFriendEventCount === 0 && !ownEventsReadable) return;
    let cancelled = false;
    void restoreDmFriendFromHistory(myAddress, directPeerAddress, {
      // No add in the loaded window: skip the long history read.
      ...(ownDmFriendEventCount === 0 ? { getDirectHistory: null } : {}),
      lookupPublicKey: (address) => getPublicKey(address),
    }).then((restored) => {
      if (cancelled || !restored) return;
      setDmFriendsByAddress((prev) =>
        prev[directPeerAddress]
          ? prev
          : {
              ...prev,
              [directPeerAddress]: {
                publicKey: restored.publicKey,
                ...(restored.name ? { name: restored.name } : {}),
                addedAt: restored.addedAt,
                eventId: restored.eventId,
              },
            }
      );
    });
    return () => {
      cancelled = true;
    };
  }, [
    myAddress,
    friendsCanBeSaved,
    directPeerAddress,
    directPeerIsLocalFriend,
    ownDmFriendEventCount,
    setDmFriendsByAddress,
  ]);
  // A message search result opened this chat: scroll to that message,
  // loading the conversation from it on when it is older than the history
  // the chat loads.
  const directMessageJump = useAtomValue(directMessageJumpAtom);
  const setDirectMessageJump = useSetAtom(directMessageJumpAtom);
  const [messageScrollTarget, setMessageScrollTarget] =
    useState<DirectMessageJump | null>(null);
  useEffect(() => {
    const address = selectedDirect?.address;
    if (!directMessageJump || !address) return;
    if (directMessageJump.address !== address) return;
    setMessageScrollTarget(directMessageJump);
    setDirectMessageJump(null);
  }, [directMessageJump, selectedDirect?.address, setDirectMessageJump]);
  // A chat that was left opens at its newest messages. They need not hold the
  // search result, and the list stays hidden while it looks for one.
  useEffect(
    () => () => setMessageScrollTarget(null),
    [selectedDirect?.address]
  );
  const activeMessageScrollTarget =
    messageScrollTarget?.address === selectedDirect?.address
      ? messageScrollTarget
      : null;
  const loadedScrollTargetRef = useRef('');
  useEffect(() => {
    if (!activeMessageScrollTarget || !reticulumDirectInitialHistoryReady) {
      return;
    }
    const key = `${activeMessageScrollTarget.eventId}:${activeMessageScrollTarget.nonce}`;
    if (loadedScrollTargetRef.current === key) return;
    loadedScrollTargetRef.current = key;
    const loaded = reticulumDirectMessages.some(
      (message) => message?.signature === activeMessageScrollTarget.eventId
    );
    if (!loaded) {
      void loadReticulumDirectHistoryFrom(activeMessageScrollTarget.eventId);
    }
  }, [
    activeMessageScrollTarget,
    loadReticulumDirectHistoryFrom,
    reticulumDirectInitialHistoryReady,
    reticulumDirectMessages,
  ]);
  // Phone keep-alive runs this page while GO is off screen; an open chat
  // must not mark what arrives then as read.
  const pageVisible = usePageVisible();
  const reticulumDirectUiEnabled = Boolean(
    reticulumChatEnabled || (reticulumDirectEnabled && !isNewChat)
  );
  // What was shared in this chat, as a page of its own.
  const [filesListOf, setFilesListOf] = useState<string | null>(null);
  const filesPeer =
    reticulumDirectUiEnabled && !isNewChat && myAddress
      ? String(selectedDirect?.address ?? '')
      : '';
  const filesPlace = useMemo(
    () =>
      filesPeer
        ? { myAddress, peerAddress: filesPeer, type: 'direct' as const }
        : null,
    [filesPeer, myAddress]
  );
  const directNames = useMemo(
    () =>
      new Map<string, string>([
        [filesPeer, selectedDirect?.name ?? ''],
        [myAddress, myName ?? ''],
      ]),
    [filesPeer, myAddress, myName, selectedDirect?.name]
  );
  const openFilesList = useCallback(
    () => setFilesListOf(filesPeer),
    [filesPeer]
  );
  const closeFilesList = useCallback(() => setFilesListOf(null), []);
  const showListedMessage = useCallback(
    ({ eventId }: ListedItem) =>
      setDirectMessageJump({ address: filesPeer, eventId, nonce: Date.now() }),
    [filesPeer, setDirectMessageJump]
  );
  useEffect(() => {
    if (!reticulumDirectUiEnabled || !myAddress) {
      setShowDmExpiryNotice(false);
      return;
    }
    try {
      setShowDmExpiryNotice(
        localStorage.getItem(
          `${DM_EXPIRY_NOTICE_STORAGE_PREFIX}:${myAddress}`
        ) !== '1'
      );
    } catch {
      setShowDmExpiryNotice(true);
    }
  }, [myAddress, reticulumDirectUiEnabled]);

  const dismissDmExpiryNotice = useCallback(() => {
    setShowDmExpiryNotice(false);
    if (!myAddress) return;
    try {
      localStorage.setItem(
        `${DM_EXPIRY_NOTICE_STORAGE_PREFIX}:${myAddress}`,
        '1'
      );
    } catch {
      // The notice can still be dismissed for this session when storage is unavailable.
    }
  }, [myAddress]);
  const {
    isBlocked: peerBlocked,
    label: unblockLabel,
    toggleBlock: unblockPeer,
  } = useBlockUserToggle(
    selectedDirect?.address,
    selectedDirect?.name,
    () => undefined
  );
  // A copy from earlier (or the warm-up) shows at once; the read below
  // refreshes it.
  const [warmDirectCalls] = useState(() =>
    readWarmDirectCalls<any>(
      String(myAddress || '').trim(),
      String(selectedDirect?.address || '').trim()
    )
  );
  const [reticulumDirectCallHistory, setReticulumDirectCallHistory] = useState<
    any[]
  >(() => warmDirectCalls ?? []);
  // The DM the calls above were read for (or warmed for). Right after another
  // DM is opened they are still the previous DM's, so "ready" compares this
  // with the DM on screen (as useReticulumDirectChat does for its history)
  // instead of a flag that is only reset once the effects have run.
  const reticulumDirectCallHistoryWantedKey = [
    String(myAddress || '').trim(),
    String(selectedDirect?.address || '').trim(),
  ].join(':');
  const [reticulumDirectCallHistoryKey, setReticulumDirectCallHistoryKey] =
    useState(() =>
      warmDirectCalls !== null ? reticulumDirectCallHistoryWantedKey : ''
    );
  const reticulumDirectCallHistoryReady =
    reticulumDirectCallHistoryKey !== '' &&
    reticulumDirectCallHistoryKey === reticulumDirectCallHistoryWantedKey;
  useEffect(() => {
    const ownerAddress = String(myAddress || '').trim();
    const peerAddress = String(selectedDirect?.address || '').trim();
    if (!reticulumDirectUiEnabled || !ownerAddress || !peerAddress) {
      setReticulumDirectCallHistory([]);
      setReticulumDirectCallHistoryKey('');
      return;
    }
    let cancelled = false;
    const warmCalls = readWarmDirectCalls<any>(ownerAddress, peerAddress);
    if (warmCalls) {
      setReticulumDirectCallHistory(warmCalls);
      setReticulumDirectCallHistoryKey(`${ownerAddress}:${peerAddress}`);
    }
    const reload = async () => {
      const records = await window.reticulumChat
        ?.getDirectCallHistory(ownerAddress, peerAddress, 100)
        .catch(() => null);
      if (records) writeWarmDirectCalls(ownerAddress, peerAddress, records);
      if (!cancelled) {
        setReticulumDirectCallHistory(records || []);
        setReticulumDirectCallHistoryKey(`${ownerAddress}:${peerAddress}`);
      }
    };
    void reload();
    const off = window.reticulumChat?.onDirectCallHistory?.((payload: any) => {
      const record = payload?.record;
      if (
        record?.ownerAddress === ownerAddress &&
        record?.peerAddress === peerAddress
      )
        void reload();
    });
    return () => {
      cancelled = true;
      off?.();
    };
    // A blocked person's calls are not listed: read again on a block.
  }, [
    myAddress,
    peerBlocked,
    reticulumDirectUiEnabled,
    selectedDirect?.address,
  ]);

  const reticulumDirectMessagesWithCalls = useMemo(() => {
    // Calls from before the loaded messages wait for the messages around them:
    // on top of the chat they would stand where older messages are missing.
    const shownCalls = reticulumDirectCallHistory.filter(
      (record: any) =>
        reticulumDirectOlderBefore === null ||
        Number(record.endedAt || 0) >= reticulumDirectOlderBefore
    );
    if (!reticulumDirectUiEnabled || shownCalls.length === 0) {
      return reticulumDirectMessages;
    }
    const calls = shownCalls.map((record: any) => ({
      signature: `direct-call:${record.callId}`,
      timestamp: Number(record.endedAt || 0),
      sender:
        record.direction === 'incoming'
          ? record.peerAddress
          : record.ownerAddress,
      directCallHistory: record,
    }));
    return [...reticulumDirectMessages, ...calls].sort(
      (a: any, b: any) =>
        Number(a?.timestamp || 0) - Number(b?.timestamp || 0) ||
        String(a?.signature || '').localeCompare(String(b?.signature || ''))
    );
  }, [
    reticulumDirectCallHistory,
    reticulumDirectMessages,
    reticulumDirectOlderBefore,
    reticulumDirectUiEnabled,
  ]);
  const reticulumDirectPending =
    !isNewChat && reticulumDirectUiEnabled && !reticulumDirectEnabled;
  const [reticulumDirectLinkActive, setReticulumDirectLinkActive] =
    useState(false);
  const [reticulumDirectExpiryDurationMs, setReticulumDirectExpiryDurationMs] =
    useState<number | null>(TIME_MONTHS_1_IN_MILLISECONDS);
  const [reticulumDirectExpiryLoading, setReticulumDirectExpiryLoading] =
    useState(false);
  const reticulumDirectExpiryLoadRef = useRef(0);
  const [reticulumPeerSilence, setReticulumPeerSilence] =
    useState<ReticulumDirectSilenceState | null>(null);
  const [reticulumSilenceBusy, setReticulumSilenceBusy] = useState(false);
  const reticulumSilencePeerRef = useRef('');
  const reticulumDirectTypingActiveRef = useRef(false);
  const reticulumDirectTypingStopTimerRef = useRef<ReturnType<
    typeof setTimeout
  > | null>(null);

  const clearReticulumDirectTypingStopTimer = useCallback(() => {
    if (reticulumDirectTypingStopTimerRef.current) {
      clearTimeout(reticulumDirectTypingStopTimerRef.current);
      reticulumDirectTypingStopTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    const peerAddress = String(selectedDirect?.address || '').trim();
    if (
      !reticulumDirectUiEnabled ||
      isNewChat ||
      isSelfDirect ||
      !myAddress ||
      !peerAddress ||
      !window.reticulumChat?.getSilence
    ) {
      reticulumSilencePeerRef.current = '';
      setReticulumPeerSilence(null);
      setReticulumSilenceBusy(false);
      return;
    }
    reticulumSilencePeerRef.current = peerAddress;
    setReticulumPeerSilence(null);
    setReticulumSilenceBusy(false);
    let cancelled = false;
    const refresh = async () => {
      try {
        await window.reticulumChat?.setLocalDmAddresses?.([myAddress]);
        if (cancelled) return;
        const silence = await window.reticulumChat?.getSilence?.(
          myAddress,
          peerAddress,
          'dm'
        );
        if (!cancelled) {
          setReticulumPeerSilence(silence?.active ? silence : null);
        }
      } catch {
        if (!cancelled) setReticulumPeerSilence(null);
      }
    };
    void refresh();
    const offSilence = window.reticulumChat?.onSilenceChanged?.((payload) => {
      if (
        payload.ownerAddress === myAddress &&
        payload.targetAddress === peerAddress &&
        payload.scopeType === 'dm'
      ) {
        void refresh();
      }
    });
    return () => {
      cancelled = true;
      offSilence?.();
    };
  }, [
    isNewChat,
    isSelfDirect,
    myAddress,
    reticulumDirectUiEnabled,
    selectedDirect?.address,
  ]);

  const unsilenceReticulumDirectPeer = useCallback(async () => {
    const peerAddress = String(selectedDirect?.address || '').trim();
    if (
      !myAddress ||
      !peerAddress ||
      !reticulumPeerSilence?.active ||
      !window.reticulumChat?.clearSilence
    ) {
      return;
    }
    setReticulumSilenceBusy(true);
    try {
      const result = await window.reticulumChat.clearSilence(
        myAddress,
        peerAddress,
        'dm'
      );
      if (!result?.success) {
        throw new Error(result?.error || 'Unable to unhide user');
      }
      if (reticulumSilencePeerRef.current === peerAddress) {
        setReticulumPeerSilence(null);
      }
    } catch (error) {
      if (reticulumSilencePeerRef.current !== peerAddress) return;
      setInfoSnack({
        type: 'error',
        message:
          error instanceof Error ? error.message : 'Unable to unhide user',
      });
      setOpenSnack(true);
    } finally {
      if (reticulumSilencePeerRef.current === peerAddress) {
        setReticulumSilenceBusy(false);
      }
    }
  }, [myAddress, reticulumPeerSilence?.active, selectedDirect?.address]);

  const sendReticulumDirectTypingState = useCallback(
    async (active: boolean, allowGrace = false) => {
      if (
        !reticulumDirectEnabled ||
        isSelfDirect ||
        !selectedDirect?.address ||
        isNewChat ||
        !peerOnline ||
        (!reticulumDirectLinkActive && !allowGrace)
      ) {
        return;
      }
      const result = await sendReticulumDirectTyping(active);
      if (active) {
        if (result?.success) reticulumDirectTypingActiveRef.current = true;
      } else {
        reticulumDirectTypingActiveRef.current = false;
      }
    },
    [
      isNewChat,
      isSelfDirect,
      peerOnline,
      reticulumDirectEnabled,
      reticulumDirectLinkActive,
      selectedDirect?.address,
      sendReticulumDirectTyping,
    ]
  );

  useEffect(() => {
    if (
      !reticulumDirectEnabled ||
      isSelfDirect ||
      !myAddress ||
      !selectedDirect?.address ||
      isNewChat
    ) {
      setReticulumDirectLinkActive(false);
      return;
    }
    let cancelled = false;
    setReticulumDirectLinkActive(false);
    void window.reticulumChat
      ?.setActiveDirectChat?.(myAddress, selectedDirect.address, true)
      ?.then((result) => {
        if (!cancelled) setReticulumDirectLinkActive(result?.success === true);
      });
    return () => {
      cancelled = true;
      clearReticulumDirectTypingStopTimer();
      reticulumDirectTypingActiveRef.current = false;
      void sendReticulumDirectTyping(false);
      setReticulumDirectLinkActive(false);
      void window.reticulumChat?.setActiveDirectChat?.(
        myAddress,
        selectedDirect.address,
        false
      );
    };
  }, [
    isNewChat,
    isSelfDirect,
    myAddress,
    peerOnline,
    clearReticulumDirectTypingStopTimer,
    reticulumDirectEnabled,
    sendReticulumDirectTyping,
    selectedDirect?.address,
  ]);
  const [pendingQchatFileOffer, setPendingQchatFileOffer] = useState(null);
  const [qchatFileExpiryHours, setQchatFileExpiryHours] = useState(
    QCHAT_FILE_DEFAULT_EXPIRY_HOURS
  );
  const outgoingQchatFileTransfersRef = useRef(new Map());
  const qchatAcceptedOfferMetaRef = useRef(new Map());
  const qchatUserTransferIdsRef = useRef(new Set<string>());
  const qchatTerminalTransferIdsRef = useRef(new Set<string>());
  const setEditorRef = (editorInstance) => {
    editorRef.current = editorInstance;
    setEditorInstance(editorInstance);
  };
  const publicKeyOfRecipientRef = useRef(null);

  useEffect(() => {
    const records = loadQchatCompletedTransfers(myAddress);
    setQchatCompletedTransfers(records);
    qchatTerminalTransferIdsRef.current = new Set(Object.keys(records));
    saveQchatCompletedTransfers(myAddress, records);
  }, [myAddress]);

  const handleReaction = useCallback(
    async (reaction, chatMessage, reactionState = true) => {
      try {
        if (isSending) return;
        if (
          shouldBlockChatForLowBalance(
            balance,
            MIN_REQUIRED_QORTS,
            reticulumDirectEnabled
          )
        )
          throw new Error(
            t('group:message.error.qortals_required', {
              quantity: MIN_REQUIRED_QORTS,
              postProcess: 'capitalizeFirstChar',
            })
          );

        pauseAllQueues();
        setIsSending(true);

        const otherData = {
          specialId: uid.rnd(),
          type: 'reaction',
          content: reaction,
          contentState: reactionState,
        };

        const sendMessageFunc = async () => {
          return await sendChatDirect(
            {
              chatReference: chatMessage.signature,
              messageText: '',
              otherData,
            },
            selectedDirect?.address,
            publicKeyOfRecipient,
            false
          );
        };

        // Add the function to the queue for optimistic UI
        const messageObj = {
          message: {
            timestamp: Date.now(),
            senderName: myName,
            sender: myAddress,
            ...(otherData || {}),
          },
          chatReference: chatMessage.signature,
        };
        addToQueue(
          sendMessageFunc,
          messageObj,
          'chat-direct',
          selectedDirect?.address
        );
      } catch (error) {
        const errorMsg = error?.message || error;
        setInfoSnack({
          type: 'error',
          message: errorMsg,
        });
        setOpenSnack(true);
        console.error(error);
      } finally {
        setIsSending(false);
        resumeAllQueues();
      }
    },
    [
      isSending,
      balance,
      selectedDirect?.address,
      publicKeyOfRecipient,
      myName,
      myAddress,
      reticulumDirectEnabled,
    ]
  );

  const handleReticulumDirectDelete = useCallback(
    async (chatMessage) => {
      try {
        if (
          !reticulumDirectEnabled ||
          chatMessage?.reticulumDirect !== true ||
          chatMessage?.sender !== myAddress ||
          isSending
        ) {
          return;
        }
        const targetEventId = String(
          chatMessage?.signature || chatMessage?.id || ''
        ).trim();
        if (!targetEventId) return;
        setIsSending(true);
        const result = await sendChatDirect(
          {
            chatReference: targetEventId,
            messageText: '',
            otherData: {
              specialId: uid.rnd(),
              type: 'delete',
            },
          },
          selectedDirect?.address,
          publicKeyOfRecipient,
          false
        );
        if (result?.error) {
          throw new Error(result.error);
        }
      } catch (error) {
        const errorMsg = error?.message || error;
        setInfoSnack({ type: 'error', message: errorMsg });
        setOpenSnack(true);
        console.error(error);
      } finally {
        setIsSending(false);
      }
    },
    [
      isSending,
      myAddress,
      publicKeyOfRecipient,
      reticulumDirectEnabled,
      selectedDirect?.address,
    ]
  );

  const getPublicKeyFunc = async (address) => {
    try {
      const publicKey = await getPublicKey(address);
      if (publicKeyOfRecipientRef.current !== selectedDirect?.address) return;
      setPublicKeyOfRecipient(publicKey);
    } catch (error) {
      console.log(error);
    }
  };

  const tempMessages = useMemo(() => {
    if (!selectedDirect?.address) return [];
    if (queueChats[selectedDirect?.address]) {
      return queueChats[selectedDirect?.address]?.filter(
        (item) => !item?.chatReference
      );
    }
    return [];
  }, [selectedDirect?.address, queueChats]);

  const tempChatReferences = useMemo(() => {
    if (!selectedDirect?.address) return [];
    if (queueChats[selectedDirect?.address]) {
      return queueChats[selectedDirect?.address]?.filter(
        (item) => !!item?.chatReference
      );
    }
    return [];
  }, [selectedDirect?.address, queueChats]);

  useEffect(() => {
    if (selectedDirect?.address) {
      publicKeyOfRecipientRef.current = selectedDirect?.address;
      getPublicKeyFunc(publicKeyOfRecipientRef.current);
    }
  }, [selectedDirect?.address]);

  useEffect(() => {
    // Mark only what is on screen: ChatList shows this DM once its history and
    // its calls have loaded (the same two flags). Before that the calls can
    // still be the DM open before, and a live message of this DM can come in
    // ahead of the older messages it would mark read.
    if (
      !reticulumDirectEnabled ||
      !reticulumDirectInitialHistoryReady ||
      !reticulumDirectCallHistoryReady ||
      !selectedDirect?.address ||
      !isActive ||
      !pageVisible
    )
      return;
    const latestTimestamp = reticulumDirectMessagesWithCalls.reduce(
      (max, message: any) => Math.max(max, Number(message?.timestamp || 0)),
      0
    );
    if (latestTimestamp <= 0) return;
    void markReticulumDirectRead(latestTimestamp);
  }, [
    markReticulumDirectRead,
    reticulumDirectEnabled,
    reticulumDirectInitialHistoryReady,
    reticulumDirectCallHistoryReady,
    reticulumDirectMessagesWithCalls,
    isActive,
    pageVisible,
    selectedDirect?.address,
  ]);

  const middletierFunc = async (
    data: any,
    selectedDirectAddress: string,
    myAddress: string
  ) => {
    try {
      if (hasInitialized.current) {
        decryptMessages(data, true);
        return;
      }
      hasInitialized.current = true;
      const url = `${getBaseApiReact()}/chat/messages?involving=${selectedDirectAddress}&involving=${myAddress}&encoding=BASE64&limit=0&reverse=false`;
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      });
      const responseData = await response.json();
      decryptMessages(responseData, false);
    } catch (error) {
      console.error(error);
    }
  };

  const decryptMessages = (encryptedMessages: any[], isInitiated: boolean) => {
    try {
      return new Promise((res, rej) => {
        window
          .sendMessage('decryptDirect', {
            data: encryptedMessages,
            involvingAddress: selectedDirect?.address,
          })
          .then((decryptResponse) => {
            if (!decryptResponse?.error) {
              const response = processWithNewMessages(
                decryptResponse,
                selectedDirect?.address
              );
              res(response);

              if (isInitiated) {
                const formatted = response
                  .filter((rawItem) => !rawItem?.chatReference)
                  .map((item) => ({
                    ...item,
                    id: item.signature,
                    text: item.message,
                    unread: item?.sender === myAddress ? false : true,
                  }));

                setMessages((prev) => [...prev, ...formatted]);
                setChatReferences((prev) => {
                  const organizedChatReferences = { ...prev };

                  response
                    .filter(
                      (rawItem) =>
                        rawItem &&
                        rawItem.chatReference &&
                        (rawItem?.type === 'reaction' ||
                          rawItem?.type === 'edit' ||
                          rawItem?.isEdited)
                    )
                    .forEach((item) => {
                      try {
                        if (item?.type === 'edit' || item?.isEdited) {
                          organizedChatReferences[item.chatReference] = {
                            ...(organizedChatReferences[item.chatReference] ||
                              {}),
                            edit: item,
                          };
                        } else {
                          const content = item?.content;
                          const sender = item.sender;
                          const newTimestamp = item.timestamp;
                          const contentState = item?.contentState;

                          if (
                            !content ||
                            typeof content !== 'string' ||
                            !sender ||
                            typeof sender !== 'string' ||
                            !newTimestamp
                          ) {
                            return;
                          }

                          organizedChatReferences[item.chatReference] = {
                            ...(organizedChatReferences[item.chatReference] ||
                              {}),
                            reactions:
                              organizedChatReferences[item.chatReference]
                                ?.reactions || {},
                          };

                          organizedChatReferences[item.chatReference].reactions[
                            content
                          ] =
                            organizedChatReferences[item.chatReference]
                              .reactions[content] || [];

                          let latestTimestampForSender = null;

                          organizedChatReferences[item.chatReference].reactions[
                            content
                          ] = organizedChatReferences[
                            item.chatReference
                          ].reactions[content].filter((reaction) => {
                            if (reaction.sender === sender) {
                              latestTimestampForSender = Math.max(
                                latestTimestampForSender || 0,
                                reaction.timestamp
                              );
                            }
                            return reaction.sender !== sender;
                          });

                          if (
                            latestTimestampForSender &&
                            newTimestamp < latestTimestampForSender
                          ) {
                            return;
                          }

                          if (contentState !== false) {
                            organizedChatReferences[
                              item.chatReference
                            ].reactions[content].push(item);
                          }

                          if (
                            organizedChatReferences[item.chatReference]
                              .reactions[content].length === 0
                          ) {
                            delete organizedChatReferences[item.chatReference]
                              .reactions[content];
                          }
                        }
                      } catch (error) {
                        console.error(
                          'Error processing reaction/edit item:',
                          error,
                          item
                        );
                      }
                    });
                  return organizedChatReferences;
                });
              } else {
                hasInitialized.current = true;
                const formatted = response
                  .filter((rawItem) => !rawItem?.chatReference)
                  .map((item) => ({
                    ...item,
                    id: item.signature,
                    text: item.message,
                    unread: false,
                  }));
                setMessages(formatted);

                setChatReferences((prev) => {
                  const organizedChatReferences = { ...prev };

                  response
                    .filter(
                      (rawItem) =>
                        rawItem &&
                        rawItem.chatReference &&
                        (rawItem?.type === 'reaction' ||
                          rawItem?.type === 'edit' ||
                          rawItem?.isEdited)
                    )
                    .forEach((item) => {
                      try {
                        if (item?.type === 'edit' || item?.isEdited) {
                          organizedChatReferences[item.chatReference] = {
                            ...(organizedChatReferences[item.chatReference] ||
                              {}),
                            edit: item,
                          };
                        } else {
                          const content = item?.content;
                          const sender = item.sender;
                          const newTimestamp = item.timestamp;
                          const contentState = item?.contentState;

                          if (
                            !content ||
                            typeof content !== 'string' ||
                            !sender ||
                            typeof sender !== 'string' ||
                            !newTimestamp
                          ) {
                            return;
                          }

                          organizedChatReferences[item.chatReference] = {
                            ...(organizedChatReferences[item.chatReference] ||
                              {}),
                            reactions:
                              organizedChatReferences[item.chatReference]
                                ?.reactions || {},
                          };

                          organizedChatReferences[item.chatReference].reactions[
                            content
                          ] =
                            organizedChatReferences[item.chatReference]
                              .reactions[content] || [];

                          let latestTimestampForSender = null;

                          organizedChatReferences[item.chatReference].reactions[
                            content
                          ] = organizedChatReferences[
                            item.chatReference
                          ].reactions[content].filter((reaction) => {
                            if (reaction.sender === sender) {
                              latestTimestampForSender = Math.max(
                                latestTimestampForSender || 0,
                                reaction.timestamp
                              );
                            }
                            return reaction.sender !== sender;
                          });

                          if (
                            latestTimestampForSender &&
                            newTimestamp < latestTimestampForSender
                          ) {
                            return;
                          }

                          if (contentState !== false) {
                            organizedChatReferences[
                              item.chatReference
                            ].reactions[content].push(item);
                          }

                          if (
                            organizedChatReferences[item.chatReference]
                              .reactions[content].length === 0
                          ) {
                            delete organizedChatReferences[item.chatReference]
                              .reactions[content];
                          }
                        }
                      } catch (error) {
                        console.error(
                          'Error processing reaction item:',
                          error,
                          item
                        );
                      }
                    });
                  return organizedChatReferences;
                });
              }
              return;
            }
            console.warn(
              '[DirectChat] Unable to decrypt direct messages',
              decryptResponse.error
            );
            res([]);
          })
          .catch((error) => {
            console.warn(
              '[DirectChat] Unable to decrypt direct messages',
              error?.message || error
            );
            res([]);
          });
      });
    } catch (error) {
      console.log(error);
    }
  };

  const forceCloseWebSocket = () => {
    if (socketRef.current) {
      clearTimeout(timeoutIdRef.current);
      clearTimeout(groupSocketTimeoutRef.current);
      socketRef.current.close(1000, 'forced');
      socketRef.current = null;
    }
  };

  const pingWebSocket = () => {
    try {
      if (socketRef.current?.readyState === WebSocket.OPEN) {
        socketRef.current.send('ping');
        timeoutIdRef.current = setTimeout(() => {
          if (socketRef.current) {
            socketRef.current.close();
            clearTimeout(groupSocketTimeoutRef.current);
          }
        }, 5000); // Close if no pong in 5 seconds
      }
    } catch (error) {
      console.error('Error during ping:', error);
    }
  };

  const initWebsocketMessageGroup = () => {
    forceCloseWebSocket(); // Close any existing connection

    if (!selectedDirect?.address || !myAddress) return;

    const socketLink = `${getBaseApiReactSocket()}/websockets/chat/messages?involving=${selectedDirect?.address}&involving=${myAddress}&encoding=BASE64&limit=100`;
    socketRef.current = new WebSocket(socketLink);

    socketRef.current.onopen = () => {
      setTimeout(pingWebSocket, 50); // Initial ping
    };

    socketRef.current.onmessage = (e) => {
      try {
        if (e.data === 'pong') {
          clearTimeout(timeoutIdRef.current);
          groupSocketTimeoutRef.current = setTimeout(
            pingWebSocket,
            coreWebsocketPingMs()
          );
        } else {
          middletierFunc(
            JSON.parse(e.data),
            selectedDirect?.address,
            myAddress
          );

          setIsLoading(false);
        }
      } catch (error) {
        console.error('Error handling WebSocket message:', error);
      }
    };

    socketRef.current.onclose = (event) => {
      clearTimeout(groupSocketTimeoutRef.current);
      clearTimeout(timeoutIdRef.current);
      console.warn(`WebSocket closed: ${event.reason || 'unknown reason'}`);
      if (event.reason !== 'forced' && event.code !== 1000) {
        setTimeout(() => initWebsocketMessageGroup(), 10000); // Retry after 10 seconds
      }
    };

    socketRef.current.onerror = (error) => {
      console.error('WebSocket error:', error);
      clearTimeout(groupSocketTimeoutRef.current);
      clearTimeout(timeoutIdRef.current);
      if (socketRef.current) {
        socketRef.current.close();
      }
    };
  };

  const setDirectChatValueFunc = async (e) => {
    setDirectToValue(e.detail.directToValue);
  };
  useEffect(() => {
    subscribeToEvent('setDirectToValueNewChat', setDirectChatValueFunc);

    return () => {
      unsubscribeFromEvent('setDirectToValueNewChat', setDirectChatValueFunc);
    };
  }, []);

  type NameOrAddressOption = string | { name: string; address: string };
  const nameOptions = useMemo((): NameOrAddressOption[] => {
    const trimmed = directToValue.trim();
    if (validateAddress(trimmed)) return [trimmed];
    return nameSearchResults ?? [];
  }, [directToValue, nameSearchResults]);

  const resolvedNewChatTarget = useMemo(() => {
    return resolveDirectTarget(directToValue, nameSearchResults || []);
  }, [directToValue, nameSearchResults]);

  const reticulumDirectExpiryPeerAddress = String(
    (isNewChat ? resolvedNewChatTarget?.address : selectedDirect?.address) || ''
  ).trim();

  useEffect(() => {
    const generation = reticulumDirectExpiryLoadRef.current + 1;
    reticulumDirectExpiryLoadRef.current = generation;
    setReticulumDirectExpiryDurationMs(TIME_MONTHS_1_IN_MILLISECONDS);
    if (
      !reticulumDirectUiEnabled ||
      !myAddress ||
      !reticulumDirectExpiryPeerAddress
    ) {
      setReticulumDirectExpiryLoading(false);
      return;
    }
    setReticulumDirectExpiryLoading(true);
    const request = window.reticulumChat?.getDirectExpiryPreference?.(
      myAddress,
      reticulumDirectExpiryPeerAddress
    );
    if (!request) {
      setReticulumDirectExpiryLoading(false);
      return;
    }
    void request
      .then((result) => {
        if (
          reticulumDirectExpiryLoadRef.current !== generation ||
          !result?.success ||
          !result.preference
        ) {
          return;
        }
        setReticulumDirectExpiryDurationMs(result.preference.durationMs);
      })
      .catch(() => undefined)
      .finally(() => {
        if (reticulumDirectExpiryLoadRef.current === generation) {
          setReticulumDirectExpiryLoading(false);
        }
      });
  }, [myAddress, reticulumDirectExpiryPeerAddress, reticulumDirectUiEnabled]);

  const changeReticulumDirectExpiry = useCallback(
    (durationMs: number | undefined) => {
      const normalized = durationMs ?? null;
      setReticulumDirectExpiryDurationMs(normalized);
      if (!myAddress || !reticulumDirectExpiryPeerAddress) return;
      void window.reticulumChat?.setDirectExpiryPreference?.(
        myAddress,
        reticulumDirectExpiryPeerAddress,
        normalized
      );
    },
    [myAddress, reticulumDirectExpiryPeerAddress]
  );

  const [friendActionBusy, setFriendActionBusy] = useState(false);

  const handleToggleDmFriend = useCallback(
    async (
      address: string,
      displayName: string | undefined,
      isCurrentlyFriend: boolean
    ) => {
      if (!address || address === myAddress) return;
      if (isCurrentlyFriend) {
        setFriendActionBusy(true);
        try {
          const storedEventId = String(
            dmFriendsByAddress[address]?.eventId || ''
          ).trim();
          const latestOwnFriendEvent = [...reticulumDirectMessages]
            .reverse()
            .find((message: any) => {
              const friendEvent = message?.dmFriendEvent;
              return (
                String(friendEvent?.actorAddress || '') === myAddress &&
                String(friendEvent?.targetAddress || '') === address
              );
            });
          const eventId =
            storedEventId ||
            String(
              latestOwnFriendEvent?.signature ||
                latestOwnFriendEvent?.eventId ||
                latestOwnFriendEvent?.id ||
                ''
            ).trim();
          if (eventId) {
            const result = await publishReticulumDirectEvent({
              chatReference: eventId,
              messageText: '',
              otherData: {
                specialId: uid.rnd(),
                type: 'delete',
              },
              peerAddressOverride: address,
              resolvePeerPublicKey: () => reticulumPeerPublicKeyFor(address),
            });
            if (result?.error || result?.success === false) {
              throw new Error(reticulumDirectPublishErrorText(result));
            }
          }
          setDmFriendsByAddress((prev) => {
            if (!prev[address]) return prev;
            const next = { ...prev };
            delete next[address];
            return next;
          });
          setInfoSnack({
            type: 'success',
            message: t('core:dm_friends.removed', {
              postProcess: 'capitalizeFirstChar',
            }),
          });
          setOpenSnack(true);
        } catch (error) {
          setInfoSnack({
            type: 'error',
            message:
              error instanceof Error
                ? error.message
                : 'Could not remove friend',
          });
          setOpenSnack(true);
        } finally {
          setFriendActionBusy(false);
        }
        return;
      }
      setFriendActionBusy(true);
      let savedAt = 0;
      let refusedText = '';
      try {
        // Never tell the other side about a friend that isn't saved here.
        if (!friendsCanBeSaved) throw new Error('account info not loaded');
        // A mistyped address must not become a friend.
        if (!isValidQortalAddress(address)) throw new Error('not an address');
        // Friends are told apart by address. The key may stay unknown (an
        // account that never made a transaction); a call, a message or their
        // online status brings it.
        const [publicKey, name] = await Promise.all([
          findPeerPublicKey(myAddress, address),
          displayName && displayName !== address
            ? displayName
            : friendNameFor(address),
        ]);
        savedAt = Date.now();
        const saved = {
          publicKey,
          // No name when there is none: a saved address would hide the name
          // the account registers later.
          ...(name ? { name } : {}),
          addedAt: savedAt,
        };
        setDmFriendsByAddress((prev) => ({ ...prev, [address]: saved }));
        const actorLabel = myName || myAddress;
        const targetLabel = name || address;
        const callsAvailable = reticulumDirectMessages.some((message: any) => {
          const friendEvent = message?.dmFriendEvent;
          return (
            String(friendEvent?.actorAddress || '') === address &&
            String(friendEvent?.targetAddress || '') === myAddress
          );
        });
        const result = await publishReticulumDirectEvent({
          messageText: `${actorLabel} added ${targetLabel} as a friend.`,
          otherData: {
            type: 'dm_friend_added',
            dmFriendEvent: {
              actorAddress: myAddress,
              actorName: actorLabel,
              targetAddress: address,
              targetName: targetLabel,
              callsAvailable,
            },
          },
          peerAddressOverride: address,
          expiryDurationMs: null,
          peerPublicKey: publicKey || undefined,
          resolvePeerPublicKey: () => reticulumPeerPublicKeyFor(address),
        }).catch(async (error): Promise<ReticulumDirectPublishResult> => {
          // The engine stores the add before it sends it, so without an
          // answer it may still go out: the friend stays when it is stored.
          const stored = await restoreDmFriendFromHistory(myAddress, address, {
            limit: 20,
          });
          if (!stored) throw error;
          return { success: true, eventId: stored.eventId };
        });
        if (result?.error || result?.success === false) {
          if (result.code) {
            refusedText = reticulumDirectPublishErrorText(result, targetLabel);
          }
          throw new Error(result.error || 'friend add refused');
        }
        const eventId = String(result?.eventId || '').trim();
        if (eventId) {
          setDmFriendsByAddress((prev) => {
            const current = prev[address];
            if (current?.addedAt !== savedAt) return prev;
            return {
              ...prev,
              [address]: { ...current, eventId },
            };
          });
        }
        setInfoSnack({
          type: 'success',
          message: t('core:dm_friends.added', {
            postProcess: 'capitalizeFirstChar',
          }),
        });
        setOpenSnack(true);
      } catch {
        // The other side wasn't told, so they are no friend here either.
        if (savedAt) {
          setDmFriendsByAddress((prev) => {
            const current = prev[address];
            if (current?.addedAt !== savedAt || current.eventId) return prev;
            const next = { ...prev };
            delete next[address];
            return next;
          });
        }
        setInfoSnack({
          type: 'error',
          message:
            refusedText ||
            t('core:dm_friends.add_failed', {
              postProcess: 'capitalizeFirstChar',
            }),
        });
        setOpenSnack(true);
      } finally {
        setFriendActionBusy(false);
      }
    },
    [
      myAddress,
      myName,
      friendsCanBeSaved,
      dmFriendsByAddress,
      publishReticulumDirectEvent,
      reticulumDirectMessages,
      setDmFriendsByAddress,
      t,
    ]
  );

  useEffect(() => {
    const addFriendFromRail = (event: Event) => {
      const detail = (event as CustomEvent<{ address?: string; name?: string }>)
        .detail;
      const address = String(detail?.address || '').trim();
      if (!address || dmFriendsByAddress[address]) return;
      void handleToggleDmFriend(address, detail?.name, false);
    };
    window.addEventListener('qchat:add-dm-friend', addFriendFromRail);
    return () =>
      window.removeEventListener('qchat:add-dm-friend', addFriendFromRail);
  }, [dmFriendsByAddress, handleToggleDmFriend]);

  const handleSelectNameOrAddress = useCallback(
    async (option: NameOrAddressOption | null) => {
      if (!option) return;
      if (typeof option === 'string') {
        const address = option;
        let name: string | null = null;
        try {
          name = await getNameInfo(address);
        } catch {
          name = address;
        }
        setSelectedDirect({
          address,
          name: name ?? address,
          timestamp: Date.now(),
          sender: myAddress,
          senderName: myName,
        });
        setNewChat(null);
      } else {
        setSelectedDirect({
          address: option.address,
          name: option.name,
          timestamp: Date.now(),
          sender: myAddress,
          senderName: myName,
        });
        setNewChat(null);
      }
      setDirectToValue('');
    },
    [myAddress, myName, setSelectedDirect, setNewChat]
  );

  useEffect(() => {
    if (reticulumChatEnabled || reticulumDirectEnabled) {
      forceCloseWebSocket();
      setIsLoading(false);
      hasInitializedWebsocket.current = false;
      return;
    }
    if (hasInitializedWebsocket.current || isNewChat) return;
    setIsLoading(true);
    initWebsocketMessageGroup();
    hasInitializedWebsocket.current = true;

    return () => {
      forceCloseWebSocket(); // Clean up WebSocket on component unmount
    };
  }, [
    selectedDirect?.address,
    myAddress,
    isNewChat,
    reticulumChatEnabled,
    reticulumDirectEnabled,
  ]);

  // The key to seal a Reticulum DM to `address`: your own for Saved
  // Messages, else wherever the peer's key is known; '' when it isn't.
  const reticulumPeerPublicKeyFor = async (address: string) => {
    if (!address) return '';
    if (
      address === myAddress &&
      userInfo?.address === myAddress &&
      typeof userInfo?.publicKey === 'string' &&
      userInfo.publicKey
    ) {
      return userInfo.publicKey;
    }
    return findPeerPublicKey(myAddress, address, {
      known: [dmFriendsByAddress[address]?.publicKey],
    });
  };

  // Why a Reticulum DM wasn't sent, in the user's language.
  const reticulumDirectPublishErrorText = (result, peerLabel = '') => {
    switch (result?.code) {
      case 'too_large':
        return t('core:message.error.dm_too_large');
      case 'e2e_state_unavailable':
      case 'e2e_required':
        return t('core:message.error.dm_encryption_unknown');
      case 'peer_key_unknown':
        return t('core:message.error.dm_peer_key_unknown', {
          name: peerLabel,
        });
      case 'e2e_key_failed':
        return result?.keyFailure === 'locked'
          ? t('core:message.error.dm_encrypt_locked')
          : t('core:message.error.dm_encrypt_failed');
      default:
        return result?.error || t('group:dm.message_failed');
    }
  };

  const sendChatDirect = async (
    {
      chatReference = undefined,
      messageText,
      otherData,
      expiryDurationMs,
      contentKey,
    }: any,
    address,
    publicKeyOfRecipient,
    isNewChatVar
  ) => {
    try {
      const newChatTarget = isNewChatVar ? resolvedNewChatTarget : null;
      const directTo = isNewChatVar ? newChatTarget?.address : address;

      if (!directTo) {
        throw new Error('Select a valid Qortal name or address');
      }
      if (reticulumDirectEnabled) {
        const result = await publishReticulumDirectEvent({
          chatReference,
          messageText,
          otherData,
          peerAddressOverride: directTo,
          expiryDurationMs,
          resolvePeerPublicKey: () => reticulumPeerPublicKeyFor(directTo),
          contentKey,
        });
        if (!result?.success) {
          throw new Error(
            reticulumDirectPublishErrorText(
              result,
              newChatTarget?.name || selectedDirect?.name || directTo
            )
          );
        }
        if (isNewChatVar) {
          let getRecipientName = null;
          try {
            getRecipientName = await getNameInfo(directTo);
          } catch (error) {
            console.error('Error fetching recipient name:', error);
          }
          setSelectedDirect({
            address: directTo,
            name: newChatTarget?.name || getRecipientName || directTo,
            timestamp: Date.now(),
            sender: myAddress,
            senderName: myName,
          });
          setNewChat(null);
          void window.reticulumChat?.setDirectExpiryPreference?.(
            myAddress,
            directTo,
            expiryDurationMs === undefined
              ? TIME_MONTHS_1_IN_MILLISECONDS
              : expiryDurationMs
          );
        }
        return {
          clearQueueOnSuccess: true,
          recipient: directTo,
          timestamp: Date.now(),
          reticulumDirect: true,
        };
      }
      return new Promise((res, rej) => {
        window
          .sendMessage(
            'sendChatDirect',
            {
              directTo,
              chatReference,
              messageText,
              otherData,
              publicKeyOfRecipient,
              address: directTo,
            },
            TIME_MINUTES_2_IN_MILLISECONDS
          )
          .then(async (response) => {
            if (!response?.error) {
              if (isNewChatVar) {
                let getRecipientName = null;
                try {
                  getRecipientName = await getNameInfo(response.recipient);
                } catch (error) {
                  console.error('Error fetching recipient name:', error);
                }
                setSelectedDirect({
                  address: response.recipient,
                  name: getRecipientName,
                  timestamp: Date.now(),
                  sender: myAddress,
                  senderName: myName,
                });
                setNewChat(null);
                window
                  .sendMessage('addTimestampEnterChat', {
                    timestamp: Date.now(),
                    groupId: response.recipient,
                  })
                  .catch((error) => {
                    console.error(
                      'Failed to add timestamp:',
                      error.message || 'An error occurred'
                    );
                  });

                setTimeout(() => {
                  getTimestampEnterChat();
                }, 400);
              }
              res(response);
              return;
            }
            rej(response.error);
          })
          .catch((error) => {
            rej(
              error.message ||
                t('core:message.error.generic', {
                  postProcess: 'capitalizeFirstChar',
                })
            );
          });
      });
    } catch (error) {
      if (error instanceof Error) {
        throw new Error(error.message);
      } else {
        throw new Error(String(error));
      }
    }
  };
  const directComposerHasContent =
    composerHasText ||
    pendingReticulumFiles.length > 0 ||
    Boolean(pendingLibraryGif) ||
    Boolean(onEditMessage);
  // How big each message may be. On a legacy DM the first message's reply and
  // GIF travel in the same CHAT transaction, so they can leave the text less
  // room (the same otherData sendMessage builds for it).
  const directMessageBudget = useMemo(
    () =>
      directMessageSizeBudget(
        !reticulumDirectEnabled && !isNewChat && !onEditMessage
          ? buildDirectMessagePartPayloads({
              texts: [''],
              createSpecialId: () => uid.rnd(),
              repliedTo: replyMessage?.chatReference || replyMessage?.signature,
              images: pendingLibraryGif
                ? [toChatImagePointer(pendingLibraryGif)]
                : [],
            })[0].otherData
          : null
      ),
    [
      isNewChat,
      onEditMessage,
      pendingLibraryGif,
      replyMessage,
      reticulumDirectEnabled,
    ]
  );
  const directMessageBudgetRef = useRef(directMessageBudget);
  directMessageBudgetRef.current = directMessageBudget;
  // Over the limit the text still goes out, as several messages, unless it is
  // an edit or cannot be split small enough.
  const messageOverLimit = messageSize > directMessageBudget;
  const messageSplitError: MessageSplitError | null = !messageOverLimit
    ? null
    : onEditMessage
      ? 'edit'
      : messageSplit.error;
  const messageSplitParts =
    messageOverLimit && !messageSplitError ? messageSplit.parts : null;
  const messageSendBlocked = Boolean(messageSplitError);
  // Over the limit only by blank lines at its ends, the trimmed text goes out
  // as it is, so there is nothing to warn about.
  const messageSizeTextShown =
    messageSize > MESSAGE_LIMIT_WARNING &&
    !(messageOverLimit && messageSplitParts === 1);
  let messageSizeText: string;
  if (messageSplitError === 'too_many_parts') {
    messageSizeText = t('core:message.error.long_message_too_many_parts', {
      maximum: MAX_SPLIT_MESSAGE_PARTS,
    });
  } else if (messageSplitError === 'unsplittable') {
    messageSizeText = t('core:message.error.long_message_unsplittable');
  } else if (messageSplitError === 'edit') {
    messageSizeText = t('core:message.error.edit_message_too_long', {
      maximum: directMessageBudget,
    });
  } else if (messageSplitParts > 1) {
    messageSizeText = t('core:message.generic.long_message_split', {
      count: messageSplitParts,
    });
  } else {
    messageSizeText = t('core:message.error.message_size', {
      maximum: directMessageBudget,
      size: messageSize,
      postProcess: 'capitalizeFirstChar',
    });
  }

  // Puts a stored draft into the composer, or empties it when there is none.
  const showDraftInComposer = (draft: string) => {
    const editor = editorRef.current;
    if (!draft) {
      editor.commands.clearContent(true);
      setMessageSize(0);
      setMessageSplit(NO_MESSAGE_SPLIT);
      setComposerHasText(false);
      return;
    }
    editor.commands.setContent(draft);
    // setContent does not emit an update, so the send button would stay
    // hidden over a restored draft unless we mirror the state here.
    setComposerHasText(composerHasSendableText(editor.getText()));
    try {
      const draftSize = new Blob([JSON.stringify(draft)]).size + 200;
      setMessageSize(draftSize);
      setMessageSplit(
        nextMessageSplit(
          measureDirectComposerSplit(
            editor,
            editor.getHTML(),
            draftSize,
            directMessageBudgetRef.current
          )
        )
      );
    } catch {
      /* ignore */
    }
  };

  // What a message that did not go out held besides its text. The composer
  // keeps an attachment or a reply picked since.
  const putBackUnsentMessage = (unsent: UnsentDirectMessage) => {
    if (unsent.edit) {
      setOnEditMessage(unsent.edit.message);
      setReplyMessage(null);
      showDraftInComposer(unsent.edit.html);
    } else {
      setReplyMessage((current) => current ?? unsent.reply);
    }
    if (
      pendingReticulumFilesRef.current.length > 0 ||
      pendingLibraryGifRef.current
    ) {
      releasePendingReticulumFiles(unsent.files);
      return;
    }
    setPendingReticulumFiles(unsent.files);
    setPendingLibraryGif(unsent.gif);
  };

  // What the composer holds besides its text waits with the conversation it
  // was picked in, like the text: the next one opened must not get it.
  const leaveConversation = () => {
    const left = draftContextRef.current;
    if (!left) return;
    const files = pendingReticulumFilesRef.current;
    const gif = pendingLibraryGifRef.current;
    if (left.account !== myAddress) {
      // Logged out: nothing waits for that account.
      releasePendingReticulumFiles(files);
    } else if (files.length > 0 || gif || replyMessage) {
      keepUnsentDirectMessage(left.account, left.key, {
        files,
        gif,
        reply: replyMessage,
      });
    }
    pendingReticulumFilesRef.current = [];
    setPendingReticulumFiles([]);
    pendingLibraryGifRef.current = null;
    setPendingLibraryGif(null);
    setReplyMessage(null);
  };

  // The draft that waits for this conversation, with what an unsent message
  // held beside it. Returns whether there was anything.
  const showWaitingMessage = (key: string): boolean => {
    const draft = getChatDraft(myAddress, key);
    showDraftInComposer(draft);
    const unsent = takeUnsentDirectMessage(myAddress, key);
    if (unsent) putBackUnsentMessage(unsent);
    return Boolean(draft || unsent);
  };

  const clearEditorContent = ({ focus = true }: { focus?: boolean } = {}) => {
    if (editorRef.current) {
      setMessageSize(0);
      setMessageSplit(NO_MESSAGE_SPLIT);
      setComposerHasText(false);
      // Sending closes the formatting tray and the full-screen composer too.
      setFormattingTrayResetKey((key) => key + 1);
      if (focus) {
        editorRef.current.chain().focus().clearContent().run();
      } else {
        editorRef.current.commands.clearContent();
      }
      if (myAddress && !isNewChat && selectedDirect?.address) {
        const key = directDraftKey(selectedDirect.address);
        if (onEditMessageRef.current) {
          // Only the edit ends here, sent or not. It never was the draft:
          // what was being written before it comes back.
          if (editLoadTimerRef.current) {
            clearTimeout(editLoadTimerRef.current);
            editLoadTimerRef.current = null;
          }
          saveDraftRef.current?.flush();
          showWaitingMessage(key);
          return;
        }
        // A save still waiting would put the text just sent (or thrown
        // away) back as the draft.
        saveDraftRef.current?.cancel();
        clearChatDraft(myAddress, key);
      }
    }
  };

  const getLocalReticulumIdentityForQchatFile = useCallback(async () => {
    const api = getQchatFileApi();
    const [hashResult, keyResult] = await Promise.all([
      api?.reticulumGetLocalDestinationHash?.(),
      api?.reticulumGetLocalIdentityPublicKeyBase64?.(),
    ]);
    const destinationHash = hashResult?.destinationHash;
    const identityPublicKeyBase64 = keyResult?.publicKeyBase64;
    if (!destinationHash || !identityPublicKeyBase64) {
      throw new Error(
        'Reticulum is still starting up. Please wait a few seconds and try sending the file again.'
      );
    }
    return {
      destinationHash,
      identityPublicKeyBase64,
    };
  }, []);

  const handleSendQchatFileOffer = useCallback(async () => {
    try {
      if (isNewChat || !selectedDirect?.address) return;
      if (isSending) return;
      if (
        shouldBlockChatForLowBalance(
          balance,
          MIN_REQUIRED_QORTS,
          reticulumDirectEnabled
        )
      ) {
        throw new Error(
          t('group:message.error.qortals_required', {
            quantity: MIN_REQUIRED_QORTS,
            postProcess: 'capitalizeFirstChar',
          })
        );
      }
      const api = getQchatFileApi();
      if (!api?.qchatFileSelect) {
        throw new Error('Reticulum file transfer is unavailable');
      }
      const selected = await api.qchatFileSelect();
      if (!selected?.ok || !selected.file) return;
      setPendingQchatFileOffer(selected.file);
      setQchatFileExpiryHours(QCHAT_FILE_DEFAULT_EXPIRY_HOURS);
    } catch (error) {
      setInfoSnack({
        type: 'error',
        message: error?.message || String(error),
      });
      setOpenSnack(true);
    }
  }, [
    balance,
    isNewChat,
    isSending,
    reticulumDirectEnabled,
    selectedDirect?.address,
    t,
  ]);

  const handleConfirmQchatFileOffer = useCallback(async () => {
    try {
      if (isNewChat || !selectedDirect?.address || !pendingQchatFileOffer)
        return;
      if (isSending) return;
      if (
        shouldBlockChatForLowBalance(
          balance,
          MIN_REQUIRED_QORTS,
          reticulumDirectEnabled
        )
      ) {
        throw new Error(
          t('group:message.error.qortals_required', {
            quantity: MIN_REQUIRED_QORTS,
            postProcess: 'capitalizeFirstChar',
          })
        );
      }
      const api = getQchatFileApi();
      if (!api?.qchatFileSend) {
        throw new Error('Reticulum file transfer is unavailable');
      }
      const selectedFile = pendingQchatFileOffer;
      const reticulumIdentity = await getLocalReticulumIdentityForQchatFile();
      const transferId = `qft-${Date.now()}-${uid.rnd()}`;
      const expiryHours = Math.max(
        0.05,
        Math.min(
          168,
          Number(qchatFileExpiryHours) || QCHAT_FILE_DEFAULT_EXPIRY_HOURS
        )
      );
      const expiresAt = Date.now() + expiryHours * 60 * 60 * 1000;
      qchatUserTransferIdsRef.current.add(transferId);
      outgoingQchatFileTransfersRef.current.set(transferId, {
        ...selectedFile,
        recipientAddress: selectedDirect.address,
        senderAddress: myAddress,
        expiresAt,
      });
      const otherData = {
        specialId: transferId,
        type: 'qchat-dm-file-transfer',
        status: 'offer',
        transferId,
        fileName: selectedFile.name,
        size: selectedFile.size,
        sha256: selectedFile.sha256,
        expiresAt,
        senderAddress: myAddress,
        recipientAddress: selectedDirect.address,
        senderReticulumDestinationHash: reticulumIdentity.destinationHash,
        senderReticulumIdentityPublicKeyBase64:
          reticulumIdentity.identityPublicKeyBase64,
        data: {
          status: 'offer',
          transferId,
          fileName: selectedFile.name,
          size: selectedFile.size,
          sha256: selectedFile.sha256,
          expiresAt,
          senderAddress: myAddress,
          recipientAddress: selectedDirect.address,
          senderReticulumDestinationHash: reticulumIdentity.destinationHash,
          senderReticulumIdentityPublicKeyBase64:
            reticulumIdentity.identityPublicKeyBase64,
        },
      };
      const sendMessageFunc = async () => {
        const registered = await api.qchatFileSend({
          transferId,
          senderAddress: myAddress,
          allowedRecipientAddress: selectedDirect.address,
          recipientAddress: selectedDirect.address,
          filePath: selectedFile.path,
          fileName: selectedFile.name,
          size: selectedFile.size,
          sha256: selectedFile.sha256,
          expiresAt,
        });
        if (!registered?.ok) {
          throw new Error(
            registered?.error || 'Unable to register file transfer'
          );
        }
        const sent = await sendChatDirect(
          { messageText: '', otherData },
          selectedDirect.address,
          publicKeyOfRecipient,
          false
        );
        return sent;
      };
      addToQueue(
        sendMessageFunc,
        {
          message: {
            timestamp: Date.now(),
            senderName: myName,
            sender: myAddress,
            ...otherData,
          },
        },
        'chat-direct',
        selectedDirect.address
      );
      setPendingQchatFileOffer(null);
    } catch (error) {
      setInfoSnack({
        type: 'error',
        message: error?.message || String(error),
      });
      setOpenSnack(true);
    }
  }, [
    addToQueue,
    balance,
    getLocalReticulumIdentityForQchatFile,
    isNewChat,
    isSending,
    myAddress,
    myName,
    pendingQchatFileOffer,
    publicKeyOfRecipient,
    qchatFileExpiryHours,
    reticulumDirectEnabled,
    selectedDirect?.address,
    t,
  ]);

  const handleAcceptQchatFileTransfer = useCallback(
    async (message) => {
      try {
        const data = getQchatFileTransferData(message);
        if (!data?.transferId || !message?.sender) {
          console.error(
            '[QchatFileTransfer] accept aborted: missing transfer id or sender',
            {
              hasTransferId: Boolean(data?.transferId),
              hasSender: Boolean(message?.sender),
              data,
            }
          );
          return;
        }
        console.log('[QchatFileTransfer] accept started', {
          transferId: data.transferId,
          fileName: data.fileName,
          size: data.size,
          sender: message.sender,
        });
        if (qchatCompletedTransfers[data.transferId]) {
          throw new Error('This file has already been downloaded');
        }
        if (
          Number(data.expiresAt || 0) > 0 &&
          Number(data.expiresAt) <= Date.now()
        ) {
          throw new Error('This file transfer offer has expired');
        }
        const senderAddress = data.senderAddress || message.sender;
        if (senderAddress !== message.sender) {
          console.error('[QchatFileTransfer] accept aborted: sender mismatch', {
            transferId: data.transferId,
            senderAddress,
            messageSender: message.sender,
          });
          throw new Error('File offer sender mismatch');
        }
        if (data.recipientAddress && data.recipientAddress !== myAddress) {
          console.error(
            '[QchatFileTransfer] accept aborted: recipient mismatch',
            {
              transferId: data.transferId,
              recipientAddress: data.recipientAddress,
              myAddress,
            }
          );
          throw new Error('File offer is not addressed to this account');
        }
        const api = getQchatFileApi();
        if (!api?.qchatFileChooseSavePath || !api?.qchatFileAccept) {
          console.error(
            '[QchatFileTransfer] accept aborted: transfer API unavailable',
            {
              transferId: data.transferId,
              hasChooseSavePath: Boolean(api?.qchatFileChooseSavePath),
              hasAccept: Boolean(api?.qchatFileAccept),
            }
          );
          throw new Error('Reticulum file transfer is unavailable');
        }
        console.log('[QchatFileTransfer] choosing save path', {
          transferId: data.transferId,
          fileName: data.fileName || 'received-file',
        });
        const save = await api.qchatFileChooseSavePath(
          data.fileName || 'received-file'
        );
        if (!save?.ok || !save.path) {
          console.error(
            '[QchatFileTransfer] accept aborted: save path not selected',
            {
              transferId: data.transferId,
              save,
            }
          );
          return;
        }
        console.log('[QchatFileTransfer] save path selected', {
          transferId: data.transferId,
          savePath: save.path,
        });
        console.log('[QchatFileTransfer] loading local Reticulum identity', {
          transferId: data.transferId,
        });
        const reticulumIdentity = await getLocalReticulumIdentityForQchatFile();
        console.log('[QchatFileTransfer] local Reticulum identity ready', {
          transferId: data.transferId,
          destinationHash: reticulumIdentity.destinationHash,
          hasIdentityPublicKey: Boolean(
            reticulumIdentity.identityPublicKeyBase64
          ),
        });
        const authTimestamp = Date.now();
        const downloaderPublicKey = userInfo?.publicKey || '';
        if (!downloaderPublicKey) {
          console.error(
            '[QchatFileTransfer] accept aborted: missing local public key',
            {
              transferId: data.transferId,
            }
          );
          throw new Error('Missing local Qortal public key');
        }
        const authSignedFields = buildQchatFileLinkAuthSignedFields({
          transferId: data.transferId,
          senderAddress,
          downloaderAddress: myAddress,
          downloaderPublicKey,
          downloaderReticulumDestinationHash: reticulumIdentity.destinationHash,
          downloaderReticulumIdentityPublicKeyBase64:
            reticulumIdentity.identityPublicKeyBase64,
          timestamp: authTimestamp,
        });
        console.log('[QchatFileTransfer] signing accept auth message', {
          transferId: data.transferId,
          senderAddress,
          downloaderAddress: myAddress,
        });
        const authSigned = await signQchatFileFields(authSignedFields);
        console.log('[QchatFileTransfer] accept auth message signed', {
          transferId: data.transferId,
          hasSignature: Boolean(authSigned?.signature),
        });
        const authMessage = {
          ...authSignedFields,
          signature: authSigned.signature,
        };
        console.log('[QchatFileTransfer] invoking qchatFileAccept', {
          transferId: data.transferId,
          fileName: data.fileName || 'received-file',
          size: Number(data.size || 0),
          hasSenderDestinationHash: Boolean(
            data.senderReticulumDestinationHash
          ),
          hasSenderIdentityPublicKey: Boolean(
            data.senderReticulumIdentityPublicKeyBase64
          ),
          hasSha256: Boolean(data.sha256),
        });
        qchatUserTransferIdsRef.current.add(data.transferId);
        const accepted = await api.qchatFileAccept({
          transferId: data.transferId,
          senderAddress,
          recipientAddress: myAddress,
          authMessage,
          senderReticulumDestinationHash: data.senderReticulumDestinationHash,
          senderReticulumIdentityPublicKeyBase64:
            data.senderReticulumIdentityPublicKeyBase64,
          savePath: save.path,
          fileName: data.fileName || 'received-file',
          size: Number(data.size || 0),
          sha256: data.sha256,
        });
        console.log('[QchatFileTransfer] qchatFileAccept result', {
          transferId: data.transferId,
          accepted,
        });
        if (!accepted?.ok) {
          console.error(
            '[QchatFileTransfer] accept failed in electron/bridge',
            {
              transferId: data.transferId,
              accepted,
            }
          );
          qchatUserTransferIdsRef.current.delete(data.transferId);
          throw new Error(accepted?.error || 'Unable to accept file transfer');
        }
        qchatAcceptedOfferMetaRef.current.set(data.transferId, {
          expiresAt: Number(data.expiresAt || 0),
        });
        console.log('[QchatFileTransfer] accept registered', {
          transferId: data.transferId,
        });
      } catch (error) {
        console.error('[QchatFileTransfer] accept exception', {
          message: error?.message || String(error),
          error,
        });
        setInfoSnack({
          type: 'error',
          message: error?.message || String(error),
        });
        setOpenSnack(true);
      }
    },
    [
      getLocalReticulumIdentityForQchatFile,
      myAddress,
      qchatCompletedTransfers,
      signQchatFileFields,
      userInfo?.publicKey,
    ]
  );

  useEffect(() => {
    const unsubscribe = getQchatFileApi()?.onQchatFileTransferEvent?.(
      (payload) => {
        if (!payload?.status || !payload?.transferId) return;
        if (isReticulumChatInternalTransferEvent(payload)) return;
        const transferId = String(payload.transferId || '');
        const isKnownUserFileTransfer =
          transferId.startsWith('qft-') ||
          qchatUserTransferIdsRef.current.has(transferId) ||
          outgoingQchatFileTransfersRef.current.has(transferId) ||
          qchatAcceptedOfferMetaRef.current.has(transferId) ||
          qchatTerminalTransferIdsRef.current.has(transferId);
        if (!isKnownUserFileTransfer) return;
        const incomingFailure =
          payload.status === 'failed' || payload.status === 'rejected';
        if (
          incomingFailure &&
          qchatTerminalTransferIdsRef.current.has(transferId)
        ) {
          return;
        }
        if (payload.status === 'sent' || payload.status === 'received') {
          qchatTerminalTransferIdsRef.current.add(transferId);
        }
        setQchatFileTransferStates((prev) => {
          const current = prev[transferId] || {};
          const currentDone =
            current.status === 'sent' || current.status === 'received';
          if (currentDone && incomingFailure) {
            return prev;
          }
          const currentHasTransferProgress =
            (current.status === 'receiving' || current.status === 'sending') &&
            typeof current.progress === 'number';
          const incomingLinkSetup =
            payload.status === 'accepted' ||
            payload.status === 'connecting' ||
            payload.status === 'retrying' ||
            payload.status === 'link_established' ||
            payload.status === 'auth_sent' ||
            payload.status === 'auth' ||
            payload.status === 'authorized';
          const nextPayload =
            currentHasTransferProgress && incomingLinkSetup
              ? {
                  ...payload,
                  status: current.status,
                  progress: current.progress,
                }
              : payload;
          return {
            ...prev,
            [transferId]: {
              ...current,
              ...nextPayload,
              updatedAt: Date.now(),
            },
          };
        });
        if (payload.status === 'sent' || payload.status === 'received') {
          if (payload.status === 'received') {
            const offerMeta = qchatAcceptedOfferMetaRef.current.get(transferId);
            setQchatCompletedTransfers((prev) => {
              const next = {
                ...prev,
                [transferId]: {
                  transferId,
                  fileName: payload.fileName || '',
                  path: payload.path || '',
                  downloadsUri: payload.downloadsUri || '',
                  sha256: payload.sha256 || '',
                  expiresAt: Number(offerMeta?.expiresAt || 0),
                  completedAt: Date.now(),
                },
              };
              saveQchatCompletedTransfers(myAddress, next);
              return next;
            });
            qchatAcceptedOfferMetaRef.current.delete(transferId);
          }
        }
      }
    );
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, []);

  const clearPendingReticulumFiles = useCallback(() => {
    setPendingReticulumFiles((files) => {
      releasePendingReticulumFiles(files);
      return [];
    });
  }, []);

  // The corner X: everything the composer holds goes — text and saved draft,
  // attachments (and any file still being read), and the reply or edit it
  // belonged to. The keyboard stays as it was.
  const discardComposer = () => {
    // The message being sent is already on its way.
    if (isPreparingSend) return;
    if (editLoadTimerRef.current) {
      clearTimeout(editLoadTimerRef.current);
      editLoadTimerRef.current = null;
    }
    // Clearing the editor emits no update, so the typing signal would linger.
    clearReticulumDirectTypingStopTimer();
    if (reticulumDirectTypingActiveRef.current) {
      void sendReticulumDirectTypingState(false, true);
    }
    reticulumGifConversionSequenceRef.current += 1;
    setIsCompressingReticulumGif(false);
    setReplyMessage(null);
    setOnEditMessage(null);
    setPendingLibraryGif(null);
    clearPendingReticulumFiles();
    if (selectedDirect?.address) {
      takeUnansweredDirectMessage(myAddress, selectedDirect.address);
    }
    clearEditorContent({ focus: false });
    restoreComposerTyping(editorRef.current);
  };

  useEffect(() => {
    const root = chatRootRef.current;
    return () => {
      // Hiding the phone's Chat section (an <Activity>) runs this too, with
      // the chat still on the page: its attachment waits for it then. Only a
      // chat that is gone lets go of it.
      if (root?.isConnected) return;
      releasePendingReticulumFiles(pendingReticulumFilesRef.current);
    };
  }, []);

  const getReticulumImageFileDimensions = useCallback(
    (file: File): Promise<{ width: number; height: number } | null> =>
      new Promise((resolve) => {
        if (!file.type?.startsWith('image/')) {
          resolve(null);
          return;
        }
        const objectUrl = URL.createObjectURL(file);
        const image = new Image();
        const timeout = window.setTimeout(() => {
          image.onload = null;
          image.onerror = null;
          URL.revokeObjectURL(objectUrl);
          resolve(null);
        }, 5_000);
        image.onload = () => {
          window.clearTimeout(timeout);
          const width = Number(image.naturalWidth || image.width || 0);
          const height = Number(image.naturalHeight || image.height || 0);
          URL.revokeObjectURL(objectUrl);
          resolve(
            Number.isFinite(width) &&
              width > 0 &&
              Number.isFinite(height) &&
              height > 0
              ? { width, height }
              : null
          );
        };
        image.onerror = () => {
          window.clearTimeout(timeout);
          URL.revokeObjectURL(objectUrl);
          resolve(null);
        };
        image.src = objectUrl;
      }),
    []
  );

  const addPendingReticulumFile = useCallback(
    async (
      file: File,
      options: {
        asAttachment?: boolean;
        filePathOverride?: string;
        /** Composer sequence the file was picked under; see insertFiles. */
        expectedSequence?: number;
      } = {}
    ) => {
      if (!reticulumDirectEnabled) return false;
      const targetPeerAddress = String(selectedDirect?.address || '').trim();
      if (!targetPeerAddress || isNewChat) {
        setInfoSnack({
          type: 'error',
          message: 'Select a direct chat before attaching files',
        });
        setOpenSnack(true);
        return false;
      }
      const sourceIsImage = file.type?.startsWith('image/') === true;
      const isImage = sourceIsImage && options.asAttachment !== true;
      const filePath =
        options.filePathOverride ||
        window.reticulumResources?.getPathForFile?.(file) ||
        (typeof (file as File & { path?: unknown }).path === 'string'
          ? String((file as File & { path?: unknown }).path)
          : '') ||
        (!sourceIsImage
          ? await stageReticulumFilePath(file).catch(() => '')
          : '');
      if (!sourceIsImage && !filePath) {
        setInfoSnack({
          type: 'error',
          message: t('group:dm.file_source_not_streamable'),
        });
        setOpenSnack(true);
        return false;
      }
      const dimensions = isImage
        ? await getReticulumImageFileDimensions(file)
        : null;
      const previewUrl = isImage ? URL.createObjectURL(file) : undefined;
      const base64 = !filePath ? await fileToBase64(file) : undefined;
      // Reading the file can take seconds; switching peer or discarding the
      // message in the meantime has thrown it away.
      if (
        reticulumDirectPeerRef.current !== targetPeerAddress ||
        (options.expectedSequence !== undefined &&
          reticulumGifConversionSequenceRef.current !==
            options.expectedSequence)
      ) {
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        return false;
      }
      clearPendingReticulumFiles();
      setPendingReticulumFiles([
        {
          ...(filePath ? { filePath } : {}),
          fileName: file.name || 'resource.bin',
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size || 0,
          isImage,
          ...(typeof base64 === 'string' && base64 ? { base64 } : {}),
          ...(previewUrl ? { previewUrl } : {}),
          ...(dimensions
            ? { width: dimensions.width, height: dimensions.height }
            : {}),
        },
      ]);
      return true;
    },
    [
      clearPendingReticulumFiles,
      getReticulumImageFileDimensions,
      isNewChat,
      reticulumDirectEnabled,
      selectedDirect?.address,
      t,
    ]
  );

  const insertFiles = useCallback(
    async (files: File[]) => {
      if (isCompressingReticulumGif || isCompressingReticulumImage) return;
      const file = files.find((item) => item && item.size >= 0);
      if (!file) return;
      if (!reticulumDirectEnabled) {
        setInfoSnack({
          type: 'error',
          message: 'Reticulum direct chat is required for direct attachments',
        });
        setOpenSnack(true);
        return;
      }
      if (pendingReticulumFiles.length > 0 || pendingLibraryGif) {
        setInfoSnack({
          type: 'error',
          message: 'Send or remove the current attachment first',
        });
        setOpenSnack(true);
        return;
      }
      // The GIF conversion sequence doubles as the composer's: discarding the
      // message or switching peer bumps it, and a file still being read when
      // that happens is dropped rather than landing in the new composer.
      let attachSequence = reticulumGifConversionSequenceRef.current;
      if (await isReticulumGifFile(file)) {
        const conversionSequence = ++reticulumGifConversionSequenceRef.current;
        attachSequence = conversionSequence;
        const conversionPeer = reticulumDirectPeerRef.current;
        setIsCompressingReticulumGif(true);
        try {
          const converted = await convertReticulumGifFile(file);
          if (
            converted?.success &&
            converted.filePath &&
            converted.fileName &&
            converted.mimeType &&
            typeof converted.sizeBytes === 'number'
          ) {
            if (
              reticulumGifConversionSequenceRef.current !==
                conversionSequence ||
              reticulumDirectPeerRef.current !== conversionPeer
            ) {
              void window.reticulumResources?.releaseConvertedMedia?.(
                converted.filePath
              );
              return;
            }
            clearPendingReticulumFiles();
            setPendingReticulumFiles([
              {
                filePath: converted.filePath,
                temporaryFilePath: converted.filePath,
                fileName: converted.fileName,
                mimeType: converted.mimeType,
                sizeBytes: converted.sizeBytes,
                isImage: true,
                ...(converted.width ? { width: converted.width } : {}),
                ...(converted.height ? { height: converted.height } : {}),
              },
            ]);
            return;
          }
        } catch (error) {
          console.warn('Reticulum direct GIF conversion failed:', error);
        } finally {
          if (
            reticulumGifConversionSequenceRef.current === conversionSequence
          ) {
            setIsCompressingReticulumGif(false);
          }
        }
        // Conversion failed (phones cannot convert at all), so the GIF goes
        // out as it is — unless it was discarded while converting.
        if (
          reticulumGifConversionSequenceRef.current !== conversionSequence ||
          reticulumDirectPeerRef.current !== conversionPeer
        ) {
          return;
        }
      }
      if (isReticulumCompressibleImage(file)) {
        const filePath =
          window.reticulumResources?.getPathForFile?.(file) ||
          (typeof (file as File & { path?: unknown }).path === 'string'
            ? String((file as File & { path?: unknown }).path)
            : '');
        setReticulumImageChoice({ file, filePath });
        return;
      }
      await addPendingReticulumFile(file, { expectedSequence: attachSequence });
    },
    [
      addPendingReticulumFile,
      clearPendingReticulumFiles,
      isCompressingReticulumGif,
      isCompressingReticulumImage,
      pendingLibraryGif,
      pendingReticulumFiles.length,
      reticulumDirectEnabled,
    ]
  );

  // Text, a link or a file shared from another app into this DM (tapped in
  // the DM list after "GO DMs", or Saved Messages for "GO Self-DM"); see
  // share/chatShareInbox.ts. A DM just opened checks for Reticulum first,
  // and its composer refuses files until that is done: the share waits.
  const markShareReady = useChatShareInbox(
    !isNewChat && selectedDirect?.address
      ? directDraftKey(selectedDirect.address)
      : null,
    async (content) => {
      const files = await content.files;
      if (insertSharedText(editorRef.current, content.text)) {
        setComposerHasText(true);
        setIsFocusedParent(true);
        setComposerOpenLandscape(true);
      }
      if (files.length) await insertFiles(files);
      showChatShareNotices(content.notices);
    },
    { ready: reticulumDirectEnabled }
  );

  const insertLibraryGif = useCallback(
    (gif: LibraryGif) => {
      if (pendingReticulumFiles.length > 0 || pendingLibraryGif) {
        setInfoSnack({
          type: 'error',
          message: 'Send or remove the current attachment first',
        });
        setOpenSnack(true);
        return;
      }
      setPendingLibraryGif(gif);
    },
    [pendingLibraryGif, pendingReticulumFiles.length]
  );

  const closeReticulumImageChoice = useCallback(() => {
    if (isCompressingReticulumImage) return;
    setReticulumImageChoice(null);
  }, [isCompressingReticulumImage]);

  const useReticulumCompressedImage = useCallback(async () => {
    const choice = reticulumImageChoice;
    if (!choice || isCompressingReticulumImage) return;
    const preparationSequence = ++reticulumImagePreparationSequenceRef.current;
    const targetPeerAddress = reticulumDirectPeerRef.current;
    setIsCompressingReticulumImage(true);
    try {
      const compressed = await compressReticulumImageFile(choice.file);
      if (
        reticulumImagePreparationSequenceRef.current !== preparationSequence ||
        reticulumDirectPeerRef.current !== targetPeerAddress
      ) {
        return;
      }
      const added = await addPendingReticulumFile(compressed);
      if (added) setReticulumImageChoice(null);
    } catch (error) {
      console.error('Reticulum image compression failed', error);
      setInfoSnack({
        type: 'error',
        message: 'Could not prepare that image. Try sending it as a file.',
      });
      setOpenSnack(true);
    } finally {
      if (
        reticulumImagePreparationSequenceRef.current === preparationSequence
      ) {
        setIsCompressingReticulumImage(false);
      }
    }
  }, [
    addPendingReticulumFile,
    isCompressingReticulumImage,
    reticulumImageChoice,
  ]);

  const useReticulumImageAsAttachment = useCallback(async () => {
    const choice = reticulumImageChoice;
    if (!choice || isCompressingReticulumImage) return;
    // With no file path (phones) the bytes in hand are what is sent: strip
    // the photo's GPS position, camera model and capture time first. Pixels
    // and size stay as they are.
    const file = choice.filePath
      ? choice.file
      : await stripImageFileMetadata(choice.file);
    const added = await addPendingReticulumFile(file, {
      asAttachment: true,
      filePathOverride: choice.filePath,
    });
    if (added) setReticulumImageChoice(null);
  }, [
    addPendingReticulumFile,
    isCompressingReticulumImage,
    reticulumImageChoice,
  ]);

  const buildReticulumDirectResourcePayload = useCallback(async () => {
    if (!reticulumDirectEnabled || pendingReticulumFiles.length === 0) {
      return { images: [], attachments: [], files: [] };
    }
    if (!myAddress || !selectedDirect?.address) {
      throw new Error('Missing direct chat participants');
    }
    const conversationId = await reticulumDirectConversationId(
      myAddress,
      selectedDirect.address
    );
    if (!conversationId) throw new Error('Invalid direct chat conversation');
    const images: Record<string, unknown>[] = [];
    const attachments: Record<string, unknown>[] = [];
    const files: PendingReticulumDirectFile[] = [];
    for (const [index, file] of pendingReticulumFiles.entries()) {
      const metadata = {
        feature: 'reticulum-direct-chat',
        conversationId,
        senderAddress: myAddress,
        recipientAddress: selectedDirect.address,
        attachmentKind: file.isImage ? 'image' : 'file',
        originalMimeType: file.mimeType,
        ...(file.width && file.height
          ? { width: file.width, height: file.height }
          : {}),
      };
      const commonPayload = {
        namespace: 'reticulum-dm-resource',
        ownerId: `dm:${conversationId}:${myAddress}`,
        fileName:
          file.fileName ||
          `${file.isImage ? 'direct-image' : 'direct-file'}-${Date.now()}-${index}`,
        mimeType: file.mimeType || 'application/octet-stream',
        encrypted: false,
        metadata,
      };
      // The copy a failed send left, as long as it is there and this is still
      // the conversation it was made for.
      const kept =
        file.imported?.conversationId === conversationId &&
        (await isFileStored(String(file.imported.manifest.fileHash)))
          ? file.imported.manifest
          : null;
      const imported = kept
        ? { success: true, manifest: kept }
        : file.filePath
          ? await window.reticulumResources?.importFilePath?.({
              ...commonPayload,
              filePath: file.filePath,
            })
          : await window.reticulumResources?.importBase64?.({
              ...commonPayload,
              base64: file.base64,
            });
      if (!imported?.success || !imported.manifest) {
        throw new Error(
          file.imported && file.filePath
            ? t('group:dm.file_gone')
            : imported?.error || 'Reticulum direct resource import failed'
        );
      }
      const manifest = imported.manifest as Record<string, unknown>;
      files.push({
        ...file,
        imported: { conversationId, manifest },
        releaseStored:
          file.releaseStored ?? holdStoredFiles([String(manifest.fileHash)]),
      });
      const resource = {
        ...manifest,
        ...(file.width && file.height
          ? { width: file.width, height: file.height }
          : {}),
        reticulumResource: true,
        reticulumDirectResource: true,
        conversationId,
        senderAddress: myAddress,
        recipientAddress: selectedDirect.address,
        timestamp: Date.now(),
      };
      if (file.isImage) images.push(resource);
      else attachments.push(resource);
    }
    return { images, attachments, files };
  }, [
    myAddress,
    pendingReticulumFiles,
    reticulumDirectEnabled,
    selectedDirect?.address,
    t,
  ]);

  // Active DM draft target. Null while switching conversations so an editor
  // update cannot persist chat A's text under chat B's draft key.
  const draftRestoredRef = useRef<{ token: string; editor: unknown } | null>(
    null
  );
  const draftContextRef = useRef<DirectConversation | null>(null);
  // The throttled draft save: dropped when its text is sent or thrown away.
  const saveDraftRef = useRef<ReturnType<typeof throttle> | null>(null);

  useEffect(() => {
    if (!editorInstance) return;
    const currentEditor = editorRef.current;
    const measureSize = throttle(() => {
      const htmlContent = currentEditor.getHTML();
      const stringified = JSON.stringify(htmlContent);
      const size = new Blob([stringified]).size;
      setMessageSize(size + 200);
      setMessageSplit(
        nextMessageSplit(
          measureDirectComposerSplit(
            currentEditor,
            htmlContent,
            size + 200,
            directMessageBudgetRef.current
          )
        )
      );
    }, 400);
    // Each save carries the conversation and text of the keystroke, so one
    // that runs late cannot store what the composer shows by then.
    const saveDraft = throttle((ctx: DirectConversation, html: string) => {
      try {
        setChatDraft(ctx.account, ctx.key, html);
      } catch {
        /* ignore */
      }
    }, 400);
    const handleUpdate = ({
      transaction,
    }: {
      transaction?: { docChanged?: boolean };
    }) => {
      setComposerHasText((prev) => {
        const hasText = composerHasSendableText(currentEditor.getText());
        return prev === hasText ? prev : hasText;
      });
      measureSize();
      // Typed changes only: setEditable() reports an update without one, and
      // a new editor's would store its emptiness over the draft.
      if (!transaction?.docChanged) return;
      const ctx = draftContextRef.current;
      // A message being edited is not a draft: its text is never stored.
      if (!ctx || onEditMessageRef.current) return;
      saveDraft(ctx, currentEditor.getHTML());
    };
    saveDraftRef.current = saveDraft;
    currentEditor.on('update', handleUpdate);

    return () => {
      currentEditor.off('update', handleUpdate);
      measureSize.cancel();
      // The last keystrokes still go to the draft they were typed for.
      saveDraft.flush();
      if (saveDraftRef.current === saveDraft) saveDraftRef.current = null;
    };
  }, [editorInstance, myAddress, isNewChat, selectedDirect?.address]);

  // Restore a previously saved draft for this DM once the editor is ready.
  // Always replace editor contents on conversation change — including clearing
  // when there is no draft — so one DM's typed text cannot leak into another.
  useEffect(() => {
    if (isNewChat || !selectedDirect?.address || !myAddress) {
      leaveConversation();
      draftContextRef.current = null;
      draftRestoredRef.current = null;
      return;
    }
    const key = directDraftKey(selectedDirect.address);
    const token = `${myAddress}:${key}`;
    const restored = draftRestoredRef.current;
    // TipTap builds a new, empty editor when the parked Chat section is shown
    // again: the same conversation's draft goes back into it.
    const editorReplaced =
      restored?.token === token &&
      Boolean(editorInstance) &&
      restored.editor !== editorInstance;
    if (restored?.token === token && !editorReplaced) return;

    // An edit belongs to its message's conversation and to the editor holding
    // its text: either going ends it, and the draft takes the composer.
    if (editLoadTimerRef.current) {
      clearTimeout(editLoadTimerRef.current);
      editLoadTimerRef.current = null;
    }
    setOnEditMessage(null);
    if (!editorReplaced) leaveConversation();
    draftContextRef.current = null;

    let tries = 0;
    let cancelled = false;
    const applyConversationDraft = () => {
      if (cancelled) return;
      if (!editorRef.current) {
        if (tries++ < 30) setTimeout(applyConversationDraft, 100);
        return;
      }
      draftRestoredRef.current = { token, editor: editorRef.current };
      const waiting = showWaitingMessage(key);
      // Not when the same chat only comes back on screen.
      if (waiting && !editorReplaced) {
        setIsFocusedParent(true);
        setComposerOpenLandscape(true);
      }
      draftContextRef.current = { account: myAddress, key };
      // The draft is in: a share from another app can go in after it.
      markShareReady(key);
    };
    applyConversationDraft();
    return () => {
      cancelled = true;
    };
  }, [editorInstance, isNewChat, selectedDirect?.address, myAddress]);

  // Picking or dropping a reply or GIF can change the room left for the text,
  // and with it how many messages the text needs.
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || editor.isDestroyed) return;
    const html = editor.getHTML();
    setMessageSplit(
      nextMessageSplit(
        measureDirectComposerSplit(
          editor,
          html,
          directMessageHtmlSize(html),
          directMessageBudget
        )
      )
    );
  }, [directMessageBudget]);

  const closeMobileCompose = useCallback(() => {
    if (!isMobile) return;
    setIsFocusedParent(false);
    setComposerOpenLandscape(false);
    editorRef.current?.commands.blur();
  }, [isMobile]);

  useEffect(() => {
    if (!editorRef?.current) return;
    const handleTypingUpdate = () => {
      if (
        !reticulumDirectEnabled ||
        !reticulumDirectLinkActive ||
        !selectedDirect?.address ||
        isNewChat ||
        !peerOnline
      ) {
        return;
      }
      const htmlContent = String(editorRef?.current?.getHTML?.() || '').trim();
      const hasContent = Boolean(htmlContent && htmlContent !== '<p></p>');
      clearReticulumDirectTypingStopTimer();
      if (!hasContent) {
        if (reticulumDirectTypingActiveRef.current) {
          void sendReticulumDirectTypingState(false, true);
        }
        return;
      }
      if (!reticulumDirectTypingActiveRef.current) {
        void sendReticulumDirectTypingState(true);
      }
      reticulumDirectTypingStopTimerRef.current = setTimeout(() => {
        reticulumDirectTypingStopTimerRef.current = null;
        if (reticulumDirectTypingActiveRef.current) {
          void sendReticulumDirectTypingState(false, true);
        }
      }, RETICULUM_DIRECT_TYPING_STOP_MS);
    };

    editorRef.current.on('update', handleTypingUpdate);
    return () => {
      editorRef?.current?.off('update', handleTypingUpdate);
      clearReticulumDirectTypingStopTimer();
    };
  }, [
    clearReticulumDirectTypingStopTimer,
    isNewChat,
    peerOnline,
    reticulumDirectEnabled,
    reticulumDirectLinkActive,
    selectedDirect?.address,
    sendReticulumDirectTypingState,
    editorRef?.current,
  ]);

  const showSendError = (error: any) => {
    setInfoSnack({
      type: 'error',
      message:
        error?.message ||
        String(error) ||
        t('core:message.error.generic', {
          postProcess: 'capitalizeFirstChar',
        }),
    });
    setOpenSnack(true);
  };

  // A send that failed or stopped part-way gives back what did not go out:
  // here its text goes ahead of anything typed since.
  const takeBackUnsentMessage = ({ html, unsent }: ReturnedDirectMessage) => {
    // It holds an older message's text: the draft returns after the edit.
    if (onEditMessageRef.current) return false;
    if (unsent) putBackUnsentMessage(unsent);
    if (unsent?.edit || isEmptyChatHtml(html)) return true;
    const editor = editorRef.current;
    const parseOptions = { preserveWhitespace: 'full' } as const;
    if (composerHasSendableText(editor.getText())) {
      editor.commands.insertContentAt(0, html, {
        parseOptions,
        // Whoever is typing goes on where they were.
        updateSelection: false,
      });
    } else {
      editor.commands.setContent(html, true, parseOptions);
    }
    return true;
  };

  const isOpenOnConversation = ({ account, key }: DirectConversation) => {
    const editor = editorRef.current;
    const current = draftContextRef.current;
    return (
      Boolean(editor) &&
      !editor.isDestroyed &&
      current?.account === account &&
      current?.key === key
    );
  };

  const isOpenOn = useLatestCallback(isOpenOnConversation);
  const showError = useLatestCallback(showSendError);
  const takeBack = useLatestCallback(takeBackUnsentMessage);
  useEffect(
    () => addDirectComposer({ isOpenOn, showError, takeBack }),
    [isOpenOn, showError, takeBack]
  );

  const sendMessage = async () => {
    let ownsSendingState = false;
    let ownsPreparingSend = false;
    try {
      if (messageSendBlocked) {
        setMessageSizeLimitShakeKey((key) => key + 1);
        return;
      }
      if (
        reticulumDirectEnabled &&
        (isCompressingReticulumGif || isCompressingReticulumImage)
      )
        return;
      if (reticulumDirectPending || reticulumDirectExpiryLoading) return;
      if (
        shouldBlockChatForLowBalance(
          balance,
          MIN_REQUIRED_QORTS,
          reticulumDirectEnabled
        )
      )
        throw new Error(
          t('group:message.error.qortals_required', {
            quantity: MIN_REQUIRED_QORTS,
            postProcess: 'capitalizeFirstChar',
          })
        );
      if (isSendingRef.current || isSending) return;
      if (editorRef.current) {
        const htmlContent = editorRef.current.getHTML();
        const hasPendingReticulumResources =
          reticulumDirectEnabled && pendingReticulumFiles.length > 0;

        if (
          (!htmlContent?.trim() || htmlContent?.trim() === '<p></p>') &&
          !hasPendingReticulumResources &&
          !pendingLibraryGif
        )
          return;

        // A text over the limit goes out as consecutive messages. Planned from
        // the editor itself, since the size shown can lag behind the text.
        const messagePlan = planDirectComposerMessages(
          editorRef.current,
          htmlContent,
          Boolean(onEditMessage),
          directMessageBudget
        );
        if (messagePlan.error) {
          setMessageSize(directMessageHtmlSize(htmlContent));
          if (messagePlan.error !== 'edit') {
            setMessageSplit(
              nextMessageSplit({ parts: null, error: messagePlan.error })
            );
          }
          setMessageSizeLimitShakeKey((key) => key + 1);
          return;
        }
        const messageParts = messagePlan.parts;
        const htmlFrom = (index: number) =>
          messageParts
            .slice(index)
            .map((part) => part.html)
            .join('');

        let repliedTo = replyMessage?.signature;
        if (replyMessage?.chatReference) {
          repliedTo = replyMessage?.chatReference;
        }
        const chatReference = onEditMessage?.signature;
        const sendFingerprint = [
          String(selectedDirect?.address || ''),
          String(repliedTo || ''),
          String(chatReference || ''),
          htmlContent || '',
          pendingLibraryGif
            ? `${pendingLibraryGif.name}:${pendingLibraryGif.identifier}`
            : '',
        ].join('\u0001');
        // The same for a message sent again as for the first time, wherever it
        // waited: a stored draft loses its extra spaces, and what is left of a
        // split text starts without the reply and attachment.
        const contentKeyOf = (index: number) =>
          JSON.stringify([
            messageParts[index].html
              .replace(/\s+/g, ' ')
              .replace(/ ?(<\/?p>) ?/g, '$1'),
            reticulumDirectExpiryDurationMs ?? null,
            ...(index === 0
              ? [
                  repliedTo,
                  chatReference,
                  pendingLibraryGif?.identifier,
                  ...pendingReticulumFiles.map(
                    (file) => `${file.fileName}:${file.sizeBytes}`
                  ),
                ].filter(Boolean)
              : []),
          ]);
        const lastSent = lastSentFingerprintRef.current;
        if (
          lastSent &&
          lastSent.key === sendFingerprint &&
          Date.now() - lastSent.at < 4_000
        ) {
          return;
        }

        if (reticulumDirectUiEnabled) {
          setFormattingTrayResetKey((key) => key + 1);
        }
        isSendingRef.current = true;
        setIsSending(true);
        ownsSendingState = true;
        setIsPreparingSend(true);
        ownsPreparingSend = true;
        pauseAllQueues();

        if (isNewChat) {
          // The first message opens the conversation, and the composer is
          // handed back as soon as it has gone (the view may already show the
          // new conversation); the rest of a split text follows it there.
          let newChatRecipient: string | null = null;
          await sendDirectMessagePartsInOrder({
            sends: messageParts.map((part, index) => async () => {
              const result = (await sendChatDirect(
                {
                  messageText: part.html,
                  ...(reticulumDirectUiEnabled
                    ? { expiryDurationMs: reticulumDirectExpiryDurationMs }
                    : {}),
                  contentKey: contentKeyOf(index),
                },
                newChatRecipient,
                null,
                index === 0
              )) as { recipient?: string } | undefined;
              if (index > 0) return;
              newChatRecipient =
                result?.recipient || resolvedNewChatTarget?.address || null;
              lastSentFingerprintRef.current = {
                key: sendFingerprint,
                at: Date.now(),
              };
              clearEditorContent();
              closeMobileCompose();
            }),
            // A Reticulum DM is shown in whichever conversation this view has
            // open, so the rest waits once the user has opened another one.
            canContinue: () => {
              const shownPeer = reticulumDirectPeerRef.current;
              return (
                !reticulumDirectEnabled ||
                !shownPeer ||
                shownPeer === newChatRecipient
              );
            },
            // Until the first message has gone the text is still in the
            // composer.
            keepUnsent: (fromIndex) => {
              if (fromIndex === 0 || !myAddress || !newChatRecipient) return;
              returnUnsentDirectMessage(
                { account: myAddress, key: directDraftKey(newChatRecipient) },
                { html: htmlFrom(fromIndex) }
              );
            },
          });
          return;
        }

        const reticulumResources = hasPendingReticulumResources
          ? await buildReticulumDirectResourcePayload()
          : { images: [], attachments: [], files: [] };
        const images = pendingLibraryGif
          ? [toChatImagePointer(pendingLibraryGif)]
          : reticulumResources.images;

        // The first message carries the reply, images and attachments; the
        // rest of a split text follows as plain messages.
        const partPayloads = buildDirectMessagePartPayloads({
          texts: messageParts.map((part) => part.html),
          createSpecialId: () => uid.rnd(),
          editData: onEditMessage?.decryptedData,
          isEdit: Boolean(chatReference),
          repliedTo: onEditMessage ? onEditMessage?.repliedTo : repliedTo,
          images,
          attachments: reticulumResources.attachments,
        });
        const releaseSendingState = () => {
          isSendingRef.current = false;
          setIsSending(false);
        };
        const sendPeer = String(selectedDirect?.address || '').trim();
        const conversation: DirectConversation = {
          account: myAddress,
          key: directDraftKey(sendPeer),
        };
        // What only the first message carries.
        const heldByFirst: UnsentDirectMessage = {
          ...(onEditMessage
            ? { edit: { html: htmlContent, message: onEditMessage } }
            : {}),
          files: reticulumResources.files,
          gif: pendingLibraryGif,
          reply: replyMessage,
        };
        const keepUnsentFrom = (fromIndex: number) => {
          // Sending it again at once is no double tap.
          lastSentFingerprintRef.current = null;
          if (fromIndex > 0) releasePendingReticulumFiles(heldByFirst.files);
          if (!myAddress || !sendPeer) return;
          returnUnsentDirectMessage(conversation, {
            html: htmlFrom(fromIndex),
            unsent: fromIndex === 0 ? heldByFirst : undefined,
          });
        };
        const partSends = partPayloads.map(
          ({ messageText, otherData }, index) => {
            // Reticulum mints a new eventId per publish — guard queue retries.
            let reticulumPublishCompleted = false;
            const sendMessageFunc = async () => {
              try {
                if (reticulumDirectEnabled && reticulumPublishCompleted) {
                  return { success: true, clearQueueOnSuccess: true };
                }
                const result = await sendChatDirect(
                  {
                    chatReference,
                    messageText,
                    otherData,
                    ...(reticulumDirectEnabled && !onEditMessage
                      ? { expiryDurationMs: reticulumDirectExpiryDurationMs }
                      : {}),
                    contentKey: contentKeyOf(index),
                  },
                  selectedDirect?.address,
                  publicKeyOfRecipient,
                  false
                );
                if (reticulumDirectEnabled) {
                  reticulumPublishCompleted = true;
                }
                return result;
              } finally {
                // A legacy send unlocks after its first message's first
                // attempt, as a single message always has: the queue sends
                // the rest, and anything sent next, strictly in order. A
                // Reticulum send unlocks once its whole chain has settled.
                if (!reticulumDirectEnabled && index === 0) {
                  releaseSendingState();
                }
              }
            };

            // Add the function to the queue
            const messageObj = {
              message: {
                timestamp: Date.now(),
                senderName: myName,
                sender: myAddress,
                ...(otherData || {}),
                text: messageText,
              },
              chatReference,
            };
            return { sendMessageFunc, messageObj };
          }
        );
        lastSentFingerprintRef.current = {
          key: sendFingerprint,
          at: Date.now(),
        };
        if (reticulumDirectEnabled) {
          // The DM hook renders each event optimistically, so the composer can
          // be handed back now instead of after the publish round-trip. The
          // parts of a split text publish one after another to keep their
          // order. What did not go out goes back into the composer. Errors
          // are surfaced here because nothing is awaiting this call any more.
          void sendDirectMessagePartsInOrder({
            sends: partSends.map(({ sendMessageFunc }) => sendMessageFunc),
            // The DM hook shows each event in whichever conversation this view
            // has open, so once the user opens another one the rest waits in
            // this conversation's draft instead of turning up over there.
            canContinue: () => reticulumDirectPeerRef.current === sendPeer,
            keepUnsent: keepUnsentFrom,
          })
            .then((allSent) => {
              if (allSent) releasePendingReticulumFiles(heldByFirst.files);
            })
            .catch((error) => {
              // This chat can be closed by now, and open anew.
              const composer = directComposerOn(conversation);
              (composer?.showError ?? showSendError)(error);
            })
            .finally(releaseSendingState);
          ownsSendingState = false;
        } else {
          // Each part is its own CHAT transaction. When the queue gives up on
          // one, the rest is not sent after the gap but kept for resending.
          const queuedSends = guardLegacyDirectMessageParts(
            partSends.map(({ sendMessageFunc }) => sendMessageFunc),
            keepUnsentFrom
          );
          partSends.forEach(({ messageObj }, index) => {
            addToQueue(
              queuedSends[index],
              messageObj,
              'chat-direct',
              selectedDirect?.address
            );
          });
          ownsSendingState = false;
        }
        setTimeout(() => {
          // Scope must match the chatId given to this thread's ChatList so only
          // this thread scrolls down.
          executeEvent('sent-new-message-group', {
            data: { scope: selectedDirect?.address },
          });
        }, 150);
        clearReticulumDirectTypingStopTimer();
        if (reticulumDirectTypingActiveRef.current) {
          void sendReticulumDirectTypingState(false, true);
        }
        if (reticulumDirectPeerRef.current === sendPeer) {
          // Not released yet: a failed send puts them back.
          pendingReticulumFilesRef.current = [];
          setPendingReticulumFiles([]);
          pendingLibraryGifRef.current = null;
          setPendingLibraryGif(null);
          setReplyMessage(null);
          setOnEditMessage(null);
          clearEditorContent();
          closeMobileCompose();
        } else if (myAddress) {
          // Another conversation opened while this was prepared: the composer
          // holds that one's message now, so only what was sent is let go.
          clearChatDraft(myAddress, conversation.key);
          takeUnsentDirectMessage(myAddress, conversation.key);
        }
      }
      // send chat message
    } catch (error) {
      const errorMsg = error?.message || error;
      setInfoSnack({
        type: 'error',
        message:
          errorMsg === 'invalid signature'
            ? t('group:message.error.qortals_required', {
                quantity: MIN_REQUIRED_QORTS,
                postProcess: 'capitalizeFirstChar',
              })
            : errorMsg,
      });
      setOpenSnack(true);
      console.error(error);
    } finally {
      if (ownsSendingState) {
        isSendingRef.current = false;
        setIsSending(false);
      }
      if (ownsPreparingSend) setIsPreparingSend(false);
      resumeAllQueues();
    }
  };

  const onReply = useCallback(
    (message) => {
      setOnEditMessage(null);
      if (onEditMessage) {
        clearEditorContent();
      }
      setReplyMessage(message);
      setIsFocusedParent(true);
      setTimeout(() => {
        editorRef?.current?.chain().focus();
      }, 250);
    },
    [onEditMessage]
  );

  // The edited text lands a beat after the edit starts; a discard in between
  // has to stop it, or it arrives in the emptied composer as a new message.
  const editLoadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onEdit = useCallback((message) => {
    // A message still sealed for its key can't be edited: its text isn't here.
    if (message?.reticulumPayloadPending) return;
    setOnEditMessage(message);
    setReplyMessage(null);
    setIsFocusedParent(true);
    if (editLoadTimerRef.current) clearTimeout(editLoadTimerRef.current);
    editLoadTimerRef.current = setTimeout(() => {
      editLoadTimerRef.current = null;
      editorRef.current
        ?.chain()
        .focus()
        .setContent(normalizeEditContent(message?.text))
        .run();
    }, 250);
  }, []);

  // Desktop floats the notices over the band's top edge. The phone band clips
  // what sticks out of it, so there they sit in the page flow above it. The
  // floating landscape card (never on GO) has no flow above it to sit in.
  const composerNoticesInFlow = isMobile && !composerFabMode;
  // The notice says it right above the card, so the card does not repeat it.
  // It takes the expiry notice's place: with the keyboard up there is no room
  // for both, and the expiry notice would push it out of view.
  const messageSizeInNotices =
    reticulumDirectUiEnabled &&
    composerNoticesInFlow &&
    messageOverLimit &&
    messageSplitParts !== 1;
  const messageSizeLimitLip = reticulumDirectUiEnabled && (
    <MessageSizeLimitLip
      floating={!composerNoticesInFlow}
      maximum={directMessageBudget}
      shakeKey={messageSizeLimitShakeKey}
      size={messageSize}
      splitParts={messageSplitParts}
      splitError={messageSplitError}
    />
  );
  const composerNotices = reticulumDirectUiEnabled && (
    <>
      {showDmExpiryNotice && !messageSizeInNotices && (
        <Box
          role="status"
          sx={{
            alignItems: 'center',
            backgroundColor: alpha(theme.palette.info.main, 0.12),
            border: `1px solid ${alpha(theme.palette.info.main, 0.42)}`,
            borderRadius: '8px',
            color: theme.palette.info.main,
            display: 'flex',
            gap: '10px',
            minHeight: 38,
            padding: '7px 8px 7px 12px',
            ...(!composerNoticesInFlow && {
              borderRadius: '8px 8px 0 0',
              bottom: '100%',
              left: '12px',
              position: 'absolute',
              right: '12px',
              zIndex: 4,
            }),
          }}
        >
          <Typography sx={{ color: 'inherit', flex: 1, fontSize: 12.5 }}>
            <Trans
              i18nKey="group:dm.expiry_notice_full"
              components={{ strong: <strong /> }}
            />
          </Typography>
          <ComposerDismissButton
            desktopIcon={<ExitIcon />}
            inheritColor
            keepFocus={preventComposerBlur}
            label={t('group:dm.dismiss_expiry_notice')}
            onClick={dismissDmExpiryNotice}
          />
        </Box>
      )}
      {/* The full-screen composer covers this and shows it itself. */}
      {!(messageSizeInNotices && composerAttachmentSlot) && messageSizeLimitLip}
    </>
  );

  return (
    <Box
      ref={chatRootRef}
      className={
        reticulumDirectUiEnabled
          ? reticulumChatTextScaleClassName(reticulumChatTextScale)
          : undefined
      }
      style={{
        background: theme.palette.background.default,
        boxSizing: 'border-box',
        display: 'flex',
        flex: 1,
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
        padding: reticulumDirectUiEnabled ? 0 : '10px',
        position: 'relative',
        width: '100%',
      }}
    >
      {/* Header: back, the partner and the friend / call actions */}
      {(reticulumDirectUiEnabled || !(isMobile && isFocusedParent)) && (
        <DirectChatHeader
          isMobile={isMobile}
          reticulumDirectUiEnabled={reticulumDirectUiEnabled}
          isNewChat={isNewChat}
          isSelfDirect={isSelfDirect}
          partner={selectedDirect}
          onClose={close}
          peerOnline={peerOnline}
          peerHidden={peerBlocked || Boolean(reticulumPeerSilence?.active)}
          unhideBusy={reticulumSilenceBusy}
          onUnhide={() =>
            void (peerBlocked ? unblockPeer() : unsilenceReticulumDirectPeer())
          }
          unblockLabel={peerBlocked ? unblockLabel : undefined}
          isFriend={Boolean(
            selectedDirect?.address &&
            dmFriendsByAddress[selectedDirect.address]
          )}
          friendActionBusy={friendActionBusy}
          onToggleFriend={() => {
            if (!selectedDirect?.address) return;
            handleToggleDmFriend(
              selectedDirect.address,
              selectedDirect.name,
              Boolean(dmFriendsByAddress[selectedDirect.address])
            );
          }}
          call={{
            enabled: reticulumEnabled,
            peerCallable,
            connected: callMatchesThisDirect && callState === 'connected',
            ringing: callMatchesThisDirect && callState === 'calling',
            blockedByFriend: directVoiceBlockedByFriend,
            blockedByP2p: directVoiceBlockedByP2p,
            p2pBlockedTooltip: p2pHealthBadTooltip,
            onStart: handleStartDirectVoiceCall,
            onHangUp: hangUp,
          }}
          onOpenFiles={filesPlace ? openFilesList : undefined}
          // As Hub's DM header: while the next message here is sealed.
          encrypted={
            reticulumDirectUiEnabled && reticulumDirectE2e?.sealsNext === true
          }
        />
      )}

      {isNewChat && (
        <>
          <ClickAwayListener onClickAway={() => setSuggestionsOpen(false)}>
            <Box
              ref={nameSearchInputRef}
              sx={{
                flexShrink: 0,
                padding: '20px 16px 16px',
                position: 'relative',
                width: '100%',
              }}
            >
              <TextField
                fullWidth
                variant="outlined"
                placeholder={t('auth:message.generic.name_address', {
                  postProcess: 'capitalizeFirstChar',
                })}
                value={directToValue}
                onChange={(e) => {
                  setDirectToValue(e.target.value);
                  setSuggestionsOpen(true);
                }}
                onFocus={() => setSuggestionsOpen(true)}
                onKeyDown={(e) => {
                  if (
                    e.key === 'Enter' &&
                    directToValue.trim() &&
                    validateAddress(directToValue.trim())
                  ) {
                    e.preventDefault();
                    handleSelectNameOrAddress(directToValue.trim());
                    setSuggestionsOpen(false);
                  }
                }}
                autoFocus
                slotProps={{
                  htmlInput: {
                    'aria-label': t('auth:message.generic.name_address', {
                      postProcess: 'capitalizeFirstChar',
                    }),
                  },
                }}
                InputProps={{
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchRoundedIcon
                        sx={{
                          color: theme.palette.text.secondary,
                          fontSize: '22px',
                        }}
                      />
                    </InputAdornment>
                  ),
                  endAdornment:
                    (resolvedNewChatTarget &&
                      resolvedNewChatTarget.address !== myAddress) ||
                    nameSearchLoading ? (
                      <InputAdornment
                        position="end"
                        sx={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 0.5,
                          // Room for the phone-sized friend button.
                          maxHeight: isMobile ? 44 : 40,
                        }}
                      >
                        {resolvedNewChatTarget &&
                          resolvedNewChatTarget.address !== myAddress && (
                            <Tooltip
                              title={
                                dmFriendsByAddress[
                                  resolvedNewChatTarget.address
                                ]
                                  ? t('core:dm_friends.remove_friend', {
                                      postProcess: 'capitalizeFirstChar',
                                    })
                                  : t('core:dm_friends.add_friend', {
                                      postProcess: 'capitalizeFirstChar',
                                    })
                              }
                            >
                              <span>
                                <IconButton
                                  aria-label={
                                    dmFriendsByAddress[
                                      resolvedNewChatTarget.address
                                    ]
                                      ? t('core:dm_friends.remove_friend', {
                                          postProcess: 'capitalizeFirstChar',
                                        })
                                      : t('core:dm_friends.add_friend', {
                                          postProcess: 'capitalizeFirstChar',
                                        })
                                  }
                                  size="small"
                                  tabIndex={-1}
                                  disabled={friendActionBusy}
                                  onClick={() =>
                                    handleToggleDmFriend(
                                      resolvedNewChatTarget.address,
                                      resolvedNewChatTarget.name,
                                      Boolean(
                                        dmFriendsByAddress[
                                          resolvedNewChatTarget.address
                                        ]
                                      )
                                    )
                                  }
                                  sx={{
                                    color: 'text.secondary',
                                    // A finger-sized target on phones.
                                    ...(isMobile && { height: 44, width: 44 }),
                                  }}
                                >
                                  {dmFriendsByAddress[
                                    resolvedNewChatTarget.address
                                  ] ? (
                                    <PersonRemoveRoundedIcon
                                      sx={{ fontSize: 22 }}
                                    />
                                  ) : (
                                    <PersonAddRoundedIcon
                                      sx={{ fontSize: 22 }}
                                    />
                                  )}
                                </IconButton>
                              </span>
                            </Tooltip>
                          )}
                        {nameSearchLoading ? (
                          <CircularProgress size={20} />
                        ) : null}
                      </InputAdornment>
                    ) : null,
                  sx: {
                    backgroundColor: theme.palette.background.paper,
                    borderRadius: '14px',
                    fontFamily: 'Inter',
                    fontSize: '15px',
                    transition: 'box-shadow 0.2s ease, border-color 0.2s ease',
                    '& fieldset': {
                      borderColor: theme.palette.divider,
                      borderRadius: '14px',
                      transition: 'border-color 0.2s ease',
                    },
                    '&:hover fieldset': {
                      borderColor: theme.palette.text.secondary,
                    },
                    '&.Mui-focused fieldset': {
                      borderWidth: '2px',
                      borderColor: theme.palette.primary.main,
                      boxShadow: `0 0 0 3px ${theme.palette.mode === 'dark' ? 'rgba(25, 118, 210, 0.2)' : 'rgba(25, 118, 210, 0.12)'}`,
                    },
                  },
                }}
              />
              {suggestionsOpen &&
                (nameOptions.length > 0 || nameSearchLoading) && (
                  <Paper
                    elevation={8}
                    sx={{
                      position: 'absolute',
                      left: 16,
                      right: 16,
                      top: '100%',
                      marginTop: 8,
                      maxHeight: 300,
                      overflow: 'hidden',
                      overflowY: 'auto',
                      zIndex: 1400,
                      borderRadius: '14px',
                      border: `1px solid ${theme.palette.divider}`,
                      boxShadow:
                        theme.palette.mode === 'dark'
                          ? '0 8px 32px rgba(0,0,0,0.4)'
                          : '0 8px 32px rgba(0,0,0,0.12)',
                      '&::-webkit-scrollbar': { width: 8 },
                      '&::-webkit-scrollbar-thumb': {
                        backgroundColor: theme.palette.divider,
                        borderRadius: 4,
                      },
                    }}
                  >
                    {nameSearchLoading && nameOptions.length === 0 ? (
                      <Box
                        sx={{
                          py: 3,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 1.5,
                        }}
                      >
                        <CircularProgress size={22} />
                        <Typography variant="body2" color="text.secondary">
                          {t('core:loading.generic', {
                            postProcess: 'capitalizeFirstChar',
                          })}
                        </Typography>
                      </Box>
                    ) : (
                      <List disablePadding sx={{ py: 0.5 }}>
                        {nameOptions.map((opt) => {
                          const label =
                            typeof opt === 'string' ? opt : opt.name;
                          const hasUnsafeName =
                            typeof opt !== 'string' &&
                            hasInvisibleCharacters(opt.name);
                          const key =
                            typeof opt === 'string' ? opt : opt.address;
                          const initial = (label || '?')
                            .charAt(0)
                            .toUpperCase();
                          const optName =
                            typeof opt === 'string' ? opt : opt.name;
                          return (
                            <ListItem key={key} disablePadding sx={{ px: 1 }}>
                              <ListItemButton
                                onClick={() => {
                                  void handleSelectNameOrAddress(opt);
                                  setSuggestionsOpen(false);
                                }}
                                sx={{
                                  borderRadius: '10px',
                                  py: 1.25,
                                  px: 1.5,
                                  mx: 0.5,
                                  transition: 'background-color 0.15s ease',
                                  '&:hover': {
                                    backgroundColor: theme.palette.action.hover,
                                  },
                                }}
                              >
                                <QdnNameAvatar
                                  avatarName={optName}
                                  alt={label}
                                  sx={{
                                    width: 36,
                                    height: 36,
                                    mr: 1.5,
                                    fontSize: '1rem',
                                    fontWeight: 600,
                                    bgcolor: theme.palette.primary.main,
                                    color: theme.palette.primary.contrastText,
                                  }}
                                >
                                  {initial}
                                </QdnNameAvatar>
                                <ListItemText
                                  primary={label}
                                  primaryTypographyProps={{
                                    sx: {
                                      fontWeight: 500,
                                      fontSize: '0.9375rem',
                                      ...(hasUnsafeName
                                        ? {
                                            textDecorationLine: 'line-through',
                                            textDecorationThickness: '2px',
                                            textDecorationColor:
                                              theme.palette.error.main,
                                          }
                                        : {}),
                                    },
                                  }}
                                />
                              </ListItemButton>
                            </ListItem>
                          );
                        })}
                      </List>
                    )}
                  </Paper>
                )}
            </Box>
          </ClickAwayListener>
          <Box sx={{ padding: '0 16px 20px', width: '100%' }}>
            <Typography
              sx={{
                color: theme.palette.text.secondary,
                fontSize: '13px',
                lineHeight: 1.4,
                paddingLeft: '4px',
              }}
            >
              {t('auth:message.generic.insert_name_address', {
                postProcess: 'capitalizeFirstChar',
              })}
            </Typography>
          </Box>
        </>
      )}

      <Box
        sx={{
          display: 'flex',
          flex: 1,
          flexDirection: 'column',
          minHeight: 0,
          overflow: 'hidden',
          position: 'relative',
          width: '100%',
        }}
      >
        <ChatList
          key={
            reticulumDirectUiEnabled
              ? `reticulum-direct:${selectedDirect?.address || ''}`
              : 'legacy-direct-chat'
          }
          chatReferences={
            reticulumDirectUiEnabled
              ? reticulumDirectChatReferences
              : chatReferences
          }
          handleReaction={handleReaction}
          onEdit={onEdit}
          onDelete={
            reticulumDirectUiEnabled ? handleReticulumDirectDelete : undefined
          }
          onReply={onReply}
          chatId={selectedDirect?.address}
          initialMessages={
            reticulumDirectUiEnabled
              ? reticulumDirectMessagesWithCalls
              : messages
          }
          hasOlderMessages={
            reticulumDirectUiEnabled
              ? reticulumDirectOlderBefore !== null
              : undefined
          }
          onLoadOlder={
            reticulumDirectUiEnabled
              ? loadOlderReticulumDirectMessages
              : undefined
          }
          myAddress={myAddress}
          tempMessages={tempMessages}
          tempChatReferences={tempChatReferences}
          onAcceptQchatFileTransfer={handleAcceptQchatFileTransfer}
          qchatFileTransferStates={qchatFileTransferStates}
          qchatCompletedTransfers={qchatCompletedTransfers}
          reticulumChatEnabled={reticulumDirectUiEnabled}
          reticulumInitialHistoryReady={
            reticulumDirectInitialHistoryReady &&
            reticulumDirectCallHistoryReady
          }
          scrollToMessageId={
            reticulumDirectUiEnabled
              ? activeMessageScrollTarget?.eventId
              : undefined
          }
          scrollToMessageNonce={activeMessageScrollTarget?.nonce}
        />
      </Box>
      {reticulumDirectUiEnabled && reticulumDirectTypingUsers.size > 0 && (
        <Typography
          variant="caption"
          sx={{
            color: 'text.secondary',
            flexShrink: 0,
            fontSize: qchatMetaTextSize(12),
            fontStyle: 'italic',
            lineHeight: 1.5,
            overflow: 'hidden',
            px: 2.25,
            py: '4px',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {`${selectedDirect?.name || selectedDirect?.address} is typing...`}
        </Typography>
      )}

      <Dialog
        open={!reticulumDirectUiEnabled && !!pendingQchatFileOffer}
        onClose={() => setPendingQchatFileOffer(null)}
        maxWidth="xs"
        fullWidth
        PaperProps={{
          sx: {
            backgroundImage: 'none',
            border: `1px solid ${theme.palette.divider}`,
            borderRadius: '8px',
            boxShadow:
              theme.palette.mode === 'dark'
                ? '0 18px 48px rgba(0,0,0,0.48)'
                : '0 18px 48px rgba(15,23,42,0.18)',
            overflow: 'hidden',
          },
        }}
      >
        <DialogTitle
          sx={{
            alignItems: 'center',
            display: 'flex',
            gap: 1.25,
            px: 3,
            py: 2,
          }}
        >
          <Box
            sx={{
              alignItems: 'center',
              border: '1px solid',
              borderColor: theme.palette.divider,
              borderRadius: '8px',
              color: theme.palette.primary.main,
              display: 'flex',
              height: 36,
              justifyContent: 'center',
              width: 36,
            }}
          >
            <ReticulumFileTransferIcon sx={{ fontSize: 22 }} />
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography
              sx={{ fontSize: 16, fontWeight: 700, lineHeight: 1.25 }}
            >
              Send file
            </Typography>
            <Typography
              sx={{ color: theme.palette.text.secondary, fontSize: 12 }}
            >
              Reticulum direct transfer offer
            </Typography>
          </Box>
        </DialogTitle>
        <DialogContent
          dividers
          sx={{
            borderColor: theme.palette.divider,
            px: 3,
            py: 2.25,
          }}
        >
          <Box sx={{ display: 'grid', gap: 2 }}>
            <Box
              sx={{
                border: '1px solid',
                borderColor: theme.palette.divider,
                borderRadius: '8px',
                display: 'grid',
                gap: 0.5,
                p: 1.5,
              }}
            >
              <Typography
                sx={{
                  fontSize: 13,
                  fontWeight: 700,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
                title={
                  pendingQchatFileOffer?.name || t('group:dm.selected_file')
                }
              >
                {pendingQchatFileOffer?.name || t('group:dm.selected_file')}
              </Typography>
              <Typography
                sx={{ color: theme.palette.text.secondary, fontSize: 12 }}
              >
                {formatQchatFileSize(pendingQchatFileOffer?.size)}
              </Typography>
            </Box>
            <TextField
              label={t('group:dm.expires_in_hours')}
              type="number"
              value={qchatFileExpiryHours}
              onChange={(event) =>
                setQchatFileExpiryHours(Number(event.target.value))
              }
              inputProps={{ min: 0.05, max: 168, step: 0.25 }}
              InputProps={{
                endAdornment: (
                  <InputAdornment position="end">
                    <Typography
                      sx={{ color: theme.palette.text.secondary, fontSize: 12 }}
                    >
                      hours
                    </Typography>
                  </InputAdornment>
                ),
              }}
              size="small"
              fullWidth
              sx={{
                '& .MuiOutlinedInput-root': {
                  borderRadius: '8px',
                },
              }}
            />
          </Box>
        </DialogContent>
        <DialogActions sx={{ gap: 1, px: 3, py: 2 }}>
          <Button
            onClick={() => setPendingQchatFileOffer(null)}
            sx={{ borderRadius: '8px', px: 2, textTransform: 'none' }}
          >
            Cancel
          </Button>
          <Button
            variant="contained"
            onClick={handleConfirmQchatFileOffer}
            disabled={isSending}
            sx={{ borderRadius: '8px', px: 2.25, textTransform: 'none' }}
          >
            Send offer
          </Button>
        </DialogActions>
      </Dialog>

      {composerNoticesInFlow && composerNotices && (
        <ComposerNotices>{composerNotices}</ComposerNotices>
      )}
      <Box
        sx={{
          alignItems:
            reticulumDirectUiEnabled && isMobile
              ? 'stretch'
              : reticulumDirectUiEnabled
                ? 'center'
                : isMobile
                  ? 'stretch'
                  : 'flex-end',
          backgroundColor:
            reticulumDirectUiEnabled && isMobile
              ? 'transparent'
              : reticulumDirectUiEnabled
                ? alpha(theme.palette.background.paper, 0.72)
                : theme.palette.background.default,
          // Phones get the rounded bubble instead (see below), so the band
          // itself stays an invisible strip.
          border:
            reticulumDirectUiEnabled && isMobile
              ? 'none'
              : `1px solid ${theme.palette.divider}`,
          borderRadius: reticulumDirectUiEnabled ? 0 : '8px',
          borderBottom: reticulumDirectUiEnabled ? 'none' : undefined,
          borderLeft: reticulumDirectUiEnabled ? 'none' : undefined,
          borderRight: reticulumDirectUiEnabled ? 'none' : undefined,
          // Phones keep the composer in normal flow; the desktop "focused"
          // treatment pins it to the viewport, which on mobile turned into a
          // floating band covering the whole conversation.
          bottom:
            reticulumDirectUiEnabled && isFocusedParent && !isMobile
              ? '0px'
              : 'unset',
          boxSizing: 'border-box',
          display: 'flex',
          // The new DM composer is a single compact row on every width, like
          // the group composer; only the legacy one stacks on phones.
          flexDirection:
            reticulumDirectUiEnabled || !isMobile ? 'row' : 'column',
          flexShrink: 0,
          gap: isMobile ? '8px' : reticulumDirectUiEnabled ? '8px' : '12px',
          // Attachments and the formatting tray stack above the typing area
          // inside this card, and a flat cap spent on them left the text a
          // sliver. It grows for them instead, up to half the screen, and the
          // composer measures what is left for itself.
          maxHeight:
            reticulumDirectUiEnabled && isMobile
              ? 'min(50vh, 320px)'
              : isFocusedParent && isMobile
                ? 'min(40vh, 280px)'
                : undefined,
          minHeight: reticulumDirectUiEnabled
            ? isMobile
              ? 0
              : '58px'
            : isMobile
              ? 0
              : '150px',
          overflow: reticulumDirectUiEnabled
            ? isMobile
              ? 'hidden'
              : 'visible'
            : 'hidden',
          padding: reticulumDirectUiEnabled
            ? isMobile
              ? '6px 8px'
              : '8px 12px'
            : isMobile
              ? '10px'
              : '16px 20px 20px',
          // On phones, above the floating tab buttons while they are shown.
          paddingBottom: reticulumDirectUiEnabled
            ? isMobile
              ? withTabBarSpace(6, `max(6px, ${COMPOSER_SAFE_BOTTOM})`)
              : 'max(8px, var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)))'
            : isMobile
              ? withTabBarSpace(10, `max(10px, ${COMPOSER_SAFE_BOTTOM})`)
              : undefined,
          position:
            reticulumDirectUiEnabled && isFocusedParent && !isMobile
              ? 'fixed'
              : 'relative',
          top:
            reticulumDirectUiEnabled && isFocusedParent && !isMobile
              ? '0px'
              : 'unset',
          width: '100%',
          // In landscape float the composer as a compact card at the
          // bottom-right so the message list fills the area behind it.
          ...(composerFabMode
            ? {
                position: 'absolute',
                right: 8,
                bottom: 8,
                left: 'auto',
                width: 'min(480px, calc(100% - 16px))',
                maxWidth: 480,
                zIndex: 6,
                boxShadow:
                  theme.palette.mode === 'dark'
                    ? '0 10px 28px rgba(0,0,0,0.55)'
                    : '0 10px 28px rgba(15,20,30,0.22)',
                transformOrigin: 'bottom right',
                transition:
                  'transform 260ms cubic-bezier(0.2, 0, 0, 1), opacity 200ms ease',
                transform: composerOpenLandscape
                  ? 'translateY(0) scale(1)'
                  : 'translateY(12px) scale(0.3)',
                opacity: composerOpenLandscape ? 1 : 0,
                pointerEvents: composerOpenLandscape ? 'auto' : 'none',
              }
            : {}),
        }}
      >
        {!composerNoticesInFlow && composerNotices}
        <Box
          sx={{
            display: 'flex',
            flex: 1,
            flexDirection: 'column',
            justifyContent:
              reticulumDirectUiEnabled && isMobile
                ? 'flex-start'
                : reticulumDirectUiEnabled
                  ? 'center'
                  : 'flex-end',
            minHeight: 0,
            minWidth: 0,
            overflow: reticulumDirectUiEnabled ? 'hidden' : 'auto',
            // The composer reads as one rounded card on phones, with the reply
            // strip and attachments living inside it.
            ...(reticulumDirectUiEnabled &&
              isMobile && {
                backgroundColor: alpha(theme.palette.text.primary, 0.06),
                border: `1px solid ${theme.palette.divider}`,
                borderRadius: '22px',
                gap: '2px',
                overflow: 'hidden',
                padding: '3px 5px',
              }),
          }}
        >
          {replyMessage && (
            <ComposerReplyPreview
              message={replyMessage}
              onCancel={() => {
                setReplyMessage(null);
                setOnEditMessage(null);
              }}
              rounded={reticulumDirectUiEnabled && isMobile}
            />
          )}
          {onEditMessage && (
            <ComposerEditBanner
              desktopIcon={<ExitIcon />}
              desktopPreview={
                <ReplyPreview
                  isEdit
                  message={onEditMessage}
                  reticulumOnlyContent={reticulumDirectUiEnabled}
                />
              }
              onCancel={() => {
                setReplyMessage(null);
                setOnEditMessage(null);
                clearEditorContent();
              }}
            />
          )}

          <Box
            className={isMobile ? 'mobile-chat-compose-row' : undefined}
            sx={{
              alignItems: 'center',
              display: 'flex',
              gap: '6px',
              width: '100%',
            }}
          >
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <ErrorBoundary
                fallback={
                  <Typography sx={{ fontSize: 13, px: 1, py: 0.5 }}>
                    {t('group:chat_group.composer_load_failed')}
                  </Typography>
                }
              >
                <Tiptap
                  isFocusedParent={isFocusedParent}
                  isReply={Boolean(replyMessage || onEditMessage)}
                  setEditorRef={setEditorRef}
                  onEnter={sendMessage}
                  isChat
                  setIsFocusedParent={setIsFocusedParent}
                  insertFiles={insertFiles}
                  insertGif={insertLibraryGif}
                  compactChat={reticulumDirectUiEnabled}
                  collapseFormattingTraySignal={formattingTrayResetKey}
                  fullscreenNotice={messageSizeInNotices && messageSizeLimitLip}
                  placeholder={
                    reticulumDirectUiEnabled
                      ? t('group:dm.send_placeholder')
                      : undefined
                  }
                  compactActions={
                    isMobile && reticulumDirectUiEnabled
                      ? () => (
                          <>
                            <ComposerDiscardButton
                              disabled={isPreparingSend}
                              idle={!directComposerHasContent}
                              onDiscard={discardComposer}
                            />
                            {/* Kept mounted while the composer is empty so the
                              rail CSS can fade it in and out; unmounting it
                              would make it pop. */}
                            <IconButton
                              aria-label={t('core:action.send', {
                                postProcess: 'capitalizeFirstChar',
                              })}
                              className="compact-composer-send"
                              data-idle={
                                directComposerHasContent ? undefined : ''
                              }
                              disabled={isSending || messageSendBlocked}
                              onClick={() => {
                                if (!directComposerHasContent) return;
                                if (isSending || messageSendBlocked) return;
                                sendMessage();
                              }}
                              size="small"
                              sx={{
                                bgcolor: theme.palette.primary.main,
                                borderRadius: '50%',
                                color: theme.palette.primary.contrastText,
                                flexShrink: 0,
                                height: COMPOSER_SEND_BUTTON_PX,
                                width: COMPOSER_SEND_BUTTON_PX,
                                '&:hover': {
                                  bgcolor: theme.palette.primary.dark,
                                },
                                '&.Mui-disabled': {
                                  bgcolor:
                                    theme.palette.action.disabledBackground,
                                  color: theme.palette.action.disabled,
                                },
                              }}
                            >
                              {isSending ? (
                                <CircularProgress
                                  size={COMPOSER_SEND_ICON_PX - 2}
                                  sx={{ color: 'inherit' }}
                                />
                              ) : (
                                <SendIcon
                                  sx={{ fontSize: COMPOSER_SEND_ICON_PX }}
                                />
                              )}
                            </IconButton>
                          </>
                        )
                      : undefined
                  }
                  mobileTopBarActions={
                    isMobile ? (
                      <Tooltip title={t('group:dm.transfer_file_reticulum')}>
                        <span>
                          <IconButton
                            aria-label={t('group:dm.transfer_file_reticulum')}
                            size="medium"
                            onClick={handleSendQchatFileOffer}
                            disabled={
                              isSending || isNewChat || !selectedDirect?.address
                            }
                            sx={{
                              color: theme.palette.text.secondary,
                              flexShrink: 0,
                              minHeight: 40,
                              minWidth: 40,
                            }}
                          >
                            <ReticulumFileTransferIcon sx={{ fontSize: 22 }} />
                          </IconButton>
                        </span>
                      </Tooltip>
                    ) : null
                  }
                />
              </ErrorBoundary>
              {isCompressingReticulumGif && <ReticulumGifCompressionStatus />}
              {pendingLibraryGif &&
                renderComposerAttachments(
                  <Box
                    sx={{
                      alignItems: 'center',
                      border: `1px solid ${theme.palette.divider}`,
                      borderRadius: '8px',
                      display: 'flex',
                      gap: '10px',
                      maxWidth: '100%',
                      padding: '8px 10px',
                      width: 'fit-content',
                    }}
                  >
                    <GifImage
                      eager
                      fill
                      fit="cover"
                      gif={pendingLibraryGif}
                      spinnerSize={14}
                      sx={{
                        borderRadius: '6px',
                        flexShrink: 0,
                        height: 38,
                        width: 38,
                      }}
                    />
                    <Typography sx={{ fontSize: 13, fontWeight: 600 }}>
                      GIF
                    </Typography>
                    <ComposerDismissButton
                      // No taller than the 38px thumbnail or the two lines
                      // of text beside it, so the chip keeps its height.
                      bleed={2}
                      desktopIcon={<ExitIcon />}
                      keepFocus={preventComposerBlur}
                      label={t('group:chat_group.remove_gif')}
                      onClick={() => setPendingLibraryGif(null)}
                    />
                  </Box>
                )}
              {pendingReticulumFiles.length > 0 &&
                renderComposerAttachments(
                  <Box
                    sx={{
                      alignItems: 'center',
                      border: `1px solid ${theme.palette.divider}`,
                      borderRadius: '8px',
                      display: 'flex',
                      gap: '10px',
                      maxWidth: '100%',
                      padding: '8px 10px',
                      width: 'fit-content',
                    }}
                  >
                    {pendingReticulumFiles[0].previewUrl ? (
                      <Box
                        component="img"
                        src={pendingReticulumFiles[0].previewUrl}
                        sx={{
                          borderRadius: '6px',
                          height: 38,
                          objectFit: 'cover',
                          width: 38,
                        }}
                      />
                    ) : (
                      <ReticulumFileTransferIcon sx={{ fontSize: 26 }} />
                    )}
                    <Box sx={{ minWidth: 0 }}>
                      <Typography
                        sx={{
                          fontSize: 13,
                          fontWeight: 600,
                          maxWidth: 260,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {pendingReticulumFiles[0].fileName}
                      </Typography>
                      <Typography
                        sx={{ color: 'text.secondary', fontSize: 12 }}
                      >
                        {formatQchatFileSize(
                          pendingReticulumFiles[0].sizeBytes
                        )}
                      </Typography>
                    </Box>
                    <ComposerDismissButton
                      bleed={2}
                      desktopIcon={<ExitIcon />}
                      keepFocus={preventComposerBlur}
                      label={t('group:chat_group.remove_file')}
                      onClick={() => {
                        clearPendingReticulumFiles();
                        restoreComposerTyping(editorRef.current);
                      }}
                    />
                  </Box>
                )}{' '}
              {!reticulumDirectUiEnabled &&
                isMobile &&
                (!isFocusedParent || composerCompact) && (
                  <Tooltip title={t('group:dm.transfer_file_reticulum')}>
                    <span>
                      <IconButton
                        aria-label={t('group:dm.transfer_file_reticulum')}
                        onClick={handleSendQchatFileOffer}
                        disabled={
                          isSending || isNewChat || !selectedDirect?.address
                        }
                        sx={{
                          border: `1px solid ${theme.palette.divider}`,
                          flexShrink: 0,
                          height: 44,
                          width: 44,
                        }}
                      >
                        <ReticulumFileTransferIcon sx={{ fontSize: 22 }} />
                      </IconButton>
                    </span>
                  </Tooltip>
                )}
              {!reticulumDirectUiEnabled && isMobile && isFocusedParent && (
                <>
                  <IconButton
                    aria-label={t('core:action.close', {
                      postProcess: 'capitalizeFirstChar',
                    })}
                    disabled={isSending}
                    onClick={() => {
                      // Discard whatever was typed when dismissing the composer.
                      setOnEditMessage(null);
                      clearEditorContent();
                      if (composerFabMode) {
                        closeLandscapeComposer();
                        return;
                      }
                      setIsFocusedParent(false);
                      editorRef.current?.commands.blur();
                    }}
                    sx={{
                      border: `1px solid ${theme.palette.divider}`,
                      flexShrink: 0,
                      height: 44,
                      width: 44,
                    }}
                  >
                    <CloseRoundedIcon sx={{ fontSize: 22 }} />
                  </IconButton>
                  <IconButton
                    aria-label={t('core:action.send', {
                      postProcess: 'capitalizeFirstChar',
                    })}
                    disabled={isSending || messageSendBlocked}
                    onClick={() => {
                      if (isSending || messageSendBlocked) return;
                      sendMessage();
                    }}
                    sx={{
                      bgcolor: theme.palette.primary.main,
                      color: theme.palette.primary.contrastText,
                      flexShrink: 0,
                      height: 44,
                      width: 44,
                      '&:hover': {
                        bgcolor: theme.palette.primary.dark,
                      },
                      '&.Mui-disabled': {
                        bgcolor: theme.palette.action.disabledBackground,
                        color: theme.palette.action.disabled,
                      },
                    }}
                  >
                    {isSending ? (
                      <CircularProgress size={20} sx={{ color: 'inherit' }} />
                    ) : (
                      <SendIcon sx={{ fontSize: 22 }} />
                    )}
                  </IconButton>
                </>
              )}
              {messageSizeTextShown && !messageSizeInNotices && (
                <Box
                  sx={{
                    display: 'flex',
                    justifyContent: 'flex-start',
                    position: 'relative',
                    width: '100%',
                  }}
                >
                  <Typography
                    sx={{
                      fontSize: '12px',
                      color: messageSplitError
                        ? theme.palette.other.danger
                        : messageSplitParts > 1
                          ? theme.palette.primary.main
                          : messageOverLimit
                            ? theme.palette.other.danger
                            : 'unset',
                    }}
                  >
                    {messageSizeText}
                  </Typography>
                </Box>
              )}
            </Box>
          </Box>

          {!isMobile && (
            <Box
              sx={{
                alignItems: 'center',
                display: 'flex',
                flexShrink: 0,
                gap: '8px',
                justifyContent: 'flex-start',
                paddingBottom: reticulumDirectUiEnabled ? 0 : '2px',
              }}
            >
              {!reticulumDirectUiEnabled && (
                <Tooltip title={t('group:dm.transfer_file_reticulum')}>
                  <span>
                    <IconButton
                      aria-label={t('group:dm.transfer_file_reticulum')}
                      onClick={handleSendQchatFileOffer}
                      disabled={
                        isSending || isNewChat || !selectedDirect?.address
                      }
                      sx={{
                        border: '1px solid',
                        borderColor: theme.palette.divider,
                        borderRadius: '8px',
                        height: 44,
                        width: 44,
                      }}
                    >
                      <ReticulumFileTransferIcon sx={{ fontSize: 22 }} />
                    </IconButton>
                  </span>
                </Tooltip>
              )}
              {reticulumDirectUiEnabled && (
                <ReactionPicker
                  compactComposer
                  neutralIcon
                  onGifSelect={insertLibraryGif}
                  onReaction={(emoji) =>
                    editorRef.current
                      ?.chain()
                      .focus()
                      .insertContent(emoji)
                      .run()
                  }
                />
              )}
              <Box
                sx={{
                  alignItems: 'stretch',
                  border: reticulumDirectUiEnabled ? '1px solid' : 'none',
                  borderColor: 'divider',
                  borderRadius: reticulumDirectUiEnabled ? '10px' : 0,
                  display: 'flex',
                  height: reticulumDirectUiEnabled ? 38 : 'auto',
                  overflow: 'hidden',
                  position: 'relative',
                }}
              >
                {reticulumDirectUiEnabled && (
                  <>
                    <ReticulumMessageExpiryButton
                      direct
                      segmented
                      disabled={
                        Boolean(onEditMessage) ||
                        reticulumDirectPending ||
                        reticulumDirectExpiryLoading
                      }
                      disabledReason={
                        onEditMessage
                          ? t('group:dm.expiry_locked_editing')
                          : t('group:dm.expiry_unavailable_loading')
                      }
                      onChange={changeReticulumDirectExpiry}
                      value={reticulumDirectExpiryDurationMs}
                    />
                    <Box
                      aria-hidden
                      sx={{
                        alignSelf: 'center',
                        backgroundColor: 'divider',
                        height: 20,
                        width: '1px',
                      }}
                    />
                  </>
                )}
                <CustomButton
                  onClick={() => {
                    if (
                      isSending ||
                      isCompressingReticulumGif ||
                      isCompressingReticulumImage ||
                      reticulumDirectPending ||
                      reticulumDirectExpiryLoading
                    )
                      return;
                    sendMessage();
                  }}
                  sx={{
                    alignItems: 'center',
                    backgroundColor:
                      isSending ||
                      isCompressingReticulumGif ||
                      isCompressingReticulumImage
                        ? theme.palette.action.disabledBackground
                        : reticulumDirectUiEnabled
                          ? RETICULUM_ACTIVE_BLUE
                          : theme.palette.background.paper,
                    border: reticulumDirectUiEnabled ? 'none' : '1px solid',
                    borderColor: reticulumDirectUiEnabled
                      ? RETICULUM_ACTIVE_BLUE
                      : theme.palette.divider,
                    borderRadius: reticulumDirectUiEnabled ? 0 : '8px',
                    color: reticulumDirectUiEnabled
                      ? theme.palette.common.white
                      : theme.palette.text.primary,
                    cursor:
                      isSending ||
                      isCompressingReticulumGif ||
                      isCompressingReticulumImage ||
                      reticulumDirectPending ||
                      reticulumDirectExpiryLoading
                        ? 'default'
                        : 'pointer',
                    display: 'inline-flex',
                    gap: '6px',
                    fontSize: '14px',
                    fontWeight: 500,
                    justifyContent: 'center',
                    minHeight: reticulumDirectUiEnabled ? '38px' : '44px',
                    minWidth: reticulumDirectUiEnabled ? '74px' : '88px',
                    padding: reticulumDirectUiEnabled
                      ? '8px 14px'
                      : '10px 16px',
                    position: 'relative',
                    transition:
                      'background-color 0.2s ease, border-color 0.2s ease',
                    '&:hover':
                      isSending ||
                      isCompressingReticulumGif ||
                      isCompressingReticulumImage ||
                      reticulumDirectPending ||
                      reticulumDirectExpiryLoading
                        ? {}
                        : {
                            backgroundColor: reticulumDirectUiEnabled
                              ? '#1e40af'
                              : theme.palette.action.hover,
                            borderColor: reticulumDirectUiEnabled
                              ? '#1e40af'
                              : theme.palette.divider,
                          },
                    '& .MuiSvgIcon-root': {
                      color: reticulumDirectUiEnabled
                        ? theme.palette.common.white
                        : 'inherit',
                    },
                  }}
                >
                  {isSending ||
                  isCompressingReticulumGif ||
                  isCompressingReticulumImage ? (
                    <CircularProgress
                      size={18}
                      sx={{
                        color: reticulumDirectUiEnabled
                          ? theme.palette.common.white
                          : theme.palette.text.secondary,
                      }}
                    />
                  ) : (
                    <>
                      <SendIcon sx={{ fontSize: '18px' }} />
                      {t('core:action.send', {
                        postProcess: 'capitalizeFirstChar',
                      })}
                    </>
                  )}
                </CustomButton>
              </Box>
            </Box>
          )}
        </Box>
      </Box>

      {composerFabMode && !composerOpenLandscape && (
        <Tooltip
          title={t('core:composer.write_message', {
            postProcess: 'capitalizeFirstChar',
          })}
        >
          <IconButton
            aria-label={t('core:composer.write_message', {
              postProcess: 'capitalizeFirstChar',
            })}
            onClick={openLandscapeComposer}
            sx={{
              position: 'absolute',
              right: 14,
              bottom: 14,
              zIndex: 6,
              width: 52,
              height: 52,
              backgroundColor: theme.palette.primary.main,
              color: theme.palette.primary.contrastText,
              boxShadow:
                theme.palette.mode === 'dark'
                  ? '0 8px 22px rgba(0,0,0,0.55)'
                  : '0 8px 22px rgba(15,20,30,0.30)',
              '@keyframes composerFabIn': {
                from: { transform: 'scale(0.4)', opacity: 0 },
                to: { transform: 'scale(1)', opacity: 1 },
              },
              animation: 'composerFabIn 220ms cubic-bezier(0.2, 0, 0, 1)',
              '&:hover': {
                backgroundColor: theme.palette.primary.dark,
              },
            }}
          >
            <CreateRoundedIcon sx={{ fontSize: 24 }} />
          </IconButton>
        </Tooltip>
      )}
      <ReticulumLargeImageDialog
        open={Boolean(reticulumImageChoice)}
        onClose={closeReticulumImageChoice}
        fileSize={formatQchatFileSize(reticulumImageChoice?.file.size)}
        loading={isCompressingReticulumImage}
        onCompress={useReticulumCompressedImage}
        onUseAsAttachment={useReticulumImageAsAttachment}
      />

      {filesPlace && filesListOf === filesPeer && (
        <ChatFilesDialog
          key={filesPeer}
          knownNames={directNames}
          myAddress={myAddress}
          onClose={closeFilesList}
          onShowInChat={showListedMessage}
          place={filesPlace}
        />
      )}

      <LoadingSnackbar
        open={!reticulumDirectUiEnabled && isLoading}
        info={{
          message: t('core:loading.chat', {
            postProcess: 'capitalizeFirstChar',
          }),
        }}
      />

      <CustomizedSnackbars
        open={openSnack}
        setOpen={setOpenSnack}
        info={infoSnack}
        setInfo={setInfoSnack}
      />
    </Box>
  );
};
