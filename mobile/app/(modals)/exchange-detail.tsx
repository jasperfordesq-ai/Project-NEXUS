// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import ContentTranslation from '@/components/ContentTranslation';
import { formatDecimal, parseDecimalInput } from '@/lib/utils/decimal';
import { useEffect, useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  RefreshControl,
  Share,
  Keyboard,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useBottomInset } from '@/lib/ui/rootInsets';
import { useLocalSearchParams, router, useFocusEffect, type Href } from 'expo-router';
import { Ionicons } from '@/components/ui/Icon';
import { useTranslation } from 'react-i18next';
import * as Haptics from '@/lib/haptics';
import { Card as HeroCard, Spinner, Surface } from 'heroui-native';
import { Chip } from '@/components/ui/StatusChip';
import { Button as HeroButton } from '@/components/ui/NativeButton';

import {
  checkActiveExchange,
  createExchangeRequest,
  deleteExchange,
  getExchange,
  getExchangeWorkflowConfig,
  reportExchange,
  renewExchange,
  saveExchange,
  toggleExchangeLike,
  unsaveExchange,
  type ActiveExchange,
  type RelatedExchange,
  type Exchange,
} from '@/lib/api/exchanges';
import { formatEquipmentDetail, formatExperienceDetail, readListingDescription } from '@/lib/exchanges/serviceDetails';
import { announceListingSaved, listingsVersion, markListingsStale } from '@/lib/listings/listingChanges';
import { listingHoursLabel } from '@/lib/listings/listingHours';
import { listingSavingEnabled } from '@/lib/listings/listingSettings';
import { ownerStateOf } from '@/lib/listings/ownerState';
import { useApi } from '@/lib/hooks/useApi';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme, type Theme } from '@/lib/hooks/useTheme';
import { useAuth } from '@/lib/hooks/useAuth';
import { buildWebUrl } from '@/lib/utils/webUrl';
import { contrastText } from '@/lib/utils/color';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';
import Avatar from '@/components/ui/Avatar';
import BottomSheet from '@/components/ui/BottomSheet';
import Input from '@/components/ui/Input';
import TextArea from '@/components/ui/TextArea';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import { useConfirm } from '@/components/ui/useConfirm';
import VerificationBadgeRow from '@/components/verification/VerificationBadgeRow';
import CommentSheet from '@/components/comments/CommentSheet';
import NativePressable from '@/components/ui/NativePressable';
import { dateLocale } from '@/lib/utils/dateLocale';
import { describeApiError } from '@/lib/api/describeApiError';
import { ApiResponseError } from '@/lib/api/client';
import { isRefusalStatus } from '@/lib/api/refusal';
import { withRouteGate } from '@/components/withRouteGate';
import RemoteImage from '@/components/ui/RemoteImage';
import ItemCover from '@/components/ui/ItemCover';
import CategoryLabel from '@/components/ui/CategoryLabel';
import { listingColour, useItemPalette, useListingThemeColours } from '@/lib/theme/useItemColours';
import type { ReactionsSummary } from '@/lib/api/feed';
import { announceFeedLike } from '@/lib/feed/feedListEdits';

interface DetailStateProps {
  title: string;
  backLabel: string;
  message: string;
  onAction: () => void;
  onRetry?: () => void;
}

const reportReasons = ['safety_concern', 'inappropriate', 'misleading', 'spam', 'not_timebank_service', 'other'] as const;

function DetailState({ title, backLabel, message, onAction, onRetry }: DetailStateProps) {
  const theme = useTheme();
  const { t } = useTranslation('common');

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar title={title} backLabel={backLabel} fallbackHref="/(tabs)/exchanges" />
      <Surface variant="secondary" className="mx-4 my-8 items-center gap-4 rounded-panel p-6">
        <Ionicons name="alert-circle-outline" size={28} color={theme.error} />
        <Text className="text-center text-sm text-muted-foreground">{message}</Text>
        {onRetry ? (
          <HeroButton onPress={onRetry}>
            <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
          </HeroButton>
        ) : null}
        <HeroButton variant="secondary" onPress={onAction}>
          <HeroButton.Label>{backLabel}</HeroButton.Label>
        </HeroButton>
      </Surface>
    </SafeAreaView>
  );
}

function ExchangeDetailModal() {
  return (
    <ModalErrorBoundary>
      <ExchangeDetailModalInner />
    </ModalErrorBoundary>
  );
}

