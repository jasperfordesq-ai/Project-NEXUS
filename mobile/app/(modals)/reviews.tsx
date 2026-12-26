// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import AccentIcon from '@/components/ui/AccentIcon';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { formatDecimal } from '@/lib/utils/decimal';
import { describeApiError } from '@/lib/api/describeApiError';
import { useConfirm } from '@/components/ui/useConfirm';
import { useAppToast } from '@/components/ui/AppToast';
import { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@/components/ui/Icon';
import { Card as HeroCard, Surface } from 'heroui-native';
import { Tabs } from '@/components/ui/NativeTabs';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useTranslation } from 'react-i18next';

import {
  createReview,
  deleteReview,
  getGivenReviews,
  getPendingReviews,
  getUserReviews,
  type PendingReview,
  type ReviewItem,
  type ReviewUser,
} from '@/lib/api/reviews';
import { useAuth } from '@/lib/hooks/useAuth';
import { useApi } from '@/lib/hooks/useApi';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { withAlpha } from '@/lib/utils/color';
import AppTopBar from '@/components/ui/AppTopBar';
import MemberLink from '@/components/MemberLink';
import Avatar from '@/components/ui/Avatar';
import BottomSheet from '@/components/ui/BottomSheet';
import EmptyState from '@/components/ui/EmptyState';
import Input from '@/components/ui/Input';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import * as Haptics from '@/lib/haptics';
import { withRouteGate } from '@/components/withRouteGate';

type ReviewTab = 'received' | 'given' | 'pending';
type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

const TABS: ReviewTab[] = ['received', 'given', 'pending'];

