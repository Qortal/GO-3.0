import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  Autocomplete,
  Box,
  Button,
  Chip,
  CircularProgress,
  createFilterOptions,
  IconButton,
  InputBase,
  TextField,
} from '@mui/material';
import { type Theme } from '@mui/material/styles';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import { useTranslation } from 'react-i18next';
import { FILES_AND_LINKS } from './followListedFiles';
import { type ListedChatFile } from './listedChatFile';
import {
  countKinds,
  findListed,
  LISTED_KINDS,
  type ListedItem,
  type ListedKind,
  type ListedPlace,
  sendersOf,
} from './listedFileItems';
import { type ListedAbout, ListedFilesRows } from './ListedFilesRows';
import { useChannelNames, useSenderNames } from './listedNames';
import { dayText } from './listedTimes';
import { useListedFiles } from './useListedFiles';

/** A button of words only: on the light theme's ground the blue is too pale. */
const wordsSx = (theme: Theme) => ({
  color:
    theme.palette.mode === 'light'
      ? theme.palette.text.primary
      : theme.palette.primary.main,
  fontWeight: 600,
  textTransform: 'none' as const,
});

const NO_NAMES: ReadonlyMap<string, string> = new Map();

/** Typing a name finds the others. */
const senderOptions = createFilterOptions<string>({ limit: 100 });

export type ListedFilesProps = {
  place: ListedPlace;
  myAddress: string;
  /** Names the chat knows already, by address. */
  knownNames?: ReadonlyMap<string, string>;
  /** What this account may read; when it changes, the list is read anew. */
  readerKey?: string;
  /** Goes to the message in the chat. */
  onShowInChat: (item: ListedItem) => void;
  /** The messages the chat can go to; absent: to every one. */
  canShowInChat?: (item: ListedItem) => boolean;
  /** Told how many there are; null while none is known. */
  onCount?: (count: number | null) => void;
  /** Closes the list, for what opens in another part of GO. */
  onLeave: () => void;
  /**
   * Shows a picture or video large, among the ones of these messages (oldest
   * first); tells whether it is on this device.
   */
  onOpenLarge: (
    file: ListedChatFile,
    messages: Record<string, unknown>[]
  ) => Promise<boolean>;
};

/**
 * What was shared in a chat, sorted by kind, each with its number: pictures
 * and videos, files, links, sounds, GIFs. From the messages on this device.
 */