function ExchangeDetailModalInner() {
  const { t } = useTranslation(['exchanges', 'common', 'messages']);
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const primary = usePrimaryColor();
  const palette = useItemPalette();
  const themeColours = useListingThemeColours();
  const onPrimary = contrastText(primary);
  const theme = useTheme();
  const bottomInset = useBottomInset();
  const { tenant, hasFeature, hasModule } = useTenant();
  const { user: currentUser } = useAuth();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isRenewing, setIsRenewing] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  // Null until the server has said whether this community uses exchange requests.
  const [workflowEnabled, setWorkflowEnabled] = useState<boolean | null>(null);
  const [activeExchange, setActiveExchange] = useState<ActiveExchange | null>(null);
  /*
    🔴 Bumped on every focus so the two checks below re-run. They used to run once per
    listing id: after the member cancelled the exchange on its own screen and came back,
    this screen still said "Exchange active" and refused a new request (audit 2026-09-07,
    B/F-09). Deep-linking to the same id never remounts, so the id alone cannot do it.
  */
  const [workflowCheckVersion, setWorkflowCheckVersion] = useState(0);
  useFocusEffect(
    useCallback(() => {
      setWorkflowCheckVersion((version) => version + 1);
    }, []),
  );
  const [showRequestForm, setShowRequestForm] = useState(false);
  const [requestMessage, setRequestMessage] = useState('');
  const [requestHours, setRequestHours] = useState('');
  const [isLiked, setIsLiked] = useState(false);
  const [likesCount, setLikesCount] = useState(0);
  const [commentsCount, setCommentsCount] = useState(0);
  const [isLiking, setIsLiking] = useState(false);
  const [showComments, setShowComments] = useState(false);
  const [showReportForm, setShowReportForm] = useState(false);
  const [isReporting, setIsReporting] = useState(false);
  const [isReported, setIsReported] = useState(false);
  const [reportReason, setReportReason] = useState('');
  const [reportDetails, setReportDetails] = useState('');
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  // React state is rendered asynchronously. Two taps delivered before the next
  // render used to enter the same handler twice and send duplicate writes even
  // though the button became disabled afterwards. Refs close that same-frame
  // window; state remains the source of truth for the visible loading UI.
  const submittingRef = useRef(false);
  const savingRef = useRef(false);
  const likingRef = useRef(false);
  const reportingRef = useRef(false);
  const renewingRef = useRef(false);
  const deletingRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => { isMountedRef.current = false; };
  }, []);

  const exchangeId = typeof id === 'string' && /^\d+$/.test(id) ? Number(id) : NaN;
  const safeExchangeId = Number.isSafeInteger(exchangeId) && exchangeId > 0 ? exchangeId : 0;

  const { data, isLoading, error, errorStatus, refresh } = useApi(
    () => getExchange(safeExchangeId),
    [safeExchangeId],
    { enabled: safeExchangeId > 0 },
  );

  // Changed on its own edit form, which comes back here: this page then still showed the old text.
  const shownVersion = useRef(listingsVersion());
  useFocusEffect(
    useCallback(() => {
      if (shownVersion.current === listingsVersion()) return;
      shownVersion.current = listingsVersion();
      refresh();
    }, [refresh]),
  );

  // Support both { data: Exchange } wrapper and bare Exchange responses.
  const exchange: Exchange | undefined = (data as { data?: Exchange })?.data ?? (data as Exchange | null) ?? undefined;

  useEffect(() => {
    if (safeExchangeId <= 0) return;
    let cancelled = false;

    void getExchangeWorkflowConfig()
      .then((response) => {
        if (cancelled) return;
        const config = 'data' in response ? response.data : response;
        setWorkflowEnabled(Boolean(config?.exchange_workflow_enabled));
      })
      .catch(() => {
        if (!cancelled) setWorkflowEnabled(false);
      });

    void checkActiveExchange(safeExchangeId)
      .then((response) => {
        if (cancelled) return;
        const exchange = response && 'data' in response ? response.data : response;
        setActiveExchange(exchange ?? null);
      })
      .catch(() => {
        if (!cancelled) setActiveExchange(null);
      });

    return () => {
      cancelled = true;
    };
  }, [safeExchangeId, workflowCheckVersion]);

  useEffect(() => {
    if (exchange) {
      setIsSaved(Boolean(exchange.is_favorited));
      setIsLiked(Boolean(exchange.is_liked));
      setLikesCount(exchange.likes_count ?? 0);
      setCommentsCount(exchange.comments_count ?? 0);
      setIsReported(Boolean(exchange.is_reported));
      setShowComments(false);
      setActiveImageIndex(0);
    }
  }, [exchange]);

  /*
    The member already has an exchange open for this listing. Take them to it — the toast
    that used to sit here named the problem and offered no way to it (B/F-09).
  */
  const openActiveExchange = useCallback(() => {
    if (!activeExchange) return;
    router.push({ pathname: '/(modals)/exchange-request-detail', params: { id: String(activeExchange.id) } } as unknown as Href);
  }, [activeExchange]);

  const handleAction = useCallback(
    (recipientId: number, recipientName: string) => {
      if (submittingRef.current) return;
      submittingRef.current = true;
      setIsSubmitting(true);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      router.push({
        pathname: '/(modals)/thread',
        params: { recipientId: String(recipientId), name: recipientName, listing: String(safeExchangeId) },
      });
      // Reset after navigation begins so the button is re-enabled if user returns
      setTimeout(() => {
        if (!isMountedRef.current) return;
        submittingRef.current = false;
        setIsSubmitting(false);
      }, 600);
    },
    [safeExchangeId],
  );

  if (safeExchangeId === 0) {
    return (
      <DetailState
        title={t('detailTitle')}
        backLabel={t('common:back')}
        message={t('detail.invalidId')}
        onAction={() => router.back()}
      />
    );
  }

  if (isLoading && !exchange) return <LoadingSpinner />;

  if (error || !exchange) {
    return (
      <DetailState
        title={t('detailTitle')}
        backLabel={t('common:back')}
        message={error ?? t('detail.notFound')}
        onAction={() => router.back()}
        onRetry={error && !isRefusalStatus(errorStatus)
          && (!errorStatus || errorStatus >= 500 || errorStatus === 408 || errorStatus === 429) ? refresh : undefined}
      />
    );
  }

  // Guard against missing user object — API may return exchange without nested user
  const listing = exchange;
  const exchangeUser: NonNullable<Exchange['user']> = listing.user ?? { id: 0 };
  const exchangeUserName = listing.author_name
    || exchangeUser.name
    || `${exchangeUser.first_name ?? ''} ${exchangeUser.last_name ?? ''}`.trim()
    || t('detail.communityMember');
  const exchangeUserAvatar = exchangeUser.avatar_url ?? exchangeUser.avatar ?? listing.author_avatar ?? null;
  const isOwner = currentUser?.id === (listing.user_id ?? exchangeUser.id);
  const listingImages = [
    ...(listing.images ?? [])
      .map((image) => ({
        id: image.id,
        url: resolveImageUrl(image.url),
        altText: image.alt_text ?? null,
      }))
      .filter((image): image is { id: number; url: string; altText: string | null } => typeof image.url === 'string' && image.url.length > 0),
    ...(listing.image_url ? [{ id: 0, url: resolveImageUrl(listing.image_url), altText: listing.image_alt || null }] : []),
  ]
    .filter((image): image is { id: number; url: string; altText: string | null } => typeof image.url === 'string' && image.url.length > 0)
    .filter((image, index, images) => images.findIndex((candidate) => candidate.url === image.url) === index);
  const activeImage = listingImages[Math.min(activeImageIndex, Math.max(listingImages.length - 1, 0))] ?? null;
  const accent = listing.type === 'offer' ? theme.success : theme.warning;
  const details = readListingDescription(listing.description, t);
  const hoursLabel = listingHoursLabel(listing.hours_estimate, t);
  const ownerState = isOwner ? ownerStateOf(listing) : null;
  // 🔴 Only a listing that ends can be renewed. Offered on every listing, it gave one with no
  // end date an end date, and the listing was taken down 30 days later.
  const canRenew = ownerState === 'expired' || (ownerState === 'live' && Boolean(listing.expires_at));
  const categoryLabel = listing.category_name ?? t('category');
  // The same colour as this offer's card and its page on the website.
  const colour = listingColour(listing, themeColours, palette);
  const cover = (
    <ItemCover
      colour={colour}
      icon={listing.type === 'offer' ? 'gift-outline' : 'hand-left-outline'}
      size="lg"
      style={{ width: '100%', height: 160 }}
      testID="exchange-detail-cover"
    />
  );
  const locationLabel = listing.location ?? t('detail.onlineOrFlexible');
  const serviceTypeLabel = listing.service_type ? t(`serviceType.${listing.service_type}`) : null;
  const tags = Array.isArray(listing.skill_tags) ? listing.skill_tags.filter(Boolean) : [];
  // A typed value goes through the locale-aware parser ("1,5" used to become NaN and was
  // sent as `proposed_hours: null` with no warning); an empty field falls back to the listing.
  const requestHoursValue = requestHours.trim()
    ? (parseDecimalInput(requestHours) ?? Number.NaN)
    : Number(listing.hours_estimate || listing.estimated_hours || 1);
  const authorRating = listing.author_rating ?? exchangeUser.average_rating ?? null;
  const authorReviews = listing.author_reviews_count ?? exchangeUser.reviews_count ?? 0;
  const authorExchanges = listing.author_exchanges_count ?? 0;
  const memberOffers = uniqueRelatedListings(listing.member_offers ?? [], listing.id, listing.title);
  const memberRequests = uniqueRelatedListings(listing.member_requests ?? [], listing.id, listing.title);
  const viewCount = listing.views_count ?? listing.view_count ?? 0;
  const saveCount = listing.save_count ?? 0;
  const responseCount = listing.responses_count ?? 0;
  const contactCount = listing.contact_count ?? 0;
  // The same switches as the conversation screen; without them the button led to "not available".
  const canMessage = hasModule('messages') && hasFeature('direct_messaging');
  const canSave = listingSavingEnabled(tenant);
  const canRequest = workflowEnabled !== false;
  const showMemberActions = !isOwner && exchangeUser.id > 0 && (canMessage || canSave || canRequest);
  // useBottomInset, not insets.bottom: the raw hook reports 0 inside Android modal
  // screens, which put this footer under the 3-button nav bar.
  const footerBottomPadding = Math.max(16, bottomInset + 12);
  const footerReservedSpace = showMemberActions ? footerBottomPadding + 112 : 32;
  const requestActionLabel = activeExchange ? t('detail.exchangeActive') : t('detail.requestExchange');

  async function handleShare() {
    try {
      await Share.share({
        title: exchange!.title,
        // Slug-prefixed so the link resolves to this community on the shared host.
        message: `${exchange!.title}\n${buildWebUrl(tenant?.slug, `/listings/${exchange!.id}`)}`,
        url: buildWebUrl(tenant?.slug, `/listings/${exchange!.id}`),
      });
    } catch {
      // User cancelled or share failed — silently ignore
    }
  }

  async function handleSaveToggle() {
    if (savingRef.current) return;
    savingRef.current = true;
    setIsSaving(true);
    const nextSaved = !isSaved;
    setIsSaved(nextSaved);
    try {
      if (nextSaved) {
        await saveExchange(listing.id);
      } else {
        await unsaveExchange(listing.id);
      }
      // Before the check below: the member may already be back on the Listings page.
      announceListingSaved(listing.id, nextSaved);
      if (!isMountedRef.current) return;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch (err) {
      let recovered = false;
      if (err instanceof ApiResponseError && err.status === 0) {
        try {
          const readback = await getExchange(listing.id);
          recovered = Boolean(readback.data.is_favorited) === nextSaved;
        } catch {
          // Preserve the original uncertain failure below.
        }
      }
      if (recovered) announceListingSaved(listing.id, nextSaved);
      if (!isMountedRef.current) return;
      if (recovered) {
        setIsSaved(nextSaved);
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      } else {
        setIsSaved(!nextSaved);
        showToast({ title: t('detail.actionFailedTitle'), description: describeApiError(err, t('detail.saveFailed')), variant: 'danger' });
      }
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }

  async function handleLikeToggle() {
    if (likingRef.current) return;
    likingRef.current = true;
    setIsLiking(true);
    const wasLiked = isLiked;
    const previousCount = likesCount;
    setIsLiked(!wasLiked);
    setLikesCount((current) => wasLiked ? Math.max(0, current - 1) : current + 1);
    try {
      const response = await toggleExchangeLike(listing.id);
      const payload = (response.data ?? response) as { liked?: boolean; status?: string; action?: string; likes_count?: number; reactions?: ReactionsSummary };
      const nextLiked = payload.liked ?? (payload.status === 'liked' || payload.action === 'liked' || !wasLiked);
      const nextCount = payload.likes_count ?? Math.max(0, previousCount + (nextLiked ? 1 : -1));
      // Before the check below: the member may already be back in the feed.
      announceFeedLike({ type: 'listing', id: listing.id }, Boolean(nextLiked), nextCount, payload.reactions);
      if (!isMountedRef.current) return;
      setIsLiked(Boolean(nextLiked));
      setLikesCount(nextCount);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch (err) {
      let recovered: Exchange | null = null;
      if (err instanceof ApiResponseError && err.status === 0) {
        try {
          const readback = await getExchange(listing.id);
          if (Boolean(readback.data.is_liked) === !wasLiked) recovered = readback.data;
        } catch {
          // Preserve the original uncertain failure below.
        }
      }
      const recoveredCount = recovered?.likes_count ?? (wasLiked ? Math.max(0, previousCount - 1) : previousCount + 1);
      if (recovered) announceFeedLike({ type: 'listing', id: listing.id }, !wasLiked, recoveredCount);
      if (!isMountedRef.current) return;
      if (recovered) {
        setIsLiked(!wasLiked);
        setLikesCount(recoveredCount);
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      } else {
        setIsLiked(wasLiked);
        setLikesCount(previousCount);
        showToast({ title: t('detail.actionFailedTitle'), description: describeApiError(err, t('detail.likeFailed')), variant: 'danger' });
      }
    } finally {
      likingRef.current = false;
      setIsLiking(false);
    }
  }

  function handleToggleComments() {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setShowComments(true);
  }

  function closeReport() {
    setIsReported(true);
    setShowReportForm(false);
    setReportReason('');
    setReportDetails('');
  }

  function showAlreadyReported() {
    showToast({ title: t('detail.reportAlreadyTitle'), description: t('detail.reportAlreadyMessage'), variant: 'default' });
    closeReport();
  }

  async function handleReportSubmit() {
    if (!isMountedRef.current || reportingRef.current || isReported || !reportReason.trim()) return;
    reportingRef.current = true;
    setIsReporting(true);
    try {
      const response = await reportExchange(listing.id, {
        reason: reportReason.trim(),
        details: reportDetails.trim() || undefined,
      });
      if (!isMountedRef.current) return;
      if (response.code === 'ALREADY_REPORTED') {
        showAlreadyReported();
        return;
      }
      showToast({ title: t('detail.reportSentTitle'), description: t('detail.reportSentMessage'), variant: 'success' });
      closeReport();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      if (!isMountedRef.current) return;
      // The server answers a second report with an error; it is not a failure to the member.
      if (err instanceof ApiResponseError && err.code === 'ALREADY_REPORTED') {
        showAlreadyReported();
        return;
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('detail.actionFailedTitle'), description: describeApiError(err, t('detail.reportFailed')), variant: 'danger' });
    } finally {
      reportingRef.current = false;
      if (isMountedRef.current) setIsReporting(false);
    }
  }

  function announceRenewed(until: string | null | undefined) {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    showToast({
      title: t('detail.renewedTitle'),
      description: until ? t('mine.visibleUntil', { date: formatDate(until) }) : undefined,
      variant: 'success',
    });
  }

  async function handleRenew() {
    if (renewingRef.current) return;
    renewingRef.current = true;
    setIsRenewing(true);
    try {
      const response = await renewExchange(listing.id);
      markListingsStale();
      if (!isMountedRef.current) return;
      refresh();
      announceRenewed(response.data?.new_expires_at);
    } catch (err) {
      let recovered = false;
      let until: string | null | undefined;
      if (err instanceof ApiResponseError && err.status === 0) {
        try {
          const readback = (await getExchange(listing.id)).data;
          until = readback.expires_at;
          recovered = Number(readback.renewal_count ?? 0) > Number(listing.renewal_count ?? 0)
            || Boolean(readback.renewed_at && readback.renewed_at !== listing.renewed_at)
            || Boolean(readback.expires_at && readback.expires_at !== listing.expires_at);
        } catch {
          // Preserve the original uncertain failure below.
        }
      }
      if (recovered) markListingsStale();
      if (!isMountedRef.current) return;
      if (recovered) {
        refresh();
        announceRenewed(until);
      } else {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        showToast({ title: t('detail.actionFailedTitle'), description: describeApiError(err, t('detail.renewFailed')), variant: 'danger' });
      }
    } finally {
      renewingRef.current = false;
      setIsRenewing(false);
    }
  }

  function handleDelete() {
    confirm({
      title: t('detail.deleteTitle'),
      message: t('detail.deleteMessage'),
      confirmLabel: t('detail.deleteConfirm'),
      cancelLabel: t('detail.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        if (deletingRef.current) return;
        deletingRef.current = true;
        setIsDeleting(true);
        try {
          await deleteExchange(listing.id);
          markListingsStale();
          if (!isMountedRef.current) return;
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          router.replace('/(tabs)/exchanges' as Href);
        } catch (err) {
          let recovered = false;
          if (err instanceof ApiResponseError && err.status === 0) {
            try {
              await getExchange(listing.id);
            } catch (readbackError) {
              recovered = readbackError instanceof ApiResponseError && readbackError.status === 404;
            }
          }
          if (recovered) markListingsStale();
          if (!isMountedRef.current) return;
          if (recovered) {
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            router.replace('/(tabs)/exchanges' as Href);
          } else {
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
            showToast({ title: t('detail.actionFailedTitle'), description: describeApiError(err, t('detail.deleteFailed')), variant: 'danger' });
          }
        } finally {
          deletingRef.current = false;
          setIsDeleting(false);
        }
      },
    });
  }

  async function handleRequestExchange() {
    if (submittingRef.current || activeExchange) {
      if (activeExchange) {
        openActiveExchange();
      }
      return;
    }
    if (requestHours.trim() && !(Number.isFinite(requestHoursValue) && requestHoursValue > 0)) {
      showToast({ title: t('detail.actionFailedTitle'), description: t('validation.invalidCredits'), variant: 'warning' });
      return;
    }
    submittingRef.current = true;
    setIsSubmitting(true);
    Keyboard.dismiss();
    try {
      const response = await createExchangeRequest({
        listing_id: listing.id,
        proposed_hours: Number.isFinite(requestHoursValue) && requestHoursValue > 0 ? requestHoursValue : null,
        message: requestMessage.trim() || null,
      });
      if (!isMountedRef.current) return;
      setActiveExchange(response.data);
      setShowRequestForm(false);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast({ title: t('detail.exchangeRequestedTitle'), description: t('detail.exchangeRequestedMessage'), variant: 'success' });
    } catch (err) {
      let recovered: ActiveExchange | null = null;
      if (err instanceof ApiResponseError && err.status === 0) {
        try {
          const readback = await checkActiveExchange(listing.id);
          recovered = readback && 'data' in readback ? readback.data : readback;
        } catch {
          // Preserve the original uncertain failure below.
        }
      }
      if (!isMountedRef.current) return;
      if (recovered) {
        setActiveExchange(recovered);
        setShowRequestForm(false);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showToast({ title: t('detail.exchangeRequestedTitle'), description: t('detail.exchangeRequestedMessage'), variant: 'success' });
      } else {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        showToast({ title: t('detail.actionFailedTitle'), description: describeApiError(err, t('detail.exchangeRequestFailed')), variant: 'danger' });
      }
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  }

  return (
    <SafeAreaView
      testID="exchange-detail-screen"
      className="flex-1 bg-background"
      style={{ flex: 1, backgroundColor: theme.bg }}
    >
      <AppTopBar
        title={t('detailTitle')}
        backLabel={t('common:back')}
        fallbackHref="/(tabs)/exchanges"
        rightAction={{ accessibilityLabel: t('share'), icon: 'share-outline', onPress: handleShare }}
      />
      <ScrollView
        testID="exchange-detail-scroll"
        style={{ flex: 1, backgroundColor: theme.bg }}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: footerReservedSpace, gap: 12 }}
        refreshControl={
          <RefreshControl
            refreshing={isLoading && Boolean(exchange)}
            onRefresh={refresh}
            tintColor={primary}
            colors={[primary]}
          />
        }
      >
        {/* It looked exactly like a live listing, so the member assumed others could see it. */}
        {ownerState && ownerState !== 'live' ? (
          <Surface testID="exchange-detail-state" variant="secondary" className="flex-row items-start gap-3 rounded-panel-inner p-4">
            <Ionicons
              name={ownerState === 'review' ? 'hourglass-outline' : 'alert-circle-outline'}
              size={18}
              color={ownerState === 'rejected' ? theme.error : theme.warning}
            />
            <Text className="min-w-0 flex-1 text-sm leading-5" style={{ color: theme.text }}>
              {[
                t(`mine.state.${ownerState}`),
                ownerState === 'rejected' && listing.rejection_reason
                  ? t('mine.rejectedReason', { reason: listing.rejection_reason }) : null,
              ].filter(Boolean).join(' ')}
            </Text>
          </Surface>
        ) : null}

        <HeroCard variant="default" className="overflow-hidden">
          <View className="h-1 w-full" style={{ backgroundColor: accent }} />
          {activeImage ? (
            <View className="gap-2">
              <NativePressable
                accessibilityLabel={[activeImage.altText ?? listing.title, t('messages:thread.attachments.openPhoto')].filter(Boolean).join('. ')}
                onPress={() => router.push({ pathname: '/(modals)/image-viewer', params: { uri: activeImage.url, title: listing.title ?? '' } })}
                feedback="highlight"
              >
                <RemoteImage uri={activeImage.url} style={{ width: '100%', height: 180 }} contentFit="cover" fallback={cover} />
              </NativePressable>
              {listingImages.length > 1 ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 12, paddingBottom: 10 }}>
                  {listingImages.map((image, index) => {
                    const isActive = image.url === activeImage.url;
                    return (
                      <HeroButton
                        key={`${image.id}-${image.url}`}
                        isIconOnly
                        variant="ghost"
                        accessibilityRole="button"
                        accessibilityLabel={t('detail.imageThumbnail', { number: index + 1 })}
                        onPress={() => setActiveImageIndex(index)}
                        className={`h-[62px] w-[62px] overflow-hidden rounded-2xl border p-0 ${isActive ? 'border-primary' : 'border-border'}`}
                        accessibilityState={{ selected: isActive }}
                      >
                        <RemoteImage uri={image.url} style={{ width: 58, height: 58 }} contentFit="cover" />
                      </HeroButton>
                    );
                  })}
                </ScrollView>
              ) : null}
            </View>
          ) : cover}
          <HeroCard.Body className="gap-4 px-4 py-4">
            <View className="flex-row flex-wrap gap-2">
              <Chip color={exchange.type === 'offer' ? 'success' : 'warning'} size="sm" variant="soft">
                <Ionicons name={exchange.type === 'offer' ? 'gift-outline' : 'help-circle-outline'} size={12} color={accent} />
                <Chip.Label>{exchange.type === 'offer' ? t('offering') : t('requesting')}</Chip.Label>
              </Chip>
              <CategoryLabel label={categoryLabel} colour={colour} icon="pricetag-outline" testID="exchange-detail-category" />
            </View>
            <HeroCard.Title className="text-2xl leading-8">{exchange.title ?? ''}</HeroCard.Title>
            {details.description ? (
              <HeroCard.Description className="text-sm leading-6">
                {details.description}
              </HeroCard.Description>
            ) : null}
            <ContentTranslation contentType="listing" contentId={exchange.id} fields={{ title: exchange.title, body: [details.description, details.accessibility, ...details.unknownDetailLines].filter(Boolean).join('\n\n') }} />
          </HeroCard.Body>
        </HeroCard>

        <View className="flex-row gap-3">
          <DetailMetric
            icon="time-outline"
            label={t('detail.timeEstimate')}
            value={hoursLabel ?? t('detail.flexible')}
            primary={primary}
          />
          <DetailMetric
            icon="location-outline"
            label={t('detail.location')}
            value={locationLabel}
            primary={primary}
          />
        </View>

        {(serviceTypeLabel || tags.length > 0 || exchange.likes_count || exchange.comments_count
          || details.experience || details.equipment || details.accessibility || details.unknownDetailLines.length > 0) ? (
          <HeroCard variant="secondary">
            <HeroCard.Body className="gap-3 px-4 py-4">
              <SectionTitle icon="construct-outline" title={t('detail.practicalDetails')} primary={primary} theme={theme} />
              <ServiceDetail label={t('form.experienceLabel')} value={formatExperienceDetail(details.experience, t)} theme={theme} />
              <ServiceDetail label={t('form.equipmentLabel')} value={formatEquipmentDetail(details.equipment, t)} theme={theme} />
              <ServiceDetail label={t('form.accessibilityLabel')} value={details.accessibility} theme={theme} />
              {details.unknownDetailLines.map((line) => (
                <Text key={line} className="text-sm leading-5" style={{ color: theme.text }}>{line}</Text>
              ))}
              <View className="flex-row flex-wrap gap-2">
                {serviceTypeLabel ? (
                  <Chip color="default" size="sm" variant="soft">
                    <Ionicons name="swap-horizontal-outline" size={12} color={primary} />
                    <Chip.Label>{serviceTypeLabel}</Chip.Label>
                  </Chip>
                ) : null}
                {tags.map((tag) => (
                  <Chip key={tag} color="default" size="sm" variant="soft">
                    <Chip.Label>{tag}</Chip.Label>
                  </Chip>
                ))}
                {typeof exchange.likes_count === 'number' ? (
                  <Chip color="default" size="sm" variant="soft">
                    <Ionicons name="heart-outline" size={12} color={theme.textMuted} />
                    <Chip.Label>{t('detail.likes', { count: exchange.likes_count })}</Chip.Label>
                  </Chip>
                ) : null}
                {typeof exchange.comments_count === 'number' ? (
                  <Chip color="default" size="sm" variant="soft">
                    <Ionicons name="chatbubble-outline" size={12} color={theme.textMuted} />
                    <Chip.Label>{t('detail.comments', { count: exchange.comments_count })}</Chip.Label>
                  </Chip>
                ) : null}
              </View>
            </HeroCard.Body>
          </HeroCard>
        ) : null}

        <NativePressable
          accessibilityLabel={exchangeUserName}
          onPress={() => {
            if (exchangeUser.id > 0) {
              router.push({ pathname: '/(modals)/member-profile', params: { id: String(exchangeUser.id) } });
            }
          }}
          feedback="highlight"
        >
          <Surface
            variant="secondary"
            className="w-full rounded-panel-inner p-4"
          >
              <View className="flex-row items-start gap-3">
                <Avatar uri={exchangeUserAvatar} name={exchangeUserName} size={52} />
                <View className="min-w-0 flex-1 gap-1">
                  <Text className="text-xs text-muted-foreground">{t('detail.postedBy')}</Text>
                  <Text className="text-base font-semibold text-foreground" numberOfLines={1}>{exchangeUserName}</Text>
                  {exchangeUser.tagline ? (
                    <Text className="text-xs text-muted-foreground" numberOfLines={2}>{exchangeUser.tagline}</Text>
                  ) : null}
                </View>
                <Ionicons name="chevron-forward" size={18} color={theme.textSecondary} />
              </View>
              {exchangeUser.id ? (
                <View className="mt-3">
                  <VerificationBadgeRow userId={exchangeUser.id} showUnverified />
                </View>
              ) : null}
              {(authorRating || authorExchanges) ? (
                <View className="mt-3 flex-row flex-wrap gap-2">
                  {authorRating ? (
                    <Chip color="default" size="sm" variant="soft">
                      <Ionicons name="star" size={12} color={theme.warning} />
                      <Chip.Label>{t('detail.rating', { rating: formatDecimal(authorRating, 1, 1), count: authorReviews })}</Chip.Label>
                    </Chip>
                  ) : null}
                  {authorExchanges ? (
                    <Chip color="default" size="sm" variant="soft">
                      <Ionicons name="repeat-outline" size={12} color={theme.textMuted} />
                      <Chip.Label>{t('detail.completedExchanges', { count: authorExchanges })}</Chip.Label>
                    </Chip>
                  ) : null}
                </View>
              ) : null}
          </Surface>
        </NativePressable>

        {exchange.created_at ? (
          <HeroCard variant="secondary">
            <HeroCard.Body className="gap-2 px-4 py-4">
              <SectionTitle icon="information-circle-outline" title={t('detail.aboutListing')} primary={primary} theme={theme} />
              <InfoRow icon="calendar-outline" label={t('detail.postedOn', { date: formatDate(exchange.created_at) })} theme={theme} />
              {canSave ? (
                <InfoRow icon={isSaved ? 'bookmark' : 'bookmark-outline'} label={isSaved ? t('detail.saved') : t('detail.notSaved')} theme={theme} />
              ) : null}
            </HeroCard.Body>
          </HeroCard>
        ) : null}

        {listing.expires_at ? (
          <HeroCard variant="secondary">
            <HeroCard.Body className="gap-2 px-4 py-4">
              <SectionTitle icon="hourglass-outline" title={t('detail.availabilityWindow')} primary={primary} theme={theme} />
              <InfoRow
                icon={listing.status === 'expired' ? 'alert-circle-outline' : 'calendar-outline'}
                label={listing.status === 'expired'
                  ? t('detail.expiredOn', { date: formatDate(listing.expires_at) })
                  : t('detail.expiresOn', { date: formatDate(listing.expires_at) })}
                theme={theme}
              />
              {(listing.renewal_count ?? 0) > 0 ? (
                <InfoRow icon="refresh-outline" label={t('detail.renewedCount', { count: listing.renewal_count })} theme={theme} />
              ) : null}
            </HeroCard.Body>
          </HeroCard>
        ) : null}

        {isOwner && (viewCount > 0 || saveCount > 0 || responseCount > 0 || contactCount > 0) ? (
          <HeroCard variant="secondary">
            <HeroCard.Body className="gap-3 px-4 py-4">
              <SectionTitle icon="analytics-outline" title={t('detail.ownerAnalytics')} primary={primary} theme={theme} />
              <View className="flex-row flex-wrap gap-3">
                <MiniStat icon="eye-outline" label={t('detail.views')} value={viewCount} primary={primary} theme={theme} />
                <MiniStat icon="bookmark-outline" label={t('detail.saves')} value={saveCount} primary={primary} theme={theme} />
                <MiniStat icon="chatbubble-ellipses-outline" label={t('detail.contacts')} value={contactCount} primary={primary} theme={theme} />
                <MiniStat icon="repeat-outline" label={t('detail.responses')} value={responseCount} primary={primary} theme={theme} />
              </View>
            </HeroCard.Body>
          </HeroCard>
        ) : null}

        {(memberOffers.length > 0 || memberRequests.length > 0) ? (
          <HeroCard variant="secondary">
            <HeroCard.Body className="gap-3 px-4 py-4">
              <SectionTitle icon="git-compare-outline" title={t('detail.moreFromMember', { name: exchangeUserName })} primary={primary} theme={theme} />
              {memberOffers.length > 0 ? (
                <RelatedListingGroup title={t('detail.alsoOffers')} listings={memberOffers} primary={theme.success} theme={theme} />
              ) : null}
              {memberRequests.length > 0 ? (
                <RelatedListingGroup title={t('detail.lookingFor')} listings={memberRequests} primary={theme.warning} theme={theme} />
              ) : null}
            </HeroCard.Body>
          </HeroCard>
        ) : null}

        <HeroCard variant="secondary">
          <HeroCard.Body className="gap-3 px-4 py-4">
            <SectionTitle icon="sparkles-outline" title={t('detail.communityActions')} primary={primary} theme={theme} />
            <View className="flex-row flex-wrap gap-2">
              <HeroButton variant={isLiked ? 'secondary' : 'ghost'} isDisabled={isLiking} onPress={() => void handleLikeToggle()}>
                {isLiking ? <Spinner size="sm" /> : <Ionicons name={isLiked ? 'heart' : 'heart-outline'} size={18} color={isLiked ? theme.error : theme.textMuted} />}
                <HeroButton.Label>{likesCount > 0 ? t('detail.likes', { count: likesCount }) : t(isLiked ? 'detail.liked' : 'detail.like')}</HeroButton.Label>
              </HeroButton>
              <HeroButton variant={showComments ? 'secondary' : 'ghost'} onPress={handleToggleComments}>
                <Ionicons name="chatbubble-outline" size={18} color={showComments ? primary : theme.textMuted} />
                <HeroButton.Label>{commentsCount > 0 ? t('detail.comments', { count: commentsCount }) : t('detail.comment')}</HeroButton.Label>
              </HeroButton>
              <HeroButton variant="ghost" onPress={() => void handleShare()}>
                <Ionicons name="share-outline" size={18} color={theme.textMuted} />
                <HeroButton.Label>{t('detail.share')}</HeroButton.Label>
              </HeroButton>
              {!isOwner ? (
                <HeroButton
                  variant={isReported ? 'secondary' : 'ghost'}
                  isDisabled={isReported}
                  onPress={() => {
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    setShowReportForm(true);
                  }}
                >
                  <Ionicons name="flag-outline" size={18} color={isReported ? theme.warning : theme.textMuted} />
                  <HeroButton.Label>{isReported ? t('detail.reported') : t('detail.report')}</HeroButton.Label>
                </HeroButton>
              ) : null}
            </View>
          </HeroCard.Body>
        </HeroCard>

        {isOwner ? (
          <HeroCard variant="secondary">
            <HeroCard.Body className="gap-3 px-4 py-4">
              <SectionTitle icon="settings-outline" title={t('detail.ownerTools')} primary={primary} theme={theme} />
              {/* One under another: three in a row split their words in the middle. */}
              <View className="gap-3">
                <HeroButton
                  variant="secondary"
                  onPress={() => router.push(`/(modals)/edit-exchange?id=${listing.id}` as Href)}
                >
                  <Ionicons name="create-outline" size={18} color={primary} />
                  <HeroButton.Label>{t('detail.edit')}</HeroButton.Label>
                </HeroButton>
                {canRenew ? (
                  <HeroButton
                    variant="secondary"
                    isDisabled={isRenewing}
                    onPress={() => void handleRenew()}
                  >
                    {isRenewing ? <Spinner size="sm" /> : <Ionicons name="refresh-outline" size={18} color={primary} />}
                    <HeroButton.Label>{ownerState === 'expired' ? t('detail.renew') : t('detail.extend')}</HeroButton.Label>
                  </HeroButton>
                ) : null}
                <HeroButton
                  variant="danger-soft"
                  isDisabled={isDeleting}
                  onPress={handleDelete}
                >
                  {isDeleting ? <Spinner size="sm" /> : <Ionicons name="trash-outline" size={18} color={theme.error} />}
                  <HeroButton.Label>{t('detail.delete')}</HeroButton.Label>
                </HeroButton>
              </View>
            </HeroCard.Body>
          </HeroCard>
        ) : null}

      </ScrollView>

      <CommentSheet
        visible={showComments}
        targetType="listing"
        targetId={listing.id}
        initialCount={commentsCount}
        strings={{
          title: t('detail.comment'),
          placeholder: t('detail.commentPlaceholder'),
          empty: t('detail.noComments'),
          loadFailed: t('detail.commentsFailed'),
          submitFailed: t('detail.commentFailed'),
          actionFailedTitle: t('detail.actionFailedTitle'),
          reactionFailed: t('detail.likeFailed'),
          send: t('common:buttons.send'),
          authorFallback: t('common:labels.member'),
          reply: t('detail.commentReply'),
          replyingTo: t('detail.commentReplyingTo'),
          edit: t('common:buttons.edit'),
          editing: t('detail.commentEditing'),
          delete: t('common:buttons.delete'),
          deleteConfirmTitle: t('detail.commentDeleteTitle'),
          deleteConfirmMessage: t('detail.commentDeleteMessage'),
          edited: t('detail.commentEdited'),
          cancel: t('common:buttons.cancel'),
          like: t('detail.commentLike'),
          editFailed: t('detail.commentEditFailed'),
          deleteFailed: t('detail.commentDeleteFailed'),
        }}
        onClose={() => setShowComments(false)}
        onCountChange={setCommentsCount}
      />

      <BottomSheet
        visible={!isOwner && workflowEnabled === true && showRequestForm}
        scrollable
        onClose={() => setShowRequestForm(false)}
        snapPoints={['58%', '88%']}
        title={t('detail.requestExchange')}
        testID="exchange-request-bottom-sheet"
        headerActions={(
          <View className="flex-row flex-wrap gap-3">
            <HeroButton
              variant="secondary"
              isDisabled={isSubmitting}
              accessibilityLabel={t('detail.cancel')}
              onPress={() => setShowRequestForm(false)}
              style={{ flexGrow: 1, flexBasis: 'auto' }}
            >
              <HeroButton.Label>{t('detail.cancel')}</HeroButton.Label>
            </HeroButton>
            <HeroButton
              variant="primary"
              isDisabled={isSubmitting}
              accessibilityLabel={t('detail.sendRequest')}
              onPress={() => void handleRequestExchange()}
              style={{ flexGrow: 1, flexBasis: 'auto' }}
            >
              {isSubmitting ? (
                <Spinner size="sm" color={onPrimary} />
              ) : (
                <Ionicons name="paper-plane-outline" size={16} color={onPrimary} />
              )}
              <HeroButton.Label style={{ color: onPrimary }}>{t('detail.sendRequest')}</HeroButton.Label>
            </HeroButton>
          </View>
        )}
      >
        <View testID="exchange-request-sheet" className="gap-3 py-3">
          <Input
            label={t('detail.requestHoursPlaceholder')}
            value={requestHours}
            onChangeText={setRequestHours}
            keyboardType="decimal-pad"
            placeholderTextColor={theme.textMuted}
            containerClassName="mb-0"
            style={{ color: theme.text }}
            accessibilityLabel={t('detail.requestHoursPlaceholder')}
          />
          <TextArea
            label={t('detail.requestMessagePlaceholder')}
            value={requestMessage}
            onChangeText={setRequestMessage}
            placeholderTextColor={theme.textMuted}
            containerClassName="mb-0"
            inputClassName="min-h-24 text-base"
            numberOfLines={3}
            style={{ color: theme.text, textAlignVertical: 'top' }}
            accessibilityLabel={t('detail.requestMessagePlaceholder')}
          />
        </View>
      </BottomSheet>

      <BottomSheet
        visible={!isOwner && showReportForm && !isReported}
        scrollable
        onClose={() => setShowReportForm(false)}
        snapPoints={['62%', '88%']}
        title={t('detail.reportTitle')}
      >
        <View testID="exchange-report-sheet" className="gap-4 py-3">
          <View className="flex-row flex-wrap gap-2">
            {reportReasons.map((reason) => {
              const selected = reportReason === reason;
              return (
                <HeroButton
                  key={reason}
                  size="sm"
                  variant={selected ? 'secondary' : 'outline'}
                  onPress={() => setReportReason(reason)}
                  accessibilityState={{ selected }}
                >
                  <HeroButton.Label>{t(`detail.reportReason.${reason}`)}</HeroButton.Label>
                </HeroButton>
              );
            })}
          </View>
          <Input
            value={reportDetails}
            onChangeText={setReportDetails}
            maxLength={500}
            placeholder={t('detail.reportDetailsPlaceholder')}
            placeholderTextColor={theme.textMuted}
            multiline
            textAlignVertical="top"
            containerClassName="mb-0"
            inputClassName="min-h-[112px] flex-1 text-base"
            style={{ color: theme.text, textAlignVertical: 'top' }}
            accessibilityLabel={t('detail.reportDetailsPlaceholder')}
          />
          <View className="flex-row gap-3">
            <HeroButton
              variant="secondary"
              className="min-w-0 flex-1"
              isDisabled={isReporting}
              accessibilityLabel={t('detail.cancel')}
              onPress={() => setShowReportForm(false)}
            >
              <HeroButton.Label>{t('detail.cancel')}</HeroButton.Label>
            </HeroButton>
            <HeroButton
              variant="danger-soft"
              className="min-w-0 flex-1"
              isDisabled={isReporting || !reportReason}
              accessibilityLabel={t('detail.reportSubmit')}
              onPress={() => void handleReportSubmit()}
            >
              {isReporting ? <Spinner size="sm" /> : <Ionicons name="flag-outline" size={18} color={theme.error} />}
              <HeroButton.Label>{t('detail.reportSubmit')}</HeroButton.Label>
            </HeroButton>
          </View>
        </View>
      </BottomSheet>

      {showMemberActions ? (
        <Surface
          testID="exchange-detail-footer"
          variant="default"
          className="flex-row items-center gap-2 border-t border-border px-3 pt-3"
          style={{
            position: 'absolute',
            bottom: 0,
            left: 0,
            right: 0,
            paddingBottom: footerBottomPadding,
            backgroundColor: theme.surface,
            borderTopWidth: 1,
            borderTopColor: theme.border,
          }}
        >
          {canSave ? (
            <HeroButton
              testID="exchange-detail-save-action"
              isIconOnly
              size="md"
              variant="secondary"
              isDisabled={isSaving}
              accessibilityLabel={isSaved ? t('detail.savedShort') : t('detail.save')}
              onPress={() => void handleSaveToggle()}
              style={{ height: 48, width: 48, flexShrink: 0 }}
            >
              {isSaving ? (
                <Spinner size="sm" />
              ) : (
                <Ionicons name={isSaved ? 'bookmark' : 'bookmark-outline'} size={20} color={primary} />
              )}
            </HeroButton>
          ) : null}
          {/* The only way to reply where the community does not use exchange requests. */}
          {canMessage ? (
            <HeroButton
              size="md"
              variant={canRequest ? 'secondary' : 'primary'}
              accessibilityLabel={t('detail.messageMember')}
              onPress={() => handleAction(exchangeUser.id, exchangeUserName)}
              style={{ flex: canRequest ? 0.72 : 1, minWidth: 84, height: 48 }}
            >
              <Ionicons name="chatbubble-ellipses-outline" size={18} color={canRequest ? primary : onPrimary} />
              <HeroButton.Label
                className="text-[13px] leading-4"
                style={canRequest ? undefined : { color: onPrimary }}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.76}
              >
                {t('detail.messageMember')}
              </HeroButton.Label>
            </HeroButton>
          ) : null}
          {canRequest ? (
            <HeroButton
              size="md"
              variant="primary"
              isDisabled={isSubmitting || workflowEnabled === null}
              style={{ flex: 1.78, minWidth: 148, height: 48 }}
              accessibilityLabel={requestActionLabel}
              onPress={() => {
                if (activeExchange) {
                  openActiveExchange();
                  return;
                }
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                setShowRequestForm(true);
              }}
            >
              <HeroButton.Label className="text-[13px] font-semibold leading-4" style={{ color: onPrimary }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.72}>
                {requestActionLabel}
              </HeroButton.Label>
              {isSubmitting ? (
                <Spinner size="sm" color={onPrimary} />
              ) : (
                <Ionicons name="repeat-outline" size={16} color={onPrimary} />
              )}
            </HeroButton>
          ) : null}
        </Surface>
      ) : null}
      {confirmDialog}
    </SafeAreaView>
  );
}

