import {
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useStore, useSetAtom } from 'jotai';
import { useParkedAtomValue } from '../../hooks/useParkedAtomValue';
import { Rnd } from 'react-rnd';
import {
  userInfoAtom,
  balanceAtom,
  blockedAddressesAtom,
  groupQManagerPopupSizeAtom,
  groupsPropertiesAtom,
  reticulumChatTextScaleAtom,
  reticulumLegacyThreadsEnabledAtom,
  notificationSettingsCacheAtom,
  globalNotificationFormAtom,
  type ReticulumChatSummaryAtomEntry,
} from '../../atoms/global';
import {
  getNextMuteExpiry,
  isScopeMuted,
} from '../../utils/qChatNotificationSettings';
import { NotificationSettingsSubmenu } from '../NotificationSettingsSubmenu';
import { MuteSubmenu } from '../MuteSubmenu';
import { useReticulumOpenGroupSummary } from './reticulumOpenGroupSummary';
import {
  decodeBase64ForUIChatMessages,
  objectToBase64,
} from '../../qdn/encryption/group-encryption';
import { ChatList } from './ChatList';
import { useFullscreenComposerAttachmentSlot } from './composerSlots';
import { restoreComposerTyping } from './composerKeyboard';
import { editedItemFields, mergeEditTimes } from './editTimes';
import { AdminSpaceInner } from './AdminSpaceInner';
import { ReticulumAdminChannelKeyNotice } from './ReticulumAdminChannelKeyNotice';
import Tiptap, {
  composerHasSendableText,
  type MentionSuggestionItem,
} from './TipTap';
import ErrorBoundary from '../../common/ErrorBoundary';
import { normalizeExactReticulumMentions } from './reticulumMentionNormalization';
import { shouldBlockChatForLowBalance } from './chatTransportBalance';
import './chat.css';
import { CustomButton } from '../../styles/App-styles';
import CircularProgress from '@mui/material/CircularProgress';
import { LoadingSnackbar } from '../Snackbar/LoadingSnackbar';
import { ReactionPicker } from '../ReactionPicker';
import {
  getBaseApiReact,
  getBaseApiReactSocket,
  QORTAL_APP_CONTEXT,
  pauseAllQueues,
  resumeAllQueues,
} from '../../App';
import { CustomizedSnackbars } from '../Snackbar/Snackbar';
import {
  MAX_SIZE_MESSAGE,
  MAX_SPLIT_MESSAGE_PARTS,
  MIN_REQUIRED_QORTS,
  PUBLIC_NOTIFICATION_CODE_FIRST_SECRET_KEY,
  TIME_DAYS_1_IN_MILLISECONDS,
  TIME_MONTHS_1_IN_MILLISECONDS,
  TIME_MINUTES_2_IN_MILLISECONDS,
  TIME_MINUTES_30_IN_MILLISECONDS,
} from '../../constants/constants';
import type { Schema } from '@tiptap/pm/model';
import {
  chatDocumentToHtml,
  jsonPayloadFits,
  jsonPayloadSize,
  splitChatDocument,
  splitChatDocumentAsync,
  utf8ByteLength,
  type ChatDocNode,
  type SplitChatDocumentError,
} from '../../utils/chat/splitLongMessage';
import { useMessageQueue } from '../../messaging/MessageQueueContext.tsx';
import {
  executeEvent,
  subscribeToEvent,
  unsubscribeFromEvent,
} from '../../utils/events';
import { BACK_PRIORITY, useAndroidBack } from '../../utils/androidBack';
import { coreWebsocketPingMs } from '../../utils/coreWebsocketPing';
import {
  getChatDraft,
  setChatDraft,
  clearChatDraft,
  groupChannelDraftKey,
  groupDraftChannelIds,
  groupDraftKey,
  latestGroupDraftChannel,
} from '../../utils/chatPersistence';
import { useChatDraftKeys } from '../../hooks/useChatDraftKeys';
import { useEffectOnKeyChange } from '../../hooks/useEffectOnKeyChange';
import { useLatestCallback } from '../../hooks/useLatestCallback';
import { useMountOnceOpened } from '../../hooks/useMountOnceOpened';
import { DraftBadge } from './DraftBadge';
import { useCoverMobileTabBar } from '../Mobile/mobileTabBarCover';
import {
  swapParkedAttachments,
  type ComposerAttachments,
} from './composerAttachmentParking';
import {
  hasChatShareFor,
  insertSharedText,
  returnChatShare,
  useChatShareInbox,
  type ChatShareContent,
} from './share/chatShareInbox';
import { useChatShareChannelDelivery } from './share/useChatShareChannelDelivery';
import { showChatShareNotices } from './share/chatShareNotices';
import {
  Avatar,
  Box,
  Button,
  ButtonBase,
  Chip,
  Divider,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  GlobalStyles,
  IconButton,
  InputAdornment,
  ListItemIcon,
  Menu,
  MenuItem,
  Popover,
  Portal,
  TextField,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
  SvgIcon,
  type SxProps,
  type Theme as MuiTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import ShortUniqueId from 'short-unique-id';
import { ReplyPreview } from './MessageItem';
import { ComposerDiscardButton } from './ComposerDiscardButton';
import { ComposerReplyPreview } from './ComposerReplyPreview';
import { ComposerEditBanner } from './ComposerEditBanner';
import {
  COMPOSER_SEND_BUTTON_PX,
  COMPOSER_SEND_ICON_PX,
} from './composerCornerLayout';
import {
  ComposerAttachmentTile,
  ComposerDismissButton,
} from './ComposerDismissButton';
import { ComposerNotices } from './ComposerNotices';
import { AdminsOnlyBadge } from './AdminsOnlyBadge';
import { E2eEncryptedLabel } from './E2eEncryptedLabel';
import { PrivateGroupLock } from './PrivateGroupLock';
import { ExitIcon } from '../../assets/Icons/ExitIcon';
import { RESOURCE_TYPE_NUMBER_GROUP_CHAT_REACTIONS } from '../../constants/constants';
import { getFee, isExtMsg } from '../../background/background.ts';
import { appHeighOffset, appHeighOffsetPx } from '../Desktop/CustomTitleBar';
import AppViewerContainer from '../Apps/AppViewerContainer';
import CloseIcon from '@mui/icons-material/Close';
import throttle from 'lodash/throttle';
import AddIcon from '@mui/icons-material/Add';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import CallIcon from '@mui/icons-material/Call';
import CallEndRoundedIcon from '@mui/icons-material/CallEndRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import { useSelectedGroupAvatar } from './useSelectedGroupAvatar';
import { GroupAvatarAdminDialog } from '../Group/GroupAvatarAdminDialog';
import { mayAdminSetGroupAvatar } from '../Group/groupAvatarName';
import { useReticulumGroupMembers } from './useReticulumGroupMembers';
import {
  useClampedPopupSize,
  useWindowSizeWhileOpen,
} from './qManagerWindowSize';
import EmojiEmotionsRoundedIcon from '@mui/icons-material/EmojiEmotionsRounded';
import ForumRoundedIcon from '@mui/icons-material/ForumRounded';
import ImageIcon from '@mui/icons-material/Image';
import InsertDriveFileRoundedIcon from '@mui/icons-material/InsertDriveFileRounded';
import FolderRoundedIcon from '@mui/icons-material/FolderRounded';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import LockRoundedIcon from '@mui/icons-material/LockRounded';
import PeopleAltRoundedIcon from '@mui/icons-material/PeopleAltRounded';
import MoreVertRoundedIcon from '@mui/icons-material/MoreVertRounded';
import PublicRoundedIcon from '@mui/icons-material/PublicRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import CalendarMonthRoundedIcon from '@mui/icons-material/CalendarMonthRounded';
import SendIcon from '@mui/icons-material/Send';
import CreateRoundedIcon from '@mui/icons-material/CreateRounded';
import SecurityRoundedIcon from '@mui/icons-material/SecurityRounded';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import TagRoundedIcon from '@mui/icons-material/TagRounded';
import VisibilityOffRoundedIcon from '@mui/icons-material/VisibilityOffRounded';
import VisibilityRoundedIcon from '@mui/icons-material/VisibilityRounded';
import { ContextMenu, CustomStyledMenu } from '../ContextMenu';
import { GroupAvatar } from './GroupAvatar';
import { messageHasImage } from '../../utils/chat';
import { toChatImagePointer, type LibraryGif } from './gifs/libraryGifs';
import { GifImage } from './gifs/GifImage';
import { SAFE_AREA_BOTTOM, SAFE_AREA_TOP } from '../../utils/mobileSafeArea';
import { MobilePanelHeader } from '../Mobile/MobilePanelHeader';
import { useTranslation } from 'react-i18next';
import {
  isDisabledTyping,
  useReticulumGroupChat,
} from '../../hooks/useReticulumGroupChat';
import { useReticulumDiscussionReopen } from '../../hooks/useReticulumDiscussionReopen';
import { usePageVisible } from '../../hooks/usePageVisible';
import { ReticulumGifCompressionStatus } from './ReticulumGifCompressionStatus';
import {
  MessageSizeLimitLip,
  type MessageSplitError,
} from './MessageSizeLimitLip';
import {
  RETICULUM_NOTIFICATION_RED,
  ReticulumUnreadCountBadge,
} from '../common/ReticulumUnreadCountBadge';
import { ReticulumModePill } from '../Group/ReticulumModePill';
import { sharePlainList } from '../Group/reticulumSummaryRefresh';
import {
  ReticulumDiscussionDialog,
  type ReticulumDiscussionDraft,
  type ReticulumDiscussionEdit,
  type ReticulumDiscussionFile,
} from './ReticulumDiscussionDialog';
import { readDiscussionEvents } from './reticulumDiscussionActions';
import {
  discussionAnswerScope,
  discussionFirstEventId,
  discussionThreadScope,
} from './reticulumDiscussionRoot';
import { fileToBase64 } from '../../utils/fileReading';
import { getPrimaryNamesForAddresses } from '../Group/groupApi';
import {
  compressReticulumImageFile,
  convertReticulumGifFile,
  isReticulumCompressibleImage,
  isReticulumGifFile,
} from './reticulumImagePreparation';
import { stageReticulumFilePath } from './reticulumFileStaging';
import { stripImageFileMetadata } from '../../utils/imageCompression';
import { ReticulumLargeImageDialog } from './ReticulumLargeImageDialog';
import { ReticulumGroupCalendarDialog } from './ReticulumGroupCalendarDialog';
import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  type DragMoveEvent,
  type DragOverEvent,
  type DraggableAttributes,
  type DraggableSyntheticListeners,
  useDroppable,
} from '@dnd-kit/core';
import {
  createReticulumChannelDragTracker,
  useReticulumChannelDndSensors,
} from './reticulumChannelDragSensors';
import { reticulumChannelSummaryHasUnread } from './reticulumMarkChannelsRead';
import {
  RETICULUM_CATEGORY_CONTENT_GAP_PX,
  RETICULUM_CHANNEL_DRAWER_PHONE_MAX_WIDTH,
  RETICULUM_CHANNEL_DRAWER_PHONE_WIDTH_PX,
  RETICULUM_CHANNEL_LIST_HEADER_PX,
  RETICULUM_HIDDEN_CATEGORY_CONTENT_GAP_PX,
  reticulumCategoryHeaderMetrics,
  reticulumChannelListPadding,
  reticulumChannelRowMetrics,
  reticulumOnboardingChannelAnchor,
  type ReticulumTextScale,
} from './reticulumChannelListLayout';
import {
  qchatMetaTextSize,
  reticulumChatTextScaleClassName,
} from './reticulumChatTextScale';
import { RETICULUM_PHONE_CHAT_HEADER } from './reticulumGroupChatHeaderLayout';
import { HOVER_CAPABLE_MEDIA } from './chatHeaderActionStyles';
import { formatReticulumDurationLabel } from './reticulumDurationLabel';
import { reticulumSearchChipSx } from './reticulumSearchChipSx';
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import EmojiPicker, { EmojiStyle, Theme } from 'emoji-picker-react';
import { ReticulumMessageExpiryButton } from './ReticulumMessageExpiryButton';
import { applyReticulumJoinUnreadBaseline } from './reticulumJoinUnreadBaseline';
import {
  cleanupReticulumSelfWelcomeMarkersOnce,
  RETICULUM_SELF_WELCOME_RECENT_JOIN_MS,
  reticulumSelfWelcomeStorageKey,
} from './reticulumSelfWelcomeStorage';
import { projectReticulumReactionReferences } from '../../utils/reticulumReactionProjection';
import {
  buildReticulumEditReference,
  buildReticulumInitialHistoryState,
  isSameReticulumEditReference,
  reticulumHistoryEnvelopeNeedsRefresh,
  reticulumHistoryItemSpecialId,
  reticulumPayloadStateNeedsRefresh,
} from './reticulumInitialHistory';
import { normalizeReticulumChatHtmlContent } from './reticulumMessageHtml';
import { mergeReticulumPayloadWithVerifiedEnvelope } from '../../utils/reticulumEventEnvelope';
import {
  reticulumGroupPayloadText,
  reticulumPayloadState,
} from '../../utils/reticulumOpenedPayload';
import { mergeChatPayloadUnderTransaction } from '../../utils/chatPayloadMerge';
import {
  isE2eEnvelope,
  parseE2eEnvelope,
} from '../../../electron/src/reticulum-e2e';
import { groupE2eKeyStatesAtom } from '../../atoms/groupE2eKeys';
import { appLockedAtom, isHubLocked } from '../../atoms/presence';
import { qchatE2eGroupSend } from '../../constants/featureFlags';
import { subscribeGroupSendingKeys } from '../../lib/reticulum/e2eGroupKeys';
import {
  decideGroupSend,
  groupEncrypts,
  type GroupSendScope,
} from './groupE2eSendPolicy';
import {
  groupEnvelopeScopeOf,
  groupEventScope,
  isGroupSystemChannel,
} from './groupE2eScope';
import {
  buildGroupEventPayload,
  groupComposerE2eState,
  groupEnvelopeExpiry,
  groupWelcomeMayGo,
  isGroupSendWaitError,
  payloadExpiryDurationMs,
  previewGroupSend,
  resolveGroupSendPlan,
  zeroGroupSendPlan,
  type GroupEventPayloadSource,
} from './groupE2eSend';
import { useGroupKeyUpdateNoticeSender } from './useGroupKeyUpdateNoticeSender';
import {
  adminKeyFileExists,
  groupPublishErrorMessage,
  threadReplyE2eState,
} from './groupE2eUi';
import {
  isAdminsOnlyCategory,
  isAdminsOnlyChannel,
  orderByAudience,
  positionAtEnd,
  positionsByAudience,
} from './groupChannelAudience';
import { qortalLandGroupIsPrivate } from '../QortalLand/useQortalLandGroupSend';
import type { GroupKeyStates } from '../Group/groupE2eKeyLoader';
import { reticulumPostDeliveryItemFields } from './reticulumPostDeliveryState';
import { describeSignerMismatch } from '../../utils/reticulumSignerMismatch';
import { TOUCH_QUERY } from '../../utils/pointerMedia';
import { GO_INTERNAL_APP_INFO } from '../../utils/qappApproval';
import {
  buildReticulumMessageExpiryPayload,
  formatReticulumExpiryDuration,
  loadReticulumMessageExpiryPreference,
  RETICULUM_MESSAGE_EXPIRY_OPTIONS,
  resolveReticulumPreferredMessageExpiryDurationMs,
  saveReticulumMessageExpiryPreference,
} from './reticulumMessageExpiry';
import {
  COMPOSER_SAFE_BOTTOM,
  withTabBarSpace,
} from '../Mobile/mobileBarHeights';
import { SECTION_SWIPE_IGNORE_ATTR } from '../Mobile/sectionSwipe/sectionSwipe';
import { isGoCallUi } from '../Mobile/call/goCallUi';
import { openGoCallScreen, showCallHint } from '../Mobile/call/callHints';
import { isGoLayout } from '../../layout/goLayout';
import { composerFabModeFor } from './landscapeComposer';

type PendingReticulumResourceFile = {
  filePath?: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  isImage: boolean;
  previewUrl?: string;
  base64?: string;
  width?: number;
  height?: number;
  temporaryFilePath?: string;
};

/** Lets go of composer attachments that will not be sent from it. */
const releasePendingReticulumFiles = (
  files: readonly PendingReticulumResourceFile[]
) => {
  files.forEach((file) => {
    if (file.previewUrl) URL.revokeObjectURL(file.previewUrl);
    if (file.temporaryFilePath) {
      void window.reticulumResources?.releaseConvertedMedia?.(
        file.temporaryFilePath
      );
    }
  });
};

type ReticulumGroupChannel = {
  channelId: string;
  groupId: number;
  categoryId?: string;
  name: string;
  description?: string;
  position: number;
  archived: boolean;
  writeMode?: ReticulumGroupChannelWriteMode;
  readMode?: ReticulumGroupChannelReadMode;
  expiryDurationMs?: number;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
};

type ReticulumGroupChannelWriteMode = 'members' | 'admins';
type ReticulumGroupChannelReadMode = 'members' | 'admins';
type ReticulumGroupChannelAccessMode =
  | 'regular'
  | 'admin_write'
  | 'admin_private';

type ReticulumSearchResult = {
  event: {
    eventId: string;
    groupId: number;
    channelId?: string;
    authorAddress?: string;
    authorPrimaryName?: string;
    senderName?: string;
    timestamp?: number;
    eventType?: string;
    encryptedPayload?: string;
    openedPayload?: string;
    payloadState?: string;
  };
  snippet?: string;
  cursor?: ReticulumSearchCursor;
};

type ReticulumSearchCursor = {
  createdAt: number;
  eventId: string;
};

const RETICULUM_SEARCH_CHANNEL_CURRENT = '__current__';
const RETICULUM_SEARCH_CHANNEL_ALL = '__all__';
const RETICULUM_SEARCH_HAS_ANY = 'any';
const RETICULUM_SEARCH_HAS_ATTACHMENT = 'attachment';
const RETICULUM_SEARCH_HAS_LINK = 'link';
const RETICULUM_SEARCH_PAGE_SIZE = 20;
// Byte count from which the composer starts showing the message-size warning.
const MESSAGE_SIZE_WARNING_FROM = 3200;

const RETICULUM_CHANNEL_WRITE_MODE_MEMBERS: ReticulumGroupChannelWriteMode =
  'members';
const RETICULUM_CHANNEL_WRITE_MODE_ADMINS: ReticulumGroupChannelWriteMode =
  'admins';
const RETICULUM_CHANNEL_READ_MODE_MEMBERS: ReticulumGroupChannelReadMode =
  'members';
const RETICULUM_CHANNEL_READ_MODE_ADMINS: ReticulumGroupChannelReadMode =
  'admins';
const RETICULUM_CHANNEL_ACCESS_REGULAR: ReticulumGroupChannelAccessMode =
  'regular';
const RETICULUM_CHANNEL_ACCESS_ADMIN_WRITE: ReticulumGroupChannelAccessMode =
  'admin_write';
const RETICULUM_CHANNEL_ACCESS_ADMIN_PRIVATE: ReticulumGroupChannelAccessMode =
  'admin_private';

function reticulumChannelAccessFromModes(
  writeMode?: ReticulumGroupChannelWriteMode,
  readMode?: ReticulumGroupChannelReadMode
): ReticulumGroupChannelAccessMode {
  if (readMode === RETICULUM_CHANNEL_READ_MODE_ADMINS) {
    return RETICULUM_CHANNEL_ACCESS_ADMIN_PRIVATE;
  }
  if (writeMode === RETICULUM_CHANNEL_WRITE_MODE_ADMINS) {
    return RETICULUM_CHANNEL_ACCESS_ADMIN_WRITE;
  }
  return RETICULUM_CHANNEL_ACCESS_REGULAR;
}

function reticulumChannelModesFromAccess(
  accessMode: ReticulumGroupChannelAccessMode
): {
  writeMode: ReticulumGroupChannelWriteMode;
  readMode: ReticulumGroupChannelReadMode;
} {
  if (accessMode === RETICULUM_CHANNEL_ACCESS_ADMIN_PRIVATE) {
    return {
      writeMode: RETICULUM_CHANNEL_WRITE_MODE_ADMINS,
      readMode: RETICULUM_CHANNEL_READ_MODE_ADMINS,
    };
  }
  if (accessMode === RETICULUM_CHANNEL_ACCESS_ADMIN_WRITE) {
    return {
      writeMode: RETICULUM_CHANNEL_WRITE_MODE_ADMINS,
      readMode: RETICULUM_CHANNEL_READ_MODE_MEMBERS,
    };
  }
  return {
    writeMode: RETICULUM_CHANNEL_WRITE_MODE_MEMBERS,
    readMode: RETICULUM_CHANNEL_READ_MODE_MEMBERS,
  };
}

function cleanReticulumSearchSnippet(snippet?: string): string {
  return (typeof snippet === 'string' ? snippet : '')
    .replace(/<\s*br\s*\/?>/gi, ' ')
    .replace(/<\/\s*(p|div|li|h[1-6]|blockquote)\s*>/gi, ' ')
    .replace(/<(?!\/?mark\b)[^>]+>/gi, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function renderReticulumSearchSnippet(snippet?: string): ReactNode {
  const text = cleanReticulumSearchSnippet(snippet);
  if (!text) return '';
  const parts = text.split(/(<mark>|<\/mark>)/g);
  let highlighted = false;
  return parts
    .filter((part) => part.length > 0)
    .map((part, index) => {
      if (part === '<mark>') {
        highlighted = true;
        return null;
      }
      if (part === '</mark>') {
        highlighted = false;
        return null;
      }
      return highlighted ? (
        <Box
          component="mark"
          key={`${part}-${index}`}
          sx={{
            backgroundColor: (theme) => alpha(theme.palette.warning.main, 0.3),
            borderRadius: '3px',
            color: 'inherit',
            px: '2px',
          }}
        >
          {part}
        </Box>
      ) : (
        <span key={`${part}-${index}`}>{part}</span>
      );
    });
}

function reticulumAttachmentNamesFromRecord(record: unknown): string[] {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return [];
  const attachments = (record as Record<string, unknown>).attachments;
  if (!Array.isArray(attachments)) return [];
  return [
    ...new Set(
      attachments
        .map((attachment) => {
          if (!attachment || typeof attachment !== 'object') return '';
          const item = attachment as Record<string, unknown>;
          return typeof item.fileName === 'string' && item.fileName.trim()
            ? item.fileName.trim()
            : typeof item.name === 'string' && item.name.trim()
              ? item.name.trim()
              : '';
        })
        .filter(Boolean)
    ),
  ];
}

function reticulumAttachmentNamesFromPayload(
  payload?: string | null
): string[] {
  if (!payload) return [];
  try {
    return reticulumAttachmentNamesFromRecord(JSON.parse(payload));
  } catch {
    return [];
  }
}

function localDateStringToTimestamp(dateString: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateString)) return undefined;
  const [year, month, day] = dateString.split('-').map(Number);
  const timestamp = new Date(year, month - 1, day).getTime();
  return Number.isFinite(timestamp) ? timestamp : undefined;
}

type ReticulumGroupCategory = {
  categoryId: string;
  groupId: number;
  name: string;
  position: number;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
};

const DEFAULT_RETICULUM_CHANNEL_ID = 'general';
const QORTAL_LAND_RETICULUM_CHANNEL_ID = 'qortal-land';
const DEFAULT_RETICULUM_CATEGORY_METADATA_ID = 'cat-qchat-default';
const HIDDEN_RETICULUM_DEFAULT_CATEGORY_NAME = 'QCHAT_DEFAULT_CATEGORY_HIDDEN';
const isReticulumSystemChannelId = (channelId: string) =>
  channelId === DEFAULT_RETICULUM_CHANNEL_ID ||
  channelId === QORTAL_LAND_RETICULUM_CHANNEL_ID;
/**
 * The channel a group opens in: the one with the draft typed in last, so an
 * unsent message is found where it was started (General otherwise). A tapped
 * notification or a share waiting for the group picks its channel itself.
 */
export const reticulumChannelToOpen = (
  account: string | null | undefined,
  groupId: string | number | null | undefined,
  notificationChannelId?: string | null
): string => {
  if (groupId == null || groupId === '' || !account || notificationChannelId) {
    return DEFAULT_RETICULUM_CHANNEL_ID;
  }
  if (hasChatShareFor(groupDraftKey(groupId))) {
    return DEFAULT_RETICULUM_CHANNEL_ID;
  }
  return (
    latestGroupDraftChannel(account, groupId) ?? DEFAULT_RETICULUM_CHANNEL_ID
  );
};
/**
 * Every channel-metadata answer is a fresh copy (on phones a worker reply),
 * also when nothing changed, as on each return to Chat. Channels and
 * categories equal to the ones shown keep their objects, and an equal answer
 * keeps the whole list, so the memoized rows and category headers render only
 * when their own channel or category changed.
 */
export const keepEqualReticulumChannels = <T extends { channelId: string }>(
  previous: readonly T[],
  next: T[]
): T[] => sharePlainList(previous, next, (channel) => channel.channelId);

export const keepEqualReticulumCategories = <T extends { categoryId: string }>(
  previous: readonly T[],
  next: T[]
): T[] => sharePlainList(previous, next, (category) => category.categoryId);

const RETICULUM_CHANNEL_LOAD_RETRY_DELAYS_MS = [100, 250, 500, 1_000];
const RETICULUM_CHANNEL_DRAG_PREFIX = 'reticulum-channel:';
const RETICULUM_CATEGORY_DRAG_PREFIX = 'reticulum-category-drag:';
const RETICULUM_CATEGORY_DROP_PREFIX = 'reticulum-category:';

const normalizeReticulumChannelName = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);

const normalizeReticulumDisplayName = (value: unknown) =>
  (typeof value === 'string' ? value : '')
    .normalize('NFC')
    .split('')
    .filter((character) => {
      const code = character.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
    .join('')
    .trim()
    .slice(0, 80);

const reticulumDisplayNameKey = (value: unknown) =>
  normalizeReticulumDisplayName(value).toLocaleLowerCase();

const uid = new ShortUniqueId({ length: 5 });
const uidImages = new ShortUniqueId({ length: 12 });
const RETICULUM_ACTIVE_BLUE = '#2563eb';
const RETICULUM_ACTIVE_BLUE_HOVER = '#1e40af';
const Q_MANAGER_DEFAULT_WIDTH = 600;
const Q_MANAGER_DEFAULT_HEIGHT = 720;
const Q_MANAGER_MIN_WIDTH = 540;
const Q_MANAGER_MIN_HEIGHT = 560;
const Q_MANAGER_HEADER_HEIGHT = 40;
const RETICULUM_INLINE_IMAGE_THRESHOLD_BYTES = 1_000_000;
const RETICULUM_TYPING_IDLE_STOP_MS = 5_000;
// Tries for each of the admins' events once a channel made admins only was
// archived for members (makeReticulumChannelAdminsOnly).
const RETICULUM_ADMINS_ONLY_MOVE_ATTEMPTS = 3;
const RETICULUM_CALENDAR_SYSTEM_RANGE_MS = 365 * 24 * 60 * 60 * 1000;
const RETICULUM_CALENDAR_TEN_MINUTES_MS = 10 * 60 * 1000;
const RETICULUM_CALENDAR_TIMER_MAX_DELAY_MS = 2_147_000_000;

const shortenReticulumAddress = (address: string) =>
  address.length <= 15
    ? address
    : `${address.slice(0, 6)}...${address.slice(-6)}`;

const escapeReticulumMessageHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const RETICULUM_GROUP_WELCOME_TEMPLATES = [
  (mention: string) =>
    `Welcome to the group, ${mention}! Glad to have you here.`,
  (mention: string) =>
    `Hey ${mention}, welcome in! Feel free to introduce yourself.`,
  (mention: string) =>
    `${mention} just joined the group. Make them feel at home!`,
  (mention: string) => `Good to have you with us, ${mention}. Welcome!`,
  (mention: string) =>
    `Welcome aboard, ${mention}! Jump into the conversation anytime.`,
];

const deterministicWelcomeTemplateIndex = (key: string) => {
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) {
    hash = (hash * 31 + key.charCodeAt(index)) >>> 0;
  }
  return hash % RETICULUM_GROUP_WELCOME_TEMPLATES.length;
};

const reticulumDialogPaperSx = {
  backgroundImage: 'none',
  border: '1px solid',
  borderColor: 'divider',
  borderRadius: '10px',
  boxShadow: '0 24px 70px rgba(0,0,0,0.45)',
} as const;

const reticulumDialogTitleSx = {
  fontFamily: 'Inter',
  fontSize: 18,
  fontWeight: 800,
  pb: 1,
} as const;

const reticulumDialogContentSx = {
  display: 'flex',
  flexDirection: 'column',
  gap: 1.5,
  pt: '8px !important',
} as const;

const reticulumSecondaryButtonSx = {
  borderRadius: '8px',
  color: 'text.secondary',
  fontWeight: 700,
  px: 2,
  textTransform: 'none',
  '&:hover': {
    backgroundColor: 'action.hover',
    color: 'text.primary',
  },
} as const;

const reticulumPrimaryButtonSx = {
  backgroundColor: RETICULUM_ACTIVE_BLUE,
  borderRadius: '8px',
  color: 'common.white',
  fontWeight: 700,
  px: 2.25,
  textTransform: 'none',
  '&:hover': {
    backgroundColor: RETICULUM_ACTIVE_BLUE_HOVER,
  },
} as const;

const reticulumDialogTextFieldSx = {
  '& .MuiOutlinedInput-root': {
    backgroundColor: 'background.default',
    borderRadius: '8px',
  },
  '& .MuiInputLabel-root.Mui-focused': {
    color: RETICULUM_ACTIVE_BLUE,
  },
  '& .MuiOutlinedInput-root.Mui-focused .MuiOutlinedInput-notchedOutline': {
    borderColor: RETICULUM_ACTIVE_BLUE,
  },
} as const;

function ReticulumChannelExpiryField({
  id,
  onChange,
  value,
}: {
  id: string;
  onChange: (durationMs: number | undefined) => void;
  value?: number;
}) {
  const normalizedValue =
    Number.isFinite(value) && Number(value) > 0 ? Number(value) : '';
  const hasCustomValue =
    normalizedValue !== '' &&
    !RETICULUM_MESSAGE_EXPIRY_OPTIONS.some(
      (option) => option.durationMs === normalizedValue
    );
  return (
    <Box>
      <Typography
        component="label"
        htmlFor={id}
        sx={{
          color: 'text.primary',
          display: 'block',
          fontSize: 15,
          fontWeight: 800,
          mb: 1,
        }}
      >
        Channel expiry
      </Typography>
      <TextField
        fullWidth
        id={id}
        onChange={(event) => {
          const durationMs = Number(event.target.value);
          onChange(
            Number.isFinite(durationMs) && durationMs > 0
              ? durationMs
              : undefined
          );
        }}
        select
        SelectProps={{
          displayEmpty: true,
          renderValue: (selected) => {
            const durationMs = Number(selected);
            return Number.isFinite(durationMs) && durationMs > 0
              ? formatReticulumExpiryDuration(durationMs)
              : 'No Expiry';
          },
        }}
        sx={reticulumDialogTextFieldSx}
        value={normalizedValue}
      >
        <MenuItem value="">No Expiry</MenuItem>
        {hasCustomValue && (
          <MenuItem value={normalizedValue}>
            {formatReticulumExpiryDuration(Number(normalizedValue))}
          </MenuItem>
        )}
        {RETICULUM_MESSAGE_EXPIRY_OPTIONS.map((option) => (
          <MenuItem key={option.durationMs} value={option.durationMs}>
            {option.label}
          </MenuItem>
        ))}
      </TextField>
      <Typography
        sx={{
          color: 'text.secondary',
          fontSize: 12.5,
          lineHeight: '18px',
          mt: 0.75,
        }}
      >
        Applies to existing and future messages. A message can choose a shorter
        expiry.
      </Typography>
    </Box>
  );
}

const ReticulumMegaphoneIcon = (props) => (
  <SvgIcon {...props} viewBox="0 0 24 24">
    <path d="M20.5 4.75c0-.79-.87-1.27-1.54-.85L10.1 9.4H5.25A2.25 2.25 0 0 0 3 11.65v.7a2.25 2.25 0 0 0 2.25 2.25H6.4l1.52 4.18c.22.6.78.99 1.42.99h2.06c.72 0 1.2-.74.91-1.4l-1.63-3.75 8.28 5.48c.67.43 1.54-.05 1.54-.85V4.75Z" />
  </SvgIcon>
);
const reticulumChannelTypeOptions = [
  {
    description: 'Everyone can\nread and write.',
    icon: PublicRoundedIcon,
    label: 'Open',
    value: RETICULUM_CHANNEL_ACCESS_REGULAR,
  },
  {
    description: 'Only admins can post. Everyone can read.',
    icon: LockRoundedIcon,
    label: 'Read-only',
    value: RETICULUM_CHANNEL_ACCESS_ADMIN_WRITE,
  },
  {
    description: 'Only admins and the group owner can access.',
    icon: VisibilityOffRoundedIcon,
    label: 'Admin',
    value: RETICULUM_CHANNEL_ACCESS_ADMIN_PRIVATE,
  },
] as const;

const reticulumChannelTypeOptionByAccess = (
  accessMode: ReticulumGroupChannelAccessMode
) =>
  reticulumChannelTypeOptions.find((option) => option.value === accessMode) ||
  reticulumChannelTypeOptions[0];

type QManagerAnchorRect = {
  bottom: number;
  height: number;
  left: number;
  right: number;
  top: number;
  width: number;
};

const formatReticulumFileSize = (bytes?: number) => {
  const size = Number(bytes || 0);
  if (!Number.isFinite(size) || size <= 0) return '0 bytes';
  if (size < 1024) return `${size} ${size === 1 ? 'byte' : 'bytes'}`;
  if (size < 1024 * 1024) return `${Math.max(1, Math.ceil(size / 1024))} KB`;
  if (size < 1024 * 1024 * 1024) {
    return `${(size / (1024 * 1024)).toFixed(size < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  }
  return `${(size / (1024 * 1024 * 1024)).toFixed(1)} GB`;
};

const reticulumChannelDragId = (channelId: string) =>
  `${RETICULUM_CHANNEL_DRAG_PREFIX}${channelId}`;

const reticulumCategoryDragId = (categoryId: string) =>
  `${RETICULUM_CATEGORY_DRAG_PREFIX}${categoryId}`;

const reticulumCategoryDropId = (categoryId: string) =>
  `${RETICULUM_CATEGORY_DROP_PREFIX}${categoryId}`;

type ReticulumDragInsertionPosition = 'before' | 'after';

type ReticulumDragTarget = {
  activeId: string;
  overId: string;
  position: ReticulumDragInsertionPosition;
};

const reticulumDragInsertionPosition = (
  event: DragEndEvent | DragOverEvent
): ReticulumDragInsertionPosition => {
  const translated = event.active.rect.current.translated;
  if (!translated || !event.over) return 'before';
  const activeMiddle = translated.top + translated.height / 2;
  const overMiddle = event.over.rect.top + event.over.rect.height / 2;
  return activeMiddle > overMiddle ? 'after' : 'before';
};

const moveReticulumItemByInsertion = <T,>(
  items: T[],
  sourceIndex: number,
  targetIndex: number,
  position: ReticulumDragInsertionPosition
) => {
  const next = [...items];
  const [moved] = next.splice(sourceIndex, 1);
  const rawIndex = targetIndex + (position === 'after' ? 1 : 0);
  const insertionIndex = Math.max(
    0,
    Math.min(rawIndex - (sourceIndex < rawIndex ? 1 : 0), next.length)
  );
  next.splice(insertionIndex, 0, moved);
  return next;
};

function ReticulumDropIndicator({
  position,
}: {
  position: ReticulumDragInsertionPosition;
}) {
  return (
    <Box
      aria-hidden
      sx={{
        backgroundColor: RETICULUM_ACTIVE_BLUE,
        borderRadius: '999px',
        boxShadow: '0 0 0 1px rgba(37, 99, 235, 0.22)',
        height: 2,
        left: 6,
        pointerEvents: 'none',
        position: 'absolute',
        right: 6,
        ...(position === 'before' ? { top: -4 } : { bottom: -4 }),
        zIndex: 7,
      }}
    />
  );
}

const parseReticulumChannelDragId = (id: unknown) =>
  typeof id === 'string' && id.startsWith(RETICULUM_CHANNEL_DRAG_PREFIX)
    ? id.slice(RETICULUM_CHANNEL_DRAG_PREFIX.length)
    : '';

const parseReticulumCategoryDragId = (id: unknown) =>
  typeof id === 'string' && id.startsWith(RETICULUM_CATEGORY_DRAG_PREFIX)
    ? id.slice(RETICULUM_CATEGORY_DRAG_PREFIX.length)
    : '';

const parseReticulumCategoryDropId = (id: unknown) =>
  typeof id === 'string' && id.startsWith(RETICULUM_CATEGORY_DROP_PREFIX)
    ? id.slice(RETICULUM_CATEGORY_DROP_PREFIX.length)
    : '';

const sha256Hex = async (value: string) => {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value)
  );
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
};

const mentionAddressHash = (address: string) =>
  sha256Hex(`reticulum-chat-mention:${address.trim()}`);

/** One message of a composer text, as the group composer sends it. */
export type ChatGroupMessagePart = {
  /** The part as editor.getHTML() renders it; null for an empty text. */
  html: string | null;
  /** The payload body: TipTap JSON on plain payloads, HTML when encrypted. */
  message: unknown;
};

export type ChatGroupComposerMeasure =
  | { size: number; parts: ChatDocNode[]; error?: undefined }
  | { size: number; parts?: undefined; error: SplitChatDocumentError };

/**
 * Measures a group composer document by its transport's size rule and, when
 * it is over the limit, splits it into the parts it has to be sent as.
 *
 * Plain payloads (Reticulum and public legacy groups) count the UTF-8 bytes
 * of the TipTap JSON plus 300. Encrypted payloads (legacy private groups)
 * pass `encryptedSize`, which encrypts a part's HTML and returns its length
 * plus overhead. A document within the limit comes back as `parts: [doc]`,
 * the same object, without going through the splitter.
 */
export async function measureChatGroupComposer({
  doc,
  html,
  encryptedSize = null,
  maxBytes = MAX_SIZE_MESSAGE,
  schema,
}: {
  doc: ChatDocNode;
  /** editor.getHTML() for `doc`; rendered from `doc` when missing. */
  html?: string | null;
  encryptedSize?: ((html: string) => Promise<number>) | null;
  maxBytes?: number;
  schema: Schema;
}): Promise<ChatGroupComposerMeasure> {
  if (!encryptedSize) {
    const size = jsonPayloadSize(doc);
    if (size <= maxBytes) return { size, parts: [doc] };
    const split = splitChatDocument(doc, jsonPayloadFits(maxBytes));
    return split.error
      ? { size, error: split.error }
      : { size, parts: split.parts };
  }
  const htmlOf = (part: ChatDocNode) =>
    part === doc && typeof html === 'string'
      ? html
      : chatDocumentToHtml(part, schema);
  const size = await encryptedSize(htmlOf(doc));
  if (size <= maxBytes) return { size, parts: [doc] };
  // Every part is checked with the real encryption, so what is enqueued is
  // what was measured.
  const split = await splitChatDocumentAsync(doc, async (part) =>
    part === doc ? false : (await encryptedSize(htmlOf(part))) <= maxBytes
  );
  return split.error
    ? { size, error: split.error }
    : { size, parts: split.parts };
}

/**
 * The messages a composer text goes out as. The part that is the editor's own
 * document keeps the editor's HTML; the others are rendered from their JSON
 * with the editor schema, as editor.getHTML() would render them. A blank part
 * becomes what an empty composer sends.
 */
export function buildChatGroupMessageParts({
  doc,
  html,
  parts,
  plainPayload,
  schema,
}: {
  doc: ChatDocNode;
  html: string;
  parts: ChatDocNode[];
  plainPayload: boolean;
  schema: Schema;
}): ChatGroupMessagePart[] {
  return parts.map((part) => {
    const partHtml = part === doc ? html : chatDocumentToHtml(part, schema);
    if (!partHtml?.trim() || partHtml.trim() === '<p></p>') {
      return { html: null, message: plainPayload ? '<p></p>' : null };
    }
    return { html: partHtml, message: plainPayload ? part : partHtml };
  });
}

/**
 * The payload of one part of a group message. The first part carries the
 * reply and the images and file attachments; later parts are plain text.
 * Edit data, public flags and expiry go on every part. For a message sent as
 * one part this is, key for key, the payload a single message always had.
 */
export function buildChatGroupPartPayload({
  attachments,
  decryptedData,
  images,
  isEdit,
  mentionedAddresses,
  mentionTargets,
  message,
  messageExpiryPayload,
  partIndex,
  plainPayload,
  publicData,
  repliedTo,
  specialId,
}: {
  attachments: unknown[];
  decryptedData?: Record<string, unknown> | null;
  images: unknown[];
  isEdit: boolean;
  mentionedAddresses: string[];
  mentionTargets: unknown[];
  message: unknown;
  messageExpiryPayload: Record<string, unknown>;
  partIndex: number;
  plainPayload: boolean;
  publicData: Record<string, unknown>;
  repliedTo?: string;
  specialId: string;
}) {
  const isFirstPart = partIndex === 0;
  const partRepliedTo = isFirstPart ? repliedTo : undefined;
  const partAttachments =
    isFirstPart && Array.isArray(attachments) ? attachments : [];
  const otherData = {
    repliedTo: partRepliedTo,
    ...(decryptedData || {}),
    type: isEdit ? 'edit' : '',
    specialId,
    images: isFirstPart ? images : [],
    ...(partAttachments.length > 0 ? { attachments: partAttachments } : {}),
    mentionedAddresses,
    mentionTargets,
    ...(publicData || {}),
  };
  const objectMessage = {
    ...otherData,
    [plainPayload ? 'messageText' : 'message']: message,
    ...(messageExpiryPayload || {}),
    version: 3,
  };
  return { objectMessage, otherData, repliedTo: partRepliedTo };
}

// Covers base64 rounding when a budget is lowered by an overshoot.
const CHAT_GROUP_WIRE_BUDGET_MARGIN = 16;

/**
 * Makes every part of a legacy group text fit Core's CHAT data limit.
 *
 * Legacy groups send each part as an on-chain CHAT transaction, and Core
 * refuses one whose data is over MAX_SIZE_MESSAGE bytes. The composer rule
 * counts only the text, not the reply, image and mentions a part also
 * carries. So the parts are built, what each would send is measured, and
 * while one is too big the text is split again with a budget lowered by the
 * largest overshoot. `built` holds the parts that fit, in order.
 */
export async function fitChatGroupPartsToWire<T>({
  build,
  maxAttempts = 4,
  maxBytes = MAX_SIZE_MESSAGE,
  parts,
  split,
  wireSize,
}: {
  build: (parts: ChatDocNode[]) => Promise<T[]>;
  maxAttempts?: number;
  maxBytes?: number;
  /** The parts the composer rule split the text into within maxBytes. */
  parts: ChatDocNode[];
  /** Splits the text again by the composer rule, within `budget`. */
  split: (budget: number) => Promise<ChatGroupComposerMeasure>;
  /** The bytes a built part takes in its transaction. */
  wireSize: (built: T) => number;
}): Promise<
  | { built: T[]; parts: ChatDocNode[]; error?: undefined }
  | { built?: undefined; parts?: undefined; error: SplitChatDocumentError }
> {
  let budget = maxBytes;
  let current = parts;
  for (let attempt = 1; ; attempt++) {
    const built = await build(current);
    const overshoot = built.reduce(
      (most, item) => Math.max(most, wireSize(item) - maxBytes),
      0
    );
    if (overshoot <= 0) return { built, parts: current };
    budget -= overshoot + CHAT_GROUP_WIRE_BUDGET_MARGIN;
    if (attempt >= maxAttempts || budget <= 0) return { error: 'unsplittable' };
    const measured = await split(budget);
    if (measured.error) return { error: measured.error };
    current = measured.parts;
  }
}

/**
 * Chains the sends of the parts of one split text. The parts read as one
 * message, so once a part has failed for good the parts after it fail with
 * the same reason rather than go out with a gap. The message queue runs its
 * items strictly in order, so when a part runs, the part before it has
 * either been sent or been given up on.
 */
export function createSplitPartSender(fallbackFailure: () => unknown) {
  const sent: boolean[] = [];
  let failure: unknown = null;
  return function sendAfterEarlierParts<T>(
    partIndex: number,
    publish: () => Promise<T>
  ) {
    return async (): Promise<T> => {
      try {
        if (partIndex > 0 && !sent[partIndex - 1]) {
          throw failure || fallbackFailure();
        }
        const result = await publish();
        sent[partIndex] = true;
        return result;
      } catch (error) {
        failure = error;
        throw error;
      }
    };
  };
}

/** How the composer text would go out while it is over the size limit. */
export type ComposerMessageSplit = {
  /** Messages the text will be sent as; null while within the limit. */
  parts: number | null;
  error: SplitChatDocumentError | null;
};

const COMPOSER_MESSAGE_SPLIT_NONE: ComposerMessageSplit = {
  parts: null,
  error: null,
};

export type ComposerSizeLine = {
  key: string;
  options: Record<string, unknown>;
  tone: 'neutral' | 'notice' | 'error';
};

/**
 * The line under the group composer once the text nears the size limit.
 * Over the limit it says what MessageSizeLimitLip says: how many messages the
 * text will be sent as, or why it cannot be sent. Null when the over-limit
 * text fits once its blank lines are trimmed, so it is sent as it is.
 */
export function getComposerSizeLine({
  maximum,
  maxParts = MAX_SPLIT_MESSAGE_PARTS,
  size,
  splitError = null,
  splitParts = null,
}: {
  maximum: number;
  maxParts?: number;
  size: number;
  splitError?: MessageSplitError | null;
  splitParts?: number | null;
}): ComposerSizeLine | null {
  if (size > maximum) {
    if (splitError === 'too_many_parts') {
      return {
        key: 'core:message.error.long_message_too_many_parts',
        options: { maximum: maxParts },
        tone: 'error',
      };
    }
    if (splitError === 'unsplittable') {
      return {
        key: 'core:message.error.long_message_unsplittable',
        options: {},
        tone: 'error',
      };
    }
    if (splitError === 'edit') {
      return {
        key: 'core:message.error.edit_message_too_long',
        options: { maximum },
        tone: 'error',
      };
    }
    if (splitParts === 1) return null;
    if (typeof splitParts === 'number' && splitParts > 1) {
      return {
        key: 'core:message.generic.long_message_split',
        options: { count: splitParts },
        tone: 'notice',
      };
    }
  }
  return {
    key: 'core:message.error.message_size',
    options: { maximum, size, postProcess: 'capitalizeFirstChar' },
    tone: size > maximum ? 'error' : 'neutral',
  };
}

type ReticulumSortableChannelButtonProps = {
  channel: ReticulumGroupChannel;
  dropPosition?: ReticulumDragInsertionPosition;
  hasUnreadMention: boolean;
  isAdmin: boolean;
  /**
   * The reader muted the channel: it is drawn quieter and plain unread
   * messages show no dot. A mention of the reader still shows.
   */
  isMuted?: boolean;
  mentionCount: number;
  onContextMenu: (
    event: ReactMouseEvent<HTMLElement>,
    channel: ReticulumGroupChannel
  ) => void;
  onSelect: (channelId: string) => void;
  /** Phone drawer: thumb-sized row, bigger text and icons. */
  phone: boolean;
  selected: boolean;
  textScale: ReticulumTextScale;
  unreadCount: number;
  replyCount: number;
  /**
   * The share's channel step (Chat/share/ChatShareChannelStep): a channel
   * that cannot take the share is greyed out with this short reason.
   */
  disabledReason?: string;
  /** The channel holds an unsent draft (shown like the Groups list's). */
  hasDraft?: boolean;
};

function ReticulumChannelAutoDeleteIcon({ size = 13 }: { size?: number }) {
  return (
    <Box
      aria-hidden
      component="svg"
      viewBox="0 0 16 16"
      sx={{
        color: 'text.disabled',
        display: 'block',
        height: size,
        width: size,
      }}
    >
      <path
        d="M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1ZM7.35 3.4h1.3v3.95h2.95v1.3H7.35V3.4Z"
        fill="currentColor"
        fillRule="evenodd"
      />
    </Box>
  );
}

/** What a sortable row takes from dnd-kit's useSortable. */
type ReticulumSortableRowDnd = {
  attributes: DraggableAttributes;
  isDragging: boolean;
  listeners: DraggableSyntheticListeners;
  setNodeRef: (element: HTMLElement | null) => void;
};

/**
 * A channel row: only useSortable here, the row itself in a memoized body.
 * dnd-kit's contexts change whenever a row registers, or drops out on a hide
 * of the Chat section, and every row rendered for each change; the body now
 * renders only when its own props or dnd-kit's values for it change (they
 * stay the same while nothing is dragged, see useReticulumChannelDndSensors).
 * Exported for the dev preview (tools/preview/group-channels.html).
 */
export const ReticulumSortableChannelButton = memo(
  function ReticulumSortableChannelButton(
    props: ReticulumSortableChannelButtonProps
  ) {
    const { attributes, listeners, setNodeRef, isDragging } = useSortable({
      id: reticulumChannelDragId(props.channel.channelId),
      disabled: !props.isAdmin,
    });
    return (
      <ReticulumChannelButtonBody
        {...props}
        attributes={attributes}
        isDragging={isDragging}
        listeners={listeners}
        setNodeRef={setNodeRef}
      />
    );
  }
);

const ReticulumChannelButtonBody = memo(function ReticulumChannelButtonBody({
  attributes,
  channel,
  dropPosition,
  hasUnreadMention,
  isDragging,
  isMuted = false,
  listeners,
  mentionCount,
  onContextMenu,
  onSelect,
  phone,
  selected,
  setNodeRef,
  textScale,
  unreadCount,
  replyCount,
  disabledReason,
  hasDraft = false,
}: ReticulumSortableChannelButtonProps & ReticulumSortableRowDnd) {
  const { i18n, t } = useTranslation(['group']);
  const metrics = reticulumChannelRowMetrics(textScale, phone);
  const disabled = Boolean(disabledReason);
  const muted = !disabled && isMuted;
  const hasUnread =
    !disabled && ((unreadCount > 0 && !muted) || hasUnreadMention);
  const emphasized = selected || hasUnread;
  // A greyed-out row shows its reason instead of the unread badges.
  const showMentionBadge = !disabled && hasUnreadMention;
  const showUnreadBadge =
    !disabled &&
    !muted &&
    (replyCount > 0 || (unreadCount > 0 && !hasUnreadMention));
  const channelTypeOption = reticulumChannelTypeOptionByAccess(
    reticulumChannelAccessFromModes(channel.writeMode, channel.readMode)
  );
  const ChannelTypeIcon = channelTypeOption.icon;
  const expiryDurationMs = Number(channel.expiryDurationMs);
  const hasAutoExpiry =
    Number.isFinite(expiryDurationMs) && expiryDurationMs > 0;
  const autoDeleteTooltip = hasAutoExpiry
    ? t('group:chat_group.channel_auto_delete', {
        duration: formatReticulumDurationLabel(expiryDurationMs, i18n.language),
      })
    : '';

  return (
    <ButtonBase
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      // A row that cannot be dragged (members) can still be tapped: dnd-kit's
      // "disabled" is about dragging only.
      aria-disabled={disabled || undefined}
      disabled={disabled}
      onClick={() => onSelect(channel.channelId)}
      // Everyone gets the row menu (Mark as read); its admin items are
      // gated inside it.
      onContextMenu={(event) => onContextMenu(event, channel)}
      sx={{
        alignItems: 'center',
        backgroundColor: selected ? 'action.selected' : 'transparent',
        borderRadius: '6px',
        color: disabled
          ? 'text.disabled'
          : emphasized
            ? 'text.primary'
            : 'text.secondary',
        cursor: 'pointer',
        display: 'flex',
        fontSize: metrics.fontSize,
        fontWeight: 500,
        justifyContent: 'space-between',
        mb: 0.5,
        minHeight: metrics.minHeight,
        opacity: isDragging ? 0.55 : 1,
        overflow: 'hidden',
        pl: `${metrics.paddingLeft}px`,
        pr: `${metrics.paddingRight}px`,
        py: 0.5,
        position: 'relative',
        textAlign: 'left',
        // Admins hold a row to drag it; panning must still scroll the list.
        touchAction: 'manipulation',
        lineHeight: 1.25,
        width: '100%',
        zIndex: isDragging ? 3 : 'auto',
        '&:before': {
          backgroundColor: selected ? 'primary.main' : 'transparent',
          borderRadius: 0,
          content: '""',
          bottom: 0,
          left: 0,
          position: 'absolute',
          top: 0,
          width: 3,
        },
        textRendering: 'geometricPrecision',
        WebkitFontSmoothing: 'antialiased',
        '&:hover': {
          backgroundColor: selected ? 'action.selected' : 'action.hover',
          color: 'text.primary',
        },
      }}
    >
      {dropPosition && <ReticulumDropIndicator position={dropPosition} />}
      <Box
        component="span"
        sx={{
          alignItems: 'center',
          display: 'inline-flex',
          gap: 0.75,
          minWidth: 0,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        <ChannelTypeIcon
          aria-hidden
          sx={{
            color: emphasized ? 'inherit' : 'text.disabled',
            flexShrink: 0,
            fontSize: metrics.iconSize,
          }}
        />
        <Box
          component="span"
          sx={{
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {channel.name || channel.channelId}
        </Box>
      </Box>
      <Box
        component="span"
        sx={{
          alignItems: 'center',
          display: 'inline-flex',
          flexShrink: 0,
          gap: 0.5,
          ml: 1,
        }}
      >
        {hasAutoExpiry && (
          <Tooltip title={autoDeleteTooltip}>
            <Box
              aria-label={autoDeleteTooltip}
              component="span"
              role="img"
              sx={{
                alignItems: 'center',
                display: 'inline-flex',
                flexShrink: 0,
                justifyContent: 'center',
              }}
            >
              <ReticulumChannelAutoDeleteIcon
                size={metrics.autoDeleteIconSize}
              />
            </Box>
          </Tooltip>
        )}
        {isAdminsOnlyChannel(channel) && (
          <AdminsOnlyBadge
            iconSize={metrics.autoDeleteIconSize + 1}
            variant="channel"
          />
        )}
        {disabled && (
          <Box
            component="span"
            sx={{
              color: 'text.secondary',
              fontSize: metrics.badgeFontSize,
              fontWeight: 600,
              whiteSpace: 'nowrap',
            }}
          >
            {disabledReason}
          </Box>
        )}
        {hasDraft && !disabled && (
          <DraftBadge fontSize={metrics.badgeFontSize - 1} />
        )}
        {showMentionBadge && (
          <Tooltip
            title={
              mentionCount > 1
                ? t('group:chat_group.unread_mentions_count', {
                    count: mentionCount,
                  })
                : t('group:chat_group.unread_mention')
            }
          >
            <Box
              component="span"
              sx={{
                alignItems: 'center',
                backgroundColor: 'error.main',
                borderRadius: '999px',
                color: 'error.contrastText',
                display: 'inline-flex',
                fontSize: metrics.badgeFontSize,
                fontWeight: 800,
                height: metrics.badgeSize,
                justifyContent: 'center',
                lineHeight: 1,
                minWidth: metrics.badgeSize,
                px: 0.5,
              }}
            >
              <Box
                component="span"
                sx={{
                  position: 'relative',
                  top: mentionCount > 1 ? 0 : '-0.5px',
                }}
              >
                {mentionCount > 1 ? mentionCount : '@'}
              </Box>
            </Box>
          </Tooltip>
        )}
        {showUnreadBadge && (
          <Tooltip
            title={
              replyCount > 1
                ? t('group:chat_group.unread_replies_count', {
                    count: replyCount,
                  })
                : replyCount === 1
                  ? t('group:chat_group.unread_reply')
                  : t('group:chat_group.unread_messages')
            }
          >
            <Box
              component="span"
              sx={{
                alignItems: 'center',
                backgroundColor: 'error.main',
                borderRadius: '999px',
                color: 'error.contrastText',
                display: 'inline-flex',
                fontSize: metrics.badgeFontSize,
                fontWeight: 800,
                height: replyCount > 0 ? metrics.badgeSize : metrics.dotSize,
                justifyContent: 'center',
                lineHeight: 1,
                minWidth: replyCount > 0 ? metrics.badgeSize : metrics.dotSize,
                px: replyCount > 0 ? 0.5 : 0,
              }}
            >
              {replyCount > 0 ? (replyCount > 99 ? '99+' : replyCount) : null}
            </Box>
          </Tooltip>
        )}
      </Box>
    </ButtonBase>
  );
});

function ReticulumCategoryDropZone({
  children,
  disabled,
  dropPosition,
  id,
}: {
  children: ReactNode;
  disabled: boolean;
  dropPosition?: ReticulumDragInsertionPosition;
  id: string;
}) {
  const { isOver, setNodeRef } = useDroppable({ id, disabled });

  return (
    <Box
      ref={setNodeRef}
      sx={{
        borderRadius: '8px',
        mb: 0,
        minHeight: isOver ? 8 : 0,
        position: 'relative',
      }}
    >
      {dropPosition && <ReticulumDropIndicator position={dropPosition} />}
      {children}
    </Box>
  );
}

/**
 * The admin "Create channel" button at the end of a category header. Mice
 * reveal it on hover; touch screens cannot hover, so it always shows there.
 */
const reticulumCreateChannelButtonSx = (phone: boolean) => {
  const size = reticulumCategoryHeaderMetrics(phone).createButtonSize;
  return {
    color: 'text.secondary',
    cursor: 'pointer',
    flexShrink: 0,
    // Keeps the glyph as far from the header's edge as on desktop.
    mr: phone ? '-10px' : -0.5,
    opacity: 0,
    p: 0.25,
    pointerEvents: 'none',
    transition: 'opacity 120ms ease, color 120ms ease',
    ...(size ? { height: size, width: size } : {}),
    '&:hover': { color: 'text.primary' },
    [`@media ${TOUCH_QUERY}`]: { opacity: 1, pointerEvents: 'auto' },
  } as const;
};

export type ReticulumOtherChannelsUnread = 'none' | 'unread' | 'mention';

/**
 * Whether a visible channel other than the open one has unread messages,
 * with a mention outranking plain unread, as in the group list.
 */
export function getReticulumOtherChannelsUnread(
  channels: ReadonlyArray<{ channelId: string }>,
  summariesById: ReadonlyMap<string, ReticulumChatSummaryAtomEntry>,
  openChannelId: string
): ReticulumOtherChannelsUnread {
  let state: ReticulumOtherChannelsUnread = 'none';
  for (const channel of channels) {
    if (channel.channelId === openChannelId) continue;
    const summary = summariesById.get(channel.channelId);
    if (
      summary?.hasUnreadMention === true ||
      Number(summary?.mentionCount) > 0
    ) {
      return 'mention';
    }
    if (Number(summary?.unreadCount) > 0) state = 'unread';
  }
  return state;
}

/**
 * The phone chat header's group identity: avatar and group name over the
 * active channel. The whole block opens the channel drawer. Sized by
 * RETICULUM_PHONE_CHAT_HEADER so the names keep their width next to the 44px
 * header buttons. Exported for the dev preview.
 */
export const ReticulumPhoneChannelOpener = memo(
  function ReticulumPhoneChannelOpener({
    adminsOnly = false,
    avatarSrc,
    channelName,
    encrypted = false,
    groupName,
    onToggle,
    open,
    otherChannelsUnread = 'none',
    sx,
  }: {
    /** The open channel is one only admins read: a shield after its name. */
    adminsOnly?: boolean;
    avatarSrc?: string;
    channelName: string;
    /** The group seals new messages: a lock after its name. */
    encrypted?: boolean;
    groupName: string;
    onToggle: () => void;
    open: boolean;
    /**
     * Something new in a channel other than the open one: a dot by the
     * chevron, so the way to it is visible from the conversation. Red for a
     * mention, like the group list.
     */
    otherChannelsUnread?: ReticulumOtherChannelsUnread;
    sx?: SxProps<MuiTheme>;
  }) {
    const theme = useTheme();
    const { t } = useTranslation(['group']);
    const h = RETICULUM_PHONE_CHAT_HEADER;
    const showChannelsLabel = t('group:chat_group.show_channels');
    // The button's own name is all a screen reader says of it, so it names
    // the marks inside it too.
    const openerLabel = [
      showChannelsLabel,
      otherChannelsUnread !== 'none' &&
        t('group:chat_group.unread_in_other_channels'),
      encrypted && t('group:chat_e2e_ui.header.encrypted'),
      adminsOnly &&
        t('group:chat_e2e_ui.admins_only', {
          postProcess: 'capitalizeFirstChar',
        }),
    ]
      .filter(Boolean)
      .join(', ');

    return (
      <ButtonBase
        aria-expanded={open}
        aria-label={openerLabel}
        onClick={onToggle}
        sx={[
          {
            alignItems: 'center',
            borderRadius: '10px',
            display: { xs: 'flex', md: 'none' },
            flex: 1,
            gap: `${h.openerGap}px`,
            // ButtonBase centres its content by default, which floats the
            // group name away from the edge when the header has room.
            justifyContent: 'flex-start',
            minHeight: h.actionSize,
            minWidth: 0,
            ml: `-${h.openerPullLeft}px`,
            px: `${h.openerPaddingX}px`,
            py: 0.5,
            textAlign: 'left',
          },
          ...(Array.isArray(sx) ? sx : [sx]),
        ]}
      >
        <Avatar
          alt={groupName}
          src={avatarSrc}
          sx={{
            bgcolor: alpha(theme.palette.text.primary, 0.08),
            color: theme.palette.text.primary,
            flexShrink: 0,
            fontSize: 15,
            fontWeight: 700,
            height: h.avatarSize,
            width: h.avatarSize,
          }}
        >
          {groupName.charAt(0).toUpperCase()}
        </Avatar>
        <Box sx={{ minWidth: 0, textAlign: 'left' }}>
          <Box
            sx={{
              alignItems: 'center',
              color: theme.palette.text.primary,
              display: 'flex',
              fontSize: h.groupNameFontSize,
              fontWeight: 700,
              gap: '4px',
              lineHeight: 1.2,
              minWidth: 0,
            }}
          >
            <Box
              component="span"
              sx={{
                minWidth: 0,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {groupName}
            </Box>
            {encrypted && (
              <E2eEncryptedLabel
                conversation="group"
                iconSize={h.groupNameFontSize - 1}
                variant="icon"
              />
            )}
          </Box>
          <Box
            sx={{
              alignItems: 'center',
              color: theme.palette.text.secondary,
              display: 'flex',
              fontSize: h.channelFontSize,
              fontWeight: 600,
              gap: `${h.channelLineGap}px`,
              lineHeight: 1.25,
              mt: '1px',
              overflow: 'hidden',
            }}
          >
            <TagRoundedIcon
              sx={{ flexShrink: 0, fontSize: h.channelIconSize }}
            />
            <Box
              component="span"
              sx={{
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {channelName}
            </Box>
            {adminsOnly && (
              <AdminsOnlyBadge
                iconSize={h.channelIconSize - 2}
                sx={{ ml: '2px' }}
                variant="channel"
              />
            )}
            <ExpandMoreRoundedIcon
              sx={{
                flexShrink: 0,
                fontSize: h.channelChevronSize,
                transform: open ? 'rotate(180deg)' : 'none',
                transition: 'transform 200ms ease',
              }}
            />
            {otherChannelsUnread !== 'none' && (
              <Box
                aria-hidden
                data-other-channels-unread={otherChannelsUnread}
                sx={{
                  backgroundColor:
                    otherChannelsUnread === 'mention'
                      ? RETICULUM_NOTIFICATION_RED
                      : theme.palette.primary.main,
                  borderRadius: '50%',
                  flexShrink: 0,
                  height: 9,
                  width: 9,
                }}
              />
            )}
          </Box>
        </Box>
      </ButtonBase>
    );
  }
);

/**
 * A channel category's header row: its name, the fold chevron and, for
 * admins, the "Create channel" button. The default category and the
 * sortable ones share it so they size and truncate the same way (the
 * onboarding anchor relies on its height). Memoized: the channel list
 * hands it stable props. Exported for the dev preview.
 */
export const ReticulumCategoryHeader = memo(function ReticulumCategoryHeader({
  dragHandleProps,
  draggable,
  isAdmin,
  isCollapsed,
  name,
  onContextMenu,
  onCreateChannel,
  onToggle,
  phone,
  sx,
}: {
  /** dnd-kit's attributes and listeners when the header is a drag handle. */
  dragHandleProps?: Record<string, unknown>;
  draggable: boolean;
  isAdmin: boolean;
  isCollapsed: boolean;
  name: string;
  onContextMenu: (event: ReactMouseEvent<HTMLElement>) => void;
  onCreateChannel: () => void;
  onToggle: () => void;
  phone: boolean;
  sx?: SxProps<MuiTheme>;
}) {
  const theme = useTheme();
  const { t } = useTranslation(['group']);
  const metrics = reticulumCategoryHeaderMetrics(phone);

  return (
    <Box
      {...dragHandleProps}
      aria-expanded={!isCollapsed}
      aria-label={t('group:chat_group.category_label', { name })}
      onClick={onToggle}
      onContextMenu={onContextMenu}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        onToggle();
      }}
      role="button"
      tabIndex={0}
      sx={[
        {
          alignItems: 'center',
          backgroundColor:
            theme.palette.mode === 'dark' ? '#242831' : theme.palette.grey[200],
          border: '1px solid',
          borderColor: 'divider',
          borderRadius: '7px',
          boxShadow:
            theme.palette.mode === 'dark'
              ? 'inset 0 1px 0 rgba(255, 255, 255, 0.025), 0 2px 5px rgba(0, 0, 0, 0.20)'
              : '0 1px 3px rgba(35, 42, 54, 0.1)',
          color: 'text.secondary',
          cursor: 'pointer',
          display: 'flex',
          fontFamily: 'Inter, sans-serif',
          fontSize: metrics.fontSize,
          fontWeight: 600,
          justifyContent: 'space-between',
          letterSpacing: metrics.letterSpacing,
          minHeight: metrics.minHeight,
          overflow: 'hidden',
          px: '12px',
          position: 'relative',
          textTransform: 'uppercase',
          // Touch drags start with a press-and-hold, so a swipe that starts
          // on a header can still scroll the list.
          touchAction: draggable ? 'manipulation' : 'auto',
          userSelect: 'none',
          width: '100%',
          '&:hover': {
            backgroundColor:
              theme.palette.mode === 'dark'
                ? '#292E38'
                : theme.palette.grey[300],
            borderColor: 'divider',
          },
          '&:hover .reticulum-category-create-channel, &:focus-within .reticulum-category-create-channel':
            {
              opacity: 1,
              pointerEvents: 'auto',
            },
          '&:focus-visible': {
            outline: '2px solid rgba(37, 99, 235, 0.72)',
            outlineOffset: 2,
          },
        },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      <Box
        sx={{
          alignItems: 'center',
          color: 'inherit',
          display: 'inline-flex',
          font: 'inherit',
          fontWeight: 'inherit',
          gap: '6px',
          minWidth: 0,
          overflow: 'hidden',
          textTransform: 'inherit',
        }}
      >
        <Box
          component="span"
          sx={{
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {name}
        </Box>
        {isCollapsed ? (
          <ChevronRightRoundedIcon
            sx={{ flexShrink: 0, fontSize: metrics.chevronSize }}
          />
        ) : (
          <ExpandMoreRoundedIcon
            sx={{ flexShrink: 0, fontSize: metrics.chevronSize }}
          />
        )}
      </Box>
      {isAdmin && (
        <Tooltip title={t('group:chat_group.create_channel')}>
          <IconButton
            aria-label={t('group:chat_group.create_channel')}
            className="reticulum-category-create-channel"
            size="small"
            onClick={(event) => {
              event.stopPropagation();
              onCreateChannel();
            }}
            onPointerDown={(event) => event.stopPropagation()}
            // Keeps a press on the button from starting a category drag.
            onTouchStart={(event) => event.stopPropagation()}
            sx={reticulumCreateChannelButtonSx(phone)}
          >
            <AddIcon sx={{ fontSize: metrics.createIconSize }} />
          </IconButton>
        </Tooltip>
      )}
    </Box>
  );
});

type ReticulumSortableCategoryProps = {
  category: ReticulumGroupCategory;
  channelDropPosition?: ReticulumDragInsertionPosition;
  children: ReactNode;
  dropPosition?: ReticulumDragInsertionPosition;
  isAdmin: boolean;
  isCollapsed: boolean;
  onContextMenu: (
    event: ReactMouseEvent<HTMLElement>,
    category: ReticulumGroupCategory
  ) => void;
  onCreateChannel: (categoryId: string) => void;
  onToggleCollapsed: (categoryId: string) => void;
  /** Phone drawer: taller header, readable label, visible create button. */
  phone: boolean;
};

const SORTABLE_CATEGORY_HEADER_SX = { mt: '14px' } as const;

/**
 * A category with its channels: useSortable here, the rest in a memoized
 * body, as for the channel rows. Exported for the dev preview
 * (tools/preview/group-channels.html).
 */
export function ReticulumSortableCategory(
  props: ReticulumSortableCategoryProps
) {
  const { attributes, listeners, setNodeRef, isDragging } = useSortable({
    id: reticulumCategoryDragId(props.category.categoryId),
    disabled: !props.isAdmin,
  });
  return (
    <ReticulumSortableCategoryBody
      {...props}
      attributes={attributes}
      isDragging={isDragging}
      listeners={listeners}
      setNodeRef={setNodeRef}
    />
  );
}

const ReticulumSortableCategoryBody = memo(
  function ReticulumSortableCategoryBody({
    attributes,
    category,
    channelDropPosition,
    children,
    dropPosition,
    isAdmin,
    isCollapsed,
    isDragging,
    listeners,
    onContextMenu,
    onCreateChannel,
    onToggleCollapsed,
    phone,
    setNodeRef,
  }: ReticulumSortableCategoryProps & ReticulumSortableRowDnd) {
    const listPadding = reticulumChannelListPadding(phone);
    // Stable while nothing changes, for the memoized header.
    const dragHandleProps = useMemo(
      () => ({ ...attributes, ...listeners }),
      [attributes, listeners]
    );
    const handleContextMenu = useCallback(
      (event: ReactMouseEvent<HTMLElement>) => onContextMenu(event, category),
      [category, onContextMenu]
    );
    const handleCreateChannel = useCallback(
      () => onCreateChannel(category.categoryId),
      [category.categoryId, onCreateChannel]
    );
    const handleToggle = useCallback(
      () => onToggleCollapsed(category.categoryId),
      [category.categoryId, onToggleCollapsed]
    );

    return (
      <ReticulumCategoryDropZone
        disabled={!isAdmin}
        dropPosition={channelDropPosition}
        id={reticulumCategoryDropId(category.categoryId)}
      >
        <Box
          ref={setNodeRef}
          sx={{
            opacity: isDragging ? 0.55 : 1,
            position: 'relative',
            zIndex: isDragging ? 3 : 'auto',
          }}
        >
          {dropPosition && <ReticulumDropIndicator position={dropPosition} />}
          <ReticulumCategoryHeader
            dragHandleProps={dragHandleProps}
            draggable={isAdmin}
            isAdmin={isAdmin}
            isCollapsed={isCollapsed}
            name={category.name}
            onContextMenu={handleContextMenu}
            onCreateChannel={handleCreateChannel}
            onToggle={handleToggle}
            phone={phone}
            sx={SORTABLE_CATEGORY_HEADER_SX}
          />
          {!isCollapsed && (
            <Box
              sx={{
                pb: 0,
                pt: `${RETICULUM_CATEGORY_CONTENT_GAP_PX}px`,
                px: `${listPadding.inner}px`,
              }}
            >
              {children}
            </Box>
          )}
        </Box>
      </ReticulumCategoryDropZone>
    );
  }
);

const mentionNodeIdsFromHtml = (html: string): Set<string> => {
  if (!html || typeof DOMParser === 'undefined') return new Set();
  const document = new DOMParser().parseFromString(html, 'text/html');
  return new Set(
    [...document.querySelectorAll('[data-type="mention"][data-id]')]
      .map((node) => node.getAttribute('data-id')?.trim().toLowerCase() || '')
      .filter(Boolean)
  );
};

const reticulumGroupLinkMentionId = (
  groupId: number,
  channelId = DEFAULT_RETICULUM_CHANNEL_ID
): string => `reticulum-group:${groupId}:${encodeURIComponent(channelId)}`;

const reticulumChannelLinkMentionId = (
  groupId: number,
  channelId: string
): string => `reticulum-channel:${groupId}:${encodeURIComponent(channelId)}`;

type ReticulumSilenceState = {
  ownerAddress: string;
  targetAddress: string;
  scopeType: 'group' | 'dm';
  scopeId: string;
  createdAt: number;
  expiresAt: number | null;
  ignoredThrough: number;
  updatedAt: number;
  active: boolean;
};

const normalizeReticulumHideAddress = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

const areStringSetsEqual = (left: Set<string>, right: Set<string>): boolean => {
  if (left.size !== right.size) return false;
  for (const value of left) {
    if (!right.has(value)) return false;
  }
  return true;
};

const activeReticulumHiddenAuthorsForGroup = (
  silences: ReticulumSilenceState[],
  groupId: number
): Set<string> =>
  new Set(
    silences
      .filter(
        (silence) =>
          silence.active &&
          silence.scopeType === 'group' &&
          silence.scopeId === String(groupId)
      )
      .map((silence) => normalizeReticulumHideAddress(silence.targetAddress))
      .filter(Boolean)
  );

export const ChatGroup = ({
  selectedGroup,
  selectedGroupName = '',
  secretKey,
  getSecretKey,
  myAddress,
  adminsWithNames = [],
  isReticulumChannelAdmin = false,
  reticulumChannelAccessReady = false,
  handleNewEncryptionNotification,
  hide,
  handleSecretKeyCreationInProgress,
  triedToFetchSecretKey,
  getTimestampEnterChatParent,
  hideView,
  isActive,
  isPrivate,
  notificationReticulumChannelId,
  notificationReticulumMessageId,
  onReticulumChannelSelected,
  onReticulumNotificationHandled,
  onGroupCallClick,
  onQortalLandClick,
  onThreadsClick,
  onMobileBack,
  onMembersClick,
  membersPanelOpen = false,
  membersNotificationCount = 0,
  groupCallInCall = false,
  groupCallJoining = false,
  groupCallDisabled = false,
  groupCallTooltip = '',
  reticulumReadEntryToken,
  reticulumCalendarOpenRequest = 0,
  reticulumCalendarTarget = null,
  onReticulumCalendarOpenChange,
  onReticulumCalendarTargetOpened,
  isGroupOwner = false,
}) => {
  const userInfo = useParkedAtomValue(userInfoAtom);
  const balance = useParkedAtomValue(balanceAtom);
  const reticulumChatTextScale = useParkedAtomValue(reticulumChatTextScaleAtom);
  const legacyThreadsEnabled = useParkedAtomValue(
    reticulumLegacyThreadsEnabledAtom
  );
  const qManagerPopupSize = useParkedAtomValue(groupQManagerPopupSizeAtom);
  const setQManagerPopupSize = useSetAtom(groupQManagerPopupSizeAtom);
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
  const { show } = useContext(QORTAL_APP_CONTEXT);
  const jotaiStore = useStore();
  const isChatSenderBlocked = useCallback(
    (item?: { sender?: string }) => {
      const addresses = jotaiStore.get(blockedAddressesAtom);
      const sender = item?.sender;
      return !!(sender && addresses[sender]);
    },
    [jotaiStore]
  );
  const [messages, setMessages] = useState([]);
  const [chatReferences, setChatReferences] = useState({});
  const [isSending, setIsSending] = useState(false);
  // Only while sendMessage still holds the composer's content. isSending stays
  // up until the queue has published, long after the composer was cleared;
  // the discard button must not wait for that.
  const [isPreparingSend, setIsPreparingSend] = useState(false);
  // React state alone cannot block double-taps / Enter+Send in the same tick.
  const isSendingRef = useRef(false);
  // Blocks identical reply/link payloads from being queued twice in a short window
  // (Enter + Send, or send lock releasing before the queue finishes publishing).
  const lastSentFingerprintRef = useRef<{ key: string; at: number } | null>(
    null
  );
  const [isLoading, setIsLoading] = useState(false);
  const [isGroupAvatarDialogOpen, setIsGroupAvatarDialogOpen] = useState(false);
  const [isReticulumModeResolved, setIsReticulumModeResolved] = useState(false);
  const [isReticulumModeDetected, setIsReticulumModeDetected] = useState(false);
  const [isMoved, setIsMoved] = useState(false);
  const [openSnack, setOpenSnack] = useState(false);
  const [infoSnack, setInfoSnack] = useState(null);
  const hasInitialized = useRef(false);
  const [isFocusedParent, setIsFocusedParent] = useState(false);
  const [replyMessage, setReplyMessage] = useState(null);
  const [reticulumDiscussionRootId, setReticulumDiscussionRootId] =
    useState('');
  // The reply it was opened from; '' when opened from its first message.
  const [reticulumDiscussionOpenedFrom, setReticulumDiscussionOpenedFrom] =
    useState('');
  const [reticulumDiscussionMessages, setReticulumDiscussionMessages] =
    useState<any[]>([]);
  const [reticulumDiscussionOpenedScope, setReticulumDiscussionOpenedScope] =
    useState<GroupSendScope | null>(null);
  const [reticulumDiscussionReactions, setReticulumDiscussionReactions] =
    useState<ReturnType<typeof readDiscussionEvents>['reactions']>({});
  const [reticulumDiscussionReplyTo, setReticulumDiscussionReplyTo] =
    useState<any>(null);
  const [isReticulumDiscussionLoading, setIsReticulumDiscussionLoading] =
    useState(false);
  const [reticulumDiscussionFiles, setReticulumDiscussionFiles] = useState<
    ReticulumDiscussionFile[]
  >([]);
  const [
    isPreparingReticulumDiscussionFile,
    setIsPreparingReticulumDiscussionFile,
  ] = useState(false);
  const [
    isCompressingReticulumDiscussionGif,
    setIsCompressingReticulumDiscussionGif,
  ] = useState(false);
  // The thread shown now, for what comes back after another one was opened.
  const reticulumDiscussionRootIdRef = useRef(reticulumDiscussionRootId);
  reticulumDiscussionRootIdRef.current = reticulumDiscussionRootId;
  const reticulumDiscussionLoadSequenceRef = useRef(0);
  const reticulumDiscussionFileSequenceRef = useRef(0);
  const [onEditMessage, setOnEditMessage] = useState(null);
  const onEditMessageRef = useRef(onEditMessage);
  onEditMessageRef.current = onEditMessage;
  const reticulumWelcomePublishInFlightRef = useRef<Set<string>>(new Set());
  const [reticulumHiddenAuthorAddresses, setReticulumHiddenAuthorAddresses] =
    useState<Set<string>>(() => new Set());
  const [
    isReticulumHiddenUsersDialogOpen,
    setIsReticulumHiddenUsersDialogOpen,
  ] = useState(false);
  const [reticulumUnhidingAddress, setReticulumUnhidingAddress] = useState('');
  const [reticulumHiddenUsersError, setReticulumHiddenUsersError] =
    useState('');
  useEffect(() => {
    const openHiddenMembers = (event: Event) => {
      const requestedGroupId = Number(
        (event as CustomEvent<{ groupId?: number }>).detail?.groupId
      );
      const activeGroupId = Number(
        typeof selectedGroup === 'object'
          ? (selectedGroup?.groupId ?? selectedGroup?.id)
          : selectedGroup
      );
      if (
        !Number.isInteger(requestedGroupId) ||
        requestedGroupId <= 0 ||
        requestedGroupId !== activeGroupId
      ) {
        return;
      }
      setReticulumHiddenUsersError('');
      setIsReticulumHiddenUsersDialogOpen(true);
    };

    subscribeToEvent('openReticulumHiddenMembers', openHiddenMembers);
    return () =>
      unsubscribeFromEvent('openReticulumHiddenMembers', openHiddenMembers);
  }, [selectedGroup]);
  const [isOpenQManager, setIsOpenQManager] = useState(null);
  const [reticulumAdminAnchorEl, setReticulumAdminAnchorEl] =
    useState<HTMLElement | null>(null);
  const [reticulumAdminAnchorPosition, setReticulumAdminAnchorPosition] =
    useState<{
      left: number;
      top: number;
    } | null>(null);
  const reticulumAdminPopoverRef = useRef<HTMLDivElement | null>(null);
  const [isDeleteImage, setIsDeleteImage] = useState(false);
  const [messageSize, setMessageSizeState] = useState(0);
  // Nothing on screen reads the byte count until the near-limit warning appears,
  // so re-rendering the whole chat screen for every recount while the user is
  // typing only costs frames the soft keyboard needs.
  const setMessageSize = useCallback((next: number) => {
    setMessageSizeState((prev) =>
      prev === next ||
      (prev < MESSAGE_SIZE_WARNING_FROM && next < MESSAGE_SIZE_WARNING_FROM)
        ? prev
        : next
    );
  }, []);
  const [messageSizeLimitShakeKey, setMessageSizeLimitShakeKey] = useState(0);
  // How an over-limit text would be sent: as N messages, or not at all. Stays
  // COMPOSER_MESSAGE_SPLIT_NONE within the limit so typing does not re-render.
  const [messageSplit, setMessageSplitState] = useState<ComposerMessageSplit>(
    COMPOSER_MESSAGE_SPLIT_NONE
  );
  const setMessageSplit = useCallback((next: ComposerMessageSplit) => {
    setMessageSplitState((prev) =>
      prev.parts === next.parts && prev.error === next.error ? prev : next
    );
  }, []);
  // Composer measurements are async (legacy private groups encrypt to
  // measure); a result is applied only when nothing started later has been.
  const composerMeasureSeqRef = useRef({ applied: 0, started: 0 });
  const groupNameLabelRef = useRef<HTMLSpanElement | null>(null);
  const [isGroupNameTruncated, setIsGroupNameTruncated] = useState(false);
  const [chatImagesToSave, setChatImagesToSave] = useState([]);
  const [pendingLibraryGif, setPendingLibraryGif] = useState<LibraryGif | null>(
    null
  );
  // Also moved at once by a channel switch (the draft restore), so a share
  // that goes in before the next render sees the new channel's attachments.
  const pendingLibraryGifRef = useRef(pendingLibraryGif);
  pendingLibraryGifRef.current = pendingLibraryGif;
  const [pendingReticulumFiles, setPendingReticulumFiles] = useState<
    PendingReticulumResourceFile[]
  >([]);
  // Android drops the keyboard the moment the editor loses focus, so nothing in
  // the composer card may take it on the way to being tapped.
  const preventComposerBlur = useCallback(
    (event: { preventDefault: () => void }) => {
      event.preventDefault();
    },
    []
  );
  // The full-screen composer covers this card, attachments and all, so while it
  // is up the chips are rendered inside it instead.
  const composerAttachmentSlot = useFullscreenComposerAttachmentSlot();
  const renderComposerAttachments = (node: ReactNode) =>
    composerAttachmentSlot ? createPortal(node, composerAttachmentSlot) : node;
  const [isReticulumAttachmentDragActive, setIsReticulumAttachmentDragActive] =
    useState(false);
  const reticulumAttachmentDragDepthRef = useRef(0);
  // `null` sends "No expiry"; `undefined` keeps the channel's default.
  const [
    reticulumMessageExpiryDurationMs,
    setReticulumMessageExpiryDurationMs,
  ] = useState<number | null | undefined>(undefined);
  const [reticulumChannels, setReticulumChannels] = useState<
    ReticulumGroupChannel[]
  >([]);
  const [reticulumCategories, setReticulumCategories] = useState<
    ReticulumGroupCategory[]
  >([]);
  const [reticulumDragTarget, setReticulumDragTarget] =
    useState<ReticulumDragTarget | null>(null);
  const reticulumDragTargetRef = useRef<ReticulumDragTarget | null>(null);
  const [reticulumChannelStateGroupId, setReticulumChannelStateGroupId] =
    useState('');
  const [
    reticulumChannelMetadataVisibleGroupId,
    setReticulumChannelMetadataVisibleGroupId,
  ] = useState('');
  const reticulumChannelSnapshotGroupIdRef = useRef('');
  const [selectedReticulumChannelId, setSelectedReticulumChannelId] = useState(
    () =>
      reticulumChannelToOpen(
        myAddress,
        selectedGroup,
        notificationReticulumChannelId
      )
  );
  // A group opened in its draft's channel (reticulumChannelToOpen) stays there
  // while its channel layout and the user's rights load, instead of falling
  // back to General; once they are in, a channel that is gone still does.
  const reticulumDraftChannelOpeningRef = useRef<{
    groupKey: string;
    channelId: string;
  } | null>(null);
  const [reticulumChannelSidebarOpen, setReticulumChannelSidebarOpen] =
    useState(false);
  const channelPanelSwipeRef = useRef<{ x: number; y: number } | null>(null);
  // An admin dragging a channel or category: tells a slow tap, the
  // long-press admin menu and a real reorder apart.
  const [reticulumChannelDrag] = useState(createReticulumChannelDragTracker);
  // Shared by the panel and its scrim so the dismiss drag can start anywhere,
  // including to the right of the panel.
  const beginChannelPanelSwipe = useCallback((event: React.TouchEvent) => {
    const touch = event.touches[0];
    channelPanelSwipeRef.current = touch
      ? { x: touch.clientX, y: touch.clientY }
      : null;
  }, []);
  const trackChannelPanelSwipe = useCallback(
    (event: React.TouchEvent) => {
      const start = channelPanelSwipeRef.current;
      const touch = event.touches[0];
      if (!start || !touch) return;
      // Dragging a channel sideways must not close the panel under it.
      if (reticulumChannelDrag.isActive()) return;
      const dx = start.x - touch.clientX;
      const dy = Math.abs(touch.clientY - start.y);
      if (dx > 44 && dy < dx) {
        channelPanelSwipeRef.current = null;
        setReticulumChannelSidebarOpen(false);
      }
    },
    [reticulumChannelDrag]
  );
  const endChannelPanelSwipe = useCallback(() => {
    channelPanelSwipeRef.current = null;
  }, []);
  const [reticulumMobileMenuAnchor, setReticulumMobileMenuAnchor] =
    useState<HTMLElement | null>(null);
  const [reticulumChannelSidebarWidth, setReticulumChannelSidebarWidth] =
    useState(242);
  const reticulumChannelSidebarResizeCleanupRef = useRef<(() => void) | null>(
    null
  );
  const [reticulumSearchOpen, setReticulumSearchOpen] = useState(false);
  const [reticulumCalendarOpen, setReticulumCalendarOpen] = useState(false);
  // Built on first opening: closed, its own render still built the whole
  // month grid (42 day cells, Intl formatters, nested dialogs) on every
  // ChatGroup render, about 35 ms per chat open on an S8+.
  const reticulumCalendarMounted = useMountOnceOpened(reticulumCalendarOpen);
  const [
    reticulumCalendarSystemOccurrences,
    setReticulumCalendarSystemOccurrences,
  ] = useState<ReticulumCalendarOccurrence[]>([]);
  const [reticulumCalendarSystemNow, setReticulumCalendarSystemNow] = useState(
    Date.now()
  );
  const [activeReticulumCalendarTarget, setActiveReticulumCalendarTarget] =
    useState(reticulumCalendarTarget);
  const handledReticulumCalendarRequestRef = useRef(0);
  useEffect(() => {
    onReticulumCalendarOpenChange?.(reticulumCalendarOpen);
  }, [onReticulumCalendarOpenChange, reticulumCalendarOpen]);
  useEffect(
    () => () => onReticulumCalendarOpenChange?.(false),
    [onReticulumCalendarOpenChange]
  );
  useEffect(() => {
    executeEvent('reticulumSearchOverlayOpenState', {
      open: reticulumSearchOpen,
    });
    return () => {
      executeEvent('reticulumSearchOverlayOpenState', { open: false });
    };
  }, [reticulumSearchOpen]);
  const [qManagerAnchorRect, setQManagerAnchorRect] =
    useState<QManagerAnchorRect | null>(null);
  const [reticulumSearchQuery, setReticulumSearchQuery] = useState('');
  const [reticulumSearchChannelFilter, setReticulumSearchChannelFilter] =
    useState(RETICULUM_SEARCH_CHANNEL_CURRENT);
  const [reticulumSearchAuthorFilter, setReticulumSearchAuthorFilter] =
    useState('');
  const [reticulumSearchHasFilter, setReticulumSearchHasFilter] = useState(
    RETICULUM_SEARCH_HAS_ANY
  );
  const [reticulumSearchAfterDate, setReticulumSearchAfterDate] = useState('');
  const [reticulumSearchBeforeDate, setReticulumSearchBeforeDate] =
    useState('');
  const [reticulumSearchSort, setReticulumSearchSort] = useState<
    'relevance' | 'newest' | 'oldest'
  >('relevance');
  const [reticulumSearchFilterMenu, setReticulumSearchFilterMenu] = useState<
    'in' | 'from' | 'has' | 'date' | 'sort' | null
  >(null);
  const [reticulumSearchFilterAnchorEl, setReticulumSearchFilterAnchorEl] =
    useState<HTMLElement | null>(null);

  useEffect(() => {
    setIsGroupAvatarDialogOpen(false);
    setReticulumCalendarOpen(false);
    setActiveReticulumCalendarTarget(null);
    setReticulumSearchOpen(false);
    setReticulumAdminAnchorEl(null);
    setReticulumAdminAnchorPosition(null);
    setIsOpenQManager(false);
    setReticulumMobileMenuAnchor(null);
    executeEvent('closeReticulumMembersPanel');
  }, [selectedGroup]);
  useEffect(() => {
    if (
      reticulumCalendarOpenRequest >
        handledReticulumCalendarRequestRef.current &&
      Number(reticulumCalendarTarget?.groupId) === Number(selectedGroup)
    ) {
      handledReticulumCalendarRequestRef.current = reticulumCalendarOpenRequest;
      setReticulumSearchOpen(false);
      setReticulumAdminAnchorEl(null);
      setReticulumAdminAnchorPosition(null);
      setIsOpenQManager(false);
      executeEvent('closeReticulumMembersPanel');
      setActiveReticulumCalendarTarget(reticulumCalendarTarget);
      setReticulumCalendarOpen(true);
      // Kept, it would open the calendar each time the group is opened.
      onReticulumCalendarTargetOpened?.();
    }
  }, [
    onReticulumCalendarTargetOpened,
    reticulumCalendarOpenRequest,
    reticulumCalendarTarget,
    selectedGroup,
  ]);
  const [reticulumSearchResults, setReticulumSearchResults] = useState<
    ReticulumSearchResult[]
  >([]);
  const [reticulumSearchPage, setReticulumSearchPage] = useState(0);
  const [reticulumSearchHasNextPage, setReticulumSearchHasNextPage] =
    useState(false);
  const [isReticulumSearchLoading, setIsReticulumSearchLoading] =
    useState(false);
  const [reticulumSearchError, setReticulumSearchError] = useState('');
  const [reticulumSearchScrollTarget, setReticulumSearchScrollTarget] =
    useState<{
      messageId: string;
      nonce: number;
      requestId?: number;
    } | null>(null);
  const [
    pendingReticulumSearchNavigation,
    setPendingReticulumSearchNavigation,
  ] = useState<{
    groupId: number;
    channelId: string;
    eventId: string;
    requestId: number;
  } | null>(null);
  const reticulumSearchNavigationRequestRef = useRef(0);
  const pendingReticulumSearchNavigationRef = useRef(
    pendingReticulumSearchNavigation
  );
  pendingReticulumSearchNavigationRef.current =
    pendingReticulumSearchNavigation;
  const reticulumSearchNavigationInFlightRef = useRef(0);
  const reticulumSearchWindowOpenedRef = useRef(0);
  const reticulumSearchRequestSeqRef = useRef(0);
  const lastReticulumNotificationScrollTargetRef = useRef('');
  const reticulumSearchPageCursorsRef = useRef<
    Array<ReticulumSearchCursor | null>
  >([null]);
  const reticulumPrimaryNameCacheRef = useRef<Map<string, string>>(new Map());
  const [isCreateReticulumChannelOpen, setIsCreateReticulumChannelOpen] =
    useState(false);
  const [isCreatingReticulumChannel, setIsCreatingReticulumChannel] =
    useState(false);
  const [newReticulumChannelName, setNewReticulumChannelName] = useState('');
  const [newReticulumChannelError, setNewReticulumChannelError] = useState('');
  const [newReticulumChannelCategoryId, setNewReticulumChannelCategoryId] =
    useState('');
  const [newReticulumChannelAccessMode, setNewReticulumChannelAccessMode] =
    useState<ReticulumGroupChannelAccessMode>(RETICULUM_CHANNEL_ACCESS_REGULAR);
  const [
    newReticulumChannelExpiryDurationMs,
    setNewReticulumChannelExpiryDurationMs,
  ] = useState<number | undefined>(TIME_MONTHS_1_IN_MILLISECONDS);
  const [reticulumChannelSettingsOpen, setReticulumChannelSettingsOpen] =
    useState(false);
  const [editingReticulumChannel, setEditingReticulumChannel] =
    useState<ReticulumGroupChannel | null>(null);
  const [reticulumChannelName, setReticulumChannelName] = useState('');
  const [reticulumChannelAccessMode, setReticulumChannelAccessMode] =
    useState<ReticulumGroupChannelAccessMode>(RETICULUM_CHANNEL_ACCESS_REGULAR);
  const [
    reticulumChannelExpiryDurationMs,
    setReticulumChannelExpiryDurationMs,
  ] = useState<number | undefined>(undefined);
  const [reticulumChannelError, setReticulumChannelError] = useState('');
  const [reticulumNameEmojiPicker, setReticulumNameEmojiPicker] = useState<{
    anchorEl: HTMLElement;
    target: 'channel-create' | 'channel-settings' | 'category';
  } | null>(null);
  const [reticulumChannelSettingsView, setReticulumChannelSettingsView] =
    useState<'settings' | 'confirm-delete'>('settings');
  const [reticulumDeleteConfirmationName, setReticulumDeleteConfirmationName] =
    useState('');
  const [
    reticulumDeleteConfirmationError,
    setReticulumDeleteConfirmationError,
  ] = useState('');
  const [isDeletingReticulumChannel, setIsDeletingReticulumChannel] =
    useState(false);
  const reticulumRemoveChannelButtonRef = useRef<HTMLButtonElement | null>(
    null
  );
  const reticulumDeleteConfirmationInputRef = useRef<HTMLInputElement | null>(
    null
  );
  const [isReticulumCategoryDialogOpen, setIsReticulumCategoryDialogOpen] =
    useState(false);
  const [reticulumCategoryDialogMode, setReticulumCategoryDialogMode] =
    useState<'create' | 'rename'>('create');
  const [reticulumCategorySettingsView, setReticulumCategorySettingsView] =
    useState<'settings' | 'confirm-delete'>('settings');
  const [editingReticulumCategory, setEditingReticulumCategory] =
    useState<ReticulumGroupCategory | null>(null);
  const [reticulumCategoryName, setReticulumCategoryName] = useState('');
  const [reticulumCategoryError, setReticulumCategoryError] = useState('');
  const [
    reticulumCategoryDeleteConfirmationName,
    setReticulumCategoryDeleteConfirmationName,
  ] = useState('');
  const [
    reticulumCategoryDeleteConfirmationError,
    setReticulumCategoryDeleteConfirmationError,
  ] = useState('');
  const [isDeletingReticulumCategory, setIsDeletingReticulumCategory] =
    useState(false);
  const reticulumRemoveCategoryButtonRef = useRef<HTMLButtonElement | null>(
    null
  );
  const reticulumCategoryDeleteConfirmationInputRef =
    useRef<HTMLInputElement | null>(null);
  const [collapsedReticulumCategoryIds, setCollapsedReticulumCategoryIds] =
    useState<Set<string>>(() => new Set());
  const [reticulumCategoryMenuPosition, setReticulumCategoryMenuPosition] =
    useState<{
      mouseX: number;
      mouseY: number;
    } | null>(null);
  const [reticulumCategoryMenuCategory, setReticulumCategoryMenuCategory] =
    useState<ReticulumGroupCategory | null>(null);
  const [reticulumChannelMenuPosition, setReticulumChannelMenuPosition] =
    useState<{
      mouseX: number;
      mouseY: number;
    } | null>(null);
  const [reticulumChannelMenuChannel, setReticulumChannelMenuChannel] =
    useState<ReticulumGroupChannel | null>(null);
  const [
    reticulumChannelAreaMenuPosition,
    setReticulumChannelAreaMenuPosition,
  ] = useState<{
    mouseX: number;
    mouseY: number;
  } | null>(null);
  const [reticulumLargeImageChoice, setReticulumLargeImageChoice] = useState<{
    file: File;
    filePath: string;
    target: 'channel' | 'discussion';
  } | null>(null);
  const [isCompressingReticulumImage, setIsCompressingReticulumImage] =
    useState(false);
  const [isCompressingReticulumGif, setIsCompressingReticulumGif] =
    useState(false);
  const pendingReticulumFilesRef = useRef<PendingReticulumResourceFile[]>([]);
  // The attachments of the channels not on screen, by draft key, and the
  // draft key of the channel the composer is on now (it moves before a new
  // render, see composerAttachmentParking and the draft restore below).
  const parkedComposerAttachmentsRef = useRef(
    new Map<
      string,
      ComposerAttachments<PendingReticulumResourceFile, LibraryGif>
    >()
  );
  const composerKeyRef = useRef<string | null>(null);
  // The chat's outer element: still on the page while the Chat section is
  // only hidden, gone once the chat closes.
  const chatRootRef = useRef<HTMLDivElement | null>(null);
  const reticulumGifConversionSequenceRef = useRef(0);
  const reticulumGifConversionContextRef = useRef('');
  reticulumGifConversionContextRef.current = `${selectedGroup || ''}:${
    selectedReticulumChannelId || DEFAULT_RETICULUM_CHANNEL_ID
  }`;
  useEffectOnKeyChange(`${selectedGroup}:${selectedReticulumChannelId}`, () => {
    reticulumGifConversionSequenceRef.current += 1;
    setIsCompressingReticulumGif(false);
  });
  const reticulumChannelRefreshSeqRef = useRef(0);
  const reticulumChannelMetadataRefreshTimerRef = useRef<ReturnType<
    typeof setTimeout
  > | null>(null);
  const hasInitializedWebsocket = useRef(false);
  const socketRef = useRef(null); // WebSocket reference
  const timeoutIdRef = useRef(null); // Timeout ID reference
  const groupSocketTimeoutRef = useRef(null); // Group Socket Timeout reference
  const editorRef = useRef(null);
  // Mirrors editorRef as state so effects that wire up listeners (draft saving,
  // message-size calc) re-run as soon as the editor instance is created.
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
  // to a different group — NOT on focus/keyboard changes, so closing the
  // keyboard keeps the composer (and any typed text) open.
  useEffect(() => {
    setComposerOpenLandscape(false);
  }, [selectedGroup]);

  const [formattingTrayResetKey, setFormattingTrayResetKey] = useState(0);
  // Drives the send button, which stays hidden until there is something to send.
  const [composerHasText, setComposerHasText] = useState(false);
  const {
    queueChats,
    addToQueue,
    processWithNewMessages,
    removeMessage: removeFailedMessage,
    retryMessage: resendFailedMessage,
  } = useMessageQueue();
  const queueChatsRef = useRef(queueChats);
  queueChatsRef.current = queueChats;
  const {
    enabled: reticulumChatEnabled,
    events: reticulumChatEvents,
    catchingUp: reticulumCatchingUp,
    initialHistoryReady: reticulumInitialHistoryReady,
    hasOlder: reticulumHasOlderMessages,
    hasNewer: reticulumHasNewerMessages,
    historyWindowRevision: reticulumHistoryWindowRevision,
    loadingOlder: reticulumLoadingOlderMessages,
    loadingNewer: reticulumLoadingNewerMessages,
    loadOlder: loadOlderReticulumMessages,
    loadNewer: loadNewerReticulumMessages,
    jumpToLatest: jumpToLatestReticulumMessages,
    openAroundEvent: openReticulumHistoryAroundEvent,
    publishEvent: publishReticulumChatEvent,
    sendTyping: sendReticulumTypingSignal,
    typing: reticulumTyping,
    visibilityChange: reticulumVisibilityChange,
    discussionIndex: reticulumDiscussionIndex,
    getDiscussionMessages: getReticulumDiscussionMessages,
  } = useReticulumGroupChat(selectedGroup, selectedReticulumChannelId);
  // Kept on a return to the parked Chat section; reset on a group change.
  const {
    groupMentionMembers,
    reticulumGroupOwnerName,
    reticulumMemberDataGroupId,
    reticulumPrivilegedMemberRolesByAddress,
    reticulumMemberRolesReady,
  } = useReticulumGroupMembers(selectedGroup, reticulumChatEnabled);
  const reticulumGroupOwnerAddress = useMemo(
    () =>
      Object.keys(reticulumPrivilegedMemberRolesByAddress || {}).find(
        (address) =>
          reticulumPrivilegedMemberRolesByAddress[address] === 'owner'
      ) ?? '',
    [reticulumPrivilegedMemberRolesByAddress]
  );
  const {
    ownerName: selectedGroupAvatarOwnerName,
    src: selectedGroupAvatarSrc,
  } = useSelectedGroupAvatar(
    selectedGroup,
    reticulumGroupOwnerName,
    reticulumMemberDataGroupId,
    reticulumGroupOwnerAddress
  );
  const [reticulumProcessedHistoryKey, setReticulumProcessedHistoryKey] =
    useState('');
  const shouldSuppressLegacyGroupChat =
    !reticulumChatEnabled && !isReticulumModeResolved;

  useEffect(() => {
    let cancelled = false;

    if (reticulumChatEnabled) {
      // Straight to true: false first, overwritten in the same batch, still
      // ran this whole component again on every show of the parked chat.
      setIsReticulumModeDetected(true);
      setIsReticulumModeResolved(true);
      return () => {
        cancelled = true;
      };
    }

    setIsReticulumModeResolved(false);
    setIsReticulumModeDetected(false);

    void Promise.resolve(window.reticulumChat?.isEnabled?.())
      .then((enabled) => {
        if (!cancelled) setIsReticulumModeDetected(Boolean(enabled));
      })
      .catch(() => {
        if (!cancelled) setIsReticulumModeDetected(false);
      })
      .finally(() => {
        if (!cancelled) setIsReticulumModeResolved(true);
      });

    return () => {
      cancelled = true;
    };
  }, [reticulumChatEnabled, selectedGroup]);

  // Someone blocked or unblocked (Blocked users, opened from Home) while the
  // phone's parked Chat <Activity> was hidden: the list's event is not heard
  // then, and a show no longer rebuilds the chat (the history hook keeps its
  // events), so rebuild it on that show, as every show did before. Runs on
  // mount and on each show only; the list rarely changes.
  const blockedAddressesSeenRef = useRef<unknown>(undefined);
  useEffect(() => {
    const blocked = jotaiStore.get(blockedAddressesAtom);
    const seen = blockedAddressesSeenRef.current;
    blockedAddressesSeenRef.current = blocked;
    if (seen === undefined || seen === blocked || !reticulumChatEnabled) {
      return;
    }
    setReticulumProcessedHistoryKey('');
  }, [jotaiStore, reticulumChatEnabled]);

  useEffect(() => {
    if (!reticulumChatEnabled) {
      setIsGroupNameTruncated(false);
      return;
    }
    const label = groupNameLabelRef.current;
    if (!label) return;
    const updateTruncation = () => {
      setIsGroupNameTruncated(label.scrollWidth > label.clientWidth + 1);
    };
    updateTruncation();
    const observer = new ResizeObserver(updateTruncation);
    observer.observe(label);
    return () => observer.disconnect();
  }, [reticulumChatEnabled, selectedGroupName]);

  const reticulumChatQueueId =
    reticulumChatEnabled && selectedGroup
      ? `${selectedGroup}:${selectedReticulumChannelId}`
      : selectedGroup;
  // Each channel keeps its own unsent draft (text, and attachments while the
  // group is open), so it is never sent from another channel. General keeps
  // the group's own key, as does a group chat without channels.
  const composerDraftKey =
    selectedGroup == null
      ? null
      : groupChannelDraftKey(
          selectedGroup,
          reticulumChatEnabled ? selectedReticulumChannelId : null
        );
  // The group's channels with a draft, marked in the channel list.
  const chatDraftKeys = useChatDraftKeys(myAddress);
  const draftChannelIds = useMemo(
    () =>
      selectedGroup == null
        ? new Set<string>()
        : groupDraftChannelIds(chatDraftKeys, selectedGroup),
    [chatDraftKeys, selectedGroup]
  );
  // The phone channel list reaches the bottom of the screen: the floating
  // Home/Apps/Chat buttons step aside while it is open on the chat shown.
  useCoverMobileTabBar(
    isMobile && reticulumChatEnabled && reticulumChannelSidebarOpen && isActive
  );
  // Android Back closes that list, as a tap on the dimmed chat does, before
  // it can leave the group; with the list closed, Back leaves as before.
  useAndroidBack(
    () => {
      setReticulumChannelSidebarOpen(false);
      return true;
    },
    {
      priority: BACK_PRIORITY.overlay,
      enabled: Boolean(
        isMobile &&
        reticulumChatEnabled &&
        reticulumChannelSidebarOpen &&
        isActive
      ),
    }
  );
  const reticulumChatEnabledRef = useRef(false);
  const [, forceUpdate] = useReducer((x) => x + 1, 0);
  const lastReadTimestamp = useRef(null);
  const handleUpdateRef = useRef(null);
  const iframeRef = useRef(null);
  const appliedReticulumEventIdsRef = useRef<Set<string>>(new Set());
  // The payload state each applied event had, so one that opens later (or
  // can't be read any more) is converted again.
  const appliedReticulumPayloadStatesRef = useRef<Map<string, string>>(
    new Map()
  );
  const reticulumInitialHistoryBatchSequenceRef = useRef(0);
  const appliedReticulumChannelMetadataEventIdsRef = useRef<Set<string>>(
    new Set()
  );
  const reticulumEventContextRef = useRef('');
  reticulumEventContextRef.current = `${selectedGroup || ''}:${
    selectedReticulumChannelId || DEFAULT_RETICULUM_CHANNEL_ID
  }:${reticulumVisibilityChange?.revision || 0}:${reticulumHistoryWindowRevision}`;
  const reticulumTypingStopTimerRef = useRef<ReturnType<
    typeof setTimeout
  > | null>(null);
  const reticulumTypingActiveRef = useRef(false);
  // Only the open group's per-channel badge fields: a refresh that changes
  // another group does not re-render the open chat.
  const reticulumOpenGroupSummary = useReticulumOpenGroupSummary(selectedGroup);
  // Read only for the Q-Manager popup, so followed only while it is open.
  const windowSize = useWindowSizeWhileOpen(isOpenQManager === true);
  const [qManagerSize, setQManagerSize] = useState(() => {
    const maxWidth =
      typeof window !== 'undefined'
        ? Math.max(Q_MANAGER_MIN_WIDTH, window.innerWidth)
        : 800;
    const maxHeight =
      typeof window !== 'undefined'
        ? Math.max(Q_MANAGER_MIN_HEIGHT, window.innerHeight - appHeighOffset)
        : 600;
    return {
      width: Math.min(
        maxWidth,
        Math.max(
          Q_MANAGER_MIN_WIDTH,
          qManagerPopupSize?.width ?? Q_MANAGER_DEFAULT_WIDTH
        )
      ),
      height: Math.min(
        maxHeight,
        Math.max(
          Q_MANAGER_MIN_HEIGHT,
          qManagerPopupSize?.height ?? Q_MANAGER_DEFAULT_HEIGHT
        )
      ),
    };
  });
  const qManagerSizeRef = useRef(qManagerSize);
  qManagerSizeRef.current = qManagerSize;
  const [isResizingQManager, setIsResizingQManager] = useState(false);
  const qManagerResizeInitialSizeRef = useRef(qManagerSize);

  const { t } = useTranslation([
    'auth',
    'core',
    'group',
    'question',
    'reticulum',
    'tutorial',
  ]);

  const maxQManagerWidth = Math.max(Q_MANAGER_MIN_WIDTH, windowSize.width);
  const maxQManagerHeight = Math.max(
    Q_MANAGER_MIN_HEIGHT,
    windowSize.height - appHeighOffset
  );

  const clampQManagerSize = useCallback(
    (size: { width: number; height: number }) => ({
      width: Math.min(
        maxQManagerWidth,
        Math.max(Q_MANAGER_MIN_WIDTH, size.width)
      ),
      height: Math.min(
        maxQManagerHeight,
        Math.max(Q_MANAGER_MIN_HEIGHT, size.height)
      ),
    }),
    [maxQManagerWidth, maxQManagerHeight]
  );

  const qManagerPosition = useMemo(() => {
    const anchorBottom = qManagerAnchorRect?.bottom ?? appHeighOffset + 50;
    const anchorCenter =
      qManagerAnchorRect !== null
        ? qManagerAnchorRect.left + qManagerAnchorRect.width / 2
        : windowSize.width - 120;
    return {
      x: Math.max(
        8,
        Math.min(
          windowSize.width - qManagerSize.width - 8,
          anchorCenter - qManagerSize.width / 2
        )
      ),
      y: Math.max(
        appHeighOffset + 8,
        Math.min(windowSize.height - qManagerSize.height - 8, anchorBottom + 8)
      ),
    };
  }, [
    windowSize.width,
    windowSize.height,
    qManagerSize.width,
    qManagerSize.height,
    qManagerAnchorRect,
  ]);

  useEffect(() => {
    reticulumChatEnabledRef.current = reticulumChatEnabled;
  }, [reticulumChatEnabled]);

  // The saved size (else the current one), kept within the window before
  // the paint; an unchanged size is not set again (see the hook).
  useClampedPopupSize(
    qManagerSizeRef,
    setQManagerSize,
    clampQManagerSize,
    qManagerPopupSize
  );

  const handleQManagerResizeStart = useCallback(() => {
    qManagerResizeInitialSizeRef.current = qManagerSize;
    setIsResizingQManager(true);
  }, [qManagerSize]);

  const handleQManagerResize = useCallback(
    (
      _event,
      _direction,
      _elementRef,
      delta: { width: number; height: number }
    ) => {
      const initialSize = qManagerResizeInitialSizeRef.current;
      setQManagerSize(
        clampQManagerSize({
          width: initialSize.width + delta.width,
          height: initialSize.height + delta.height,
        })
      );
    },
    [clampQManagerSize]
  );

  const handleQManagerResizeStop = useCallback(
    (_event, _direction, elementRef: HTMLElement) => {
      const nextSize = clampQManagerSize({
        width: elementRef.offsetWidth,
        height: elementRef.offsetHeight,
      });

      setQManagerSize(nextSize);
      setQManagerPopupSize(nextSize);
      setIsResizingQManager(false);
    },
    [clampQManagerSize, setQManagerPopupSize]
  );

  const getTimestampEnterChat = async (selectedGroup) => {
    try {
      return new Promise((res, rej) => {
        window
          .sendMessage('getTimestampEnterChat')
          .then((response) => {
            if (!response?.error) {
              if (response && selectedGroup) {
                lastReadTimestamp.current =
                  response[selectedGroup] || undefined;
                window
                  .sendMessage('addTimestampEnterChat', {
                    timestamp: Date.now(),
                    groupId: selectedGroup,
                  })
                  .catch((error) => {
                    console.error(
                      'Failed to add timestamp:',
                      error.message || 'An error occurred'
                    );
                  });

                setTimeout(() => {
                  getTimestampEnterChatParent();
                }, 600);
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
      console.log(error);
    }
  };

  useEffect(() => {
    if (!selectedGroup || !isActive) return;
    getTimestampEnterChat(selectedGroup);
  }, [selectedGroup, isActive]);

  useEffectOnKeyChange(String(selectedGroup ?? ''), () => {
    // A channel selection belongs to the group, not to the asynchronous
    // Reticulum-enabled probe. The Reticulum and legacy ChatGroup instances
    // are mounted separately when that mode changes, so resetting here on a
    // late mode update only overrides a channel the reader already selected.
    // Nor on showing the parked Chat section again: same group, same channel.
    reticulumChannelRefreshSeqRef.current += 1;
    setReticulumChannels([]);
    setReticulumCategories([]);
    setReticulumChannelMetadataVisibleGroupId('');
    reticulumChannelSnapshotGroupIdRef.current = '';
    const openingChannelId = reticulumChannelToOpen(
      myAddress,
      selectedGroup,
      notificationReticulumChannelId
    );
    reticulumDraftChannelOpeningRef.current =
      openingChannelId === DEFAULT_RETICULUM_CHANNEL_ID
        ? null
        : { groupKey: String(selectedGroup), channelId: openingChannelId };
    setSelectedReticulumChannelId(openingChannelId);
    setReticulumChannelSettingsOpen(false);
    setEditingReticulumChannel(null);
  });

  const refreshReticulumChannels = useCallback(async (): Promise<boolean> => {
    const groupId = Number(selectedGroup);
    const refreshSeq = ++reticulumChannelRefreshSeqRef.current;
    if (!Number.isInteger(groupId) || groupId <= 0) {
      setReticulumChannels([]);
      setReticulumCategories([]);
      setReticulumChannelStateGroupId('');
      setReticulumChannelMetadataVisibleGroupId('');
      reticulumChannelSnapshotGroupIdRef.current = '';
      setSelectedReticulumChannelId(DEFAULT_RETICULUM_CHANNEL_ID);
      return false;
    }
    const metadata =
      await window.reticulumChat?.getChannelMetadataBundle?.(groupId);
    const parsedChannels = Array.isArray(metadata?.channels)
      ? (metadata.channels as ReticulumGroupChannel[])
      : [];
    const parsedCategories = Array.isArray(metadata?.categories)
      ? (metadata.categories as ReticulumGroupCategory[])
      : [];
    if (reticulumChannelRefreshSeqRef.current !== refreshSeq) return false;
    // Do not briefly render the synthetic fallback channels while metadata is
    // still arriving; it produces a misleading default-category selection.
    if (parsedChannels.length === 0) return false;
    reticulumChannelSnapshotGroupIdRef.current = String(groupId);
    setReticulumChannelStateGroupId(String(groupId));
    const availableChannels = parsedChannels.filter(
      (channel) => !channel.archived
    );
    setReticulumCategories((previous) =>
      keepEqualReticulumCategories(previous, parsedCategories)
    );
    setReticulumChannels((previous) =>
      keepEqualReticulumChannels(previous, availableChannels)
    );
    const metadataReady = metadata?.ready === true;
    // The channel a draft opened stays while only a stand-in layout is in.
    const opening = reticulumDraftChannelOpeningRef.current;
    setSelectedReticulumChannelId((current) =>
      availableChannels.some((channel) => channel.channelId === current) ||
      (!metadataReady &&
        opening?.groupKey === String(groupId) &&
        opening.channelId === current)
        ? current
        : (availableChannels.find(
            (channel) => channel.channelId === DEFAULT_RETICULUM_CHANNEL_ID
          )?.channelId ??
          availableChannels[0]?.channelId ??
          DEFAULT_RETICULUM_CHANNEL_ID)
    );
    if (metadataReady) {
      setReticulumChannelMetadataVisibleGroupId(String(groupId));
    }
    return metadataReady;
  }, [selectedGroup]);

  useEffect(() => {
    if (!reticulumChatEnabled || !selectedGroup) return;
    const groupId = Number(selectedGroup);
    if (!Number.isInteger(groupId) || groupId <= 0) return;
    let cancelled = false;

    void (async () => {
      const retryDelays = [0, ...RETICULUM_CHANNEL_LOAD_RETRY_DELAYS_MS];
      let lastError: unknown = null;
      let subscriptionRequested = false;
      for (const delayMs of retryDelays) {
        if (delayMs > 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
        }
        if (cancelled) return;

        try {
          // Subscription establishes the local group hint before membership-backed
          // channel read. Once accepted, avoid repeating its projection repair
          // and sync scheduling work while merely polling for the snapshot.
          if (!subscriptionRequested) {
            await window.reticulumChat?.subscribeGroup?.(groupId);
            subscriptionRequested = true;
          }
          if (cancelled) return;
          if (await refreshReticulumChannels()) return;
        } catch (error) {
          lastError = error;
        }
      }
      // A group can legitimately have no custom categories. Keep the tree
      // hidden while metadata is settling, then reveal that uncategorized
      // layout only after the bounded retry window completes.
      if (
        !cancelled &&
        reticulumChannelSnapshotGroupIdRef.current === String(groupId)
      ) {
        setReticulumChannelMetadataVisibleGroupId(String(groupId));
      }
      if (!cancelled && lastError) {
        console.warn(
          'Unable to finish loading Reticulum chat channels',
          lastError
        );
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    isReticulumChannelAdmin,
    refreshReticulumChannels,
    reticulumChannelAccessReady,
    reticulumChatEnabled,
    selectedGroup,
  ]);

  useEffect(() => {
    if (!reticulumChatEnabled || !selectedGroup) return;
    const groupId = Number(selectedGroup);
    if (!Number.isInteger(groupId) || groupId <= 0) return;
    const offSummaryChanged = window.reticulumChat?.onSummaryChanged?.(
      (payload) => {
        if (
          payload?.metadataChanged !== true ||
          Number(payload.groupId) !== groupId
        )
          return;
        if (reticulumChannelMetadataRefreshTimerRef.current) {
          clearTimeout(reticulumChannelMetadataRefreshTimerRef.current);
        }
        reticulumChannelMetadataRefreshTimerRef.current = setTimeout(() => {
          reticulumChannelMetadataRefreshTimerRef.current = null;
          void refreshReticulumChannels().catch((error) => {
            console.warn('Unable to refresh Reticulum chat metadata', error);
          });
        }, 50);
      }
    );
    return () => {
      offSummaryChanged?.();
      if (reticulumChannelMetadataRefreshTimerRef.current) {
        clearTimeout(reticulumChannelMetadataRefreshTimerRef.current);
        reticulumChannelMetadataRefreshTimerRef.current = null;
      }
    };
  }, [refreshReticulumChannels, reticulumChatEnabled, selectedGroup]);

  const reticulumChannelSummariesById = useMemo(() => {
    const groupId = Number(selectedGroup);
    if (!Number.isInteger(groupId) || groupId <= 0) {
      return new Map<string, ReticulumChatSummaryAtomEntry>();
    }
    const summary = reticulumOpenGroupSummary;
    const channels = Array.isArray(summary?.channels) ? summary.channels : [];
    const entries: Array<[string, ReticulumChatSummaryAtomEntry]> = [];
    for (const channelSummary of channels) {
      const channelId =
        normalizeReticulumChannelName(channelSummary?.channelId || '') ||
        DEFAULT_RETICULUM_CHANNEL_ID;
      entries.push([channelId, channelSummary]);
    }
    return new Map(entries);
  }, [reticulumOpenGroupSummary, selectedGroup]);

  const selectedReticulumGroupKey = selectedGroup ? String(selectedGroup) : '';
  const reticulumAllChannelsForSelectedGroup =
    reticulumChannelStateGroupId === selectedReticulumGroupKey
      ? reticulumChannels
      : [];
  const reticulumAllCategoriesForSelectedGroup =
    reticulumChannelStateGroupId === selectedReticulumGroupKey
      ? reticulumCategories
      : [];
  // The selected group's key state, from Group's key loader
  // (docs/qchat-encryption.md): sending follows it, and so does who each
  // category is for (below).
  const groupE2eKeyStates = useParkedAtomValue(groupE2eKeyStatesAtom);
  // One object while the selected group's state stays the same (the loader
  // publishes every group's states at once). Also while the group's privacy
  // isn't known yet: the state then carries the engine's record alone, so a
  // group whose sealed events were stored here waits, never plain.
  const groupKeyStateRef = useRef<{
    text: string;
    value: GroupKeyStates[string] | null;
  }>({ text: 'null', value: null });
  const groupKeyState = useMemo(() => {
    const value =
      isPrivate !== false &&
      groupE2eKeyStates.account === myAddress &&
      selectedGroup
        ? (groupE2eKeyStates.states?.[String(selectedGroup)] ?? null)
        : null;
    const text = JSON.stringify(value);
    if (text !== groupKeyStateRef.current.text) {
      groupKeyStateRef.current = { text, value };
    }
    return groupKeyStateRef.current.value;
  }, [groupE2eKeyStates, isPrivate, myAddress, selectedGroup]);
  const reticulumDefaultCategoryMetadata = useMemo(
    () =>
      reticulumAllCategoriesForSelectedGroup.find(
        (category) =>
          category.categoryId === DEFAULT_RETICULUM_CATEGORY_METADATA_ID
      ) || null,
    [reticulumAllCategoriesForSelectedGroup]
  );
  // Who each category is for (groupChannelAudience): admins only once the
  // group has an admin key file and every channel in it is admins only, or
  // it holds none yet. Its settings are sealed for that audience, and in a
  // group that encrypts positions are numbered per audience.
  const reticulumAdminKeyFileExists = adminKeyFileExists(groupKeyState?.a);
  const reticulumCategoryIsAdminsOnly = useCallback(
    (categoryId: string) =>
      !!categoryId &&
      categoryId !== DEFAULT_RETICULUM_CATEGORY_METADATA_ID &&
      isAdminsOnlyCategory({
        channelsInCategory: reticulumAllChannelsForSelectedGroup.filter(
          (channel) => (channel.categoryId || '') === categoryId
        ),
        adminKeyFileExists: reticulumAdminKeyFileExists,
      }),
    [reticulumAdminKeyFileExists, reticulumAllChannelsForSelectedGroup]
  );
  const reticulumRegularCategoriesForSelectedGroup = useMemo(() => {
    const categories = reticulumAllCategoriesForSelectedGroup.filter(
      (category) =>
        category.categoryId !== DEFAULT_RETICULUM_CATEGORY_METADATA_ID
    );
    // Admins see both audiences' categories, put back together.
    return isReticulumChannelAdmin
      ? orderByAudience(categories, (category) =>
          reticulumCategoryIsAdminsOnly(category.categoryId)
        )
      : categories;
  }, [
    isReticulumChannelAdmin,
    reticulumAllCategoriesForSelectedGroup,
    reticulumCategoryIsAdminsOnly,
  ]);
  const isReticulumChannelMetadataVisible =
    reticulumChannelMetadataVisibleGroupId === selectedReticulumGroupKey;
  const reticulumChannelsForSelectedGroup = useMemo(
    () =>
      reticulumAllChannelsForSelectedGroup.filter(
        (channel) =>
          channel.readMode !== RETICULUM_CHANNEL_READ_MODE_ADMINS ||
          isReticulumChannelAdmin
      ),
    [isReticulumChannelAdmin, reticulumAllChannelsForSelectedGroup]
  );
  // The group list's dot can come from a channel other than the one that
  // opens (General): phones then show it on the header's channel opener.
  const reticulumOtherChannelsUnread = useMemo(
    () =>
      getReticulumOtherChannelsUnread(
        reticulumChannelsForSelectedGroup,
        reticulumChannelSummariesById,
        selectedReticulumChannelId
      ),
    [
      reticulumChannelSummariesById,
      reticulumChannelsForSelectedGroup,
      selectedReticulumChannelId,
    ]
  );
  const reticulumCategoriesForSelectedGroup = useMemo(() => {
    if (isReticulumChannelAdmin)
      return reticulumRegularCategoriesForSelectedGroup;
    const visibleCategoryIds = new Set(
      reticulumChannelsForSelectedGroup
        .map((channel) => channel.categoryId)
        .filter((categoryId): categoryId is string => Boolean(categoryId))
    );
    return reticulumRegularCategoriesForSelectedGroup.filter((category) =>
      visibleCategoryIds.has(category.categoryId)
    );
  }, [
    isReticulumChannelAdmin,
    reticulumRegularCategoriesForSelectedGroup,
    reticulumChannelsForSelectedGroup,
  ]);

  useEffect(() => {
    if (!reticulumChatEnabled) return;
    const opening = reticulumDraftChannelOpeningRef.current;
    const layoutKnown =
      isReticulumChannelMetadataVisible && reticulumChannelAccessReady;
    if (opening && layoutKnown) reticulumDraftChannelOpeningRef.current = null;
    if (
      reticulumChannelsForSelectedGroup.some(
        (channel) => channel.channelId === selectedReticulumChannelId
      )
    ) {
      return;
    }
    // Opened in its draft's channel: it stays while the channels load (on a
    // group switch the first render can still hold the last group's channel,
    // before any of this group's channels are in).
    if (
      !layoutKnown &&
      opening?.groupKey === selectedReticulumGroupKey &&
      (opening.channelId === selectedReticulumChannelId ||
        reticulumChannelsForSelectedGroup.length === 0)
    ) {
      return;
    }
    setSelectedReticulumChannelId(
      reticulumChannelsForSelectedGroup.find(
        (channel) => channel.channelId === DEFAULT_RETICULUM_CHANNEL_ID
      )?.channelId ??
        reticulumChannelsForSelectedGroup[0]?.channelId ??
        DEFAULT_RETICULUM_CHANNEL_ID
    );
  }, [
    isReticulumChannelMetadataVisible,
    reticulumChannelAccessReady,
    reticulumChannelsForSelectedGroup,
    reticulumChatEnabled,
    selectedReticulumChannelId,
  ]);

  // A draft left in a channel an admin has deleted since can never be seen or
  // sent again: it goes, so the group keeps no "Draft" mark for it (and does
  // not open in that channel each time).
  useEffect(() => {
    if (!reticulumChatEnabled || !myAddress) return;
    if (!isReticulumChannelMetadataVisible) return;
    const groupId = Number(selectedGroup);
    if (!Number.isInteger(groupId) || groupId <= 0) return;
    const availableIds = new Set(
      reticulumAllChannelsForSelectedGroup.map((channel) => channel.channelId)
    );
    const missingIds = [...draftChannelIds].filter(
      (channelId) =>
        channelId !== DEFAULT_RETICULUM_CHANNEL_ID &&
        !availableIds.has(channelId)
    );
    if (missingIds.length === 0) return;
    let cancelled = false;
    void Promise.resolve(window.reticulumChat?.getChannels?.(groupId, true))
      .then((channels) => {
        if (cancelled || !Array.isArray(channels)) return;
        for (const channel of channels as ReticulumGroupChannel[]) {
          if (channel?.archived && missingIds.includes(channel.channelId)) {
            clearChatDraft(
              myAddress,
              groupChannelDraftKey(groupId, channel.channelId)
            );
          }
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [
    draftChannelIds,
    isReticulumChannelMetadataVisible,
    myAddress,
    reticulumAllChannelsForSelectedGroup,
    reticulumChatEnabled,
    selectedGroup,
  ]);

  const reticulumChannelsByCategory = useMemo(() => {
    const categoryIds = new Set(
      reticulumCategoriesForSelectedGroup.map((category) => category.categoryId)
    );
    const grouped = new Map<string, ReticulumGroupChannel[]>();
    for (const category of reticulumCategoriesForSelectedGroup)
      grouped.set(category.categoryId, []);
    grouped.set('', []);
    for (const channel of reticulumChannelsForSelectedGroup) {
      const categoryId =
        channel.categoryId && categoryIds.has(channel.categoryId)
          ? channel.categoryId
          : '';
      grouped.set(categoryId, [...(grouped.get(categoryId) ?? []), channel]);
    }
    // By position then name; admins-only channels put back at their place
    // among the channels members read (positions are numbered per audience).
    for (const [categoryId, channels] of grouped.entries()) {
      grouped.set(
        categoryId,
        orderByAudience<ReticulumGroupChannel>(channels, isAdminsOnlyChannel)
      );
    }
    return grouped;
  }, [reticulumCategoriesForSelectedGroup, reticulumChannelsForSelectedGroup]);
  const reticulumDefaultCategoryChannels =
    reticulumChannelsByCategory.get('') ?? [];
  const reticulumDefaultCategoryHasProtectedChannels =
    reticulumDefaultCategoryChannels.some((channel) =>
      isReticulumSystemChannelId(channel.channelId)
    );
  // The reader's notification choices for this group (mutes, hiding muted
  // channels), kept by useNotificationSettingsCache in Group.
  const notificationSettingsCache = useParkedAtomValue(
    notificationSettingsCacheAtom
  );
  const globalNotifForm = useParkedAtomValue(globalNotificationFormAtom);
  const reticulumGroupNotificationStore =
    notificationSettingsCache[String(selectedGroup)];
  // A timed mute ends on its own: draw the list again then, not on a
  // polling tick (this component is large).
  const [reticulumMuteExpiryTick, setReticulumMuteExpiryTick] = useState(0);
  useEffect(() => {
    const next = getNextMuteExpiry(reticulumGroupNotificationStore);
    if (!Number.isFinite(next)) return undefined;
    const timer = window.setTimeout(
      () => setReticulumMuteExpiryTick((tick) => tick + 1),
      // setTimeout's limit; a longer mute re-arms when it fires.
      Math.min(Math.max(0, next - Date.now()) + 250, 2_147_000_000)
    );
    return () => window.clearTimeout(timer);
  }, [reticulumGroupNotificationStore, reticulumMuteExpiryTick]);
  const isReticulumChannelMuted = (channelId: string) =>
    reticulumGroupNotificationStore
      ? isScopeMuted(reticulumGroupNotificationStore, undefined, channelId)
      : false;
  const reticulumHideMutedChannels =
    (reticulumGroupNotificationStore?.hideMutedChannels ??
      globalNotifForm.hideMutedChannels) === true;
  // `hideMutedChannels` only hides: the open channel and a muted channel
  // with an unread mention of the reader stay in the list.
  const visibleReticulumChannels = (channels: ReticulumGroupChannel[]) =>
    reticulumHideMutedChannels
      ? channels.filter((channel) => {
          if (!isReticulumChannelMuted(channel.channelId)) return true;
          if (channel.channelId === selectedReticulumChannelId) return true;
          const summary = reticulumChannelSummariesById.get(channel.channelId);
          return (
            summary?.hasUnreadMention === true ||
            (Number(summary?.mentionCount) || 0) > 0
          );
        })
      : channels;
  // What the channel and section menus' "Mark as read" covers: the channels
  // the list shows under that row.
  const channelMenuHasUnread = reticulumChannelMenuChannel
    ? reticulumChannelSummaryHasUnread(
        reticulumChannelSummariesById.get(reticulumChannelMenuChannel.channelId)
      )
    : false;
  const sectionMenuChannelIds = reticulumCategoryMenuCategory
    ? (
        reticulumChannelsByCategory.get(
          reticulumCategoryMenuCategory.categoryId ===
            DEFAULT_RETICULUM_CATEGORY_METADATA_ID
            ? ''
            : reticulumCategoryMenuCategory.categoryId
        ) ?? []
      ).map((channel) => channel.channelId)
    : [];
  const sectionMenuHasUnread = sectionMenuChannelIds.some((channelId) =>
    reticulumChannelSummaryHasUnread(
      reticulumChannelSummariesById.get(channelId)
    )
  );
  const reticulumDefaultCategoryIsHidden =
    reticulumDefaultCategoryMetadata?.name ===
      HIDDEN_RETICULUM_DEFAULT_CATEGORY_NAME &&
    !reticulumDefaultCategoryHasProtectedChannels;
  const reticulumDefaultCategoryName =
    reticulumDefaultCategoryMetadata &&
    reticulumDefaultCategoryMetadata.name !==
      HIDDEN_RETICULUM_DEFAULT_CATEGORY_NAME
      ? reticulumDefaultCategoryMetadata.name
      : 'Channels';
  const reticulumDefaultCategoryUi = useMemo<ReticulumGroupCategory>(
    () => ({
      categoryId: DEFAULT_RETICULUM_CATEGORY_METADATA_ID,
      groupId: Number(selectedGroup) || 0,
      name: reticulumDefaultCategoryName,
      position: 0,
      createdBy: reticulumDefaultCategoryMetadata?.createdBy || '',
      createdAt: reticulumDefaultCategoryMetadata?.createdAt || 0,
      updatedAt: reticulumDefaultCategoryMetadata?.updatedAt || 0,
    }),
    [
      reticulumDefaultCategoryMetadata?.createdAt,
      reticulumDefaultCategoryMetadata?.createdBy,
      reticulumDefaultCategoryMetadata?.updatedAt,
      reticulumDefaultCategoryName,
      selectedGroup,
    ]
  );

  const selectedReticulumChannel = useMemo(
    () =>
      reticulumChannelsForSelectedGroup.find(
        (channel) => channel.channelId === selectedReticulumChannelId
      ) || null,
    [reticulumChannelsForSelectedGroup, selectedReticulumChannelId]
  );
  const selectedReticulumChannelExpiryDurationMs =
    selectedReticulumChannel?.expiryDurationMs ??
    (selectedReticulumChannelId === DEFAULT_RETICULUM_CHANNEL_ID
      ? TIME_MONTHS_1_IN_MILLISECONDS
      : selectedReticulumChannelId === QORTAL_LAND_RETICULUM_CHANNEL_ID
        ? TIME_DAYS_1_IN_MILLISECONDS
        : undefined);

  // --- End-to-end encrypted sending (docs/qchat-encryption.md) ---
  // The group key state (groupKeyState, above) comes from Group's key
  // loader; the keys new events are sealed with come from the sending-key
  // registry, which changes outside React, so its changes bump a revision.
  const chatKeysLocked = useParkedAtomValue(appLockedAtom);
  const [groupSendingKeysRevision, setGroupSendingKeysRevision] = useState(0);
  useEffect(
    () =>
      subscribeGroupSendingKeys(() => {
        setGroupSendingKeysRevision((revision) => revision + 1);
      }),
    []
  );
  // The latest send inputs, for sends that wait for a newer key and decide
  // again (a publish callback holds the values of its own render).
  const groupSendInputsRef = useRef({
    account: myAddress,
    groupId: Number(selectedGroup),
    isPrivate: isPrivate as boolean | null,
    keyState: groupKeyState,
  });
  groupSendInputsRef.current = {
    account: myAddress,
    groupId: Number(selectedGroup),
    isPrivate: isPrivate as boolean | null,
    keyState: groupKeyState,
  };
  const decideGroupSendNow = useCallback(
    (groupId: number, wantScope: GroupSendScope) => {
      const inputs = groupSendInputsRef.current;
      // The state on hand belongs to another account (switched while this
      // send waited): nothing to decide with, so it waits.
      if (inputs.account !== myAddress) {
        return { mode: 'wait' as const, reason: 'checking' as const };
      }
      // A queued send in a group the chat has left since decides with that
      // group's own state, so it goes to its group as before, or waits there.
      let { isPrivate: groupIsPrivate, keyState } = inputs;
      if (inputs.groupId !== groupId) {
        groupIsPrivate = qortalLandGroupIsPrivate(
          groupId,
          jotaiStore.get(groupsPropertiesAtom)
        );
        const keyStates = jotaiStore.get(groupE2eKeyStatesAtom);
        keyState =
          groupIsPrivate !== false && keyStates?.account === myAddress
            ? (keyStates.states?.[String(groupId)] ?? null)
            : null;
      }
      return decideGroupSend({
        sendSwitchOn: qchatE2eGroupSend,
        isPrivate: groupIsPrivate,
        keyState,
        wantScope,
        account: myAddress,
        groupId,
        locked: isHubLocked(),
        now: Date.now(),
      });
    },
    [jotaiStore, myAddress]
  );
  // When a newer key's wait ends, what a send would do changes by the clock
  // alone: the key update notes look again then.
  const [groupSendClock, setGroupSendClock] = useState(0);
  const groupAwaitingKeyUntil = Math.max(
    Number(groupKeyState?.g?.awaitingKey?.until) || 0,
    Number(groupKeyState?.a?.awaitingKey?.until) || 0
  );
  useEffect(() => {
    const delay = groupAwaitingKeyUntil - Date.now();
    if (!(delay > 0)) return;
    const timer = setTimeout(
      () => setGroupSendClock((tick) => tick + 1),
      Math.min(delay + 50, 2 ** 31 - 1)
    );
    return () => clearTimeout(timer);
  }, [groupAwaitingKeyUntil]);
  const groupE2eEncrypts = useMemo(
    () =>
      groupEncrypts({
        sendSwitchOn: qchatE2eGroupSend,
        isPrivate: isPrivate as boolean | null,
        keyState: groupKeyState,
      }),
    [groupKeyState, isPrivate]
  );
  // "End-to-end encrypted" under the group's name, and its lock in the phone
  // header, as Hub's chat header says it (groupComposerE2eState): with the
  // send switch on, in a private group that encrypts, and not while this
  // account waits for the group key (left out of the newest key file) or no
  // key file was found. Hub's other header states aren't shown here.
  const reticulumGroupShowsEncrypted = useMemo(() => {
    if (!reticulumChatEnabled) return false;
    const groupId = Number(selectedGroup);
    if (!Number.isInteger(groupId) || groupId <= 0) return false;
    const plain = { mode: 'plain' } as const;
    return (
      groupComposerE2eState({
        sendSwitchOn: qchatE2eGroupSend,
        reticulumChatEnabled,
        isAdmin: isReticulumChannelAdmin,
        isPrivate: isPrivate as boolean | null,
        encrypts: groupE2eEncrypts,
        groupKeyState: groupKeyState?.g?.state,
        adminKeyCreatable: false,
        channelAdminsOnly: false,
        composer: plain,
        admin: plain,
        group: previewGroupSend(decideGroupSendNow(groupId, 'g')),
      }).headerStatus === 'encrypted'
    );
    // groupSendingKeysRevision, groupSendClock and chatKeysLocked stand for
    // what the decision reads without naming them.
  }, [
    chatKeysLocked,
    decideGroupSendNow,
    groupE2eEncrypts,
    groupKeyState,
    groupSendClock,
    groupSendingKeysRevision,
    isPrivate,
    isReticulumChannelAdmin,
    reticulumChatEnabled,
    selectedGroup,
  ]);
  // An admin whose group has no admin key yet: no channel is made admins
  // only (its settings are sealed with that key), and the channel dialogs
  // say so rather than wait.
  const reticulumAdminChannelNeedsAdminKey = useMemo(() => {
    if (!reticulumChatEnabled || !isReticulumChannelAdmin) return false;
    const groupId = Number(selectedGroup);
    if (!Number.isInteger(groupId) || groupId <= 0) return false;
    const preview = previewGroupSend(decideGroupSendNow(groupId, 'a'));
    return preview.mode === 'wait' && preview.reason === 'no_admin_key';
    // groupKeyState, isPrivate, groupSendingKeysRevision, groupSendClock and
    // chatKeysLocked stand for what the decision reads without naming them.
  }, [
    chatKeysLocked,
    decideGroupSendNow,
    groupKeyState,
    groupSendClock,
    groupSendingKeysRevision,
    isPrivate,
    isReticulumChannelAdmin,
    reticulumChatEnabled,
    selectedGroup,
  ]);
  /** The channel's expiry when an event is sent (none: undefined). */
  const reticulumChannelExpiryFor = useCallback(
    (channelId: string) => {
      const channel = reticulumAllChannelsForSelectedGroup.find(
        (candidate) => candidate.channelId === channelId
      );
      return (
        channel?.expiryDurationMs ??
        (channelId === DEFAULT_RETICULUM_CHANNEL_ID
          ? TIME_MONTHS_1_IN_MILLISECONDS
          : channelId === QORTAL_LAND_RETICULUM_CHANNEL_ID
            ? TIME_DAYS_1_IN_MILLISECONDS
            : undefined)
      );
    },
    [reticulumAllChannelsForSelectedGroup]
  );
  // The scope a message from the composer would be sealed with: an edit or
  // reply keeps its target's.
  const reticulumComposerScope: GroupSendScope = groupEventScope({
    eventType: onEditMessage ? 'edit' : 'message',
    channelId: selectedReticulumChannelId,
    channelReadMode: selectedReticulumChannel?.readMode,
    targetScope: groupEnvelopeScopeOf(
      onEditMessage ? onEditMessage?.e2eScope : replyMessage?.e2eScope
    ),
  });
  // The composer's message goes to admins only (in a channel only admins
  // read, or as a reply to or edit of an admins-only message) and can be
  // sealed with the admin key now: its placeholder says so, and the wider
  // layout shows the "Admins only" chip beside the send controls.
  const reticulumComposerAdminsOnly = useMemo(() => {
    if (!reticulumChatEnabled || reticulumComposerScope !== 'a') return false;
    const groupId = Number(selectedGroup);
    if (!Number.isInteger(groupId) || groupId <= 0) return false;
    return previewGroupSend(decideGroupSendNow(groupId, 'a')).mode === 'seal';
    // groupKeyState, isPrivate, groupSendingKeysRevision, groupSendClock and
    // chatKeysLocked stand for what the decision reads without naming them.
  }, [
    chatKeysLocked,
    decideGroupSendNow,
    groupKeyState,
    groupSendClock,
    groupSendingKeysRevision,
    isPrivate,
    reticulumChatEnabled,
    reticulumComposerScope,
    selectedGroup,
  ]);
  const reticulumDiscussionThreadScope = useMemo(
    () =>
      discussionThreadScope({
        rootEventId: reticulumDiscussionRootId,
        openedScope: reticulumDiscussionOpenedScope,
        channelMessages: messages,
        discussionMessages: reticulumDiscussionMessages,
      }),
    [
      messages,
      reticulumDiscussionMessages,
      reticulumDiscussionOpenedScope,
      reticulumDiscussionRootId,
    ]
  );
  // What is written in a thread goes to admins only as its send seals it (in
  // a channel only admins read, or under or in an admins-only message) when
  // the admin key can seal it now. The reply box then says so, as the
  // composer does.
  const isReticulumDiscussionAdminsOnly = useCallback(
    (eventType: 'edit' | 'message', targetScope: GroupSendScope | null) => {
      const groupId = Number(selectedGroup);
      if (!reticulumChatEnabled) return false;
      if (!Number.isInteger(groupId) || groupId <= 0) return false;
      const scope = groupEventScope({
        eventType,
        channelId: selectedReticulumChannelId,
        channelReadMode: selectedReticulumChannel?.readMode,
        targetScope,
      });
      return threadReplyE2eState({
        preview: previewGroupSend(decideGroupSendNow(groupId, scope)),
        sendSwitchOn: qchatE2eGroupSend,
        encrypts: groupE2eEncrypts,
        groupId,
        isAdmin: isReticulumChannelAdmin,
        scope,
      }).adminsOnly;
      // groupKeyState, isPrivate, groupSendingKeysRevision, groupSendClock and
      // chatKeysLocked stand for what the decision reads without naming them.
    },
    [
      chatKeysLocked,
      decideGroupSendNow,
      groupE2eEncrypts,
      groupKeyState,
      groupSendClock,
      groupSendingKeysRevision,
      isPrivate,
      isReticulumChannelAdmin,
      reticulumChatEnabled,
      selectedGroup,
      selectedReticulumChannel?.readMode,
      selectedReticulumChannelId,
    ]
  );
  const reticulumDiscussionReplyAdminsOnly = useMemo(
    () =>
      Boolean(reticulumDiscussionRootId) &&
      isReticulumDiscussionAdminsOnly(
        'message',
        discussionAnswerScope(
          reticulumDiscussionThreadScope,
          reticulumDiscussionReplyTo
        )
      ),
    [
      isReticulumDiscussionAdminsOnly,
      reticulumDiscussionReplyTo,
      reticulumDiscussionRootId,
      reticulumDiscussionThreadScope,
    ]
  );
  const isReticulumDiscussionEditAdminsOnly = useCallback(
    (message: any) =>
      isReticulumDiscussionAdminsOnly(
        'edit',
        groupEnvelopeScopeOf(message?.e2eScope)
      ),
    [isReticulumDiscussionAdminsOnly]
  );
  // Why a message from the composer can't go now (null: it can): a wait of
  // the send policy other than a newer key's, or an edit or reply to an
  // encrypted message in a group that doesn't encrypt. Read when Send is
  // pressed, so the draft stays and nothing goes out plain.
  const reticulumComposerBlockedText = useCallback((): string | null => {
    if (!reticulumChatEnabled) return null;
    const groupId = Number(selectedGroup);
    if (!Number.isInteger(groupId) || groupId <= 0) return null;
    const preview = previewGroupSend(
      decideGroupSendNow(groupId, reticulumComposerScope)
    );
    if (preview.mode === 'wait' && preview.reason !== 'awaiting_key') {
      return t(
        reticulumComposerScope === 'a' && preview.reason === 'no_admin_key'
          ? 'group:chat_e2e.send_wait.no_admin_key'
          : `group:chat_e2e.send_wait.${preview.reason}`
      );
    }
    const sealRequired =
      groupEnvelopeScopeOf(
        onEditMessage ? onEditMessage?.e2eScope : replyMessage?.e2eScope
      ) !== null;
    if (preview.mode === 'plain' && sealRequired) {
      return t('group:chat_e2e.seal_failed');
    }
    return null;
    // groupSendingKeysRevision and chatKeysLocked stand for the registry and
    // the lock, which the decision reads without naming them.
  }, [
    chatKeysLocked,
    decideGroupSendNow,
    groupSendingKeysRevision,
    onEditMessage,
    replyMessage,
    reticulumChatEnabled,
    reticulumComposerScope,
    selectedGroup,
    t,
  ]);

  // The expiry chosen last in a channel stays its choice (per account,
  // group and channel) until changed; an edit keeps the post's own.
  const preferredReticulumMessageExpiryDurationMs = useCallback(
    () =>
      resolveReticulumPreferredMessageExpiryDurationMs(
        loadReticulumMessageExpiryPreference(
          myAddress,
          selectedGroup,
          selectedReticulumChannelId
        ),
        selectedReticulumChannelExpiryDurationMs
      ),
    [
      myAddress,
      selectedGroup,
      selectedReticulumChannelExpiryDurationMs,
      selectedReticulumChannelId,
    ]
  );

  useEffect(() => {
    setReticulumMessageExpiryDurationMs(
      onEditMessage ? undefined : preferredReticulumMessageExpiryDurationMs()
    );
  }, [onEditMessage, preferredReticulumMessageExpiryDurationMs]);

  const handleReticulumExpiryChange = useCallback(
    (durationMs: number | null | undefined) => {
      saveReticulumMessageExpiryPreference(
        myAddress,
        selectedGroup,
        durationMs,
        selectedReticulumChannelId
      );
      setReticulumMessageExpiryDurationMs(durationMs);
    },
    [myAddress, selectedGroup, selectedReticulumChannelId]
  );
  const reticulumVisibleChannelIds = useMemo(
    () =>
      new Set(
        reticulumChannelsForSelectedGroup.map((channel) =>
          normalizeReticulumChannelName(channel.channelId)
        )
      ),
    [reticulumChannelsForSelectedGroup]
  );
  const reticulumVisibleChannelNameById = useMemo(() => {
    const entries: Array<[string, string]> =
      reticulumChannelsForSelectedGroup.map((channel) => [
        normalizeReticulumChannelName(channel.channelId),
        channel.name || channel.channelId,
      ]);
    return new Map(entries);
  }, [reticulumChannelsForSelectedGroup]);
  const reticulumChannelLinkAccess = useMemo(
    () => ({
      groupId: Number(selectedGroup),
      ready:
        Number.isInteger(Number(selectedGroup)) &&
        Number(selectedGroup) > 0 &&
        isReticulumChannelMetadataVisible,
      visibleChannelNameById: reticulumVisibleChannelNameById,
    }),
    [
      isReticulumChannelMetadataVisible,
      reticulumVisibleChannelNameById,
      selectedGroup,
    ]
  );
  const reticulumMemberNameByAddress = useMemo(() => {
    const entries = groupMentionMembers
      .filter((member) => member.address)
      .map((member) => [
        member.address,
        member.name || shortenReticulumAddress(member.address),
      ]);
    if (myAddress && myName) entries.push([myAddress, myName]);
    return new Map(entries);
  }, [groupMentionMembers, myAddress, myName]);

  useEffect(() => {
    const groupId = Number(selectedGroup);
    if (
      !reticulumChatEnabled ||
      !Number.isInteger(groupId) ||
      groupId <= 0 ||
      !window.reticulumChat?.getCalendarEvents
    ) {
      setReticulumCalendarSystemOccurrences([]);
      return;
    }

    let cancelled = false;
    const refresh = async () => {
      const now = Date.now();
      try {
        const occurrences = await window.reticulumChat.getCalendarEvents(
          groupId,
          now - RETICULUM_CALENDAR_SYSTEM_RANGE_MS,
          now + RETICULUM_CALENDAR_SYSTEM_RANGE_MS
        );
        if (!cancelled) {
          setReticulumCalendarSystemOccurrences(occurrences);
          setReticulumCalendarSystemNow(now);
        }
      } catch {
        if (!cancelled) setReticulumCalendarSystemOccurrences([]);
      }
    };

    void refresh();
    const unsubscribe = window.reticulumChat.onCalendarChanged?.((payload) => {
      if (Number(payload?.groupId) === groupId) void refresh();
    });

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [reticulumChatEnabled, selectedGroup]);

  useEffect(() => {
    if (
      reticulumChatEnabled &&
      selectedReticulumChannelId === DEFAULT_RETICULUM_CHANNEL_ID
    ) {
      setReticulumCalendarSystemNow(Date.now());
    }
  }, [reticulumChatEnabled, selectedReticulumChannelId]);

  useEffect(() => {
    if (
      !reticulumChatEnabled ||
      selectedReticulumChannelId !== DEFAULT_RETICULUM_CHANNEL_ID ||
      reticulumCalendarSystemOccurrences.length === 0
    ) {
      return;
    }

    const nextBoundary = reticulumCalendarSystemOccurrences.reduce(
      (closest, occurrence) => {
        const boundaries = [
          occurrence.occurrenceStart - RETICULUM_CALENDAR_TEN_MINUTES_MS,
          occurrence.occurrenceStart,
        ];
        for (const boundary of boundaries) {
          if (
            boundary > reticulumCalendarSystemNow &&
            (closest === null || boundary < closest)
          ) {
            closest = boundary;
          }
        }
        return closest;
      },
      null as number | null
    );
    if (nextBoundary === null) return;

    const delay = Math.min(
      RETICULUM_CALENDAR_TIMER_MAX_DELAY_MS,
      Math.max(0, nextBoundary - Date.now() + 25)
    );
    const timer = window.setTimeout(() => {
      setReticulumCalendarSystemNow(Date.now());
    }, delay);
    return () => window.clearTimeout(timer);
  }, [
    reticulumCalendarSystemNow,
    reticulumCalendarSystemOccurrences,
    reticulumChatEnabled,
    selectedReticulumChannelId,
  ]);

  const reticulumCalendarSystemMessages = useMemo(() => {
    if (
      !reticulumChatEnabled ||
      selectedReticulumChannelId !== DEFAULT_RETICULUM_CHANNEL_ID
    ) {
      return [];
    }

    const groupId = Number(selectedGroup);
    const groupName = selectedGroupName || 'Group';
    const buildMessage = (
      occurrence: ReticulumCalendarOccurrence,
      kind: 'ten-minutes' | 'started',
      timestamp: number,
      html: string
    ) => {
      const signature = `calendar-system:${kind}:${occurrence.occurrenceId}`;
      const qchatSystem = {
        type: `calendar-event-${kind}`,
        groupId,
        groupName,
        groupAvatarOwnerName: selectedGroupAvatarOwnerName,
        eventId: occurrence.eventId,
        occurrenceId: occurrence.occurrenceId,
      };
      return {
        signature,
        id: signature,
        groupId,
        channelId: DEFAULT_RETICULUM_CHANNEL_ID,
        sender: '__qortal_calendar_system__',
        senderName: groupName,
        timestamp,
        eventType: 'calendar_system',
        reticulumChat: true,
        syntheticReticulumCalendarSystem: true,
        qchatSystem,
        decryptedData: { messageText: html, qchatSystem },
        message: html,
        messageText: html,
        text: html,
        isNotEncrypted: true,
        unread: false,
      };
    };

    const messages: any[] = [];
    for (const occurrence of reticulumCalendarSystemOccurrences) {
      const creatorName =
        reticulumMemberNameByAddress.get(occurrence.creatorAddress) ||
        shortenReticulumAddress(occurrence.creatorAddress);
      const creator = escapeReticulumMessageHtml(creatorName);
      const title = escapeReticulumMessageHtml(occurrence.title);
      const description = escapeReticulumMessageHtml(
        occurrence.description || 'Not specified'
      );

      if (
        reticulumCalendarSystemNow >=
        occurrence.occurrenceStart - RETICULUM_CALENDAR_TEN_MINUTES_MS
      ) {
        messages.push(
          buildMessage(
            occurrence,
            'ten-minutes',
            occurrence.occurrenceStart - RETICULUM_CALENDAR_TEN_MINUTES_MS,
            `<p><strong>${creator}'s Event will start in 10 minutes.</strong><br><strong>Details</strong><br>Title: ${title}<br>Description: ${description}</p>`
          )
        );
      }

      if (reticulumCalendarSystemNow >= occurrence.occurrenceStart) {
        messages.push(
          buildMessage(
            occurrence,
            'started',
            occurrence.occurrenceStart,
            `<p><strong>${creator}'s Event has begun!</strong><br><strong>Details</strong><br>Title: ${title}<br>Description: ${description}</p>`
          )
        );
      }
    }
    return messages;
  }, [
    reticulumCalendarSystemNow,
    reticulumCalendarSystemOccurrences,
    reticulumChatEnabled,
    selectedGroupAvatarOwnerName,
    reticulumMemberNameByAddress,
    selectedGroup,
    selectedGroupName,
    selectedReticulumChannelId,
  ]);

  const renderedMessages = useMemo(
    () =>
      reticulumCalendarSystemMessages.length
        ? [...messages, ...reticulumCalendarSystemMessages]
        : messages,
    [messages, reticulumCalendarSystemMessages]
  );

  const reticulumMentionUsers = useMemo(() => {
    const users: Record<
      string,
      { address: string; name?: string; role?: 'admin' | 'owner' }
    > = {};
    for (const member of groupMentionMembers) {
      if (!member.address) continue;
      const displayName =
        member.name || shortenReticulumAddress(member.address);
      users[displayName.toLowerCase()] = {
        address: member.address,
        name: displayName,
        role: member.role,
      };
      users[member.address.toLowerCase()] = {
        address: member.address,
        name: displayName,
        role: member.role,
      };
    }
    if (myAddress) {
      const displayName = myName || shortenReticulumAddress(myAddress);
      const role = groupMentionMembers.find(
        (member) => member.address === myAddress
      )?.role;
      users[displayName.toLowerCase()] = {
        address: myAddress,
        name: displayName,
        role,
      };
      users[myAddress.toLowerCase()] = {
        address: myAddress,
        name: displayName,
        role,
      };
    }
    return users;
  }, [groupMentionMembers, myAddress, myName]);

  const reticulumMemberJoinedByAddress = useMemo(() => {
    const joinedByAddress: Record<string, number> = {};
    for (const member of groupMentionMembers) {
      const joined = Number(member.joined);
      if (member.address && Number.isFinite(joined) && joined > 0) {
        joinedByAddress[member.address] = joined;
      }
    }
    return joinedByAddress;
  }, [groupMentionMembers]);

  const loadActiveReticulumGroupSilences = useCallback(async () => {
    const groupId = Number(selectedGroup);
    if (
      !reticulumChatEnabled ||
      !myAddress ||
      !Number.isInteger(groupId) ||
      groupId <= 0 ||
      !window.reticulumChat?.listSilences
    ) {
      return [];
    }
    const silences = await window.reticulumChat.listSilences(
      myAddress,
      'group',
      groupId
    );
    return silences.filter(
      (silence): silence is ReticulumSilenceState =>
        silence.active && silence.scopeId === String(groupId)
    );
  }, [myAddress, reticulumChatEnabled, selectedGroup]);

  const setReticulumHiddenAuthorsFromSilences = useCallback(
    (silences: ReticulumSilenceState[]) => {
      const groupId = Number(selectedGroup);
      const nextHiddenAuthors =
        Number.isInteger(groupId) && groupId > 0
          ? activeReticulumHiddenAuthorsForGroup(silences, groupId)
          : new Set<string>();
      setReticulumHiddenAuthorAddresses((current) =>
        areStringSetsEqual(current, nextHiddenAuthors)
          ? current
          : nextHiddenAuthors
      );
    },
    [selectedGroup]
  );

  const isReticulumHiddenAuthor = useCallback(
    (address: unknown) => {
      const normalizedAddress = normalizeReticulumHideAddress(address);
      return (
        Boolean(normalizedAddress) &&
        reticulumHiddenAuthorAddresses.has(normalizedAddress)
      );
    },
    [reticulumHiddenAuthorAddresses]
  );

  const filterReticulumVisibleMessages = useCallback(
    <T extends { sender?: unknown }>(items: T[]): T[] =>
      items.filter((item) => !isReticulumHiddenAuthor(item?.sender)),
    [isReticulumHiddenAuthor]
  );

  const reticulumReactionReferences = useMemo(() => {
    if (!reticulumChatEnabled) return {};
    return projectReticulumReactionReferences(
      reticulumChatEvents.filter(
        (event: any) =>
          !isChatSenderBlocked({ sender: event?.authorAddress }) &&
          !isReticulumHiddenAuthor(event?.authorAddress)
      )
    );
  }, [
    isChatSenderBlocked,
    isReticulumHiddenAuthor,
    reticulumChatEnabled,
    reticulumChatEvents,
  ]);
  const renderedChatReferences = useMemo(() => {
    if (!reticulumChatEnabled) return chatReferences;
    const next: Record<string, any> = {};
    for (const [targetEventId, reference] of Object.entries(
      chatReferences as Record<string, any>
    )) {
      const { reactions: _incrementalReactions, ...otherReferenceState } =
        reference || {};
      const projectedReactions =
        reticulumReactionReferences[targetEventId]?.reactions;
      if (projectedReactions || Object.keys(otherReferenceState).length > 0) {
        next[targetEventId] = {
          ...otherReferenceState,
          ...(projectedReactions ? { reactions: projectedReactions } : {}),
        };
      }
    }
    for (const [targetEventId, reference] of Object.entries(
      reticulumReactionReferences
    )) {
      if (!next[targetEventId]) next[targetEventId] = reference;
    }
    return next;
  }, [chatReferences, reticulumChatEnabled, reticulumReactionReferences]);

  useEffect(() => {
    let cancelled = false;
    const groupId = Number(selectedGroup);
    if (!reticulumChatEnabled || !Number.isInteger(groupId) || groupId <= 0) {
      setReticulumHiddenAuthorAddresses((current) =>
        current.size === 0 ? current : new Set<string>()
      );
      return;
    }
    void loadActiveReticulumGroupSilences()
      .then((silences) => {
        if (cancelled) return;
        setReticulumHiddenAuthorsFromSilences(silences);
      })
      .catch((error) => {
        if (cancelled) return;
        console.error('[ReticulumChat] Failed to load hidden users:', error);
      });
    return () => {
      cancelled = true;
    };
  }, [
    loadActiveReticulumGroupSilences,
    reticulumChatEnabled,
    selectedGroup,
    setReticulumHiddenAuthorsFromSilences,
  ]);

  useEffect(() => {
    const groupId = Number(selectedGroup);
    if (!reticulumChatEnabled || !Number.isInteger(groupId) || groupId <= 0)
      return;
    return window.reticulumChat?.onSilenceChanged?.((payload) => {
      // Someone blocked is on the block list, not among the hidden members.
      if (payload.blocked) return;
      if (
        payload.scopeType === 'group' &&
        Number(payload.scopeId) === groupId
      ) {
        const targetAddress = normalizeReticulumHideAddress(
          payload.targetAddress
        );
        if (targetAddress) {
          setReticulumHiddenAuthorAddresses((current) => {
            const next = new Set(current);
            if (payload.active) {
              next.add(targetAddress);
            } else {
              next.delete(targetAddress);
            }
            return areStringSetsEqual(current, next) ? current : next;
          });
        }
      }
    });
  }, [reticulumChatEnabled, selectedGroup]);

  const reticulumHiddenUsersForSelectedGroup = useMemo(
    () =>
      [...reticulumHiddenAuthorAddresses]
        .map((address) => {
          const member = groupMentionMembers.find(
            (candidate) => candidate.address === address
          );
          return {
            address,
            name:
              member?.name ||
              reticulumMemberNameByAddress.get(address) ||
              address,
          };
        })
        .sort((left, right) => left.name.localeCompare(right.name)),
    [
      groupMentionMembers,
      reticulumHiddenAuthorAddresses,
      reticulumMemberNameByAddress,
    ]
  );

  const unhideReticulumGroupUser = useCallback(
    async (address: string) => {
      const groupId = Number(selectedGroup);
      if (
        reticulumUnhidingAddress ||
        !myAddress ||
        !Number.isInteger(groupId) ||
        groupId <= 0 ||
        !window.reticulumChat?.clearSilence
      ) {
        return;
      }
      setReticulumUnhidingAddress(address);
      setReticulumHiddenUsersError('');
      try {
        const result = await window.reticulumChat.clearSilence(
          myAddress,
          address,
          'group',
          groupId
        );
        if (!result?.success) {
          throw new Error(result?.error || 'Unable to unhide user');
        }
        setReticulumHiddenAuthorAddresses((current) => {
          if (!current.has(address)) return current;
          const next = new Set(current);
          next.delete(address);
          return next;
        });
      } catch (error) {
        setReticulumHiddenUsersError(
          error instanceof Error ? error.message : 'Unable to unhide user'
        );
      } finally {
        setReticulumUnhidingAddress('');
      }
    },
    [myAddress, reticulumUnhidingAddress, selectedGroup]
  );

  const reticulumSearchAuthorOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const member of groupMentionMembers) {
      if (member.address && !isReticulumHiddenAuthor(member.address))
        map.set(member.address, member.name || member.address);
    }
    for (const message of messages) {
      if (message?.sender) {
        map.set(
          message.sender,
          message.senderName ||
            reticulumMemberNameByAddress.get(message.sender) ||
            message.sender
        );
      }
    }
    if (myAddress) map.set(myAddress, myName || myAddress);
    return [...map.entries()]
      .map(([address, name]) => ({ address, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [
    groupMentionMembers,
    isReticulumHiddenAuthor,
    messages,
    myAddress,
    myName,
    reticulumMemberNameByAddress,
  ]);
  const reticulumSearchActiveFilterCount = useMemo(() => {
    return [
      reticulumSearchChannelFilter !== RETICULUM_SEARCH_CHANNEL_CURRENT,
      Boolean(reticulumSearchAuthorFilter),
      reticulumSearchHasFilter !== RETICULUM_SEARCH_HAS_ANY,
      Boolean(reticulumSearchAfterDate),
      Boolean(reticulumSearchBeforeDate),
      reticulumSearchSort !== 'relevance',
    ].filter(Boolean).length;
  }, [
    reticulumSearchAfterDate,
    reticulumSearchAuthorFilter,
    reticulumSearchBeforeDate,
    reticulumSearchChannelFilter,
    reticulumSearchHasFilter,
    reticulumSearchSort,
  ]);
  const reticulumSearchChannelFilterLabel = useMemo(() => {
    if (reticulumSearchChannelFilter === RETICULUM_SEARCH_CHANNEL_CURRENT) {
      const selectedChannelName =
        reticulumVisibleChannelNameById.get(selectedReticulumChannelId) ||
        selectedReticulumChannelId;
      return `#${selectedChannelName}`;
    }
    if (reticulumSearchChannelFilter === RETICULUM_SEARCH_CHANNEL_ALL) {
      return 'All channels';
    }
    return `#${
      reticulumVisibleChannelNameById.get(reticulumSearchChannelFilter) ||
      reticulumSearchChannelFilter
    }`;
  }, [
    reticulumSearchChannelFilter,
    reticulumVisibleChannelNameById,
    selectedReticulumChannelId,
  ]);
  const reticulumSearchAuthorFilterLabel = useMemo(() => {
    if (!reticulumSearchAuthorFilter) return 'Anyone';
    return (
      reticulumSearchAuthorOptions.find(
        (author) => author.address === reticulumSearchAuthorFilter
      )?.name || reticulumSearchAuthorFilter
    );
  }, [reticulumSearchAuthorFilter, reticulumSearchAuthorOptions]);
  const reticulumSearchHasFilterLabel = t(
    reticulumSearchHasFilter === RETICULUM_SEARCH_HAS_ATTACHMENT
      ? 'reticulum:search.has.attachment'
      : reticulumSearchHasFilter === RETICULUM_SEARCH_HAS_LINK
        ? 'reticulum:search.has.link'
        : 'reticulum:search.has.any',
    { postProcess: 'capitalizeFirstChar' }
  );
  const reticulumSearchSortLabel = t(
    reticulumSearchSort === 'newest'
      ? 'reticulum:search.sort.newest'
      : reticulumSearchSort === 'oldest'
        ? 'reticulum:search.sort.oldest'
        : 'reticulum:search.sort.relevance',
    { postProcess: 'capitalizeFirstChar' }
  );
  const reticulumSearchDateFilterLabel =
    reticulumSearchAfterDate || reticulumSearchBeforeDate
      ? t('reticulum:search.date_range', {
          after: reticulumSearchAfterDate || t('reticulum:search.date_any'),
          before: reticulumSearchBeforeDate || t('reticulum:search.date_any'),
        })
      : t('group:chat_group.any_time');
  const searchChipSx = reticulumSearchChipSx(theme, isMobile);
  const reticulumSearchVisiblePageNumbers = useMemo(() => {
    const pages = new Set<number>([0, reticulumSearchPage]);
    if (reticulumSearchPage > 0) pages.add(reticulumSearchPage - 1);
    if (reticulumSearchHasNextPage) pages.add(reticulumSearchPage + 1);
    return [...pages].sort((a, b) => a - b);
  }, [reticulumSearchHasNextPage, reticulumSearchPage]);
  const clearReticulumSearchFilters = useCallback(() => {
    setReticulumSearchChannelFilter(RETICULUM_SEARCH_CHANNEL_CURRENT);
    setReticulumSearchAuthorFilter('');
    setReticulumSearchHasFilter(RETICULUM_SEARCH_HAS_ANY);
    setReticulumSearchAfterDate('');
    setReticulumSearchBeforeDate('');
    setReticulumSearchSort('relevance');
  }, []);
  const openReticulumSearchFilterMenu = useCallback(
    (
      menu: 'in' | 'from' | 'has' | 'date' | 'sort',
      event: ReactMouseEvent<HTMLElement>
    ) => {
      setReticulumSearchFilterMenu(menu);
      setReticulumSearchFilterAnchorEl(event.currentTarget);
    },
    []
  );
  const closeReticulumSearchFilterMenu = useCallback(() => {
    setReticulumSearchFilterMenu(null);
    setReticulumSearchFilterAnchorEl(null);
  }, []);
  const selectedReticulumChannelWriteMode =
    selectedReticulumChannel?.writeMode === RETICULUM_CHANNEL_WRITE_MODE_ADMINS
      ? RETICULUM_CHANNEL_WRITE_MODE_ADMINS
      : RETICULUM_CHANNEL_WRITE_MODE_MEMBERS;
  const canWriteSelectedReticulumChannel =
    !reticulumChatEnabled ||
    selectedReticulumChannelWriteMode !== RETICULUM_CHANNEL_WRITE_MODE_ADMINS ||
    isReticulumChannelAdmin;
  // Phones show just a one-line notice in an admins-only channel instead of
  // the composer card. The card stays mounted but hidden, because reply,
  // edit and draft code keep using its editor.
  const showReadOnlyComposerNotice =
    reticulumChatEnabled && isMobile && !canWriteSelectedReticulumChannel;
  // GO: the chat engine refuses a member's reaction in an admins-only
  // channel (reactions are writes there), so members get no React button,
  // quick reactions, emoji picker or chip toggle in such a channel. Reactions
  // already there stay visible.
  const canReactInSelectedReticulumChannel = canWriteSelectedReticulumChannel;

  const reticulumMemberRolesReadyForSelectedGroup =
    reticulumMemberRolesReady &&
    reticulumMemberDataGroupId === Number(selectedGroup);

  const reticulumMemberRolesByAddress = useMemo(() => {
    const roles: Record<string, 'owner' | 'admin'> = {
      ...reticulumPrivilegedMemberRolesByAddress,
    };
    for (const member of groupMentionMembers) {
      if (member.address && member.role) {
        roles[member.address] = member.role;
      }
    }
    return roles;
  }, [groupMentionMembers, reticulumPrivilegedMemberRolesByAddress]);
  // A group owned by the null account has no one to publish its picture, so
  // its admins choose it (see groupAvatarName.ts).
  const canChangeAdminGroupAvatar = Boolean(
    reticulumMemberRolesReadyForSelectedGroup &&
    myAddress &&
    mayAdminSetGroupAvatar(
      reticulumGroupOwnerAddress,
      reticulumMemberRolesByAddress[myAddress]
    )
  );

  const mentionNameToAddress = useMemo(() => {
    const map = new Map<string, string>();
    for (const member of groupMentionMembers) {
      if (member.address) {
        const displayName =
          member.name || shortenReticulumAddress(member.address);
        map.set(displayName.toLowerCase(), member.address);
      }
    }
    if (myName && myAddress) map.set(myName.toLowerCase(), myAddress);
    for (const message of messages) {
      if (message?.senderName && message?.sender) {
        map.set(String(message.senderName).toLowerCase(), message.sender);
      }
    }
    return map;
  }, [groupMentionMembers, messages, myAddress, myName]);

  const resolveMentionedAddresses = useCallback(
    (html: string): string[] => {
      if (!html || typeof DOMParser === 'undefined') return [];
      const document = new DOMParser().parseFromString(html, 'text/html');
      const mentioned = new Set<string>();
      for (const node of document.querySelectorAll(
        '[data-type="mention"][data-id]'
      )) {
        const id = node.getAttribute('data-id')?.trim() || '';
        if (
          !id ||
          id === 'here' ||
          id === 'everyone' ||
          id.startsWith('reticulum-group:') ||
          id.startsWith('reticulum-channel:')
        )
          continue;
        if (/^Q[1-9A-HJ-NP-Za-km-z]{20,}$/.test(id)) {
          mentioned.add(id);
          continue;
        }
        const label =
          node.getAttribute('data-label')?.trim().replace(/^@/, '') || id;
        const address = mentionNameToAddress.get(label.toLowerCase());
        if (address) mentioned.add(address);
      }
      return [...mentioned];
    },
    [mentionNameToAddress]
  );

  const members = useMemo(() => {
    const uniqueMembers = new Set();
    uniqueMembers.add('here');
    uniqueMembers.add('everyone');
    if (selectedGroupName) uniqueMembers.add(selectedGroupName);
    reticulumChannelsForSelectedGroup.forEach((channel) => {
      if (channel?.name) uniqueMembers.add(channel.name);
    });
    groupMentionMembers.forEach((member) => {
      if (member.address) {
        uniqueMembers.add(
          member.name || shortenReticulumAddress(member.address)
        );
      }
    });
    messages.forEach((message) => {
      if (message?.senderName) {
        uniqueMembers.add(message?.senderName);
      }
    });

    return Array.from(uniqueMembers);
  }, [
    groupMentionMembers,
    messages,
    reticulumChannelsForSelectedGroup,
    selectedGroupName,
  ]);

  const reticulumMentionSuggestions = useMemo<MentionSuggestionItem[]>(() => {
    if (!reticulumChatEnabled) return [];

    const peopleByAddress = new Map<
      string,
      { address: string; name: string; role: 'Member' | 'Admin' }
    >();
    for (const member of groupMentionMembers) {
      if (!member.address) continue;
      peopleByAddress.set(member.address, {
        address: member.address,
        name: member.name || shortenReticulumAddress(member.address),
        role:
          member.role === 'admin' || member.role === 'owner'
            ? 'Admin'
            : 'Member',
      });
    }
    if (myAddress && !peopleByAddress.has(myAddress)) {
      peopleByAddress.set(myAddress, {
        address: myAddress,
        name: myName || shortenReticulumAddress(myAddress),
        role: isReticulumChannelAdmin ? 'Admin' : 'Member',
      });
    }

    const people: MentionSuggestionItem[] = [...peopleByAddress.values()]
      .sort((left, right) => left.name.localeCompare(right.name))
      .map((member) => ({
        id: member.address,
        label: member.name,
        section: 'people',
        kind: 'person',
        description: member.role,
      }));

    const special: MentionSuggestionItem[] = isReticulumChannelAdmin
      ? [
          {
            id: 'here',
            label: 'here',
            section: 'special',
            kind: 'here',
            description: 'Notify members currently online',
          },
          {
            id: 'everyone',
            label: 'everyone',
            section: 'special',
            kind: 'everyone',
            description: 'Notify all members in this space',
          },
        ]
      : [];

    const groupLink: MentionSuggestionItem[] = selectedGroupName
      ? [
          {
            id: reticulumGroupLinkMentionId(Number(selectedGroup)),
            label: selectedGroupName,
            section: 'channels',
            kind: 'group',
            description: 'Open group chat',
            iconText: '@',
          },
        ]
      : [];

    const channels: MentionSuggestionItem[] = reticulumChannelsForSelectedGroup
      .sort(
        (left, right) =>
          left.position - right.position || left.name.localeCompare(right.name)
      )
      .map((channel) => ({
        id: reticulumChannelLinkMentionId(
          Number(selectedGroup),
          channel.channelId
        ),
        label: channel.name,
        section: 'channels',
        kind: 'channel',
        description: 'Channel',
        iconText:
          channel.name.match(
            /\p{Extended_Pictographic}(?:\uFE0E|\uFE0F)?/u
          )?.[0] || '@',
      }));

    return [...people, ...special, ...groupLink, ...channels];
  }, [
    groupMentionMembers,
    isReticulumChannelAdmin,
    myAddress,
    myName,
    reticulumChannelsForSelectedGroup,
    reticulumChatEnabled,
    selectedGroup,
    selectedGroupName,
  ]);

  const reticulumTypingText = useMemo(() => {
    if (isDisabledTyping || !reticulumChatEnabled) return '';
    const nameByAddress = new Map<string, string>();
    for (const member of groupMentionMembers) {
      if (member.address && member.name)
        nameByAddress.set(member.address, member.name);
    }
    const addresses = Object.entries(reticulumTyping || {})
      .filter(
        ([address, active]) =>
          active === true && address && address !== myAddress
      )
      .map(([address]) => address)
      .slice(0, 4);
    if (addresses.length === 0) return '';
    const names = addresses.map((address) => {
      const name = nameByAddress.get(address)?.trim();
      return name || `${address.slice(0, 8)}...`;
    });
    if (names.length === 1) return `${names[0]} is typing...`;
    if (names.length === 2) return `${names[0]} and ${names[1]} are typing...`;
    return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more are typing...`;
  }, [groupMentionMembers, myAddress, reticulumChatEnabled, reticulumTyping]);

  const resolveMentionTargets = useCallback(
    (html: string) => {
      const mentionNodeIds = mentionNodeIdsFromHtml(html);
      const groupId = Number(selectedGroup);
      const channelId =
        normalizeReticulumChannelName(selectedReticulumChannelId) ||
        DEFAULT_RETICULUM_CHANNEL_ID;
      if (
        mentionNodeIds.size === 0 ||
        !Number.isInteger(groupId) ||
        groupId <= 0
      )
        return [];

      const targets = [];
      const seen = new Set<string>();
      const addTarget = (target) => {
        const key = JSON.stringify(target);
        if (seen.has(key)) return;
        seen.add(key);
        targets.push(target);
      };

      if (mentionNodeIds.has('here')) {
        addTarget({
          type: 'here',
          groupId,
          channelId,
          createdAt: Date.now(),
        });
      }
      if (mentionNodeIds.has('everyone')) {
        addTarget({ type: 'everyone', groupId });
      }
      return targets;
    },
    [selectedGroup, selectedReticulumChannelId]
  );

  const setEditorRef = (editorInstance) => {
    editorRef.current = editorInstance;
    setEditorInstance(editorInstance);
  };

  const stopReticulumTyping = useCallback(() => {
    if (reticulumTypingStopTimerRef.current) {
      clearTimeout(reticulumTypingStopTimerRef.current);
      reticulumTypingStopTimerRef.current = null;
    }
    if (
      isDisabledTyping ||
      !reticulumChatEnabled ||
      !reticulumTypingActiveRef.current ||
      !myAddress
    ) {
      reticulumTypingActiveRef.current = false;
      return;
    }
    reticulumTypingActiveRef.current = false;
    void sendReticulumTypingSignal(myAddress, false);
  }, [myAddress, reticulumChatEnabled, sendReticulumTypingSignal]);

  const noteReticulumComposerActivity = useCallback(
    (hasText: boolean) => {
      if (isDisabledTyping || !reticulumChatEnabled || !myAddress) return;
      if (!hasText) {
        stopReticulumTyping();
        return;
      }
      if (!reticulumTypingActiveRef.current) {
        reticulumTypingActiveRef.current = true;
        void sendReticulumTypingSignal(myAddress, true);
      }
      if (reticulumTypingStopTimerRef.current) {
        clearTimeout(reticulumTypingStopTimerRef.current);
      }
      reticulumTypingStopTimerRef.current = setTimeout(() => {
        stopReticulumTyping();
      }, RETICULUM_TYPING_IDLE_STOP_MS);
    },
    [
      myAddress,
      reticulumChatEnabled,
      sendReticulumTypingSignal,
      stopReticulumTyping,
    ]
  );

  useEffect(() => () => stopReticulumTyping(), [stopReticulumTyping]);

  const tempMessages = useMemo(() => {
    if (!reticulumChatQueueId) return [];
    if (queueChats[reticulumChatQueueId]) {
      return queueChats[reticulumChatQueueId]?.filter(
        (item) => !item?.chatReference
      );
    }
    return [];
  }, [queueChats, reticulumChatQueueId]);

  const tempChatReferences = useMemo(() => {
    if (!reticulumChatQueueId) return [];
    if (queueChats[reticulumChatQueueId]) {
      return queueChats[reticulumChatQueueId]?.filter(
        (item) => !!item?.chatReference
      );
    }
    return [];
  }, [queueChats, reticulumChatQueueId]);

  const secretKeyRef = useRef(null);
  const reticulumReadWasActiveRef = useRef(false);
  // Phone keep-alive runs this page while GO is off screen; treat that like
  // an inactive panel so nothing arriving then is marked read.
  const pageVisible = usePageVisible();
  const pageVisibleRef = useRef(pageVisible);
  pageVisibleRef.current = pageVisible;
  const lastReticulumReadEntryTokenRef = useRef<number | null>(null);
  const lastReticulumReadChannelKeyRef = useRef<string | null>(null);
  const deferredReticulumUnreadReadKeysRef = useRef(new Set<string>());
  const lastReticulumMarkedReadRef = useRef<{
    key: string;
    timestamp: number;
  } | null>(null);

  useEffect(() => {
    if (secretKey) {
      secretKeyRef.current = secretKey;
    }
  }, [secretKey]);

  // The resets below run when what they reset for changes, not each time the
  // phone's parked Chat <Activity> shows again: the events and the messages
  // built from them are still the same then, and the history hook no longer
  // republishes them (useReticulumGroupChat), so a reset there left the chat
  // empty.
  useEffectOnKeyChange(String(selectedGroup ?? ''), () => {
    appliedReticulumEventIdsRef.current.clear();
    appliedReticulumPayloadStatesRef.current.clear();
    appliedReticulumChannelMetadataEventIdsRef.current.clear();
  });

  useEffect(() => {
    const groupId = Number(selectedGroup);
    const member = groupMentionMembers.find(
      (candidate) => candidate.address === myAddress
    );
    const joinedAt = Number(member?.joined);
    if (
      !reticulumChatEnabled ||
      !reticulumMemberRolesReadyForSelectedGroup ||
      !Number.isInteger(groupId) ||
      groupId <= 0 ||
      !myAddress ||
      !Number.isFinite(joinedAt) ||
      joinedAt <= 0
    ) {
      return;
    }
    void applyReticulumJoinUnreadBaseline({
      address: myAddress,
      groupId,
      joinedAt,
      knownChannelIds: reticulumChannels.map((channel) => channel.channelId),
    });
  }, [
    groupMentionMembers,
    myAddress,
    reticulumChannels,
    reticulumChatEnabled,
    reticulumMemberRolesReadyForSelectedGroup,
    selectedGroup,
  ]);

  useEffectOnKeyChange(
    `${reticulumChatEnabled}:${selectedGroup}:${selectedReticulumChannelId}`,
    () => {
      if (!reticulumChatEnabled) return;
      setMessages([]);
      setChatReferences({});
      appliedReticulumEventIdsRef.current.clear();
      appliedReticulumPayloadStatesRef.current.clear();
    }
  );

  useEffect(() => {
    if (!reticulumChatEnabled) return;
    const pendingSearch = pendingReticulumSearchNavigationRef.current;
    const preservePendingSearchTarget = Boolean(
      pendingSearch &&
      pendingSearch.groupId === Number(selectedGroup) &&
      pendingSearch.channelId === selectedReticulumChannelId
    );
    if (!preservePendingSearchTarget) {
      setReticulumSearchScrollTarget(null);
    }
    lastReticulumNotificationScrollTargetRef.current = '';
  }, [reticulumChatEnabled, selectedGroup, selectedReticulumChannelId]);

  // Each silence change is a new object with a new revision.
  useEffectOnKeyChange(
    `${reticulumChatEnabled}:${selectedGroup}:${
      reticulumVisibilityChange?.revision ?? ''
    }`,
    () => {
      if (
        !reticulumChatEnabled ||
        !reticulumVisibilityChange ||
        reticulumVisibilityChange.groupId !== Number(selectedGroup)
      ) {
        return;
      }
      appliedReticulumEventIdsRef.current.clear();
      appliedReticulumPayloadStatesRef.current.clear();
      setChatReferences({});
      if (!reticulumVisibilityChange.active) return;
      setMessages((previous) =>
        previous.filter(
          (message) =>
            String(message?.sender || '').trim() !==
            reticulumVisibilityChange.targetAddress
        )
      );
    }
  );

  // The set keeps its identity while its members stay the same, as does
  // filterReticulumVisibleMessages built on it.
  useEffectOnKeyChange(
    `${reticulumChatEnabled}:${[...reticulumHiddenAuthorAddresses]
      .sort()
      .join(',')}`,
    () => {
      if (!reticulumChatEnabled || reticulumHiddenAuthorAddresses.size === 0)
        return;
      setMessages((previous) => {
        const filtered = filterReticulumVisibleMessages(previous);
        return filtered.length === previous.length ? previous : filtered;
      });
      setChatReferences({});
    }
  );

  useEffectOnKeyChange(
    `${reticulumChatEnabled}:${selectedGroup}:${selectedReticulumChannelId}`,
    () => {
      // A reply target belongs to one channel, like its draft
      // (composerDraftKey).
      if (!reticulumChatEnabled) return;
      setReplyMessage(null);
    }
  );

  useEffect(() => {
    if (!reticulumChatEnabled || !notificationReticulumChannelId) return;
    if (
      reticulumChannelsForSelectedGroup.some(
        (channel) => channel.channelId === notificationReticulumChannelId
      )
    ) {
      setSelectedReticulumChannelId(notificationReticulumChannelId);
    }
  }, [
    notificationReticulumChannelId,
    reticulumChannelsForSelectedGroup,
    reticulumChatEnabled,
  ]);

  useEffect(() => {
    if (
      !reticulumChatEnabled ||
      !notificationReticulumChannelId ||
      selectedReticulumChannelId !== notificationReticulumChannelId
    ) {
      return;
    }
    if (!notificationReticulumMessageId) {
      onReticulumNotificationHandled?.();
      return;
    }
    const targetKey = `${selectedGroup}:${notificationReticulumChannelId}:${notificationReticulumMessageId}`;
    if (lastReticulumNotificationScrollTargetRef.current === targetKey) return;
    lastReticulumNotificationScrollTargetRef.current = targetKey;
    setReticulumSearchScrollTarget((current) => ({
      messageId: notificationReticulumMessageId,
      nonce: (current?.nonce ?? 0) + 1,
    }));
    onReticulumNotificationHandled?.();
  }, [
    notificationReticulumChannelId,
    notificationReticulumMessageId,
    onReticulumNotificationHandled,
    reticulumChatEnabled,
    selectedGroup,
    selectedReticulumChannelId,
  ]);

  useEffect(() => {
    if (!reticulumChatEnabled) return;
    onReticulumChannelSelected?.(selectedReticulumChannelId);
  }, [
    onReticulumChannelSelected,
    reticulumChatEnabled,
    selectedReticulumChannelId,
  ]);

  const checkForFirstSecretKeyNotification = (messages) => {
    messages?.forEach((message) => {
      try {
        const decodeMsg = atob(message.data);
        if (decodeMsg === PUBLIC_NOTIFICATION_CODE_FIRST_SECRET_KEY) {
          handleSecretKeyCreationInProgress();
          return;
        }
      } catch (error) {
        console.log(error);
      }
    });
  };

  const updateChatMessagesWithBlocksFunc = useCallback(
    (e) => {
      if (e.detail) {
        setMessages((prev) =>
          prev?.filter((item) => !isChatSenderBlocked(item))
        );
      }
    },
    [isChatSenderBlocked]
  );

  useEffect(() => {
    subscribeToEvent(
      'updateChatMessagesWithBlocks',
      updateChatMessagesWithBlocksFunc
    );

    return () => {
      unsubscribeFromEvent(
        'updateChatMessagesWithBlocks',
        updateChatMessagesWithBlocksFunc
      );
    };
  }, [updateChatMessagesWithBlocksFunc]);

  const middletierFunc = async (data: any, groupId: string) => {
    try {
      if (hasInitialized.current) {
        const dataRemovedBlock = data?.filter(
          (item) => !isChatSenderBlocked(item)
        );

        decryptMessages(dataRemovedBlock, true);
        return;
      }
      hasInitialized.current = true;
      const url = `${getBaseApiReact()}/chat/messages?txGroupId=${groupId}&encoding=BASE64&limit=0&reverse=false`;
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      });
      const responseData = await response.json();
      const dataRemovedBlock = responseData?.filter((item) => {
        return !isChatSenderBlocked(item);
      });
      decryptMessages(dataRemovedBlock, false);
    } catch (error) {
      console.error(error);
    }
  };

  const decryptMessages = (encryptedMessages: any[], isInitiated: boolean) => {
    try {
      if (!secretKeyRef.current) {
        checkForFirstSecretKeyNotification(encryptedMessages);
      }
      return new Promise((res, rej) => {
        window
          .sendMessage('decryptSingle', {
            data: encryptedMessages,
            secretKeyObject: secretKeyRef.current,
          })
          .then((response) => {
            if (!response?.error) {
              const filterUIMessages = encryptedMessages.filter(
                (item) => !isExtMsg(item.data)
              );

              const decodedUIMessages =
                decodeBase64ForUIChatMessages(filterUIMessages);

              const combineUIAndExtensionMsgsBefore = [
                ...decodedUIMessages,
                ...response,
              ];

              const combineUIAndExtensionMsgs = processWithNewMessages(
                combineUIAndExtensionMsgsBefore.map((item) =>
                  mergeChatPayloadUnderTransaction(item, item?.decryptedData)
                ),
                selectedGroup
              );

              res(combineUIAndExtensionMsgs);

              if (reticulumChatEnabledRef.current) return;

              if (isInitiated) {
                const formatted = combineUIAndExtensionMsgs
                  .filter((rawItem) => !rawItem?.chatReference)
                  .map((item) => {
                    const additionalFields =
                      item?.data === 'NDAwMQ=='
                        ? {
                            text: `<p>${t(
                              'group:message.generic.group_key_created',
                              {
                                postProcess: 'capitalizeFirstChar',
                              }
                            )}</p>`,
                          }
                        : {};
                    return {
                      ...item,
                      id: item.signature,
                      text: item?.decryptedData?.message || '',
                      repliedTo:
                        item?.repliedTo || item?.decryptedData?.repliedTo,
                      unread:
                        item?.sender === myAddress
                          ? false
                          : item?.chatReference
                            ? false
                            : true,
                      isNotEncrypted: !!item?.messageText,
                      ...additionalFields,
                    };
                  });
                setMessages((prev) => [...prev, ...formatted]);
                setChatReferences((prev) => {
                  const organizedChatReferences = { ...prev };
                  combineUIAndExtensionMsgs
                    .filter(
                      (rawItem) =>
                        rawItem &&
                        rawItem.chatReference &&
                        (rawItem?.decryptedData?.type === 'reaction' ||
                          rawItem?.decryptedData?.type === 'edit' ||
                          rawItem?.type === 'edit' ||
                          rawItem?.isEdited ||
                          rawItem?.type === 'reaction')
                    )
                    .forEach((item) => {
                      try {
                        if (item?.decryptedData?.type === 'edit') {
                          organizedChatReferences[item.chatReference] = {
                            ...(organizedChatReferences[item.chatReference] ||
                              {}),
                            edit: item.decryptedData,
                            editTimes: mergeEditTimes(
                              organizedChatReferences[item.chatReference]
                                ?.editTimes,
                              item.timestamp
                            ),
                          };
                        } else if (item?.type === 'edit' || item?.isEdited) {
                          organizedChatReferences[item.chatReference] = {
                            ...(organizedChatReferences[item.chatReference] ||
                              {}),
                            edit: item,
                            editTimes: mergeEditTimes(
                              organizedChatReferences[item.chatReference]
                                ?.editTimes,
                              item.timestamp
                            ),
                          };
                        } else {
                          const content =
                            item?.content || item.decryptedData?.content;
                          const sender = item.sender;
                          const newTimestamp = item.timestamp;
                          const contentState =
                            item?.contentState !== undefined
                              ? item?.contentState
                              : item.decryptedData?.contentState;

                          if (
                            !content ||
                            typeof content !== 'string' ||
                            !sender ||
                            typeof sender !== 'string' ||
                            !newTimestamp
                          ) {
                            console.warn(
                              t('group:message.generic.invalid_content', {
                                postProcess: 'capitalizeFirstChar',
                              }),
                              item
                            );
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
                let firstUnreadFound = false;
                const formatted = combineUIAndExtensionMsgs
                  .filter((rawItem) => !rawItem?.chatReference)
                  .map((item) => {
                    const additionalFields =
                      item?.data === 'NDAwMQ=='
                        ? {
                            text: `<p>${t(
                              'group:message.generic.group_key_created',
                              {
                                postProcess: 'capitalizeFirstChar',
                              }
                            )}</p>`,
                          }
                        : {};
                    const divide =
                      lastReadTimestamp.current &&
                      !firstUnreadFound &&
                      item.timestamp > lastReadTimestamp.current &&
                      myAddress !== item?.sender;

                    if (divide) {
                      firstUnreadFound = true;
                    }
                    return {
                      ...item,
                      id: item.signature,
                      text: item?.decryptedData?.message || '',
                      repliedTo:
                        item?.repliedTo || item?.decryptedData?.repliedTo,
                      isNotEncrypted: !!item?.messageText,
                      unread: false,
                      divide,
                      ...additionalFields,
                    };
                  });
                setMessages(formatted);

                setChatReferences((prev) => {
                  const organizedChatReferences = { ...prev };

                  combineUIAndExtensionMsgs
                    .filter(
                      (rawItem) =>
                        rawItem &&
                        rawItem.chatReference &&
                        (rawItem?.decryptedData?.type === 'reaction' ||
                          rawItem?.decryptedData?.type === 'edit' ||
                          rawItem?.type === 'edit' ||
                          rawItem?.isEdited ||
                          rawItem?.type === 'reaction')
                    )
                    .forEach((item) => {
                      try {
                        if (item?.decryptedData?.type === 'edit') {
                          organizedChatReferences[item.chatReference] = {
                            ...(organizedChatReferences[item.chatReference] ||
                              {}),
                            edit: item.decryptedData,
                            editTimes: mergeEditTimes(
                              organizedChatReferences[item.chatReference]
                                ?.editTimes,
                              item.timestamp
                            ),
                          };
                        } else if (item?.type === 'edit' || item?.isEdited) {
                          organizedChatReferences[item.chatReference] = {
                            ...(organizedChatReferences[item.chatReference] ||
                              {}),
                            edit: item,
                            editTimes: mergeEditTimes(
                              organizedChatReferences[item.chatReference]
                                ?.editTimes,
                              item.timestamp
                            ),
                          };
                        } else {
                          const content =
                            item?.content || item.decryptedData?.content;
                          const sender = item.sender;
                          const newTimestamp = item.timestamp;
                          const contentState =
                            item?.contentState !== undefined
                              ? item?.contentState
                              : item.decryptedData?.contentState;

                          if (
                            !content ||
                            typeof content !== 'string' ||
                            !sender ||
                            typeof sender !== 'string' ||
                            !newTimestamp
                          ) {
                            console.warn(
                              t('group:message.generic.invalid_content', {
                                postProcess: 'capitalizeFirstChar',
                              }),
                              item
                            );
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

  const pingGroupSocket = () => {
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
    if (reticulumChatEnabled) return;
    const socketLink = `${getBaseApiReactSocket()}/websockets/chat/messages?txGroupId=${selectedGroup}&encoding=BASE64&limit=100`;
    socketRef.current = new WebSocket(socketLink);

    socketRef.current.onopen = () => {
      setTimeout(pingGroupSocket, 50);
    };
    socketRef.current.onmessage = (e) => {
      try {
        if (e.data === 'pong') {
          clearTimeout(timeoutIdRef.current);
          groupSocketTimeoutRef.current = setTimeout(
            pingGroupSocket,
            coreWebsocketPingMs()
          );
        } else {
          middletierFunc(JSON.parse(e.data), selectedGroup);
          setIsLoading(false);
        }
      } catch (error) {
        console.log(error);
      }
    };
    socketRef.current.onclose = () => {
      clearTimeout(groupSocketTimeoutRef.current);
      clearTimeout(timeoutIdRef.current);
      console.warn(`WebSocket closed: ${event.reason || 'unknown reason'}`);
      if (event.reason !== 'forced' && event.code !== 1000) {
        setTimeout(() => initWebsocketMessageGroup(), 1000); // Retry after 10 seconds
      }
    };
    socketRef.current.onerror = (e) => {
      clearTimeout(groupSocketTimeoutRef.current);
      clearTimeout(timeoutIdRef.current);
      if (socketRef.current) {
        socketRef.current.close();
      }
    };
  };

  // Reset the per-room init guards when the selected group changes. ChatGroup
  // is usually remounted on a group switch, but open<->open switches can reuse
  // the instance; without this the new room would never load its history.
  useEffect(() => {
    hasInitialized.current = false;
    hasInitializedWebsocket.current = false;
  }, [selectedGroup]);

  useEffect(() => {
    if (reticulumChatEnabled) {
      forceCloseWebSocket();
      setIsLoading(false);
      return;
    }
    if (hasInitializedWebsocket.current) return;
    if (triedToFetchSecretKey && !secretKey) {
      forceCloseWebSocket();
      setMessages([]);
      hasInitialized.current = false;
      setIsLoading(true);
      initWebsocketMessageGroup();
      // Don't rely on the socket delivering the first batch — some public
      // gateway sockets only emit pongs, leaving the chat empty. Load history
      // over REST explicitly (open groups / pre-key state).
      void middletierFunc(null, selectedGroup);
    }
  }, [triedToFetchSecretKey, secretKey, isPrivate, reticulumChatEnabled]);

  useEffect(() => {
    if (reticulumChatEnabled) {
      forceCloseWebSocket();
      setIsLoading(false);
      return;
    }
    if (isPrivate === null) return;
    if (isPrivate === false || !secretKey || hasInitializedWebsocket.current)
      return;
    forceCloseWebSocket();
    setMessages([]);
    // The key may have arrived AFTER a keyless socket already ran the initial
    // history fetch (which couldn't decrypt). Reset so we re-fetch and decrypt
    // the full history now that the secret key is available.
    hasInitialized.current = false;
    setIsLoading(true);
    pauseAllQueues();
    setTimeout(() => {
      resumeAllQueues();
    }, 6000);
    initWebsocketMessageGroup();
    // Explicit REST history load so private-group messages appear even if the
    // socket is slow or only sends pongs (observed on public gateway nodes).
    void middletierFunc(null, selectedGroup);
    hasInitializedWebsocket.current = true;
  }, [secretKey, isPrivate, reticulumChatEnabled]);

  useEffect(() => {
    const logoutEventFunc = () => {
      forceCloseWebSocket();
    };
    subscribeToEvent('logout-event', logoutEventFunc);
    return () => {
      unsubscribeFromEvent('logout-event', logoutEventFunc);
      forceCloseWebSocket();
    };
  }, []);

  useEffect(() => {
    const notifications = messages.filter(
      (message) => message?.decryptedData?.type === 'notification'
    );
    if (notifications.length === 0) return;
    const latestNotification = notifications.reduce((latest, current) => {
      return current.timestamp > latest.timestamp ? current : latest;
    }, notifications[0]);
    handleNewEncryptionNotification(latestNotification);
  }, [messages]);

  const encryptChatMessage = async (
    data: string,
    secretKeyObject: any,
    reactiontypeNumber?: number
  ) => {
    try {
      return new Promise((res, rej) => {
        window
          .sendMessage('encryptSingle', {
            data,
            secretKeyObject,
            typeNumber: reactiontypeNumber,
          })
          .then((response) => {
            if (!response?.error) {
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
      console.log(error);
    }
  };

  // The one publish path of ChatGroup, and its seal point
  // (docs/qchat-encryption.md, "Encrypted group messages"). Callers hand the
  // plaintext payload, the mentioned addresses and what decides the scope;
  // here the event's channel ID is worked out as the engine signs it, the
  // send policy decides (waiting while a newer key is on its way, never
  // plain in a group that encrypts), the payload is sealed for this event,
  // mention hashes are keyed, and the signed author is checked against the
  // account the payload was sealed for.
  const publishReticulumGroupChatEvent = useCallback(
    async ({
      payload,
      eventType,
      channelId,
      targetEventId,
      replyToEventId,
      mentionedAddresses = [],
      mentionTargets = [],
      targetScope = null,
      nextReadMode,
      categoryAdminsOnly = false,
      channelReadMode,
      notBefore,
      sendRef,
    }: {
      payload: GroupEventPayloadSource;
      eventType:
        | 'message'
        | 'edit'
        | 'delete'
        | 'reaction_add'
        | 'reaction_remove'
        | 'attachment_manifest'
        | 'channel_create'
        | 'channel_update'
        | 'channel_archive'
        | 'channel_restore'
        | 'channel_reorder'
        | 'category_create'
        | 'category_update'
        | 'category_delete';
      channelId?: string;
      targetEventId?: string;
      replyToEventId?: string;
      /** The addresses the payload mentions; hashed here (keyed when sealed). */
      mentionedAddresses?: string[];
      /** `here` / `everyone` targets, and `{ type: 'user', address }`. */
      mentionTargets?: Array<Record<string, unknown>>;
      /** The scope of the event this one targets or replies to. */
      targetScope?: string | null;
      /** `channel_create` / `channel_update`: the channel's new read mode. */
      nextReadMode?: string;
      /** `category_*`: the category is for admins only (groupE2eScope). */
      categoryAdminsOnly?: boolean;
      /**
       * `channel_archive` / `channel_restore`: the readers the event is
       * sealed for, when they aren't the ones this group's list shows now
       * (a channel changing readers).
       */
      channelReadMode?: 'members' | 'admins';
      /**
       * The earliest time the event may carry: a channel's settings events
       * apply in time order, so one that must apply after another is given
       * that one's time + 1.
       */
      notBefore?: number;
      sendRef?: {
        event?: Record<string, unknown>;
        openedPayload?: string | null;
      };
    }) => {
      const groupId = Number(selectedGroup);
      if (!reticulumChatEnabled || !Number.isInteger(groupId) || groupId <= 0) {
        return {
          success: false,
          error: 'Reticulum chat is disabled',
          event: null,
          localEvent: null,
        };
      }
      // A retry must republish the exact event the first attempt signed. Minting
      // a fresh eventId here is what turns a lost publish response (mobile RPC
      // timeout, worker stall) into a second message everyone can see.
      const retriedEvent = sendRef?.event;
      if (retriedEvent) {
        const retriedOpened =
          typeof sendRef.openedPayload === 'string'
            ? sendRef.openedPayload
            : null;
        const retryResult = await publishReticulumChatEvent(
          retriedEvent,
          retriedOpened === null ? undefined : { openedPayload: retriedOpened }
        );
        if (!retryResult?.success) {
          sendRef.event = undefined;
          throw new Error(groupPublishErrorMessage(retryResult, t));
        }
        return {
          ...retryResult,
          event: retriedEvent,
          localEvent:
            retriedOpened === null
              ? retriedEvent
              : {
                  ...retriedEvent,
                  openedPayload: retriedOpened,
                  payloadState: 'opened',
                },
        };
      }
      // The channel ID as the engine signs and opens it, worked out before
      // sealing: callers pass none for the selected channel.
      const eventChannelId =
        normalizeReticulumChannelName(
          channelId || selectedReticulumChannelId
        ) || DEFAULT_RETICULUM_CHANNEL_ID;
      const eventChannel = reticulumAllChannelsForSelectedGroup.find(
        (channel) => channel.channelId === eventChannelId
      );
      const wantScope = groupEventScope({
        eventType,
        channelId: eventChannelId,
        channelReadMode: channelReadMode ?? eventChannel?.readMode,
        nextReadMode,
        targetScope,
        categoryAdminsOnly: categoryAdminsOnly === true,
      });
      // A channel this group's list doesn't hold yet (it is reloading after a
      // group switch) has no known read mode: in a group that encrypts the
      // event waits rather than take the group key, which an admins-only
      // channel's events must never have. Settings that name the new read
      // mode, and categories, don't depend on it.
      const readModeUnknown =
        wantScope === 'g' &&
        !eventChannel &&
        !isGroupSystemChannel(eventChannelId) &&
        eventType !== 'channel_create' &&
        eventType !== 'channel_update' &&
        !eventType.startsWith('category_');
      let plan;
      try {
        plan = await resolveGroupSendPlan({
          decide: () => {
            const decision = decideGroupSendNow(groupId, wantScope);
            if (!readModeUnknown || decision.mode === 'plain') return decision;
            previewGroupSend(decision); // zeroes a key copy
            return { mode: 'wait' as const, reason: 'checking' as const };
          },
          subscribe: subscribeGroupSendingKeys,
        });
      } catch (error) {
        if (isGroupSendWaitError(error)) {
          // An admins-only event waited for a newer admin key, not the
          // group key.
          throw new Error(
            t(
              wantScope === 'a' && error.reason === 'awaiting_key'
                ? 'group:chat_e2e.send_wait.awaiting_admin_key'
                : `group:chat_e2e.send_wait.${error.reason}`
            )
          );
        }
        throw error;
      }
      try {
        // Never plain in place of an encrypted message: a change to an
        // encrypted one isn't sent plain.
        if (
          plan.mode === 'plain' &&
          groupEnvelopeScopeOf(targetScope) !== null
        ) {
          throw new Error(t('group:chat_e2e.seal_failed'));
        }
        const timestamp = Math.max(
          Date.now(),
          Number.isSafeInteger(notBefore) ? notBefore : 0
        );
        const eventId = crypto.randomUUID?.() || `${timestamp}-${uid.rnd()}`;
        let built;
        try {
          built = await buildGroupEventPayload({
            plan,
            payload,
            info: {
              groupId,
              channelId: eventChannelId,
              eventId,
              authorAddress: myAddress,
              eventType,
            },
            mentionedAddresses,
            mentionTargets,
            expiry:
              plan.mode === 'seal'
                ? groupEnvelopeExpiry({
                    eventType,
                    payloadExpiryDurationMs: payloadExpiryDurationMs(
                      typeof payload === 'string' ? payload : ''
                    ),
                    channelExpiryDurationMs:
                      reticulumChannelExpiryFor(eventChannelId),
                  })
                : {},
            plainMentionHash: mentionAddressHash,
          });
        } catch (error) {
          if (plan.mode !== 'seal') throw error;
          console.error('Unable to seal a group event:', error);
          throw new Error(t('group:chat_e2e.seal_failed'));
        }
        const encryptedPayload = built.encryptedPayload;
        const payloadHash = await sha256Hex(encryptedPayload);
        const normalizedMentionTargets = built.mentionTargets.map((target) =>
          target?.type === 'here' ? { ...target, createdAt: timestamp } : target
        );
        // An event sealed with the admin key goes on this account's admin
        // stream for the group, so the stream members' apps see has no gap
        // for it (the engine refuses it anywhere else).
        const authorSequence =
          await window.reticulumChat?.reserveAuthorSequence?.(
            groupId,
            myAddress,
            built.scope === 'a' ? 'a' : null
          );
        if (
          !authorSequence ||
          !/^[0-9a-f]{32}$/.test(authorSequence.authorStreamId) ||
          !Number.isInteger(authorSequence.authorSeq) ||
          authorSequence.authorSeq <= 0
        ) {
          throw new Error('Unable to reserve Reticulum chat event sequence');
        }
        let sequenceCommitted = false;
        try {
          const baseFields = {
            eventId,
            groupId,
            channelId: eventChannelId,
            authorStreamId: authorSequence.authorStreamId,
            authorSeq: authorSequence.authorSeq,
            timestamp,
            eventType,
            targetEventId: targetEventId ?? null,
            replyToEventId: replyToEventId ?? null,
            encryptedPayload,
            payloadHash,
            mentionAddressHashes: built.mentionAddressHashes,
            ...(normalizedMentionTargets.length > 0
              ? { mentionTargets: normalizedMentionTargets }
              : {}),
          };
          const signed = await window.sendMessage(
            'signReticulumChatEvent',
            baseFields
          );
          if (!signed || signed.error) {
            throw new Error(
              signed?.error || 'Unable to sign Reticulum chat event'
            );
          }
          // The payload was sealed for this author: any other signer stops it.
          if (signed.authorAddress !== myAddress) {
            throw new Error(
              describeSignerMismatch(signed, myAddress, 'Reticulum chat')
            );
          }
          const event = {
            ...baseFields,
            authorAddress: signed.authorAddress,
            authorPublicKey: signed.authorPublicKey,
            signature: signed.signature,
          };
          // The opened text rides only on the sender's own copy, never on
          // what is handed to the engine for signing checks, storing and
          // sending.
          const localEvent =
            built.openedPayload === null
              ? event
              : {
                  ...event,
                  openedPayload: built.openedPayload,
                  payloadState: 'opened',
                };
          if (sendRef) {
            sendRef.event = event;
            sendRef.openedPayload = built.openedPayload;
          }
          const result = await publishReticulumChatEvent(
            event,
            built.openedPayload === null
              ? undefined
              : { openedPayload: built.openedPayload }
          );
          if (!result?.success) {
            // Refused, so nothing was stored or sent. The next try signs a new
            // event: this one's number goes to the next message.
            if (sendRef) sendRef.event = undefined;
            throw new Error(groupPublishErrorMessage(result, t));
          }
          sequenceCommitted = true;
          return { ...result, event, localEvent, scope: built.scope };
        } finally {
          if (!sequenceCommitted) {
            try {
              await window.reticulumChat?.releaseAuthorSequence?.(
                groupId,
                myAddress,
                authorSequence.authorStreamId,
                authorSequence.authorSeq
              );
            } catch (releaseError) {
              console.warn(
                'Unable to release Reticulum chat event sequence',
                releaseError
              );
            }
          }
        }
      } finally {
        zeroGroupSendPlan(plan);
      }
    },
    [
      decideGroupSendNow,
      myAddress,
      publishReticulumChatEvent,
      reticulumAllChannelsForSelectedGroup,
      reticulumChannelExpiryFor,
      reticulumChatEnabled,
      selectedGroup,
      selectedReticulumChannelId,
      t,
    ]
  );

  useEffect(() => {
    const groupId = Number(selectedGroup);
    if (
      !reticulumChatEnabled ||
      !reticulumMemberRolesReadyForSelectedGroup ||
      !myAddress ||
      !Number.isInteger(groupId) ||
      groupId <= 0
    ) {
      return;
    }

    const member = groupMentionMembers.find(
      (candidate) => candidate.address === myAddress
    );
    const joinedAt = Number(member?.joined);
    if (!member || !Number.isFinite(joinedAt) || joinedAt <= 0) return;

    const welcomeKey = `${groupId}:${myAddress}:${joinedAt}`;
    const welcomeIdentity = { address: myAddress, groupId, joinedAt };
    cleanupReticulumSelfWelcomeMarkersOnce(welcomeIdentity);
    const storageKey = reticulumSelfWelcomeStorageKey(welcomeIdentity);
    try {
      if (window.localStorage.getItem(storageKey)) return;
    } catch {
      // History and in-memory guards still prevent normal duplicate sends.
    }

    if (Date.now() - joinedAt > RETICULUM_SELF_WELCOME_RECENT_JOIN_MS) {
      try {
        window.localStorage.setItem(storageKey, 'baseline');
      } catch {
        // Storage can be unavailable without affecting chat.
      }
      return;
    }
    if (reticulumWelcomePublishInFlightRef.current.has(welcomeKey)) return;
    // In a group that encrypts, the welcome waits until this account holds
    // the group key (it is never sent plain there), and so does it where the
    // newest key file leaves the joiner out (groupWelcomeMayGo); this runs
    // again when the key state or the sending keys change.
    const welcomeDecision = previewGroupSend(decideGroupSendNow(groupId, 'g'));
    const welcomeInputs = groupSendInputsRef.current;
    if (
      !groupWelcomeMayGo({
        sendSwitchOn: qchatE2eGroupSend,
        isPrivate: welcomeInputs.isPrivate,
        groupKeyState: welcomeInputs.keyState?.g?.state,
        decision: welcomeDecision,
      })
    ) {
      return;
    }

    void (async () => {
      reticulumWelcomePublishInFlightRef.current.add(welcomeKey);
      try {
        const alreadyPublished = messages.some((message) => {
          const system =
            message?.qchatSystem || message?.decryptedData?.qchatSystem;
          return (
            system?.type === 'group-welcome' &&
            system?.welcomeKey === welcomeKey
          );
        });
        let historyAlreadyPublished = false;
        if (!alreadyPublished) {
          const history = await window.reticulumChat?.getMessageHistory?.(
            groupId,
            DEFAULT_RETICULUM_CHANNEL_ID,
            500,
            { repairNetwork: false }
          );
          historyAlreadyPublished =
            Array.isArray(history) &&
            history.some((event: any) => {
              try {
                const payload = JSON.parse(
                  reticulumGroupPayloadText(event) || ''
                );
                return (
                  payload?.qchatSystem?.type === 'group-welcome' &&
                  payload.qchatSystem.welcomeKey === welcomeKey
                );
              } catch {
                return false;
              }
            });
        }
        if (alreadyPublished || historyAlreadyPublished) {
          try {
            window.localStorage.setItem(storageKey, 'published');
          } catch {
            // History remains the authoritative duplicate guard.
          }
          return;
        }

        const displayName =
          member.name || myName || shortenReticulumAddress(myAddress);
        const safeDisplayName = escapeReticulumMessageHtml(displayName);
        const mentionHtml = `<span class="mention" data-type="mention" data-id="${safeDisplayName}" data-label="${safeDisplayName}">@${safeDisplayName}</span>`;
        const templateIndex = deterministicWelcomeTemplateIndex(welcomeKey);
        const messageText = `<p>${RETICULUM_GROUP_WELCOME_TEMPLATES[templateIndex](mentionHtml)}</p>`;
        // The mention target names the joiner by hash: keyed per event when
        // the welcome is sealed, so only members can tell who it names.
        const result = await publishReticulumGroupChatEvent({
          channelId: DEFAULT_RETICULUM_CHANNEL_ID,
          payload: ({ mentionTargets }) =>
            JSON.stringify({
              messageText,
              mentionedAddresses: [myAddress],
              mentionTargets,
              qchatSystem: {
                type: 'group-welcome',
                welcomeKey,
                groupId,
                groupName: selectedGroupName || 'Group',
                groupAvatarOwnerName: selectedGroupAvatarOwnerName,
                joinedAddress: myAddress,
                joinedAt,
                joinedName: displayName,
              },
              version: 3,
            }),
          eventType: 'message',
          mentionedAddresses: [myAddress],
          mentionTargets: [{ type: 'user', address: myAddress }],
        });
        if (!result?.success) {
          throw new Error(result?.error || 'Reticulum welcome publish failed');
        }
        try {
          window.localStorage.setItem(storageKey, 'published');
        } catch {
          // The persisted history guard is sufficient when storage is unavailable.
        }
      } catch (error) {
        console.error('Unable to publish automatic group welcome:', error);
      } finally {
        reticulumWelcomePublishInFlightRef.current.delete(welcomeKey);
      }
    })();
  }, [
    chatKeysLocked,
    decideGroupSendNow,
    groupKeyState,
    groupSendingKeysRevision,
    groupMentionMembers,
    messages,
    myAddress,
    myName,
    publishReticulumGroupChatEvent,
    reticulumChatEnabled,
    selectedGroupAvatarOwnerName,
    reticulumMemberRolesReadyForSelectedGroup,
    selectedGroup,
    selectedGroupName,
  ]);

  // Notes about the keys this account published for the open group (who
  // the new key added and who is out), posted in general once they can go.
  useGroupKeyUpdateNoticeSender({
    enabled:
      reticulumChatEnabled &&
      reticulumMemberRolesReadyForSelectedGroup &&
      !chatKeysLocked,
    groupId: Number(selectedGroup),
    myAddress,
    generalChannelId: DEFAULT_RETICULUM_CHANNEL_ID,
    messages,
    preview: () =>
      previewGroupSend(decideGroupSendNow(Number(selectedGroup), 'g')),
    publish: publishReticulumGroupChatEvent,
    wake: `${groupSendClock}:${groupSendingKeysRevision}:${
      groupKeyState?.g?.state ?? ''
    }:${groupKeyState?.g?.currentKeyNumber ?? ''}`,
  });

  const sendChatGroup = async ({
    groupId,
    typeMessage = undefined,
    chatReference = undefined,
    messageText,
  }: any) => {
    try {
      return new Promise((res, rej) => {
        window
          .sendMessage(
            'sendChatGroup',
            {
              groupId,
              typeMessage,
              chatReference,
              messageText,
            },
            TIME_MINUTES_2_IN_MILLISECONDS
          )
          .then((response) => {
            if (!response?.error) {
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
      throw new Error(error);
    }
  };

  const applyReticulumChatItem = useCallback(
    (item) => {
      if (
        !item ||
        isChatSenderBlocked(item) ||
        isReticulumHiddenAuthor(item?.sender)
      )
        return;
      const targetReference = item.chatReference;
      const itemType =
        item?.eventType || item?.decryptedData?.type || item?.type;
      const isReactionItem =
        itemType === 'reaction' ||
        itemType === 'reaction_add' ||
        itemType === 'reaction_remove';

      if (targetReference && itemType === 'delete') {
        setMessages((prev) =>
          prev.some(
            (message) =>
              message?.signature === targetReference ||
              message?.tempSignature === targetReference
          )
            ? prev.filter(
                (message) =>
                  message?.signature !== targetReference &&
                  message?.tempSignature !== targetReference
              )
            : prev
        );
        setChatReferences((prev) => {
          if (prev?.[targetReference]?.deleted === true) return prev;
          return {
            ...prev,
            [targetReference]: {
              deleted: true,
            },
          };
        });
        return;
      }

      // Reference-only events never correspond to an optimistic message row.
      // Sending deletes through the shared queue processor creates an unrelated
      // provider state update (and a second delayed one) on every listener pass.
      const incomingSpecialId =
        item?.specialId || item?.decryptedData?.specialId;
      const hasPendingOptimisticMatch = Boolean(
        incomingSpecialId &&
        queueChatsRef.current?.[reticulumChatQueueId]?.some(
          (queuedItem) => queuedItem?.message?.specialId === incomingSpecialId
        )
      );
      // Historical Reticulum events are already persisted messages. Running
      // every replayed event through the shared optimistic queue schedules a
      // provider update (plus a delayed cleanup) even when there is nothing to
      // reconcile. A large replay can therefore exceed React's nested-update
      // limit while another Q-Chat surface, such as Qortal Land, is mounting.
      const processed = hasPendingOptimisticMatch
        ? processWithNewMessages([item], reticulumChatQueueId)
        : [item];
      const nextItem = processed?.[0] || item;
      if (
        isChatSenderBlocked(nextItem) ||
        isReticulumHiddenAuthor(nextItem?.sender)
      )
        return;

      if (
        targetReference &&
        (itemType === 'edit' || nextItem?.isEdited || isReactionItem)
      ) {
        setChatReferences((prev) => {
          const organized = { ...prev };
          if (itemType === 'edit' || nextItem?.isEdited) {
            const nextEdit = buildReticulumEditReference(nextItem);
            if (
              isSameReticulumEditReference(
                organized[targetReference]?.edit,
                nextEdit
              )
            ) {
              return prev;
            }
            organized[targetReference] = {
              ...(organized[targetReference] || {}),
              edit: nextEdit,
              editTimes: mergeEditTimes(
                organized[targetReference]?.editTimes,
                nextEdit.timestamp
              ),
            };
            return organized;
          }

          const content = nextItem?.content || nextItem?.decryptedData?.content;
          const sender = nextItem.sender;
          const contentState =
            nextItem?.contentState !== undefined
              ? nextItem.contentState
              : nextItem?.decryptedData?.contentState;
          if (!content || !sender) return organized;
          organized[targetReference] = {
            ...(organized[targetReference] || {}),
            reactions: organized[targetReference]?.reactions || {},
          };
          organized[targetReference].reactions[content] =
            organized[targetReference].reactions[content] || [];
          organized[targetReference].reactions[content] = organized[
            targetReference
          ].reactions[content].filter((reaction) => reaction.sender !== sender);
          if (contentState !== false) {
            organized[targetReference].reactions[content].push(nextItem);
          }
          if (organized[targetReference].reactions[content].length === 0) {
            delete organized[targetReference].reactions[content];
          }
          return organized;
        });
        return;
      }

      setMessages((prev) => {
        const existingIndex = prev.findIndex(
          (message) => message.signature === nextItem.signature
        );
        if (existingIndex !== -1) {
          const existingMessage = prev[existingIndex];
          if (
            existingMessage?.privilegedMentionAuthorized !==
            nextItem?.privilegedMentionAuthorized
          ) {
            const next = [...prev];
            next[existingIndex] = {
              ...existingMessage,
              directMentionAuthorized:
                nextItem.directMentionAuthorized === true,
              privilegedMentionAuthorized:
                nextItem.privilegedMentionAuthorized === true,
            };
            return next;
          }
          if (
            nextItem.senderName &&
            existingMessage?.senderName !== nextItem.senderName
          ) {
            const next = [...prev];
            next[existingIndex] = {
              ...existingMessage,
              senderName: nextItem.senderName,
            };
            return next;
          }
          return prev;
        }
        return [...prev, nextItem];
      });
    },
    [
      isChatSenderBlocked,
      isReticulumHiddenAuthor,
      processWithNewMessages,
      reticulumChatQueueId,
    ]
  );

  // Groups in which a sealed event was seen: they encrypt, so their plain
  // messages (GO's own included, as GO sends plain) carry the "Not
  // encrypted" mark. Conversion reads the selected group's answer from a
  // ref; when it changes, the items already held are brought in step.
  const [reticulumSealedGroupIds, setReticulumSealedGroupIds] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const noteReticulumGroupSealedEvent = useCallback((groupId: unknown) => {
    const key = String(groupId ?? '');
    if (!key) return;
    setReticulumSealedGroupIds((current) => {
      if (current.has(key)) return current;
      const next = new Set(current);
      next.add(key);
      return next;
    });
  }, []);
  // Also where the send policy says the group encrypts (its newest key
  // lists recipients, or the engine recorded it).
  const reticulumGroupEncrypts =
    reticulumChatEnabled &&
    isPrivate !== false &&
    (reticulumSealedGroupIds.has(String(selectedGroup ?? '')) ||
      groupE2eEncrypts === true);
  const reticulumGroupEncryptsRef = useRef(reticulumGroupEncrypts);
  reticulumGroupEncryptsRef.current = reticulumGroupEncrypts;
  useEffect(() => {
    if (!reticulumChatEnabled) return;
    const inStep = (item) => {
      if (
        !item ||
        item.reticulumChat !== true ||
        item.syntheticReticulumCalendarSystem === true
      ) {
        return item;
      }
      const notEncrypted =
        reticulumGroupEncrypts && item.reticulumPayloadState === 'plain';
      return item.isNotEncrypted === notEncrypted
        ? item
        : { ...item, isNotEncrypted: notEncrypted };
    };
    if (messages.some((item) => inStep(item) !== item)) {
      setMessages((current) => current.map(inStep));
    }
    if (
      Object.values(chatReferences || {}).some(
        (reference: any) =>
          reference?.edit && inStep(reference.edit) !== reference.edit
      )
    ) {
      setChatReferences((current) => {
        const next = { ...current };
        for (const [key, reference] of Object.entries(current || {})) {
          const edit = (reference as any)?.edit;
          if (edit && inStep(edit) !== edit) {
            next[key] = { ...(reference as any), edit: inStep(edit) };
          }
        }
        return next;
      });
    }
  }, [chatReferences, messages, reticulumChatEnabled, reticulumGroupEncrypts]);

  const convertReticulumEventToChatItem = useCallback(
    async (
      event,
      options?: {
        channelId?: string;
      }
    ) => {
      if (!event || Number(event.groupId) !== Number(selectedGroup))
        return null;
      const activeChannelId =
        normalizeReticulumChannelName(options?.channelId || '') ||
        selectedReticulumChannelId;
      const eventChannelId =
        normalizeReticulumChannelName(
          event.channelId || DEFAULT_RETICULUM_CHANNEL_ID
        ) || DEFAULT_RETICULUM_CHANNEL_ID;
      const isChannelMetadataEvent =
        typeof event.eventType === 'string' &&
        (event.eventType.startsWith('channel_') ||
          event.eventType.startsWith('category_'));
      if (
        !isChannelMetadataEvent &&
        isReticulumHiddenAuthor(event.authorAddress)
      ) {
        return null;
      }
      const eventChannel = reticulumAllChannelsForSelectedGroup.find(
        (channel) => channel.channelId === eventChannelId
      );
      if (
        !isChannelMetadataEvent &&
        eventChannel?.readMode === RETICULUM_CHANNEL_READ_MODE_ADMINS &&
        !isReticulumChannelAdmin
      ) {
        return null;
      }
      if (!isChannelMetadataEvent && eventChannelId !== activeChannelId) {
        return null;
      }
      const eventExpiresAt = Number(event.expiresAt);
      const baseItem = {
        signature: event.eventId,
        id: event.eventId,
        groupId: event.groupId,
        channelId: eventChannelId,
        sender: event.authorAddress,
        senderName:
          event.authorPrimaryName ||
          (event.senderName && event.senderName !== event.authorAddress
            ? event.senderName
            : undefined) ||
          reticulumMemberNameByAddress.get(event.authorAddress) ||
          (event.authorAddress === myAddress ? myName : undefined),
        timestamp: event.timestamp,
        expiresAt:
          Number.isFinite(eventExpiresAt) && eventExpiresAt > 0
            ? Math.floor(eventExpiresAt)
            : null,
        data: event.encryptedPayload,
        chatReference: event.targetEventId || undefined,
        eventType: event.eventType,
        repliedTo: event.replyToEventId || undefined,
        replyTargetDeleted: event.replyTargetDeleted === true,
        directMentionAuthorized: event.directMentionAuthorized === true,
        privilegedMentionAuthorized: event.privilegedMentionAuthorized === true,
        reticulumChat: true,
        syntheticReticulumCalendarSystem: false,
        // Own post written on this phone (GO): when, and whether a node
        // fetched it from here yet. Absent on every other row.
        ...reticulumPostDeliveryItemFields(event),
        // Read from the history it already has its newest text.
        ...editedItemFields(event),
      };
      let decryptedData = null;
      const payloadState = reticulumPayloadState(event, event.encryptedPayload);
      // The key list the event was sealed for (null when plain): replies,
      // edits, reactions and deletes of an admins-only message stay admins
      // only.
      const e2eScope = groupEnvelopeScopeOf(
        parseE2eEnvelope(event.encryptedPayload)?.s
      );
      // A sealed event shows that this group encrypts: its plain messages
      // get the "Not encrypted" mark.
      if (
        !isChannelMetadataEvent &&
        isE2eEnvelope(event.encryptedPayload) &&
        Number(event.groupId) === Number(selectedGroup)
      ) {
        noteReticulumGroupSealedEvent(event.groupId);
      }
      if (reticulumChatEnabled || isPrivate === false) {
        // The engine opens end-to-end envelopes; their text comes as
        // openedPayload. An envelope that isn't open is never shown as text.
        const payloadText = reticulumGroupPayloadText(event);
        if (payloadText === null) {
          decryptedData = {};
        } else {
          try {
            decryptedData = JSON.parse(payloadText);
          } catch {
            decryptedData = { messageText: payloadText };
          }
        }
      } else {
        if (!secretKeyRef.current) return null;
        const decrypted = await window.sendMessage('decryptSingle', {
          data: [baseItem],
          secretKeyObject: secretKeyRef.current,
        });
        decryptedData = decrypted?.[0]?.decryptedData;
      }
      if (!decryptedData) return null;
      const payloadPending =
        payloadState === 'waiting_key' || payloadState === 'unreadable'
          ? payloadState
          : null;
      if (isChannelMetadataEvent) {
        const eventId = typeof event.eventId === 'string' ? event.eventId : '';
        if (
          payloadPending ||
          (eventId &&
            appliedReticulumChannelMetadataEventIdsRef.current.has(eventId))
        ) {
          return null;
        }
        // The engine reads the settings from its own stored copy of the event.
        const result = await window.reticulumChat?.applyChannelMetadata?.(
          event.eventId
        );
        if (result?.success) {
          if (eventId)
            appliedReticulumChannelMetadataEventIdsRef.current.add(eventId);
          await refreshReticulumChannels();
        }
        return null;
      }
      if (payloadPending) {
        // A delete needs only its signed target. Other changes wait until
        // they can be read; a message shows that it is waiting.
        if (
          event.eventType !== 'message' &&
          event.eventType !== 'attachment_manifest' &&
          event.eventType !== 'delete'
        ) {
          return null;
        }
        if (event.eventType !== 'delete') {
          return {
            ...baseItem,
            decryptedData: {},
            message: '',
            messageText: '',
            text: '',
            reticulumPayloadPending: payloadPending,
            reticulumPayloadState: payloadState,
            payloadState,
            e2eScope,
            isNotEncrypted: false,
            unread: event.authorAddress === myAddress ? false : true,
          };
        }
      }
      const normalizedText = normalizeReticulumChatHtmlContent(
        decryptedData.message || decryptedData.messageText
      );
      const normalizedDecryptedData = {
        ...decryptedData,
        ...(decryptedData.message !== undefined
          ? { message: normalizedText }
          : {}),
        ...(decryptedData.messageText !== undefined
          ? { messageText: normalizedText }
          : {}),
        ...(Array.isArray(decryptedData.images)
          ? {
              images: decryptedData.images.map((image) => {
                if (
                  !image ||
                  typeof image !== 'object' ||
                  image.reticulumResource !== true
                ) {
                  return image;
                }
                const fileHash =
                  typeof image.fileHash === 'string' ? image.fileHash : '';
                return {
                  ...image,
                  fileHash,
                };
              }),
            }
          : {}),
        ...(Array.isArray(decryptedData.attachments)
          ? {
              attachments: decryptedData.attachments.map((attachment) => {
                if (
                  !attachment ||
                  typeof attachment !== 'object' ||
                  attachment.reticulumResource !== true
                ) {
                  return attachment;
                }
                const fileHash =
                  typeof attachment.fileHash === 'string'
                    ? attachment.fileHash
                    : '';
                return {
                  ...attachment,
                  fileHash,
                };
              }),
            }
          : {}),
      };
      const payloadHasDataField = Object.prototype.hasOwnProperty.call(
        normalizedDecryptedData,
        'data'
      );
      return {
        ...mergeReticulumPayloadWithVerifiedEnvelope(normalizedDecryptedData, {
          ...baseItem,
          chatReference:
            event.targetEventId || normalizedDecryptedData.chatReference,
          repliedTo: event.replyToEventId || normalizedDecryptedData.repliedTo,
        }),
        // `data` is an application-content field in older chat payloads, not
        // event identity. Preserve the previous payload-first behavior for it
        // while keeping the raw event payload as the fallback.
        data: payloadHasDataField
          ? normalizedDecryptedData.data
          : baseItem.data,
        message: normalizedText,
        messageText: normalizedText,
        text: normalizedText,
        reticulumPayloadState: payloadState,
        payloadState,
        e2eScope,
        // Reticulum: a plain message in a group that encrypts (MessageItem
        // marks it "Not encrypted"); kept in step with the group's state
        // above. Legacy chat: a public group's message, as before.
        isNotEncrypted: reticulumChatEnabled
          ? payloadState === 'plain' && reticulumGroupEncryptsRef.current
          : isPrivate === false && payloadState === 'plain',
        unread: event.authorAddress === myAddress ? false : true,
      };
    },
    [
      isPrivate,
      isReticulumChannelAdmin,
      myAddress,
      myName,
      noteReticulumGroupSealedEvent,
      refreshReticulumChannels,
      reticulumChatEnabled,
      reticulumAllChannelsForSelectedGroup,
      isReticulumHiddenAuthor,
      reticulumMemberNameByAddress,
      selectedGroup,
      selectedReticulumChannelId,
    ]
  );

  const loadReticulumDiscussion = useCallback(
    async (rootEventId: string) => {
      if (!rootEventId || !reticulumChatEnabled) return;
      if (reticulumDiscussionRootIdRef.current !== rootEventId) return;
      const sequence = ++reticulumDiscussionLoadSequenceRef.current;
      try {
        const events = await getReticulumDiscussionMessages(rootEventId);
        const firstEventId = discussionFirstEventId(rootEventId, events);
        if (
          firstEventId !== rootEventId &&
          reticulumDiscussionLoadSequenceRef.current === sequence
        ) {
          // Opened from a reply: read again as its first message's, which
          // also ends the loading.
          reticulumDiscussionLoadSequenceRef.current += 1;
          setReticulumDiscussionRootId(firstEventId);
          return;
        }
        const discussion = readDiscussionEvents(
          events,
          (address) =>
            isChatSenderBlocked({ sender: String(address) }) ||
            isReticulumHiddenAuthor(address)
        );
        const converted = await Promise.all(
          discussion.messages.map((event) =>
            convertReticulumEventToChatItem(event)
          )
        );
        if (
          reticulumDiscussionLoadSequenceRef.current !== sequence ||
          reticulumDiscussionRootIdRef.current !== rootEventId
        ) {
          return;
        }
        setReticulumDiscussionMessages(converted.filter(Boolean));
        setReticulumDiscussionReactions(discussion.reactions);
      } catch (error) {
        if (reticulumDiscussionLoadSequenceRef.current === sequence) {
          // What is shown stays: reading it again is what failed.
          console.error('[ReticulumChat] Failed to load discussion', error);
        }
      } finally {
        if (reticulumDiscussionLoadSequenceRef.current === sequence) {
          setIsReticulumDiscussionLoading(false);
        }
      }
    },
    [
      convertReticulumEventToChatItem,
      getReticulumDiscussionMessages,
      isChatSenderBlocked,
      isReticulumHiddenAuthor,
      reticulumChatEnabled,
    ]
  );

  const openReticulumDiscussion = useCallback(
    (message: any) => {
      const eventId = String(message?.signature || '');
      if (!eventId) return;
      const rootEventId =
        reticulumDiscussionIndex.rootByEventId[eventId] || eventId;
      setReticulumDiscussionRootId(rootEventId);
      setReticulumDiscussionOpenedFrom(message?.repliedTo ? eventId : '');
      setReticulumDiscussionOpenedScope(
        groupEnvelopeScopeOf(message?.e2eScope)
      );
      setReticulumDiscussionMessages([]);
      setReticulumDiscussionReactions({});
      setReticulumDiscussionReplyTo(null);
      setIsReticulumDiscussionLoading(true);
    },
    [reticulumDiscussionIndex.rootByEventId]
  );

  const closeReticulumDiscussion = useCallback(() => {
    reticulumDiscussionLoadSequenceRef.current += 1;
    reticulumDiscussionFileSequenceRef.current += 1;
    setReticulumDiscussionRootId('');
    setReticulumDiscussionOpenedFrom('');
    setReticulumDiscussionMessages([]);
    setReticulumDiscussionReactions({});
    setReticulumDiscussionReplyTo(null);
    setIsReticulumDiscussionLoading(false);
    setIsPreparingReticulumDiscussionFile(false);
    setIsCompressingReticulumDiscussionGif(false);
    setReticulumLargeImageChoice((current) =>
      current?.target === 'discussion' ? null : current
    );
    stopReticulumTyping();
    setReticulumDiscussionFiles((current) => {
      current.forEach((file) => {
        if (file.previewUrl) URL.revokeObjectURL(file.previewUrl);
        if (file.temporaryFilePath) {
          void window.reticulumResources?.releaseConvertedMedia?.(
            file.temporaryFilePath
          );
        }
      });
      return [];
    });
  }, [stopReticulumTyping]);

  useEffect(() => {
    closeReticulumDiscussion();
  }, [closeReticulumDiscussion, selectedGroup, selectedReticulumChannelId]);

  const activeReticulumDiscussionReplyCount = reticulumDiscussionRootId
    ? reticulumDiscussionIndex.replyCounts[reticulumDiscussionRootId] || 0
    : 0;

  useEffect(() => {
    if (!reticulumDiscussionRootId) return;
    void loadReticulumDiscussion(reticulumDiscussionRootId);
  }, [
    activeReticulumDiscussionReplyCount,
    loadReticulumDiscussion,
    reticulumDiscussionRootId,
  ]);

  // A reply shown waiting for its key opens once the key comes: same count.
  const reloadOpenedReticulumDiscussion = useCallback(
    (rootEventId: string) => {
      void loadReticulumDiscussion(rootEventId);
    },
    [loadReticulumDiscussion]
  );
  useReticulumDiscussionReopen({
    enabled: reticulumChatEnabled,
    groupId: selectedGroup,
    rootEventId: reticulumDiscussionRootId,
    messages: reticulumDiscussionMessages,
    reload: reloadOpenedReticulumDiscussion,
  });

  const sendReticulumDiscussionReply = useCallback(
    async (draft: ReticulumDiscussionDraft) => {
      if (!reticulumDiscussionRootId || !canWriteSelectedReticulumChannel) {
        return false;
      }
      let ownsSendingState = false;
      try {
        if (isSendingRef.current || isSending) return false;
        if (
          new TextEncoder().encode(JSON.stringify(draft.messageText))
            .byteLength > MAX_SIZE_MESSAGE
        ) {
          throw new Error(
            `Message is too long (maximum ${MAX_SIZE_MESSAGE} bytes)`
          );
        }
        isSendingRef.current = true;
        setIsSending(true);
        ownsSendingState = true;
        stopReticulumTyping();
        const images = await Promise.all(
          reticulumDiscussionFiles
            .filter((file) => file.isImage)
            .map(async (file, index) => {
              const metadata = {
                feature: 'reticulum-chat',
                groupId: selectedGroup,
                attachmentKind: 'image',
                originalMimeType: file.mimeType,
                ...(file.width && file.height
                  ? { height: file.height, width: file.width }
                  : {}),
              };
              const imported = file.filePath
                ? await window.reticulumResources?.importFilePath?.({
                    encrypted: false,
                    fileName:
                      file.fileName ||
                      `discussion-image-${Date.now()}-${index}`,
                    filePath: file.filePath,
                    metadata,
                    mimeType: file.mimeType || 'image/webp',
                    namespace: 'reticulum-group-resource',
                    ownerId: `${selectedGroup}:${myAddress}`,
                  })
                : await window.reticulumResources?.importBase64?.({
                    base64: file.base64 || '',
                    encrypted: false,
                    fileName:
                      file.fileName ||
                      `discussion-image-${Date.now()}-${index}`,
                    metadata,
                    mimeType: file.mimeType || 'image/webp',
                    namespace: 'reticulum-group-resource',
                    ownerId: `${selectedGroup}:${myAddress}`,
                  });
              if (!imported?.success || !imported.manifest) {
                throw new Error(
                  imported?.error || 'Reticulum image resource import failed'
                );
              }
              return {
                ...(imported.manifest as Record<string, unknown>),
                ...(file.width && file.height
                  ? { height: file.height, width: file.width }
                  : {}),
                reticulumResource: true,
                timestamp: Date.now(),
              };
            })
        );
        const attachments = await Promise.all(
          reticulumDiscussionFiles
            .filter((file) => !file.isImage)
            .map(async (file) => {
              if (!file.filePath) {
                throw new Error('File attachments require a local file path');
              }
              const imported =
                await window.reticulumResources?.importFilePath?.({
                  encrypted: false,
                  fileName: file.fileName,
                  filePath: file.filePath,
                  metadata: {
                    attachmentKind: 'file',
                    feature: 'reticulum-chat',
                    groupId: selectedGroup,
                  },
                  mimeType: file.mimeType || 'application/octet-stream',
                  namespace: 'reticulum-group-resource',
                  ownerId: `${selectedGroup}:${myAddress}`,
                });
              if (!imported?.success || !imported.manifest) {
                throw new Error(
                  imported?.error || 'Reticulum file resource import failed'
                );
              }
              return {
                ...(imported.manifest as Record<string, unknown>),
                reticulumResource: true,
                timestamp: Date.now(),
              };
            })
        );
        const mentionedAddresses = resolveMentionedAddresses(
          draft.htmlContent || ''
        );
        const mentionTargets = resolveMentionTargets(draft.htmlContent || '');
        const messageExpiryPayload = buildReticulumMessageExpiryPayload(
          draft.expiryDurationMs,
          selectedReticulumChannelExpiryDurationMs
        );
        const replyToEventId =
          draft.replyTo?.signature || reticulumDiscussionRootId;
        const payload = JSON.stringify({
          ...(attachments.length > 0 ? { attachments } : {}),
          repliedTo: replyToEventId,
          type: '',
          specialId: uid.rnd(),
          images,
          mentionedAddresses,
          mentionTargets,
          isEdited: false,
          messageText: draft.messageText,
          ...messageExpiryPayload,
          version: 3,
        });
        const result = await publishReticulumGroupChatEvent({
          payload,
          eventType: 'message',
          mentionedAddresses,
          mentionTargets,
          replyToEventId,
          targetScope: discussionAnswerScope(
            reticulumDiscussionThreadScope,
            draft.answers
          ),
        });
        if (!result?.success) {
          throw new Error(result?.error || 'Unable to send discussion reply');
        }
        setReticulumDiscussionFiles((current) => {
          current.forEach((file) => {
            if (file.previewUrl) URL.revokeObjectURL(file.previewUrl);
            if (file.temporaryFilePath) {
              void window.reticulumResources?.releaseConvertedMedia?.(
                file.temporaryFilePath
              );
            }
          });
          return [];
        });
        await loadReticulumDiscussion(reticulumDiscussionRootId);
        return true;
      } catch (error) {
        setInfoSnack({
          type: 'error',
          message:
            error instanceof Error
              ? error.message
              : 'Unable to send discussion reply',
        });
        setOpenSnack(true);
        return false;
      } finally {
        if (ownsSendingState) {
          isSendingRef.current = false;
          setIsSending(false);
        }
      }
    },
    [
      canWriteSelectedReticulumChannel,
      isSending,
      loadReticulumDiscussion,
      myAddress,
      publishReticulumGroupChatEvent,
      resolveMentionedAddresses,
      resolveMentionTargets,
      reticulumDiscussionThreadScope,
      reticulumDiscussionFiles,
      reticulumDiscussionRootId,
      selectedGroup,
      selectedReticulumChannelExpiryDurationMs,
      setInfoSnack,
      setOpenSnack,
      stopReticulumTyping,
      t,
    ]
  );

  useEffect(() => {
    reticulumSearchPageCursorsRef.current = [null];
    setReticulumSearchPage(0);
  }, [
    reticulumSearchAfterDate,
    reticulumSearchAuthorFilter,
    reticulumSearchBeforeDate,
    reticulumSearchChannelFilter,
    reticulumSearchHasFilter,
    reticulumSearchQuery,
    reticulumSearchSort,
    selectedGroup,
  ]);

  useEffect(() => {
    if (!reticulumChatEnabled || !reticulumSearchOpen || !selectedGroup) {
      setReticulumSearchResults([]);
      setReticulumSearchError('');
      setReticulumSearchHasNextPage(false);
      setIsReticulumSearchLoading(false);
      return;
    }
    const query = reticulumSearchQuery.trim();
    const hasExplicitFilters =
      reticulumSearchChannelFilter !== RETICULUM_SEARCH_CHANNEL_CURRENT ||
      Boolean(reticulumSearchAuthorFilter) ||
      reticulumSearchHasFilter !== RETICULUM_SEARCH_HAS_ANY ||
      Boolean(reticulumSearchAfterDate) ||
      Boolean(reticulumSearchBeforeDate) ||
      reticulumSearchSort !== 'relevance';
    if (query.length < 2 && !hasExplicitFilters) {
      setReticulumSearchResults([]);
      setReticulumSearchError('');
      setReticulumSearchHasNextPage(false);
      setIsReticulumSearchLoading(false);
      return;
    }
    const requestSeq = reticulumSearchRequestSeqRef.current + 1;
    reticulumSearchRequestSeqRef.current = requestSeq;
    setIsReticulumSearchLoading(true);
    setReticulumSearchError('');
    const timeout = window.setTimeout(() => {
      void (async () => {
        try {
          const channelIds =
            reticulumSearchChannelFilter === RETICULUM_SEARCH_CHANNEL_CURRENT
              ? [selectedReticulumChannelId]
              : reticulumSearchChannelFilter === RETICULUM_SEARCH_CHANNEL_ALL
                ? undefined
                : [reticulumSearchChannelFilter];
          const afterTimestamp = localDateStringToTimestamp(
            reticulumSearchAfterDate
          );
          const beforeTimestamp = localDateStringToTimestamp(
            reticulumSearchBeforeDate
          );
          const canUseCursorPaging =
            reticulumSearchSort === 'newest' ||
            reticulumSearchSort === 'oldest' ||
            query.length < 2;
          const cursor =
            canUseCursorPaging && reticulumSearchPage > 0
              ? reticulumSearchPageCursorsRef.current[reticulumSearchPage]
              : null;
          const results = (await window.reticulumChat?.search?.(query, {
            groupIds: [Number(selectedGroup)],
            channelIds,
            authorAddresses: reticulumSearchAuthorFilter
              ? [reticulumSearchAuthorFilter]
              : undefined,
            beforeTimestamp,
            afterTimestamp,
            hasAttachment:
              reticulumSearchHasFilter === RETICULUM_SEARCH_HAS_ATTACHMENT,
            hasLink: reticulumSearchHasFilter === RETICULUM_SEARCH_HAS_LINK,
            sort: reticulumSearchSort,
            limit: RETICULUM_SEARCH_PAGE_SIZE + 1,
            offset: cursor
              ? undefined
              : reticulumSearchPage * RETICULUM_SEARCH_PAGE_SIZE,
            cursor: cursor ?? undefined,
          })) as ReticulumSearchResult[] | undefined;
          if (reticulumSearchRequestSeqRef.current !== requestSeq) return;
          const visibleResults = (results ?? []).filter((result) => {
            if (isReticulumHiddenAuthor(result?.event?.authorAddress)) {
              return false;
            }
            const channelId =
              normalizeReticulumChannelName(result?.event?.channelId || '') ||
              DEFAULT_RETICULUM_CHANNEL_ID;
            return reticulumVisibleChannelIds.has(channelId);
          });
          setReticulumSearchHasNextPage(
            visibleResults.length > RETICULUM_SEARCH_PAGE_SIZE
          );
          setReticulumSearchResults(
            visibleResults.slice(0, RETICULUM_SEARCH_PAGE_SIZE)
          );
          const pageResults = visibleResults.slice(
            0,
            RETICULUM_SEARCH_PAGE_SIZE
          );
          const nextCursor = pageResults[pageResults.length - 1]?.cursor;
          if (canUseCursorPaging) {
            const nextPageCursors = reticulumSearchPageCursorsRef.current.slice(
              0,
              reticulumSearchPage + 1
            );
            if (
              visibleResults.length > RETICULUM_SEARCH_PAGE_SIZE &&
              nextCursor
            ) {
              nextPageCursors[reticulumSearchPage + 1] = nextCursor;
            }
            reticulumSearchPageCursorsRef.current = nextPageCursors;
          }
        } catch (error) {
          if (reticulumSearchRequestSeqRef.current !== requestSeq) return;
          console.error('[ReticulumChat] search failed', error);
          setReticulumSearchResults([]);
          setReticulumSearchHasNextPage(false);
          setReticulumSearchError('Search failed');
        } finally {
          if (reticulumSearchRequestSeqRef.current === requestSeq) {
            setIsReticulumSearchLoading(false);
          }
        }
      })();
    }, 220);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [
    myAddress,
    isReticulumHiddenAuthor,
    reticulumChatEnabled,
    reticulumSearchAfterDate,
    reticulumSearchAuthorFilter,
    reticulumSearchBeforeDate,
    reticulumSearchChannelFilter,
    reticulumSearchHasFilter,
    reticulumSearchOpen,
    reticulumSearchPage,
    reticulumSearchQuery,
    reticulumSearchSort,
    reticulumVisibleChannelIds,
    selectedGroup,
    selectedReticulumChannelId,
  ]);

  const reticulumSearchAuthorName = useCallback(
    (event: ReticulumSearchResult['event']) => {
      const address = event?.authorAddress || '';
      return (
        event?.authorPrimaryName ||
        (event?.senderName && event.senderName !== address
          ? event.senderName
          : undefined) ||
        reticulumMemberNameByAddress.get(address) ||
        address
      );
    },
    [reticulumMemberNameByAddress]
  );

  const handleReticulumSearchResultClick = useCallback(
    (result: ReticulumSearchResult) => {
      const event = result?.event;
      if (!event?.eventId || !selectedGroup) return;
      const groupId = Number(selectedGroup);
      if (!Number.isInteger(groupId) || groupId <= 0) return;
      const channelId =
        normalizeReticulumChannelName(event.channelId || '') ||
        DEFAULT_RETICULUM_CHANNEL_ID;
      if (!reticulumVisibleChannelIds.has(channelId)) return;
      const requestId = ++reticulumSearchNavigationRequestRef.current;
      setPendingReticulumSearchNavigation({
        groupId,
        channelId,
        eventId: event.eventId,
        requestId,
      });
      setReticulumSearchScrollTarget((current) => ({
        messageId: event.eventId,
        nonce: (current?.nonce ?? 0) + 1,
        requestId,
      }));
      setSelectedReticulumChannelId(channelId);
      setIsLoading(true);
    },
    [reticulumVisibleChannelIds, selectedGroup]
  );

  useEffect(() => {
    const request = pendingReticulumSearchNavigation;
    if (!request) return;
    if (request.groupId !== Number(selectedGroup)) {
      if (request.requestId === reticulumSearchNavigationRequestRef.current) {
        if (
          reticulumSearchNavigationInFlightRef.current === request.requestId
        ) {
          reticulumSearchNavigationInFlightRef.current = 0;
        }
        if (reticulumSearchWindowOpenedRef.current === request.requestId) {
          reticulumSearchWindowOpenedRef.current = 0;
        }
        setReticulumSearchScrollTarget((current) =>
          current?.requestId === request.requestId ? null : current
        );
        setPendingReticulumSearchNavigation(null);
        setIsLoading(false);
      }
      return;
    }
    if (request.channelId !== selectedReticulumChannelId) {
      // A cross-channel result first updates the requested channel and reaches
      // this branch transiently, before its history request starts. Once a
      // request is in flight (or its window has opened), a later mismatch means
      // the reader navigated elsewhere. Release the global loading state rather
      // than leaving the abandoned search navigation pending indefinitely.
      const navigationStarted =
        reticulumSearchNavigationInFlightRef.current === request.requestId ||
        reticulumSearchWindowOpenedRef.current === request.requestId;
      if (
        navigationStarted &&
        request.requestId === reticulumSearchNavigationRequestRef.current
      ) {
        reticulumSearchNavigationInFlightRef.current = 0;
        reticulumSearchWindowOpenedRef.current = 0;
        setReticulumSearchScrollTarget((current) =>
          current?.requestId === request.requestId ? null : current
        );
        setPendingReticulumSearchNavigation(null);
        setIsLoading(false);
      }
      return;
    }
    if (!reticulumInitialHistoryReady) return;
    if (reticulumSearchNavigationInFlightRef.current === request.requestId) {
      return;
    }

    let cancelled = false;
    reticulumSearchNavigationInFlightRef.current = request.requestId;
    void (async () => {
      let openedWindow = false;
      try {
        const result = await openReticulumHistoryAroundEvent(request.eventId, {
          beforeLimit: 80,
          afterLimit: 40,
        });
        if (!result.success) {
          throw new Error('search_result_window_missing_target');
        }
        if (
          cancelled ||
          request.requestId !== reticulumSearchNavigationRequestRef.current
        ) {
          return;
        }
        openedWindow = true;
        reticulumSearchWindowOpenedRef.current = request.requestId;
      } catch (error) {
        if (
          cancelled ||
          request.requestId !== reticulumSearchNavigationRequestRef.current
        ) {
          return;
        }
        console.error('[ReticulumChat] search result window failed', error);
        setReticulumSearchScrollTarget((current) =>
          current?.requestId === request.requestId ? null : current
        );
        setInfoSnack({
          type: 'error',
          message: 'Unable to load search result',
        });
        setOpenSnack(true);
      } finally {
        if (!openedWindow) {
          if (
            reticulumSearchNavigationInFlightRef.current === request.requestId
          ) {
            reticulumSearchNavigationInFlightRef.current = 0;
          }
          if (reticulumSearchWindowOpenedRef.current === request.requestId) {
            reticulumSearchWindowOpenedRef.current = 0;
          }
          if (
            !cancelled &&
            request.requestId === reticulumSearchNavigationRequestRef.current
          ) {
            setPendingReticulumSearchNavigation((current) =>
              current?.requestId === request.requestId ? null : current
            );
            setIsLoading(false);
          }
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    openReticulumHistoryAroundEvent,
    pendingReticulumSearchNavigation,
    reticulumInitialHistoryReady,
    selectedGroup,
    selectedReticulumChannelId,
  ]);

  useEffect(() => {
    const request = pendingReticulumSearchNavigation;
    if (!request || request.groupId !== Number(selectedGroup)) return;
    if (request.channelId !== selectedReticulumChannelId) return;
    if (reticulumSearchWindowOpenedRef.current !== request.requestId) return;
    const eventContext = `${request.groupId}:${request.channelId}:${
      reticulumVisibilityChange?.revision || 0
    }:${reticulumHistoryWindowRevision}`;
    if (reticulumProcessedHistoryKey !== eventContext) return;

    const targetWasConverted = messages.some(
      (message) =>
        message?.signature === request.eventId ||
        message?.tempSignature === request.eventId ||
        message?.identifier === request.eventId ||
        message?.message?.signature === request.eventId
    );
    if (!targetWasConverted) {
      setReticulumSearchScrollTarget((current) =>
        current?.requestId === request.requestId ? null : current
      );
      setInfoSnack({
        type: 'error',
        message: 'Unable to load search result',
      });
      setOpenSnack(true);
    }
    if (reticulumSearchNavigationInFlightRef.current === request.requestId) {
      reticulumSearchNavigationInFlightRef.current = 0;
    }
    reticulumSearchWindowOpenedRef.current = 0;
    setPendingReticulumSearchNavigation((current) =>
      current?.requestId === request.requestId ? null : current
    );
    setIsLoading(false);
  }, [
    messages,
    pendingReticulumSearchNavigation,
    reticulumHistoryWindowRevision,
    reticulumProcessedHistoryKey,
    reticulumVisibilityChange?.revision,
    selectedGroup,
    selectedReticulumChannelId,
  ]);

  useEffect(() => {
    if (!reticulumChatEnabled) return;
    const eventContext = `${selectedGroup || ''}:${
      selectedReticulumChannelId || DEFAULT_RETICULUM_CHANNEL_ID
    }:${reticulumVisibilityChange?.revision || 0}:${reticulumHistoryWindowRevision}`;
    if (!reticulumInitialHistoryReady) return;
    const convertEventBatch = (events: any[]) =>
      Promise.all(
        events.map(async (event) => {
          const eventId =
            typeof event?.eventId === 'string' ? event.eventId : '';
          const payloadState = reticulumPayloadState(
            event,
            event?.encryptedPayload
          );
          try {
            return {
              eventId,
              item: await convertReticulumEventToChatItem(event),
              payloadState,
              succeeded: true,
            };
          } catch (error) {
            console.error(
              `[ReticulumChat] Failed to convert event ${eventId || 'unknown'}`,
              error
            );
            return { eventId, item: null, payloadState, succeeded: false };
          }
        })
      );

    if (reticulumProcessedHistoryKey !== eventContext) {
      const sequence = ++reticulumInitialHistoryBatchSequenceRef.current;
      let cancelled = false;
      void (async () => {
        const conversionResults = await convertEventBatch(reticulumChatEvents);
        if (
          cancelled ||
          sequence !== reticulumInitialHistoryBatchSequenceRef.current ||
          reticulumEventContextRef.current !== eventContext
        ) {
          return;
        }

        const nextHistory = buildReticulumInitialHistoryState(
          conversionResults.map((result) => result.item),
          {
            shouldExclude: (item) =>
              isChatSenderBlocked(item) ||
              isReticulumHiddenAuthor(item?.sender),
            reconcileItem: (item) => {
              const specialId = reticulumHistoryItemSpecialId(item);
              const hasPendingOptimisticMatch = Boolean(
                specialId &&
                queueChatsRef.current?.[reticulumChatQueueId]?.some(
                  (queuedItem) => queuedItem?.message?.specialId === specialId
                )
              );
              if (!hasPendingOptimisticMatch) return item;
              return (
                processWithNewMessages([item], reticulumChatQueueId)?.[0] ||
                item
              );
            },
          }
        );
        if (
          cancelled ||
          sequence !== reticulumInitialHistoryBatchSequenceRef.current ||
          reticulumEventContextRef.current !== eventContext
        ) {
          return;
        }

        const appliedEventIds = new Set(nextHistory.appliedEventIds);
        const appliedPayloadStates = new Map<string, string>();
        for (const result of conversionResults) {
          if (result.succeeded && result.eventId) {
            appliedEventIds.add(result.eventId);
          }
          if (result.eventId && appliedEventIds.has(result.eventId)) {
            appliedPayloadStates.set(result.eventId, result.payloadState);
          }
        }
        appliedReticulumEventIdsRef.current = appliedEventIds;
        appliedReticulumPayloadStatesRef.current = appliedPayloadStates;
        setMessages(nextHistory.messages);
        setChatReferences(nextHistory.chatReferences);
        setReticulumProcessedHistoryKey(eventContext);
      })();
      return () => {
        cancelled = true;
      };
    }

    if (reticulumChatEvents.length === 0) {
      return;
    }
    const existingMessagesById = new Map(
      messages
        .filter((message) => typeof message?.signature === 'string')
        .map((message) => [message.signature, message])
    );
    const eventsToApply = reticulumChatEvents.filter((event) => {
      const eventId = typeof event?.eventId === 'string' ? event.eventId : '';
      const alreadyApplied = Boolean(
        eventId && appliedReticulumEventIdsRef.current.has(eventId)
      );
      if (!alreadyApplied) return true;
      if (
        reticulumPayloadStateNeedsRefresh(
          appliedReticulumPayloadStatesRef.current.get(eventId),
          reticulumPayloadState(
            event,
            (event as { encryptedPayload?: unknown } | null)?.encryptedPayload
          )
        )
      ) {
        return true;
      }

      const eventSenderName =
        event?.authorPrimaryName ||
        (event?.senderName && event.senderName !== event.authorAddress
          ? event.senderName
          : undefined) ||
        reticulumMemberNameByAddress.get(event?.authorAddress);
      const existingMessage = existingMessagesById.get(eventId);
      const targetEventId =
        event?.eventType === 'edit' && event?.targetEventId
          ? String(event.targetEventId)
          : '';
      const existingEdit = targetEventId
        ? chatReferences?.[targetEventId]?.edit
        : undefined;
      return Boolean(
        reticulumHistoryEnvelopeNeedsRefresh(
          existingMessage,
          eventSenderName,
          event?.privilegedMentionAuthorized === true
        ) ||
        reticulumHistoryEnvelopeNeedsRefresh(
          existingEdit,
          eventSenderName,
          event?.privilegedMentionAuthorized === true
        )
      );
    });
    if (eventsToApply.length === 0) return;

    const sequence = ++reticulumInitialHistoryBatchSequenceRef.current;
    let cancelled = false;
    void (async () => {
      const conversionResults = await convertEventBatch(eventsToApply);
      if (
        cancelled ||
        sequence !== reticulumInitialHistoryBatchSequenceRef.current ||
        reticulumEventContextRef.current !== eventContext
      ) {
        return;
      }

      const nextHistory = buildReticulumInitialHistoryState(
        conversionResults.map((result) => result.item),
        {
          initialMessages: messages,
          initialChatReferences: chatReferences,
          shouldExclude: (item) =>
            isChatSenderBlocked(item) || isReticulumHiddenAuthor(item?.sender),
          reconcileItem: (item) => {
            const specialId = reticulumHistoryItemSpecialId(item);
            const hasPendingOptimisticMatch = Boolean(
              specialId &&
              queueChatsRef.current?.[reticulumChatQueueId]?.some(
                (queuedItem) => queuedItem?.message?.specialId === specialId
              )
            );
            if (!hasPendingOptimisticMatch) return item;
            return (
              processWithNewMessages([item], reticulumChatQueueId)?.[0] || item
            );
          },
        }
      );
      if (
        cancelled ||
        sequence !== reticulumInitialHistoryBatchSequenceRef.current ||
        reticulumEventContextRef.current !== eventContext
      ) {
        return;
      }

      for (const eventId of nextHistory.appliedEventIds) {
        appliedReticulumEventIdsRef.current.add(eventId);
      }
      for (const result of conversionResults) {
        if (result.succeeded && result.eventId) {
          appliedReticulumEventIdsRef.current.add(result.eventId);
        }
        if (
          result.eventId &&
          appliedReticulumEventIdsRef.current.has(result.eventId)
        ) {
          appliedReticulumPayloadStatesRef.current.set(
            result.eventId,
            result.payloadState
          );
        }
      }
      if (!conversionResults.some((result) => result.item)) return;
      const messagesChanged =
        nextHistory.messages.length !== messages.length ||
        nextHistory.messages.some(
          (message, index) => message !== messages[index]
        );
      const previousReferenceKeys = Object.keys(chatReferences);
      const nextReferenceKeys = Object.keys(nextHistory.chatReferences);
      const referencesChanged =
        previousReferenceKeys.length !== nextReferenceKeys.length ||
        nextReferenceKeys.some(
          (key) => nextHistory.chatReferences[key] !== chatReferences[key]
        );
      if (messagesChanged) setMessages(nextHistory.messages);
      if (referencesChanged) setChatReferences(nextHistory.chatReferences);
    })();
    return () => {
      cancelled = true;
    };
  }, [
    chatReferences,
    convertReticulumEventToChatItem,
    isChatSenderBlocked,
    isReticulumHiddenAuthor,
    messages,
    processWithNewMessages,
    reticulumChatEnabled,
    reticulumChatEvents,
    reticulumInitialHistoryReady,
    reticulumHistoryWindowRevision,
    reticulumMemberNameByAddress,
    reticulumProcessedHistoryKey,
    reticulumChatQueueId,
    reticulumVisibilityChange?.revision,
    selectedGroup,
    selectedReticulumChannelId,
  ]);

  useEffect(() => {
    if (!reticulumChatEnabled || !isActive || !pageVisible || !selectedGroup) {
      if (!isActive || !pageVisible) {
        reticulumReadWasActiveRef.current = false;
      }
      return;
    }
    const readEntryToken =
      typeof reticulumReadEntryToken === 'number'
        ? reticulumReadEntryToken
        : null;
    const entryTokenChanged =
      readEntryToken !== null &&
      readEntryToken !== lastReticulumReadEntryTokenRef.current;
    const wasAlreadyActive = reticulumReadWasActiveRef.current === true;
    reticulumReadWasActiveRef.current = true;
    if (!entryTokenChanged && !wasAlreadyActive) {
      return;
    }
    const groupId = Number(selectedGroup);
    if (!Number.isInteger(groupId) || groupId <= 0) return;
    const latestVisibleTimestamp = reticulumChatEvents.reduce<number>(
      (latest, event: any) => {
        if (Number(event?.groupId) !== groupId) return latest;
        const eventChannelId =
          normalizeReticulumChannelName(
            event?.channelId || DEFAULT_RETICULUM_CHANNEL_ID
          ) || DEFAULT_RETICULUM_CHANNEL_ID;
        if (eventChannelId !== selectedReticulumChannelId) return latest;
        const timestamp = Number(event?.timestamp);
        return Number.isFinite(timestamp)
          ? Math.max(latest, timestamp)
          : latest;
      },
      0
    );
    const channelSummary = reticulumChannelSummariesById.get(
      selectedReticulumChannelId
    );
    const latestSummaryTimestamp = Math.max(
      Number(channelSummary?.lastEvent?.timestamp) || 0,
      Number(channelSummary?.updatedAt) || 0
    );
    const latestTimestamp = Math.max(
      latestVisibleTimestamp,
      latestSummaryTimestamp
    );
    if (latestTimestamp <= 0) return;
    if (entryTokenChanged) {
      lastReticulumReadEntryTokenRef.current = readEntryToken;
    }
    const readKey = `${groupId}:${selectedReticulumChannelId}:${myAddress || ''}`;
    const enteredChannel = lastReticulumReadChannelKeyRef.current !== readKey;
    lastReticulumReadChannelKeyRef.current = readKey;
    const unreadCount = Math.max(0, Number(channelSummary?.unreadCount) || 0);
    if (
      unreadCount > 0 &&
      (enteredChannel || entryTokenChanged || !wasAlreadyActive)
    ) {
      deferredReticulumUnreadReadKeysRef.current.add(readKey);
      return;
    }
    if (deferredReticulumUnreadReadKeysRef.current.has(readKey)) return;
    const lastMarkedRead = lastReticulumMarkedReadRef.current;
    if (
      lastMarkedRead?.key === readKey &&
      lastMarkedRead.timestamp >= latestTimestamp
    ) {
      return;
    }
    lastReticulumMarkedReadRef.current = {
      key: readKey,
      timestamp: latestTimestamp,
    };
    void window.reticulumChat
      ?.markRead?.(
        groupId,
        selectedReticulumChannelId,
        latestTimestamp,
        myAddress
      )
      .then(() => {
        executeEvent('reticulum-chat-summaries-refresh', {});
      })
      .catch(() => {
        if (
          lastReticulumMarkedReadRef.current?.key === readKey &&
          lastReticulumMarkedReadRef.current?.timestamp === latestTimestamp
        ) {
          lastReticulumMarkedReadRef.current = null;
        }
      });
  }, [
    isActive,
    myAddress,
    pageVisible,
    reticulumReadEntryToken,
    reticulumChatEnabled,
    reticulumChatEvents,
    reticulumChannelSummariesById,
    selectedGroup,
    selectedReticulumChannelId,
  ]);

  const acknowledgeReticulumUnreadMessages = useCallback(() => {
    if (!pageVisibleRef.current) return;
    const groupId = Number(selectedGroup);
    if (!Number.isInteger(groupId) || groupId <= 0) return;
    const latestVisibleTimestamp = reticulumChatEvents.reduce<number>(
      (latest, event: any) => {
        if (Number(event?.groupId) !== groupId) return latest;
        const eventChannelId =
          normalizeReticulumChannelName(
            event?.channelId || DEFAULT_RETICULUM_CHANNEL_ID
          ) || DEFAULT_RETICULUM_CHANNEL_ID;
        if (eventChannelId !== selectedReticulumChannelId) return latest;
        const timestamp = Number(event?.timestamp);
        return Number.isFinite(timestamp)
          ? Math.max(latest, timestamp)
          : latest;
      },
      0
    );
    const channelSummary = reticulumChannelSummariesById.get(
      selectedReticulumChannelId
    );
    const latestTimestamp = Math.max(
      latestVisibleTimestamp,
      Number(channelSummary?.lastEvent?.timestamp) || 0,
      Number(channelSummary?.updatedAt) || 0
    );
    if (latestTimestamp <= 0) return;
    const readKey = `${groupId}:${selectedReticulumChannelId}:${myAddress || ''}`;
    deferredReticulumUnreadReadKeysRef.current.delete(readKey);
    lastReticulumMarkedReadRef.current = {
      key: readKey,
      timestamp: latestTimestamp,
    };
    void window.reticulumChat
      ?.markRead?.(
        groupId,
        selectedReticulumChannelId,
        latestTimestamp,
        myAddress
      )
      .then(() => {
        executeEvent('reticulum-chat-summaries-refresh', {});
      })
      .catch(() => {
        if (
          lastReticulumMarkedReadRef.current?.key === readKey &&
          lastReticulumMarkedReadRef.current?.timestamp === latestTimestamp
        ) {
          lastReticulumMarkedReadRef.current = null;
        }
      });
  }, [
    myAddress,
    reticulumChatEvents,
    reticulumChannelSummariesById,
    selectedGroup,
    selectedReticulumChannelId,
  ]);

  // Drops any measurement still running and forgets the split, for when the
  // composer is emptied.
  const resetComposerMeasure = () => {
    const seq = composerMeasureSeqRef.current;
    seq.started += 1;
    seq.applied = seq.started;
    setMessageSplit(COMPOSER_MESSAGE_SPLIT_NONE);
  };

  // The legacy private-group size rule: the encrypted HTML, plus overhead.
  const measureEncryptedChatHtml = async (
    html: string,
    secretKeyObject: any
  ): Promise<number> => {
    const message64 = await objectToBase64(JSON.stringify(html));
    const encryptSingle: any = await encryptChatMessage(
      message64,
      secretKeyObject
    );
    return (encryptSingle?.length || 0) + 200;
  };

  // Sets messageSize, and while over the limit how many messages the text
  // would be sent as (or why it cannot be), from the editor's current text.
  const measureComposer = async () => {
    const editor = editorRef.current;
    if (!editor) return;
    const seq = composerMeasureSeqRef.current;
    const token = ++seq.started;
    try {
      const encrypted = Boolean(isPrivate && !reticulumChatEnabled);
      // The group key already loaded, never getSecretKey(): measuring must
      // not start a key download or drive the group's loading state, e.g.
      // while a draft is restored mid-switch. Sending fetches the key itself.
      const secretKeyObject = encrypted ? secretKey : null;
      if (encrypted && !secretKeyObject) {
        // No key yet, so nothing can be measured (the composer is hidden
        // until there is one); do not leave another text's size on screen.
        if (token <= seq.applied) return;
        seq.applied = token;
        setMessageSize(0);
        setMessageSplit(COMPOSER_MESSAGE_SPLIT_NONE);
        return;
      }
      const doc = editor.getJSON() as ChatDocNode;
      const html = encrypted ? editor.getHTML() : undefined;
      const measured = await measureChatGroupComposer({
        doc,
        html,
        encryptedSize: encrypted
          ? (partHtml) => measureEncryptedChatHtml(partHtml, secretKeyObject)
          : null,
        schema: editor.schema,
      });
      if (token <= seq.applied) return;
      seq.applied = token;
      setMessageSize(measured.size);
      setMessageSplit(
        measured.size <= MAX_SIZE_MESSAGE
          ? COMPOSER_MESSAGE_SPLIT_NONE
          : measured.error
            ? { parts: null, error: measured.error }
            : { parts: measured.parts.length, error: null }
      );
    } catch (error) {
      // calc size error
    }
  };
  const measureComposerRef = useRef(measureComposer);
  measureComposerRef.current = measureComposer;

  const clearEditorContent = ({ focus = true }: { focus?: boolean } = {}) => {
    if (editorRef.current) {
      setMessageSize(0);
      resetComposerMeasure();
      setComposerHasText(false);
      // Sending closes the formatting tray and the full-screen composer too.
      setFormattingTrayResetKey((key) => key + 1);
      if (focus) {
        editorRef.current.chain().focus().clearContent().run();
      } else {
        editorRef.current.commands.clearContent();
      }
      if (myAddress && composerDraftKey) {
        if (onEditMessageRef.current) {
          // Only the edit ends here, sent or not. It never was the draft:
          // what was being written before it comes back.
          if (editLoadTimerRef.current) {
            clearTimeout(editLoadTimerRef.current);
            editLoadTimerRef.current = null;
          }
          saveDraftRef.current?.flush();
          const draft = getChatDraft(myAddress, composerDraftKey);
          if (!draft) return;
          editorRef.current.commands.setContent(draft);
          setComposerHasText(
            composerHasSendableText(editorRef.current.getText())
          );
          void measureComposerRef.current();
          return;
        }
        // A save still waiting would put the text just sent (or thrown
        // away) back as the draft.
        saveDraftRef.current?.cancel();
        clearChatDraft(myAddress, composerDraftKey);
      }
    }
  };

  const closeMobileCompose = useCallback(() => {
    if (!isMobile) return;
    setIsFocusedParent(false);
    setComposerOpenLandscape(false);
    editorRef.current?.commands.blur();
  }, [isMobile]);
  const clearPendingReticulumFiles = useCallback(() => {
    setPendingReticulumFiles((prev) => {
      releasePendingReticulumFiles(prev);
      return [];
    });
  }, []);

  useEffect(() => {
    pendingReticulumFilesRef.current = pendingReticulumFiles;
  }, [pendingReticulumFiles]);

  useEffect(() => {
    const parked = parkedComposerAttachmentsRef.current;
    const root = chatRootRef.current;
    return () => {
      // Hiding the phone's Chat section (an <Activity>) runs this too, with
      // the chat still on the page: its attachments wait for it then. Only a
      // chat that is gone lets go of them.
      if (root?.isConnected) return;
      releasePendingReticulumFiles(pendingReticulumFilesRef.current);
      parked.forEach((attachments) =>
        releasePendingReticulumFiles(attachments.files)
      );
      parked.clear();
    };
  }, []);

  const getImageFileDimensions = useCallback(
    (file: File): Promise<{ width: number; height: number } | null> => {
      return new Promise((resolve) => {
        if (!file.type?.startsWith('image/')) {
          resolve(null);
          return;
        }
        const objectUrl = URL.createObjectURL(file);
        const img = new Image();
        const timeout = window.setTimeout(() => {
          img.onload = null;
          img.onerror = null;
          URL.revokeObjectURL(objectUrl);
          resolve(null);
        }, 5_000);
        img.onload = () => {
          window.clearTimeout(timeout);
          const width = Number(img.naturalWidth || img.width || 0);
          const height = Number(img.naturalHeight || img.height || 0);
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
        img.onerror = () => {
          window.clearTimeout(timeout);
          URL.revokeObjectURL(objectUrl);
          resolve(null);
        };
        img.src = objectUrl;
      });
    },
    []
  );

  const sendMessage = async () => {
    let ownsSendingState = false;
    let ownsPreparingSend = false;
    try {
      if (
        reticulumChatEnabled &&
        (isCompressingReticulumImage || isCompressingReticulumGif)
      )
        return;
      if (!canWriteSelectedReticulumChannel) {
        throw new Error('Only group admins can write in this channel');
      }
      if (isPrivate === null)
        throw new Error(
          t('group:message.error.unable_determine_group_private', {
            postProcess: 'capitalizeFirstChar',
          })
        );
      if (isSendingRef.current || isSending) return;
      // The group encrypts and can't seal yet: the message stays in the
      // composer, with the reason, and is never sent plain.
      const composerBlockedText = reticulumComposerBlockedText();
      if (composerBlockedText) throw new Error(composerBlockedText);
      if (
        shouldBlockChatForLowBalance(
          balance,
          MIN_REQUIRED_QORTS,
          reticulumChatEnabled
        )
      )
        throw new Error(
          t('group:message.error.qortals_required', {
            quantity: MIN_REQUIRED_QORTS,
            postProcess: 'capitalizeFirstChar',
          })
        );
      pauseAllQueues();
      stopReticulumTyping();
      if (editorRef.current) {
        // An edit or reply keeps its target's scope (admins only stays
        // admins only), and is never sent plain where its target is sealed.
        const sendTargetScope = groupEnvelopeScopeOf(
          onEditMessage ? onEditMessage?.e2eScope : replyMessage?.e2eScope
        );
        let htmlContent = editorRef.current.getHTML();
        if (reticulumChatEnabled) {
          const normalizedMentions = normalizeExactReticulumMentions(
            editorRef.current.getJSON() as Record<string, unknown>,
            reticulumMentionSuggestions
          );
          if (normalizedMentions.changed) {
            editorRef.current.commands.setContent(
              normalizedMentions.document,
              false
            );
            htmlContent = editorRef.current.getHTML();
          }
        }
        const deleteImage =
          onEditMessage && isDeleteImage && messageHasImage(onEditMessage);

        const hasImage =
          chatImagesToSave?.length > 0 ||
          onEditMessage?.images?.length > 0 ||
          Boolean(pendingLibraryGif);
        const hasPendingReticulumFiles =
          reticulumChatEnabled && pendingReticulumFiles.length > 0;
        if (
          (!htmlContent?.trim() || htmlContent?.trim() === '<p></p>') &&
          !hasImage &&
          !hasPendingReticulumFiles &&
          !deleteImage
        )
          return;
        // Claim the send slot only after validation so empty taps do not block.
        isSendingRef.current = true;
        setIsSending(true);
        ownsSendingState = true;
        setIsPreparingSend(true);
        ownsPreparingSend = true;
        if (reticulumChatEnabled) {
          setFormattingTrayResetKey((key) => key + 1);
        }
        if (htmlContent?.trim() === '<p></p>') {
          htmlContent = null;
        }
        // Prefer the visible message id. chatReference is an edit/reaction
        // target and must not redirect Reticulum reply linkage.
        let repliedTo =
          replyMessage?.signature || replyMessage?.id || undefined;
        if (!reticulumChatEnabled && replyMessage?.chatReference) {
          repliedTo = replyMessage.chatReference;
        }
        const sendFingerprint = [
          String(selectedGroup || ''),
          String(selectedReticulumChannelId || ''),
          String(repliedTo || ''),
          String(onEditMessage?.signature || ''),
          htmlContent || '',
          pendingLibraryGif
            ? `${pendingLibraryGif.name}:${pendingLibraryGif.identifier}`
            : '',
        ].join('\u0001');
        const lastSent = lastSentFingerprintRef.current;
        if (
          lastSent &&
          lastSent.key === sendFingerprint &&
          Date.now() - lastSent.at < 4_000
        ) {
          return;
        }

        const reticulumPlainPayload =
          reticulumChatEnabled || isPrivate === false;
        const message = reticulumPlainPayload
          ? !htmlContent
            ? '<p></p>'
            : editorRef.current.getJSON()
          : htmlContent;
        // The document a new text is split from, read together with
        // htmlContent. Edits are never split.
        const splittableDoc = (
          htmlContent && !onEditMessage
            ? reticulumPlainPayload
              ? message
              : editorRef.current.getJSON()
            : null
        ) as ChatDocNode | null;
        const secretKeyObject = reticulumPlainPayload
          ? null
          : await getSecretKey(false, true);
        const composerSchema = editorRef.current.schema;
        const encryptedSize = reticulumPlainPayload
          ? null
          : (partHtml: string) =>
              measureEncryptedChatHtml(partHtml, secretKeyObject);
        // Keeps the text in the composer and says why it cannot be sent.
        const blockTooLong = (
          size: number,
          error: SplitChatDocumentError | null
        ) => {
          resetComposerMeasure();
          setMessageSize(size);
          if (error) setMessageSplit({ parts: null, error });
          setMessageSizeLimitShakeKey((key) => key + 1);
        };

        // An edit replaces one message, so it is never split and cannot go
        // over the limit. Measured now, on what is sent: the throttled
        // composer size can lag a paste, or be the size of an earlier text.
        if (onEditMessage) {
          const editSize = encryptedSize
            ? await encryptedSize(htmlContent || '')
            : jsonPayloadSize(message);
          if (editSize > MAX_SIZE_MESSAGE) {
            blockTooLong(editSize, null);
            return;
          }
        }

        // A text over the size limit goes out as several consecutive
        // messages, measured by the composer's own rule.
        let messageParts: ChatGroupMessagePart[] = [
          { html: htmlContent, message },
        ];
        let splitMeasure: ChatGroupComposerMeasure | null = null;
        if (splittableDoc) {
          const doc = splittableDoc;
          const measured = await measureChatGroupComposer({
            doc,
            html: htmlContent,
            encryptedSize,
            schema: composerSchema,
          });
          if (measured.error) {
            // Too long even when split: keep the text and show why.
            blockTooLong(measured.size, measured.error);
            return;
          }
          splitMeasure = measured;
          if (measured.parts[0] !== doc) {
            messageParts = buildChatGroupMessageParts({
              doc,
              html: htmlContent,
              parts: measured.parts,
              plainPayload: reticulumPlainPayload,
              schema: composerSchema,
            });
            if (
              messageParts.every((part) => !part.html) &&
              !hasImage &&
              !hasPendingReticulumFiles &&
              !deleteImage
            )
              return;
          }
        }

        const chatReference = onEditMessage?.signature;
        const messageExpiryPayload =
          reticulumChatEnabled && !chatReference
            ? buildReticulumMessageExpiryPayload(
                reticulumMessageExpiryDurationMs,
                selectedReticulumChannelExpiryDurationMs
              )
            : {};

        const publicData = reticulumPlainPayload
          ? {
              isEdited: chatReference ? true : false,
            }
          : {};

        // What one part sends: its own mentions, its payload, and the string
        // that goes out (JSON on plain payloads, encrypted otherwise).
        const buildPart = async (
          part: ChatGroupMessagePart,
          partIndex: number,
          media: { attachments: unknown[]; images: unknown[] }
        ) => {
          const partHtml = part.html;
          const mentionedAddresses = resolveMentionedAddresses(partHtml || '');
          const mentionTargets = resolveMentionTargets(partHtml || '');
          const {
            otherData,
            objectMessage,
            repliedTo: partRepliedTo,
          } = buildChatGroupPartPayload({
            attachments: media.attachments,
            decryptedData: onEditMessage?.decryptedData,
            images: media.images,
            isEdit: Boolean(chatReference),
            mentionedAddresses,
            mentionTargets,
            message: part.message,
            messageExpiryPayload,
            partIndex,
            plainPayload: reticulumPlainPayload,
            publicData,
            repliedTo,
            specialId: uid.rnd(),
          });
          const encryptSingle: string = reticulumPlainPayload
            ? JSON.stringify(objectMessage)
            : ((await encryptChatMessage(
                (await objectToBase64(objectMessage)) as string,
                secretKeyObject
              )) as string);
          return {
            encryptSingle,
            mentionTargets,
            mentionedAddresses,
            otherData,
            partHtml,
            partRepliedTo,
          };
        };
        const buildParts = async (
          parts: ChatGroupMessagePart[],
          media: { attachments: unknown[]; images: unknown[] }
        ) => {
          const built: Awaited<ReturnType<typeof buildPart>>[] = [];
          for (let partIndex = 0; partIndex < parts.length; partIndex++) {
            built.push(await buildPart(parts[partIndex], partIndex, media));
          }
          return built;
        };

        const libraryGifImages = pendingLibraryGif
          ? [toChatImagePointer(pendingLibraryGif)]
          : [];
        // Made up front so the size check below can count the image pointer
        // the first part will carry before the image is published.
        const legacyImageIdentifier =
          chatImagesToSave?.length > 0 && !reticulumChatEnabled
            ? `grp-q-manager_${isPrivate ? 0 : 1}_group_${selectedGroup}_${uidImages.rnd()}`
            : null;

        // Legacy groups send every part as an on-chain CHAT transaction, and
        // Core refuses one with more than MAX_SIZE_MESSAGE bytes of data. The
        // composer rule counts only the text, so check what each part really
        // sends, with the reply, image and mentions it carries, and split
        // tighter where needed, before anything is published.
        if (splittableDoc && splitMeasure?.parts && !reticulumChatEnabled) {
          const doc = splittableDoc;
          const toMessageParts = (parts: ChatDocNode[]) =>
            buildChatGroupMessageParts({
              doc,
              html: htmlContent,
              parts,
              plainPayload: reticulumPlainPayload,
              schema: composerSchema,
            });
          // The first part's pointers, as `images` below will be built.
          const media = {
            attachments: [],
            images: libraryGifImages.length
              ? libraryGifImages
              : legacyImageIdentifier
                ? [
                    {
                      name: myName,
                      identifier: legacyImageIdentifier,
                      service: 'IMAGE',
                      timestamp: Date.now(),
                    },
                  ]
                : [],
          };
          const fitted = await fitChatGroupPartsToWire({
            build: (parts) => buildParts(toMessageParts(parts), media),
            parts: splitMeasure.parts,
            split: (budget) =>
              measureChatGroupComposer({
                doc,
                html: htmlContent,
                encryptedSize,
                maxBytes: budget,
                schema: composerSchema,
              }),
            wireSize: (built) => utf8ByteLength(built.encryptSingle || ''),
          });
          if (fitted.error) {
            if (splitMeasure.size > MAX_SIZE_MESSAGE) {
              blockTooLong(splitMeasure.size, fitted.error);
              return;
            }
            throw new Error(
              t('core:message.error.long_message_unsplittable', {
                postProcess: 'capitalizeFirstChar',
              })
            );
          }
          messageParts = toMessageParts(fitted.parts);
        }

        interface ImageToPublish {
          service: string;
          identifier: string;
          name: string;
          base64: string;
        }

        const imagesToPublish: ImageToPublish[] = [];
        const getImageDimensions = (
          base64: string,
          mimeType = 'image/webp'
        ): Promise<{ width: number; height: number } | null> => {
          return new Promise((resolve) => {
            if (typeof base64 !== 'string' || !base64.trim()) {
              resolve(null);
              return;
            }
            const img = new Image();
            const timeout = window.setTimeout(() => {
              img.onload = null;
              img.onerror = null;
              resolve(null);
            }, 5_000);
            img.onload = () => {
              window.clearTimeout(timeout);
              const width = Number(img.naturalWidth || img.width || 0);
              const height = Number(img.naturalHeight || img.height || 0);
              resolve(
                Number.isFinite(width) &&
                  width > 0 &&
                  Number.isFinite(height) &&
                  height > 0
                  ? { width, height }
                  : null
              );
            };
            img.onerror = () => {
              window.clearTimeout(timeout);
              resolve(null);
            };
            img.src = `data:${mimeType};base64,${base64}`;
          });
        };

        if (deleteImage && !reticulumChatEnabled) {
          const fee = await getFee('ARBITRARY');
          await show({
            publishFee: fee.fee + ' QORT',
            message: t('core:message.question.delete_chat_image', {
              postProcess: 'capitalizeFirstChar',
            }),
          });

          await window.sendMessage('publishOnQDN', {
            data: 'RA==',
            identifier: onEditMessage?.images[0]?.identifier,
            service: onEditMessage?.images[0]?.service,
            uploadType: 'base64',
          });
        }

        if (legacyImageIdentifier) {
          const imageToSave = chatImagesToSave[0];

          const base64ToSave = isPrivate
            ? await encryptChatMessage(imageToSave, secretKeyObject)
            : imageToSave;

          // 1 represents public group, 0 is private
          const identifier = legacyImageIdentifier;
          imagesToPublish.push({
            service: 'IMAGE',
            identifier,
            name: myName,
            base64: base64ToSave,
          });

          const res = await window.sendMessage(
            'PUBLISH_MULTIPLE_QDN_RESOURCES',
            {
              resources: imagesToPublish,
            },
            TIME_MINUTES_30_IN_MILLISECONDS,
            true,
            GO_INTERNAL_APP_INFO
          );
          if (res?.error)
            throw new Error(
              t('core:message.error.publish_image', {
                postProcess: 'capitalizeFirstChar',
              })
            );
        }

        const reticulumImages =
          reticulumChatEnabled &&
          (chatImagesToSave?.length > 0 ||
            pendingReticulumFiles.some((file) => file.isImage))
            ? await Promise.all(
                [
                  ...chatImagesToSave.map((base64, index) => ({
                    base64,
                    fileName: `chat-image-${Date.now()}-${index}.webp`,
                    mimeType: 'image/webp',
                    sizeBytes: 0,
                    isImage: true,
                  })),
                  ...pendingReticulumFiles.filter((file) => file.isImage),
                ].map(async (file, index) => {
                  const imageMimeType = file.mimeType || 'image/webp';
                  const base64 =
                    typeof file.base64 === 'string' && file.base64
                      ? file.base64
                      : '';
                  const dimensions =
                    file.width && file.height
                      ? { width: file.width, height: file.height }
                      : base64
                        ? await getImageDimensions(base64, imageMimeType)
                        : null;
                  if (file.filePath) {
                    const imported =
                      await window.reticulumResources?.importFilePath?.({
                        filePath: file.filePath,
                        namespace: 'reticulum-group-resource',
                        ownerId: `${selectedGroup}:${myAddress}`,
                        fileName:
                          file.fileName || `chat-image-${Date.now()}-${index}`,
                        mimeType: imageMimeType,
                        encrypted: false,
                        metadata: {
                          feature: 'reticulum-chat',
                          groupId: selectedGroup,
                          attachmentKind: 'image',
                          originalMimeType: imageMimeType,
                          ...(dimensions
                            ? {
                                width: dimensions.width,
                                height: dimensions.height,
                              }
                            : {}),
                        },
                      });
                    if (!imported?.success || !imported.manifest) {
                      throw new Error(
                        imported?.error ||
                          'Reticulum image resource import failed'
                      );
                    }
                    return {
                      ...(imported.manifest as Record<string, unknown>),
                      ...(dimensions
                        ? {
                            width: dimensions.width,
                            height: dimensions.height,
                          }
                        : {}),
                      reticulumResource: true,
                      timestamp: Date.now(),
                    };
                  }
                  if (!base64) {
                    throw new Error('Reticulum image file is not available');
                  }
                  const imported =
                    await window.reticulumResources?.importBase64?.({
                      base64,
                      namespace: 'reticulum-group-resource',
                      ownerId: `${selectedGroup}:${myAddress}`,
                      fileName:
                        file.fileName ||
                        `chat-image-${Date.now()}-${index}.webp`,
                      mimeType: imageMimeType,
                      encrypted: false,
                      metadata: {
                        feature: 'reticulum-chat',
                        groupId: selectedGroup,
                        attachmentKind: 'image',
                        originalMimeType: imageMimeType,
                        ...(dimensions
                          ? {
                              width: dimensions.width,
                              height: dimensions.height,
                            }
                          : {}),
                      },
                    });
                  if (!imported?.success || !imported.manifest) {
                    throw new Error(
                      imported?.error ||
                        'Reticulum image resource import failed'
                    );
                  }
                  return {
                    ...(imported.manifest as Record<string, unknown>),
                    ...(dimensions
                      ? {
                          width: dimensions.width,
                          height: dimensions.height,
                        }
                      : {}),
                    reticulumResource: true,
                    timestamp: Date.now(),
                  };
                })
              )
            : null;

        const reticulumAttachments =
          reticulumChatEnabled &&
          pendingReticulumFiles.some((file) => !file.isImage)
            ? await Promise.all(
                pendingReticulumFiles
                  .filter((file) => !file.isImage)
                  .map(async (file) => {
                    if (!file.filePath) {
                      throw new Error(
                        'File attachments require a local file path'
                      );
                    }
                    const imported =
                      await window.reticulumResources?.importFilePath?.({
                        filePath: file.filePath,
                        namespace: 'reticulum-group-resource',
                        ownerId: `${selectedGroup}:${myAddress}`,
                        fileName: file.fileName,
                        mimeType: file.mimeType || 'application/octet-stream',
                        encrypted: false,
                        metadata: {
                          feature: 'reticulum-chat',
                          groupId: selectedGroup,
                          attachmentKind: 'file',
                        },
                      });
                    if (!imported?.success || !imported.manifest) {
                      throw new Error(
                        imported?.error ||
                          'Reticulum file resource import failed'
                      );
                    }
                    return {
                      ...(imported.manifest as Record<string, unknown>),
                      reticulumResource: true,
                      timestamp: Date.now(),
                    };
                  })
              )
            : [];

        const images = libraryGifImages.length
          ? libraryGifImages
          : reticulumImages
            ? reticulumImages
            : imagesToPublish?.length > 0
              ? imagesToPublish.map((item) => {
                  return {
                    name: item.name,
                    identifier: item.identifier,
                    service: item.service,
                    timestamp: Date.now(),
                  };
                })
              : chatReference
                ? isDeleteImage
                  ? []
                  : onEditMessage?.images || []
                : [];

        // One queue item per part, all built before any is queued, so the
        // parts go out in order and a failure while building queues none.
        const builtParts = await buildParts(messageParts, {
          attachments: reticulumAttachments,
          images,
        });
        // A part after one that failed for good fails too, with its reason.
        const sendAfterEarlierParts = createSplitPartSender(
          () =>
            new Error(
              t('core:message.error.send_failed', {
                postProcess: 'capitalizeFirstChar',
              })
            )
        );
        const queuedParts: Array<{
          messageObj: Record<string, unknown>;
          sendMessageFunc: () => Promise<any>;
        }> = [];
        const splitId = builtParts.length > 1 ? uid.rnd() : undefined;
        const storedFiles = [
          ...(reticulumImages ?? []),
          ...reticulumAttachments,
        ].map((file: Record<string, unknown>) => String(file.fileHash));
        let lastPartTimestamp = 0;
        builtParts.forEach((builtPart, partIndex) => {
          const {
            encryptSingle,
            mentionTargets,
            mentionedAddresses,
            otherData,
            partHtml,
            partRepliedTo,
          } = builtPart;

          // Reticulum publishes mint a new eventId per call. Guard so queue
          // retries cannot emit the same logical reply multiple times.
          let reticulumPublishCompleted = false;
          const reticulumSendRef: {
            event?: Record<string, unknown>;
            openedPayload?: string | null;
          } = {};
          const publishPart = async () => {
            if (reticulumChatEnabled) {
              if (reticulumPublishCompleted) {
                return { success: true, clearQueueOnSuccess: true };
              }
              const result = await publishReticulumGroupChatEvent({
                payload: encryptSingle,
                eventType: chatReference ? 'edit' : 'message',
                targetEventId: chatReference || undefined,
                replyToEventId: partRepliedTo || undefined,
                mentionedAddresses,
                mentionTargets,
                targetScope: sendTargetScope,
                sendRef: reticulumSendRef,
              });
              if (result?.success) {
                reticulumPublishCompleted = true;
              }
              return { ...result, clearQueueOnSuccess: true };
            }
            return await sendChatGroup({
              groupId: selectedGroup,
              messageText: encryptSingle,
              chatReference,
            });
          };
          const sendPart = sendAfterEarlierParts(partIndex, publishPart);
          const sendMessageFunc = async () => {
            try {
              return await sendPart();
            } finally {
              // Keep the send lock until the first part's queue item finishes
              // so Enter/Send cannot enqueue the same reply/link again
              // mid-publish. Later parts need no lock: the composer is
              // already cleared and the queue keeps any new send after them.
              if (partIndex === 0) {
                isSendingRef.current = false;
                setIsSending(false);
              }
            }
          };

          // Parts get increasing timestamps so their optimistic rows keep
          // their order.
          const partTimestamp =
            partIndex === 0
              ? Date.now()
              : Math.max(Date.now(), lastPartTimestamp + 1);
          lastPartTimestamp = partTimestamp;
          const messageObj = {
            message: {
              text: partHtml,
              // Match confirmed Reticulum rows so reply previews and the main
              // MessageItem body path both resolve while the send is
              // optimistic.
              messageText: partHtml,
              timestamp: partTimestamp,
              senderName: myName,
              sender: myAddress,
              ...(otherData || {}),
            },
            chatReference,
            // A new message that fails for good stays, to be sent again or
            // removed from its row's menu, which only Reticulum chats have.
            canResend: reticulumChatEnabled && !chatReference,
            splitId,
            // The first message carries the photos and files.
            storedFiles: partIndex === 0 ? storedFiles : [],
          };
          queuedParts.push({ messageObj, sendMessageFunc });
        });

        lastSentFingerprintRef.current = {
          key: sendFingerprint,
          at: Date.now(),
        };
        // Add the functions to the queue, which sends them one after another.
        queuedParts.forEach(({ messageObj, sendMessageFunc }) => {
          addToQueue(sendMessageFunc, messageObj, 'chat', reticulumChatQueueId);
        });
        // Queue owns the sending latch from here.
        ownsSendingState = false;
        if (!onEditMessage) {
          setTimeout(() => {
            executeEvent('sent-new-message-group', {
              // Scope must match the chatId given to this thread's ChatList so
              // only this thread scrolls down.
              data: {
                scope: reticulumChatEnabled
                  ? `${selectedGroup}:${selectedReticulumChannelId}`
                  : selectedGroup,
              },
            });
          }, 150);
        }

        if (composerKeyRef.current !== composerDraftKey) {
          // Another channel opened while this was prepared: the composer holds
          // that channel's draft now, so only what was sent is let go.
          if (myAddress && composerDraftKey) {
            clearChatDraft(myAddress, composerDraftKey);
            const sent =
              parkedComposerAttachmentsRef.current.get(composerDraftKey);
            parkedComposerAttachmentsRef.current.delete(composerDraftKey);
            if (sent) releasePendingReticulumFiles(sent.files);
          }
        } else {
          clearEditorContent();
          setReplyMessage(null);
          setOnEditMessage(null);
          setIsDeleteImage(false);
          setChatImagesToSave([]);
          setPendingLibraryGif(null);
          closeMobileCompose();
          clearPendingReticulumFiles();
          setReticulumMessageExpiryDurationMs(
            preferredReticulumMessageExpiryDurationMs()
          );
        }
      }
      // send chat message
    } catch (error) {
      const errorMsg = error?.message || error;
      setInfoSnack({
        type: 'error',
        message: errorMsg,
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

  // Active group draft target. Null while switching conversations so an editor
  // update cannot persist chat A's text under chat B's draft key.
  const draftRestoredRef = useRef<{ token: string; editor: unknown } | null>(
    null
  );
  const draftContextRef = useRef<{ account: string; key: string } | null>(null);
  // The throttled draft save: flushed before the composer moves to another
  // channel, dropped when its text is sent or thrown away.
  const saveDraftRef = useRef<ReturnType<typeof throttle> | null>(null);

  useEffect(() => {
    if (!editorInstance) return;

    // Size (and, over the limit, the split) by the same rule as sending:
    // encrypted HTML on legacy private groups, TipTap JSON everywhere else.
    handleUpdateRef.current = throttle(
      () => measureComposerRef.current(),
      1200
    );

    const currentEditor = editorRef.current;

    currentEditor.on('update', handleUpdateRef.current);

    // Persist whatever is typed (but not sent) so it survives leaving and
    // returning to this group, keyed per channel and per account. The active
    // draft key comes from draftContextRef so a mid-switch editor update
    // cannot write chat A's text into chat B's draft slot. Each save carries
    // the key and text of the keystroke, so one that runs late (the
    // throttle's last call, or a flush) cannot store what the composer shows
    // by then: another channel's draft, or a read-only composer emptied.
    const saveDraft = throttle(
      (ctx: { account: string; key: string }, html: string) => {
        try {
          setChatDraft(ctx.account, ctx.key, html);
        } catch {
          /* ignore */
        }
      },
      400
    );
    const saveTypedDraft = ({
      transaction,
    }: {
      transaction?: { docChanged?: boolean };
    }) => {
      // Typed changes only: setEditable() reports an update without one.
      if (!transaction?.docChanged) return;
      const ctx = draftContextRef.current;
      // A message being edited is not a draft: its text is never stored.
      if (!ctx || onEditMessageRef.current) return;
      saveDraft(ctx, currentEditor.getHTML());
    };
    saveDraftRef.current = saveDraft;
    currentEditor.on('update', saveTypedDraft);

    return () => {
      currentEditor.off('update', handleUpdateRef.current);
      currentEditor.off('update', saveTypedDraft);
      // The last keystrokes still go to the draft they were typed for.
      saveDraft.flush();
      if (saveDraftRef.current === saveDraft) saveDraftRef.current = null;
    };
  }, [editorInstance, setMessageSize, isPrivate, myAddress, selectedGroup]);

  // Restore a previously saved draft for this group channel once the editor
  // is ready. Always replace editor contents on conversation or channel
  // change — including clearing when there is no draft — so one channel's
  // typed text cannot leak into another (and be sent there).
  useEffect(() => {
    if (composerDraftKey == null) {
      setPendingLibraryGif(null);
      return;
    }
    const key = composerDraftKey;
    const keyChanged = composerKeyRef.current !== key;
    // TipTap builds a new, empty editor when the parked Chat section is shown
    // again: the same channel's draft goes back into it.
    const restored = draftRestoredRef.current;
    const editorReplaced =
      !keyChanged &&
      Boolean(editorInstance && restored?.editor) &&
      restored.editor !== editorInstance;
    // Attachments stay with the channel they were picked in, like its text.
    if (keyChanged) {
      const next = swapParkedAttachments(
        parkedComposerAttachmentsRef.current,
        composerKeyRef.current,
        key,
        { files: pendingReticulumFilesRef.current, gif: pendingLibraryGif }
      );
      composerKeyRef.current = key;
      if (next.files.length || pendingReticulumFilesRef.current.length) {
        setPendingReticulumFiles(next.files);
      }
      setPendingLibraryGif(next.gif);
      pendingReticulumFilesRef.current = next.files;
      pendingLibraryGifRef.current = next.gif;
    }
    if (keyChanged || editorReplaced) {
      // An edit belongs to its message's channel and to the editor holding
      // its text: either going ends it, and the draft takes the composer.
      if (editLoadTimerRef.current) {
        clearTimeout(editLoadTimerRef.current);
        editLoadTimerRef.current = null;
      }
      setOnEditMessage(null);
      setIsDeleteImage(false);
    }
    if (!myAddress) return;
    const token = `${myAddress}:${key}`;
    if (restored?.token === token && !editorReplaced) return;

    // The last keystrokes go to the draft they belong to, then persistence
    // pauses until this channel's editor state is applied.
    saveDraftRef.current?.flush();
    draftContextRef.current = null;
    const draft = getChatDraft(myAddress, key);

    let tries = 0;
    let cancelled = false;
    const applyConversationDraft = () => {
      if (cancelled) return;
      if (!editorRef.current) {
        if (tries++ < 30) setTimeout(applyConversationDraft, 100);
        return;
      }
      draftRestoredRef.current = { token, editor: editorRef.current };
      if (draft) {
        editorRef.current.commands.setContent(draft);
        // setContent does not emit an update, so the send button would stay
        // hidden over a restored draft unless we mirror the state here.
        setComposerHasText(
          composerHasSendableText(editorRef.current.getText())
        );
        // Measured from the editor, as while typing, so a restored long
        // draft shows its split notice right away. The previous chat's size
        // is cleared first so a failed measurement cannot leave it showing.
        resetComposerMeasure();
        setMessageSize(0);
        void measureComposerRef.current();
        // Surface the composer (and the restored text) so the user can keep
        // typing right away, without forcing the keyboard open. Not when the
        // same chat only comes back on screen.
        if (!editorReplaced) {
          setIsFocusedParent(true);
          setComposerOpenLandscape(true);
        }
      } else {
        editorRef.current.commands.clearContent(true);
        setMessageSize(0);
        resetComposerMeasure();
        setComposerHasText(false);
      }
      draftContextRef.current = { account: myAddress, key };
      // The draft is in: a share from another app can go in after it (shares
      // go to the group; useChatShareChannelDelivery picks the channel).
      markShareReady(groupDraftKey(selectedGroup));
    };
    // Apply immediately when possible to avoid flashing the previous chat's
    // draft into this conversation.
    applyConversationDraft();
    return () => {
      cancelled = true;
    };
  }, [composerDraftKey, editorInstance, myAddress]);

  // Turning read-only empties the composer (TipTap) while the channel's draft
  // stays stored: once the user can write there again (rights that loaded
  // late), the draft comes back instead of being typed over.
  useEffect(() => {
    if (!canWriteSelectedReticulumChannel) return;
    const editor = editorRef.current;
    const ctx = draftContextRef.current;
    if (!editor || editor.isDestroyed || !ctx || !editor.isEmpty) return;
    const draft = getChatDraft(ctx.account, ctx.key);
    if (!draft) return;
    editor.commands.setContent(draft);
    setComposerHasText(composerHasSendableText(editor.getText()));
    resetComposerMeasure();
    setMessageSize(0);
    void measureComposerRef.current();
  }, [canWriteSelectedReticulumChannel]);

  useEffect(() => {
    if (hide) {
      setTimeout(() => setIsMoved(true), 500); // Wait for the fade-out to complete before moving
    } else {
      setIsMoved(false); // Reset the position immediately when showing
    }
  }, [hide]);

  const onReply = useCallback(
    (message) => {
      if (!canWriteSelectedReticulumChannel) return;
      if (onEditMessage) {
        clearEditorContent();
      }
      setReplyMessage(message);
      setOnEditMessage(null);
      setIsDeleteImage(false);
      setChatImagesToSave([]);
      setPendingLibraryGif(null);
      setIsFocusedParent(true);
      setTimeout(() => {
        editorRef?.current?.chain().focus();
      }, 250);
    },
    [canWriteSelectedReticulumChannel, onEditMessage]
  );

  // Tapping the reply strip takes you back to what you are answering, so a long
  // quote can be read in context instead of only through the strip.
  const replyJumpTargetId =
    replyMessage?.signature ||
    replyMessage?.tempSignature ||
    replyMessage?.identifier ||
    '';

  const jumpToRepliedMessage = useCallback(() => {
    if (!replyJumpTargetId) return;
    setReticulumSearchScrollTarget((current) => ({
      messageId: replyJumpTargetId,
      nonce: (current?.nonce ?? 0) + 1,
    }));
  }, [replyJumpTargetId]);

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
        .setContent(
          normalizeReticulumChatHtmlContent(
            message?.messageText || message?.text
          )
        )
        .run();
      // setContent emits no update, so measure the edited text now rather
      // than keep the size of whatever the composer held before.
      void measureComposerRef.current();
    }, 250);
  }, []);

  const getLatestOwnEditableMessage = useCallback(() => {
    let latestMessage = null;
    let latestTimestamp = -Infinity;
    let latestIndex = -1;

    for (let index = 0; index < messages.length; index += 1) {
      const message = messages[index];
      if (!message || typeof message !== 'object') continue;
      if (message.sender !== myAddress) continue;
      if (message.isTemp) continue;
      if (message.chatReference) continue;
      if (message.reticulumPayloadPending) continue;

      const signature = message.signature || message.id;
      if (!signature) continue;

      const messageType =
        message.eventType || message.decryptedData?.type || message.type;
      if (
        messageType === 'edit' ||
        messageType === 'delete' ||
        messageType === 'reaction' ||
        messageType === 'reaction_add' ||
        messageType === 'reaction_remove' ||
        messageType === 'attachment_manifest'
      ) {
        continue;
      }
      if (
        reticulumChatEnabled &&
        message.reticulumChat &&
        normalizeReticulumChannelName(
          message.channelId || DEFAULT_RETICULUM_CHANNEL_ID
        ) !== selectedReticulumChannelId
      ) {
        continue;
      }

      const timestamp = Number(message.timestamp || 0);
      if (timestamp < latestTimestamp) continue;
      if (timestamp === latestTimestamp && index < latestIndex) continue;

      const edit = chatReferences?.[signature]?.edit;
      latestMessage = edit
        ? {
            ...message,
            text: edit.message,
            messageText: edit.messageText,
            images: edit.images,
            isEdit: true,
            editTimestamp: edit.timestamp,
          }
        : message;
      latestTimestamp = timestamp;
      latestIndex = index;
    }

    return latestMessage;
  }, [
    chatReferences,
    messages,
    myAddress,
    reticulumChatEnabled,
    selectedReticulumChannelId,
  ]);

  const handleComposerKeyDown = useCallback(
    (event, editor) => {
      if (event.key === 'Escape' && reticulumChatEnabled) {
        if (replyMessage) {
          event.preventDefault();
          setReplyMessage(null);
          return true;
        }
        if (onEditMessage) {
          event.preventDefault();
          setOnEditMessage(null);
          setIsDeleteImage(false);
          setChatImagesToSave([]);
          setPendingLibraryGif(null);
          clearPendingReticulumFiles();
          clearEditorContent();
          return true;
        }
      }
      if (event.key !== 'ArrowUp') return false;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        return false;
      }
      if (event.isComposing) return false;
      if (
        onEditMessage ||
        replyMessage ||
        chatImagesToSave.length > 0 ||
        pendingLibraryGif ||
        pendingReticulumFiles.length > 0
      ) {
        return false;
      }

      const html = editor?.getHTML?.()?.trim() || '';
      const text = editor?.getText?.()?.trim() || '';
      const isEmptyEditor =
        editor?.isEmpty === true || (!text && (!html || html === '<p></p>'));
      if (!isEmptyEditor) return false;

      const latestMessage = getLatestOwnEditableMessage();
      if (!latestMessage) return false;

      event.preventDefault();
      onEdit(latestMessage);
      return true;
    },
    [
      chatImagesToSave.length,
      clearPendingReticulumFiles,
      pendingLibraryGif,
      getLatestOwnEditableMessage,
      onEdit,
      onEditMessage,
      pendingReticulumFiles.length,
      reticulumChatEnabled,
      replyMessage,
    ]
  );

  // An own change shows at once, also when the engine's copy of it is late.
  const applyOwnReticulumEvent = useCallback(
    async (
      result: Awaited<ReturnType<typeof publishReticulumGroupChatEvent>>
    ) => {
      const eventId =
        typeof result?.event?.eventId === 'string' ? result.event.eventId : '';
      if (eventId && appliedReticulumEventIdsRef.current.has(eventId)) return;
      // The sender's own copy carries the text it sealed.
      const item = result?.localEvent
        ? await convertReticulumEventToChatItem(result.localEvent)
        : null;
      if (!item) return;
      // Mark before applying: processWithNewMessages can synchronously
      // update the event source used by the Reticulum listener above.
      if (eventId) appliedReticulumEventIdsRef.current.add(eventId);
      applyReticulumChatItem(item);
    },
    [applyReticulumChatItem, convertReticulumEventToChatItem]
  );

  const onDelete = useCallback(
    async (message) => {
      try {
        if (!reticulumChatEnabled || !message?.reticulumChat) return false;
        if (isSending) return false;
        if (isPrivate === null)
          throw new Error(
            t('group:message.error.unable_determine_group_private', {
              postProcess: 'capitalizeFirstChar',
            })
          );
        setIsSending(true);

        const targetEventId = message.signature || message.id;
        if (!targetEventId) return false;
        const objectMessage = {
          message: '',
          type: 'delete',
          targetEventId,
          specialId: uid.rnd(),
          version: 3,
        };
        // A delete keeps its message's scope: sealed where the message is.
        const result = await publishReticulumGroupChatEvent({
          payload: JSON.stringify(objectMessage),
          eventType: 'delete',
          targetEventId,
          targetScope: groupEnvelopeScopeOf(message?.e2eScope),
        });
        if (!result?.success) {
          throw new Error(result?.error || 'Reticulum chat delete failed');
        }
        await applyOwnReticulumEvent(result);
        return true;
      } catch (error) {
        const errorMsg = error?.message || error;
        setInfoSnack({
          type: 'error',
          message: errorMsg,
        });
        setOpenSnack(true);
        console.error(error);
        return false;
      } finally {
        setIsSending(false);
      }
    },
    [
      applyOwnReticulumEvent,
      getSecretKey,
      isPrivate,
      isSending,
      publishReticulumGroupChatEvent,
      reticulumChatEnabled,
      t,
    ]
  );

  const deleteReticulumDiscussionMessage = useCallback(
    async (message: any) => {
      if (!(await onDelete(message))) return;
      if (reticulumDiscussionRootIdRef.current !== reticulumDiscussionRootId) {
        return;
      }
      // Nothing is left to answer without the first message.
      if (message?.signature === reticulumDiscussionRootId) {
        closeReticulumDiscussion();
      } else {
        await loadReticulumDiscussion(reticulumDiscussionRootId);
      }
    },
    [
      closeReticulumDiscussion,
      loadReticulumDiscussion,
      onDelete,
      reticulumDiscussionRootId,
    ]
  );

  const editReticulumDiscussionMessage = useCallback(
    async (message: any, edit: ReticulumDiscussionEdit) => {
      try {
        const mentionedAddresses = resolveMentionedAddresses(edit.htmlContent);
        const mentionTargets = resolveMentionTargets(edit.htmlContent);
        const { objectMessage } = buildChatGroupPartPayload({
          attachments: [],
          decryptedData: message.decryptedData,
          images: message.images || [],
          isEdit: true,
          mentionedAddresses,
          mentionTargets,
          message: edit.messageText,
          messageExpiryPayload: {},
          partIndex: 0,
          plainPayload: true,
          publicData: { isEdited: true },
          specialId: uid.rnd(),
        });
        // An edit keeps its message's scope: sealed where the message is.
        const result = await publishReticulumGroupChatEvent({
          payload: JSON.stringify(objectMessage),
          eventType: 'edit',
          targetEventId: message.signature,
          mentionedAddresses,
          mentionTargets,
          targetScope: groupEnvelopeScopeOf(message.e2eScope),
        });
        if (!result?.success) {
          throw new Error(result?.error || 'Reticulum chat edit failed');
        }
        await applyOwnReticulumEvent(result);
        await loadReticulumDiscussion(reticulumDiscussionRootId);
        return true;
      } catch (error) {
        console.error('[ReticulumChat] Failed to send an edit', error);
        setInfoSnack({
          type: 'error',
          message: t('group:message_item.edit_not_sent'),
        });
        setOpenSnack(true);
        return false;
      }
    },
    [
      applyOwnReticulumEvent,
      loadReticulumDiscussion,
      publishReticulumGroupChatEvent,
      resolveMentionedAddresses,
      resolveMentionTargets,
      reticulumDiscussionRootId,
      t,
    ]
  );

  const handleReaction = useCallback(
    async (reaction, chatMessage, reactionState = true) => {
      try {
        if (isSending) return;
        if (
          shouldBlockChatForLowBalance(
            balance,
            MIN_REQUIRED_QORTS,
            reticulumChatEnabled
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

        const message = '';
        const reticulumPlainPayload =
          reticulumChatEnabled || isPrivate === false;
        const secretKeyObject = reticulumPlainPayload
          ? null
          : await getSecretKey(false, true);
        const otherData = {
          specialId: uid.rnd(),
          type: 'reaction',
          content: reaction,
          contentState: reactionState,
        };
        const objectMessage = {
          message,
          ...(otherData || {}),
        };
        const message64: any = await objectToBase64(objectMessage);
        const reactiontypeNumber = RESOURCE_TYPE_NUMBER_GROUP_CHAT_REACTIONS;
        const encryptSingle = reticulumPlainPayload
          ? JSON.stringify(objectMessage)
          : await encryptChatMessage(
              message64,
              secretKeyObject,
              reactiontypeNumber
            );
        const reactionSendRef: {
          event?: Record<string, unknown>;
          openedPayload?: string | null;
        } = {};
        const sendMessageFunc = async () => {
          if (reticulumChatEnabled) {
            // A reaction keeps its message's scope: sealed where it is.
            const result = await publishReticulumGroupChatEvent({
              payload: JSON.stringify(objectMessage),
              eventType: reactionState ? 'reaction_add' : 'reaction_remove',
              targetEventId: chatMessage.signature,
              targetScope: groupEnvelopeScopeOf(chatMessage?.e2eScope),
              sendRef: reactionSendRef,
            });
            return { ...result, clearQueueOnSuccess: true };
          }
          return await sendChatGroup({
            groupId: selectedGroup,
            messageText: encryptSingle,
            chatReference: chatMessage.signature,
          });
        };

        // Add the function to the queue
        const messageObj = {
          message: {
            text: message,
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
          'chat-reaction',
          reticulumChatQueueId
        );
        // send chat message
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
      applyReticulumChatItem,
      balance,
      convertReticulumEventToChatItem,
      isPrivate,
      publishReticulumGroupChatEvent,
      reticulumChatEnabled,
    ]
  );

  const dismissReticulumOverlays = useCallback(
    (except?: 'search' | 'admin' | 'qmanager' | 'members' | 'calendar') => {
      if (except !== 'search') setReticulumSearchOpen(false);
      if (except !== 'admin') {
        setReticulumAdminAnchorEl(null);
        setReticulumAdminAnchorPosition(null);
      }
      if (except !== 'qmanager') setIsOpenQManager(false);
      if (except !== 'calendar') {
        setReticulumCalendarOpen(false);
        setActiveReticulumCalendarTarget(null);
      }
      if (except !== 'members') {
        executeEvent('closeReticulumMembersPanel');
      }
      setReticulumMobileMenuAnchor(null);
    },
    []
  );

  const openQManager = useCallback(
    (eventOrRect?: any) => {
      const shouldToggle = Boolean(
        eventOrRect?.detail?.toggle ?? eventOrRect?.toggle
      );
      if (shouldToggle && isOpenQManager === true) {
        setIsOpenQManager(false);
        return;
      }
      dismissReticulumOverlays('qmanager');
      const targetRect =
        eventOrRect?.currentTarget?.getBoundingClientRect?.() ?? null;
      const possibleRect =
        eventOrRect?.detail?.anchorRect ??
        eventOrRect?.anchorRect ??
        targetRect ??
        eventOrRect;
      if (
        possibleRect &&
        typeof possibleRect.left === 'number' &&
        typeof possibleRect.bottom === 'number'
      ) {
        setQManagerAnchorRect({
          bottom: possibleRect.bottom,
          height: possibleRect.height ?? 0,
          left: possibleRect.left,
          right: possibleRect.right ?? possibleRect.left,
          top: possibleRect.top ?? possibleRect.bottom,
          width: possibleRect.width ?? 0,
        });
      }
      setIsOpenQManager(true);
    },
    [dismissReticulumOverlays, isOpenQManager]
  );

  const toggleQManager = useCallback(
    (event?: ReactMouseEvent<HTMLElement>) => {
      if (isOpenQManager === true) {
        setIsOpenQManager(false);
        return;
      }
      openQManager(event);
    },
    [isOpenQManager, openQManager]
  );

  useEffect(() => {
    executeEvent('reticulumQManagerOpenState', {
      open: isOpenQManager === true,
    });
  }, [isOpenQManager]);

  useEffect(() => {
    executeEvent('reticulumAdminKeysOpenState', {
      open: Boolean(reticulumAdminAnchorEl || reticulumAdminAnchorPosition),
    });
  }, [reticulumAdminAnchorEl, reticulumAdminAnchorPosition]);

  useEffect(() => {
    executeEvent('reticulumChatSearchOpenState', {
      open: reticulumSearchOpen,
    });
  }, [reticulumSearchOpen]);

  useEffect(
    () => () => {
      executeEvent('reticulumChatSearchOpenState', { open: false });
    },
    []
  );

  const toggleReticulumAdminPopover = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      if (!isReticulumChannelAdmin) return;
      if (reticulumAdminAnchorEl || reticulumAdminAnchorPosition) {
        setReticulumAdminAnchorEl(null);
        setReticulumAdminAnchorPosition(null);
        return;
      }
      dismissReticulumOverlays('admin');
      setReticulumAdminAnchorEl(event.currentTarget);
    },
    [
      dismissReticulumOverlays,
      isReticulumChannelAdmin,
      reticulumAdminAnchorEl,
      reticulumAdminAnchorPosition,
    ]
  );

  const toggleReticulumAdminFromEvent = useCallback(
    (eventOrRect?: any) => {
      if (!isReticulumChannelAdmin) {
        setReticulumAdminAnchorEl(null);
        setReticulumAdminAnchorPosition(null);
        return;
      }
      const shouldToggle = Boolean(
        eventOrRect?.detail?.toggle ?? eventOrRect?.toggle
      );
      if (
        shouldToggle &&
        (reticulumAdminAnchorEl || reticulumAdminAnchorPosition)
      ) {
        setReticulumAdminAnchorEl(null);
        setReticulumAdminAnchorPosition(null);
        return;
      }
      const anchorRect =
        eventOrRect?.detail?.anchorRect ?? eventOrRect?.anchorRect ?? null;
      if (anchorRect && typeof anchorRect.left === 'number') {
        dismissReticulumOverlays('admin');
        setReticulumAdminAnchorEl(null);
        setReticulumAdminAnchorPosition({
          left: anchorRect.left + (anchorRect.width ?? 0) / 2,
          top: anchorRect.bottom,
        });
      }
    },
    [
      dismissReticulumOverlays,
      isReticulumChannelAdmin,
      reticulumAdminAnchorEl,
      reticulumAdminAnchorPosition,
    ]
  );

  const reticulumAdminKeysOpen = Boolean(
    reticulumAdminAnchorEl || reticulumAdminAnchorPosition
  );
  const closeReticulumAdminKeys = useCallback(() => {
    setReticulumAdminAnchorEl(null);
    setReticulumAdminAnchorPosition(null);
  }, []);
  const reticulumAdminKeysBody = isReticulumChannelAdmin ? (
    <AdminSpaceInner
      adminsWithNames={adminsWithNames}
      compact
      isOwner={isGroupOwner}
      selectedGroup={selectedGroup}
    />
  ) : (
    <Typography
      sx={{
        color: 'text.secondary',
        fontSize: 13,
        p: 2,
      }}
    >
      {t('group:chat_group.admins_area_only')}
    </Typography>
  );

  // Android back closes the header popovers and the Admin keys / Files panels
  // (like their X) before it can leave the group.
  useAndroidBack(
    () => {
      if (reticulumMobileMenuAnchor) {
        setReticulumMobileMenuAnchor(null);
        return true;
      }
      if (reticulumAdminKeysOpen) {
        closeReticulumAdminKeys();
        return true;
      }
      if (isOpenQManager === true) {
        setIsOpenQManager(false);
        return true;
      }
      return false;
    },
    {
      priority: BACK_PRIORITY.overlay,
      enabled:
        Boolean(reticulumMobileMenuAnchor) ||
        reticulumAdminKeysOpen ||
        isOpenQManager === true,
    }
  );

  const reticulumSearchOpenRef = useRef(false);
  useEffect(() => {
    reticulumSearchOpenRef.current = reticulumSearchOpen;
  }, [reticulumSearchOpen]);

  const toggleReticulumSearch = useCallback(
    (forceOpen?: boolean) => {
      const currentlyOpen = reticulumSearchOpenRef.current;
      const next =
        forceOpen === true
          ? true
          : forceOpen === false
            ? false
            : !currentlyOpen;
      if (next) dismissReticulumOverlays('search');
      setReticulumSearchOpen(next);
    },
    [dismissReticulumOverlays]
  );

  // On phones the message search covers the chat: Android Back closes it
  // (its filter menu first), as the search button does, before it can leave
  // the group.
  useAndroidBack(
    () => {
      if (reticulumSearchFilterAnchorEl) closeReticulumSearchFilterMenu();
      else toggleReticulumSearch(false);
      return true;
    },
    {
      priority: BACK_PRIORITY.overlay,
      enabled: Boolean(
        isMobile && reticulumChatEnabled && reticulumSearchOpen && isActive
      ),
    }
  );

  useEffect(() => {
    if (!reticulumChatEnabled) return;
    const openSearch = (event: any) => {
      const shouldToggle = Boolean(event?.detail?.toggle ?? event?.toggle);
      if (shouldToggle) {
        toggleReticulumSearch();
        return;
      }
      dismissReticulumOverlays('search');
      setReticulumSearchOpen(true);
    };
    const closeOverlays = (event: any) => {
      const except = event?.detail?.except as
        | 'search'
        | 'admin'
        | 'qmanager'
        | 'members'
        | 'calendar'
        | undefined;
      dismissReticulumOverlays(except);
    };
    subscribeToEvent('openReticulumChatSearch', openSearch);
    subscribeToEvent('openReticulumQManager', openQManager);
    subscribeToEvent('toggleReticulumAdminKeys', toggleReticulumAdminFromEvent);
    subscribeToEvent('closeReticulumGroupOverlays', closeOverlays);
    return () => {
      unsubscribeFromEvent('openReticulumChatSearch', openSearch);
      unsubscribeFromEvent('openReticulumQManager', openQManager);
      unsubscribeFromEvent(
        'toggleReticulumAdminKeys',
        toggleReticulumAdminFromEvent
      );
      unsubscribeFromEvent('closeReticulumGroupOverlays', closeOverlays);
    };
  }, [
    dismissReticulumOverlays,
    openQManager,
    reticulumChatEnabled,
    toggleReticulumAdminFromEvent,
    toggleReticulumSearch,
  ]);

  useEffect(() => {
    if (!reticulumAdminAnchorEl && !reticulumAdminAnchorPosition) return;
    // Phones show admin keys as a full-screen panel; it has no outside, and
    // the publish confirmation it opens must not close it.
    if (isMobile) return;

    const closeAdminPopoverOnOutsidePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        target instanceof Element &&
        target.closest('.reticulum-admin-popover-paper')
      ) {
        return;
      }
      if (reticulumAdminPopoverRef.current?.contains(target)) return;
      if (reticulumAdminAnchorEl?.contains(target)) return;

      setReticulumAdminAnchorEl(null);
      setReticulumAdminAnchorPosition(null);
    };

    document.addEventListener(
      'pointerdown',
      closeAdminPopoverOnOutsidePointerDown,
      true
    );
    return () =>
      document.removeEventListener(
        'pointerdown',
        closeAdminPopoverOnOutsidePointerDown,
        true
      );
  }, [isMobile, reticulumAdminAnchorEl, reticulumAdminAnchorPosition]);

  const insertImage = useCallback(
    (img) => {
      if (
        chatImagesToSave?.length > 0 ||
        pendingLibraryGif ||
        pendingReticulumFiles.length > 0 ||
        (messageHasImage(onEditMessage) && !isDeleteImage)
      ) {
        setInfoSnack({
          type: 'error',
          message: t('core:message.generic.message_with_image', {
            postProcess: 'capitalizeFirstChar',
          }),
        });
        setOpenSnack(true);
        return;
      }
      setChatImagesToSave((prev) => [...prev, img]);
    },
    [
      chatImagesToSave,
      pendingLibraryGif,
      pendingReticulumFiles.length,
      onEditMessage?.images,
      isDeleteImage,
    ]
  );

  const insertLibraryGif = useCallback(
    (gif: LibraryGif) => {
      if (
        chatImagesToSave?.length > 0 ||
        pendingLibraryGif ||
        pendingReticulumFiles.length > 0 ||
        (messageHasImage(onEditMessage) && !isDeleteImage)
      ) {
        setInfoSnack({
          type: 'error',
          message: t('core:message.generic.message_with_image', {
            postProcess: 'capitalizeFirstChar',
          }),
        });
        setOpenSnack(true);
        return;
      }
      setPendingLibraryGif(gif);
    },
    [
      chatImagesToSave,
      isDeleteImage,
      onEditMessage?.images,
      pendingLibraryGif,
      pendingReticulumFiles.length,
      t,
    ]
  );

  const addPendingReticulumFile = useCallback(
    async (
      file: File,
      options: {
        asAttachment?: boolean;
        filePathOverride?: string;
        /** Composer sequence the file was picked under; see insertFiles. */
        expectedSequence?: number;
        expectedContext?: string;
      } = {}
    ) => {
      const isImage =
        file.type?.startsWith('image/') === true &&
        options.asAttachment !== true;
      const filePath =
        options.filePathOverride ||
        window.reticulumResources?.getPathForFile?.(file) ||
        (typeof (file as File & { path?: unknown }).path === 'string'
          ? String((file as File & { path?: unknown }).path)
          : '') ||
        (!isImage ? await stageReticulumFilePath(file).catch(() => '') : '');
      if (!isImage && !filePath) {
        setInfoSnack({
          type: 'error',
          message: t('group:dm.file_source_not_streamable'),
        });
        setOpenSnack(true);
        return false;
      }
      const dimensions = isImage ? await getImageFileDimensions(file) : null;
      const base64 =
        isImage && !filePath ? await fileToBase64(file) : undefined;
      // Reading the file can take seconds; a discard or a channel switch in
      // the meantime has thrown it away.
      if (
        options.expectedSequence !== undefined &&
        (reticulumGifConversionSequenceRef.current !==
          options.expectedSequence ||
          reticulumGifConversionContextRef.current !== options.expectedContext)
      ) {
        return false;
      }
      const previewUrl = isImage ? URL.createObjectURL(file) : undefined;
      setPendingReticulumFiles([
        {
          ...(filePath ? { filePath } : {}),
          fileName: file.name || 'resource.bin',
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size || 0,
          isImage,
          ...(previewUrl ? { previewUrl } : {}),
          ...(typeof base64 === 'string' && base64 ? { base64 } : {}),
          ...(dimensions
            ? {
                width: dimensions.width,
                height: dimensions.height,
              }
            : {}),
        },
      ]);
      return true;
    },
    [getImageFileDimensions, t]
  );

  const insertFiles = useCallback(
    async (files: File[]) => {
      if (isCompressingReticulumImage || isCompressingReticulumGif) return;
      const file = files.find((item) => item && item.size >= 0);
      if (!file) return;
      // Refs: a share can arrive in the same commit as the channel switch
      // that brought this channel's own attachments back.
      if (
        chatImagesToSave?.length > 0 ||
        pendingLibraryGifRef.current ||
        pendingReticulumFilesRef.current.length > 0 ||
        (messageHasImage(onEditMessage) && !isDeleteImage)
      ) {
        setInfoSnack({
          type: 'error',
          message: t('core:message.generic.message_with_image', {
            postProcess: 'capitalizeFirstChar',
          }),
        });
        setOpenSnack(true);
        return;
      }

      const isImage = file.type?.startsWith('image/') === true;
      if (!reticulumChatEnabled) {
        if (!isImage) {
          setInfoSnack({
            type: 'error',
            message: 'File attachments require Reticulum chat',
          });
          setOpenSnack(true);
          return;
        }
        // Legacy group chat publishes to public QDN: never with the photo's
        // GPS position, camera model or capture time.
        const base64 = await fileToBase64(await stripImageFileMetadata(file));
        insertImage(base64);
        return;
      }

      const filePath =
        window.reticulumResources?.getPathForFile?.(file) ||
        (typeof (file as File & { path?: unknown }).path === 'string'
          ? String((file as File & { path?: unknown }).path)
          : '');
      // The GIF conversion sequence doubles as the composer's: discarding the
      // message or switching channel bumps it, and a file still being read
      // when that happens is dropped rather than landing in the new composer.
      let attachSequence = reticulumGifConversionSequenceRef.current;
      const attachContext = reticulumGifConversionContextRef.current;
      if (await isReticulumGifFile(file)) {
        const conversionSequence = ++reticulumGifConversionSequenceRef.current;
        attachSequence = conversionSequence;
        const conversionContext = reticulumGifConversionContextRef.current;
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
              reticulumGifConversionContextRef.current !== conversionContext
            ) {
              void window.reticulumResources?.releaseConvertedMedia?.(
                converted.filePath
              );
              return;
            }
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
          console.warn('Reticulum animated GIF conversion failed:', error);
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
          reticulumGifConversionContextRef.current !== conversionContext
        ) {
          return;
        }
      }
      if (isImage && isReticulumCompressibleImage(file)) {
        setReticulumLargeImageChoice({
          file,
          filePath,
          target: 'channel',
        });
        return;
      }
      await addPendingReticulumFile(file, {
        filePathOverride: filePath,
        expectedSequence: attachSequence,
        expectedContext: attachContext,
      });
    },
    [
      addPendingReticulumFile,
      chatImagesToSave,
      insertImage,
      pendingLibraryGif,
      isCompressingReticulumGif,
      isCompressingReticulumImage,
      isDeleteImage,
      isPrivate,
      onEditMessage,
      pendingReticulumFiles.length,
      reticulumChatEnabled,
      t,
    ]
  );

  // Text, a link or a file shared from another app into this group (tapped in
  // the Groups list after "GO Groups" in the share sheet); see
  // share/chatShareInbox.ts. It waits for the group's channels and the
  // user's rights in them, so it lands in the channel that stays open and
  // only where the user can write.
  const insertChatShare = async (content: ChatShareContent) => {
    const files = await content.files;
    if (!canWriteSelectedReticulumChannel) {
      // Back to the list header, for another chat.
      returnChatShare(content);
      executeEvent('openGlobalSnackBar', {
        message: t('reticulum:share.cannot_write', {
          postProcess: 'capitalizeFirstChar',
        }),
        type: 'error',
      });
      return;
    }
    if (insertSharedText(editorRef.current, content.text)) {
      setComposerHasText(true);
      setIsFocusedParent(true);
      setComposerOpenLandscape(true);
    }
    if (files.length) await insertFiles(files);
    showChatShareNotices(content.notices);
  };
  // The channel picked in the share's channel step (ChatShareChannelStep)
  // opens first; the share goes in once it is the channel on screen.
  const deliverChatShare = useChatShareChannelDelivery({
    enabled: reticulumChatEnabled,
    groupKey: selectedReticulumGroupKey,
    selectedChannelId: selectedReticulumChannelId,
    channelIds: reticulumChannelsForSelectedGroup.map(
      (channel) => channel.channelId
    ),
    openChannel: (channelId) => selectReticulumChannelFromList(channelId),
    insert: insertChatShare,
    onChannelUnavailable: () =>
      executeEvent('openGlobalSnackBar', {
        message: t('reticulum:share.channel_unavailable', {
          postProcess: 'capitalizeFirstChar',
        }),
        type: 'error',
      }),
  });
  const markShareReady = useChatShareInbox(
    selectedGroup != null ? groupDraftKey(selectedGroup) : null,
    deliverChatShare,
    {
      // Channels known from the group's signed layout (not the stand-in
      // while it loads), and the user's rights in them.
      ready:
        !reticulumChatEnabled ||
        (reticulumChannelStateGroupId === selectedReticulumGroupKey &&
          reticulumChannelAccessReady &&
          isReticulumChannelMetadataVisible),
    }
  );

  const isReticulumFileDrag = useCallback(
    (event: ReactDragEvent<HTMLElement>) =>
      reticulumChatEnabled &&
      Array.from(event.dataTransfer?.types || []).includes('Files'),
    [reticulumChatEnabled]
  );

  const handleReticulumAttachmentDragEnter = useCallback(
    (event: ReactDragEvent<HTMLElement>) => {
      if (!isReticulumFileDrag(event)) return;
      event.preventDefault();
      reticulumAttachmentDragDepthRef.current += 1;
      setIsReticulumAttachmentDragActive(true);
    },
    [isReticulumFileDrag]
  );

  const handleReticulumAttachmentDragOver = useCallback(
    (event: ReactDragEvent<HTMLElement>) => {
      if (!isReticulumFileDrag(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      setIsReticulumAttachmentDragActive(true);
    },
    [isReticulumFileDrag]
  );

  const handleReticulumAttachmentDragLeave = useCallback(
    (event: ReactDragEvent<HTMLElement>) => {
      if (!isReticulumFileDrag(event)) return;
      event.preventDefault();
      reticulumAttachmentDragDepthRef.current = Math.max(
        0,
        reticulumAttachmentDragDepthRef.current - 1
      );
      if (reticulumAttachmentDragDepthRef.current === 0) {
        setIsReticulumAttachmentDragActive(false);
      }
    },
    [isReticulumFileDrag]
  );

  const handleReticulumAttachmentDrop = useCallback(
    (event: ReactDragEvent<HTMLElement>) => {
      if (!isReticulumFileDrag(event)) return;
      const files = Array.from(event.dataTransfer?.files || []);
      const handledByChild = event.defaultPrevented;
      event.preventDefault();
      reticulumAttachmentDragDepthRef.current = 0;
      setIsReticulumAttachmentDragActive(false);
      // The editor already owns drops made directly over its input surface.
      if (handledByChild || files.length === 0) return;
      event.stopPropagation();
      if (!canWriteSelectedReticulumChannel) return;
      void insertFiles(files);
    },
    [canWriteSelectedReticulumChannel, insertFiles, isReticulumFileDrag]
  );

  const removeReticulumDiscussionFile = useCallback((index: number) => {
    setReticulumDiscussionFiles((current) => {
      const removed = current[index];
      if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
      if (removed?.temporaryFilePath) {
        void window.reticulumResources?.releaseConvertedMedia?.(
          removed.temporaryFilePath
        );
      }
      return current.filter((_, fileIndex) => fileIndex !== index);
    });
  }, []);

  const addReticulumDiscussionFile = useCallback(
    async (
      file: File,
      options: {
        asAttachment?: boolean;
        expectedSequence?: number;
        filePathOverride?: string;
        temporaryFilePath?: string;
      } = {}
    ) => {
      const isImage =
        file.type?.startsWith('image/') === true &&
        options.asAttachment !== true;
      // A file picked on Android has no path until it is copied to one.
      const filePath =
        options.filePathOverride ||
        window.reticulumResources?.getPathForFile?.(file) ||
        (typeof (file as File & { path?: unknown }).path === 'string'
          ? String((file as File & { path?: unknown }).path)
          : '') ||
        (!isImage ? await stageReticulumFilePath(file).catch(() => '') : '');
      if (!isImage && !filePath) {
        throw new Error(t('group:dm.file_source_not_streamable'));
      }
      const dimensions = isImage ? await getImageFileDimensions(file) : null;
      const previewUrl = isImage ? URL.createObjectURL(file) : undefined;
      const base64 =
        isImage && !filePath ? await fileToBase64(file) : undefined;
      if (
        options.expectedSequence !== undefined &&
        options.expectedSequence !== reticulumDiscussionFileSequenceRef.current
      ) {
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        return false;
      }
      setReticulumDiscussionFiles([
        {
          ...(base64 ? { base64 } : {}),
          fileName: file.name || 'resource.bin',
          ...(filePath ? { filePath } : {}),
          ...(dimensions
            ? { height: dimensions.height, width: dimensions.width }
            : {}),
          isImage,
          mimeType: file.type || 'application/octet-stream',
          ...(previewUrl ? { previewUrl } : {}),
          sizeBytes: file.size || 0,
          ...(options.temporaryFilePath
            ? { temporaryFilePath: options.temporaryFilePath }
            : {}),
        },
      ]);
      return true;
    },
    [getImageFileDimensions, t]
  );

  const insertReticulumDiscussionFiles = useCallback(
    async (files: File[]) => {
      if (isPreparingReticulumDiscussionFile) return;
      const file = files.find((candidate) => candidate && candidate.size >= 0);
      if (!file) return;
      if (reticulumDiscussionFiles.length > 0) {
        setInfoSnack({
          type: 'error',
          message: t('core:message.generic.message_with_image', {
            postProcess: 'capitalizeFirstChar',
          }),
        });
        setOpenSnack(true);
        return;
      }
      const sequence = ++reticulumDiscussionFileSequenceRef.current;
      setIsPreparingReticulumDiscussionFile(true);
      setIsCompressingReticulumDiscussionGif(false);
      try {
        const filePath =
          window.reticulumResources?.getPathForFile?.(file) ||
          (typeof (file as File & { path?: unknown }).path === 'string'
            ? String((file as File & { path?: unknown }).path)
            : '');
        if (await isReticulumGifFile(file)) {
          setIsCompressingReticulumDiscussionGif(true);
          const converted = await convertReticulumGifFile(file);
          if (sequence !== reticulumDiscussionFileSequenceRef.current) {
            if (converted?.filePath) {
              void window.reticulumResources?.releaseConvertedMedia?.(
                converted.filePath
              );
            }
            return;
          }
          if (
            converted?.success &&
            converted.filePath &&
            converted.fileName &&
            converted.mimeType
          ) {
            setReticulumDiscussionFiles([
              {
                fileName: converted.fileName,
                filePath: converted.filePath,
                ...(converted.height ? { height: converted.height } : {}),
                isImage: true,
                mimeType: converted.mimeType,
                sizeBytes: Number(converted.sizeBytes) || 0,
                temporaryFilePath: converted.filePath,
                ...(converted.width ? { width: converted.width } : {}),
              },
            ]);
            return;
          }
        }
        if (isReticulumCompressibleImage(file)) {
          setReticulumLargeImageChoice({
            file,
            filePath,
            target: 'discussion',
          });
          return;
        }
        await addReticulumDiscussionFile(file, {
          expectedSequence: sequence,
          filePathOverride: filePath,
        });
      } catch (error) {
        setInfoSnack({
          type: 'error',
          message:
            error instanceof Error
              ? error.message
              : 'Unable to prepare attachment',
        });
        setOpenSnack(true);
      } finally {
        if (sequence === reticulumDiscussionFileSequenceRef.current) {
          setIsPreparingReticulumDiscussionFile(false);
          setIsCompressingReticulumDiscussionGif(false);
        }
      }
    },
    [
      addReticulumDiscussionFile,
      isPreparingReticulumDiscussionFile,
      reticulumDiscussionFiles.length,
      t,
    ]
  );

  const closeReticulumLargeImageChoice = useCallback(() => {
    if (isCompressingReticulumImage) return;
    setReticulumLargeImageChoice(null);
  }, [isCompressingReticulumImage]);

  const useReticulumCompressedImage = useCallback(async () => {
    const choice = reticulumLargeImageChoice;
    if (!choice || isCompressingReticulumImage) return;
    // The picture belongs to the channel it was picked in: a switch while it
    // is compressed drops it there, as insertFiles does.
    const attachSequence = reticulumGifConversionSequenceRef.current;
    const attachContext = reticulumGifConversionContextRef.current;
    setIsCompressingReticulumImage(true);
    if (choice.target === 'discussion') {
      setIsPreparingReticulumDiscussionFile(true);
    }
    try {
      const compressed = await compressReticulumImageFile(choice.file);
      if (choice.target === 'discussion') {
        await addReticulumDiscussionFile(compressed, {
          expectedSequence: reticulumDiscussionFileSequenceRef.current,
        });
      } else {
        await addPendingReticulumFile(compressed, {
          expectedSequence: attachSequence,
          expectedContext: attachContext,
        });
      }
      setReticulumLargeImageChoice(null);
    } catch (error) {
      console.error('Reticulum image compression failed', error);
      setInfoSnack({
        type: 'error',
        message: 'Could not prepare that image. Try sending it as a file.',
      });
      setOpenSnack(true);
    } finally {
      setIsCompressingReticulumImage(false);
      if (choice.target === 'discussion') {
        setIsPreparingReticulumDiscussionFile(false);
      }
    }
  }, [
    addReticulumDiscussionFile,
    addPendingReticulumFile,
    isCompressingReticulumImage,
    reticulumLargeImageChoice,
  ]);

  const useReticulumImageAsAttachment = useCallback(async () => {
    const choice = reticulumLargeImageChoice;
    if (!choice || isCompressingReticulumImage) return;
    try {
      const added =
        choice.target === 'discussion'
          ? await addReticulumDiscussionFile(choice.file, {
              asAttachment: true,
              expectedSequence: reticulumDiscussionFileSequenceRef.current,
              filePathOverride: choice.filePath,
            })
          : await addPendingReticulumFile(choice.file, {
              asAttachment: true,
              filePathOverride: choice.filePath,
              expectedSequence: reticulumGifConversionSequenceRef.current,
              expectedContext: reticulumGifConversionContextRef.current,
            });
      if (added) {
        setReticulumLargeImageChoice(null);
      }
    } catch (error) {
      setInfoSnack({
        type: 'error',
        message: error instanceof Error ? error.message : String(error),
      });
      setOpenSnack(true);
    }
  }, [
    addReticulumDiscussionFile,
    addPendingReticulumFile,
    isCompressingReticulumImage,
    reticulumLargeImageChoice,
  ]);

  const publishReticulumChannelMetadata = useCallback(
    async (
      eventType:
        | 'channel_create'
        | 'channel_update'
        | 'channel_archive'
        | 'channel_restore'
        | 'channel_reorder'
        | 'category_create'
        | 'category_update'
        | 'category_delete',
      payload: Record<string, unknown>,
      options: {
        refresh?: boolean;
        /** A category's audience when it isn't the one it has now. */
        categoryAdminsOnly?: boolean;
        /** A channel's readers when they aren't the ones it has now. */
        channelReadMode?: 'members' | 'admins';
        /** The earliest time the event may carry (see the publish path). */
        notBefore?: number;
      } = {}
    ) => {
      if (!reticulumChatEnabled || !isReticulumChannelAdmin) return null;
      // Sealed for the channel's readers (groupE2eScope): a channel made
      // admins only, or changed while it is, with the admin key; a category
      // only admins see with the admin key; categories and channels members
      // read with the group key. The engine reads the settings from its own
      // stored copy.
      const category = eventType.startsWith('category_')
        ? {
            categoryAdminsOnly:
              typeof options.categoryAdminsOnly === 'boolean'
                ? options.categoryAdminsOnly
                : typeof payload.categoryId === 'string' &&
                  reticulumCategoryIsAdminsOnly(payload.categoryId),
          }
        : {};
      let result;
      try {
        result = await publishReticulumGroupChatEvent({
          payload: JSON.stringify(payload),
          eventType,
          channelId:
            typeof payload.channelId === 'string'
              ? payload.channelId
              : DEFAULT_RETICULUM_CHANNEL_ID,
          nextReadMode:
            typeof payload.readMode === 'string' ? payload.readMode : undefined,
          ...category,
          ...(options.channelReadMode
            ? { channelReadMode: options.channelReadMode }
            : {}),
          ...(options.notBefore !== undefined
            ? { notBefore: options.notBefore }
            : {}),
        });
      } catch (error) {
        // Say why (a settings change waits for its key like a message), and
        // stop the caller: the change wasn't made.
        setInfoSnack({
          type: 'error',
          message: error?.message || String(error),
        });
        setOpenSnack(true);
        throw error;
      }
      if (!result?.event) return null;
      // The engine applies the settings from its own stored copy.
      const applyResult = window.reticulumChat?.applyChannelMetadata?.(
        result.event.eventId
      );
      if (options.refresh === false) {
        await applyResult;
      } else {
        void applyResult?.then(() => {
          void refreshReticulumChannels();
        });
      }
      // The published event, which the admins-only move reads; null when
      // nothing was published.
      return result;
    },
    [
      isReticulumChannelAdmin,
      publishReticulumGroupChatEvent,
      refreshReticulumChannels,
      reticulumCategoryIsAdminsOnly,
      reticulumChatEnabled,
      setInfoSnack,
      setOpenSnack,
    ]
  );

  // In a group that encrypts, positions are numbered per audience
  // (groupChannelAudience): what members read among itself, so their
  // positions leave no number for what only admins see, and an admins-only
  // channel or category by its place in the list admins see.
  const reticulumPositionsPerAudience = groupE2eEncrypts === true;

  /** Channels in the order admins see them, numbered for their audience. */
  const persistReticulumChannelOrder = useCallback(
    async (channels: ReticulumGroupChannel[], categoryId: string) => {
      const normalizedCategoryId = categoryId || '';
      const positions = positionsByAudience(
        channels,
        isAdminsOnlyChannel,
        reticulumPositionsPerAudience
      );
      for (let index = 0; index < channels.length; index += 1) {
        const channel = channels[index];
        if (
          channel.position === positions[index] &&
          (channel.categoryId || '') === normalizedCategoryId
        ) {
          continue;
        }
        await publishReticulumChannelMetadata(
          'channel_reorder',
          {
            channelId: channel.channelId,
            categoryId: normalizedCategoryId,
            position: positions[index],
          },
          { refresh: false }
        );
      }
    },
    [publishReticulumChannelMetadata, reticulumPositionsPerAudience]
  );

  /**
   * Categories in the order admins see them, numbered for their audience.
   * `membersCategoryId`: a category only admins saw that a channel members
   * read is about to go into: it is sealed anew with the group key (members'
   * apps then open it), numbered among members' categories.
   */
  const persistReticulumCategoryOrder = useCallback(
    async (
      categories: ReticulumGroupCategory[],
      options: { membersCategoryId?: string } = {}
    ) => {
      const adminsOnly = (category: ReticulumGroupCategory) =>
        category.categoryId !== options.membersCategoryId &&
        reticulumCategoryIsAdminsOnly(category.categoryId);
      const positions = positionsByAudience(
        categories,
        adminsOnly,
        reticulumPositionsPerAudience
      );
      for (let index = 0; index < categories.length; index += 1) {
        const category = categories[index];
        if (
          category.position === positions[index] &&
          category.categoryId !== options.membersCategoryId
        ) {
          continue;
        }
        await publishReticulumChannelMetadata(
          'category_update',
          {
            categoryId: category.categoryId,
            name: category.name,
            position: positions[index],
          },
          { refresh: false, categoryAdminsOnly: adminsOnly(category) }
        );
      }
    },
    [
      publishReticulumChannelMetadata,
      reticulumCategoryIsAdminsOnly,
      reticulumPositionsPerAudience,
    ]
  );

  /**
   * Before a channel members read goes into a category only admins see:
   * the category is sealed anew for members (see above). Nothing to do in a
   * group that doesn't encrypt, where nothing is sealed.
   */
  const openReticulumCategoryToMembers = useCallback(
    async (categoryId: string) => {
      if (
        !reticulumPositionsPerAudience ||
        !categoryId ||
        !reticulumCategoryIsAdminsOnly(categoryId)
      ) {
        return;
      }
      await persistReticulumCategoryOrder(reticulumCategoriesForSelectedGroup, {
        membersCategoryId: categoryId,
      });
    },
    [
      persistReticulumCategoryOrder,
      reticulumCategoriesForSelectedGroup,
      reticulumCategoryIsAdminsOnly,
      reticulumPositionsPerAudience,
    ]
  );

  const openReticulumNameEmojiPicker = useCallback(
    (
      event: ReactMouseEvent<HTMLElement>,
      target: 'channel-create' | 'channel-settings' | 'category'
    ) => {
      event.preventDefault();
      setReticulumNameEmojiPicker({ anchorEl: event.currentTarget, target });
    },
    []
  );

  const closeReticulumNameEmojiPicker = useCallback(() => {
    setReticulumNameEmojiPicker(null);
  }, []);

  const appendReticulumNameEmoji = useCallback(
    (emojiData: { emoji?: string }) => {
      const emoji = emojiData?.emoji;
      if (!emoji || !reticulumNameEmojiPicker) return;
      if (reticulumNameEmojiPicker.target === 'channel-create') {
        setNewReticulumChannelName((current) => `${current}${emoji}`);
        setNewReticulumChannelError('');
      } else if (reticulumNameEmojiPicker.target === 'channel-settings') {
        setReticulumChannelName((current) => `${current}${emoji}`);
        setReticulumChannelError('');
      } else {
        setReticulumCategoryName((current) => `${current}${emoji}`);
        setReticulumCategoryError('');
      }
      closeReticulumNameEmojiPicker();
    },
    [closeReticulumNameEmojiPicker, reticulumNameEmojiPicker]
  );

  const renderReticulumNameEmojiAdornment = (
    target: 'channel-create' | 'channel-settings' | 'category'
  ) => (
    <InputAdornment position="end">
      <Tooltip title="Choose emoji">
        <IconButton
          aria-label="Choose emoji"
          edge="end"
          onClick={(event) => openReticulumNameEmojiPicker(event, target)}
          onMouseDown={(event) => event.preventDefault()}
          size="small"
          sx={{
            borderRadius: '5px',
            color: 'text.secondary',
            height: 28,
            width: 28,
            '&:hover': {
              backgroundColor: 'action.hover',
              color: 'text.primary',
            },
          }}
        >
          <EmojiEmotionsRoundedIcon fontSize="small" />
        </IconButton>
      </Tooltip>
    </InputAdornment>
  );

  const openCreateReticulumChannelDialog = useCallback((categoryId = '') => {
    setNewReticulumChannelCategoryId(categoryId);
    setNewReticulumChannelName('');
    setNewReticulumChannelAccessMode(RETICULUM_CHANNEL_ACCESS_REGULAR);
    setNewReticulumChannelExpiryDurationMs(TIME_MONTHS_1_IN_MILLISECONDS);
    setNewReticulumChannelError('');
    setIsCreateReticulumChannelOpen(true);
  }, []);

  const closeCreateReticulumChannelDialog = useCallback(() => {
    setIsCreateReticulumChannelOpen(false);
    setNewReticulumChannelName('');
    setNewReticulumChannelError('');
    setNewReticulumChannelCategoryId('');
    setNewReticulumChannelAccessMode(RETICULUM_CHANNEL_ACCESS_REGULAR);
    setNewReticulumChannelExpiryDurationMs(TIME_MONTHS_1_IN_MILLISECONDS);
    setReticulumNameEmojiPicker(null);
  }, []);

  const createReticulumChannel = useCallback(async () => {
    if (isCreatingReticulumChannel) return;
    const name = normalizeReticulumDisplayName(newReticulumChannelName);
    if (!name) {
      setNewReticulumChannelError(t('group:chat_group.channel_placeholder'));
      return;
    }
    if (
      reticulumChannelsForSelectedGroup.some(
        (channel) =>
          reticulumDisplayNameKey(channel.name) ===
          reticulumDisplayNameKey(name)
      )
    ) {
      setNewReticulumChannelError(t('group:chat_group.channel_exists'));
      return;
    }
    const channelId =
      reticulumDisplayNameKey(name) === DEFAULT_RETICULUM_CHANNEL_ID
        ? DEFAULT_RETICULUM_CHANNEL_ID
        : `ch-${crypto.randomUUID?.() || `${Date.now()}-${uid.rnd()}`}`;
    const categoryIds = new Set(
      reticulumCategoriesForSelectedGroup.map((category) => category.categoryId)
    );
    const categoryId = categoryIds.has(newReticulumChannelCategoryId)
      ? newReticulumChannelCategoryId
      : '';
    const channelModes = reticulumChannelModesFromAccess(
      newReticulumChannelAccessMode
    );
    const newChannelAdminsOnly = isAdminsOnlyChannel({
      channelId,
      readMode: channelModes.readMode,
    });
    const position = positionAtEnd(
      reticulumChannelsByCategory.get(categoryId) ?? [],
      isAdminsOnlyChannel,
      newChannelAdminsOnly,
      reticulumPositionsPerAudience
    );
    // An admins-only channel's settings are sealed with the admin key: in a
    // group that encrypts, none is made until that key exists.
    if (
      channelModes.readMode === RETICULUM_CHANNEL_READ_MODE_ADMINS &&
      reticulumAdminChannelNeedsAdminKey
    ) {
      setNewReticulumChannelError(
        t('group:chat_e2e.admin_channel_needs_admin_key')
      );
      return;
    }
    setIsCreatingReticulumChannel(true);
    try {
      if (!newChannelAdminsOnly) {
        await openReticulumCategoryToMembers(categoryId);
      }
      await publishReticulumChannelMetadata('channel_create', {
        channelId,
        categoryId,
        name,
        position,
        writeMode: channelModes.writeMode,
        readMode: channelModes.readMode,
        expiryDurationMs: newReticulumChannelExpiryDurationMs ?? 0,
      });
      setSelectedReticulumChannelId(channelId);
      closeCreateReticulumChannelDialog();
    } finally {
      setIsCreatingReticulumChannel(false);
    }
  }, [
    closeCreateReticulumChannelDialog,
    isCreatingReticulumChannel,
    newReticulumChannelCategoryId,
    newReticulumChannelAccessMode,
    newReticulumChannelExpiryDurationMs,
    newReticulumChannelName,
    openReticulumCategoryToMembers,
    publishReticulumChannelMetadata,
    reticulumAdminChannelNeedsAdminKey,
    reticulumCategoriesForSelectedGroup,
    reticulumChannelsForSelectedGroup,
    reticulumChannelsByCategory,
    reticulumPositionsPerAudience,
    t,
  ]);

  const openReticulumChannelSettings = useCallback(
    (channel: ReticulumGroupChannel) => {
      setEditingReticulumChannel(channel);
      setReticulumChannelName(channel.name || channel.channelId);
      setReticulumChannelAccessMode(
        isReticulumSystemChannelId(channel.channelId)
          ? RETICULUM_CHANNEL_ACCESS_REGULAR
          : reticulumChannelAccessFromModes(channel.writeMode, channel.readMode)
      );
      setReticulumChannelExpiryDurationMs(channel.expiryDurationMs);
      setReticulumChannelError('');
      setReticulumChannelSettingsView('settings');
      setReticulumDeleteConfirmationName('');
      setReticulumDeleteConfirmationError('');
      setIsDeletingReticulumChannel(false);
      setReticulumChannelSettingsOpen(true);
    },
    []
  );

  const closeReticulumChannelSettings = useCallback(() => {
    setReticulumChannelSettingsOpen(false);
    setEditingReticulumChannel(null);
    setReticulumChannelName('');
    setReticulumChannelAccessMode(RETICULUM_CHANNEL_ACCESS_REGULAR);
    setReticulumChannelExpiryDurationMs(undefined);
    setReticulumChannelError('');
    setReticulumChannelSettingsView('settings');
    setReticulumDeleteConfirmationName('');
    setReticulumDeleteConfirmationError('');
    setIsDeletingReticulumChannel(false);
    setReticulumNameEmojiPicker(null);
  }, []);

  // How far making a members channel admins only got, for one group and
  // channel: Save again goes on from there rather than archive it twice.
  const reticulumAdminsOnlyMoveRef = useRef<{
    key: string;
    timestamp: number;
    restored: boolean;
  } | null>(null);

  /**
   * A members channel made admins only, in a group that encrypts: members'
   * apps get an archive sealed with the group key, so to them it looks like
   * any archived channel; admins' apps also get a restore and the
   * admins-only settings, sealed with the admin key, which apply after the
   * archive (settings apply in time order), so admins see it open and
   * admins only. Members' apps never get the admins-only settings.
   *
   * Nothing goes out unless the admin key can seal now. Without the archive
   * nothing changed; a restore or settings change that fails after it is
   * tried again, and Save again goes on from where it stopped. Returns
   * whether the channel is now admins only.
   */
  const makeReticulumChannelAdminsOnly = useCallback(
    async (settings: {
      channelId: string;
      categoryId: string;
      name: string;
      position: number;
      writeMode: string;
      readMode: string;
      expiryDurationMs?: number;
    }) => {
      const groupId = Number(selectedGroup);
      const adminSend = previewGroupSend(decideGroupSendNow(groupId, 'a'));
      if (adminSend.mode === 'plain') {
        throw new Error(t('group:chat_e2e.seal_failed'));
      }
      if (adminSend.mode === 'wait' && adminSend.reason !== 'awaiting_key') {
        throw new Error(t(`group:chat_e2e.send_wait.${adminSend.reason}`));
      }
      const key = `${groupId}:${settings.channelId}`;
      if (reticulumAdminsOnlyMoveRef.current?.key !== key) {
        reticulumAdminsOnlyMoveRef.current = null;
        const archived = await publishReticulumChannelMetadata(
          'channel_archive',
          { channelId: settings.channelId },
          { refresh: false, channelReadMode: 'members' }
        );
        if (!archived?.event) return false;
        reticulumAdminsOnlyMoveRef.current = {
          key,
          timestamp: archived.event.timestamp,
          restored: false,
        };
      }
      const forAdmins = async (
        eventType: 'channel_restore' | 'channel_update',
        payload: Record<string, unknown>
      ) => {
        let lastError: unknown = null;
        for (
          let attempt = 0;
          attempt < RETICULUM_ADMINS_ONLY_MOVE_ATTEMPTS;
          attempt += 1
        ) {
          const move = reticulumAdminsOnlyMoveRef.current;
          if (move?.key !== key) return false;
          try {
            const result = await publishReticulumChannelMetadata(
              eventType,
              payload,
              {
                refresh: false,
                channelReadMode: 'admins',
                notBefore: move.timestamp + 1,
              }
            );
            if (!result?.event) return false;
            reticulumAdminsOnlyMoveRef.current = {
              key,
              timestamp: result.event.timestamp,
              restored: true,
            };
            return true;
          } catch (error) {
            lastError = error;
          }
        }
        throw lastError;
      };
      if (
        !reticulumAdminsOnlyMoveRef.current.restored &&
        !(await forAdmins('channel_restore', {
          channelId: settings.channelId,
        }))
      ) {
        return false;
      }
      if (!(await forAdmins('channel_update', settings))) return false;
      reticulumAdminsOnlyMoveRef.current = null;
      void refreshReticulumChannels();
      return true;
    },
    [
      decideGroupSendNow,
      publishReticulumChannelMetadata,
      refreshReticulumChannels,
      selectedGroup,
      t,
    ]
  );

  const saveReticulumChannelSettings = useCallback(async () => {
    if (!editingReticulumChannel) return;
    const name = normalizeReticulumDisplayName(reticulumChannelName);
    if (!name) {
      setReticulumChannelError(t('group:chat_group.channel_placeholder'));
      return;
    }
    const duplicate = reticulumChannelsForSelectedGroup.some(
      (channel) =>
        channel.channelId !== editingReticulumChannel.channelId &&
        reticulumDisplayNameKey(channel.name) === reticulumDisplayNameKey(name)
    );
    if (duplicate) {
      setReticulumChannelError(t('group:chat_group.channel_exists'));
      return;
    }
    const channelModes = isReticulumSystemChannelId(
      editingReticulumChannel.channelId
    )
      ? reticulumChannelModesFromAccess(RETICULUM_CHANNEL_ACCESS_REGULAR)
      : reticulumChannelModesFromAccess(reticulumChannelAccessMode);
    if (
      channelModes.readMode === RETICULUM_CHANNEL_READ_MODE_ADMINS &&
      reticulumAdminChannelNeedsAdminKey
    ) {
      setReticulumChannelError(
        t('group:chat_e2e.admin_channel_needs_admin_key')
      );
      return;
    }
    const expiryPayload = isReticulumSystemChannelId(
      editingReticulumChannel.channelId
    )
      ? {}
      : { expiryDurationMs: reticulumChannelExpiryDurationMs ?? 0 };
    // An admins-only channel opened to members: its category is opened to
    // members first if only admins saw it, and the channel is numbered among
    // members' channels, those after it moving down one.
    let position = editingReticulumChannel.position;
    let renumbered: ReticulumGroupChannel[] | null = null;
    const categoryId = editingReticulumChannel.categoryId || '';
    const wasAdminsOnly = isAdminsOnlyChannel(editingReticulumChannel);
    const willBeAdminsOnly = isAdminsOnlyChannel({
      channelId: editingReticulumChannel.channelId,
      readMode: channelModes.readMode,
    });
    // A members channel made admins only, in a group that encrypts: it keeps
    // its place in the list admins see, and members' channels keep their
    // numbers (to members it is an archived channel).
    if (!wasAdminsOnly && willBeAdminsOnly && reticulumPositionsPerAudience) {
      const inCategory = (
        reticulumChannelsByCategory.get(categoryId) ?? []
      ).map((channel) =>
        channel.channelId === editingReticulumChannel.channelId
          ? { ...channel, readMode: channelModes.readMode }
          : channel
      );
      const index = inCategory.findIndex(
        (channel) => channel.channelId === editingReticulumChannel.channelId
      );
      if (
        index >= 0 &&
        inCategory.every((channel) => (channel.categoryId || '') === categoryId)
      ) {
        position = positionsByAudience(inCategory, isAdminsOnlyChannel, true)[
          index
        ];
      }
      let made = false;
      try {
        made = await makeReticulumChannelAdminsOnly({
          channelId: editingReticulumChannel.channelId,
          categoryId,
          name,
          position,
          writeMode: channelModes.writeMode,
          readMode: channelModes.readMode,
          ...expiryPayload,
        });
      } catch (error) {
        setReticulumChannelError(
          error?.message || t('reticulum:chat_group.publish_failed')
        );
        return;
      }
      if (made) closeReticulumChannelSettings();
      return;
    }
    if (wasAdminsOnly && !willBeAdminsOnly) {
      await openReticulumCategoryToMembers(categoryId);
      const opened = (reticulumChannelsByCategory.get(categoryId) ?? []).map(
        (channel) =>
          channel.channelId === editingReticulumChannel.channelId
            ? { ...channel, readMode: channelModes.readMode }
            : channel
      );
      const index = opened.findIndex(
        (channel) => channel.channelId === editingReticulumChannel.channelId
      );
      if (
        index >= 0 &&
        opened.every((channel) => (channel.categoryId || '') === categoryId)
      ) {
        position = positionsByAudience(
          opened,
          isAdminsOnlyChannel,
          reticulumPositionsPerAudience
        )[index];
        opened[index] = { ...opened[index], position };
        renumbered = opened;
      }
    }
    const updated = await publishReticulumChannelMetadata('channel_update', {
      channelId: editingReticulumChannel.channelId,
      categoryId,
      name,
      position,
      writeMode: channelModes.writeMode,
      readMode: channelModes.readMode,
      ...expiryPayload,
    });
    // Opened to members in a group that encrypts: members' apps may hold the
    // archive that hid it from them (see makeReticulumChannelAdminsOnly), and
    // a settings change keeps a channel archived, so a restore sealed with the
    // group key follows, after the settings. For a channel admins only from
    // the start it changes nothing.
    if (
      wasAdminsOnly &&
      !willBeAdminsOnly &&
      reticulumPositionsPerAudience &&
      updated?.event
    ) {
      await publishReticulumChannelMetadata(
        'channel_restore',
        { channelId: editingReticulumChannel.channelId },
        { channelReadMode: 'members', notBefore: updated.event.timestamp + 1 }
      );
    }
    if (renumbered) await persistReticulumChannelOrder(renumbered, categoryId);
    closeReticulumChannelSettings();
  }, [
    closeReticulumChannelSettings,
    editingReticulumChannel,
    makeReticulumChannelAdminsOnly,
    openReticulumCategoryToMembers,
    persistReticulumChannelOrder,
    publishReticulumChannelMetadata,
    reticulumAdminChannelNeedsAdminKey,
    reticulumChannelAccessMode,
    reticulumChannelExpiryDurationMs,
    reticulumChannelName,
    reticulumChannelsByCategory,
    reticulumChannelsForSelectedGroup,
    reticulumPositionsPerAudience,
    t,
  ]);

  const openCreateReticulumCategoryDialog = useCallback(() => {
    setReticulumCategoryDialogMode('create');
    setEditingReticulumCategory(null);
    setReticulumCategoryName('');
    setReticulumCategoryError('');
    setReticulumCategorySettingsView('settings');
    setReticulumCategoryDeleteConfirmationName('');
    setReticulumCategoryDeleteConfirmationError('');
    setIsDeletingReticulumCategory(false);
    setIsReticulumCategoryDialogOpen(true);
  }, []);

  const openRenameReticulumCategoryDialog = useCallback(
    (category: ReticulumGroupCategory) => {
      setReticulumCategoryDialogMode('rename');
      setEditingReticulumCategory(category);
      setReticulumCategoryName(category.name);
      setReticulumCategoryError('');
      setReticulumCategorySettingsView('settings');
      setReticulumCategoryDeleteConfirmationName('');
      setReticulumCategoryDeleteConfirmationError('');
      setIsDeletingReticulumCategory(false);
      setIsReticulumCategoryDialogOpen(true);
    },
    []
  );

  const closeReticulumCategoryDialog = useCallback(() => {
    setIsReticulumCategoryDialogOpen(false);
    setEditingReticulumCategory(null);
    setReticulumCategoryName('');
    setReticulumCategoryError('');
    setReticulumCategorySettingsView('settings');
    setReticulumCategoryDeleteConfirmationName('');
    setReticulumCategoryDeleteConfirmationError('');
    setIsDeletingReticulumCategory(false);
    setReticulumNameEmojiPicker(null);
  }, []);

  const saveReticulumCategory = useCallback(async () => {
    const name = normalizeReticulumDisplayName(reticulumCategoryName);
    if (!name) {
      setReticulumCategoryError(t('group:chat_group.category_placeholder'));
      return;
    }
    const duplicate = [
      reticulumDefaultCategoryUi,
      ...reticulumCategoriesForSelectedGroup,
    ].some(
      (category) =>
        reticulumDisplayNameKey(category.name) ===
          reticulumDisplayNameKey(name) &&
        category.categoryId !== editingReticulumCategory?.categoryId
    );
    if (duplicate) {
      setReticulumCategoryError(t('group:chat_group.category_exists'));
      return;
    }
    if (reticulumCategoryDialogMode === 'rename' && editingReticulumCategory) {
      const isDefaultCategory =
        editingReticulumCategory.categoryId ===
        DEFAULT_RETICULUM_CATEGORY_METADATA_ID;
      await publishReticulumChannelMetadata(
        isDefaultCategory && !reticulumDefaultCategoryMetadata
          ? 'category_create'
          : 'category_update',
        {
          categoryId: editingReticulumCategory.categoryId,
          name,
          position: editingReticulumCategory.position,
        }
      );
    } else {
      // A new category holds no channel yet: only admins see it while the
      // group has an admin key file (groupChannelAudience).
      await publishReticulumChannelMetadata('category_create', {
        categoryId: `cat-${crypto.randomUUID?.() || `${Date.now()}-${uid.rnd()}`}`,
        name,
        position: positionAtEnd(
          reticulumCategoriesForSelectedGroup,
          (category) => reticulumCategoryIsAdminsOnly(category.categoryId),
          reticulumAdminKeyFileExists,
          reticulumPositionsPerAudience
        ),
      });
    }
    closeReticulumCategoryDialog();
  }, [
    closeReticulumCategoryDialog,
    editingReticulumCategory,
    publishReticulumChannelMetadata,
    reticulumAdminKeyFileExists,
    reticulumCategoriesForSelectedGroup,
    reticulumCategoryDialogMode,
    reticulumCategoryIsAdminsOnly,
    reticulumCategoryName,
    reticulumDefaultCategoryMetadata,
    reticulumDefaultCategoryUi,
    reticulumPositionsPerAudience,
  ]);

  const deleteReticulumCategory = useCallback(
    async (category: ReticulumGroupCategory) => {
      if (category.categoryId === DEFAULT_RETICULUM_CATEGORY_METADATA_ID) {
        if (reticulumDefaultCategoryHasProtectedChannels) return;
        await publishReticulumChannelMetadata(
          reticulumDefaultCategoryMetadata
            ? 'category_update'
            : 'category_create',
          {
            categoryId: DEFAULT_RETICULUM_CATEGORY_METADATA_ID,
            name: HIDDEN_RETICULUM_DEFAULT_CATEGORY_NAME,
            position: 0,
          }
        );
        await refreshReticulumChannels();
        return;
      }
      await publishReticulumChannelMetadata('category_delete', {
        categoryId: category.categoryId,
      });
      await refreshReticulumChannels();
    },
    [
      publishReticulumChannelMetadata,
      refreshReticulumChannels,
      reticulumDefaultCategoryHasProtectedChannels,
      reticulumDefaultCategoryMetadata,
    ]
  );

  const isReticulumCategoryDeleteConfirmationMatched =
    reticulumCategoryDeleteConfirmationName.trim().toLowerCase() === 'delete';

  const returnToReticulumCategorySettings = useCallback(() => {
    if (isDeletingReticulumCategory) return;
    setReticulumCategorySettingsView('settings');
    setReticulumCategoryDeleteConfirmationName('');
    setReticulumCategoryDeleteConfirmationError('');
    requestAnimationFrame(() => {
      reticulumRemoveCategoryButtonRef.current?.focus();
    });
  }, [isDeletingReticulumCategory]);

  const openReticulumCategoryDeleteConfirmation = useCallback(
    (category?: ReticulumGroupCategory) => {
      const target = category || editingReticulumCategory;
      if (!target || isDeletingReticulumCategory) return;
      if (
        target.categoryId === DEFAULT_RETICULUM_CATEGORY_METADATA_ID &&
        reticulumDefaultCategoryHasProtectedChannels
      ) {
        return;
      }
      setReticulumCategoryDialogMode('rename');
      setEditingReticulumCategory(target);
      setReticulumCategoryName(target.name);
      setReticulumCategoryError('');
      setReticulumCategoryDeleteConfirmationName('');
      setReticulumCategoryDeleteConfirmationError('');
      setReticulumCategorySettingsView('confirm-delete');
      setIsReticulumCategoryDialogOpen(true);
    },
    [
      editingReticulumCategory,
      isDeletingReticulumCategory,
      reticulumDefaultCategoryHasProtectedChannels,
    ]
  );

  const confirmReticulumCategoryDeletion = useCallback(async () => {
    if (
      !editingReticulumCategory ||
      !isReticulumCategoryDeleteConfirmationMatched ||
      isDeletingReticulumCategory ||
      (editingReticulumCategory.categoryId ===
        DEFAULT_RETICULUM_CATEGORY_METADATA_ID &&
        reticulumDefaultCategoryHasProtectedChannels)
    ) {
      return;
    }

    setReticulumCategoryDeleteConfirmationError('');
    setIsDeletingReticulumCategory(true);
    try {
      await deleteReticulumCategory(editingReticulumCategory);
      closeReticulumCategoryDialog();
    } catch (error) {
      setReticulumCategoryDeleteConfirmationError(
        error instanceof Error && error.message
          ? error.message
          : 'Unable to delete category'
      );
    } finally {
      setIsDeletingReticulumCategory(false);
    }
  }, [
    closeReticulumCategoryDialog,
    deleteReticulumCategory,
    editingReticulumCategory,
    isDeletingReticulumCategory,
    isReticulumCategoryDeleteConfirmationMatched,
    reticulumDefaultCategoryHasProtectedChannels,
  ]);

  const handleReticulumCategoryDialogClose = useCallback(() => {
    if (isDeletingReticulumCategory) return;
    if (reticulumCategorySettingsView === 'confirm-delete') {
      returnToReticulumCategorySettings();
      return;
    }
    closeReticulumCategoryDialog();
  }, [
    closeReticulumCategoryDialog,
    isDeletingReticulumCategory,
    reticulumCategorySettingsView,
    returnToReticulumCategorySettings,
  ]);

  useEffect(() => {
    if (
      !isReticulumCategoryDialogOpen ||
      reticulumCategorySettingsView !== 'confirm-delete'
    ) {
      return;
    }
    const frame = requestAnimationFrame(() => {
      reticulumCategoryDeleteConfirmationInputRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [isReticulumCategoryDialogOpen, reticulumCategorySettingsView]);

  const toggleReticulumCategoryCollapsed = useCallback((categoryId: string) => {
    setCollapsedReticulumCategoryIds((current) => {
      const next = new Set(current);
      if (next.has(categoryId)) {
        next.delete(categoryId);
      } else {
        next.add(categoryId);
      }
      return next;
    });
  }, []);

  const openReticulumCategoryContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLElement>, category: ReticulumGroupCategory) => {
      event.preventDefault();
      // A phone long-press arrives while the press is already a touch drag:
      // holding still opens the menu, a press that is reordering does not.
      if (!reticulumChannelDrag.claimContextMenu()) return;
      setReticulumChannelMenuPosition(null);
      setReticulumChannelMenuChannel(null);
      setReticulumCategoryMenuCategory(category);
      setReticulumCategoryMenuPosition({
        mouseX: event.clientX + 2,
        mouseY: event.clientY - 6,
      });
    },
    [reticulumChannelDrag]
  );

  const closeReticulumCategoryContextMenu = useCallback(() => {
    setReticulumCategoryMenuPosition(null);
    setReticulumCategoryMenuCategory(null);
  }, []);

  const openReticulumChannelContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLElement>, channel: ReticulumGroupChannel) => {
      event.preventDefault();
      event.stopPropagation();
      if (!reticulumChannelDrag.claimContextMenu()) return;
      setReticulumCategoryMenuPosition(null);
      setReticulumCategoryMenuCategory(null);
      setReticulumChannelMenuChannel(channel);
      setReticulumChannelMenuPosition({
        mouseX: event.clientX + 2,
        mouseY: event.clientY - 6,
      });
    },
    [reticulumChannelDrag]
  );

  const closeReticulumChannelContextMenu = useCallback(() => {
    setReticulumChannelMenuPosition(null);
    setReticulumChannelMenuChannel(null);
  }, []);

  const openReticulumChannelAreaContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      if (!isReticulumChannelAdmin || event.target !== event.currentTarget)
        return;
      event.preventDefault();
      event.stopPropagation();
      closeReticulumCategoryContextMenu();
      closeReticulumChannelContextMenu();
      setReticulumChannelAreaMenuPosition({
        mouseX: event.clientX + 2,
        mouseY: event.clientY - 6,
      });
    },
    [
      closeReticulumCategoryContextMenu,
      closeReticulumChannelContextMenu,
      isReticulumChannelAdmin,
    ]
  );

  const closeReticulumChannelAreaContextMenu = useCallback(() => {
    setReticulumChannelAreaMenuPosition(null);
  }, []);

  // Android back closes the channel list menus before anything under them.
  useAndroidBack(
    () => {
      closeReticulumChannelContextMenu();
      closeReticulumCategoryContextMenu();
      closeReticulumChannelAreaContextMenu();
      return true;
    },
    {
      priority: BACK_PRIORITY.dialog,
      enabled: Boolean(
        reticulumChannelMenuPosition ||
        reticulumCategoryMenuPosition ||
        reticulumChannelAreaMenuPosition
      ),
    }
  );

  useEffect(() => {
    if (
      !reticulumChannelMenuPosition &&
      !reticulumCategoryMenuPosition &&
      !reticulumChannelAreaMenuPosition
    ) {
      return undefined;
    }
    const closeOnSecondaryClick = (event: MouseEvent) => {
      event.preventDefault();
      closeReticulumChannelContextMenu();
      closeReticulumCategoryContextMenu();
      closeReticulumChannelAreaContextMenu();
    };
    document.addEventListener('contextmenu', closeOnSecondaryClick, true);
    return () => {
      document.removeEventListener('contextmenu', closeOnSecondaryClick, true);
    };
  }, [
    closeReticulumCategoryContextMenu,
    closeReticulumChannelAreaContextMenu,
    closeReticulumChannelContextMenu,
    reticulumCategoryMenuPosition,
    reticulumChannelAreaMenuPosition,
    reticulumChannelMenuPosition,
  ]);

  // Mouse: a short move drags. Touch: hold still first, so a tap selects and
  // a swipe scrolls (see reticulumChannelDragSensors).
  const reticulumChannelDndSensors = useReticulumChannelDndSensors();

  const reticulumChannelDragItems = useMemo(
    () =>
      reticulumChannelsForSelectedGroup.map((channel) =>
        reticulumChannelDragId(channel.channelId)
      ),
    [reticulumChannelsForSelectedGroup]
  );

  const reticulumCategoryDragItems = useMemo(
    () =>
      reticulumCategoriesForSelectedGroup.map((category) =>
        reticulumCategoryDragId(category.categoryId)
      ),
    [reticulumCategoriesForSelectedGroup]
  );

  const handleReticulumChannelDragEnd = useCallback(
    async (event: DragEndEvent) => {
      if (!isReticulumChannelAdmin || !event.over) return;
      const activeChannelId = parseReticulumChannelDragId(event.active.id);
      if (!activeChannelId) return;
      const activeChannel = reticulumChannelsForSelectedGroup.find(
        (channel) => channel.channelId === activeChannelId
      );
      if (!activeChannel) return;
      const dropPosition = reticulumDragInsertionPosition(event);

      const categoryIds = new Set(
        reticulumCategoriesForSelectedGroup.map(
          (category) => category.categoryId
        )
      );
      const sourceCategoryId =
        activeChannel.categoryId && categoryIds.has(activeChannel.categoryId)
          ? activeChannel.categoryId
          : '';
      const overChannelId = parseReticulumChannelDragId(event.over.id);
      const overChannel = overChannelId
        ? reticulumChannelsForSelectedGroup.find(
            (channel) => channel.channelId === overChannelId
          )
        : null;
      const targetCategoryId = overChannel
        ? overChannel.categoryId && categoryIds.has(overChannel.categoryId)
          ? overChannel.categoryId
          : ''
        : parseReticulumCategoryDropId(event.over.id);
      if (targetCategoryId && !categoryIds.has(targetCategoryId)) return;

      const sourceChannels = [
        ...(reticulumChannelsByCategory.get(sourceCategoryId) ?? []),
      ];
      const targetChannels = [
        ...(reticulumChannelsByCategory.get(targetCategoryId) ?? []),
      ];
      const sourceIndex = sourceChannels.findIndex(
        (channel) => channel.channelId === activeChannelId
      );
      if (sourceIndex < 0) return;

      if (sourceCategoryId === targetCategoryId) {
        const targetIndex = overChannel
          ? targetChannels.findIndex(
              (channel) => channel.channelId === overChannel.channelId
            )
          : targetChannels.length - 1;
        if (targetIndex < 0 || sourceIndex === targetIndex) return;
        await persistReticulumChannelOrder(
          moveReticulumItemByInsertion(
            sourceChannels,
            sourceIndex,
            targetIndex,
            dropPosition
          ),
          sourceCategoryId
        );
      } else {
        const [movedChannel] = sourceChannels.splice(sourceIndex, 1);
        const targetIndex = overChannel
          ? targetChannels.findIndex(
              (channel) => channel.channelId === overChannel.channelId
            ) + (dropPosition === 'after' ? 1 : 0)
          : targetChannels.length;
        targetChannels.splice(Math.max(0, targetIndex), 0, movedChannel);
        if (!isAdminsOnlyChannel(movedChannel)) {
          await openReticulumCategoryToMembers(targetCategoryId);
        }
        await persistReticulumChannelOrder(sourceChannels, sourceCategoryId);
        await persistReticulumChannelOrder(targetChannels, targetCategoryId);
      }
      await refreshReticulumChannels();
    },
    [
      isReticulumChannelAdmin,
      openReticulumCategoryToMembers,
      persistReticulumChannelOrder,
      refreshReticulumChannels,
      reticulumCategoriesForSelectedGroup,
      reticulumChannelsForSelectedGroup,
      reticulumChannelsByCategory,
    ]
  );

  const handleReticulumCategoryDragEnd = useCallback(
    async (event: DragEndEvent) => {
      if (!isReticulumChannelAdmin || !event.over) return;
      const activeCategoryId = parseReticulumCategoryDragId(event.active.id);
      const overChannelId = parseReticulumChannelDragId(event.over.id);
      const overChannel = overChannelId
        ? reticulumChannelsForSelectedGroup.find(
            (channel) => channel.channelId === overChannelId
          )
        : null;
      const overCategoryId =
        parseReticulumCategoryDragId(event.over.id) ||
        parseReticulumCategoryDropId(event.over.id) ||
        overChannel?.categoryId ||
        '';
      if (!activeCategoryId || !overCategoryId) return;
      const sourceIndex = reticulumCategoriesForSelectedGroup.findIndex(
        (category) => category.categoryId === activeCategoryId
      );
      const targetIndex = reticulumCategoriesForSelectedGroup.findIndex(
        (category) => category.categoryId === overCategoryId
      );
      if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) {
        return;
      }
      await persistReticulumCategoryOrder(
        moveReticulumItemByInsertion(
          reticulumCategoriesForSelectedGroup,
          sourceIndex,
          targetIndex,
          reticulumDragInsertionPosition(event)
        )
      );
      await refreshReticulumChannels();
    },
    [
      isReticulumChannelAdmin,
      persistReticulumCategoryOrder,
      refreshReticulumChannels,
      reticulumCategoriesForSelectedGroup,
      reticulumChannelsForSelectedGroup,
    ]
  );

  const updateReticulumDragTarget = useCallback(
    (nextTarget: ReticulumDragTarget | null) => {
      const currentTarget = reticulumDragTargetRef.current;
      if (
        currentTarget?.activeId === nextTarget?.activeId &&
        currentTarget?.overId === nextTarget?.overId &&
        currentTarget?.position === nextTarget?.position
      ) {
        return;
      }
      reticulumDragTargetRef.current = nextTarget;
      setReticulumDragTarget(nextTarget);
    },
    []
  );

  const openReticulumChannelDeleteConfirmation = useCallback(
    (channel: ReticulumGroupChannel) => {
      if (
        isReticulumSystemChannelId(channel.channelId) ||
        isDeletingReticulumChannel
      ) {
        return;
      }

      setEditingReticulumChannel(channel);
      setReticulumChannelName(channel.name || channel.channelId);
      setReticulumChannelAccessMode(
        reticulumChannelAccessFromModes(channel.writeMode, channel.readMode)
      );
      setReticulumChannelError('');
      setReticulumDeleteConfirmationName('');
      setReticulumDeleteConfirmationError('');
      setIsDeletingReticulumChannel(false);
      setReticulumChannelSettingsView('confirm-delete');
      setReticulumChannelSettingsOpen(true);
    },
    [isDeletingReticulumChannel]
  );

  const handleReticulumDragOver = useCallback(
    (event: DragOverEvent) => {
      if (!event.over) {
        updateReticulumDragTarget(null);
        return;
      }
      const activeId = String(event.active.id);
      if (
        !parseReticulumChannelDragId(activeId) &&
        !parseReticulumCategoryDragId(activeId)
      ) {
        updateReticulumDragTarget(null);
        return;
      }
      updateReticulumDragTarget({
        activeId,
        overId: String(event.over.id),
        position: reticulumDragInsertionPosition(event),
      });
    },
    [updateReticulumDragTarget]
  );

  const archiveReticulumChannel = useCallback(
    async (channel: ReticulumGroupChannel) => {
      if (isReticulumSystemChannelId(channel.channelId)) return;
      await publishReticulumChannelMetadata('channel_archive', {
        channelId: channel.channelId,
      });
      setSelectedReticulumChannelId(DEFAULT_RETICULUM_CHANNEL_ID);
    },
    [publishReticulumChannelMetadata]
  );

  const isReticulumDeleteConfirmationMatched =
    reticulumDeleteConfirmationName.trim().toLowerCase() === 'delete';

  const returnToReticulumChannelSettings = useCallback(() => {
    if (isDeletingReticulumChannel) return;
    setReticulumChannelSettingsView('settings');
    setReticulumDeleteConfirmationName('');
    setReticulumDeleteConfirmationError('');
    requestAnimationFrame(() => {
      reticulumRemoveChannelButtonRef.current?.focus();
    });
  }, [isDeletingReticulumChannel]);

  const openReticulumDeleteConfirmation = useCallback(() => {
    if (!editingReticulumChannel || isDeletingReticulumChannel) return;
    setReticulumDeleteConfirmationName('');
    setReticulumDeleteConfirmationError('');
    setReticulumChannelSettingsView('confirm-delete');
  }, [editingReticulumChannel, isDeletingReticulumChannel]);

  const confirmReticulumChannelDeletion = useCallback(async () => {
    if (
      !editingReticulumChannel ||
      !isReticulumDeleteConfirmationMatched ||
      isDeletingReticulumChannel
    ) {
      return;
    }

    setReticulumDeleteConfirmationError('');
    setIsDeletingReticulumChannel(true);
    try {
      await archiveReticulumChannel(editingReticulumChannel);
      closeReticulumChannelSettings();
    } catch (error) {
      setReticulumDeleteConfirmationError(
        error instanceof Error && error.message
          ? error.message
          : 'Unable to delete channel'
      );
    } finally {
      setIsDeletingReticulumChannel(false);
    }
  }, [
    archiveReticulumChannel,
    closeReticulumChannelSettings,
    editingReticulumChannel,
    isDeletingReticulumChannel,
    isReticulumDeleteConfirmationMatched,
  ]);

  const handleReticulumChannelSettingsDialogClose = useCallback(() => {
    if (isDeletingReticulumChannel) return;
    if (reticulumChannelSettingsView === 'confirm-delete') {
      returnToReticulumChannelSettings();
      return;
    }
    closeReticulumChannelSettings();
  }, [
    closeReticulumChannelSettings,
    isDeletingReticulumChannel,
    reticulumChannelSettingsView,
    returnToReticulumChannelSettings,
  ]);

  const closeReticulumHiddenUsersDialog = () => {
    if (reticulumUnhidingAddress) return;
    setIsReticulumHiddenUsersDialogOpen(false);
    setReticulumHiddenUsersError('');
  };

  // Android Back closes the dialogs opened from the channel list (the emoji
  // picker over a name field first) as a tap outside them does, before the
  // list under them or the group. One that is busy (deleting, unhiding) stays
  // open, as it does for that tap.
  useAndroidBack(
    () => {
      if (reticulumNameEmojiPicker) {
        closeReticulumNameEmojiPicker();
      } else if (isReticulumHiddenUsersDialogOpen) {
        closeReticulumHiddenUsersDialog();
      } else if (isGroupAvatarDialogOpen) {
        setIsGroupAvatarDialogOpen(false);
      } else if (isReticulumCategoryDialogOpen) {
        if (reticulumCategoryDialogMode === 'create') {
          closeReticulumCategoryDialog();
        } else {
          handleReticulumCategoryDialogClose();
        }
      } else if (reticulumChannelSettingsOpen) {
        handleReticulumChannelSettingsDialogClose();
      } else {
        closeCreateReticulumChannelDialog();
      }
      return true;
    },
    {
      priority: BACK_PRIORITY.dialog,
      enabled:
        isCreateReticulumChannelOpen ||
        reticulumChannelSettingsOpen ||
        isReticulumCategoryDialogOpen ||
        isReticulumHiddenUsersDialogOpen ||
        isGroupAvatarDialogOpen,
    }
  );

  useEffect(() => {
    if (
      !reticulumChannelSettingsOpen ||
      reticulumChannelSettingsView !== 'confirm-delete'
    ) {
      return;
    }
    const frame = requestAnimationFrame(() => {
      reticulumDeleteConfirmationInputRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [reticulumChannelSettingsOpen, reticulumChannelSettingsView]);

  // Stable (useLatestCallback) so the memoized channel rows keep their props.
  const selectReticulumChannelFromList = useLatestCallback(
    (channelId: string) => {
      // On phones the list is an overlay, so picking a channel should
      // reveal the conversation rather than leave the panel covering it.
      if (isMobile) setReticulumChannelSidebarOpen(false);
      if (channelId === selectedReticulumChannelId) return;
      setSelectedReticulumChannelId(channelId);
      setMessages([]);
      setChatReferences({});
      appliedReticulumEventIdsRef.current.clear();
      appliedReticulumPayloadStatesRef.current.clear();
    }
  );

  // The click that follows a held tap is normally swallowed by dnd-kit; if it
  // ever gets through, it must not fold the same category straight back.
  const toggleReticulumCategoryFromList = useLatestCallback(
    (categoryId: string) => {
      if (
        reticulumChannelDrag.isRepeatOfHeldTap(
          reticulumCategoryDragId(categoryId)
        )
      ) {
        return;
      }
      toggleReticulumCategoryCollapsed(categoryId);
    }
  );
  // The default category's header, with the same stable props.
  const openReticulumDefaultCategoryContextMenu = useLatestCallback(
    (event: ReactMouseEvent<HTMLElement>) =>
      openReticulumCategoryContextMenu(event, reticulumDefaultCategoryUi)
  );
  const openCreateReticulumDefaultChannelDialog = useLatestCallback(() =>
    openCreateReticulumChannelDialog()
  );
  const toggleReticulumDefaultCategoryFromList = useLatestCallback(() =>
    toggleReticulumCategoryFromList('')
  );
  const toggleReticulumChannelSidebar = useCallback(
    () => setReticulumChannelSidebarOpen((open) => !open),
    []
  );

  const trackReticulumChannelDrag = (event: DragMoveEvent) => {
    if (!reticulumChannelDrag.move(event.delta)) return;
    // The hold opened the admin menu and then the finger moved: it is a
    // reorder now, so the menu gets out of the way.
    closeReticulumChannelContextMenu();
    closeReticulumCategoryContextMenu();
  };

  /** Ends a channel/category drag; true when it was only a held tap. */
  const finishReticulumChannelDrag = (event?: DragEndEvent) => {
    const outcome = reticulumChannelDrag.finish(event);
    updateReticulumDragTarget(null);
    if (outcome !== 'tap' || !event) return false;
    const channelId = parseReticulumChannelDragId(event.active.id);
    if (channelId) {
      selectReticulumChannelFromList(channelId);
      return true;
    }
    const categoryId = parseReticulumCategoryDragId(event.active.id);
    if (categoryId) toggleReticulumCategoryCollapsed(categoryId);
    return true;
  };

  const renderReticulumChannelButton = (channel: ReticulumGroupChannel) => {
    const selected = channel.channelId === selectedReticulumChannelId;
    const channelSummary = reticulumChannelSummariesById.get(channel.channelId);
    const unreadCount = Math.max(0, Number(channelSummary?.unreadCount) || 0);
    const replyCount = Math.max(0, Number(channelSummary?.replyCount) || 0);
    const mentionCount = Math.max(0, Number(channelSummary?.mentionCount) || 0);
    const hasUnreadMention =
      channelSummary?.hasUnreadMention === true || mentionCount > 0;
    return (
      <ReticulumSortableChannelButton
        key={channel.channelId}
        channel={channel}
        dropPosition={
          parseReticulumChannelDragId(reticulumDragTarget?.activeId) &&
          reticulumDragTarget?.overId ===
            reticulumChannelDragId(channel.channelId)
            ? reticulumDragTarget.position
            : undefined
        }
        hasUnreadMention={hasUnreadMention}
        isAdmin={isReticulumChannelAdmin}
        isMuted={isReticulumChannelMuted(channel.channelId)}
        mentionCount={mentionCount}
        onContextMenu={openReticulumChannelContextMenu}
        onSelect={selectReticulumChannelFromList}
        phone={isMobile}
        selected={selected}
        textScale={reticulumChatTextScale}
        unreadCount={unreadCount}
        replyCount={replyCount}
        hasDraft={draftChannelIds.has(channel.channelId)}
      />
    );
  };

  // A group can open in its draft's channel before the channel list is in:
  // its generated id ("ch-…") is not shown as its name meanwhile.
  const selectedReticulumChannelName =
    selectedReticulumChannel?.name ||
    (selectedReticulumChannelId.startsWith('ch-')
      ? ''
      : selectedReticulumChannelId);
  const selectedGroupDisplayName =
    selectedGroupName || t('reticulum:group_fallback_name');
  const reticulumMembersLabel = t('group:member_category.members', {
    postProcess: 'capitalizeFirstChar',
  });
  const reticulumMembersAriaLabel =
    membersNotificationCount > 0
      ? `${reticulumMembersLabel}, ${t(
          'group:subscription.pending_join_request',
          { count: membersNotificationCount }
        )}`
      : reticulumMembersLabel;
  const reticulumOnboardingAnchor = reticulumOnboardingChannelAnchor({
    defaultCategoryHidden: reticulumDefaultCategoryIsHidden,
    phone: isMobile,
    scale: reticulumChatTextScale,
  });
  const reticulumListPadding = reticulumChannelListPadding(isMobile);
  // The drawer's admin menus (long-press a channel or category): finger-sized
  // items on phones.
  const reticulumDrawerMenuSx = isMobile
    ? {
        '& .MuiMenuItem-root': { minHeight: 44 },
        '& .MuiMenuItem-root .MuiTypography-root': { fontSize: 15 },
        '& .MuiMenuItem-root .MuiListItemIcon-root': { minWidth: 36 },
        '& .MuiMenuItem-root .MuiSvgIcon-root': { fontSize: 22 },
      }
    : undefined;
  const selectedReticulumCategoryId = reticulumCategoriesForSelectedGroup.some(
    (category) => category.categoryId === selectedReticulumChannel?.categoryId
  )
    ? selectedReticulumChannel?.categoryId || ''
    : '';
  const handleReticulumChannelSidebarResizeStart = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = reticulumChannelSidebarWidth;
      reticulumChannelSidebarResizeCleanupRef.current?.();

      const onPointerMove = (moveEvent: PointerEvent) => {
        const nextWidth = Math.min(
          264,
          Math.max(220, startWidth + moveEvent.clientX - startX)
        );
        setReticulumChannelSidebarWidth(nextWidth);
      };
      const cleanup = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', cleanup);
        window.removeEventListener('pointercancel', cleanup);
        reticulumChannelSidebarResizeCleanupRef.current = null;
      };

      reticulumChannelSidebarResizeCleanupRef.current = cleanup;
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', cleanup, { once: true });
      window.addEventListener('pointercancel', cleanup, { once: true });
    },
    [reticulumChannelSidebarWidth]
  );

  useEffect(
    () => () => reticulumChannelSidebarResizeCleanupRef.current?.(),
    []
  );
  const newReticulumChannelNormalizedName = normalizeReticulumDisplayName(
    newReticulumChannelName
  );
  const isNewReticulumChannelNameValid = Boolean(
    newReticulumChannelNormalizedName
  );
  const isEditingReticulumSystemChannel = Boolean(
    editingReticulumChannel &&
    isReticulumSystemChannelId(editingReticulumChannel.channelId)
  );
  const handleReticulumChannelTypeKeyDown = (
    event: ReactKeyboardEvent<HTMLElement>,
    currentIndex: number,
    target: 'create' | 'settings' = 'create'
  ) => {
    const selectAccessMode =
      target === 'settings'
        ? setReticulumChannelAccessMode
        : setNewReticulumChannelAccessMode;
    const elementIdPrefix =
      target === 'settings'
        ? 'reticulum-channel-settings-type'
        : 'reticulum-channel-type';
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      selectAccessMode(reticulumChannelTypeOptions[currentIndex].value);
      return;
    }
    if (
      event.key !== 'ArrowLeft' &&
      event.key !== 'ArrowRight' &&
      event.key !== 'ArrowUp' &&
      event.key !== 'ArrowDown'
    ) {
      return;
    }
    event.preventDefault();
    const direction =
      event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
    const nextIndex =
      (currentIndex + direction + reticulumChannelTypeOptions.length) %
      reticulumChannelTypeOptions.length;
    selectAccessMode(reticulumChannelTypeOptions[nextIndex].value);
    requestAnimationFrame(() => {
      document.getElementById(`${elementIdPrefix}-${nextIndex}`)?.focus();
    });
  };
  // Phones need a comfortable touch target, so the header actions grow there.
  const reticulumHeaderActionSize = isMobile
    ? RETICULUM_PHONE_CHAT_HEADER.actionSize
    : 36;
  const reticulumHeaderIconSize = isMobile
    ? RETICULUM_PHONE_CHAT_HEADER.iconSize
    : 19;
  const reticulumHeaderActionSx = (active?: boolean, showLabel?: boolean) =>
    ({
      alignItems: 'center',
      borderRadius: '8px',
      backgroundColor: active ? RETICULUM_ACTIVE_BLUE : 'transparent',
      color: active ? theme.palette.common.white : theme.palette.text.secondary,
      display: 'inline-flex',
      flexShrink: 0,
      fontFamily: 'Inter',
      fontSize: 12,
      fontWeight: 600,
      gap: showLabel ? 0.6 : 0,
      height: reticulumHeaderActionSize,
      justifyContent: 'center',
      minWidth: showLabel ? 0 : reticulumHeaderActionSize,
      overflow: 'hidden',
      px: showLabel ? 1 : 0,
      textAlign: 'center',
      transition: 'background-color 140ms ease, color 140ms ease',
      width: showLabel ? 'auto' : reticulumHeaderActionSize,
      '& .MuiSvgIcon-root': { fontSize: reticulumHeaderIconSize },
      // Touch WebViews keep :hover on the last tapped button, which left a
      // grey fill on it after a tap; only real pointers get the hover fill.
      [HOVER_CAPABLE_MEDIA]: {
        '&:hover': {
          backgroundColor: active
            ? RETICULUM_ACTIVE_BLUE
            : theme.palette.action.hover,
          color: active
            ? theme.palette.common.white
            : theme.palette.text.primary,
        },
      },
    }) as const;
  const renderReticulumHeaderAction = ({
    active = false,
    label,
    icon,
    onClick,
    disabled = false,
    showLabel = false,
    tooltip = '',
    secondary = false,
    onDisabledTap,
  }: {
    active?: boolean;
    label: string;
    icon: ReactNode;
    onClick?: (event: ReactMouseEvent<HTMLElement>) => void;
    disabled?: boolean;
    showLabel?: boolean;
    tooltip?: string;
    /** Moved into the channel overflow menu on phones to keep the name legible. */
    secondary?: boolean;
    /** GO only: a tap on the greyed action (phones have no hover tooltip). */
    onDisabledTap?: () => void;
  }) => {
    if (typeof onClick !== 'function') return null;
    const button = (
      <Box
        component="span"
        // GO: a disabled action has no hover tooltip on a phone; a tap on it
        // says why (e.g. "finish your other call first"). Only actions that
        // pass onDisabledTap (the group call) do this.
        onClick={disabled && onDisabledTap ? onDisabledTap : undefined}
        sx={{
          display: secondary
            ? { xs: 'none', md: 'inline-flex' }
            : 'inline-flex',
        }}
      >
        <ButtonBase
          disabled={disabled}
          onClick={onClick}
          sx={{
            ...reticulumHeaderActionSx(active, showLabel),
            opacity: disabled ? 0.45 : 1,
          }}
        >
          {icon}
          {showLabel && (
            <Box
              component="span"
              sx={{
                fontSize: 12,
                fontWeight: 600,
                lineHeight: 1.2,
                whiteSpace: 'nowrap',
              }}
            >
              {label}
            </Box>
          )}
        </ButtonBase>
      </Box>
    );
    return (
      <Tooltip key={label} title={tooltip || label}>
        {button}
      </Tooltip>
    );
  };

  const reticulumHistoryChannelKey = `${selectedGroup || ''}:${
    selectedReticulumChannelId || DEFAULT_RETICULUM_CHANNEL_ID
  }:${reticulumVisibilityChange?.revision || 0}:${reticulumHistoryWindowRevision}`;
  const reticulumHistoryDisplayReady =
    !reticulumChatEnabled ||
    (reticulumInitialHistoryReady &&
      reticulumProcessedHistoryKey === reticulumHistoryChannelKey);
  const hasMountedReticulumChatListRef = useRef(false);
  if (!reticulumChatEnabled) {
    hasMountedReticulumChatListRef.current = false;
  } else if (reticulumHistoryDisplayReady) {
    hasMountedReticulumChatListRef.current = true;
  }
  const reticulumChatListMounted = hasMountedReticulumChatListRef.current;

  const reticulumComposerBusy =
    isSending || isCompressingReticulumGif || isCompressingReticulumImage;

  // Over the limit, a new text is sent as several messages (or cannot be, and
  // says why); an edit is never split. The lip and the line under the editor
  // both show this.
  const composerSplitError: MessageSplitError | null =
    messageSize > MAX_SIZE_MESSAGE
      ? onEditMessage
        ? 'edit'
        : messageSplit.error
      : null;
  const composerSplitParts = composerSplitError ? null : messageSplit.parts;
  const composerSizeLine =
    messageSize >= MESSAGE_SIZE_WARNING_FROM
      ? getComposerSizeLine({
          maximum: MAX_SIZE_MESSAGE,
          size: messageSize,
          splitError: composerSplitError,
          splitParts: composerSplitParts,
        })
      : null;

  // Desktop floats it over the composer's top edge. The phone composer clips
  // what sticks out of it, so there it sits in the page flow above the card.
  const messageSizeLimitLip = reticulumChatEnabled && (
    <MessageSizeLimitLip
      floating={!isMobile}
      maximum={MAX_SIZE_MESSAGE}
      shakeKey={messageSizeLimitShakeKey}
      size={messageSize}
      splitError={composerSplitError}
      splitParts={composerSplitParts}
    />
  );

  // The notice says it right above the card, so the card does not repeat it.
  const messageSizeInNotices =
    reticulumChatEnabled &&
    isMobile &&
    messageSize > MAX_SIZE_MESSAGE &&
    composerSplitParts !== 1;

  // On phones this cluster is handed to the editor instead of sitting beside
  // it, so the attach/format buttons can tuck underneath it once the message
  // grows and leave the typing area full width.
  const reticulumComposerHasContent =
    composerHasText ||
    pendingReticulumFiles.length > 0 ||
    chatImagesToSave.length > 0 ||
    Boolean(pendingLibraryGif) ||
    Boolean(onEditMessage);

  // The corner X: everything the composer holds goes, as when an edit is
  // abandoned — text and saved draft, attachments (and any file still being
  // read), the reply or edit it belonged to, and the expiry picked for it. The
  // keyboard stays as it was.
  const discardComposer = () => {
    // The message being sent is already on its way.
    if (isPreparingSend) return;
    if (editLoadTimerRef.current) {
      clearTimeout(editLoadTimerRef.current);
      editLoadTimerRef.current = null;
    }
    // Clearing the editor emits no update, so the typing signal would linger.
    stopReticulumTyping();
    reticulumGifConversionSequenceRef.current += 1;
    setIsCompressingReticulumGif(false);
    setReplyMessage(null);
    setOnEditMessage(null);
    setIsDeleteImage(false);
    setChatImagesToSave([]);
    setPendingLibraryGif(null);
    clearPendingReticulumFiles();
    setReticulumMessageExpiryDurationMs(
      preferredReticulumMessageExpiryDurationMs()
    );
    clearEditorContent({ focus: false });
    restoreComposerTyping(editorRef.current);
  };

  // Telegram-style corner cluster: expiry stays a quiet icon and the send
  // button only shows up once there is something to send, with a quiet X to
  // discard beside it. The X hops over send once the composer grows, so the
  // outer gutter stays one button wide.
  const renderReticulumMobileComposerActions = ({
    showExpiry,
  }: {
    stacked: boolean;
    squeezed: boolean;
    showExpiry: boolean;
  }) => (
    <>
      <Box
        className="compact-composer-expiry"
        sx={{
          alignItems: 'center',
          display: 'flex',
          flexShrink: 0,
          justifyContent: 'center',
          opacity: showExpiry ? 1 : 0,
          pointerEvents: showExpiry ? 'auto' : 'none',
        }}
      >
        <ReticulumMessageExpiryButton
          channelExpiryDurationMs={selectedReticulumChannelExpiryDurationMs}
          corner
          disabled={Boolean(onEditMessage) || !canWriteSelectedReticulumChannel}
          disabledReason={
            onEditMessage
              ? t('group:chat_group.expiry_locked_editing')
              : t('group:chat_group.write_not_allowed')
          }
          keepFocus={() => {
            restoreComposerTyping(editorRef.current);
          }}
          onChange={handleReticulumExpiryChange}
          value={reticulumMessageExpiryDurationMs}
        />
      </Box>
      <ComposerDiscardButton
        disabled={isPreparingSend}
        idle={!reticulumComposerHasContent}
        onDiscard={discardComposer}
      />
      {/* Kept mounted while the composer is empty so the rail CSS can fade it
          in and out; unmounting would make it pop. */}
      <CustomButton
        aria-label={t('core:action.send', {
          postProcess: 'capitalizeFirstChar',
        })}
        role="button"
        // Stays out of the tab order so focus never leaves the editor, but
        // says when a tap would do nothing, as the DM send button does.
        aria-disabled={
          reticulumComposerBusy ||
          !canWriteSelectedReticulumChannel ||
          undefined
        }
        className="compact-composer-send"
        data-idle={reticulumComposerHasContent ? undefined : ''}
        onClick={() => {
          if (!reticulumComposerHasContent) return;
          if (reticulumComposerBusy || !canWriteSelectedReticulumChannel)
            return;
          sendMessage();
        }}
        sx={{
          alignItems: 'center',
          backgroundColor:
            reticulumComposerBusy || !canWriteSelectedReticulumChannel
              ? theme.palette.action.disabledBackground
              : RETICULUM_ACTIVE_BLUE,
          border: 'none',
          borderRadius: '50%',
          color: theme.palette.common.white,
          cursor:
            reticulumComposerBusy || !canWriteSelectedReticulumChannel
              ? 'default'
              : 'pointer',
          display: 'inline-flex',
          flexShrink: 0,
          height: `${COMPOSER_SEND_BUTTON_PX}px`,
          justifyContent: 'center',
          minHeight: `${COMPOSER_SEND_BUTTON_PX}px`,
          minWidth: `${COMPOSER_SEND_BUTTON_PX}px`,
          padding: 0,
          pointerEvents: 'auto',
          width: `${COMPOSER_SEND_BUTTON_PX}px`,
          '&:hover':
            reticulumComposerBusy || !canWriteSelectedReticulumChannel
              ? {}
              : { backgroundColor: '#1e40af' },
          '& .MuiSvgIcon-root': { color: theme.palette.common.white },
        }}
      >
        {reticulumComposerBusy ? (
          <CircularProgress
            size={COMPOSER_SEND_ICON_PX - 2}
            sx={{ color: theme.palette.common.white }}
          />
        ) : (
          <SendIcon sx={{ fontSize: `${COMPOSER_SEND_ICON_PX}px` }} />
        )}
      </CustomButton>
    </>
  );

  return (
    <div
      ref={chatRootRef}
      className={
        reticulumChatEnabled
          ? reticulumChatTextScaleClassName(reticulumChatTextScale)
          : undefined
      }
      style={{
        display: 'flex',
        flex: hide ? undefined : 1,
        flexDirection: 'column',
        height: hide ? undefined : '100%',
        left: hide && '-100000px',
        minHeight: hide ? undefined : 0,
        opacity: hide ? 0 : 1,
        padding: reticulumChatEnabled ? 0 : '10px',
        position: hide ? 'absolute' : 'relative',
        width: '100%',
      }}
    >
      {reticulumChatEnabled && (
        <GlobalStyles
          styles={{
            '.MuiTooltip-tooltip': {
              backgroundColor: `color-mix(in srgb, ${theme.palette.background.surface} 70%, #000) !important`,
              border: `1px solid ${alpha(theme.palette.divider, 0.86)} !important`,
              borderRadius: '6px',
              boxShadow: '0 8px 18px rgba(0, 0, 0, 0.28)',
              color: theme.palette.text.primary,
              fontSize: 12,
              fontWeight: 600,
              padding: '6px 8px',
            },
            '.MuiTooltip-arrow': {
              color: `color-mix(in srgb, ${theme.palette.background.surface} 70%, #000) !important`,
            },
          }}
        />
      )}
      <Box
        sx={{
          display: 'flex',
          flex: 1,
          minHeight: 0,
          width: '100%',
        }}
      >
        {reticulumChatEnabled && (
          <Box
            data-tour="hub-channel-list"
            // Its own swipe closes it: no swiping out of the chat from here.
            {...(isMobile && reticulumChannelSidebarOpen
              ? { [SECTION_SWIPE_IGNORE_ATTR]: '' }
              : {})}
            onContextMenu={openReticulumChannelAreaContextMenu}
            onTouchStart={
              isMobile && reticulumChannelSidebarOpen
                ? beginChannelPanelSwipe
                : undefined
            }
            onTouchMove={
              isMobile && reticulumChannelSidebarOpen
                ? trackChannelPanelSwipe
                : undefined
            }
            onTouchEnd={isMobile ? endChannelPanelSwipe : undefined}
            sx={{
              backgroundColor: theme.palette.background.surface,
              borderRight: `1px solid ${theme.palette.divider}`,
              flexShrink: 0,
              height: '100%',
              boxShadow: {
                xs: reticulumChannelSidebarOpen
                  ? `0 0 30px ${alpha(theme.palette.common.black, 0.5)}`
                  : 'none',
                md: 'none',
              },
              left: 0,
              overflowY: 'auto',
              p: 0,
              position: { xs: 'absolute', md: 'relative' },
              scrollbarWidth: 'none',
              top: 0,
              transform: {
                xs: reticulumChannelSidebarOpen
                  ? 'translateX(0)'
                  : 'translateX(-100%)',
                md: 'none',
              },
              transition: {
                xs: 'transform 240ms cubic-bezier(0.2, 0, 0, 1), box-shadow 240ms ease',
                md: 'none',
              },
              width: {
                xs: RETICULUM_CHANNEL_DRAWER_PHONE_WIDTH_PX,
                md: reticulumChannelSidebarWidth,
              },
              minWidth: { xs: 264, md: 220 },
              maxWidth: {
                xs: RETICULUM_CHANNEL_DRAWER_PHONE_MAX_WIDTH,
                md: 264,
              },
              zIndex: { xs: 9, md: 'auto' },
              '&::-webkit-scrollbar': {
                display: 'none',
              },
            }}
          >
            <Box
              aria-hidden
              data-tour="hub-onboarding-channel"
              sx={{
                height: reticulumOnboardingAnchor.height,
                left: reticulumOnboardingAnchor.inset,
                pointerEvents: 'none',
                position: 'absolute',
                right: reticulumOnboardingAnchor.inset,
                top: reticulumOnboardingAnchor.top,
              }}
            />
            <Box
              aria-label={t('group:chat_group.resize_channel_list')}
              onPointerDown={handleReticulumChannelSidebarResizeStart}
              role="separator"
              sx={{
                bottom: 0,
                cursor: 'col-resize',
                display: { xs: 'none', md: 'block' },
                position: 'absolute',
                right: -4,
                top: 0,
                touchAction: 'none',
                width: 8,
                zIndex: 12,
                '&::after': {
                  backgroundColor: 'primary.main',
                  bottom: 0,
                  content: '""',
                  left: 3,
                  opacity: 0,
                  position: 'absolute',
                  top: 0,
                  transition: 'opacity 120ms ease',
                  width: 1,
                },
                '&:hover::after': { opacity: 0.45 },
              }}
            />
            <Box
              sx={{
                alignItems: 'center',
                borderBottom: `1px solid ${alpha(theme.palette.divider, 0.72)}`,
                display: 'flex',
                gap: 1,
                justifyContent: 'space-between',
                minHeight: RETICULUM_CHANNEL_LIST_HEADER_PX,
                px: '10px',
                py: 0,
              }}
            >
              <ContextMenu
                getUserSettings={() => Promise.resolve()}
                groupId={selectedGroup}
                myAddress={myAddress}
                openOnClick
                reticulumGroup={{
                  groupId: selectedGroup,
                  groupName: selectedGroupName,
                  isOwner: isGroupOwner,
                }}
                onChangeAvatar={
                  isGroupOwner || canChangeAdminGroupAvatar
                    ? () => setIsGroupAvatarDialogOpen(true)
                    : undefined
                }
                onCreateCategory={
                  isReticulumChannelAdmin
                    ? openCreateReticulumCategoryDialog
                    : undefined
                }
                onCreateChannel={
                  isReticulumChannelAdmin
                    ? () => openCreateReticulumChannelDialog()
                    : undefined
                }
                onOpenHiddenUsers={() => {
                  setReticulumHiddenUsersError('');
                  setIsReticulumHiddenUsersDialogOpen(true);
                }}
                showGroupInfo={false}
                showStandardActions={false}
              >
                <Tooltip
                  disableFocusListener={!isGroupNameTruncated}
                  disableHoverListener={!isGroupNameTruncated}
                  disableTouchListener={!isGroupNameTruncated}
                  title={selectedGroupDisplayName}
                >
                  <Box
                    sx={{
                      alignItems: 'center',
                      color: 'text.primary',
                      cursor: 'pointer',
                      display: 'flex',
                      gap: 0.5,
                      minWidth: 0,
                      // The group menu (new channel, hidden members...) is a
                      // full-height tap target in the phone drawer.
                      minHeight: isMobile ? 44 : undefined,
                      px: 0.25,
                    }}
                  >
                    <Avatar
                      alt={selectedGroupDisplayName}
                      src={selectedGroupAvatarSrc}
                      sx={{
                        bgcolor: alpha(theme.palette.text.primary, 0.08),
                        color: theme.palette.text.primary,
                        flexShrink: 0,
                        fontSize: isMobile ? 13 : 12,
                        fontWeight: 700,
                        height: isMobile ? 30 : 26,
                        mr: 0.25,
                        width: isMobile ? 30 : 26,
                      }}
                    >
                      {selectedGroupDisplayName.charAt(0).toUpperCase()}
                    </Avatar>
                    {isPrivate && (
                      // "Private group": whether its messages are encrypted
                      // is what "End-to-end encrypted" under the name says.
                      <PrivateGroupLock
                        reticulumChat={Boolean(reticulumChatEnabled)}
                      >
                        <LockRoundedIcon
                          aria-hidden
                          sx={{
                            color: 'text.secondary',
                            flexShrink: 0,
                            fontSize: isMobile ? 17 : 15,
                            transition: 'color 140ms ease',
                            '&:hover': { color: 'text.primary' },
                          }}
                        />
                      </PrivateGroupLock>
                    )}
                    {reticulumChatEnabled && isPrivate === false && (
                      <Tooltip title={t('group:chat_group.open_group')}>
                        <PublicRoundedIcon
                          sx={{
                            color: 'text.secondary',
                            flexShrink: 0,
                            fontSize: isMobile ? 17 : 15,
                            transition: 'color 140ms ease',
                            '&:hover': { color: 'text.primary' },
                          }}
                        />
                      </Tooltip>
                    )}
                    {/* The name, with "End-to-end encrypted" under it inside
                        the bar's own height. */}
                    <Box
                      sx={{
                        display: 'flex',
                        flex: 1,
                        flexDirection: 'column',
                        minWidth: 0,
                      }}
                    >
                      <Typography
                        ref={groupNameLabelRef}
                        sx={{
                          color: 'inherit',
                          fontFamily: 'Inter, sans-serif',
                          fontSize: 15,
                          fontWeight: 650,
                          minWidth: 0,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          WebkitFontSmoothing: 'antialiased',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {selectedGroupDisplayName}
                      </Typography>
                      {reticulumGroupShowsEncrypted && (
                        <E2eEncryptedLabel
                          conversation="group"
                          sx={{ mt: '1px' }}
                          variant="line"
                        />
                      )}
                    </Box>
                    <ExpandMoreRoundedIcon
                      sx={{
                        color: 'text.secondary',
                        flexShrink: 0,
                        fontSize: isMobile ? 20 : 17,
                      }}
                    />
                  </Box>
                </Tooltip>
              </ContextMenu>
            </Box>
            {isReticulumChannelMetadataVisible && (
              <DndContext
                collisionDetection={closestCenter}
                onDragCancel={() => finishReticulumChannelDrag()}
                onDragEnd={(event) => {
                  // A finger held a little long on a row: still a tap.
                  if (finishReticulumChannelDrag(event)) return;
                  if (parseReticulumCategoryDragId(event.active.id)) {
                    void handleReticulumCategoryDragEnd(event);
                    return;
                  }
                  void handleReticulumChannelDragEnd(event);
                }}
                onDragMove={trackReticulumChannelDrag}
                onDragOver={handleReticulumDragOver}
                onDragStart={reticulumChannelDrag.begin}
                sensors={reticulumChannelDndSensors}
              >
                <SortableContext
                  items={reticulumChannelDragItems}
                  strategy={verticalListSortingStrategy}
                >
                  <Box sx={{ px: `${reticulumListPadding.outer}px` }}>
                    {!reticulumDefaultCategoryIsHidden && (
                      <ReticulumCategoryHeader
                        draggable={false}
                        isAdmin={isReticulumChannelAdmin}
                        isCollapsed={collapsedReticulumCategoryIds.has('')}
                        name={reticulumDefaultCategoryName}
                        onContextMenu={openReticulumDefaultCategoryContextMenu}
                        onCreateChannel={
                          openCreateReticulumDefaultChannelDialog
                        }
                        onToggle={toggleReticulumDefaultCategoryFromList}
                        phone={isMobile}
                      />
                    )}
                    <ReticulumCategoryDropZone
                      disabled={!isReticulumChannelAdmin}
                      dropPosition={
                        parseReticulumChannelDragId(
                          reticulumDragTarget?.activeId
                        ) &&
                        reticulumDragTarget?.overId ===
                          reticulumCategoryDropId('')
                          ? reticulumDragTarget.position
                          : undefined
                      }
                      id={reticulumCategoryDropId('')}
                    >
                      {(reticulumDefaultCategoryIsHidden ||
                        !collapsedReticulumCategoryIds.has('')) && (
                        <Box
                          sx={{
                            pb: 0,
                            pt: `${
                              reticulumDefaultCategoryIsHidden
                                ? RETICULUM_HIDDEN_CATEGORY_CONTENT_GAP_PX
                                : RETICULUM_CATEGORY_CONTENT_GAP_PX
                            }px`,
                            px: `${reticulumListPadding.inner}px`,
                          }}
                        >
                          {visibleReticulumChannels(
                            reticulumDefaultCategoryChannels
                          ).map(renderReticulumChannelButton)}
                        </Box>
                      )}
                    </ReticulumCategoryDropZone>
                    <SortableContext
                      items={reticulumCategoryDragItems}
                      strategy={verticalListSortingStrategy}
                    >
                      {reticulumCategoriesForSelectedGroup.map((category) => {
                        const channels =
                          reticulumChannelsByCategory.get(
                            category.categoryId
                          ) ?? [];
                        return (
                          <ReticulumSortableCategory
                            category={category}
                            channelDropPosition={
                              parseReticulumChannelDragId(
                                reticulumDragTarget?.activeId
                              ) &&
                              reticulumDragTarget?.overId ===
                                reticulumCategoryDropId(category.categoryId)
                                ? reticulumDragTarget.position
                                : undefined
                            }
                            dropPosition={
                              parseReticulumCategoryDragId(
                                reticulumDragTarget?.activeId
                              ) &&
                              (reticulumDragTarget?.overId ===
                                reticulumCategoryDragId(category.categoryId) ||
                                reticulumDragTarget?.overId ===
                                  reticulumCategoryDropId(category.categoryId))
                                ? reticulumDragTarget.position
                                : undefined
                            }
                            isAdmin={isReticulumChannelAdmin}
                            isCollapsed={collapsedReticulumCategoryIds.has(
                              category.categoryId
                            )}
                            key={category.categoryId}
                            onContextMenu={openReticulumCategoryContextMenu}
                            onCreateChannel={openCreateReticulumChannelDialog}
                            onToggleCollapsed={toggleReticulumCategoryFromList}
                            phone={isMobile}
                          >
                            {visibleReticulumChannels(channels).map(
                              renderReticulumChannelButton
                            )}
                          </ReticulumSortableCategory>
                        );
                      })}
                    </SortableContext>
                  </Box>
                </SortableContext>
              </DndContext>
            )}
            <CustomStyledMenu
              reticulumMenu
              disableAutoFocus
              disableAutoFocusItem
              disableEnforceFocus
              disableRestoreFocus
              open={Boolean(reticulumChannelAreaMenuPosition)}
              sx={reticulumDrawerMenuSx}
              onClose={closeReticulumChannelAreaContextMenu}
              anchorReference="anchorPosition"
              anchorPosition={
                reticulumChannelAreaMenuPosition
                  ? {
                      left: reticulumChannelAreaMenuPosition.mouseX,
                      top: reticulumChannelAreaMenuPosition.mouseY,
                    }
                  : undefined
              }
              slotProps={{
                paper: { sx: { minWidth: '180px !important' } },
              }}
            >
              <MenuItem
                onClick={() => {
                  closeReticulumChannelAreaContextMenu();
                  openCreateReticulumChannelDialog();
                }}
              >
                <ListItemIcon sx={{ minWidth: '32px' }}>
                  <ForumRoundedIcon fontSize="small" />
                </ListItemIcon>
                <Typography variant="inherit" sx={{ fontSize: '14px' }}>
                  {t('group:chat_group.create_channel')}
                </Typography>
              </MenuItem>
              <MenuItem
                onClick={() => {
                  closeReticulumChannelAreaContextMenu();
                  openCreateReticulumCategoryDialog();
                }}
              >
                <ListItemIcon sx={{ minWidth: '32px' }}>
                  <FolderRoundedIcon fontSize="small" />
                </ListItemIcon>
                <Typography variant="inherit" sx={{ fontSize: '14px' }}>
                  {t('group:chat_group.create_category_menu')}
                </Typography>
              </MenuItem>
            </CustomStyledMenu>
            <CustomStyledMenu
              reticulumMenu
              disableAutoFocus
              disableAutoFocusItem
              disableEnforceFocus
              disableRestoreFocus
              open={Boolean(reticulumCategoryMenuPosition)}
              sx={reticulumDrawerMenuSx}
              onClose={closeReticulumCategoryContextMenu}
              anchorReference="anchorPosition"
              anchorPosition={
                reticulumCategoryMenuPosition
                  ? {
                      left: reticulumCategoryMenuPosition.mouseX,
                      top: reticulumCategoryMenuPosition.mouseY,
                    }
                  : undefined
              }
              slotProps={{
                paper: {
                  sx: {
                    minWidth: '180px !important',
                  },
                },
              }}
            >
              <MenuItem
                disabled={!sectionMenuHasUnread}
                onClick={() => {
                  if (sectionMenuChannelIds.length > 0) {
                    executeEvent('markSectionRead', {
                      groupId: Number(selectedGroup),
                      channelIds: sectionMenuChannelIds,
                    });
                  }
                  closeReticulumCategoryContextMenu();
                }}
              >
                <ListItemIcon sx={{ minWidth: '32px' }}>
                  <MailOutlineIcon fontSize="small" />
                </ListItemIcon>
                <Typography variant="inherit" sx={{ fontSize: '14px' }}>
                  {t('group:context_menu.mark_as_read')}
                </Typography>
              </MenuItem>
              {reticulumCategoryMenuCategory && (
                <NotificationSettingsSubmenu
                  scope={{
                    groupId: Number(selectedGroup),
                    sectionId: reticulumCategoryMenuCategory.categoryId,
                  }}
                  channelIds={sectionMenuChannelIds}
                />
              )}
              {reticulumCategoryMenuCategory && (
                <MuteSubmenu
                  scope={{
                    groupId: Number(selectedGroup),
                    sectionId: reticulumCategoryMenuCategory.categoryId,
                  }}
                  scopeType="Section"
                  channelIds={sectionMenuChannelIds}
                  onDone={closeReticulumCategoryContextMenu}
                />
              )}
              {isReticulumChannelAdmin && (
                <MenuItem
                  onClick={() => {
                    if (reticulumCategoryMenuCategory) {
                      openRenameReticulumCategoryDialog(
                        reticulumCategoryMenuCategory
                      );
                    }
                    closeReticulumCategoryContextMenu();
                  }}
                >
                  <ListItemIcon sx={{ minWidth: '32px' }}>
                    <SettingsOutlinedIcon fontSize="small" />
                  </ListItemIcon>
                  <Typography variant="inherit" sx={{ fontSize: '14px' }}>
                    {t('group:chat_group.category_settings_menu')}
                  </Typography>
                </MenuItem>
              )}
              {isReticulumChannelAdmin && (
                <Divider sx={{ borderColor: 'divider', my: 0.5 }} />
              )}
              {isReticulumChannelAdmin && (
                <Tooltip
                  arrow
                  placement="right"
                  title={
                    reticulumCategoryMenuCategory?.categoryId ===
                      DEFAULT_RETICULUM_CATEGORY_METADATA_ID &&
                    reticulumDefaultCategoryHasProtectedChannels
                      ? t('group:chat_group.default_channels_in_category')
                      : ''
                  }
                >
                  <Box component="span" sx={{ display: 'block' }}>
                    <MenuItem
                      disabled={
                        reticulumCategoryMenuCategory?.categoryId ===
                          DEFAULT_RETICULUM_CATEGORY_METADATA_ID &&
                        reticulumDefaultCategoryHasProtectedChannels
                      }
                      onClick={() => {
                        if (reticulumCategoryMenuCategory) {
                          openReticulumCategoryDeleteConfirmation(
                            reticulumCategoryMenuCategory
                          );
                        }
                        closeReticulumCategoryContextMenu();
                      }}
                      sx={{ color: 'error.main' }}
                    >
                      <ListItemIcon sx={{ color: 'inherit', minWidth: '32px' }}>
                        <DeleteOutlineRoundedIcon fontSize="small" />
                      </ListItemIcon>
                      <Typography variant="inherit" sx={{ fontSize: '14px' }}>
                        {t('group:chat_group.remove_category_menu')}
                      </Typography>
                    </MenuItem>
                  </Box>
                </Tooltip>
              )}
            </CustomStyledMenu>
            <CustomStyledMenu
              reticulumMenu
              disableAutoFocus
              disableAutoFocusItem
              disableEnforceFocus
              disableRestoreFocus
              open={Boolean(reticulumChannelMenuPosition)}
              sx={reticulumDrawerMenuSx}
              onClose={closeReticulumChannelContextMenu}
              anchorReference="anchorPosition"
              anchorPosition={
                reticulumChannelMenuPosition
                  ? {
                      left: reticulumChannelMenuPosition.mouseX,
                      top: reticulumChannelMenuPosition.mouseY,
                    }
                  : undefined
              }
              slotProps={{
                paper: {
                  sx: {
                    minWidth: '180px !important',
                  },
                },
              }}
            >
              <MenuItem
                disabled={!channelMenuHasUnread}
                onClick={() => {
                  if (reticulumChannelMenuChannel) {
                    executeEvent('markChannelRead', {
                      groupId: Number(selectedGroup),
                      channelId: reticulumChannelMenuChannel.channelId,
                    });
                  }
                  closeReticulumChannelContextMenu();
                }}
              >
                <ListItemIcon sx={{ minWidth: '32px' }}>
                  <MailOutlineIcon fontSize="small" />
                </ListItemIcon>
                <Typography variant="inherit" sx={{ fontSize: '14px' }}>
                  {t('group:context_menu.mark_as_read')}
                </Typography>
              </MenuItem>
              {reticulumChannelMenuChannel && (
                <NotificationSettingsSubmenu
                  scope={{
                    groupId: Number(selectedGroup),
                    sectionId: reticulumChannelMenuChannel.categoryId,
                    channelId: reticulumChannelMenuChannel.channelId,
                  }}
                />
              )}
              {reticulumChannelMenuChannel && (
                <MuteSubmenu
                  scope={{
                    groupId: Number(selectedGroup),
                    sectionId: reticulumChannelMenuChannel.categoryId,
                    channelId: reticulumChannelMenuChannel.channelId,
                  }}
                  scopeType="Channel"
                  onDone={closeReticulumChannelContextMenu}
                />
              )}
              {isReticulumChannelAdmin && (
                <MenuItem
                  onClick={() => {
                    if (reticulumChannelMenuChannel) {
                      openReticulumChannelSettings(reticulumChannelMenuChannel);
                    }
                    closeReticulumChannelContextMenu();
                  }}
                >
                  <ListItemIcon sx={{ minWidth: '32px' }}>
                    <SettingsOutlinedIcon fontSize="small" />
                  </ListItemIcon>
                  <Typography variant="inherit" sx={{ fontSize: '14px' }}>
                    {t('group:chat_group.channel_settings_menu')}
                  </Typography>
                </MenuItem>
              )}
              {isReticulumChannelAdmin &&
                reticulumChannelMenuChannel &&
                !isReticulumSystemChannelId(
                  reticulumChannelMenuChannel.channelId
                ) && (
                  <>
                    <Divider
                      sx={{ borderColor: 'rgba(255, 255, 255, 0.08)', my: 0.5 }}
                    />
                    <MenuItem
                      onClick={() => {
                        openReticulumChannelDeleteConfirmation(
                          reticulumChannelMenuChannel
                        );
                        closeReticulumChannelContextMenu();
                      }}
                      sx={{ color: 'error.main' }}
                    >
                      <ListItemIcon sx={{ color: 'inherit', minWidth: '32px' }}>
                        <DeleteOutlineRoundedIcon fontSize="small" />
                      </ListItemIcon>
                      <Typography variant="inherit" sx={{ fontSize: '14px' }}>
                        {t('group:chat_group.remove_channel_menu')}
                      </Typography>
                    </MenuItem>
                  </>
                )}
            </CustomStyledMenu>
          </Box>
        )}

        {reticulumChatEnabled && reticulumChannelSidebarOpen && (
          <Box
            onClick={() => setReticulumChannelSidebarOpen(false)}
            onTouchStart={beginChannelPanelSwipe}
            onTouchMove={trackChannelPanelSwipe}
            onTouchEnd={endChannelPanelSwipe}
            sx={{
              animation: 'reticulumChannelScrimIn 200ms ease both',
              backgroundColor: alpha(theme.palette.common.black, 0.45),
              bottom: 0,
              display: { xs: 'block', md: 'none' },
              left: 0,
              position: 'absolute',
              right: 0,
              top: 0,
              // Capture horizontal dismiss swipes that start on the dimmed chat
              // (to the right of the panel), not only on the panel itself.
              touchAction: 'none',
              zIndex: 8,
              '@keyframes reticulumChannelScrimIn': {
                from: { opacity: 0 },
                to: { opacity: 1 },
              },
            }}
          />
        )}

        <Box
          sx={{
            display: 'flex',
            flex: 1,
            flexDirection: 'column',
            minHeight: 0,
            minWidth: 0,
          }}
        >
          {reticulumChatEnabled && (
            <Box
              sx={{
                alignItems: 'center',
                borderBottom: `1px solid ${theme.palette.divider}`,
                display: 'flex',
                flexWrap: 'nowrap',
                flexShrink: 0,
                gap: 0.75,
                minHeight: 50,
                overflow: 'hidden',
                px: 1.5,
              }}
            >
              {typeof onMobileBack === 'function' && (
                <Tooltip title={t('group:chat_group.back_to_groups')}>
                  <IconButton
                    aria-label={t('group:chat_group.back_to_groups')}
                    onClick={onMobileBack}
                    size="small"
                    sx={{
                      color: 'text.secondary',
                      display: { xs: 'inline-flex', md: 'none' },
                      flexShrink: 0,
                      // Same size as the header actions on the right; it
                      // reaches into the header padding to leave the channel
                      // name its width.
                      height: reticulumHeaderActionSize,
                      ml: `-${RETICULUM_PHONE_CHAT_HEADER.backBleed}px`,
                      width: reticulumHeaderActionSize,
                    }}
                  >
                    <ArrowBackRoundedIcon
                      sx={{ fontSize: reticulumHeaderIconSize }}
                    />
                  </IconButton>
                </Tooltip>
              )}
              {/* Phones lead with the group identity and put the active
                  channel underneath; the whole block opens the channel list. */}
              <ReticulumPhoneChannelOpener
                adminsOnly={isAdminsOnlyChannel(selectedReticulumChannel)}
                avatarSrc={selectedGroupAvatarSrc}
                channelName={selectedReticulumChannelName}
                encrypted={reticulumGroupShowsEncrypted}
                groupName={selectedGroupDisplayName}
                onToggle={toggleReticulumChannelSidebar}
                open={reticulumChannelSidebarOpen}
                otherChannelsUnread={reticulumOtherChannelsUnread}
              />
              <Box
                sx={{
                  alignItems: 'center',
                  display: { xs: 'none', md: 'flex' },
                  flex: 1,
                  gap: 0.75,
                  fontSize: 17,
                  fontWeight: 700,
                  minWidth: 0,
                  overflow: 'hidden',
                }}
              >
                <Box
                  component="span"
                  sx={{
                    minWidth: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {selectedReticulumChannelName}
                </Box>
                {isAdminsOnlyChannel(selectedReticulumChannel) && (
                  <AdminsOnlyBadge variant="chip" />
                )}
                {selectedReticulumChannel?.description && (
                  <Box
                    component="span"
                    sx={{
                      color: theme.palette.text.secondary,
                      display: { xs: 'none', lg: 'inline' },
                      fontSize: 13,
                      fontWeight: 400,
                      minWidth: 0,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {selectedReticulumChannel.description}
                  </Box>
                )}
              </Box>
              <Box
                sx={{
                  alignItems: 'center',
                  display: 'flex',
                  flexShrink: 0,
                  // Phones: the 44px buttons sit edge to edge and reach into
                  // the header padding, so the channel name keeps its width.
                  gap: {
                    xs: `${RETICULUM_PHONE_CHAT_HEADER.actionsGap}px`,
                    md: 0.25,
                  },
                  minWidth: 0,
                  ml: 'auto',
                  mr: {
                    xs: `-${RETICULUM_PHONE_CHAT_HEADER.actionsBleed}px`,
                    md: 0,
                  },
                  overflowX: 'auto',
                }}
              >
                {typeof onQortalLandClick === 'function' && (
                  <Box
                    component="span"
                    data-tour="hub-group-qortal-land"
                    sx={{ display: { xs: 'none', md: 'inline-flex' } }}
                  >
                    <ReticulumModePill
                      target="qortal_land"
                      onClick={onQortalLandClick}
                    />
                  </Box>
                )}
                <Box
                  aria-hidden
                  sx={{
                    backgroundColor: theme.palette.divider,
                    display: { xs: 'none', md: 'block' },
                    flexShrink: 0,
                    height: 22,
                    mx: 0.5,
                    width: '1px',
                  }}
                />
                {renderReticulumHeaderAction({
                  label: groupCallJoining
                    ? t('core:group_call_joining', {
                        postProcess: 'capitalizeFirstChar',
                      })
                    : groupCallInCall
                      ? t('group:chat_group.leave_call')
                      : t('group:chat_group.group_call'),
                  icon: groupCallJoining ? (
                    <CircularProgress size={17} sx={{ color: 'inherit' }} />
                  ) : groupCallInCall ? (
                    <CallEndRoundedIcon sx={{ fontSize: 19 }} />
                  ) : (
                    <CallIcon sx={{ fontSize: 19 }} />
                  ),
                  onClick: onGroupCallClick,
                  disabled: groupCallDisabled || groupCallJoining,
                  tooltip: groupCallTooltip || t('group:chat_group.group_call'),
                  // GO: joining brings the call screen back; blocked by
                  // another call says so.
                  onDisabledTap: isGoCallUi()
                    ? () => {
                        if (groupCallJoining && !groupCallDisabled) {
                          openGoCallScreen();
                          return;
                        }
                        showCallHint(
                          groupCallTooltip || t('group:chat_group.group_call')
                        );
                      }
                    : undefined,
                })}
                {renderReticulumHeaderAction({
                  active: reticulumCalendarOpen,
                  label: t('calendar.title', 'Group Calendar'),
                  icon: <CalendarMonthRoundedIcon sx={{ fontSize: 19 }} />,
                  onClick: () => {
                    setActiveReticulumCalendarTarget(null);
                    if (reticulumCalendarOpen) {
                      setReticulumCalendarOpen(false);
                    } else {
                      dismissReticulumOverlays('calendar');
                      setReticulumCalendarOpen(true);
                    }
                  },
                  secondary: true,
                })}
                {legacyThreadsEnabled && (
                  <>
                    {renderReticulumHeaderAction({
                      label: t('group:panel.threads'),
                      icon: <ForumRoundedIcon sx={{ fontSize: 19 }} />,
                      onClick: onThreadsClick,
                      secondary: true,
                    })}
                    {renderReticulumHeaderAction({
                      active: Boolean(reticulumAdminAnchorEl),
                      label: t('group:member_category.admins', {
                        postProcess: 'capitalizeFirstChar',
                      }),
                      icon: <SecurityRoundedIcon sx={{ fontSize: 19 }} />,
                      onClick: toggleReticulumAdminPopover,
                      secondary: true,
                    })}
                  </>
                )}
                {renderReticulumHeaderAction({
                  active: isOpenQManager === true,
                  label: 'Q-Manager',
                  icon: <FolderRoundedIcon sx={{ fontSize: 19 }} />,
                  onClick: toggleQManager,
                  secondary: true,
                })}
                <Tooltip
                  title={
                    membersPanelOpen
                      ? t('group:chat_group.hide_members')
                      : reticulumMembersLabel
                  }
                >
                  <Box
                    component="span"
                    sx={{
                      // Lives in the overflow menu on phones.
                      display: { xs: 'none', md: 'inline-flex' },
                      flexShrink: 0,
                      overflow: 'visible',
                      position: 'relative',
                    }}
                  >
                    <IconButton
                      aria-label={reticulumMembersAriaLabel}
                      onClick={onMembersClick}
                      size="small"
                      sx={{
                        backgroundColor: membersPanelOpen
                          ? RETICULUM_ACTIVE_BLUE
                          : 'transparent',
                        borderRadius: '8px',
                        color: membersPanelOpen
                          ? 'common.white'
                          : 'text.secondary',
                        flexShrink: 0,
                        height: 36,
                        width: 36,
                        '&:hover': {
                          backgroundColor: membersPanelOpen
                            ? RETICULUM_ACTIVE_BLUE
                            : theme.palette.action.hover,
                          color: membersPanelOpen
                            ? 'common.white'
                            : theme.palette.text.primary,
                        },
                      }}
                    >
                      <PeopleAltRoundedIcon sx={{ fontSize: 19 }} />
                    </IconButton>
                    {membersNotificationCount > 0 && (
                      <ReticulumUnreadCountBadge
                        count={membersNotificationCount}
                        outlineColor={theme.palette.background.surface}
                        size={13}
                        fontSize={8}
                        sx={{
                          position: 'absolute',
                          right: -4,
                          top: -4,
                          zIndex: 2,
                        }}
                      />
                    )}
                  </Box>
                </Tooltip>
                {renderReticulumHeaderAction({
                  active: reticulumSearchOpen,
                  label: t('group:chat_group.search_chat'),
                  icon: <SearchRoundedIcon sx={{ fontSize: 18 }} />,
                  onClick: () => toggleReticulumSearch(),
                })}
                <IconButton
                  aria-label={t('group:chat_group.more_group_actions')}
                  onClick={(event) =>
                    setReticulumMobileMenuAnchor(event.currentTarget)
                  }
                  size="small"
                  sx={{
                    color: 'text.secondary',
                    display: { xs: 'inline-flex', md: 'none' },
                    flexShrink: 0,
                    height: reticulumHeaderActionSize,
                    width: reticulumHeaderActionSize,
                  }}
                >
                  <MoreVertRoundedIcon
                    sx={{ fontSize: reticulumHeaderIconSize }}
                  />
                </IconButton>
              </Box>
              <Popover
                open={Boolean(reticulumMobileMenuAnchor)}
                anchorEl={reticulumMobileMenuAnchor}
                onClose={() => setReticulumMobileMenuAnchor(null)}
                anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
                transformOrigin={{ vertical: 'top', horizontal: 'right' }}
                slotProps={{
                  paper: {
                    sx: {
                      backgroundColor: theme.palette.background.surface,
                      backgroundImage: 'none',
                      border: `1px solid ${theme.palette.divider}`,
                      borderRadius: '12px',
                      boxShadow: `0 12px 28px ${alpha(
                        theme.palette.common.black,
                        0.28
                      )}`,
                      mt: 0.75,
                      p: 1,
                    },
                  },
                }}
              >
                {/*
                  Same square header actions as Qortal Land — not a text menu —
                  so Calendar / Files / Members match the land toolbar look.
                */}
                <Box
                  sx={{
                    display: 'grid',
                    gap: 0.75,
                    gridTemplateColumns: 'repeat(3, minmax(64px, 1fr))',
                    maxWidth: 240,
                  }}
                >
                  {[
                    {
                      key: 'members',
                      active: membersPanelOpen,
                      badge: membersNotificationCount,
                      icon: <PeopleAltRoundedIcon />,
                      label: membersPanelOpen
                        ? t('core:action.hide', {
                            postProcess: 'capitalizeFirstChar',
                          })
                        : reticulumMembersLabel,
                      onClick: () => onMembersClick?.(),
                      show: true,
                    },
                    {
                      key: 'calendar',
                      active: reticulumCalendarOpen,
                      icon: <CalendarMonthRoundedIcon />,
                      label: t('group:chat_group.calendar_short'),
                      onClick: () => {
                        setActiveReticulumCalendarTarget(null);
                        if (reticulumCalendarOpen) {
                          setReticulumCalendarOpen(false);
                        } else {
                          dismissReticulumOverlays('calendar');
                          setReticulumCalendarOpen(true);
                        }
                      },
                      show: true,
                    },
                    {
                      key: 'files',
                      active: isOpenQManager === true,
                      icon: <FolderRoundedIcon />,
                      label: t('group:panel.files', {
                        postProcess: 'capitalizeFirstChar',
                      }),
                      onClick: () => toggleQManager(),
                      show: true,
                    },
                    {
                      key: 'admins',
                      active: Boolean(reticulumAdminAnchorEl),
                      icon: <SecurityRoundedIcon />,
                      label: t('group:member_category.admins', {
                        postProcess: 'capitalizeFirstChar',
                      }),
                      onClick: () => {
                        const anchorRect =
                          reticulumMobileMenuAnchor?.getBoundingClientRect();
                        toggleReticulumAdminFromEvent({ anchorRect });
                      },
                      show: isReticulumChannelAdmin,
                    },
                    {
                      key: 'land',
                      icon: <PublicRoundedIcon />,
                      label: t('group:chat_group.land_short'),
                      onClick: () => onQortalLandClick?.(),
                      show: typeof onQortalLandClick === 'function',
                    },
                    {
                      key: 'threads',
                      icon: <ForumRoundedIcon />,
                      label: t('group:panel.threads'),
                      onClick: () => onThreadsClick?.(),
                      show:
                        legacyThreadsEnabled &&
                        typeof onThreadsClick === 'function',
                    },
                  ]
                    .filter((action) => action.show)
                    .map((action) => (
                      <ButtonBase
                        key={action.key}
                        aria-label={action.label}
                        onClick={() => {
                          setReticulumMobileMenuAnchor(null);
                          action.onClick();
                        }}
                        sx={{
                          alignItems: 'center',
                          borderRadius: '10px',
                          color: action.active
                            ? theme.palette.common.white
                            : theme.palette.text.secondary,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 0.45,
                          justifyContent: 'center',
                          minHeight: 64,
                          px: 0.5,
                          py: 0.75,
                          position: 'relative',
                          transition:
                            'background-color 140ms ease, color 140ms ease',
                          backgroundColor: action.active
                            ? RETICULUM_ACTIVE_BLUE
                            : 'transparent',
                          '&:hover': {
                            backgroundColor: action.active
                              ? RETICULUM_ACTIVE_BLUE
                              : theme.palette.action.hover,
                            color: action.active
                              ? theme.palette.common.white
                              : theme.palette.text.primary,
                          },
                          '& .MuiSvgIcon-root': {
                            fontSize: reticulumHeaderIconSize,
                          },
                        }}
                      >
                        {action.icon}
                        <Box
                          component="span"
                          sx={{
                            fontFamily: 'Inter, system-ui, sans-serif',
                            fontSize: 11,
                            fontWeight: 650,
                            lineHeight: 1.15,
                            textAlign: 'center',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {action.label}
                        </Box>
                        {!!action.badge && action.badge > 0 && (
                          <ReticulumUnreadCountBadge
                            count={action.badge}
                            outlineColor={theme.palette.background.surface}
                            size={14}
                            fontSize={8}
                            sx={{
                              position: 'absolute',
                              right: 6,
                              top: 4,
                            }}
                          />
                        )}
                      </ButtonBase>
                    ))}
                </Box>
              </Popover>
            </Box>
          )}
          <Box
            onDragEnter={handleReticulumAttachmentDragEnter}
            onDragLeave={handleReticulumAttachmentDragLeave}
            onDragOver={handleReticulumAttachmentDragOver}
            onDrop={handleReticulumAttachmentDrop}
            sx={{
              display: 'flex',
              flex: 1,
              flexDirection: 'column',
              mr:
                reticulumChatEnabled && membersPanelOpen && !isMobile
                  ? '280px'
                  : 0,
              minHeight: 0,
              minWidth: 0,
              overflow: 'hidden',
              position: 'relative',
              transition: 'margin-right 160ms ease',
            }}
          >
            <Box
              sx={{
                display: 'flex',
                flex: 1,
                flexDirection: 'column',
                minHeight: 0,
                position: 'relative',
                width: '100%',
              }}
            >
              {reticulumChatEnabled && !reticulumChatListMounted && (
                <Box
                  aria-hidden="true"
                  sx={{ flex: 1, minHeight: 0, width: '100%' }}
                />
              )}
              {!shouldSuppressLegacyGroupChat &&
                (!reticulumChatEnabled || reticulumChatListMounted) && (
                  <ChatList
                    key={
                      reticulumChatEnabled
                        ? 'reticulum-group-chat'
                        : 'legacy-group-chat'
                    }
                    chatId={
                      reticulumChatEnabled
                        ? `${selectedGroup}:${selectedReticulumChannelId}`
                        : selectedGroup
                    }
                    chatReferences={renderedChatReferences}
                    enableMentions
                    handleReaction={
                      canReactInSelectedReticulumChannel
                        ? handleReaction
                        : undefined
                    }
                    hasSecretKey={!!secretKey}
                    initialMessages={renderedMessages}
                    isPrivate={isPrivate}
                    members={members}
                    reticulumGroupAvatarOwnerName={selectedGroupAvatarOwnerName}
                    reticulumGroupDisplayName={selectedGroupName}
                    reticulumMentionUsers={reticulumMentionUsers}
                    reticulumChannelLinkAccess={reticulumChannelLinkAccess}
                    reticulumMemberJoinedByAddress={
                      reticulumMemberJoinedByAddress
                    }
                    reticulumMemberRolesByAddress={
                      reticulumMemberRolesByAddress
                    }
                    reticulumMemberRolesReady={
                      reticulumMemberRolesReadyForSelectedGroup
                    }
                    reticulumUnreadCount={
                      reticulumChatEnabled
                        ? Math.max(
                            0,
                            Number(
                              reticulumChannelSummariesById.get(
                                selectedReticulumChannelId
                              )?.unreadCount
                            ) || 0
                          )
                        : 0
                    }
                    onReticulumUnreadAcknowledged={
                      reticulumChatEnabled
                        ? acknowledgeReticulumUnreadMessages
                        : undefined
                    }
                    // Off screen (keep-alive) the open view is not being
                    // read, so ChatList must not acknowledge unread then.
                    reticulumViewActive={isActive && pageVisible}
                    reticulumCatchingUp={reticulumCatchingUp}
                    reticulumReadEntryToken={reticulumReadEntryToken}
                    reticulumDiscussionReplyCounts={
                      reticulumChatEnabled
                        ? reticulumDiscussionIndex.replyCounts
                        : undefined
                    }
                    onOpenReticulumDiscussion={
                      reticulumChatEnabled ? openReticulumDiscussion : undefined
                    }
                    myAddress={myAddress}
                    myName={myName}
                    hasOlderMessages={
                      reticulumChatEnabled
                        ? reticulumHasOlderMessages
                        : undefined
                    }
                    hasNewerMessages={
                      reticulumChatEnabled
                        ? reticulumHasNewerMessages
                        : undefined
                    }
                    isLoadingOlderMessages={
                      reticulumChatEnabled
                        ? reticulumLoadingOlderMessages
                        : undefined
                    }
                    isLoadingNewerMessages={
                      reticulumChatEnabled
                        ? reticulumLoadingNewerMessages
                        : undefined
                    }
                    onLoadOlder={
                      reticulumChatEnabled
                        ? loadOlderReticulumMessages
                        : undefined
                    }
                    onLoadNewer={
                      reticulumChatEnabled
                        ? loadNewerReticulumMessages
                        : undefined
                    }
                    onJumpToLatest={
                      reticulumChatEnabled
                        ? jumpToLatestReticulumMessages
                        : undefined
                    }
                    onDelete={onDelete}
                    onEdit={onEdit}
                    onReply={onReply}
                    onRemoveFailedMessage={removeFailedMessage}
                    onResendFailedMessage={resendFailedMessage}
                    openQManager={openQManager}
                    reticulumChatEnabled={reticulumChatEnabled}
                    reticulumInitialHistoryReady={reticulumHistoryDisplayReady}
                    reticulumNavigationPending={Boolean(
                      pendingReticulumSearchNavigation
                    )}
                    selectedGroup={selectedGroup}
                    secretKeyObject={secretKey}
                    tempChatReferences={tempChatReferences}
                    tempMessages={tempMessages}
                    scrollToMessageId={reticulumSearchScrollTarget?.messageId}
                    scrollToMessageNonce={reticulumSearchScrollTarget?.nonce}
                  />
                )}
            </Box>
            {reticulumChatEnabled && Boolean(reticulumTypingText) && (
              <Typography
                sx={{
                  color: theme.palette.text.secondary,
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
                {reticulumTypingText}
              </Typography>
            )}

            {!shouldSuppressLegacyGroupChat && showReadOnlyComposerNotice && (
              <Typography
                sx={{
                  color: theme.palette.text.secondary,
                  flexShrink: 0,
                  fontSize: qchatMetaTextSize(13),
                  lineHeight: 1.4,
                  pt: '10px',
                  px: 2,
                  // Above the floating tab buttons, like the composer.
                  paddingBottom: withTabBarSpace(
                    10,
                    `max(10px, ${COMPOSER_SAFE_BOTTOM})`
                  ),
                  textAlign: 'center',
                }}
              >
                {t('group:chat_group.admins_only_write')}
              </Typography>
            )}

            {/* The full-screen composer covers this and shows it itself. */}
            {isMobile &&
              messageSizeLimitLip &&
              !composerAttachmentSlot &&
              !showReadOnlyComposerNotice && (
                <ComposerNotices>{messageSizeLimitLip}</ComposerNotices>
              )}

            {!shouldSuppressLegacyGroupChat &&
              (reticulumChatEnabled || !!secretKey || isPrivate === false) && (
                <Box
                  sx={{
                    // Centre the send/expiry cluster on the input's midline so
                    // the whole composer row reads as one balanced control.
                    alignItems:
                      reticulumChatEnabled && isMobile
                        ? 'stretch'
                        : reticulumChatEnabled
                          ? 'center'
                          : 'flex-end',
                    backgroundColor:
                      reticulumChatEnabled && isMobile
                        ? 'transparent'
                        : reticulumChatEnabled
                          ? alpha(theme.palette.background.paper, 0.72)
                          : theme.palette.background.default,
                    // Phones get the rounded bubble instead (see below), so the
                    // band itself stays an invisible strip.
                    border:
                      reticulumChatEnabled && isMobile
                        ? 'none'
                        : `1px solid ${theme.palette.divider}`,
                    borderRadius: reticulumChatEnabled ? 0 : '8px',
                    borderLeft: reticulumChatEnabled ? 'none' : undefined,
                    borderRight: reticulumChatEnabled ? 'none' : undefined,
                    borderBottom: reticulumChatEnabled ? 'none' : undefined,
                    // See ChatDirect: the pinned "focused" composer is desktop
                    // only, otherwise it floats over the message list on phones.
                    bottom: isFocusedParent && !isMobile ? '0px' : 'unset',
                    boxSizing: 'border-box',
                    display: showReadOnlyComposerNotice ? 'none' : 'flex',
                    flexDirection: 'row',
                    flexShrink: 0,
                    gap: reticulumChatEnabled
                      ? isMobile
                        ? '6px'
                        : '8px'
                      : '12px',
                    minHeight: reticulumChatEnabled
                      ? isMobile
                        ? 0
                        : '58px'
                      : '150px',
                    overflow: reticulumChatEnabled
                      ? isMobile
                        ? 'hidden'
                        : 'visible'
                      : 'hidden',
                    // Attachments and the formatting tray stack above the
                    // typing area inside this card, and a flat cap spent on
                    // them left the text a sliver. It grows for them instead,
                    // up to half the screen, and the composer measures what is
                    // left for itself.
                    maxHeight:
                      reticulumChatEnabled && isMobile
                        ? 'min(50vh, 320px)'
                        : undefined,
                    padding: reticulumChatEnabled
                      ? isMobile
                        ? '6px 8px'
                        : '8px 12px'
                      : '16px 20px 20px',
                    // Above the floating tab buttons while they are shown.
                    paddingBottom:
                      reticulumChatEnabled && isMobile
                        ? withTabBarSpace(
                            6,
                            `max(6px, ${COMPOSER_SAFE_BOTTOM})`
                          )
                        : undefined,
                    position:
                      isFocusedParent && !isMobile ? 'fixed' : 'relative',
                    top: isFocusedParent && !isMobile ? '0px' : 'unset',
                    width: '100%',
                    zIndex: isFocusedParent && !isMobile ? 5 : 'unset',
                  }}
                >
                  {!isMobile && messageSizeLimitLip}
                  <Box
                    sx={{
                      display: 'flex',
                      flexDirection: 'column',
                      flex: 1,
                      justifyContent:
                        reticulumChatEnabled && isMobile
                          ? 'flex-start'
                          : reticulumChatEnabled
                            ? 'center'
                            : 'flex-end',
                      minHeight: 0,
                      minWidth: 0,
                      overflow: reticulumChatEnabled ? 'hidden' : 'auto',
                      // The composer reads as one rounded card on phones, with
                      // the reply strip and attachments living inside it.
                      ...(reticulumChatEnabled &&
                        isMobile && {
                          backgroundColor: alpha(
                            theme.palette.text.primary,
                            0.06
                          ),
                          border: `1px solid ${theme.palette.divider}`,
                          borderRadius: '22px',
                          gap: '2px',
                          overflow: 'hidden',
                          padding: '3px 5px',
                        }),
                    }}
                  >
                    {renderComposerAttachments(
                      <Box
                        sx={{
                          alignItems: 'flex-start',
                          display: 'flex',
                          flexWrap: 'wrap',
                          gap: '10px',
                          width: '100%',
                        }}
                      >
                        {!isDeleteImage &&
                          onEditMessage &&
                          messageHasImage(onEditMessage) &&
                          onEditMessage?.images?.map((_, index) => (
                            <ComposerAttachmentTile
                              key={index}
                              label={t('group:chat_group.delete_image')}
                              onRemove={() => setIsDeleteImage(true)}
                            >
                              <ImageIcon
                                color="primary"
                                sx={{
                                  borderRadius: '3px',
                                  height: '100%',
                                  width: '100%',
                                }}
                              />
                            </ComposerAttachmentTile>
                          ))}

                        {chatImagesToSave.map((imgBase64, index) => (
                          <ComposerAttachmentTile
                            key={index}
                            label={t('group:chat_group.remove_image')}
                            onRemove={() =>
                              setChatImagesToSave((prev) =>
                                prev.filter((_, i) => i !== index)
                              )
                            }
                          >
                            <img
                              src={`data:image/webp;base64,${imgBase64}`}
                              style={{
                                height: '100%',
                                width: '100%',
                                objectFit: 'contain',
                                borderRadius: '3px',
                              }}
                            />
                          </ComposerAttachmentTile>
                        ))}

                        {pendingLibraryGif && (
                          <ComposerAttachmentTile
                            keepFocus={preventComposerBlur}
                            label={t('group:chat_group.remove_gif')}
                            onRemove={() => setPendingLibraryGif(null)}
                          >
                            <GifImage
                              eager
                              fill
                              fit="contain"
                              gif={pendingLibraryGif}
                              spinnerSize={14}
                              sx={{ borderRadius: '3px' }}
                            />
                          </ComposerAttachmentTile>
                        )}

                        {isCompressingReticulumGif && (
                          <ReticulumGifCompressionStatus />
                        )}

                        {pendingReticulumFiles.map((file, index) => (
                          <Box
                            key={`${file.fileName}-${index}`}
                            sx={{
                              alignItems: 'center',
                              border: '1px solid',
                              borderColor: theme.palette.divider,
                              borderRadius: '8px',
                              display: 'flex',
                              gap: '8px',
                              maxWidth: 260,
                              minHeight: '50px',
                              p: '6px 8px',
                              position: 'relative',
                            }}
                          >
                            {file.isImage && file.previewUrl ? (
                              <Box
                                component="img"
                                src={file.previewUrl}
                                sx={{
                                  borderRadius: '4px',
                                  flexShrink: 0,
                                  height: 38,
                                  objectFit: 'cover',
                                  width: 38,
                                }}
                              />
                            ) : (
                              <InsertDriveFileRoundedIcon
                                sx={{
                                  color: theme.palette.text.secondary,
                                  flexShrink: 0,
                                }}
                              />
                            )}
                            <Box sx={{ minWidth: 0 }}>
                              <Typography
                                sx={{
                                  fontSize: '12px',
                                  fontWeight: 600,
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {file.fileName}
                              </Typography>
                              <Typography
                                sx={{
                                  color: theme.palette.text.secondary,
                                  fontSize: '11px',
                                }}
                              >
                                {file.mimeType || 'application/octet-stream'}
                              </Typography>
                            </Box>
                            <ComposerDismissButton
                              // The chip's 6px padding takes the bigger X.
                              bleed={4}
                              desktopIcon={<CloseIcon fontSize="small" />}
                              keepFocus={preventComposerBlur}
                              label={t('group:chat_group.remove_file')}
                              onClick={() => {
                                setPendingReticulumFiles((prev) => {
                                  const removed = prev[index];
                                  if (removed?.previewUrl) {
                                    URL.revokeObjectURL(removed.previewUrl);
                                  }
                                  if (removed?.temporaryFilePath) {
                                    void window.reticulumResources?.releaseConvertedMedia?.(
                                      removed.temporaryFilePath
                                    );
                                  }
                                  return prev.filter((_, i) => i !== index);
                                });
                                restoreComposerTyping(editorRef.current);
                              }}
                              sx={{ ml: 'auto' }}
                              tooltip
                            />
                          </Box>
                        ))}
                      </Box>
                    )}

                    {replyMessage && (
                      <ComposerReplyPreview
                        message={replyMessage}
                        onCancel={() => setReplyMessage(null)}
                        onJumpToMessage={
                          reticulumChatEnabled && replyJumpTargetId
                            ? jumpToRepliedMessage
                            : undefined
                        }
                        rounded={isMobile}
                      />
                    )}

                    {onEditMessage && (
                      <ComposerEditBanner
                        desktopIcon={<ExitIcon />}
                        desktopPreview={
                          <ReplyPreview
                            isEdit
                            message={onEditMessage}
                            reticulumOnlyContent={reticulumChatEnabled}
                          />
                        }
                        onCancel={() => {
                          setReplyMessage(null);
                          setOnEditMessage(null);
                          setIsDeleteImage(false);
                          setChatImagesToSave([]);
                          setPendingLibraryGif(null);
                          clearPendingReticulumFiles();
                          clearEditorContent();
                        }}
                      />
                    )}

                    <ErrorBoundary
                      fallback={
                        <Typography sx={{ fontSize: 13, px: 1, py: 0.5 }}>
                          {t('group:chat_group.composer_load_failed')}
                        </Typography>
                      }
                    >
                      <Tiptap
                        enableMentions
                        mentionSuggestions={
                          reticulumChatEnabled
                            ? reticulumMentionSuggestions
                            : undefined
                        }
                        setEditorRef={setEditorRef}
                        onEnter={sendMessage}
                        onKeyDown={handleComposerKeyDown}
                        onContentUpdate={(editor) => {
                          const hasText = composerHasSendableText(
                            editor.getText()
                          );
                          setComposerHasText((prev) =>
                            prev === hasText ? prev : hasText
                          );
                          noteReticulumComposerActivity(hasText);
                        }}
                        isChat
                        readOnly={!canWriteSelectedReticulumChannel}
                        disableEnter={!canWriteSelectedReticulumChannel}
                        isFocusedParent={isFocusedParent}
                        setIsFocusedParent={setIsFocusedParent}
                        membersWithNames={members}
                        insertImage={insertImage}
                        insertGif={insertLibraryGif}
                        insertFiles={insertFiles}
                        compactChat={reticulumChatEnabled}
                        compactActions={
                          reticulumChatEnabled && isMobile
                            ? renderReticulumMobileComposerActions
                            : undefined
                        }
                        isReply={
                          reticulumChatEnabled &&
                          Boolean(replyMessage || onEditMessage)
                        }
                        collapseFormattingTraySignal={formattingTrayResetKey}
                        fullscreenNotice={
                          messageSizeInNotices && messageSizeLimitLip
                        }
                        placeholder={
                          reticulumChatEnabled
                            ? canWriteSelectedReticulumChannel
                              ? reticulumComposerAdminsOnly
                                ? t('group:chat_e2e.composer_admins_only')
                                : t('group:chat_group.message_placeholder')
                              : t('group:chat_group.admins_only_write')
                            : undefined
                        }
                      />
                    </ErrorBoundary>
                    {composerSizeLine && !messageSizeInNotices && (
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
                            color:
                              composerSizeLine.tone === 'error'
                                ? theme.palette.other.danger
                                : composerSizeLine.tone === 'notice'
                                  ? theme.palette.primary.main
                                  : 'unset',
                          }}
                        >
                          {t(composerSizeLine.key, composerSizeLine.options)}
                        </Typography>
                      </Box>
                    )}
                  </Box>

                  {/* Phones render this cluster inside the editor row instead
                      (see compactActions above). */}
                  {!(reticulumChatEnabled && isMobile) && (
                    <Box
                      sx={{
                        alignItems: 'center',
                        display: 'flex',
                        flexShrink: 0,
                        gap: isMobile && reticulumChatEnabled ? '6px' : '8px',
                        minHeight: reticulumChatEnabled
                          ? isMobile
                            ? '36px'
                            : '44px'
                          : undefined,
                        paddingBottom: reticulumChatEnabled ? 0 : '2px',
                      }}
                    >
                      {reticulumChatEnabled &&
                        !isMobile &&
                        reticulumComposerAdminsOnly && (
                          <AdminsOnlyBadge variant="chip" />
                        )}
                      {/* Phone keyboards already carry an emoji key, so the
                        picker only costs composer width here. */}
                      {reticulumChatEnabled && !isMobile && (
                        <>
                          <Tooltip title="Choose Emoji">
                            <Box
                              sx={{
                                alignItems: 'center',
                                display: 'inline-flex',
                                justifyContent: 'center',
                              }}
                            >
                              <ReactionPicker
                                compactComposer
                                neutralIcon
                                onGifSelect={insertLibraryGif}
                                onReaction={(emoji: string) => {
                                  editorRef.current
                                    ?.chain()
                                    .focus()
                                    .insertContent(emoji)
                                    .run();
                                }}
                              />
                            </Box>
                          </Tooltip>
                        </>
                      )}
                      <Box
                        sx={
                          reticulumChatEnabled
                            ? {
                                alignItems: 'stretch',
                                border: `1px solid ${theme.palette.divider}`,
                                borderRadius: '10px',
                                display: 'inline-flex',
                                flexShrink: 0,
                                height: isMobile ? '34px' : '38px',
                                overflow: 'hidden',
                              }
                            : { display: 'contents' }
                        }
                      >
                        {reticulumChatEnabled && (
                          <ReticulumMessageExpiryButton
                            channelExpiryDurationMs={
                              selectedReticulumChannelExpiryDurationMs
                            }
                            disabled={
                              Boolean(onEditMessage) ||
                              !canWriteSelectedReticulumChannel
                            }
                            disabledReason={
                              onEditMessage
                                ? t('group:chat_group.expiry_locked_editing')
                                : t('group:chat_group.write_not_allowed')
                            }
                            onChange={handleReticulumExpiryChange}
                            segmented
                            value={reticulumMessageExpiryDurationMs}
                          />
                        )}
                        <CustomButton
                          onClick={() => {
                            if (
                              isSending ||
                              isCompressingReticulumGif ||
                              isCompressingReticulumImage ||
                              !canWriteSelectedReticulumChannel
                            )
                              return;
                            sendMessage();
                          }}
                          sx={{
                            alignItems: 'center',
                            backgroundColor:
                              isSending ||
                              isCompressingReticulumGif ||
                              isCompressingReticulumImage ||
                              !canWriteSelectedReticulumChannel
                                ? theme.palette.action.disabledBackground
                                : reticulumChatEnabled
                                  ? RETICULUM_ACTIVE_BLUE
                                  : theme.palette.background.paper,
                            border: reticulumChatEnabled ? 'none' : '1px solid',
                            borderColor: reticulumChatEnabled
                              ? 'transparent'
                              : theme.palette.divider,
                            borderRadius: reticulumChatEnabled ? 0 : '8px',
                            color: reticulumChatEnabled
                              ? theme.palette.common.white
                              : theme.palette.text.primary,
                            cursor:
                              isSending ||
                              isCompressingReticulumGif ||
                              isCompressingReticulumImage ||
                              !canWriteSelectedReticulumChannel
                                ? 'default'
                                : 'pointer',
                            display: 'inline-flex',
                            gap: '6px',
                            fontSize: '14px',
                            fontWeight: 500,
                            justifyContent: 'center',
                            height: reticulumChatEnabled
                              ? isMobile
                                ? '34px'
                                : '38px'
                              : undefined,
                            minHeight: reticulumChatEnabled
                              ? isMobile
                                ? '34px'
                                : '38px'
                              : '44px',
                            minWidth: reticulumChatEnabled
                              ? isMobile
                                ? '40px'
                                : '74px'
                              : '88px',
                            padding: reticulumChatEnabled
                              ? isMobile
                                ? '6px 10px'
                                : '8px 14px'
                              : '10px 16px',
                            position: 'relative',
                            transition:
                              'background-color 0.2s ease, border-color 0.2s ease',
                            '&:hover':
                              isSending ||
                              isCompressingReticulumGif ||
                              isCompressingReticulumImage ||
                              !canWriteSelectedReticulumChannel
                                ? {}
                                : {
                                    backgroundColor: reticulumChatEnabled
                                      ? '#1e40af'
                                      : theme.palette.action.hover,
                                    borderColor: reticulumChatEnabled
                                      ? '#1e40af'
                                      : theme.palette.divider,
                                  },
                            '& .MuiSvgIcon-root': {
                              color: reticulumChatEnabled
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
                                color: reticulumChatEnabled
                                  ? theme.palette.common.white
                                  : theme.palette.text.secondary,
                              }}
                            />
                          ) : (
                            <>
                              <SendIcon sx={{ fontSize: '18px' }} />
                              <Box
                                component="span"
                                sx={{ display: { xs: 'none', md: 'inline' } }}
                              >
                                Send
                              </Box>
                            </>
                          )}
                        </CustomButton>
                      </Box>
                    </Box>
                  )}
                </Box>
              )}

            {reticulumChatEnabled && isReticulumAttachmentDragActive && (
              <Box
                aria-hidden
                sx={{
                  alignItems: 'center',
                  backgroundColor: alpha(theme.palette.primary.main, 0.2),
                  border: `2px solid ${alpha(theme.palette.primary.light, 0.72)}`,
                  bottom: 0,
                  display: 'flex',
                  justifyContent: 'center',
                  left: 0,
                  pointerEvents: 'none',
                  position: 'absolute',
                  right: 0,
                  top: 0,
                  zIndex: 20,
                }}
              >
                <Typography
                  sx={{
                    backgroundColor: alpha(
                      theme.palette.background.paper,
                      0.92
                    ),
                    border: `1px solid ${alpha(theme.palette.primary.light, 0.68)}`,
                    borderRadius: '8px',
                    boxShadow: '0 10px 28px rgba(0, 0, 0, 0.28)',
                    color: theme.palette.text.primary,
                    fontSize: 15,
                    fontWeight: 700,
                    px: 2,
                    py: 1,
                  }}
                >
                  Drop to Attach
                </Typography>
              </Box>
            )}
          </Box>
        </Box>
      </Box>

      {reticulumChatEnabled &&
        Number(selectedGroup) > 0 &&
        reticulumCalendarMounted && (
          <ReticulumGroupCalendarDialog
            open={reticulumCalendarOpen}
            groupId={Number(selectedGroup)}
            ownerAddress={myAddress || ''}
            canManage={isReticulumChannelAdmin || isGroupOwner}
            members={groupMentionMembers}
            rolesByAddress={reticulumMemberRolesByAddress}
            targetEventId={activeReticulumCalendarTarget?.eventId || ''}
            targetOccurrenceStart={
              Number(activeReticulumCalendarTarget?.occurrenceStart) || 0
            }
            targetTimezone={activeReticulumCalendarTarget?.timezone || ''}
            onClose={() => {
              setReticulumCalendarOpen(false);
              setActiveReticulumCalendarTarget(null);
            }}
          />
        )}

      {reticulumChatEnabled && reticulumSearchOpen && (
        <Box
          sx={{
            backgroundColor: theme.palette.background.paper,
            borderLeft: `1px solid ${theme.palette.divider}`,
            bottom: 0,
            boxShadow: '-12px 0 24px rgba(0, 0, 0, 0.18)',
            display: 'flex',
            flexDirection: 'column',
            position: 'absolute',
            right: 0,
            top: 50,
            width: { xs: '100%', sm: 390 },
            zIndex: 12,
          }}
        >
          <Box
            sx={{
              alignItems: 'center',
              borderBottom: `1px solid ${theme.palette.divider}`,
              display: 'flex',
              gap: 1,
              p: 2,
            }}
          >
            <SearchRoundedIcon sx={{ color: theme.palette.text.secondary }} />
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography sx={{ fontSize: 16, fontWeight: 800 }}>
                {t('group:chat_group.search_results')}
              </Typography>
            </Box>
          </Box>
          <Box
            sx={{
              display: 'flex',
              flexDirection: 'column',
              gap: 1.5,
              p: 2,
            }}
          >
            <TextField
              autoFocus
              fullWidth
              onChange={(event) => setReticulumSearchQuery(event.target.value)}
              placeholder={`Search ${
                reticulumSearchChannelFilter ===
                RETICULUM_SEARCH_CHANNEL_CURRENT
                  ? reticulumSearchChannelFilterLabel
                  : 'messages'
              }`}
              size="small"
              sx={{
                '& .MuiOutlinedInput-root': {
                  backgroundColor: alpha(theme.palette.common.black, 0.24),
                  borderRadius: '4px',
                  fontSize: 14,
                  height: 40,
                  '& fieldset': {
                    borderColor: alpha(theme.palette.common.white, 0.16),
                  },
                  '&:hover fieldset': {
                    borderColor: alpha(theme.palette.primary.main, 0.55),
                  },
                  '&.Mui-focused fieldset': {
                    borderColor: theme.palette.primary.main,
                  },
                },
              }}
              value={reticulumSearchQuery}
            />
            {reticulumSearchActiveFilterCount > 0 && (
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
                {reticulumSearchChannelFilter !==
                  RETICULUM_SEARCH_CHANNEL_CURRENT && (
                  <Chip
                    label={t('reticulum:search.chip.in', {
                      value: reticulumSearchChannelFilterLabel,
                    })}
                    onDelete={() =>
                      setReticulumSearchChannelFilter(
                        RETICULUM_SEARCH_CHANNEL_CURRENT
                      )
                    }
                    size="small"
                    sx={searchChipSx}
                  />
                )}
                {reticulumSearchAuthorFilter && (
                  <Chip
                    label={t('reticulum:search.chip.from', {
                      value: reticulumSearchAuthorFilterLabel,
                    })}
                    onDelete={() => setReticulumSearchAuthorFilter('')}
                    size="small"
                    sx={searchChipSx}
                  />
                )}
                {reticulumSearchHasFilter !== RETICULUM_SEARCH_HAS_ANY && (
                  <Chip
                    label={t('reticulum:search.chip.has', {
                      value: reticulumSearchHasFilterLabel,
                    })}
                    onDelete={() =>
                      setReticulumSearchHasFilter(RETICULUM_SEARCH_HAS_ANY)
                    }
                    size="small"
                    sx={searchChipSx}
                  />
                )}
                {(reticulumSearchAfterDate || reticulumSearchBeforeDate) && (
                  <Chip
                    label={t('reticulum:search.chip.date', {
                      value: reticulumSearchDateFilterLabel,
                    })}
                    onDelete={() => {
                      setReticulumSearchAfterDate('');
                      setReticulumSearchBeforeDate('');
                    }}
                    size="small"
                    sx={searchChipSx}
                  />
                )}
                {reticulumSearchSort !== 'relevance' && (
                  <Chip
                    label={t('reticulum:search.chip.sort', {
                      value: reticulumSearchSortLabel,
                    })}
                    onDelete={() => setReticulumSearchSort('relevance')}
                    size="small"
                    sx={searchChipSx}
                  />
                )}
              </Box>
            )}
            <Box>
              <Box
                sx={{
                  alignItems: 'center',
                  display: 'flex',
                  justifyContent: 'space-between',
                  mb: 0.75,
                }}
              >
                <Typography
                  sx={{
                    color: theme.palette.text.secondary,
                    fontSize: 11,
                    fontWeight: 800,
                    letterSpacing: 0.4,
                    textTransform: 'uppercase',
                  }}
                >
                  {t('group:chat_group.filter_by')}
                </Typography>
                {reticulumSearchActiveFilterCount > 0 && (
                  <Button
                    onClick={clearReticulumSearchFilters}
                    size="small"
                    sx={
                      isMobile
                        ? { fontSize: 13, minHeight: 40, minWidth: 0, px: 1.25 }
                        : { fontSize: 11, minWidth: 0, p: 0 }
                    }
                    variant="text"
                  >
                    {t('group:chat_group.clear')}
                  </Button>
                )}
              </Box>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
                {[
                  {
                    key: 'from' as const,
                    label: t('reticulum:search.facet.from'),
                    value: reticulumSearchAuthorFilter
                      ? reticulumSearchAuthorFilterLabel
                      : '',
                  },
                  {
                    key: 'in' as const,
                    label: t('reticulum:search.facet.in'),
                    value:
                      reticulumSearchChannelFilter !==
                      RETICULUM_SEARCH_CHANNEL_CURRENT
                        ? reticulumSearchChannelFilterLabel
                        : '',
                  },
                  {
                    key: 'has' as const,
                    label: t('reticulum:search.facet.has'),
                    value:
                      reticulumSearchHasFilter !== RETICULUM_SEARCH_HAS_ANY
                        ? reticulumSearchHasFilterLabel
                        : '',
                  },
                  {
                    key: 'date' as const,
                    label: t('reticulum:search.facet.date'),
                    value:
                      reticulumSearchAfterDate || reticulumSearchBeforeDate
                        ? reticulumSearchDateFilterLabel
                        : '',
                  },
                  {
                    key: 'sort' as const,
                    label: t('reticulum:search.facet.sort'),
                    value:
                      reticulumSearchSort !== 'relevance'
                        ? reticulumSearchSortLabel
                        : '',
                  },
                ].map((option) => (
                  <ButtonBase
                    key={option.key}
                    onClick={(event) =>
                      openReticulumSearchFilterMenu(option.key, event)
                    }
                    sx={{
                      alignItems: 'center',
                      backgroundColor: alpha(theme.palette.common.black, 0.12),
                      border: `1px solid ${alpha(theme.palette.common.white, 0.12)}`,
                      borderRadius: '4px',
                      display: 'flex',
                      gap: 0.5,
                      justifyContent: 'flex-start',
                      maxWidth: '100%',
                      minHeight: isMobile ? 44 : 28,
                      px: isMobile ? 1.5 : 0.75,
                      py: 0.35,
                      textAlign: 'left',
                      '&:hover': {
                        backgroundColor: alpha(
                          theme.palette.primary.main,
                          0.12
                        ),
                        borderColor: alpha(theme.palette.primary.main, 0.45),
                      },
                    }}
                  >
                    <Typography
                      sx={{
                        color: theme.palette.primary.main,
                        fontSize: isMobile ? 14 : 12,
                        fontWeight: 800,
                      }}
                    >
                      {option.label}
                    </Typography>
                    <Typography
                      sx={{
                        color: theme.palette.text.primary,
                        display: option.value ? 'block' : 'none',
                        fontSize: isMobile ? 14 : 12,
                        maxWidth: 142,
                        minWidth: 0,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {option.value}
                    </Typography>
                    <ChevronRightRoundedIcon
                      sx={{
                        color: theme.palette.text.secondary,
                        fontSize: isMobile ? 20 : 14,
                      }}
                    />
                  </ButtonBase>
                ))}
              </Box>
            </Box>
          </Box>
          <Menu
            anchorEl={reticulumSearchFilterAnchorEl}
            onClose={closeReticulumSearchFilterMenu}
            open={Boolean(reticulumSearchFilterAnchorEl)}
            PaperProps={{
              sx: {
                maxHeight: 340,
                minWidth: 260,
              },
            }}
          >
            {reticulumSearchFilterMenu === 'from' && (
              <>
                <MenuItem
                  onClick={() => {
                    setReticulumSearchAuthorFilter('');
                    closeReticulumSearchFilterMenu();
                  }}
                >
                  Anyone
                </MenuItem>
                <Divider />
                {reticulumSearchAuthorOptions.map((author) => (
                  <MenuItem
                    key={author.address}
                    onClick={() => {
                      setReticulumSearchAuthorFilter(author.address);
                      closeReticulumSearchFilterMenu();
                    }}
                  >
                    {author.name}
                  </MenuItem>
                ))}
              </>
            )}
            {reticulumSearchFilterMenu === 'in' && (
              <>
                <MenuItem
                  onClick={() => {
                    setReticulumSearchChannelFilter(
                      RETICULUM_SEARCH_CHANNEL_CURRENT
                    );
                    closeReticulumSearchFilterMenu();
                  }}
                >
                  Current channel
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    setReticulumSearchChannelFilter(
                      RETICULUM_SEARCH_CHANNEL_ALL
                    );
                    closeReticulumSearchFilterMenu();
                  }}
                >
                  All channels
                </MenuItem>
                <Divider />
                {reticulumChannelsForSelectedGroup.map((channel) => {
                  const option = reticulumChannelTypeOptionByAccess(
                    reticulumChannelAccessFromModes(
                      channel.writeMode,
                      channel.readMode
                    )
                  );
                  const ChannelIcon = option.icon;
                  return (
                    <MenuItem
                      key={channel.channelId}
                      onClick={() => {
                        setReticulumSearchChannelFilter(channel.channelId);
                        closeReticulumSearchFilterMenu();
                      }}
                    >
                      <ChannelIcon
                        aria-hidden
                        sx={{
                          color: 'text.secondary',
                          fontSize: 18,
                          mr: 1,
                        }}
                      />
                      {channel.name || channel.channelId}
                    </MenuItem>
                  );
                })}
              </>
            )}
            {reticulumSearchFilterMenu === 'has' && (
              <>
                {[
                  [RETICULUM_SEARCH_HAS_ANY, 'Anything'],
                  [RETICULUM_SEARCH_HAS_ATTACHMENT, 'Attachment'],
                  [RETICULUM_SEARCH_HAS_LINK, 'Link'],
                ].map(([value, label]) => (
                  <MenuItem
                    key={value}
                    onClick={() => {
                      setReticulumSearchHasFilter(value);
                      closeReticulumSearchFilterMenu();
                    }}
                  >
                    {label}
                  </MenuItem>
                ))}
              </>
            )}
            {reticulumSearchFilterMenu === 'sort' && (
              <>
                {[
                  ['relevance', 'Relevant'],
                  ['newest', 'Newest'],
                  ['oldest', 'Oldest'],
                ].map(([value, label]) => (
                  <MenuItem
                    key={value}
                    onClick={() => {
                      setReticulumSearchSort(
                        value as 'relevance' | 'newest' | 'oldest'
                      );
                      closeReticulumSearchFilterMenu();
                    }}
                  >
                    {label}
                  </MenuItem>
                ))}
              </>
            )}
            {reticulumSearchFilterMenu === 'date' && (
              <Box sx={{ display: 'grid', gap: 1, p: 1.5, width: 280 }}>
                <TextField
                  fullWidth
                  InputLabelProps={{ shrink: true }}
                  label="After"
                  onChange={(event) =>
                    setReticulumSearchAfterDate(event.target.value)
                  }
                  size="small"
                  type="date"
                  value={reticulumSearchAfterDate}
                />
                <TextField
                  fullWidth
                  InputLabelProps={{ shrink: true }}
                  label="Before"
                  onChange={(event) =>
                    setReticulumSearchBeforeDate(event.target.value)
                  }
                  size="small"
                  type="date"
                  value={reticulumSearchBeforeDate}
                />
                <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                  <Button
                    onClick={() => {
                      setReticulumSearchAfterDate('');
                      setReticulumSearchBeforeDate('');
                    }}
                    size="small"
                  >
                    Clear dates
                  </Button>
                  <Button
                    onClick={closeReticulumSearchFilterMenu}
                    size="small"
                    variant="contained"
                  >
                    Done
                  </Button>
                </Box>
              </Box>
            )}
          </Menu>
          <Box
            sx={{
              borderTop: `1px solid ${theme.palette.divider}`,
              flex: 1,
              minHeight: 0,
              overflowY: 'auto',
              p: 1,
            }}
          >
            {isReticulumSearchLoading && (
              <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}>
                <CircularProgress size={22} />
              </Box>
            )}
            {!isReticulumSearchLoading && reticulumSearchError && (
              <Typography
                sx={{
                  color: theme.palette.error.main,
                  fontSize: 13,
                  px: 1,
                  py: 2,
                }}
              >
                {reticulumSearchError}
              </Typography>
            )}
            {!isReticulumSearchLoading &&
              !reticulumSearchError &&
              (reticulumSearchQuery.trim().length >= 2 ||
                reticulumSearchActiveFilterCount > 0) &&
              reticulumSearchResults.length === 0 && (
                <Typography
                  sx={{
                    color: theme.palette.text.secondary,
                    fontSize: 13,
                    px: 1,
                    py: 2,
                  }}
                >
                  No results
                </Typography>
              )}
            {!isReticulumSearchLoading &&
              !reticulumSearchError &&
              reticulumSearchQuery.trim().length < 2 &&
              reticulumSearchActiveFilterCount === 0 && (
                <Typography
                  sx={{
                    color: theme.palette.text.secondary,
                    fontSize: 13,
                    px: 1,
                    py: 2,
                  }}
                >
                  Type at least 2 characters or choose a filter.
                </Typography>
              )}
            {reticulumSearchResults.map((result) => {
              const event = result.event;
              const channelId =
                normalizeReticulumChannelName(event.channelId || '') ||
                DEFAULT_RETICULUM_CHANNEL_ID;
              const channelName =
                reticulumVisibleChannelNameById.get(channelId) || channelId;
              const searchResultChannel =
                reticulumChannelsForSelectedGroup.find(
                  (channel) => channel.channelId === channelId
                );
              const searchResultChannelOption =
                reticulumChannelTypeOptionByAccess(
                  reticulumChannelAccessFromModes(
                    searchResultChannel?.writeMode,
                    searchResultChannel?.readMode
                  )
                );
              const SearchResultChannelIcon = searchResultChannelOption.icon;
              const authorName = reticulumSearchAuthorName(event);
              const timestamp = Number(event.timestamp || 0);
              const attachmentNames = reticulumAttachmentNamesFromPayload(
                reticulumGroupPayloadText(event)
              );
              return (
                <ButtonBase
                  key={event.eventId}
                  onClick={() => void handleReticulumSearchResultClick(result)}
                  sx={{
                    alignItems: 'stretch',
                    backgroundColor: alpha(theme.palette.action.hover, 0.35),
                    border: `1px solid ${theme.palette.divider}`,
                    borderRadius: '8px',
                    display: 'flex',
                    mb: 1,
                    p: 1.25,
                    textAlign: 'left',
                    width: '100%',
                    transition:
                      'background-color 0.15s ease, border-color 0.15s ease',
                    '&:hover': {
                      backgroundColor: theme.palette.action.hover,
                      borderColor: alpha(theme.palette.primary.main, 0.45),
                    },
                  }}
                >
                  <Box sx={{ minWidth: 0, width: '100%' }}>
                    <Box
                      sx={{
                        alignItems: 'center',
                        display: 'flex',
                        gap: 0.75,
                        minWidth: 0,
                      }}
                    >
                      <SearchResultChannelIcon
                        aria-hidden
                        sx={{
                          flexShrink: 0,
                          fontSize: 16,
                        }}
                      />
                      <Typography
                        sx={{
                          color: theme.palette.primary.main,
                          fontSize: 12,
                          fontWeight: 700,
                          minWidth: 0,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {channelName}
                      </Typography>
                      <Typography
                        sx={{
                          color: theme.palette.text.secondary,
                          fontSize: 11,
                          ml: 'auto',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {timestamp
                          ? new Date(timestamp).toLocaleString([], {
                              dateStyle: 'short',
                              timeStyle: 'short',
                            })
                          : ''}
                      </Typography>
                    </Box>
                    <Typography
                      sx={{
                        color: theme.palette.text.primary,
                        fontSize: 12,
                        fontWeight: 700,
                        mt: 0.5,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {authorName}
                    </Typography>
                    <Typography
                      component="div"
                      sx={{
                        color: theme.palette.text.secondary,
                        fontSize: 12,
                        lineHeight: 1.45,
                        mt: 0.5,
                        maxHeight: 52,
                        overflow: 'hidden',
                        wordBreak: 'break-word',
                      }}
                    >
                      {renderReticulumSearchSnippet(result.snippet)}
                    </Typography>
                    {attachmentNames.length > 0 && (
                      <Box
                        sx={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 0.5,
                          mt: 0.75,
                        }}
                      >
                        {attachmentNames.slice(0, 3).map((fileName) => (
                          <Box
                            key={fileName}
                            sx={{
                              alignItems: 'center',
                              backgroundColor: alpha(
                                theme.palette.common.black,
                                0.18
                              ),
                              border: `1px solid ${alpha(theme.palette.common.white, 0.1)}`,
                              borderRadius: '6px',
                              color: theme.palette.text.primary,
                              display: 'flex',
                              gap: 0.75,
                              maxWidth: '100%',
                              px: 0.75,
                              py: 0.5,
                            }}
                          >
                            <InsertDriveFileRoundedIcon
                              sx={{
                                color: theme.palette.text.secondary,
                                flexShrink: 0,
                                fontSize: 16,
                              }}
                            />
                            <Typography
                              sx={{
                                fontSize: 12,
                                minWidth: 0,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {fileName}
                            </Typography>
                          </Box>
                        ))}
                      </Box>
                    )}
                  </Box>
                </ButtonBase>
              );
            })}
          </Box>
          {(reticulumSearchPage > 0 || reticulumSearchHasNextPage) && (
            <Box
              sx={{
                alignItems: 'center',
                backgroundColor: theme.palette.background.paper,
                borderTop: `1px solid ${theme.palette.divider}`,
                display: 'flex',
                flexShrink: 0,
                gap: isMobile ? 0.25 : 0.5,
                // Phones centre with auto margins on Back/Next instead, so a
                // pager wider than a small screen scrolls rather than losing
                // its first buttons off the left edge.
                justifyContent: isMobile ? 'flex-start' : 'center',
                minHeight: isMobile ? 56 : 52,
                overflowX: isMobile ? 'auto' : undefined,
                px: isMobile ? 0.5 : 1.5,
              }}
            >
              <ButtonBase
                disabled={reticulumSearchPage === 0 || isReticulumSearchLoading}
                onClick={() => {
                  setReticulumSearchHasNextPage(false);
                  setReticulumSearchPage((page) => Math.max(0, page - 1));
                }}
                sx={{
                  alignItems: 'center',
                  borderRadius: '4px',
                  color:
                    reticulumSearchPage === 0 || isReticulumSearchLoading
                      ? theme.palette.text.disabled
                      : theme.palette.text.secondary,
                  display: 'inline-flex',
                  flexShrink: 0,
                  fontSize: isMobile ? 14 : 13,
                  fontWeight: 700,
                  gap: 0.25,
                  minHeight: isMobile ? 44 : 32,
                  ml: isMobile ? 'auto' : undefined,
                  px: 0.75,
                  '&:hover': {
                    backgroundColor:
                      reticulumSearchPage === 0 || isReticulumSearchLoading
                        ? 'transparent'
                        : theme.palette.action.hover,
                  },
                }}
              >
                <ChevronRightRoundedIcon
                  sx={{
                    fontSize: isMobile ? 20 : 17,
                    transform: 'rotate(180deg)',
                  }}
                />
                {t('core:action.back', { postProcess: 'capitalizeFirstChar' })}
              </ButtonBase>
              {reticulumSearchVisiblePageNumbers.map((pageNumber, index) => (
                <Box
                  key={pageNumber}
                  sx={{
                    alignItems: 'center',
                    display: 'inline-flex',
                    flexShrink: 0,
                  }}
                >
                  {index > 0 &&
                    pageNumber >
                      reticulumSearchVisiblePageNumbers[index - 1] + 1 && (
                      <Typography
                        sx={{
                          color: theme.palette.text.secondary,
                          fontSize: 13,
                          fontWeight: 700,
                          px: 0.5,
                        }}
                      >
                        ...
                      </Typography>
                    )}
                  <ButtonBase
                    disabled={
                      isReticulumSearchLoading ||
                      pageNumber === reticulumSearchPage
                    }
                    onClick={() => {
                      if (pageNumber !== reticulumSearchPage) {
                        setReticulumSearchHasNextPage(false);
                        setReticulumSearchPage(pageNumber);
                      }
                    }}
                    sx={{
                      alignItems: 'center',
                      backgroundColor:
                        pageNumber === reticulumSearchPage
                          ? theme.palette.primary.main
                          : 'transparent',
                      borderRadius: '50%',
                      color:
                        pageNumber === reticulumSearchPage
                          ? theme.palette.primary.contrastText
                          : theme.palette.text.primary,
                      display: 'inline-flex',
                      fontSize: isMobile ? 14 : 13,
                      fontWeight: 800,
                      height: isMobile ? 40 : 30,
                      justifyContent: 'center',
                      width: isMobile ? 40 : 30,
                      '&:hover': {
                        backgroundColor:
                          pageNumber === reticulumSearchPage
                            ? theme.palette.primary.main
                            : theme.palette.action.hover,
                      },
                    }}
                  >
                    {pageNumber + 1}
                  </ButtonBase>
                </Box>
              ))}
              {reticulumSearchHasNextPage &&
                reticulumSearchVisiblePageNumbers[
                  reticulumSearchVisiblePageNumbers.length - 1
                ] >
                  reticulumSearchPage + 1 && (
                  <Typography
                    sx={{
                      color: theme.palette.text.secondary,
                      fontSize: 13,
                      fontWeight: 700,
                      px: 0.5,
                    }}
                  >
                    ...
                  </Typography>
                )}
              <ButtonBase
                disabled={
                  !reticulumSearchHasNextPage || isReticulumSearchLoading
                }
                onClick={() => {
                  setReticulumSearchHasNextPage(false);
                  setReticulumSearchPage((page) =>
                    reticulumSearchHasNextPage ? page + 1 : page
                  );
                }}
                sx={{
                  alignItems: 'center',
                  borderRadius: '4px',
                  color:
                    !reticulumSearchHasNextPage || isReticulumSearchLoading
                      ? theme.palette.text.disabled
                      : theme.palette.text.primary,
                  display: 'inline-flex',
                  flexShrink: 0,
                  fontSize: isMobile ? 14 : 13,
                  fontWeight: 800,
                  gap: 0.25,
                  minHeight: isMobile ? 44 : 32,
                  mr: isMobile ? 'auto' : undefined,
                  px: 0.75,
                  '&:hover': {
                    backgroundColor:
                      !reticulumSearchHasNextPage || isReticulumSearchLoading
                        ? 'transparent'
                        : theme.palette.action.hover,
                  },
                }}
              >
                {t('core:action.next', { postProcess: 'capitalizeFirstChar' })}
                <ChevronRightRoundedIcon
                  sx={{ fontSize: isMobile ? 20 : 17 }}
                />
              </ButtonBase>
            </Box>
          )}
        </Box>
      )}

      {composerFabMode &&
        !composerOpenLandscape &&
        (!!secretKey || isPrivate === false) && (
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
        open={Boolean(reticulumLargeImageChoice)}
        onClose={closeReticulumLargeImageChoice}
        fileSize={formatReticulumFileSize(reticulumLargeImageChoice?.file.size)}
        loading={isCompressingReticulumImage}
        onCompress={useReticulumCompressedImage}
        onUseAsAttachment={useReticulumImageAsAttachment}
      />

      <Dialog
        open={isCreateReticulumChannelOpen}
        onClose={closeCreateReticulumChannelDialog}
        fullWidth
        maxWidth={false}
        PaperProps={{
          sx: {
            ...reticulumDialogPaperSx,
            boxSizing: 'border-box',
            m: 2,
            maxHeight: 'calc(100vh - 32px)',
            maxWidth: 'calc(100vw - 32px)',
            overflow: 'hidden',
            width: 680,
          },
        }}
      >
        <DialogContent
          sx={{
            display: 'flex',
            flexDirection: 'column',
            gap: 2.5,
            maxHeight: 'calc(100vh - 96px)',
            overflowY: 'auto',
            px: { xs: 2.5, sm: 4 },
            py: { xs: 2.5, sm: 3.5 },
          }}
        >
          <Box>
            <DialogTitle
              sx={{
                ...reticulumDialogTitleSx,
                fontSize: { xs: 25, sm: 28 },
                lineHeight: 1.15,
                p: 0,
              }}
            >
              Create text channel
            </DialogTitle>
            <Typography
              sx={{
                color: 'text.secondary',
                fontSize: 14,
                lineHeight: '20px',
                mt: 0.75,
              }}
            >
              Choose a name and decide who can view or post in this channel.
            </Typography>
          </Box>

          <Box>
            <Typography
              component="label"
              htmlFor="reticulum-channel-name-input"
              sx={{
                color: 'text.primary',
                display: 'block',
                fontSize: 15,
                fontWeight: 800,
                mb: 1,
              }}
            >
              Channel name
            </Typography>
            <TextField
              autoFocus
              fullWidth
              id="reticulum-channel-name-input"
              placeholder="e.g. support-chat"
              sx={{
                ...reticulumDialogTextFieldSx,
                '& .MuiOutlinedInput-root': {
                  ...reticulumDialogTextFieldSx['& .MuiOutlinedInput-root'],
                  height: 48,
                },
                '& .MuiOutlinedInput-input': {
                  py: 1.5,
                },
              }}
              value={newReticulumChannelName}
              error={Boolean(newReticulumChannelError)}
              FormHelperTextProps={{
                sx: {
                  fontSize: 12.5,
                  lineHeight: '18px',
                  minHeight: 18,
                  ml: 0,
                  mt: 0.75,
                },
              }}
              helperText={
                newReticulumChannelError ||
                'Use letters, numbers, special characters and emojis.'
              }
              InputProps={{
                endAdornment:
                  renderReticulumNameEmojiAdornment('channel-create'),
              }}
              onChange={(event) => {
                setNewReticulumChannelName(event.target.value);
                if (newReticulumChannelError) setNewReticulumChannelError('');
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && isNewReticulumChannelNameValid) {
                  event.preventDefault();
                  void createReticulumChannel();
                }
              }}
            />
          </Box>

          <Box>
            <Typography
              id="reticulum-channel-type-label"
              sx={{
                color: 'text.primary',
                fontSize: 15,
                fontWeight: 800,
                mb: 1,
              }}
            >
              Channel type
            </Typography>
            <Box
              aria-labelledby="reticulum-channel-type-label"
              role="radiogroup"
              sx={{
                backgroundColor:
                  theme.palette.mode === 'dark'
                    ? '#0c0e13'
                    : theme.palette.background.default,
                border: '1px solid',
                borderColor:
                  theme.palette.mode === 'dark'
                    ? 'rgba(0, 0, 0, 0.72)'
                    : alpha(theme.palette.text.primary, 0.42),
                borderRadius: '10px',
                display: 'grid',
                gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                overflow: 'hidden',
              }}
            >
              {reticulumChannelTypeOptions.map((option, index) => {
                const selected = newReticulumChannelAccessMode === option.value;
                const Icon = option.icon;
                return (
                  <ButtonBase
                    aria-checked={selected}
                    aria-describedby={`reticulum-channel-type-description-${index}`}
                    aria-label={`${option.label}. ${option.description}`}
                    id={`reticulum-channel-type-${index}`}
                    key={option.value}
                    onClick={() =>
                      setNewReticulumChannelAccessMode(option.value)
                    }
                    onKeyDown={(event) =>
                      handleReticulumChannelTypeKeyDown(event, index)
                    }
                    role="radio"
                    sx={{
                      alignItems: 'center',
                      backgroundColor: selected
                        ? alpha(
                            theme.palette.primary.main,
                            theme.palette.mode === 'dark' ? 0.12 : 0.14
                          )
                        : 'background.default',
                      borderColor: selected
                        ? RETICULUM_ACTIVE_BLUE
                        : 'rgba(0, 0, 0, 0.72)',
                      borderLeft:
                        index === 0
                          ? 'none'
                          : `1px solid ${
                              theme.palette.mode === 'dark'
                                ? 'rgba(0, 0, 0, 0.72)'
                                : alpha(theme.palette.text.primary, 0.42)
                            }`,
                      borderRadius:
                        index === 0
                          ? '9px 0 0 9px'
                          : index === reticulumChannelTypeOptions.length - 1
                            ? '0 9px 9px 0'
                            : 0,
                      borderTop: 'none',
                      boxShadow: selected
                        ? `inset 0 0 0 1px ${RETICULUM_ACTIVE_BLUE}`
                        : 'none',
                      color:
                        selected && theme.palette.mode === 'dark'
                          ? 'common.white'
                          : selected
                            ? 'primary.dark'
                            : 'text.primary',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 0.75,
                      justifyContent: 'center',
                      minHeight: { xs: 148, sm: 135 },
                      p: { xs: 1.25, sm: 1.5 },
                      position: 'relative',
                      textAlign: 'center',
                      transition:
                        'background-color 140ms ease, border-color 140ms ease, box-shadow 140ms ease',
                      '&:hover': {
                        backgroundColor: selected
                          ? alpha(
                              theme.palette.primary.main,
                              theme.palette.mode === 'dark' ? 0.16 : 0.2
                            )
                          : 'action.hover',
                        borderColor: selected
                          ? RETICULUM_ACTIVE_BLUE
                          : 'text.secondary',
                      },
                      '&.Mui-focusVisible': {
                        outline: `2px solid ${RETICULUM_ACTIVE_BLUE}`,
                        outlineOffset: -4,
                      },
                      zIndex: selected ? 1 : 0,
                    }}
                    tabIndex={selected ? 0 : -1}
                  >
                    {selected && (
                      <CheckCircleRoundedIcon
                        sx={{
                          color: RETICULUM_ACTIVE_BLUE,
                          fontSize: 19,
                          position: 'absolute',
                          right: 9,
                          top: 9,
                        }}
                      />
                    )}
                    <Icon
                      sx={{
                        color: selected ? 'common.white' : 'text.secondary',
                        fontSize: 26,
                        transition: 'color 140ms ease',
                      }}
                    />
                    <Typography
                      sx={{
                        color: selected ? 'common.white' : 'text.primary',
                        fontSize: 15,
                        fontWeight: 800,
                        lineHeight: '18px',
                      }}
                    >
                      {option.label}
                    </Typography>
                    <Typography
                      id={`reticulum-channel-type-description-${index}`}
                      sx={{
                        color: 'text.secondary',
                        fontSize: 13,
                        lineHeight: '18px',
                        maxWidth: 180,
                        whiteSpace: 'pre-line',
                      }}
                    >
                      {option.description}
                    </Typography>
                  </ButtonBase>
                );
              })}
            </Box>
            <ReticulumAdminChannelKeyNotice
              adminsOnly={
                newReticulumChannelAccessMode ===
                RETICULUM_CHANNEL_ACCESS_ADMIN_PRIVATE
              }
              needsAdminKey={reticulumAdminChannelNeedsAdminKey}
              onOpenAdminKeys={(event) =>
                toggleReticulumAdminFromEvent({
                  anchorRect: event.currentTarget.getBoundingClientRect(),
                })
              }
            />
          </Box>

          <ReticulumChannelExpiryField
            id="reticulum-channel-expiry-input"
            onChange={setNewReticulumChannelExpiryDurationMs}
            value={newReticulumChannelExpiryDurationMs}
          />
        </DialogContent>
        <DialogActions
          sx={{
            borderTop: '1px solid',
            borderColor: 'divider',
            gap: 1,
            px: { xs: 2.5, sm: 4 },
            py: 1.5,
          }}
        >
          <Button
            onClick={closeCreateReticulumChannelDialog}
            sx={{ ...reticulumSecondaryButtonSx, minHeight: 40 }}
          >
            Cancel
          </Button>
          <Button
            disabled={
              !isNewReticulumChannelNameValid || isCreatingReticulumChannel
            }
            variant="contained"
            onClick={() => void createReticulumChannel()}
            sx={{
              ...reticulumPrimaryButtonSx,
              minHeight: 40,
              minWidth: 150,
              '&.Mui-disabled': {
                backgroundColor: 'action.disabledBackground',
                color: 'text.disabled',
              },
            }}
          >
            {isCreatingReticulumChannel ? (
              <CircularProgress size={18} sx={{ color: 'common.white' }} />
            ) : (
              'Create channel'
            )}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={reticulumChannelSettingsOpen}
        onClose={handleReticulumChannelSettingsDialogClose}
        fullWidth
        maxWidth={false}
        PaperProps={{
          sx: {
            ...reticulumDialogPaperSx,
            boxSizing: 'border-box',
            m: 2,
            maxHeight: 'calc(100vh - 32px)',
            maxWidth: 'calc(100vw - 32px)',
            overflow: 'hidden',
            transition: 'width 160ms ease',
            width:
              reticulumChannelSettingsView === 'confirm-delete' ? 480 : 680,
          },
        }}
      >
        {reticulumChannelSettingsView === 'confirm-delete' ? (
          <>
            <DialogContent
              sx={{
                display: 'flex',
                flexDirection: 'column',
                gap: 2.25,
                px: { xs: 2.5, sm: 3.5 },
                py: { xs: 2.5, sm: 3 },
              }}
            >
              <Box sx={{ alignItems: 'center', display: 'flex', gap: 1 }}>
                <Tooltip title="Back to channel settings">
                  <span>
                    <IconButton
                      aria-label="Back to channel settings"
                      disabled={isDeletingReticulumChannel}
                      onClick={returnToReticulumChannelSettings}
                      size="small"
                      sx={{ color: 'text.secondary', ml: -0.5 }}
                    >
                      <ArrowBackRoundedIcon fontSize="small" />
                    </IconButton>
                  </span>
                </Tooltip>
                <DeleteOutlineRoundedIcon
                  sx={{ color: 'error.main', fontSize: 26 }}
                />
                <DialogTitle
                  sx={{
                    ...reticulumDialogTitleSx,
                    fontSize: { xs: 24, sm: 26 },
                    lineHeight: 1.15,
                    p: 0,
                  }}
                >
                  Delete channel
                </DialogTitle>
              </Box>

              <Typography
                sx={{
                  color: 'text.secondary',
                  fontSize: 14,
                  lineHeight: '21px',
                }}
              >
                This action cannot be undone. Type delete below to permanently
                remove this channel.
              </Typography>

              <Box>
                <Typography
                  component="label"
                  htmlFor="reticulum-channel-delete-confirmation-input"
                  sx={{
                    color: 'text.primary',
                    display: 'block',
                    fontSize: 15,
                    fontWeight: 800,
                    mb: 1,
                  }}
                >
                  Type delete to confirm
                </Typography>
                <TextField
                  aria-describedby={
                    reticulumDeleteConfirmationError
                      ? 'reticulum-channel-delete-confirmation-error'
                      : undefined
                  }
                  aria-label="Type delete to confirm channel deletion"
                  autoComplete="off"
                  disabled={isDeletingReticulumChannel}
                  fullWidth
                  id="reticulum-channel-delete-confirmation-input"
                  inputRef={reticulumDeleteConfirmationInputRef}
                  onChange={(event) => {
                    setReticulumDeleteConfirmationName(event.target.value);
                    if (reticulumDeleteConfirmationError) {
                      setReticulumDeleteConfirmationError('');
                    }
                  }}
                  onKeyDown={(event) => {
                    if (
                      event.key === 'Enter' &&
                      isReticulumDeleteConfirmationMatched
                    ) {
                      event.preventDefault();
                      void confirmReticulumChannelDeletion();
                    }
                  }}
                  placeholder="delete"
                  sx={{
                    ...reticulumDialogTextFieldSx,
                    '& .MuiOutlinedInput-root': {
                      ...reticulumDialogTextFieldSx['& .MuiOutlinedInput-root'],
                      height: 48,
                    },
                    '& .MuiOutlinedInput-input': { py: 1.5 },
                  }}
                  value={reticulumDeleteConfirmationName}
                  InputProps={{
                    endAdornment: isReticulumDeleteConfirmationMatched ? (
                      <InputAdornment position="end">
                        <CheckCircleRoundedIcon
                          aria-label="Channel name confirmed"
                          color="primary"
                          fontSize="small"
                        />
                      </InputAdornment>
                    ) : undefined,
                  }}
                />
                {reticulumDeleteConfirmationError && (
                  <Typography
                    id="reticulum-channel-delete-confirmation-error"
                    role="alert"
                    sx={{
                      color: 'error.main',
                      fontSize: 12.5,
                      lineHeight: '18px',
                      mt: 0.75,
                    }}
                  >
                    {reticulumDeleteConfirmationError}
                  </Typography>
                )}
              </Box>
            </DialogContent>
            <DialogActions
              sx={{
                borderTop: '1px solid',
                borderColor: 'divider',
                gap: 1,
                justifyContent: 'flex-end',
                px: { xs: 2.5, sm: 3.5 },
                py: 1.25,
              }}
            >
              <Button
                disabled={isDeletingReticulumChannel}
                onClick={returnToReticulumChannelSettings}
                sx={{ ...reticulumSecondaryButtonSx, minHeight: 40 }}
              >
                Cancel
              </Button>
              <Button
                aria-disabled={!isReticulumDeleteConfirmationMatched}
                disabled={
                  !isReticulumDeleteConfirmationMatched ||
                  isDeletingReticulumChannel
                }
                onClick={() => void confirmReticulumChannelDeletion()}
                sx={{
                  '&.Mui-disabled': {
                    backgroundColor: 'rgba(220, 38, 38, 0.28)',
                    color: 'rgba(255, 255, 255, 0.48)',
                  },
                  '&:hover': { backgroundColor: '#b91c1c' },
                  backgroundColor: '#dc2626',
                  color: 'common.white',
                  minHeight: 40,
                  minWidth: 142,
                }}
                variant="contained"
              >
                {isDeletingReticulumChannel ? (
                  <CircularProgress size={18} sx={{ color: 'common.white' }} />
                ) : (
                  'Delete channel'
                )}
              </Button>
            </DialogActions>
          </>
        ) : (
          <>
            <DialogContent
              sx={{
                display: 'flex',
                flexDirection: 'column',
                gap: 2.5,
                maxHeight: 'calc(100vh - 96px)',
                overflowY: 'auto',
                px: { xs: 2.5, sm: 4 },
                py: { xs: 2.5, sm: 3.5 },
              }}
            >
              <Box>
                <DialogTitle
                  sx={{
                    ...reticulumDialogTitleSx,
                    fontSize: { xs: 25, sm: 28 },
                    lineHeight: 1.15,
                    p: 0,
                  }}
                >
                  Channel settings
                </DialogTitle>
                <Typography
                  sx={{
                    color: 'text.secondary',
                    fontSize: 14,
                    lineHeight: '20px',
                    mt: 0.75,
                  }}
                >
                  Update this channel&apos;s name and permissions.
                </Typography>
              </Box>

              <Box>
                <Typography
                  component="label"
                  htmlFor="reticulum-channel-settings-name-input"
                  sx={{
                    color: 'text.primary',
                    display: 'block',
                    fontSize: 15,
                    fontWeight: 800,
                    mb: 1,
                  }}
                >
                  Channel name
                </Typography>
                <TextField
                  autoFocus
                  fullWidth
                  id="reticulum-channel-settings-name-input"
                  sx={{
                    ...reticulumDialogTextFieldSx,
                    '& .MuiOutlinedInput-root': {
                      ...reticulumDialogTextFieldSx['& .MuiOutlinedInput-root'],
                      height: 48,
                    },
                    '& .MuiOutlinedInput-input': {
                      py: 1.5,
                    },
                  }}
                  value={reticulumChannelName}
                  error={Boolean(reticulumChannelError)}
                  FormHelperTextProps={{
                    sx: {
                      fontSize: 12.5,
                      lineHeight: '18px',
                      minHeight: 18,
                      ml: 0,
                      mt: 0.75,
                    },
                  }}
                  helperText={
                    reticulumChannelError ||
                    'Use letters, numbers, special characters and emojis.'
                  }
                  InputProps={{
                    endAdornment:
                      renderReticulumNameEmojiAdornment('channel-settings'),
                  }}
                  onChange={(event) => {
                    setReticulumChannelName(event.target.value);
                    if (reticulumChannelError) setReticulumChannelError('');
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void saveReticulumChannelSettings();
                    }
                  }}
                />
              </Box>

              <Box>
                <Typography
                  id="reticulum-channel-settings-type-label"
                  sx={{
                    color: 'text.primary',
                    fontSize: 15,
                    fontWeight: 800,
                    mb: 1,
                  }}
                >
                  Channel type
                </Typography>
                <Box
                  aria-labelledby="reticulum-channel-settings-type-label"
                  role="radiogroup"
                  sx={{
                    backgroundColor:
                      theme.palette.mode === 'dark'
                        ? '#0c0e13'
                        : theme.palette.background.default,
                    border: '1px solid',
                    borderColor:
                      theme.palette.mode === 'dark'
                        ? 'rgba(0, 0, 0, 0.72)'
                        : alpha(theme.palette.text.primary, 0.42),
                    borderRadius: '10px',
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                    overflow: 'hidden',
                  }}
                >
                  {reticulumChannelTypeOptions.map((option, index) => {
                    const selected =
                      reticulumChannelAccessMode === option.value;
                    const disabled =
                      isEditingReticulumSystemChannel &&
                      option.value !== RETICULUM_CHANNEL_ACCESS_REGULAR;
                    const Icon = option.icon;
                    return (
                      <ButtonBase
                        aria-checked={selected}
                        aria-describedby={`reticulum-channel-settings-type-description-${index}`}
                        aria-label={`${option.label}. ${option.description}`}
                        disabled={disabled}
                        id={`reticulum-channel-settings-type-${index}`}
                        key={option.value}
                        onClick={
                          disabled
                            ? undefined
                            : () => setReticulumChannelAccessMode(option.value)
                        }
                        onKeyDown={
                          isEditingReticulumSystemChannel || disabled
                            ? undefined
                            : (event) =>
                                handleReticulumChannelTypeKeyDown(
                                  event,
                                  index,
                                  'settings'
                                )
                        }
                        role="radio"
                        sx={{
                          alignItems: 'center',
                          backgroundColor: selected
                            ? alpha(
                                theme.palette.primary.main,
                                theme.palette.mode === 'dark' ? 0.12 : 0.14
                              )
                            : disabled
                              ? alpha(theme.palette.text.primary, 0.025)
                              : 'background.default',
                          borderColor: selected
                            ? RETICULUM_ACTIVE_BLUE
                            : 'rgba(0, 0, 0, 0.72)',
                          borderLeft:
                            index === 0
                              ? 'none'
                              : `1px solid ${
                                  theme.palette.mode === 'dark'
                                    ? 'rgba(0, 0, 0, 0.72)'
                                    : alpha(theme.palette.text.primary, 0.42)
                                }`,
                          borderRadius:
                            index === 0
                              ? '9px 0 0 9px'
                              : index === reticulumChannelTypeOptions.length - 1
                                ? '0 9px 9px 0'
                                : 0,
                          borderTop: 'none',
                          boxShadow: selected
                            ? `inset 0 0 0 1px ${RETICULUM_ACTIVE_BLUE}`
                            : 'none',
                          color: disabled
                            ? 'text.disabled'
                            : selected && theme.palette.mode === 'dark'
                              ? 'common.white'
                              : selected
                                ? 'primary.dark'
                                : 'text.primary',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 0.75,
                          justifyContent: 'center',
                          minHeight: { xs: 148, sm: 135 },
                          p: { xs: 1.25, sm: 1.5 },
                          position: 'relative',
                          textAlign: 'center',
                          transition:
                            'background-color 140ms ease, border-color 140ms ease, box-shadow 140ms ease',
                          '&:hover': {
                            backgroundColor: selected
                              ? alpha(
                                  theme.palette.primary.main,
                                  theme.palette.mode === 'dark' ? 0.16 : 0.2
                                )
                              : 'action.hover',
                            borderColor: selected
                              ? RETICULUM_ACTIVE_BLUE
                              : 'text.secondary',
                          },
                          '&.Mui-disabled': {
                            opacity: 1,
                          },
                          '&.Mui-focusVisible': {
                            outline: `2px solid ${RETICULUM_ACTIVE_BLUE}`,
                            outlineOffset: -4,
                          },
                          zIndex: selected ? 1 : 0,
                        }}
                        tabIndex={disabled ? -1 : selected ? 0 : -1}
                      >
                        {selected && (
                          <CheckCircleRoundedIcon
                            sx={{
                              color: RETICULUM_ACTIVE_BLUE,
                              fontSize: 19,
                              position: 'absolute',
                              right: 9,
                              top: 9,
                            }}
                          />
                        )}
                        <Icon
                          sx={{
                            color: disabled
                              ? 'text.disabled'
                              : selected && theme.palette.mode === 'dark'
                                ? 'common.white'
                                : selected
                                  ? 'primary.dark'
                                  : 'text.secondary',
                            fontSize: 26,
                            transition: 'color 140ms ease',
                          }}
                        />
                        <Typography
                          sx={{
                            color: disabled
                              ? 'text.disabled'
                              : selected && theme.palette.mode === 'dark'
                                ? 'common.white'
                                : selected
                                  ? 'primary.dark'
                                  : 'text.primary',
                            fontSize: 15,
                            fontWeight: 800,
                            lineHeight: '18px',
                          }}
                        >
                          {option.label}
                        </Typography>
                        <Typography
                          id={`reticulum-channel-settings-type-description-${index}`}
                          sx={{
                            color: disabled
                              ? 'text.disabled'
                              : 'text.secondary',
                            fontSize: 13,
                            lineHeight: '18px',
                            maxWidth: 180,
                            whiteSpace: 'pre-line',
                          }}
                        >
                          {option.description}
                        </Typography>
                      </ButtonBase>
                    );
                  })}
                </Box>
                <ReticulumAdminChannelKeyNotice
                  adminsOnly={
                    !isEditingReticulumSystemChannel &&
                    reticulumChannelAccessMode ===
                      RETICULUM_CHANNEL_ACCESS_ADMIN_PRIVATE
                  }
                  needsAdminKey={reticulumAdminChannelNeedsAdminKey}
                  onOpenAdminKeys={(event) =>
                    toggleReticulumAdminFromEvent({
                      anchorRect: event.currentTarget.getBoundingClientRect(),
                    })
                  }
                />
              </Box>

              {editingReticulumChannel &&
                !isReticulumSystemChannelId(
                  editingReticulumChannel.channelId
                ) && (
                  <ReticulumChannelExpiryField
                    id="reticulum-channel-settings-expiry-input"
                    onChange={setReticulumChannelExpiryDurationMs}
                    value={reticulumChannelExpiryDurationMs}
                  />
                )}
            </DialogContent>
            <DialogActions
              sx={{
                borderTop: '1px solid',
                borderColor: 'divider',
                flexWrap: 'wrap',
                gap: 1,
                justifyContent: 'space-between',
                px: { xs: 2.5, sm: 4 },
                py: 1.5,
              }}
            >
              <Box sx={{ width: { xs: '100%', sm: 'auto' } }}>
                {editingReticulumChannel &&
                  !isReticulumSystemChannelId(
                    editingReticulumChannel.channelId
                  ) && (
                    <Button
                      ref={reticulumRemoveChannelButtonRef}
                      color="error"
                      startIcon={<DeleteOutlineRoundedIcon />}
                      onClick={openReticulumDeleteConfirmation}
                      sx={{
                        minHeight: 40,
                        px: 1,
                        textTransform: 'none',
                      }}
                    >
                      Remove channel
                    </Button>
                  )}
              </Box>
              <Box
                sx={{
                  display: 'flex',
                  gap: 1,
                  justifyContent: 'flex-end',
                  width: { xs: '100%', sm: 'auto' },
                }}
              >
                <Button
                  onClick={closeReticulumChannelSettings}
                  sx={{ ...reticulumSecondaryButtonSx, minHeight: 40 }}
                >
                  Cancel
                </Button>
                <Button
                  variant="contained"
                  onClick={() => void saveReticulumChannelSettings()}
                  sx={{
                    ...reticulumPrimaryButtonSx,
                    minHeight: 40,
                    minWidth: 140,
                  }}
                >
                  Save changes
                </Button>
              </Box>
            </DialogActions>
          </>
        )}
      </Dialog>

      <Dialog
        open={
          isReticulumCategoryDialogOpen &&
          reticulumCategoryDialogMode === 'create'
        }
        onClose={closeReticulumCategoryDialog}
        fullWidth
        maxWidth={false}
        PaperProps={{
          sx: {
            ...reticulumDialogPaperSx,
            boxSizing: 'border-box',
            m: 2,
            maxWidth: 'calc(100vw - 32px)',
            overflow: 'hidden',
            width: 680,
          },
        }}
      >
        <DialogContent
          sx={{
            display: 'flex',
            flexDirection: 'column',
            gap: 2.5,
            px: { xs: 2.5, sm: 4 },
            py: { xs: 2.5, sm: 3.5 },
          }}
        >
          <Box>
            <DialogTitle
              sx={{
                ...reticulumDialogTitleSx,
                fontSize: { xs: 25, sm: 28 },
                lineHeight: 1.15,
                p: 0,
              }}
            >
              Create category
            </DialogTitle>
            <Typography
              sx={{
                color: 'text.secondary',
                fontSize: 14,
                lineHeight: '20px',
                mt: 0.75,
              }}
            >
              Choose a name for your category.
            </Typography>
          </Box>
          <Box>
            <Typography
              component="label"
              htmlFor="reticulum-create-category-name-input"
              sx={{
                color: 'text.primary',
                display: 'block',
                fontSize: 15,
                fontWeight: 800,
                mb: 1,
              }}
            >
              Category name
            </Typography>
            <TextField
              autoFocus
              error={Boolean(reticulumCategoryError)}
              FormHelperTextProps={{
                sx: {
                  fontSize: 12.5,
                  lineHeight: '18px',
                  minHeight: 18,
                  ml: 0,
                  mt: 0.75,
                },
              }}
              fullWidth
              helperText={
                reticulumCategoryError ||
                'Use letters, numbers, special characters and emojis.'
              }
              id="reticulum-create-category-name-input"
              InputProps={{
                endAdornment: renderReticulumNameEmojiAdornment('category'),
              }}
              onChange={(event) => {
                setReticulumCategoryName(event.target.value);
                if (reticulumCategoryError) setReticulumCategoryError('');
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void saveReticulumCategory();
                }
              }}
              placeholder="e.g. SUPPORT"
              sx={{
                ...reticulumDialogTextFieldSx,
                '& .MuiOutlinedInput-root': {
                  ...reticulumDialogTextFieldSx['& .MuiOutlinedInput-root'],
                  height: 48,
                },
                '& .MuiOutlinedInput-input': { py: 1.5 },
              }}
              value={reticulumCategoryName}
            />
          </Box>
        </DialogContent>
        <DialogActions
          sx={{
            borderTop: '1px solid',
            borderColor: 'divider',
            gap: 1,
            justifyContent: 'flex-end',
            px: { xs: 2.5, sm: 4 },
            py: 1.5,
          }}
        >
          <Button
            onClick={closeReticulumCategoryDialog}
            sx={{ ...reticulumSecondaryButtonSx, minHeight: 40 }}
          >
            Cancel
          </Button>
          <Button
            variant="contained"
            onClick={() => void saveReticulumCategory()}
            sx={{ ...reticulumPrimaryButtonSx, minHeight: 40, minWidth: 140 }}
          >
            Create category
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={
          isReticulumCategoryDialogOpen &&
          reticulumCategoryDialogMode === 'rename'
        }
        onClose={handleReticulumCategoryDialogClose}
        fullWidth
        maxWidth={false}
        PaperProps={{
          sx: {
            ...reticulumDialogPaperSx,
            boxSizing: 'border-box',
            m: 2,
            maxWidth: 'calc(100vw - 32px)',
            overflow: 'hidden',
            transition: 'width 160ms ease',
            width:
              reticulumCategorySettingsView === 'confirm-delete' ? 480 : 680,
          },
        }}
      >
        {reticulumCategorySettingsView === 'confirm-delete' ? (
          <>
            <DialogContent
              sx={{
                display: 'flex',
                flexDirection: 'column',
                gap: 2.25,
                px: { xs: 2.5, sm: 3.5 },
                py: { xs: 2.5, sm: 3 },
              }}
            >
              <Box sx={{ alignItems: 'center', display: 'flex', gap: 1 }}>
                <Tooltip title="Back to category settings">
                  <span>
                    <IconButton
                      aria-label="Back to category settings"
                      disabled={isDeletingReticulumCategory}
                      onClick={returnToReticulumCategorySettings}
                      size="small"
                      sx={{ color: 'text.secondary', ml: -0.5 }}
                    >
                      <ArrowBackRoundedIcon fontSize="small" />
                    </IconButton>
                  </span>
                </Tooltip>
                <DeleteOutlineRoundedIcon
                  sx={{ color: 'error.main', fontSize: 26 }}
                />
                <DialogTitle
                  sx={{
                    ...reticulumDialogTitleSx,
                    fontSize: { xs: 24, sm: 26 },
                    lineHeight: 1.15,
                    p: 0,
                  }}
                >
                  Delete category
                </DialogTitle>
              </Box>
              <Typography
                sx={{
                  color: 'text.secondary',
                  fontSize: 14,
                  lineHeight: '21px',
                }}
              >
                This action cannot be undone. Type delete below to permanently
                remove this category.
              </Typography>
              <Box>
                <Typography
                  component="label"
                  htmlFor="reticulum-category-delete-confirmation-input"
                  sx={{
                    color: 'text.primary',
                    display: 'block',
                    fontSize: 15,
                    fontWeight: 800,
                    mb: 1,
                  }}
                >
                  Type delete to confirm
                </Typography>
                <TextField
                  aria-describedby={
                    reticulumCategoryDeleteConfirmationError
                      ? 'reticulum-category-delete-confirmation-error'
                      : undefined
                  }
                  aria-label="Type delete to confirm category deletion"
                  autoComplete="off"
                  disabled={isDeletingReticulumCategory}
                  fullWidth
                  id="reticulum-category-delete-confirmation-input"
                  inputRef={reticulumCategoryDeleteConfirmationInputRef}
                  onChange={(event) => {
                    setReticulumCategoryDeleteConfirmationName(
                      event.target.value
                    );
                    if (reticulumCategoryDeleteConfirmationError) {
                      setReticulumCategoryDeleteConfirmationError('');
                    }
                  }}
                  onKeyDown={(event) => {
                    if (
                      event.key === 'Enter' &&
                      isReticulumCategoryDeleteConfirmationMatched
                    ) {
                      event.preventDefault();
                      void confirmReticulumCategoryDeletion();
                    }
                  }}
                  placeholder="delete"
                  sx={{
                    ...reticulumDialogTextFieldSx,
                    '& .MuiOutlinedInput-root': {
                      ...reticulumDialogTextFieldSx['& .MuiOutlinedInput-root'],
                      height: 48,
                    },
                    '& .MuiOutlinedInput-input': { py: 1.5 },
                  }}
                  value={reticulumCategoryDeleteConfirmationName}
                  InputProps={{
                    endAdornment:
                      isReticulumCategoryDeleteConfirmationMatched ? (
                        <InputAdornment position="end">
                          <CheckCircleRoundedIcon
                            aria-label="Category name confirmed"
                            color="primary"
                            fontSize="small"
                          />
                        </InputAdornment>
                      ) : undefined,
                  }}
                />
                {reticulumCategoryDeleteConfirmationError && (
                  <Typography
                    id="reticulum-category-delete-confirmation-error"
                    role="alert"
                    sx={{
                      color: 'error.main',
                      fontSize: 12.5,
                      lineHeight: '18px',
                      mt: 0.75,
                    }}
                  >
                    {reticulumCategoryDeleteConfirmationError}
                  </Typography>
                )}
              </Box>
            </DialogContent>
            <DialogActions
              sx={{
                borderTop: '1px solid',
                borderColor: 'divider',
                gap: 1,
                justifyContent: 'flex-end',
                px: { xs: 2.5, sm: 3.5 },
                py: 1.25,
              }}
            >
              <Button
                disabled={isDeletingReticulumCategory}
                onClick={returnToReticulumCategorySettings}
                sx={{ ...reticulumSecondaryButtonSx, minHeight: 40 }}
              >
                Cancel
              </Button>
              <Button
                aria-disabled={!isReticulumCategoryDeleteConfirmationMatched}
                disabled={
                  !isReticulumCategoryDeleteConfirmationMatched ||
                  isDeletingReticulumCategory
                }
                onClick={() => void confirmReticulumCategoryDeletion()}
                sx={{
                  '&.Mui-disabled': {
                    backgroundColor: 'rgba(220, 38, 38, 0.28)',
                    color: 'rgba(255, 255, 255, 0.48)',
                  },
                  '&:hover': { backgroundColor: '#b91c1c' },
                  backgroundColor: '#dc2626',
                  color: 'common.white',
                  minHeight: 40,
                  minWidth: 142,
                }}
                variant="contained"
              >
                {isDeletingReticulumCategory ? (
                  <CircularProgress size={18} sx={{ color: 'common.white' }} />
                ) : (
                  'Delete category'
                )}
              </Button>
            </DialogActions>
          </>
        ) : (
          <>
            <DialogContent
              sx={{
                display: 'flex',
                flexDirection: 'column',
                gap: 2.5,
                px: { xs: 2.5, sm: 4 },
                py: { xs: 2.5, sm: 3.5 },
              }}
            >
              <Box>
                <DialogTitle
                  sx={{
                    ...reticulumDialogTitleSx,
                    fontSize: { xs: 25, sm: 28 },
                    lineHeight: 1.15,
                    p: 0,
                  }}
                >
                  Category settings
                </DialogTitle>
                <Typography
                  sx={{
                    color: 'text.secondary',
                    fontSize: 14,
                    lineHeight: '20px',
                    mt: 0.75,
                  }}
                >
                  Update this category&apos;s name.
                </Typography>
              </Box>
              <Box>
                <Typography
                  component="label"
                  htmlFor="reticulum-category-settings-name-input"
                  sx={{
                    color: 'text.primary',
                    display: 'block',
                    fontSize: 15,
                    fontWeight: 800,
                    mb: 1,
                  }}
                >
                  Category name
                </Typography>
                <TextField
                  autoFocus
                  error={Boolean(reticulumCategoryError)}
                  FormHelperTextProps={{
                    sx: {
                      fontSize: 12.5,
                      lineHeight: '18px',
                      minHeight: 18,
                      ml: 0,
                      mt: 0.75,
                    },
                  }}
                  fullWidth
                  helperText={
                    reticulumCategoryError ||
                    'Use letters, numbers, special characters and emojis.'
                  }
                  id="reticulum-category-settings-name-input"
                  InputProps={{
                    endAdornment: renderReticulumNameEmojiAdornment('category'),
                  }}
                  onChange={(event) => {
                    setReticulumCategoryName(event.target.value);
                    if (reticulumCategoryError) setReticulumCategoryError('');
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void saveReticulumCategory();
                    }
                  }}
                  sx={{
                    ...reticulumDialogTextFieldSx,
                    '& .MuiOutlinedInput-root': {
                      ...reticulumDialogTextFieldSx['& .MuiOutlinedInput-root'],
                      height: 48,
                    },
                    '& .MuiOutlinedInput-input': { py: 1.5 },
                  }}
                  value={reticulumCategoryName}
                />
              </Box>
            </DialogContent>
            <DialogActions
              sx={{
                borderTop: '1px solid',
                borderColor: 'divider',
                flexWrap: 'wrap',
                gap: 1,
                justifyContent: 'space-between',
                px: { xs: 2.5, sm: 4 },
                py: 1.5,
              }}
            >
              <Box sx={{ width: { xs: '100%', sm: 'auto' } }}>
                <Tooltip
                  arrow
                  placement="top"
                  title={
                    editingReticulumCategory?.categoryId ===
                      DEFAULT_RETICULUM_CATEGORY_METADATA_ID &&
                    reticulumDefaultCategoryHasProtectedChannels
                      ? 'Default Channels inside Category'
                      : ''
                  }
                >
                  <Box component="span" sx={{ display: 'inline-block' }}>
                    <Button
                      ref={reticulumRemoveCategoryButtonRef}
                      color="error"
                      disabled={
                        editingReticulumCategory?.categoryId ===
                          DEFAULT_RETICULUM_CATEGORY_METADATA_ID &&
                        reticulumDefaultCategoryHasProtectedChannels
                      }
                      startIcon={<DeleteOutlineRoundedIcon />}
                      onClick={() => openReticulumCategoryDeleteConfirmation()}
                      sx={{ minHeight: 40, px: 1, textTransform: 'none' }}
                    >
                      Remove category
                    </Button>
                  </Box>
                </Tooltip>
              </Box>
              <Box
                sx={{
                  display: 'flex',
                  gap: 1,
                  justifyContent: 'flex-end',
                  width: { xs: '100%', sm: 'auto' },
                }}
              >
                <Button
                  onClick={closeReticulumCategoryDialog}
                  sx={{ ...reticulumSecondaryButtonSx, minHeight: 40 }}
                >
                  Cancel
                </Button>
                <Button
                  variant="contained"
                  onClick={() => void saveReticulumCategory()}
                  sx={{
                    ...reticulumPrimaryButtonSx,
                    minHeight: 40,
                    minWidth: 140,
                  }}
                >
                  Save changes
                </Button>
              </Box>
            </DialogActions>
          </>
        )}
      </Dialog>

      <Popover
        anchorEl={reticulumNameEmojiPicker?.anchorEl}
        anchorOrigin={{ horizontal: 'right', vertical: 'bottom' }}
        onClose={closeReticulumNameEmojiPicker}
        open={Boolean(reticulumNameEmojiPicker)}
        PaperProps={{
          sx: {
            backgroundColor: 'background.paper',
            border: '1px solid',
            borderColor: 'divider',
            borderRadius: '10px',
            boxShadow: '0 18px 48px rgba(0, 0, 0, 0.45)',
            overflow: 'hidden',
          },
        }}
        transformOrigin={{ horizontal: 'right', vertical: 'top' }}
      >
        <EmojiPicker
          autoFocusSearch
          emojiStyle={EmojiStyle.NATIVE}
          height={390}
          onEmojiClick={appendReticulumNameEmoji}
          previewConfig={{ showPreview: false }}
          searchPlaceHolder="Find an emoji"
          theme={Theme.DARK}
          width={340}
        />
      </Popover>

      {isMobile ? (
        // Phones: a full-screen panel with the shared header, like Calendar.
        <Dialog
          fullScreen
          open={reticulumAdminKeysOpen}
          onClose={closeReticulumAdminKeys}
          PaperProps={{
            sx: {
              backgroundImage: 'none',
              bgcolor: 'background.paper',
              paddingBottom: SAFE_AREA_BOTTOM,
              paddingTop: SAFE_AREA_TOP,
            },
          }}
        >
          <MobilePanelHeader
            icon={<SecurityRoundedIcon />}
            title={t('group:admin_space.title', {
              postProcess: 'capitalizeFirstChar',
            })}
            onClose={closeReticulumAdminKeys}
          />
          <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
            {reticulumAdminKeysBody}
          </Box>
        </Dialog>
      ) : (
        <Popover
          anchorEl={reticulumAdminAnchorEl}
          anchorPosition={
            reticulumAdminAnchorPosition
              ? {
                  left: reticulumAdminAnchorPosition.left,
                  top: reticulumAdminAnchorPosition.top,
                }
              : undefined
          }
          anchorOrigin={{ horizontal: 'center', vertical: 'bottom' }}
          anchorReference={
            reticulumAdminAnchorPosition ? 'anchorPosition' : 'anchorEl'
          }
          onClose={() => {
            setReticulumAdminAnchorEl(null);
            setReticulumAdminAnchorPosition(null);
          }}
          open={Boolean(reticulumAdminAnchorEl || reticulumAdminAnchorPosition)}
          hideBackdrop
          disableAutoFocus
          disableEnforceFocus
          slotProps={{
            root: { sx: { pointerEvents: 'none' } },
            paper: {
              className: 'reticulum-admin-popover-paper',
              sx: {
                backgroundColor: `${theme.palette.background.surface} !important`,
                boxSizing: 'border-box',
                maxWidth: 'calc(100vw - 24px) !important',
                minWidth: '0 !important',
                pointerEvents: 'auto',
                width: '390px !important',
              },
            },
          }}
          PaperProps={{
            className: 'reticulum-admin-popover-paper',
            ref: reticulumAdminPopoverRef,
            sx: {
              backgroundColor: `${theme.palette.background.surface} !important`,
              border: `1px solid ${alpha(theme.palette.divider, 0.82)}`,
              borderRadius: '10px',
              boxShadow:
                theme.palette.mode === 'dark'
                  ? `0 18px 44px ${alpha(theme.palette.common.black, 0.48)}, 0 1px 0 ${alpha(theme.palette.common.white, 0.05)}`
                  : `0 18px 44px ${alpha(theme.palette.common.black, 0.16)}, 0 1px 0 ${alpha(theme.palette.common.white, 0.72)}`,
              mt: 1,
              overflowX: 'hidden',
              overflowY: 'auto',
              maxWidth: 'calc(100vw - 24px)',
              width: '390px !important',
            },
          }}
          transformOrigin={{ horizontal: 'center', vertical: 'top' }}
        >
          <Box
            sx={{
              backgroundColor: theme.palette.background.surface,
              boxSizing: 'border-box',
              position: 'relative',
              // Follow the paper; a fixed 390px box was clipped on phones.
              width: '100%',
              zIndex: 1,
            }}
          >
            {reticulumAdminKeysBody}
          </Box>
        </Popover>
      )}

      {(isResizingQManager || isOpenQManager === true) && (
        <Portal>
          {isResizingQManager && (
            <Box
              aria-hidden
              sx={{
                backgroundColor: 'transparent',
                inset: 0,
                pointerEvents: 'auto',
                position: 'fixed',
                zIndex: 1399,
              }}
            />
          )}

          {isOpenQManager === true && (
            <Rnd
              position={isMobile ? { x: 0, y: 0 } : qManagerPosition}
              size={
                isMobile
                  ? { width: windowSize.width, height: windowSize.height }
                  : qManagerSize
              }
              minWidth={isMobile ? 0 : Q_MANAGER_MIN_WIDTH}
              minHeight={isMobile ? 0 : Q_MANAGER_MIN_HEIGHT}
              maxWidth={isMobile ? windowSize.width : maxQManagerWidth}
              maxHeight={isMobile ? windowSize.height : maxQManagerHeight}
              bounds="window"
              disableDragging
              enableResizing={
                !isMobile && isOpenQManager === true && !hideView
                  ? {
                      top: false,
                      left: true,
                      topLeft: false,
                      topRight: false,
                      right: true,
                      bottom: true,
                      bottomLeft: false,
                      bottomRight: true,
                    }
                  : false
              }
              resizeHandleStyles={{
                top: { height: 24, top: -12, zIndex: 25, cursor: 'ns-resize' },
                left: { width: 24, left: -12, zIndex: 25, cursor: 'ew-resize' },
                topLeft: {
                  width: 28,
                  height: 28,
                  left: -14,
                  top: -14,
                  zIndex: 25,
                  cursor: 'nwse-resize',
                },
              }}
              resizeHandleWrapperStyle={{ pointerEvents: 'auto' }}
              onResizeStart={handleQManagerResizeStart}
              onResize={handleQManagerResize}
              onResizeStop={handleQManagerResizeStop}
              style={{
                // On GO mobile, chat runs with desktopViewMode="chat" so
                // hideView is always true — that must not hide an explicitly
                // opened Files / Q-Manager sheet.
                display:
                  isOpenQManager === true && (!hideView || isMobile)
                    ? 'block'
                    : 'none',
                position: 'fixed',
                zIndex: 1400,
              }}
            >
              <Box
                sx={{
                  backgroundColor: `color-mix(in srgb, ${theme.palette.background.surface} 68%, #000)`,
                  border: `1px solid ${alpha(theme.palette.divider, 0.82)}`,
                  borderRadius: '10px',
                  boxShadow:
                    theme.palette.mode === 'dark'
                      ? `0 20px 50px ${alpha(theme.palette.common.black, 0.48)}, 0 1px 0 ${alpha(theme.palette.common.white, 0.05)}`
                      : `0 18px 44px ${alpha(theme.palette.common.black, 0.16)}, 0 1px 0 ${alpha(theme.palette.common.white, 0.72)}`,
                  display: 'flex',
                  flexDirection: 'column',
                  height: '100%',
                  maxWidth: '100vw',
                  overflow: 'hidden',
                  position: 'relative',
                  width: '100%',
                  ...(isMobile
                    ? {
                        // Full-screen on mobile, like Calendar: square edges,
                        // the panel colour, header clear of the status bar.
                        backgroundColor: theme.palette.background.paper,
                        border: 0,
                        borderRadius: 0,
                        boxShadow: 'none',
                        paddingTop: SAFE_AREA_TOP,
                        paddingBottom: SAFE_AREA_BOTTOM,
                      }
                    : {
                        border: `1px solid ${alpha(theme.palette.divider, 0.82)}`,
                        borderBottom: 'none',
                        borderRadius: '8px 8px 0 0',
                        boxShadow:
                          theme.palette.mode === 'dark'
                            ? `0 -18px 46px ${alpha(theme.palette.common.black, 0.46)}, 0 -1px 0 ${alpha(theme.palette.common.white, 0.05)}`
                            : `0 -14px 36px ${alpha(theme.palette.common.black, 0.16)}, 0 -1px 0 ${alpha(theme.palette.common.white, 0.72)}`,
                        maxHeight: `calc(100dvh - ${appHeighOffsetPx})`,
                        minHeight: Q_MANAGER_MIN_HEIGHT,
                        minWidth: Q_MANAGER_MIN_WIDTH,
                      }),
                }}
              >
                {isMobile ? (
                  <MobilePanelHeader
                    icon={<FolderRoundedIcon />}
                    title={t('group:panel.files', {
                      postProcess: 'capitalizeFirstChar',
                    })}
                    onClose={() => setIsOpenQManager(false)}
                  />
                ) : (
                  <Box
                    sx={{
                      alignItems: 'center',
                      backgroundColor:
                        theme.palette.mode === 'dark'
                          ? alpha(theme.palette.background.default, 0.58)
                          : alpha(theme.palette.background.paper, 0.72),
                      borderBottom: `1px solid ${alpha(theme.palette.divider, 0.72)}`,
                      display: 'flex',
                      flex: `0 0 ${Q_MANAGER_HEADER_HEIGHT}px`,
                      gap: 1,
                      height: `${Q_MANAGER_HEADER_HEIGHT}px`,
                      justifyContent: 'space-between',
                      padding: '0 8px 0 12px',
                    }}
                  >
                    <Box
                      sx={{
                        alignItems: 'center',
                        display: 'flex',
                        gap: 1,
                        minWidth: 0,
                      }}
                    >
                      <Box
                        aria-hidden
                        sx={{
                          backgroundColor: theme.palette.primary.main,
                          borderRadius: '999px',
                          boxShadow: `0 0 0 3px ${alpha(theme.palette.primary.main, 0.16)}`,
                          flexShrink: 0,
                          height: 8,
                          width: 8,
                        }}
                      />
                      <Typography
                        noWrap
                        sx={{
                          color: theme.palette.text.primary,
                          fontFamily: 'Inter',
                          fontSize: '14px',
                          fontWeight: 700,
                        }}
                      >
                        Q-Manager
                      </Typography>
                    </Box>

                    <ButtonBase
                      onClick={() => {
                        setIsOpenQManager(false);
                      }}
                      sx={{
                        alignItems: 'center',
                        borderRadius: '8px',
                        color: theme.palette.text.secondary,
                        display: 'inline-flex',
                        height: 30,
                        justifyContent: 'center',
                        transition:
                          'background-color 0.18s ease, color 0.18s ease',
                        width: 30,
                        '&:hover': {
                          backgroundColor: alpha(
                            theme.palette.text.primary,
                            0.08
                          ),
                          color: theme.palette.text.primary,
                        },
                      }}
                    >
                      <CloseIcon
                        sx={{
                          color: 'currentColor',
                          fontSize: 20,
                        }}
                      />
                    </ButtonBase>
                  </Box>
                )}

                <Box sx={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
                  <AppViewerContainer
                    customHeight="100%"
                    app={{
                      name: 'Q-Manager',
                      path: `?groupId=${selectedGroup}`,
                      service: 'APP',
                      tabId: '5558588',
                    }}
                    hide={false}
                    isDevMode={false}
                    isSelected
                    outsideStrip
                    ref={iframeRef}
                  />
                </Box>
              </Box>
            </Rnd>
          )}
        </Portal>
      )}

      <LoadingSnackbar
        open={
          isReticulumModeResolved &&
          !isReticulumModeDetected &&
          !reticulumChatEnabled &&
          isLoading
        }
        info={{
          message: t('core:loading.chat', {
            postProcess: 'capitalizeFirstChar',
          }),
        }}
      />

      <Dialog
        fullWidth
        maxWidth={false}
        open={isReticulumHiddenUsersDialogOpen}
        onClose={closeReticulumHiddenUsersDialog}
        PaperProps={{
          sx: {
            ...reticulumDialogPaperSx,
            boxSizing: 'border-box',
            m: 2,
            maxHeight: 'min(560px, calc(100vh - 32px))',
            maxWidth: 'calc(100vw - 32px)',
            overflow: 'hidden',
            width: 500,
          },
        }}
      >
        <DialogTitle
          sx={{
            ...reticulumDialogTitleSx,
            alignItems: 'center',
            borderBottom: '1px solid',
            borderColor: 'divider',
            display: 'flex',
            justifyContent: 'space-between',
          }}
        >
          <Box sx={{ alignItems: 'center', display: 'flex', gap: 1.25 }}>
            <VisibilityOffRoundedIcon sx={{ color: 'text.secondary' }} />
            Hidden Members
          </Box>
          <IconButton
            aria-label="Close hidden members"
            disabled={Boolean(reticulumUnhidingAddress)}
            onClick={() => {
              setIsReticulumHiddenUsersDialogOpen(false);
              setReticulumHiddenUsersError('');
            }}
            size="small"
            sx={{ color: 'text.secondary' }}
          >
            <CloseIcon />
          </IconButton>
        </DialogTitle>
        <DialogContent
          sx={{
            display: 'flex',
            flexDirection: 'column',
            minHeight: 160,
            overflowY: 'auto',
            px: { xs: 2.5, sm: 3.5 },
            py: 2.5,
          }}
        >
          <Typography
            sx={{
              color: 'text.secondary',
              fontSize: 14,
              lineHeight: '20px',
              mb: 2,
            }}
          >
            People hidden in {selectedGroupName || 'this group'} stay out of
            this group&apos;s Reticulum chat until you unhide them.
          </Typography>
          {reticulumHiddenUsersForSelectedGroup.length === 0 ? (
            <Box
              sx={{
                alignItems: 'center',
                border: '1px solid',
                borderColor: 'divider',
                borderRadius: '10px',
                color: 'text.secondary',
                display: 'flex',
                fontSize: 14,
                justifyContent: 'center',
                minHeight: 88,
              }}
            >
              No users hidden
            </Box>
          ) : (
            <Box
              sx={{
                border: '1px solid',
                borderColor: 'divider',
                borderRadius: '10px',
                overflow: 'hidden',
              }}
            >
              {reticulumHiddenUsersForSelectedGroup.map(
                ({ address, name }, index) => (
                  <Box
                    key={address}
                    sx={{
                      alignItems: 'center',
                      borderTop: index === 0 ? 'none' : '1px solid',
                      borderColor: 'divider',
                      display: 'flex',
                      gap: 1.5,
                      minHeight: 64,
                      px: 2,
                      py: 1,
                    }}
                  >
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography
                        sx={{
                          color: 'text.primary',
                          fontSize: 14,
                          fontWeight: 650,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {name}
                      </Typography>
                      {name !== address && (
                        <Typography
                          sx={{
                            color: 'text.secondary',
                            fontSize: 11,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {address}
                        </Typography>
                      )}
                    </Box>
                    <Tooltip title="Unhide">
                      <span>
                        <IconButton
                          aria-label={`Unhide ${name}`}
                          disabled={Boolean(reticulumUnhidingAddress)}
                          onClick={() => void unhideReticulumGroupUser(address)}
                          size="small"
                          sx={{ color: 'text.secondary' }}
                        >
                          {reticulumUnhidingAddress === address ? (
                            <CircularProgress size={18} />
                          ) : (
                            <VisibilityRoundedIcon sx={{ fontSize: 20 }} />
                          )}
                        </IconButton>
                      </span>
                    </Tooltip>
                  </Box>
                )
              )}
            </Box>
          )}
          {reticulumHiddenUsersError && (
            <Typography
              color="error"
              role="alert"
              sx={{ fontSize: 12.5, mt: 1 }}
            >
              {reticulumHiddenUsersError}
            </Typography>
          )}
        </DialogContent>
      </Dialog>

      <ReticulumDiscussionDialog
        adminsOnly={reticulumDiscussionReplyAdminsOnly}
        editAdminsOnly={isReticulumDiscussionEditAdminsOnly}
        canWrite={canWriteSelectedReticulumChannel}
        channelExpiryDurationMs={selectedReticulumChannelExpiryDurationMs}
        channelId={selectedReticulumChannelId}
        compressingGif={isCompressingReticulumDiscussionGif}
        files={reticulumDiscussionFiles}
        loading={isReticulumDiscussionLoading}
        membersWithNames={members}
        mentionSuggestions={reticulumMentionSuggestions}
        messages={reticulumDiscussionMessages}
        myAddress={myAddress}
        onClose={closeReticulumDiscussion}
        onDelete={deleteReticulumDiscussionMessage}
        onEdit={editReticulumDiscussionMessage}
        onReaction={handleReaction}
        onRemoveFile={removeReticulumDiscussionFile}
        onReplyToChange={setReticulumDiscussionReplyTo}
        onSelectFiles={insertReticulumDiscussionFiles}
        onSend={sendReticulumDiscussionReply}
        onTypingChange={noteReticulumComposerActivity}
        open={Boolean(reticulumDiscussionRootId)}
        preparingFile={isPreparingReticulumDiscussionFile}
        queuedReferences={tempChatReferences}
        reactionReferences={reticulumDiscussionReactions}
        replyCount={activeReticulumDiscussionReplyCount}
        replyTo={reticulumDiscussionReplyTo}
        reticulumGroupAvatarOwnerName={selectedGroupAvatarOwnerName}
        reticulumGroupDisplayName={selectedGroupName}
        reticulumMemberJoinedByAddress={reticulumMemberJoinedByAddress}
        reticulumMemberRolesByAddress={reticulumMemberRolesByAddress}
        reticulumMemberRolesReady={reticulumMemberRolesReadyForSelectedGroup}
        reticulumMentionUsers={reticulumMentionUsers}
        reticulumChannelLinkAccess={reticulumChannelLinkAccess}
        rootEventId={reticulumDiscussionRootId}
        openedFromEventId={reticulumDiscussionOpenedFrom}
        selectedGroup={selectedGroup}
      />

      {isGroupAvatarDialogOpen && canChangeAdminGroupAvatar && (
        <GroupAvatarAdminDialog
          balance={balance}
          currentAvatarName={selectedGroupAvatarOwnerName}
          groupId={Number(selectedGroup)}
          groupName={selectedGroupName}
          myAddress={myAddress}
          myName={myName}
          onClose={() => setIsGroupAvatarDialogOpen(false)}
          open
        />
      )}

      {reticulumChatEnabled && (
        <GroupAvatar
          balance={balance}
          dialogOpen={isGroupAvatarDialogOpen && !canChangeAdminGroupAvatar}
          externalOnly
          groupId={selectedGroup}
          myName={myName}
          onDialogClose={() => setIsGroupAvatarDialogOpen(false)}
          setInfoSnack={setInfoSnack}
          setOpenSnack={setOpenSnack}
        />
      )}

      <CustomizedSnackbars
        open={openSnack}
        setOpen={setOpenSnack}
        info={infoSnack}
        setInfo={setInfoSnack}
      />
    </div>
  );
};
