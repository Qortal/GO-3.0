import { useMemo } from 'react';
import type { AppRatingData } from '../../../types/ratings';
import { ratingWithPendingVote } from './appVotes';
import { usePendingVoteFor } from './optimisticRatings';

/**
 * An app's rating as GO's library shows it: on its cards (AppRating), in the
 * Featured banners (FeaturedAppStars) and in an open tab's details. A vote
 * the account just sent from the app's page counts there at once, until the
 * node has it, as Hub's library counts it (LibraryRatingSummary). Only that
 * account sees it; anyone else sees the stored rating.
 */
export const useRatingWithPendingVote = (
  rating: AppRatingData | null | undefined,
  name?: string,
  service?: string
): AppRatingData | null => {
  const pendingVote = usePendingVoteFor(name, service);
  return useMemo(
    () =>
      pendingVote
        ? ratingWithPendingVote(rating, pendingVote)
        : (rating ?? null),
    [pendingVote, rating]
  );
};