function RelatedListingGroup({ title, listings, primary, theme }: { title: string; listings: RelatedExchange[]; primary: string; theme: Theme }) {
  const { t } = useTranslation('exchanges');
  return (
    <View className="gap-2">
      <Text className="text-xs font-semibold uppercase text-muted-foreground">{title}</Text>
      <View className="flex-row flex-wrap gap-2">
        {/* This button carried a `rounded-button` class that was never defined
            anywhere, so it emitted no CSS. Removed rather than invented as a token:
            `size="sm"` already applies rounded-3xl, which is what it was reaching
            for. Guarded by lib/theme/panelRadius.test.ts. */}
        {listings.slice(0, 6).map((item) => (
          <HeroButton
            key={item.id}
            size="sm"
            variant="outline"
            className="px-3 py-2"
            style={{ borderColor: primary }}
            onPress={() => router.push({ pathname: '/(modals)/exchange-detail', params: { id: String(item.id) } })}
            accessibilityLabel={item.title}
          >
            <View className="max-w-56 items-start">
              <Text className="max-w-56 text-xs font-semibold" style={{ color: theme.text }} numberOfLines={1}>
                {item.title}
              </Text>
              {listingHoursLabel(item.hours_estimate, t) ? (
                <Text className="text-[11px]" style={{ color: theme.textMuted }}>{listingHoursLabel(item.hours_estimate, t)}</Text>
              ) : null}
            </View>
          </HeroButton>
        ))}
      </View>
    </View>
  );
}