export const ListedFiles = ({
  canShowInChat,
  knownNames = NO_NAMES,
  myAddress,
  onCount,
  onLeave,
  onOpenLarge,
  onShowInChat,
  place,
  readerKey,
}: ListedFilesProps) => {
  const { i18n, t } = useTranslation(['core', 'group']);
  const { further, items, lookFurtherBack, reachedAt, retry, status } =
    useListedFiles(FILES_AND_LINKS, place, myAddress, readerKey);
  const [chosenKind, setChosenKind] = useState<ListedKind | null>(null);
  const [query, setQuery] = useState('');
  const [person, setPerson] = useState<string | null>(null);
  const [scroller, setScroller] = useState<HTMLElement | null>(null);

  const senders = useMemo(
    () => sendersOf(items).map(({ address }) => address),
    [items]
  );
  const nameOf = useSenderNames(senders, knownNames);
  const channelNames = useChannelNames(
    place.type === 'group' && !place.channelId ? place.groupId : null
  );
  const found = useMemo(
    () => findListed(items, { nameOf, person, query }),
    [items, nameOf, person, query]
  );
  const counts = useMemo(() => countKinds(found), [found]);

  // Opens on the first kind that has something, and stays there.
  const firstKind = LISTED_KINDS.find((each) => counts[each] > 0) ?? null;
  useEffect(() => {
    setChosenKind((current) => current ?? firstKind);
  }, [firstKind]);
  const kind = chosenKind ?? firstKind ?? 'media';
  const shown = useMemo(
    () => found.filter((item) => item.kind === kind),
    [found, kind]
  );
  const count = items.length > 0 || status === 'ready' ? items.length : null;
  useEffect(() => {
    onCount?.(count);
  }, [count, onCount]);
  useEffect(() => {
    if (scroller) scroller.scrollTop = 0;
  }, [kind, person, query, scroller]);

  // What a swipe in the large view goes through: this kind, as it is found.
  const messages = useMemo(() => {
    const ofItems = new Map<string, Record<string, unknown>>();
    for (let index = shown.length - 1; index >= 0; index -= 1) {
      const item = shown[index];
      if (item.type === 'file') ofItems.set(item.eventId, item.message);
    }
    return [...ofItems.values()];
  }, [shown]);
  const about = useMemo<ListedAbout>(
    () => ({
      channelNameOf: (channelId) => channelNames.get(channelId) ?? '',
      leave: onLeave,
      nameOf,
      openLarge: (file) => onOpenLarge(file, messages),
      showInChat: (item) =>
        !canShowInChat || canShowInChat(item)
          ? () => onShowInChat(item)
          : undefined,
    }),
    [
      canShowInChat,
      channelNames,
      messages,
      nameOf,
      onLeave,
      onOpenLarge,
      onShowInChat,
    ]
  );

  const clearWithEscape = useCallback(
    (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !query || event.nativeEvent.isComposing) {
        return;
      }
      // The first Esc is for the search, not for what is around it.
      event.preventDefault();
      event.stopPropagation();
      setQuery('');
    },
    [query]
  );

  const isLoading = status === 'loading';
  let instead: ReactNode = null;
  if (shown.length === 0) {
    instead =
      status === 'failed' ? (
        <>
          {t('group:chat_files.list.failed')}
          <Button onClick={retry} sx={[wordsSx, { mt: 1 }]}>
            {t('group:message_item.try_again')}
          </Button>
        </>
      ) : isLoading ? (
        <CircularProgress
          aria-label={t('group:chat_files.list.reading')}
          size={24}
        />
      ) : query.trim() || person ? (
        t('group:chat_files.list.nothing_found')
      ) : (
        t('group:chat_files.list.empty')
      );
  }

  return (
    <>
      <InputBase
        endAdornment={
          query ? (
            <IconButton
              aria-label={t('group:message_item.clear_search', {
                postProcess: 'capitalizeFirstChar',
              })}
              edge="end"
              onClick={() => setQuery('')}
              sx={{ color: 'text.secondary' }}
            >
              <CloseRoundedIcon sx={{ fontSize: 18 }} />
            </IconButton>
          ) : undefined
        }
        inputProps={{
          'aria-label': t('group:chat_files.list.search'),
          enterKeyHint: 'search',
        }}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={clearWithEscape}
        placeholder={t('group:chat_files.list.search')}
        startAdornment={
          <SearchRoundedIcon
            sx={{ color: 'text.secondary', fontSize: 20, mr: 1 }}
          />
        }
        sx={{
          backgroundColor: 'background.default',
          border: '1px solid',
          borderColor: 'divider',
          borderRadius: '10px',
          flexShrink: 0,
          fontSize: 15,
          height: 42,
          mt: 1.25,
          mx: 1.5,
          px: 1.25,
          '&.Mui-focused': { borderColor: 'primary.main' },
        }}
        value={query}
      />
      <Box
        aria-label={t('group:chat_files.list.kinds_label')}
        role="group"
        sx={{
          display: 'flex',
          flexShrink: 0,
          flexWrap: 'wrap',
          gap: '6px',
          pt: 1.25,
          px: 1.5,
        }}
      >
        {LISTED_KINDS.map((each) => (
          <Chip
            aria-pressed={each === kind}
            clickable
            color={each === kind ? 'primary' : 'default'}
            key={each}
            label={
              <>
                {t(`group:chat_files.list.kinds.${each}`)}{' '}
                <Box component="span" sx={{ opacity: 0.75 }}>
                  {counts[each]}
                </Box>
              </>
            }
            onClick={() => setChosenKind(each)}
            sx={{
              fontSize: 13,
              fontWeight: 600,
              height: 34,
              ...(each !== kind && counts[each] === 0 && { opacity: 0.6 }),
              '& .MuiChip-label': { px: '10px' },
            }}
            variant={each === kind ? 'filled' : 'outlined'}
          />
        ))}
      </Box>
      {(senders.length > 1 || person) && (
        <Autocomplete
          clearText={t('group:chat_files.list.everyone')}
          filterOptions={senderOptions}
          getOptionLabel={nameOf}
          onChange={(_event, next) => setPerson(next)}
          options={
            person && !senders.includes(person) ? [person, ...senders] : senders
          }
          renderInput={(params) => (
            <TextField
              {...params}
              placeholder={t('group:chat_files.list.everyone')}
              slotProps={{
                htmlInput: {
                  ...params.inputProps,
                  'aria-label': t('group:chat_files.list.only_from'),
                },
              }}
              variant="standard"
            />
          )}
          renderOption={({ key: _key, ...props }, address) => (
            <li {...props} key={address}>
              {nameOf(address)}
            </li>
          )}
          sx={{
            flexShrink: 0,
            mt: 1,
            mx: 1.75,
            '& .MuiInputBase-root': { fontSize: 14 },
          }}
          value={person}
        />
      )}
      <Box
        ref={setScroller}
        sx={{
          flex: 1,
          minHeight: 0,
          mt: '6px',
          overflowX: 'hidden',
          overflowY: 'auto',
          overscrollBehavior: 'contain',
          position: 'relative',
        }}
      >
        {instead ? (
          <Box
            aria-live="polite"
            sx={{
              alignItems: 'center',
              color: 'text.secondary',
              display: 'flex',
              flexDirection: 'column',
              fontSize: 14,
              px: 3,
              py: 6,
              textAlign: 'center',
            }}
          >
            {instead}
          </Box>
        ) : (
          scroller && (
            <ListedFilesRows
              about={about}
              items={shown}
              key={kind}
              kind={kind}
              scroller={scroller}
            />
          )
        )}
      </Box>
      {status !== 'failed' && (
        <Box
          sx={{
            alignItems: 'center',
            borderColor: 'divider',
            borderTop: '1px solid',
            color: 'text.secondary',
            display: 'flex',
            flexShrink: 0,
            flexWrap: 'wrap',
            fontSize: 12.5,
            gap: '2px 8px',
            justifyContent: 'space-between',
            minHeight: 44,
            px: 1.75,
            py: '3px',
          }}
        >
          <Box aria-live="polite" component="span">
            {isLoading
              ? t('group:chat_files.list.reading')
              : further === 'looking'
                ? t('group:chat_files.list.looking')
                : further === 'nothing'
                  ? t('group:chat_files.list.nothing_older')
                  : reachedAt !== null
                    ? t('group:chat_files.list.reached', {
                        day: dayText(reachedAt, i18n.language),
                      })
                    : ''}
          </Box>
          {place.type === 'group' && !place.discussionOf && !isLoading && (
            <Button
              disabled={further === 'looking'}
              onClick={lookFurtherBack}
              sx={[wordsSx, { fontSize: 13, minWidth: 0, px: 1 }]}
            >
              {t('group:chat_files.list.further')}
            </Button>
          )}
        </Box>
      )}
    </>
  );
};
