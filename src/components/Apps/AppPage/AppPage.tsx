import { useCallback, useEffect, useMemo, useState } from 'react';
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
import { AppPageHero } from './AppPageHero';
import { AppScreenshots, GalleryShot } from './AppScreenshots';
import { AppAboutSection } from './AppAboutSection';
import { AppRatingsPanel } from './AppRatingsPanel';
import { AppReviewsSection } from './AppReviewsSection';
import { AppDetailsCard } from './AppDetailsCard';
import { shotImageUrl } from './appPageQdn';
import { isVersionCurrent } from './appPageData';
import { normalizeAppService } from './appPageIds';
import { useAppListing, useAppPageData } from './useAppPage';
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
 * device cache (lib/qdnAvatars). The publisher's editor and hiding an app
 * from the library aren't in GO yet.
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
  const { listing: app } = useAppListing(initialApp);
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

  const page = pageData.page;
  const shotsSignature = pageData.resources?.shots?.signature;
  const gallery: GalleryShot[] = useMemo(
    () =>
      (pageData.shots?.shots || []).map((shot) => ({
        url: shotImageUrl(base, ref, shot.file, shotsSignature),
        caption: shot.caption,
        width: shot.width,
        height: shot.height,
      })),
    [base, pageData.shots, ref, shotsSignature]
  );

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
        iconUrl={iconUrl}
        isPinned={isPinned}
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
        onOpen={() => executeEvent('addTab', { data: app })}
        onRatingsClick={() =>
          document
            .getElementById('app-page-ratings-card')
            ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        }
        onTogglePin={togglePin}
        pinTarget={pinTarget}
        summary={votes.summary}
        version={page?.version || ''}
        versionCurrent={versionCurrent}
      />

      <Box sx={{ maxWidth: '1080px', mx: 'auto', pb: 6, px: { xs: 2, sm: 3 } }}>
        <AppScreenshots
          appTitle={title}
          isPublisher={false}
          loading={pageData.shotsLoading}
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

      <CustomizedSnackbars
        info={snack}
        open={snackOpen}
        setInfo={setSnack}
        setOpen={setSnackOpen}
      />
    </Box>
  );
};