function ReviewsScreen() {
  const { t } = useTranslation(['profile', 'common']);
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const { user } = useAuth();
  const primary = usePrimaryColor();
  const theme = useTheme();
  const params = useLocalSearchParams<{
    tab?: string | string[];
    transaction_id?: string | string[];
  }>();
  const lastOpenedDeepLink = useRef<string | null>(null);
  const userId = Number(user?.id ?? 0);
  const [activeTab, setActiveTab] = useState<ReviewTab>('received');
  const [activePending, setActivePending] = useState<PendingReview | null>(null);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const {
    data: reviewsPage,
    isLoading: reviewsLoading,
    error: reviewsError,
    refresh: refreshReviews,
  } = useApi(() => getUserReviews(userId), [userId], { enabled: userId > 0 });
  /*
    🔴 The reviews a member has WRITTEN come from their own endpoint.

    Both tabs used to be filtered out of ONE list, and `ReviewService::getForUser()` scopes
    that query to `receiver_id` — so every row in it is a review the member RECEIVED and
    `isOwnReview` could never be true. A member who had written twenty reviews opened
    "Given" and was told they had written none; and because Delete only renders on that
    tab, they could never remove one either. Found by the 2026-09-07 audit (F/F-2).

    Fetched only while the tab is open, so the ordinary case still makes one request.
  */
  const {
    data: givenPage,
    isLoading: givenLoading,
    error: givenError,
    refresh: refreshGiven,
  } = useApi(() => getGivenReviews(), [activeTab], { enabled: activeTab === 'given' });
  const {
    data: pendingReviews,
    isLoading: pendingLoading,
    error: pendingError,
    refresh: refreshPending,
  } = useApi(() => getPendingReviews(), []);

  const reviews = useMemo(() => reviewsPage?.items ?? [], [reviewsPage?.items]);
  const receivedReviews = reviews;
  const givenReviews = useMemo(() => givenPage?.items ?? [], [givenPage?.items]);
  const pending = useMemo(() => pendingReviews ?? [], [pendingReviews]);
  const visibleReviews = activeTab === 'given' ? givenReviews : receivedReviews;
  // The average is about reviews the member has RECEIVED, so it stays on that list.
  const averageRating = reviews.length
    ? reviews.reduce((total, review) => total + Number(review.rating || 0), 0) / reviews.length
    : 0;
  const isLoading = activeTab === 'pending' ? pendingLoading : activeTab === 'given' ? givenLoading : reviewsLoading;
  const error = activeTab === 'pending' ? pendingError : activeTab === 'given' ? givenError : reviewsError;
  /* Rows already on screen — see the same constant in resources.tsx. */
  const visibleRowCount = activeTab === 'pending' ? pending.length : visibleReviews.length;

  useEffect(() => {
    const requestedTab = Array.isArray(params.tab) ? params.tab[0] : params.tab;
    const rawTransactionId = Array.isArray(params.transaction_id)
      ? params.transaction_id[0]
      : params.transaction_id;
    const transactionId = Number(rawTransactionId);

    if (requestedTab === 'pending' || Number.isInteger(transactionId)) {
      setActiveTab('pending');
    }

    if (!Number.isInteger(transactionId) || lastOpenedDeepLink.current === rawTransactionId) {
      return;
    }

    const requestedReview = pending.find((item) => item.transaction_id === transactionId);
    if (!requestedReview) return;

    lastOpenedDeepLink.current = rawTransactionId ?? null;
    setActivePending(requestedReview);
    setRating(0);
    setComment('');
  }, [params.tab, params.transaction_id, pending]);

  function resetForm() {
    setActivePending(null);
    setRating(0);
    setComment('');
  }

  async function handleSubmitReview() {
    if (!activePending || rating < 1 || submitting) return;
    setSubmitting(true);
    try {
      await createReview({
        receiver_id: activePending.receiver_id,
        rating,
        comment: comment.trim() || undefined,
        transaction_id: activePending.transaction_id ?? undefined,
      });
      // The success buzz comes AFTER the server agreed; it used to fire before the request,
      // so a failed submission buzzed "success" and left the sheet open with no explanation.
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      resetForm();
      refreshPending();
      refreshReviews();
      // A review just written belongs on the Given tab.
      refreshGiven();
    } catch (err) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('reviews.submitFailed')), variant: 'danger' });
    } finally {
      setSubmitting(false);
    }
  }

  function handleDeleteReview(review: ReviewItem) {
    if (deletingId !== null) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    confirm({
      title: t('reviews.deleteConfirmTitle'),
      message: t('reviews.deleteConfirmMessage'),
      confirmLabel: t('reviews.delete'),
      cancelLabel: t('reviews.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        setDeletingId(review.id);
        try {
          await deleteReview(review.id);
          refreshReviews();
          refreshGiven();
        } catch (err) {
          showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('reviews.deleteFailed')), variant: 'danger' });
        } finally {
          setDeletingId(null);
        }
      },
    });
  }

  function handleRefresh() {
    if (activeTab === 'pending') {
      refreshPending();
    } else if (activeTab === 'given') {
      refreshGiven();
    } else {
      refreshReviews();
    }
  }

  return (
    <ModalErrorBoundary>
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('reviews.title')} backLabel={t('common:back')} fallbackHref="/(tabs)/profile" />
        <ScrollView
          contentContainerStyle={{ paddingBottom: 40 }}
          refreshControl={<RefreshControl refreshing={isLoading} onRefresh={handleRefresh} tintColor={primary} colors={[primary]} />}
        >
          <View className="gap-3">
            <HeroCard
              variant="default"
              className="mx-4 overflow-hidden rounded-panel p-0"
              style={{ borderWidth: 1, borderColor: withAlpha(primary, 0.16) }}
            >
              <View className="h-1.5 w-full" style={{ backgroundColor: primary }} />
              <HeroCard.Body className="gap-3 p-4">
                <View className="flex-row items-start gap-3">
                  <View
                    className="h-12 w-12 items-center justify-center rounded-3xl"
                    style={{ backgroundColor: withAlpha(primary, 0.14), borderWidth: 1, borderColor: withAlpha(primary, 0.2) }}
                  >
                    <Ionicons name="star-outline" size={23} color={primary} />
                  </View>
                  <View className="min-w-0 flex-1">
                    <Text className="text-xl font-bold leading-7" style={{ color: theme.text }} numberOfLines={1}>
                      {t('reviews.title')}
                    </Text>
                    <Text className="mt-1 text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={2}>
                      {t('reviews.subtitle')}
                    </Text>
                  </View>
                </View>
              </HeroCard.Body>
            </HeroCard>

            <HeroCard
              variant="default"
              className="mx-4 rounded-panel p-0"
              style={{ borderWidth: 1, borderColor: theme.border }}
            >
              <HeroCard.Body className="flex-row gap-2 p-2.5">
                <StatTile icon="chatbubble-ellipses-outline" label={t('reviews.total')} value={reviews.length} tone={primary} />
                <StatTile icon="star-outline" label={t('reviews.average')} value={formatDecimal(averageRating || 0, 1, 1)} tone="#f59e0b" />
                <StatTile icon="create-outline" label={t('reviews.pendingCount')} value={pending.length} tone="#22c55e" />
              </HeroCard.Body>
            </HeroCard>

            <Surface variant="default" className="mx-4 rounded-panel-inner p-1.5" style={{ borderWidth: 1, borderColor: theme.border }}>
              <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as ReviewTab)} variant="secondary">
                <Tabs.List>
                  <Tabs.ScrollView scrollAlign="start" contentContainerClassName="gap-1">
                    <Tabs.Indicator />
                    {TABS.map((tab) => (
                      <Tabs.Trigger key={tab} value={tab}>
                        <Tabs.Label>{t(`reviews.${tab}`)}</Tabs.Label>
                      </Tabs.Trigger>
                    ))}
                  </Tabs.ScrollView>
                </Tabs.List>
              </Tabs>
            </Surface>

            {visibleRowCount > 0 ? <View className="px-4"><RefreshFailedNotice error={error ? String(error) : null} onRetry={handleRefresh} /></View> : null}
            {isLoading && visibleRowCount === 0 ? (
              <View className="items-center justify-center py-14">
                <LoadingSpinner />
              </View>
            ) : error && visibleRowCount === 0 ? (
              <View className="px-4 py-8">
                <EmptyState
                  icon="warning-outline"
                  title={t('reviews.errorTitle')}
                  subtitle={String(error)}
                  actionLabel={t('common:buttons.retry')}
                  onAction={handleRefresh}
                />
              </View>
            ) : activeTab === 'pending' ? (
              <PendingList
                items={pending}
                activePending={activePending}
                submitting={submitting}
                onStart={(item) => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setActivePending(item);
                  setRating(0);
                  setComment('');
                }}
              />
            ) : visibleReviews.length > 0 ? (
              <View className="gap-3 px-4">
                {visibleReviews.map((review) => (
                  <ReviewCard
                    key={review.id}
                    review={review}
                    canDelete={activeTab === 'given'}
                    isDeleting={deletingId === review.id}
                    onDelete={() => void handleDeleteReview(review)}
                  />
                ))}
              </View>
            ) : (
              <View className="px-4 py-8">
                <EmptyState
                  icon="star-outline"
                  title={activeTab === 'given' ? t('reviews.emptyGivenTitle') : t('reviews.emptyReceivedTitle')}
                  subtitle={t('reviews.emptySubtitle')}
                />
              </View>
            )}
          </View>
        </ScrollView>
        <BottomSheet visible={activePending !== null} onClose={resetForm} snapPoints={['52%', '84%']} scrollable>
          {activePending ? (
            <PendingReviewForm
              item={activePending}
              rating={rating}
              comment={comment}
              submitting={submitting}
              onCancel={resetForm}
              onRatingChange={setRating}
              onCommentChange={setComment}
              onSubmit={() => void handleSubmitReview()}
            />
          ) : null}
        </BottomSheet>
        {confirmDialog}
      </SafeAreaView>
    </ModalErrorBoundary>
  );
}