function MiniStat({ icon, label, value, primary, theme }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; value: number; primary: string; theme: Theme }) {
  return (
    <Surface variant="default" className="min-w-24 flex-1 rounded-panel-inner border border-border p-3">
      <View className="gap-1">
        <Ionicons name={icon} size={17} color={primary} />
        <Text className="text-lg font-bold" style={{ color: theme.text }}>{value}</Text>
        <Text className="text-[11px] font-semibold uppercase" style={{ color: theme.textMuted }}>{label}</Text>
      </View>
    </Surface>
  );
}

function DetailMetric({ icon, label, value, primary }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; value: string; primary: string }) {
  return (
    <HeroCard variant="secondary" className="flex-1">
      <HeroCard.Body className="gap-1 px-3 py-3">
        <Ionicons name={icon} size={18} color={primary} />
        <Text className="text-[11px] font-semibold uppercase text-muted-foreground">{label}</Text>
        <Text className="text-sm font-bold text-foreground" numberOfLines={2}>{value}</Text>
      </HeroCard.Body>
    </HeroCard>
  );
}

function SectionTitle({ icon, title, primary, theme }: { icon: React.ComponentProps<typeof Ionicons>['name']; title: string; primary: string; theme: Theme }) {
  return (
    <View className="flex-row items-center gap-2">
      <Ionicons name={icon} size={18} color={primary} />
      <Text className="text-base font-semibold" style={{ color: theme.text }}>{title}</Text>
    </View>
  );
}

