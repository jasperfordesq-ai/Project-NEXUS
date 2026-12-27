// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { formatDecimal } from '@/lib/utils/decimal';
import { useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Ionicons } from '@/components/ui/Icon';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { Card as HeroCard, Surface, Text } from 'heroui-native';
import { Chip } from '@/components/ui/StatusChip';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useTranslation } from 'react-i18next';

import ReadMoreText from '@/components/groups/ReadMoreText';
import MarketplaceItemList from '@/components/marketplace/MarketplaceItemList';
import ModeTabs from '@/components/marketplace/ModeTabs';
import AppTopBar from '@/components/ui/AppTopBar';
import Avatar from '@/components/ui/Avatar';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import ListMessage from '@/components/ui/ListMessage';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import {
  getMarketplaceSeller,
  getMarketplaceSellerListings,
  getMarketplaceSellerRatings,
  marketplaceHasMore,
  marketplaceNextCursor,
  type MarketplaceSellerProfile,
  type MarketplaceSellerRating,
} from '@/lib/api/marketplace';
import { useAuth } from '@/lib/hooks/useAuth';
import { useApi } from '@/lib/hooks/useApi';
import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useMarketplaceList } from '@/lib/marketplace/useMarketplaceList';
import { useMessagingOn } from '@/lib/marketplace/useMessageSeller';
import { withAlpha } from '@/lib/utils/color';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';
import { dateLocale } from '@/lib/utils/dateLocale';
import { useReadableColour } from '@/lib/theme/accentForeground';
import AccentIcon from '@/components/ui/AccentIcon';
import { withRouteGate } from '@/components/withRouteGate';
import RemoteImage from '@/components/ui/RemoteImage';

type SellerTab = 'listings' | 'reviews';

function MarketplaceSellerRoute() {
  return (
    <ModalErrorBoundary>
      <MarketplaceSellerScreen />
    </ModalErrorBoundary>
  );
}

