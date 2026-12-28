import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box } from '@mui/material';
import { useAtomValue } from 'jotai';
import { useTranslation } from 'react-i18next';
import { getBaseApiReact } from '../../../App';
import { userInfoAtom } from '../../../atoms/global';
import { useQdnAvatar } from '../../../lib/qdnAvatars';
import { executeEvent } from '../../../utils/events';
import { CustomizedSnackbars } from '../../Snackbar/Snackbar';
import { useAppNodeStatus } from '../appNodeStatus';
import { useLibraryAppPin } from '../useLibraryAppPin';
import { AppPageEditorDialog, EditorTab } from './AppPageEditorDialog';
import { AppPageHero } from './AppPageHero';
import { AppScreenshots, GalleryShot } from './AppScreenshots';
import { AppAboutSection } from './AppAboutSection';
import { AppRatingsPanel } from './AppRatingsPanel';
import { AppReviewsSection } from './AppReviewsSection';
import { AppDetailsCard } from './AppDetailsCard';
import { shotImageUrl } from './appPageQdn';
import { isVersionCurrent } from './appPageData';
import { appPageEditKey, useAppPagePublishing } from './appPageEdits';
import { normalizeAppService } from './appPageIds';
import {
  isSavedNewer,
  rememberSavedAppPage,
  useSavedAppPage,
} from './savedAppPage';
import { useAppListing, useAppPageData, useOwnedNames } from './useAppPage';
import { ratingsByAddress } from './appVotes';
import { useAppVotes } from './useAppVotes';
import { useAppReviews, ReviewActionResult } from './useAppReviews';
import { useIconAccent } from './useIconAccent';

/**
 * The page of a Q-App or website, as Hub shows it (docs/app-pages.md in Hub):
 * its listing, the publisher's screenshots, About, What's new, version and
 * links, who rated it and how, and its reviews with their replies. It reads
 * and writes the same QDN records and polls as Hub, so both show the same.
 *
 * GO's own parts: a Return button instead of Hub's launcher tabs, the Open
 * button and the details say how soon the app shows (appNodeStatus.ts),
 * pins go where GO keeps them (useLibraryAppPin), and icons come from GO's
 * device cache (lib/qdnAvatars). Hiding an app from the library isn't in GO
 * yet.
 */

type Snack = { type: string; message: string } | null;

/** Two columns from this page width on (a tablet held sideways). */
export const WIDE_PAGE = 920;

/**
 * The page's width. A hidden or collapsed container (display: none) measures
 * 0: the page keeps the width it last had, so it is laid out as it was when it
 * shows again.
 */
export const useWidth = () => {
  const [width, setWidth] = useState(0);
  const [element, setElement] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!element) return;
    const measure = () => {
      const next = element.clientWidth;
      if (next > 0) setWidth(next);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return { width, ref: setElement };
};