function PendingList({
  items,
  activePending,
  submitting,
  onStart,
}: {
  items: PendingReview[];
  activePending: PendingReview | null;
  submitting: boolean;
  onStart: (item: PendingReview) => void;
}) {
  const { t } = useTranslation(['profile']);
  const primary = usePrimaryColor();
  const theme = useTheme();

  if (items.length === 0) {
    return (
      <View className="px-4 py-8">
        <EmptyState icon="checkmark-circle-outline" title={t('reviews.emptyPendingTitle')} subtitle={t('reviews.emptySubtitle')} />
      </View>
    );
  }

  return (
    <View className="gap-3 px-4">
      {items.map((item) => {
        const isActive = activePending?.exchange_id === item.exchange_id;
        return (
          <HeroCard
            key={item.exchange_id}
            variant="default"
            className="overflow-hidden rounded-panel p-0"
            style={{ borderWidth: 1, borderColor: theme.border }}
          >
            <View className="absolute bottom-0 left-0 top-0 w-1.5" style={{ backgroundColor: primary }} />
            <HeroCard.Body className="gap-3 p-3.5 pl-5">
              <MemberLink
                memberId={item.receiver_id}
                name={item.receiver_name}
                details={[item.exchange_title && t('reviews.forExchange', { title: item.exchange_title })]}
                className="rounded-xl"
                contentClassName="flex-row items-center gap-3"
                testID={`pending-review-member-${item.exchange_id}`}
              >
                <View
                  className="rounded-full p-1"
                  style={{ backgroundColor: withAlpha(primary, 0.1), borderWidth: 1, borderColor: withAlpha(primary, 0.18) }}
                >
                  <Avatar uri={item.receiver_avatar ?? undefined} name={item.receiver_name} size={44} decorative />
                </View>
                <View className="min-w-0 flex-1 gap-1">
                  <Text className="text-[17px] font-bold leading-6" style={{ color: theme.text }} numberOfLines={1}>
                    {item.receiver_name}
                  </Text>
                  {item.exchange_title ? (
                    <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={2}>
                      {t('reviews.forExchange', { title: item.exchange_title })}
                    </Text>
                  ) : null}
                </View>
              </MemberLink>

              <HeroButton
                size="sm"
                variant={isActive ? 'secondary' : 'primary'}
                isDisabled={submitting}
                onPress={() => onStart(item)}
              >
                {isActive ? <Ionicons name="create-outline" size={14} color={primary} /> : <AccentIcon name="create-outline" size={14} />}
                <HeroButton.Label>{t('reviews.write')}</HeroButton.Label>
              </HeroButton>
            </HeroCard.Body>
          </HeroCard>
        );
      })}
    </View>
  );
}

