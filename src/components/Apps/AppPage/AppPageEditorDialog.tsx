import {
  ReactNode,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Alert,
  alpha,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogContent,
  IconButton,
  Tab,
  Tabs,
  TextField,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import ErrorOutlineRoundedIcon from '@mui/icons-material/ErrorOutlineRounded';
import ImageRoundedIcon from '@mui/icons-material/ImageRounded';
import { useTranslation } from 'react-i18next';
import LogoSelected from '../../../assets/svgs/LogoSelected.svg';
import { getBaseApiReact, QORTAL_APP_CONTEXT } from '../../../App';
import { getFee } from '../../../background/background';
import { useQdnAvatar } from '../../../lib/qdnAvatars';
import { bytesToDataUrl } from '../../../lib/qdnAvatars/imageBytes';
import { BACK_PRIORITY, useAndroidBack } from '../../../utils/androidBack';
import { useCloseWithGoWindows } from '../../../utils/closeGoWindows';
import { executeEvent } from '../../../utils/events';
import { SAFE_AREA_BOTTOM, SAFE_AREA_TOP } from '../../../utils/mobileSafeArea';
import { applyPublishedOwnAvatar } from '../../../utils/ownQdnAvatarPublish';
import { LeavePublishDialog } from '../LeavePublishDialog';
import {
  checkShotsCurrent,
  draftsFromManifest,
  heldAfterPublish,
  sameShotDrafts,
  uploadsFromDrafts,
} from './appPageDrafts';
import {
  APP_LINK_KINDS,
  APP_PAGE_LIMITS,
  AppPageData,
  EMPTY_APP_PAGE,
  isAppPageEmpty,
  normalizeAppLink,
  sameAppPage,
  SHOT_LIMITS,
  ShotsManifest,
  suggestNextVersion,
} from './appPageData';
import {
  AppPageEdit,
  appPageEditKey,
  endAppPagePublish,
  keepAppPageEdit,
  startAppPagePublish,
  takeAppPageEdit,
} from './appPageEdits';
import { appPageErrorText } from './appPageErrors';
import {
  AppPageError,
  fetchShotsManifest,
  findAppPageResources,
  publishAppIcon,
  publishAppPage,
  publishAppShots,
} from './appPageQdn';
import { blobBytes } from './blobBytes';
import { ScreenshotsEditor, ShotDraft } from './ScreenshotsEditor';
import { encodeSquareIcon, MAX_IMAGE_FILE_BYTES } from './screenshotImage';
import { accentButtonSx, accentText } from '../publishStyles';

export type EditorTab = 'page' | 'screenshots' | 'icon';
type PartState = 'waiting' | 'working' | 'done' | 'failed';

const TABS: EditorTab[] = ['page', 'screenshots', 'icon'];

export interface EditorSaved {
  page?: AppPageData;
  shots?: ShotDraft[];
  icon?: boolean;
}

const capital = { postProcess: 'capitalizeFirstChar' } as const;

const isShotsChanged = (cause: unknown) =>
  (cause as AppPageError)?.code === 'SHOTS_CHANGED';

/**
 * Changes an app's page: its text, version and links, its screenshots and its
 * icon. Each changed part is a publish of its own; the app's files aren't
 * touched. What belongs to the app itself (title, description, category,
 * tags) changes with Update: publishing it again from here would need all of
 * its files in memory, twice.
 */
export const AppPageEditorDialog = ({
  open,
  initialTab,
  app,
  page,
  shots,
  shotsVersion,
  savedShots = null,
  pageUnreadable = false,
  shotsUnreadable = false,
  pageLoading = false,
  shotsLoading = false,
  account,
  ownAddress,
  onClose,
  onSaved,
  onUpdateApp,
}: {
  open: boolean;
  initialTab: EditorTab;
  app: any;
  page: AppPageData | null;
  shots: ShotsManifest | null;
  shotsVersion?: string;
  /** Screenshots just published from here, newer than what the node lists. */
  savedShots?: ShotDraft[] | null;
  /** The node lists a page text it couldn't read: editing it would wipe it. */
  pageUnreadable?: boolean;
  /** The same for the screenshots. */
  shotsUnreadable?: boolean;
  /**
   * The page text is still loading: it can't be edited or published yet,
   * or what the empty fields hold would replace it.
   */
  pageLoading?: boolean;
  /** The same for the screenshots. */
  shotsLoading?: boolean;
  /** The account's address: an edit put away is kept for it alone. */
  account?: string;
  /** Given when the app's name is the account's own picture too. */
  ownAddress?: string;
  onClose: () => void;
  onSaved: (saved: EditorSaved) => void;
  /** Opens the publish form for the app. */
  onUpdateApp?: () => void;
}) => {
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down('md'));
  const { t } = useTranslation(['core']);
  const { show } = useContext(QORTAL_APP_CONTEXT);
  const titleId = useId();
  const hintId = useId();
  const ref = useMemo(
    () => ({ service: app?.service || 'APP', name: app?.name || '' }),
    [app?.service, app?.name]
  );
  const appTitle = app?.metadata?.title || app?.name || '';

  const [tab, setTab] = useState<EditorTab>(initialTab);
  const [pageDraft, setPageDraftState] = useState<AppPageData>(
    page || EMPTY_APP_PAGE
  );
  // The screenshots read again here, after they were replaced on the node.
  const [freshShots, setFreshShots] = useState<{
    manifest: ShotsManifest | null;
    version: string;
  } | null>(null);
  const [reloadingShots, setReloadingShots] = useState(false);
  const [shotsReplaced, setShotsReplaced] = useState(false);
  // What the screenshots are now: the ones read again, the ones just saved,
  // or the node's.
  const baseShots = useMemo(
    () =>
      freshShots
        ? draftsFromManifest(
            getBaseApiReact(),
            ref,
            freshShots.manifest,
            freshShots.version
          )
        : savedShots ||
          draftsFromManifest(getBaseApiReact(), ref, shots, shotsVersion),
    [freshShots, ref, savedShots, shots, shotsVersion]
  );
  const [shotDrafts, setShotDraftsState] = useState<ShotDraft[]>(baseShots);
  // Parts the user changed since opening: the rest follow late-loading data.
  const pageTouched = useRef(false);
  const shotsTouched = useRef(false);
  const setPageDraft = (patch: Partial<AppPageData>) => {
    pageTouched.current = true;
    setPageDraftState((value) => ({ ...value, ...patch }));
  };
  const setShotDrafts = (value: ShotDraft[]) => {
    shotsTouched.current = true;
    setShotDraftsState(value);
  };
  const [icon, setIcon] = useState<{ blob: Blob; url: string } | null>(null);
  const { src: currentIcon } = useQdnAvatar(ref.name, { priority: 'high' });
  const [iconFailed, setIconFailed] = useState(false);
  useEffect(() => setIconFailed(false), [currentIcon]);
  const iconInput = useRef<HTMLInputElement>(null);

  const [error, setError] = useState('');
  const [unitFee, setUnitFee] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [progress, setProgress] = useState<
    Partial<Record<EditorTab, PartState>>
  >({});
  // The check before the fee is running: Publish waits for it.
  const [checking, setChecking] = useState(false);
  const checkingRef = useRef(false);
  // Counts openings and closings: work started before one changes nothing.
  const sessionRef = useRef(0);
  // What Close asks about: just leaving, or leaving for the publish form.
  const [asking, setAsking] = useState<'close' | 'update' | null>(null);
  // Closed, or gone with the app's page: what isn't published is kept.
  const awayRef = useRef(!open);
  const editKey = appPageEditKey(account, ref);

  // A fresh start each time the dialog opens.
  useEffect(() => {
    sessionRef.current += 1;
    checkingRef.current = false;
    setChecking(false);
    setReloadingShots(false);
    setAsking(null);
    if (!open) return;
    setTab(initialTab);
    // Still publishing: go on from there.
    if (savingRef.current) return;
    // Put away by something else, or left by a publish that failed.
    const kept = takeAppPageEdit(editKey);
    pageTouched.current = !!kept?.page;
    shotsTouched.current = !!kept?.shots;
    setPageDraftState(kept?.page || page || EMPTY_APP_PAGE);
    if (!kept) setFreshShots(null);
    setShotsReplaced(!!kept?.shotsReplaced);
    // The node's or the saved ones: what was read again last time is gone.
    setShotDraftsState(
      kept?.shots ||
        savedShots ||
        draftsFromManifest(getBaseApiReact(), ref, shots, shotsVersion)
    );
    setIcon(kept?.icon ?? null);
    setError(kept?.error ?? '');
    setProgress({});
    // Only on opening: later prop changes must not wipe the edits.
  }, [open]);
  useEffect(() => {
    awayRef.current = !open;
    return () => {
      awayRef.current = true;
    };
  }, [open]);

  // The page or screenshots arrived after opening: start from them, unless
  // the user already changed that part.
  useEffect(() => {
    if (open && !pageTouched.current) setPageDraftState(page || EMPTY_APP_PAGE);
  }, [open, page]);
  useEffect(() => {
    if (open && !shotsTouched.current) setShotDraftsState(baseShots);
  }, [open, baseShots]);

  // Shown before the question; asking for it again is what counts.
  useEffect(() => {
    if (!open || unitFee !== null) return undefined;
    let alive = true;
    getFee('ARBITRARY')
      .then((fee) => alive && setUnitFee(Number(fee.fee)))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [open, unitFee]);

  const linkErrors = APP_LINK_KINDS.filter(
    (kind) =>
      pageDraft.links[kind]?.trim() && !normalizeAppLink(pageDraft.links[kind])
  );
  // A part the node couldn't read, or hasn't sent yet, is never published:
  // it would replace the real one with what the empty editor holds.
  const pageChanged =
    !pageUnreadable && !pageLoading && !sameAppPage(pageDraft, page);
  const shotsBusy = shotsLoading || reloadingShots;
  const shotsChanged =
    !shotsUnreadable && !shotsBusy && !sameShotDrafts(shotDrafts, baseShots);
  const versionPartChanged =
    pageDraft.version.trim() !== (page?.version || '').trim() ||
    pageDraft.whatsNew.trim() !== (page?.whatsNew || '').trim();
  const parts: EditorTab[] = [
    ...(pageChanged ? (['page'] as const) : []),
    ...(shotsChanged ? (['screenshots'] as const) : []),
    ...(icon ? (['icon'] as const) : []),
  ];

  const partLabel = (part: EditorTab) =>
    t(`core:app_page.edit.part_${part}`, capital);
  const errorText = (cause: unknown) => appPageErrorText(t, cause);

  // Told by what was changed, not by `parts`: those are empty while a part
  // loads again, and what was typed is still there.
  const pageUnsaved =
    pageTouched.current && (pageLoading || !sameAppPage(pageDraft, page));
  const shotsUnsaved =
    shotsTouched.current &&
    (shotsBusy || !sameShotDrafts(shotDrafts, baseShots));
  const unsaved = (sent?: Set<EditorTab>): AppPageEdit => ({
    ...(pageUnsaved && !sent?.has('page') ? { page: pageDraft } : {}),
    ...(shotsUnsaved && !sent?.has('screenshots') ? { shots: shotDrafts } : {}),
    ...(icon && !sent?.has('icon') ? { icon } : {}),
  });

  const leaveFor = (reason: 'close' | 'update') => {
    awayRef.current = true;
    onClose();
    if (reason === 'update') onUpdateApp?.();
  };
  const requestClose = (reason: 'close' | 'update' = 'close') => {
    // A publish goes on behind the page.
    if ((pageUnsaved || shotsUnsaved || icon) && !savingRef.current)
      setAsking(reason);
    else leaveFor(reason);
  };
  useAndroidBack(
    () => {
      if (asking) setAsking(null);
      else requestClose();
      return true;
    },
    { priority: BACK_PRIORITY.dialog, enabled: open }
  );
  useCloseWithGoWindows(open, () => {
    awayRef.current = true;
    // While it publishes, what fails is kept once that is known.
    if (!savingRef.current) keepAppPageEdit(editKey, unsaved());
    onClose();
  });

  const save = async () => {
    if (parts.length === 0 || linkErrors.length) return;
    if (checkingRef.current || savingRef.current) return;
    // Closed and opened again while this waits: that opening is over.
    const session = sessionRef.current;
    const isOver = () => session !== sessionRef.current;
    setError('');
    setShotsReplaced(false);
    // Before the fee: screenshots read back from a set replaced since, or
    // that the node can't confirm, stop it.
    let fee: { fee: string };
    checkingRef.current = true;
    setChecking(true);
    try {
      if (parts.includes('screenshots')) {
        await checkShotsCurrent(getBaseApiReact(), ref, shotDrafts);
      }
      if (isOver()) return;
      fee = await getFee('ARBITRARY');
    } catch (cause) {
      // The node can't be reached: say so, rather than act as if cancelled.
      if (isOver()) return;
      setShotsReplaced(isShotsChanged(cause));
      setError(errorText(cause));
      return;
    } finally {
      if (!isOver()) {
        checkingRef.current = false;
        setChecking(false);
      }
    }
    if (isOver()) return;
    savingRef.current = true;
    try {
      await show({
        message: t('core:app_page.edit.confirm', {
          parts: parts.map(partLabel).join(', '),
          ...capital,
        }),
        publishFee: `${(Number(fee.fee) * parts.length).toFixed(2)} QORT`,
      });
    } catch {
      savingRef.current = false;
      if (awayRef.current) keepAppPageEdit(editKey, unsaved());
      return;
    }
    startAppPagePublish(editKey);
    setSaving(true);
    setProgress(Object.fromEntries(parts.map((part) => [part, 'waiting'])));
    const saved: EditorSaved = {};
    const sent = new Set<EditorTab>();
    let failure = '';
    let replaced = false;

    const step = async (part: EditorTab, run: () => Promise<void>) => {
      if (failure || !parts.includes(part)) return;
      setProgress((value) => ({ ...value, [part]: 'working' }));
      try {
        await run();
        sent.add(part);
        setProgress((value) => ({ ...value, [part]: 'done' }));
        // Each part at once: the next one can take a while, or fail.
        onSaved(saved);
      } catch (cause) {
        failure = errorText(cause);
        setProgress((value) => ({ ...value, [part]: 'failed' }));
        setError(failure);
        replaced = part === 'screenshots' && isShotsChanged(cause);
        setShotsReplaced(replaced);
      }
    };

    await step('page', async () => {
      const appSignature = app?.latestSignature || page?.appSignature || '';
      const next: AppPageData = {
        ...pageDraft,
        appSignature: versionPartChanged
          ? appSignature
          : page?.appSignature || appSignature,
      };
      await publishAppPage(ref, next);
      saved.page = { ...next, updated: Date.now() };
      pageTouched.current = false;
    });
    await step('screenshots', async () => {
      // Checked again: the set may have been replaced since the fee.
      const uploads = await uploadsFromDrafts(
        getBaseApiReact(),
        ref,
        shotDrafts
      );
      await publishAppShots(ref, uploads);
      // Held as pictures under their new files: a second change, or a
      // retry of a later part, reads none of them back by an old name.
      const { held, move } = heldAfterPublish(shotDrafts, uploads);
      saved.shots = held;
      setFreshShots(null);
      setShotDraftsState(move);
    });
    await step('icon', async () => {
      await publishAppIcon(ref, icon.blob);
      saved.icon = true;
      // The node hands out the old picture for a while.
      const bytes = await blobBytes(icon.blob);
      void applyPublishedOwnAvatar(
        ref.name,
        bytesToDataUrl(bytes.slice().buffer, icon.blob.type || 'image/webp'),
        ownAddress
      );
      setIcon(null);
    });

    savingRef.current = false;
    setSaving(false);
    const away = awayRef.current;
    endAppPagePublish(
      editKey,
      failure && away
        ? { ...unsaved(sent), error: failure, shotsReplaced: replaced }
        : undefined
    );
    if (!failure) {
      executeEvent('openGlobalSnackBar', {
        type: 'success',
        message: t('core:app_page.edit.saved', capital),
      });
      if (!away) onClose();
      return;
    }
    // What's left is there to publish again, also when the page editor was
    // closed meanwhile.
    if (away) {
      executeEvent('openGlobalSnackBar', { type: 'error', message: failure });
    }
  };

  // Reads the screenshots again; the pictures added here stay, after them.
  // Dropped when the dialog was closed meanwhile.
  const reloadShots = async () => {
    const session = sessionRef.current;
    setError('');
    setShotsReplaced(false);
    setReloadingShots(true);
    try {
      const base = getBaseApiReact();
      const resources = await findAppPageResources(base, ref);
      const manifest = resources.shots
        ? await fetchShotsManifest(base, ref)
        : null;
      if (session !== sessionRef.current) return;
      if (resources.shots && !manifest) {
        throw new AppPageError('SHOT_UNAVAILABLE');
      }
      const version = resources.shots?.signature || '';
      const added = shotDrafts.filter(
        (shot) => !shot.id.startsWith('existing-')
      );
      const published = draftsFromManifest(base, ref, manifest, version);
      setFreshShots({ manifest, version });
      // Published ones make way for the added ones over the limit.
      setShotDraftsState([
        ...published.slice(0, Math.max(0, SHOT_LIMITS.count - added.length)),
        ...added.slice(0, SHOT_LIMITS.count),
      ]);
      shotsTouched.current = added.length > 0;
    } catch (cause) {
      if (session !== sessionRef.current) return;
      setShotsReplaced(true);
      setError(errorText(cause));
    } finally {
      if (session === sessionRef.current) setReloadingShots(false);
    }
  };

  const pickIcon = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    const refuse = (key: string) =>
      setError(t(key, { name: file.name, ...capital }));
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      refuse('core:app_page.screenshots.not_an_image');
      return;
    }
    if (file.size > MAX_IMAGE_FILE_BYTES) {
      refuse('core:app_page.screenshots.too_big');
      return;
    }
    try {
      const blob = await encodeSquareIcon(file);
      if (icon) URL.revokeObjectURL(icon.url);
      setIcon({ blob, url: URL.createObjectURL(blob) });
    } catch {
      refuse('core:app_page.screenshots.not_an_image');
    }
  };

  const field = (
    key: 'about' | 'whatsNew',
    label: string,
    limit: number,
    rows: number
  ) => (
    <TextField
      disabled={saving}
      fullWidth
      helperText={t('core:app_page.reviews.characters', {
        length: pageDraft[key].length,
        limit,
      })}
      inputProps={{ maxLength: limit }}
      label={label}
      minRows={rows}
      multiline
      onChange={(event) =>
        setPageDraft({ [key]: event.target.value.slice(0, limit) })
      }
      value={pageDraft[key]}
    />
  );

  // In place of a part's fields while the node's copy of it is on its way.
  const loadingNote = (
    <Box
      role="status"
      sx={{ alignItems: 'center', display: 'flex', gap: 1.5, pt: 2 }}
    >
      <CircularProgress size={18} />
      <Typography sx={{ color: 'text.secondary', fontSize: '14px' }}>
        {t('core:loading.generic', capital)}
      </Typography>
    </Box>
  );
  const note = (severity: 'info' | 'warning', children: ReactNode) => (
    <Alert
      severity={severity}
      sx={{ borderRadius: '12px', fontSize: '14px', lineHeight: 1.45 }}
    >
      {children}
    </Alert>
  );
  const stack = { display: 'flex', flexDirection: 'column', gap: 2 } as const;

  const pageFields = (
    <Box sx={stack}>
      {field(
        'about',
        t('core:app_page.edit.about', capital),
        APP_PAGE_LIMITS.about,
        5
      )}
      <Box sx={{ alignItems: 'flex-start', display: 'flex', gap: 1 }}>
        <TextField
          disabled={saving}
          helperText={t('core:app_page.edit.version_hint', capital)}
          inputProps={{
            autoCapitalize: 'none',
            maxLength: APP_PAGE_LIMITS.version,
          }}
          label={t('core:app_page.details.version', capital)}
          onChange={(event) => setPageDraft({ version: event.target.value })}
          sx={{ flex: 1, maxWidth: 220 }}
          value={pageDraft.version}
        />
        {page?.version && pageDraft.version.trim() === page.version.trim() && (
          <Button
            disabled={saving}
            onClick={() =>
              setPageDraft({ version: suggestNextVersion(page.version) })
            }
            sx={{
              ...accentButtonSx,
              minHeight: 44,
              mt: 0.75,
              textTransform: 'none',
            }}
          >
            {t('core:app_page.edit.next_version', {
              version: suggestNextVersion(page.version),
              ...capital,
            })}
          </Button>
        )}
      </Box>
      {field(
        'whatsNew',
        t('core:app_page.whats_new.title', capital),
        APP_PAGE_LIMITS.whatsNew,
        3
      )}
      <Typography component="h3" sx={{ fontSize: '15px', fontWeight: 650 }}>
        {t('core:app_page.edit.links', capital)}
      </Typography>
      {APP_LINK_KINDS.map((kind) => (
        <TextField
          disabled={saving}
          error={linkErrors.includes(kind)}
          fullWidth
          helperText={
            linkErrors.includes(kind)
              ? t('core:app_page.edit.link_invalid', capital)
              : undefined
          }
          inputProps={{
            autoCapitalize: 'none',
            autoCorrect: 'off',
            inputMode: 'url',
            maxLength: APP_PAGE_LIMITS.link,
            spellCheck: false,
          }}
          key={kind}
          label={t(`core:app_page.links.${kind}`, capital)}
          onChange={(event) =>
            setPageDraft({
              links: { ...pageDraft.links, [kind]: event.target.value },
            })
          }
          placeholder={kind === 'support' ? 'qortal://…' : 'https://…'}
          value={pageDraft.links[kind] || ''}
        />
      ))}
      {pageChanged &&
        isAppPageEmpty(pageDraft) &&
        !isAppPageEmpty(page) &&
        note('info', t('core:app_page.edit.page_cleared', capital))}
      {onUpdateApp && (
        <Box
          sx={{
            backgroundColor: alpha(theme.palette.text.primary, 0.04),
            borderRadius: '14px',
            p: 1.75,
          }}
        >
          <Typography sx={{ fontSize: '14.5px', fontWeight: 600 }}>
            {t('core:app_page.edit.details_title', capital)}
          </Typography>
          <Typography
            sx={{ color: 'text.secondary', fontSize: '13.5px', mt: 0.25 }}
          >
            {t('core:app_page.edit.details_text', capital)}
          </Typography>
          <Button
            disabled={saving}
            onClick={() => requestClose('update')}
            sx={{
              ...accentButtonSx,
              borderRadius: '12px',
              fontWeight: 600,
              minHeight: 44,
              mt: 1,
              px: 2,
              textTransform: 'none',
            }}
            variant="outlined"
          >
            {t('core:developer.update', capital)}
          </Button>
        </Box>
      )}
    </Box>
  );

  const shotFields = (
    <Box sx={stack}>
      <Typography sx={{ color: 'text.secondary', fontSize: '14px' }}>
        {t('core:app_page.edit.shots_hint', capital)}
      </Typography>
      {/* Not to be changed while they are being published. */}
      <Box inert={saving}>
        <ScreenshotsEditor
          onChange={setShotDrafts}
          onError={setError}
          shots={shotDrafts}
        />
      </Box>
      {shotDrafts.length === 0 &&
        baseShots.length > 0 &&
        note('info', t('core:app_page.edit.screenshots_removed', capital))}
    </Box>
  );

  const shownIcon = icon?.url || (iconFailed ? undefined : currentIcon);
  const iconFields = (
    <Box sx={{ ...stack, alignItems: 'center', pt: 1 }}>
      <Box
        sx={{
          alignItems: 'center',
          border: `1px solid ${alpha(theme.palette.text.primary, 0.12)}`,
          borderRadius: '28px',
          display: 'flex',
          height: 128,
          justifyContent: 'center',
          overflow: 'hidden',
          width: 128,
        }}
      >
        {shownIcon ? (
          <img
            alt={t('core:app_page.hero.icon_alt', {
              name: appTitle,
              ...capital,
            })}
            onError={() => setIconFailed(true)}
            src={shownIcon}
            style={{ height: '100%', objectFit: 'cover', width: '100%' }}
          />
        ) : (
          // The name has no picture yet: Qortal's, as on the page.
          <img alt="" src={LogoSelected} style={{ width: '52%' }} />
        )}
      </Box>
      <Button
        disabled={saving}
        onClick={() => iconInput.current?.click()}
        startIcon={<ImageRoundedIcon />}
        sx={{
          ...accentButtonSx,
          borderRadius: '12px',
          fontWeight: 600,
          minHeight: 48,
          px: 2.5,
          textTransform: 'none',
        }}
        variant="outlined"
      >
        {t('core:app_page.edit.choose_icon', capital)}
      </Button>
      <input
        accept="image/png,image/jpeg,image/webp"
        data-testid="app-icon-input"
        hidden
        onChange={(event) => {
          void pickIcon(event.target.files?.[0]);
          event.target.value = '';
        }}
        ref={iconInput}
        type="file"
      />
      {note(
        'info',
        t('core:app_page.edit.icon_hint', { name: ref.name, ...capital })
      )}
    </Box>
  );

  const totalFee =
    unitFee === null || !parts.length
      ? ''
      : `${(unitFee * parts.length).toFixed(2)} QORT`;

  return (
    <>
      <Dialog
        PaperProps={{
          sx: {
            backgroundImage: 'none',
            ...(fullScreen
              ? { pb: SAFE_AREA_BOTTOM, pt: SAFE_AREA_TOP }
              : { borderRadius: '18px', height: '86vh' }),
          },
        }}
        aria-describedby={hintId}
        aria-labelledby={titleId}
        fullScreen={fullScreen}
        fullWidth
        maxWidth="md"
        onClose={() => requestClose()}
        open={open}
      >
        <Box
          sx={{
            alignItems: 'center',
            display: 'flex',
            gap: 1,
            pl: 2,
            pr: 1,
            pt: 1,
          }}
        >
          <Typography
            component="h2"
            id={titleId}
            sx={{
              display: '-webkit-box',
              flex: 1,
              fontSize: '18px',
              fontWeight: 700,
              lineHeight: 1.3,
              minWidth: 0,
              overflow: 'hidden',
              overflowWrap: 'anywhere',
              WebkitBoxOrient: 'vertical',
              WebkitLineClamp: 2,
            }}
          >
            {t('core:app_page.edit.title', { name: appTitle, ...capital })}
          </Typography>
          <IconButton
            aria-label={t('core:action.close', capital)}
            onClick={() => requestClose()}
            sx={{ height: 44, width: 44 }}
          >
            <CloseRoundedIcon />
          </IconButton>
        </Box>
        <Typography
          id={hintId}
          sx={{ color: 'text.secondary', fontSize: '13.5px', px: 2 }}
        >
          {t('core:app_page.edit.hint_parts', capital)}
        </Typography>
        <Tabs
          onChange={(_, value) => setTab(value)}
          sx={{
            borderBottom: `1px solid ${theme.palette.divider}`,
            flexShrink: 0,
            mt: 0.5,
          }}
          value={tab}
          variant="fullWidth"
        >
          {TABS.map((value) => (
            <Tab
              aria-controls={`${titleId}-panel`}
              id={`${titleId}-${value}`}
              key={value}
              label={t(`core:app_page.edit.tab_${value}`, capital)}
              sx={{
                fontWeight: 600,
                minWidth: 0,
                textTransform: 'none',
                '&.Mui-selected': { color: accentText },
              }}
              value={value}
            />
          ))}
        </Tabs>
        {/* The dialog's one scroll area. */}
        <DialogContent
          aria-labelledby={`${titleId}-${tab}`}
          id={`${titleId}-panel`}
          role="tabpanel"
          sx={{ p: 2, pt: '20px !important' }}
        >
          {tab === 'page' &&
            (pageLoading
              ? loadingNote
              : pageUnreadable
                ? note(
                    'warning',
                    t('core:app_page.edit.page_unreadable', capital)
                  )
                : pageFields)}
          {tab === 'screenshots' &&
            (shotsBusy
              ? loadingNote
              : shotsUnreadable
                ? note(
                    'warning',
                    t('core:app_page.edit.shots_unreadable', capital)
                  )
                : shotFields)}
          {tab === 'icon' && iconFields}
        </DialogContent>
        <Box
          sx={{
            borderTop: `1px solid ${theme.palette.divider}`,
            display: 'flex',
            flexDirection: 'column',
            flexShrink: 0,
            gap: 1,
            px: 2,
            py: 1.5,
          }}
        >
          {error && (
            <Alert
              severity="error"
              sx={{
                borderRadius: '12px',
                maxHeight: 180,
                overflowWrap: 'anywhere',
                overflowY: 'auto',
              }}
            >
              {error}
              {shotsReplaced && (
                <Button
                  color="inherit"
                  disabled={saving || reloadingShots}
                  onClick={() => void reloadShots()}
                  sx={{
                    display: 'flex',
                    fontWeight: 600,
                    minHeight: 40,
                    ml: -1,
                    textTransform: 'none',
                  }}
                >
                  {t('core:action.refresh', capital)}
                </Button>
              )}
            </Alert>
          )}
          {/* On another tab nothing else says why Publish is off. */}
          {linkErrors.length > 0 && tab !== 'page' && (
            <Button
              color="error"
              onClick={() => setTab('page')}
              sx={{
                alignSelf: 'flex-start',
                minHeight: 44,
                ml: -1,
                textAlign: 'start',
                textTransform: 'none',
              }}
            >
              {t(`core:app_page.links.${linkErrors[0]}`, capital)}:{' '}
              {t('core:app_page.edit.link_invalid', capital)}
            </Button>
          )}
          <Box
            sx={{
              alignItems: 'center',
              display: 'flex',
              flexWrap: 'wrap',
              gap: 0.75,
              minHeight: 24,
            }}
          >
            {parts.length === 0 && !saving ? (
              <Typography sx={{ color: 'text.secondary', fontSize: '13.5px' }}>
                {t('core:app_page.edit.no_changes', capital)}
              </Typography>
            ) : (
              TABS.filter(
                (part) => parts.includes(part) || (saving && progress[part])
              ).map((part) => {
                const state = progress[part];
                return (
                  <Chip
                    icon={
                      state === 'working' ? (
                        <CircularProgress size={12} />
                      ) : state === 'done' ? (
                        <CheckCircleRoundedIcon color="success" />
                      ) : state === 'failed' ? (
                        <ErrorOutlineRoundedIcon color="error" />
                      ) : undefined
                    }
                    key={part}
                    label={partLabel(part)}
                    size="small"
                    variant="outlined"
                  />
                );
              })
            )}
            {totalFee && !saving && (
              <Typography
                sx={{ fontSize: '13.5px', fontWeight: 600, ml: 'auto' }}
              >
                {t('core:publish_form.summary_fee', capital)}: {totalFee}
              </Typography>
            )}
          </Box>
          <Button
            disableElevation
            disabled={
              saving || checking || parts.length === 0 || linkErrors.length > 0
            }
            fullWidth
            onClick={() => void save()}
            startIcon={
              saving || checking ? (
                <CircularProgress color="inherit" size={16} />
              ) : null
            }
            sx={{
              borderRadius: '14px',
              fontWeight: 700,
              minHeight: 48,
              textTransform: 'none',
            }}
            variant="contained"
          >
            {parts.length > 0
              ? t('core:app_page.edit.publish', {
                  count: parts.length,
                  ...capital,
                })
              : t('core:action.publish', capital)}
          </Button>
        </Box>
      </Dialog>
      <LeavePublishDialog
        onDiscard={() => leaveFor(asking)}
        onKeep={() => setAsking(null)}
        open={open && !!asking}
        text={t('core:publish_form.leave_text', capital)}
      />
    </>
  );
};
