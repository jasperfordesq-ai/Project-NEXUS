// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import Avatar from '@/components/ui/Avatar';
import { Ionicons } from '@/components/ui/Icon';
import NativePressable from '@/components/ui/NativePressable';
import { EventSection } from '@/components/events/EventSection';
import { PartFailed, ShowMore } from '@/components/profile/ProfileListParts';
import { getMemberReviews, type MemberReview } from '@/lib/api/members';
import { useTheme } from '@/lib/hooks/useTheme';
import { PROFILE_PAGE_SIZE, profileDate, reviewerName, type ProfilePart } from '@/lib/profile/memberProfile';
import { usePagedItems } from '@/lib/profile/usePagedItems';
import { formatDecimal } from '@/lib/utils/decimal';
import { memberText } from '@/lib/utils/plainText';

const SHOWN_AT_FIRST = 3;

/** What others say about this member. The total is the server's own, not the rows on screen. */
export default function ProfileReviews({ memberId, reviews, rating, federated, onRetry, isRetrying }: {
  memberId: number;
  reviews: ProfilePart<MemberReview>;
  rating: { average: number; count: number | null } | null;
  federated: boolean;
  onRetry: () => void;
  isRetrying: boolean;
}) {
  const { t } = useTranslation('members');
  const theme = useTheme();
  const paged = usePagedItems(reviews, SHOWN_AT_FIRST, federated ? null : (cursor) => getMemberReviews(memberId, PROFILE_PAGE_SIZE, cursor));
  if (reviews.items.length === 0 && !reviews.failed) return null;

  return (
    <EventSection title={t('profile.reviews')} icon="star-outline" testID="member-profile-reviews">
      {rating ? (
        <View
          accessible
          accessibilityLabel={[t('memberCard.rating', { rating: formatDecimal(rating.average, 1, 1) }), rating.count !== null ? t('profile.reviewCount', { count: rating.count }) : null].filter(Boolean).join('. ')}
          className="flex-row flex-wrap items-center gap-2"
        >
          <Text className="text-2xl font-bold" style={{ color: theme.text }}>{formatDecimal(rating.average, 1, 1)}</Text>
          <Stars rating={rating.average} size={18} />
          {rating.count !== null ? <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('profile.reviewCount', { count: rating.count })}</Text> : null}
        </View>
      ) : null}
      {reviews.failed ? <PartFailed onRetry={onRetry} isRetrying={isRetrying} /> : null}
      {paged.items.map((review, index) => (
        <ReviewRow key={String(review.id)} review={review} federated={federated} divided={index > 0 || rating !== null} />
      ))}
      <ShowMore paged={paged} testID="profile-more-reviews" />
    </EventSection>
  );
}

function Stars({ rating, size }: { rating: number; size: number }) {
  const theme = useTheme();
  return (
    <View className="flex-row gap-0.5" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {[1, 2, 3, 4, 5].map((star) => (
        <Ionicons key={star} name={star <= Math.round(rating) ? 'star' : 'star-outline'} size={size} color={theme.warning} />
      ))}
    </View>
  );
}

function ReviewRow({ review, federated, divided }: { review: MemberReview; federated: boolean; divided: boolean }) {
  const { t } = useTranslation(['members', 'federation']);
  const theme = useTheme();
  const name = reviewerName(review, t);
  const reviewerId = Number(review.reviewer?.id);
  // Someone from another community has no profile here under that number.
  const canOpen = !federated && !review.partner && Number.isSafeInteger(reviewerId) && reviewerId > 0;
  const date = profileDate(review.created_at, true);
  const comment = memberText(review.comment).trim();
  const rated = t('memberCard.rating', { rating: formatDecimal(review.rating, 1) });
  const facts = [
    review.partner?.name ? t('federation:reviews.fromPartner', { partner: review.partner.name }) : null,
    review.verified ? t('federation:reviews.verified') : null,
    review.listing_title,
  ].filter(Boolean).join(' · ');

  const head = (
    <View className="flex-row items-center gap-3" style={{ minHeight: 48 }}>
      <Avatar uri={review.reviewer?.avatar_url ?? review.reviewer?.avatar ?? null} name={name} size={40} decorative />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-base font-semibold" style={{ color: theme.text }}>{name}</Text>
        <View className="flex-row flex-wrap items-center gap-x-2">
          <Stars rating={review.rating} size={14} />
          {date ? <Text className="text-sm" style={{ color: theme.textSecondary }}>{date}</Text> : null}
        </View>
      </View>
      {canOpen ? <Ionicons name="chevron-forward" size={18} color={theme.textMuted} /> : null}
    </View>
  );
  const headLabel = [canOpen ? t('memberCard.accessibilityLabel', { name }) : name, rated, date].filter(Boolean).join('. ');

  return (
    <View className="gap-2" style={divided ? { borderTopWidth: 1, borderTopColor: theme.borderSubtle, paddingTop: 12 } : undefined}>
      {canOpen ? (
        <NativePressable
          className="w-full"
          feedback="highlight"
          accessibilityRole="button"
          accessibilityLabel={headLabel}
          onPress={() => router.push({ pathname: '/(modals)/member-profile', params: { id: String(reviewerId) } })}
          testID={`profile-reviewer-${review.id}`}
        >
          {head}
        </NativePressable>
      ) : <View accessible accessibilityLabel={headLabel}>{head}</View>}
      {comment ? <Text selectable className="text-base leading-6" style={{ color: theme.text }}>{comment}</Text> : null}
      {facts ? <Text className="text-sm" style={{ color: theme.textSecondary }}>{facts}</Text> : null}
    </View>
  );
}