function MarketplaceSellerScreen() {
  const { t } = useTranslation(['marketplace', 'common']);
  const params = useLocalSearchParams<{ id?: string }>();
  const sellerId = Number(params.id);
  const safeId = Number.isFinite(sellerId) && sellerId > 0 ? sellerId : 0;
  const [tab, setTab] = useState<SellerTab>('listings');
  const { isAuthenticated, user } = useAuth();
  const primary = usePrimaryColor();
  const seller = useApi(() => getMarketplaceSeller(safeId), [safeId], { enabled: safeId > 0 });
  const profile = seller.data?.data ?? null;
  const listings = useMarketplaceList(`seller:${safeId}`, (cursor) => getMarketplaceSellerListings(safeId, cursor), { enabled: safeId > 0 });
  // The ratings buyers left here: the same ones the profile counts, not the member's community reviews.
  const reviews = usePaginatedApi<MarketplaceSellerRating, Awaited<ReturnType<typeof getMarketplaceSellerRatings>>>(
    (cursor) => getMarketplaceSellerRatings(safeId, cursor),
    (response) => ({
      items: response.data,
      cursor: marketplaceNextCursor(response),
      hasMore: marketplaceHasMore(response),
    }),
    [safeId],
    { enabled: safeId > 0 && tab === 'reviews' },
  );

  const page = (children: React.ReactNode) => (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar title={t('seller.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace' as Href} />
      {children}
    </SafeAreaView>
  );

  if (!safeId || (!profile && seller.errorStatus === 404)) {
    return page(<EmptyState icon="storefront-outline" title={t('seller.notFound')} subtitle={t('seller.notFoundHint')} testID="marketplace-seller-missing" />);
  }
  if (!profile) {
    return page(seller.error
      ? <ErrorState subtitle={seller.error} onRetry={seller.refresh} isRetrying={seller.isLoading} testID="marketplace-seller-error" />
      : <View className="py-16"><LoadingSpinner /></View>);
  }

  const header = (
    <View className="px-4">
      <RefreshFailedNotice error={seller.error} onRetry={seller.refresh} />
      <SellerHeader profile={profile} isOther={isAuthenticated && user?.id !== profile.user_id} />
      <View className="mb-3">
        <ModeTabs
          options={[
            { value: 'listings', label: `${t('seller.listingsTab')} (${profile.active_listings ?? 0})` },
            { value: 'reviews', label: `${t('seller.reviewsTab')} (${profile.total_ratings ?? 0})` },
          ]}
          selected={tab}
          onSelect={setTab}
        />
      </View>
    </View>
  );

  if (tab === 'listings') {
    return page(
      <MarketplaceItemList
        list={listings}
        header={header}
        onRefresh={seller.refresh}
        empty={<ListMessage icon="bag-handle-outline" title={t('seller.empty')} subtitle={t('seller.emptyHint')} />}
      />,
    );
  }

  return page(
    <FlatList<MarketplaceSellerRating>
      data={reviews.items}
      keyExtractor={(item) => String(item.id)}
      contentContainerStyle={{ paddingBottom: 32 }}
      refreshControl={<RefreshControl refreshing={reviews.isLoading && reviews.items.length > 0} onRefresh={() => { seller.refresh(); reviews.refresh(); }} tintColor={primary} colors={[primary]} />}
      ListHeaderComponent={(
        <>
          {header}
          {reviews.error && reviews.items.length > 0 ? (
            <View className="px-4"><RefreshFailedNotice error={reviews.error} onRetry={reviews.refresh} /></View>
          ) : null}
        </>
      )}
      renderItem={({ item }) => <View className="px-4"><SellerReviewCard review={item} /></View>}
      ListEmptyComponent={
        reviews.isLoading ? <View className="py-16"><LoadingSpinner /></View>
          : reviews.error ? <ErrorState subtitle={reviews.error} onRetry={reviews.refresh} />
            : <ListMessage icon="star-outline" title={t('seller.reviewsEmpty')} subtitle={t('seller.reviewsEmptyHint')} />
      }
      ListFooterComponent={reviews.isLoadingMore ? <LoadingSpinner /> : null}
      onEndReached={reviews.loadMore}
      onEndReachedThreshold={0.35}
    />,
  );
}

function SellerReviewCard({ review }: { review: MarketplaceSellerRating }) {
  const { t } = useTranslation('marketplace');
  const theme = useTheme();
  const reviewerName = review.is_anonymous || !review.rater ? t('seller.reviewAnonymous') : review.rater.name || t('seller.reviewMember');
  const reviewerAvatar = resolveImageUrl(review.rater?.avatar_url);
  const createdAt = review.created_at ? new Date(review.created_at).toLocaleDateString(dateLocale(), { month: 'short', day: 'numeric', year: 'numeric' }) : null;

  return (
    <HeroCard className="mb-3 rounded-panel p-0">
      <HeroCard.Body className="gap-3 p-4">
        <View className="flex-row items-start gap-3">
          <Avatar uri={reviewerAvatar} name={reviewerName} size={44} decorative />
          <View className="min-w-0 flex-1 gap-1">
            <Text className="text-base font-bold" style={{ color: theme.text }} numberOfLines={1}>{reviewerName}</Text>
            {createdAt ? (
              <Text className="text-xs" style={{ color: theme.textSecondary }}>{t('seller.reviewDate', { date: createdAt })}</Text>
            ) : null}
          </View>
          <Chip size="sm" variant="secondary" color="warning">
            <Ionicons name="star" size={12} color={theme.warning} />
            <Chip.Label>{t('seller.reviewRating', { rating: formatDecimal(Math.max(0, Math.min(5, review.rating)), 1, 1) })}</Chip.Label>
          </Chip>
        </View>
        {/* The chip above already says the rating. */}
        <View className="flex-row gap-0.5" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="seller-review-stars">
          {[1, 2, 3, 4, 5].map((level) => (
            <Ionicons key={level} name={level <= Math.round(review.rating) ? 'star' : 'star-outline'} size={16} color={theme.warning} />
          ))}
        </View>
        {review.comment ? (
          <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{review.comment}</Text>
        ) : null}
      </HeroCard.Body>
    </HeroCard>
  );
}

function SellerHeader({ profile, isOther }: { profile: MarketplaceSellerProfile; isOther: boolean }) {
  const messagingOn = useMessagingOn();
  const readable = useReadableColour();
  const { t } = useTranslation('marketplace');
  const primary = usePrimaryColor();
  const theme = useTheme();
  const memberSince = profile.member_since ? new Date(profile.member_since).toLocaleDateString(dateLocale(), { month: 'short', year: 'numeric' }) : null;
  const joinedMarketplace = profile.joined_marketplace_at ? new Date(profile.joined_marketplace_at).toLocaleDateString(dateLocale(), { month: 'short', year: 'numeric' }) : null;
  const trustScore = typeof profile.community_trust_score === 'number' ? Math.max(0, Math.min(100, profile.community_trust_score)) : null;
  const coverImageUrl = resolveImageUrl(profile.cover_image_url);
  const hasRating = profile.avg_rating !== null && profile.avg_rating !== undefined;
  return (
    <HeroCard className="mb-3 overflow-hidden rounded-panel p-0">
      {coverImageUrl ? (
        <RemoteImage uri={coverImageUrl} className="h-32 w-full" fallbackIcon="storefront-outline" accessibilityLabel={t('seller.coverAlt', { name: profile.display_name })} />
      ) : (
        <View className="h-1.5" style={{ backgroundColor: primary }} />
      )}
      <HeroCard.Body className="gap-4 p-4">
        <View className="flex-row items-start gap-4">
          <Avatar uri={profile.avatar_url} name={profile.display_name} size={72} />
          <View className="min-w-0 flex-1 gap-2">
            <Text className="text-2xl font-bold leading-8" style={{ color: theme.text }} numberOfLines={2}>{profile.display_name}</Text>
            <View className="flex-row flex-wrap gap-2">
              <Chip size="sm" variant="secondary"><Chip.Label>{t(`seller.sellerType.${profile.seller_type}`, { defaultValue: profile.seller_type })}</Chip.Label></Chip>
              {profile.business_verified || profile.is_community_endorsed ? (
                <Chip size="sm" variant="secondary" style={{ backgroundColor: withAlpha(theme.success, 0.15) }}>
                  <Ionicons name="shield-checkmark-outline" size={12} color={theme.success} />
                  <Chip.Label style={{ color: theme.success }}>{t('seller.verified')}</Chip.Label>
                </Chip>
              ) : null}
              {profile.marketplace_partner_badge_at ? (
                <Chip size="sm" variant="secondary" style={{ backgroundColor: withAlpha(primary, 0.15) }}>
                  <Ionicons name="ribbon-outline" size={12} color={primary} />
                  <Chip.Label style={{ color: readable(primary) }}>{t('seller.partnerBadge')}</Chip.Label>
                </Chip>
              ) : null}
            </View>
            {profile.bio ? <ReadMoreText text={profile.bio} className="text-sm leading-5" /> : null}
            {profile.location ? (
              <View className="flex-row items-center gap-1.5">
                <Ionicons name="location-outline" size={13} color={theme.textMuted} />
                <Text className="min-w-0 flex-1 text-xs" style={{ color: theme.textSecondary }}>
                  {t('seller.location', { location: profile.location })}
                </Text>
              </View>
            ) : null}
            {memberSince ? (
              <Text className="text-xs" style={{ color: theme.textSecondary }}>
                {t('seller.memberSince', { date: memberSince })}
              </Text>
            ) : null}
          </View>
        </View>

        {trustScore !== null && trustScore > 0 ? (
          <Surface variant="secondary" className="rounded-panel-inner p-3">
            <View className="flex-row items-center justify-between gap-3">
              <View className="min-w-0 flex-1">
                <Text className="text-xs font-semibold uppercase" style={{ color: theme.textSecondary }}>{t('seller.communityTrust')}</Text>
                <View className="mt-1 flex-row items-center gap-1">
                  {[1, 2, 3, 4, 5].map((level) => (
                    <Ionicons key={level} name={level <= Math.round(trustScore / 20) ? 'star' : 'star-outline'} size={16} color={theme.warning} />
                  ))}
                </View>
              </View>
              <Text className="text-xl font-bold" style={{ color: theme.text }}>{t('seller.trustScore', { score: trustScore })}</Text>
            </View>
          </Surface>
        ) : null}

        {/* Only what there is to tell. The tab below already counts the items on show. */}
        {profile.total_sales || hasRating || profile.response_time_avg ? (
          <View className="flex-row flex-wrap gap-2">
            {profile.total_sales ? <SellerStat icon="bag-check-outline" label={t('seller.totalSales')} value={String(profile.total_sales)} tone={primary} /> : null}
            {hasRating ? <SellerStat icon="star-outline" label={t('seller.avgRating')} value={formatDecimal(profile.avg_rating as number, 1, 1)} tone={theme.warning} /> : null}
            {profile.response_time_avg ? <SellerStat icon="time-outline" label={t('seller.responseTime')} value={profile.response_time_avg} tone="#14b8a6" /> : null}
          </View>
        ) : null}

        {joinedMarketplace ? (
          <Text className="text-xs" style={{ color: theme.textSecondary }}>
            {t('seller.joinedMarketplace', { date: joinedMarketplace })}
          </Text>
        ) : null}

        {isOther && !messagingOn ? (
          <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('messaging.inPerson')}</Text>
        ) : null}
        {isOther && messagingOn ? (
          <HeroButton variant="primary" testID="marketplace-seller-message" onPress={() => router.push({ pathname: '/(modals)/thread', params: { recipientId: String(profile.user_id), name: profile.display_name } } as unknown as Href)}>
            <AccentIcon name="chatbubble-outline" size={17} />
            <HeroButton.Label>{t('orders.message')}</HeroButton.Label>
          </HeroButton>
        ) : null}
      </HeroCard.Body>
    </HeroCard>
  );
}

function SellerStat({ icon, label, value, tone }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; value: string; tone: string }) {
  const theme = useTheme();
  return (
    <Surface variant="secondary" className="flex-row items-center gap-2 rounded-panel-inner px-3 py-2">
      <Ionicons name={icon} size={16} color={tone} />
      <Text className="text-sm font-bold" style={{ color: theme.text }}>{value}</Text>
      <Text className="shrink text-xs" style={{ color: theme.textSecondary }}>{label}</Text>
    </Surface>
  );
}

export default withRouteGate(MarketplaceSellerRoute, 'marketplace-seller');