function PendingReviewForm({
  item,
  rating,
  comment,
  submitting,
  onCancel,
  onRatingChange,
  onCommentChange,
  onSubmit,
}: {
  item: PendingReview;
  rating: number;
  comment: string;
  submitting: boolean;
  onCancel: () => void;
  onRatingChange: (rating: number) => void;
  onCommentChange: (comment: string) => void;
  onSubmit: () => void;
}) {
  const { t } = useTranslation(['profile']);
  const theme = useTheme();

  return (
    <View className="gap-4 py-2">
      <View className="flex-row items-center gap-3">
        <Avatar uri={item.receiver_avatar ?? undefined} name={item.receiver_name} size={46} />
        <View className="min-w-0 flex-1">
          <Text className="text-lg font-bold" style={{ color: theme.text }} numberOfLines={1}>
            {item.receiver_name}
          </Text>
          {item.exchange_title ? (
            <Text className="text-sm" style={{ color: theme.textSecondary }} numberOfLines={2}>
              {t('reviews.forExchange', { title: item.exchange_title })}
            </Text>
          ) : null}
        </View>
      </View>
      <StarPicker rating={rating} onChange={onRatingChange} />
      <Input
        label={t('reviews.comment')}
        placeholder={t('reviews.commentPlaceholder')}
        value={comment}
        onChangeText={onCommentChange}
        multiline
        numberOfLines={4}
        textAlignVertical="top"
        containerClassName="mb-0"
      />
      <View className="flex-row gap-2">
        <HeroButton className="flex-1" variant="secondary" onPress={onCancel} isDisabled={submitting}>
          <HeroButton.Label>{t('reviews.cancel')}</HeroButton.Label>
        </HeroButton>
        <HeroButton className="flex-1" variant="primary" onPress={onSubmit} isDisabled={rating < 1 || submitting}>
          <HeroButton.Label>{t('reviews.submit')}</HeroButton.Label>
        </HeroButton>
      </View>
    </View>
  );
}