function InfoRow({ icon, label, theme }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; theme: Theme }) {
  return (
    <View className="flex-row items-center gap-2">
      <Ionicons name={icon} size={16} color={theme.textMuted} />
      <Text className="min-w-0 flex-1 text-sm" style={{ color: theme.textSecondary }}>{label}</Text>
    </View>
  );
}

function ServiceDetail({ label, value, theme }: { label: string; value: string; theme: Theme }) {
  if (!value) return null;
  return (
    <View>
      <Text className="text-xs font-semibold" style={{ color: theme.textSecondary }}>{label}</Text>
      <Text className="text-sm leading-5" style={{ color: theme.text }}>{value}</Text>
    </View>
  );
}

function formatDate(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString(dateLocale(), { year: 'numeric', month: 'long', day: 'numeric' });
  } catch {
    return iso;
  }
}

function uniqueRelatedListings(items: RelatedExchange[], currentId: number, currentTitle: string): RelatedExchange[] {
  const seen = new Set<number>();
  const seenTitles = new Set<string>();
  const currentTitleKey = normalizeRelatedTitle(currentTitle);
  return items.filter((item) => {
    const titleKey = normalizeRelatedTitle(item.title);
    if (!item.id || item.id === currentId || titleKey === currentTitleKey || seen.has(item.id) || seenTitles.has(titleKey)) return false;
    seen.add(item.id);
    seenTitles.add(titleKey);
    return true;
  });
}

function normalizeRelatedTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, ' ');
}

function ExchangeDetailRoute() {
  const params = useLocalSearchParams<{ id?: string }>();
  const { user } = useAuth();
  const { tenant } = useTenant();
  return <ExchangeDetailModal key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}:${params.id ?? 'invalid'}`} />;
}

export default withRouteGate(ExchangeDetailRoute, 'exchange-detail');