export const AppPage = ({
  app: initialApp,
  myName,
}: {
  app: any;
  myName?: string;
}) => {
  const { t } = useTranslation(['core']);
  const { width, ref: containerRef } = useWidth();
  const wide = width >= WIDE_PAGE;
  const userInfo = useAtomValue(userInfoAtom);
  const myAddress: string | undefined = userInfo?.address;
  const { listing: app, reload: reloadListing } = useAppListing(initialApp);
  const service = normalizeAppService(app?.service);
  const ref = useMemo(
    () => ({ service, name: app?.name || '' }),
    [service, app?.name]
  );
  const base = getBaseApiReact();

  const pageData = useAppPageData(ref);
  const votes = useAppVotes(ref, { address: myAddress, name: myName });
  const reviews = useAppReviews(ref, { name: myName });
  const nodeStatus = useAppNodeStatus(app);
  const { isPinned, target: pinTarget, togglePin } = useLibraryAppPin(app);

  const [prompt, setPrompt] = useState<number | null>(null);
  const [snack, setSnack] = useState<Snack>(null);
  const [snackOpen, setSnackOpen] = useState(false);
  const notify = useCallback((type: string, message: string) => {
    setSnack({ type, message });
    setSnackOpen(true);
  }, []);

  const ownedNames = useOwnedNames(myAddress);
  const isPublisher = ownedNames.some(
    (name) => name.toLowerCase() === ref.name.toLowerCase()
  );
  const [editor, setEditor] = useState<{ open: boolean; tab: EditorTab }>({
    open: false,
    tab: 'page',
  });

  // What was just published from here shows until the node has it.
  const saved = useSavedAppPage(ref);
  const isSavedPageNewer = isSavedNewer(saved?.pageAt, pageData.page?.updated);
  const page = isSavedPageNewer ? saved.page : pageData.page;
  const savedShots = isSavedNewer(saved?.shotsAt, pageData.shots?.updated)
    ? saved.shots
    : null;
  const shotsSignature = pageData.resources?.shots?.signature;
  const gallery: GalleryShot[] = useMemo(
    () =>
      savedShots
        ? savedShots.map(({ url, caption, width, height }) => ({
            url,
            caption,
            width,
            height,
          }))
        : (pageData.shots?.shots || []).map((shot) => ({
            url: shotImageUrl(base, ref, shot.file, shotsSignature),
            caption: shot.caption,
            width: shot.width,
            height: shot.height,
          })),
    [base, pageData.shots, ref, savedShots, shotsSignature]
  );
  // A part the node lists but couldn't read can't be edited: the editor
  // would publish its empty fields over it.
  const pageUnreadable =
    !pageData.loading &&
    !isSavedPageNewer &&
    (!pageData.resources || (!!pageData.resources.page && !pageData.page));
  const shotsUnreadable =
    !pageData.loading &&
    !pageData.shotsLoading &&
    !savedShots &&
    (!pageData.resources || (!!pageData.resources.shots && !pageData.shots));
  // The editor starts from what the node has: it opens once that is loaded,
  // and an edit going out is done, or it would be paid for twice.
  const isPublishing = useAppPagePublishing(appPageEditKey(myAddress, ref));
  const editorLoading =
    pageData.loading || pageData.shotsLoading || isPublishing;
  const openEditor = (tab: EditorTab) => {
    if (!editorLoading) setEditor({ open: true, tab });
  };
  // After a publish the node's new version is read, but never under an open
  // editor: its fields would go while they are read.
  const editorOpenRef = useRef(false);
  editorOpenRef.current = editor.open;
  const reloadDueRef = useRef(false);
  const reloadPage = () => {
    reloadDueRef.current = editorOpenRef.current;
    if (reloadDueRef.current) return;
    pageData.reload();
    reloadListing();
  };
  useEffect(() => {
    if (!editor.open && reloadDueRef.current) reloadPage();
  }, [editor.open]);
  const updateApp = () =>
    executeEvent('updatePublishedApp', {
      data: { name: ref.name, service: ref.service },
    });

  // From GO's device cache: a cached icon shows at once, without asking the
  // node, and its glow can be read from it (an object URL of this page).
  const { src: iconUrl } = useQdnAvatar(ref.name, { priority: 'high' });
  const accent = useIconAccent(iconUrl ?? null);
  const versionCurrent = isVersionCurrent(page, app?.latestSignature);

  const ratingByAddress = useMemo(
    () => ratingsByAddress(votes.voters),
    [votes.voters]
  );
  const myRating = votes.pending?.rating ?? votes.mine?.rating ?? null;

  const rate = async (rating: number) => {
    const result = await votes.vote(rating);
    if (result.ok === true) {
      notify(
        'success',
        t('core:app_page.rating.sent', { postProcess: 'capitalizeFirstChar' })
      );
      setPrompt(rating);
    } else if (!result.cancelled && result.message) {
      notify('error', result.message);
    }
  };

  const onReviewResult = (result: ReviewActionResult, success: string) => {
    if (result.ok === true) notify('success', success);
    else if (!result.cancelled && result.message)
      notify('error', result.message);
  };

  const title = app?.metadata?.title || app?.name || '';

  const about = (
    <AppAboutSection
      description={app?.metadata?.description || ''}
      loading={pageData.loading}
      page={page}
      versionCurrent={versionCurrent}
    />
  );
  const ratings = (
    <AppRatingsPanel
      canRate={!!myName}
      loading={votes.loading}
      mine={votes.mine}
      myAddress={myAddress}
      onRate={rate}
      onRetry={votes.reload}
      pending={votes.pending}
      pollExists={votes.pollExists}
      pollStatus={votes.pollStatus}
      summary={votes.summary}
      voters={votes.voters}
    />
  );
  const reviewsSection = (
    <AppReviewsSection
      appName={ref.name}
      appTitle={title}
      failed={reviews.failed}
      hasMore={reviews.hasMore}
      loading={reviews.loading}
      loadingMore={reviews.loadingMore}
      myName={myName}
      myRating={myRating}
      myReview={reviews.myReview}
      myReviewStatus={reviews.myReviewStatus}
      onDismissPrompt={() => setPrompt(null)}
      onLoadMore={reviews.loadMore}
      onResult={onReviewResult}
      onRetry={reviews.reload}
      onRetryMyReview={reviews.retryMyReview}
      prompt={prompt}
      ratingByAddress={ratingByAddress}
      removeItem={reviews.removeItem}
      submitReply={reviews.submitReply}
      submitReview={reviews.submitReview}
      threads={reviews.threads}
    />
  );
  const details = (
    <AppDetailsCard
      app={app}
      nodeStatus={nodeStatus}
      version={page?.version || ''}
    />
  );

  return (
    <Box
      ref={containerRef}
      sx={{
        height: '100%',
        overflowX: 'hidden',
        overflowY: 'auto',
        width: '100%',
      }}
    >
      <AppPageHero
        accent={accent}
        app={app}
        editLoading={editorLoading}
        iconUrl={iconUrl}
        isPinned={isPinned}
        isPublisher={isPublisher}
        nodeStatus={nodeStatus}
        onBack={() => executeEvent('navigateBack', {})}
        onCopied={() =>
          notify(
            'success',
            t('core:message.generic.link_copied', {
              postProcess: 'capitalizeFirstChar',
            })
          )
        }
        onEdit={() => openEditor('page')}
        onOpen={() => executeEvent('addTab', { data: app })}
        onRatingsClick={() =>
          document
            .getElementById('app-page-ratings-card')
            ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        }
        onTogglePin={togglePin}
        onUpdate={updateApp}
        pinTarget={pinTarget}
        summary={votes.summary}
        version={page?.version || ''}
        versionCurrent={versionCurrent}
      />

      <Box sx={{ maxWidth: '1080px', mx: 'auto', pb: 6, px: { xs: 2, sm: 3 } }}>
        <AppScreenshots
          addLoading={editorLoading}
          appTitle={title}
          isPublisher={isPublisher}
          loading={pageData.shotsLoading}
          onAdd={() => openEditor('screenshots')}
          shots={gallery}
        />

        {/* The about card and the reviews keep their places in the tree in
            both layouts (the slots between them are empty when wide), so
            what is typed in them is kept when the page gets wider or
            narrower (a tablet turned). Only the ratings and details move. */}
        <Box
          sx={
            wide
              ? {
                  alignItems: 'start',
                  display: 'grid',
                  gap: 2,
                  gridTemplateColumns: 'minmax(0, 1fr) 340px',
                }
              : undefined
          }
        >
          <Box sx={{ minWidth: 0 }}>
            {about}
            {!wide && ratings}
            {reviewsSection}
            {!wide && details}
          </Box>
          {wide && (
            <Box sx={{ minWidth: 0, position: 'sticky', top: 16 }}>
              {ratings}
              {details}
            </Box>
          )}
        </Box>
      </Box>

      {isPublisher && (
        <AppPageEditorDialog
          // What the page shows now, saved parts included, so a second edit
          // starts from the first one rather than from the node's old copy.
          account={myAddress}
          app={app}
          initialTab={editor.tab}
          onClose={() => setEditor((value) => ({ ...value, open: false }))}
          onSaved={(parts) => {
            rememberSavedAppPage(ref, parts);
            // The node lists the new versions after the next block.
            setTimeout(reloadPage, 90_000);
          }}
          onUpdateApp={updateApp}
          open={editor.open}
          ownAddress={ref.name === myName ? myAddress : undefined}
          page={page}
          pageLoading={pageData.loading}
          pageUnreadable={pageUnreadable}
          savedShots={savedShots}
          shots={pageData.shots}
          shotsLoading={pageData.shotsLoading}
          shotsUnreadable={shotsUnreadable}
          shotsVersion={shotsSignature}
        />
      )}

      <CustomizedSnackbars
        info={snack}
        open={snackOpen}
        setInfo={setSnack}
        setOpen={setSnackOpen}
      />
    </Box>
  );
};