function ReviewCard({
  review,
  canDelete,
  isDeleting,
  onDelete,
}: {
  review: ReviewItem;
  canDelete: boolean;
  isDeleting: boolean;
  onDelete: () => void;
}) {
  const { t } = useTranslation(['profile']);
  const theme = useTheme();
  const primary = usePrimaryColor();
  // A review the member wrote names who it is about: the server sends no writer with those.
  const person = review.receiver ?? (review.is_anonymous ? null : review.reviewer);
  const displayName = userName(person) || t(review.is_anonymous ? 'reviews.anonymous' : 'common:labels.member');
  const tone = Number(review.rating || 0) >= 4 ? '#f59e0b' : primary;

  return (
    <HeroCard
      variant="default"
      className="overflow-hidden rounded-panel p-0"
      style={{ borderWidth: 1, borderColor: theme.border }}
    >
      <View className="absolute bottom-0 left-0 top-0 w-1.5" style={{ backgroundColor: tone }} />
      <HeroCard.Body className="gap-3 p-3.5 pl-5">
        <View className="flex-row items-start justify-between gap-3">
          <MemberLink
            memberId={person?.id}
            name={displayName}
            details={[t('reviews.ratingLabel', { rating: review.rating })]}
            className="min-w-0 flex-1 rounded-xl"
            contentClassName="flex-row items-start gap-3"
            testID={`review-member-${review.id}`}
          >
            <View
              className="rounded-full p-1"
              style={{ backgroundColor: withAlpha(tone, 0.1), borderWidth: 1, borderColor: withAlpha(tone, 0.18) }}
            >
              <Avatar uri={person?.avatar_url ?? person?.avatar ?? undefined} name={displayName} size={44} decorative />
            </View>
            <View className="min-w-0 flex-1 gap-1">
              <Text className="text-[17px] font-bold leading-6" style={{ color: theme.text }} numberOfLines={1}>
                {displayName}
              </Text>
              <StarRating rating={review.rating} />
            </View>
          </MemberLink>
          {canDelete ? (
            <HeroButton size="sm" variant="danger-soft" onPress={onDelete} isDisabled={isDeleting} accessibilityLabel={t('reviews.delete')}>
              <Ionicons name="trash-outline" size={16} color={theme.error} />
              <HeroButton.Label>{t('reviews.delete')}</HeroButton.Label>
            </HeroButton>
          ) : null}
        </View>
        {review.comment ? (
          <Surface
            variant="secondary"
            className="rounded-panel-inner p-3"
            style={{ borderWidth: 1, borderColor: withAlpha(tone, 0.14) }}
          >
            <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
              {review.comment}
            </Text>
          </Surface>
        ) : null}
        <View className="flex-row flex-wrap gap-2 pl-1">
          <Surface variant="secondary" className="self-start flex-row items-center gap-1 rounded-full px-3 py-1.5">
            <Ionicons name="star" size={12} color={tone} />
            <Text className="text-xs font-medium" style={{ color: theme.textSecondary }}>
              {t('reviews.ratingLabel', { rating: review.rating })}
            </Text>
          </Surface>
        </View>
      </HeroCard.Body>
    </HeroCard>
  );
}

function StarPicker({ rating, onChange }: { rating: number; onChange: (rating: number) => void }) {
  const { t } = useTranslation(['profile']);
  const theme = useTheme();
  return (
    <View className="flex-row justify-between gap-1">
      {[1, 2, 3, 4, 5].map((star) => (
        <HeroButton key={star} isIconOnly variant="secondary" className="flex-1" accessibilityLabel={t('reviews.rateStar', { star })} onPress={() => onChange(star)}>
          <Ionicons name={star <= rating ? 'star' : 'star-outline'} size={22} color={star <= rating ? '#f59e0b' : theme.textMuted} />
        </HeroButton>
      ))}
    </View>
  );
}

function StarRating({ rating }: { rating: number }) {
  const { t } = useTranslation(['profile']);
  const theme = useTheme();
  return (
    <View className="flex-row items-center gap-0.5" accessibilityLabel={t('reviews.ratingLabel', { rating })}>
      {[1, 2, 3, 4, 5].map((star) => (
        <Ionicons key={star} name={star <= rating ? 'star' : 'star-outline'} size={14} color={star <= rating ? '#f59e0b' : theme.textMuted} />
      ))}
    </View>
  );
}

function StatTile({
  icon,
  label,
  value,
  tone,
}: {
  icon: IoniconName;
  label: string;
  value: number | string;
  tone: string;
}) {
  const theme = useTheme();

  return (
    <Surface
      variant="secondary"
      className="min-w-0 flex-1 gap-1.5 rounded-panel-inner p-3"
      style={{ borderWidth: 1, borderColor: withAlpha(tone, 0.14) }}
    >
      <View className="h-8 w-8 items-center justify-center rounded-2xl" style={{ backgroundColor: withAlpha(tone, 0.14) }}>
        <Ionicons name={icon} size={17} color={tone} />
      </View>
      <Text className="text-xl font-bold" style={{ color: theme.text }} numberOfLines={1}>
        {value}
      </Text>
      <Text className="text-[11px] font-semibold uppercase leading-4" style={{ color: theme.textSecondary }} numberOfLines={2}>
        {label}
      </Text>
    </Surface>
  );
}

function userName(user?: ReviewUser | null): string {
  if (!user) return '';
  const fullName = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
  return user.name?.trim() || fullName;
}

export default withRouteGate(ReviewsScreen, 'reviews');
