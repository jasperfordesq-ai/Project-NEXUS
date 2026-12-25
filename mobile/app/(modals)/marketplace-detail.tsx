// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import ContentTranslation from '@/components/ContentTranslation';
import ErrorState from '@/components/ui/ErrorState';
import { parseDecimalInput } from '@/lib/utils/decimal';
import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { ScrollView, Share, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useBottomInset } from '@/lib/ui/rootInsets';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import NativeVideo from '@/components/media/NativeVideo';
import { Ionicons } from '@/components/ui/Icon';
import { CloseButton, Card as HeroCard, Surface, Text } from 'heroui-native';
import { Chip } from '@/components/ui/StatusChip';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useTranslation } from 'react-i18next';
import * as Haptics from '@/lib/haptics';

import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import Avatar from '@/components/ui/Avatar';
import BottomSheet from '@/components/ui/BottomSheet';
import EmptyState from '@/components/ui/EmptyState';
import Input from '@/components/ui/Input';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import { formatMarketplacePrice, priceChipIcon } from '@/components/marketplace/MarketplaceListingCard';
import {
  addMarketplaceCollectionItem,
  confirmMarketplacePayment,
  createMarketplaceOrder,
  createMarketplacePaymentIntent,
  getMarketplaceListingPickupSlots,
  getMarketplaceSellerShippingOptions,
  getMarketplaceSellerListings,
  getMarketplaceCollections,
  getMarketplaceListing,
  getMarketplaceCheckoutOutcome,
  getMarketplaceOffers,
  makeMarketplaceOffer,
  reportMarketplaceListing,
  saveMarketplaceListing,
  unsaveMarketplaceListing,
  validateMarketplaceCoupon,
  type MarketplaceCollection,
  type MarketplaceListingDetail,
  type MarketplaceListingItem,
  type MarketplacePickupSlotOption,
  type MarketplaceShippingOption,
} from '@/lib/api/marketplace';
import { buildWebUrl } from '@/lib/utils/webUrl';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useAuth } from '@/lib/hooks/useAuth';
import { presentMarketplacePayment } from '@/lib/payments/marketplacePayment';
import { withAlpha } from '@/lib/utils/color';
import { dateLocale } from '@/lib/utils/dateLocale';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';
import { describeApiError } from '@/lib/api/describeApiError';
import { openExternalUrl } from '@/lib/utils/openExternalUrl';
import { ApiResponseError } from '@/lib/api/client';
import { useConfirm } from '@/components/ui/useConfirm';
import { formatMarketplaceCurrency } from '@/lib/utils/marketplaceCurrency';
import AccentIcon from '@/components/ui/AccentIcon';
import { withRouteGate } from '@/components/withRouteGate';
import ItemCover from '@/components/ui/ItemCover';
import { appSeed, colourForSeed } from '@/lib/theme/itemColours';
import { useItemPalette } from '@/lib/theme/useItemColours';
import RemoteImage from '@/components/ui/RemoteImage';
import { acknowledgeMarketplaceCheckout, readMarketplaceCheckout, reserveMarketplaceCheckout, reviseMarketplaceCheckout, type CheckoutIdentity, type CheckoutPayload, type CheckoutOperation } from '@/lib/marketplaceCheckoutOperation';
import { useReadableColour } from '@/lib/theme/accentForeground';

function MarketplaceDetailModal() {
  const { user } = useAuth();
  const { tenant } = useTenant();
  const params = useLocalSearchParams<{ id?: string; offer_id?: string }>();
  return (
    <ModalErrorBoundary>
      <MarketplaceCheckoutGate key={`${user?.id}:${tenant?.slug}:${params.id}:${params.offer_id}`} identity={{ userId: user?.id ?? 0, tenantSlug: tenant?.slug ?? '' }} listingId={Number(params.id)} />
    </ModalErrorBoundary>
  );
}

function MarketplaceCheckoutGate({ identity, listingId }: { identity: CheckoutIdentity; listingId: number }) {
  const { t } = useTranslation(['marketplace', 'common']);
  const theme = useTheme();
  const [operation, setOperation] = useState<CheckoutOperation | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const mounted = useRef(true);
  const busy = useRef(false);
  const { confirm, confirmDialog } = useConfirm();
  useEffect(() => {
    mounted.current = true;
    void load();
    return () => { mounted.current = false; };
    // The outer key owns the identity/listing lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  async function load() {
    setEditing(false);
    setLoading(true);
    setError(null);
    try {
      const saved = Number.isInteger(listingId) && listingId > 0 && identity.userId
        ? await readMarketplaceCheckout(identity, listingId) : null;
      if (mounted.current) setOperation(saved);
    } catch {
      if (mounted.current) setError(t('checkout.recoveryStorageError'));
    } finally {
      if (mounted.current) setLoading(false);
    }
  }
  async function recover(reviewChoices = false) {
    if (!operation || busy.current || !mounted.current) return;
    busy.current = true;
    setLoading(true);
    setError(null);
    try {
      const current = await readMarketplaceCheckout(identity, listingId);
      if (!mounted.current) return;
      if (!current || current.key !== operation.key) { await load(); return; }
      const outcome = await getMarketplaceCheckoutOutcome(current.key);
      if (!mounted.current) return;
      if (!outcome.data || !Object.prototype.hasOwnProperty.call(outcome.data, 'order')) throw new Error('Invalid checkout outcome');
      if (outcome.data.order === null && reviewChoices) { setEditing(true); return; }
      const order = outcome.data.order ?? (await createMarketplaceOrder({ ...current.payload, idempotency_key: current.key })).data;
      if (!mounted.current) return;
      const id = Number(order?.id);
      if (!Number.isInteger(id) || id <= 0 || !order?.order_number) throw new Error('Invalid order response');
      // Recovery never starts a payment. Orders owns the next explicit action.
      await acknowledgeMarketplaceCheckout(current);
      if (!mounted.current) return;
      router.replace({ pathname: '/(modals)/marketplace-orders', params: { mode: 'purchases', order_id: String(id) } } as unknown as Href);
    } catch (err) {
      if (mounted.current) setError(describeApiError(err, t('checkout.recoveryStorageError')));
    } finally {
      busy.current = false;
      if (mounted.current) setLoading(false);
    }
  }
  if (!loading && ((!operation && !error) || editing)) return <MarketplaceDetailScreen revision={editing ? operation : null} onUncertain={() => void load()} />;
  return <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
    <AppTopBar title={t('detail.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace' as Href} />
    <ScrollView contentContainerStyle={{ padding: 16, gap: 16 }}>
      {loading ? <LoadingSpinner /> : <>
        <Text className="text-xl font-bold">{t('checkout.recoveryTitle')}</Text>
        <Text>{t('checkout.recoveryHint')}</Text>
        {error ? <ErrorState subtitle={error} onRetry={() => void load()} /> : null}
        {operation ? <HeroButton testID="marketplace-recover-purchase" onPress={() => confirm({
          title: t('checkout.recoveryTitle'), message: t('checkout.recoveryConfirm'),
          confirmLabel: t('checkout.recoveryRetry'), cancelLabel: t('common:buttons.cancel'),
          confirmTestID: 'marketplace-confirm-recovery', onConfirm: () => recover(),
        })}><HeroButton.Label>{t('checkout.recoveryRetry')}</HeroButton.Label></HeroButton> : null}
        {operation ? <HeroButton variant="secondary" testID="marketplace-review-purchase" onPress={() => void recover(true)}>
          <HeroButton.Label>{t('checkout.recoveryReview')}</HeroButton.Label>
        </HeroButton> : null}
        <HeroButton variant="secondary" onPress={() => router.push({ pathname: '/(modals)/marketplace-orders', params: { mode: 'purchases' } } as unknown as Href)}>
          <HeroButton.Label>{t('checkout.recoveryOrders')}</HeroButton.Label>
        </HeroButton>
      </>}
    </ScrollView>
    {confirmDialog}
  </SafeAreaView>;
}

type ReportReason = 'counterfeit' | 'illegal' | 'unsafe' | 'misleading' | 'discrimination' | 'ip_violation' | 'other';
const REPORT_REASONS: ReportReason[] = ['counterfeit', 'illegal', 'unsafe', 'misleading', 'discrimination', 'ip_violation', 'other'];
type FulfilmentChoice = 'pickup' | `shipping:${number}`;

/** How many pages of the buyer's sent offers to search for the accepted one. */
const ACCEPTED_OFFER_LOOKUP_PAGES = 10;

/**
 * F-199: the accepted amount as the SERVER holds it for this buyer's offer, or null
 * when the server does not confirm an accepted offer on this listing. The checkout
 * link used to carry `offer_amount`, which the summary showed as the price — so a
 * crafted link could show a member one figure while the server charged another.
 */
async function findAcceptedOfferAmount(offerId: number, listingId: number): Promise<number | null> {
  let cursor: string | null = null;
  for (let page = 0; page < ACCEPTED_OFFER_LOOKUP_PAGES; page += 1) {
    const response = await getMarketplaceOffers('sent', cursor);
    const match = (response.data ?? []).find((offer) => Number(offer.id) === offerId);
    if (match) {
      const amount = Number(match.amount);
      const sameListing = match.listing?.id === undefined || Number(match.listing.id) === listingId;
      return match.status === 'accepted' && sameListing && Number.isFinite(amount) && amount >= 0 ? amount : null;
    }
    const next = response.meta?.next_cursor ?? response.meta?.cursor ?? null;
    if (!next || next === cursor || response.meta?.has_more === false) return null;
    cursor = next;
  }
  return null;
}

function MarketplaceDetailScreen({ onUncertain, revision }: { onUncertain: () => void; revision: CheckoutOperation | null }) {
  const readable = useReadableColour();
  const { t } = useTranslation(['marketplace', 'common']);
  // F-199: `offer_amount` in the link is deliberately not read — see findAcceptedOfferAmount.
  const params = useLocalSearchParams<{ id?: string; offer_id?: string }>();
  const primary = usePrimaryColor();
  const { hasFeature, tenant } = useTenant();
  const bottomInset = useBottomInset();
  const theme = useTheme();
  const palette = useItemPalette();
  const { user } = useAuth();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const listingId = Number(params.id);
  const safeId = Number.isFinite(listingId) && listingId > 0 ? listingId : 0;
  const parsedOfferId = Number(params.offer_id);
  const acceptedOfferId = Number.isInteger(parsedOfferId) && parsedOfferId > 0 ? parsedOfferId : null;
  const [acceptedOfferAmount, setAcceptedOfferAmount] = useState<number | null>(null);
  const [listing, setListing] = useState<MarketplaceListingDetail | null>(null);
  const [listingError, setListingError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isActionLoading, setIsActionLoading] = useState(false);
  const [activeImage, setActiveImage] = useState(0);
  const [offerOpen, setOfferOpen] = useState(false);
  const [collectionOpen, setCollectionOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [collections, setCollections] = useState<MarketplaceCollection[]>([]);
  const [isCollectionLoading, setIsCollectionLoading] = useState(false);
  const [pickupSlots, setPickupSlots] = useState<MarketplacePickupSlotOption[]>([]);
  const [shippingOptions, setShippingOptions] = useState<MarketplaceShippingOption[]>([]);
  const [isShippingLoading, setIsShippingLoading] = useState(false);
  const [shippingLoadFailed, setShippingLoadFailed] = useState(false);
  const [sellerListings, setSellerListings] = useState<MarketplaceListingItem[]>([]);
  const [selectedSlotId, setSelectedSlotId] = useState<number | null>(null);
  const [fulfilmentChoice, setFulfilmentChoice] = useState<FulfilmentChoice | null>(null);
  const [couponCode, setCouponCode] = useState('');
  const [couponApplied, setCouponApplied] = useState(false);
  /*
    🔴 The server tells us what the coupon is worth and the app threw it away, so a member
    saw "Applied" and no figure, and never saw what they were about to pay (audit
    2026-09-07, D/F-1). Cleared whenever the code, the delivery choice or the payment method
    changes, because the discount was validated against those.
  */
  const [couponDiscount, setCouponDiscount] = useState<number | null>(null);
  const [checkoutPaymentMethod, setCheckoutPaymentMethod] = useState<'cash' | 'time_credits'>('cash');
  const [offerAmount, setOfferAmount] = useState('');
  const [offerMessage, setOfferMessage] = useState('');
  const [reportReason, setReportReason] = useState<ReportReason>('misleading');
  const [reportDescription, setReportDescription] = useState('');
  const checkoutOperationRef = useRef<CheckoutOperation | null>(null);
  const checkoutSubmittingRef = useRef(false);
  const saveSubmittingRef = useRef(false);
  const offerSubmittingRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => () => {
    isMountedRef.current = false;
  }, []);

  useEffect(() => {
    checkoutOperationRef.current = null;
    setCheckoutPaymentMethod('cash');
    void loadListing();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [safeId, acceptedOfferId]);

  useEffect(() => {
    if (!listing || listing.is_own || (user?.id && listing.user?.id === user.id)) return;
    let mounted = true;
    getMarketplaceListingPickupSlots(listing.id, acceptedOfferId)
      .then((response) => {
        if (mounted) setPickupSlots(response.data);
      })
      .catch(() => {
        if (mounted) setPickupSlots([]);
      });
    return () => {
      mounted = false;
    };
  }, [listing, user?.id, acceptedOfferId]);

  useEffect(() => {
    const deliveryMethod = listing?.delivery_method;
    const supportsShipping = deliveryMethod === 'shipping' || deliveryMethod === 'both';
    const supportsPickup = Boolean(listing?.local_pickup || deliveryMethod === 'pickup' || deliveryMethod === 'both');
    const sellerUserId = listing?.user?.id;

    if (!listing || !supportsShipping || !sellerUserId) {
      setShippingOptions([]);
      setShippingLoadFailed(false);
      setIsShippingLoading(false);
      setFulfilmentChoice(supportsPickup ? 'pickup' : null);
      return undefined;
    }

    let mounted = true;
    setIsShippingLoading(true);
    setShippingLoadFailed(false);
    setFulfilmentChoice(supportsPickup ? 'pickup' : null);

    getMarketplaceSellerShippingOptions(sellerUserId)
      .then((response) => {
        if (!mounted) return;
        const hasCashCheckout = listing.price_type === 'fixed' && Number(listing.price ?? 0) > 0;
        const hasTimeCreditCheckout = Number(listing.time_credit_price ?? 0) > 0;
        const requiresFreeShipping = listing.price_type === 'free'
          || (hasTimeCreditCheckout && (!hasCashCheckout || checkoutPaymentMethod === 'time_credits'));
        const activeOptions = response.data.filter((option) => option.is_active !== false
          && (!requiresFreeShipping || Number(option.price ?? 0) <= 0));
        setShippingOptions(activeOptions);
        if (!supportsPickup) {
          const defaultOption = activeOptions.find((option) => option.is_default) ?? activeOptions[0];
          setFulfilmentChoice(defaultOption ? `shipping:${defaultOption.id}` : null);
        }
      })
      .catch(() => {
        if (!mounted) return;
        setShippingOptions([]);
        setShippingLoadFailed(true);
        if (!supportsPickup) setFulfilmentChoice(null);
      })
      .finally(() => {
        if (mounted) setIsShippingLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [checkoutPaymentMethod, listing]);

  useEffect(() => {
    const sellerId = listing?.user?.id;
    if (!listing || !sellerId) {
      setSellerListings([]);
      return undefined;
    }

    let mounted = true;
    getMarketplaceSellerListings(sellerId, null, 4)
      .then((response) => {
        if (mounted) setSellerListings(response.data.filter((item) => item.id !== listing.id).slice(0, 3));
      })
      .catch(() => {
        if (mounted) setSellerListings([]);
      });
    return () => {
      mounted = false;
    };
  }, [listing]);

  async function loadListing() {
    if (!safeId) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setListingError(null);
    setAcceptedOfferAmount(null);
    try {
      const [response, serverOfferAmount] = await Promise.all([
        getMarketplaceListing(safeId, acceptedOfferId),
        acceptedOfferId
          ? findAcceptedOfferAmount(acceptedOfferId, safeId).catch(() => null)
          : Promise.resolve(null),
      ]);
      setAcceptedOfferAmount(serverOfferAmount);
      setListing(response.data);
    } catch (err) {
      /*
        🔴 S5: any failure was turned into `listing = null`, which renders "This item may
        have been sold, removed, or moved" — a definite statement about someone else's
        listing, produced by the member's own dropped connection (audit 2026-09-06).
      */
      setListing(null);
      setListingError(describeApiError(err, t('detail.loadFailed')));
    } finally {
      setIsLoading(false);
    }
  }

  if (!safeId) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
        <AppTopBar title={t('detail.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace' as Href} />
        <EmptyState icon="bag-handle-outline" title={t('detail.invalid')} subtitle={t('detail.invalidHint')} />
      </SafeAreaView>
    );
  }

  if (isLoading) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
        <AppTopBar title={t('detail.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace' as Href} />
        <View className="flex-1 items-center justify-center" style={{ flex: 1 }}>
          <LoadingSpinner />
        </View>
      </SafeAreaView>
    );
  }

  if (!listing && listingError) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
        <AppTopBar title={t('detail.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace' as Href} />
        <ErrorState subtitle={listingError} onRetry={() => void loadListing()} isRetrying={isLoading} testID="marketplace-detail-error" />
      </SafeAreaView>
    );
  }

  if (!listing) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
        <AppTopBar title={t('detail.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace' as Href} />
        <EmptyState
          icon="bag-handle-outline"
          title={t('detail.notFound')}
          subtitle={t('detail.notFoundHint')}
          actionLabel={t('actions.browse')}
          onAction={() => router.replace('/(modals)/marketplace' as Href)}
        />
      </SafeAreaView>
    );
  }

  const images = listing.images?.length ? listing.images : listing.image ? [listing.image] : [];
  const activeImageUrl = resolveImageUrl(images[activeImage]?.url ?? images[activeImage]?.thumbnail_url);
  const videoUrl = resolveImageUrl(listing.video_url);
  const accent = listing.price_type === 'free' ? theme.success : listing.is_promoted ? theme.warning : primary;
  const isAcceptedOfferCheckout = acceptedOfferId !== null && acceptedOfferAmount !== null;
  const checkoutMoneyPrice = isAcceptedOfferCheckout ? acceptedOfferAmount : Number(listing.price ?? 0);
  const priceLabel = formatMarketplacePrice(
    checkoutMoneyPrice,
    isAcceptedOfferCheckout ? 'fixed' : listing.price_type,
    listing.price_currency,
    t('common.free'),
    tenant?.currency,
    isAcceptedOfferCheckout ? undefined : {
      timeCreditPrice: listing.time_credit_price,
      contactLabel: t('priceType.contact'),
      timeCreditsLabel: t('common.timeCreditsPrice', { count: Number(listing.time_credit_price ?? 0) }),
      borrowLabel: t('common.borrow'),
    },
  );
  const isOwner = Boolean(listing.is_own || (user?.id && listing.user?.id === user.id));
  /*
    A borrow & lend listing is never for sale. The API answers 422 to an order or an offer
    on it, so the screen offers neither; the only action is to message the owner, which
    reuses the seller-profile messaging flow (`/(modals)/thread` with the owner's id).
  */
  const isLendListing = !isAcceptedOfferCheckout && listing.price_type === 'lend';
  const isActiveNonOwner = !isOwner && (
    listing.status === 'active'
    || (isAcceptedOfferCheckout && listing.status === 'reserved')
  );
  const isTimeCreditListing = !isAcceptedOfferCheckout && Number(listing.time_credit_price ?? 0) > 0;
  const isCashCheckoutEligible = isAcceptedOfferCheckout
    ? checkoutMoneyPrice > 0
    : listing.price_type === 'fixed' && Number(listing.price ?? 0) > 0;
  const isFreeCheckoutEligible = !isAcceptedOfferCheckout && listing.price_type === 'free';
  const isHybridCheckout = isCashCheckoutEligible && isTimeCreditListing;
  const effectivePaymentMethod: 'cash' | 'time_credits' | 'free' = isAcceptedOfferCheckout
    ? 'cash'
    : isFreeCheckoutEligible
    ? 'free'
    : isTimeCreditListing && !isCashCheckoutEligible
      ? 'time_credits'
      : checkoutPaymentMethod;
  const canBuy = isActiveNonOwner
    && !isLendListing
    && (isCashCheckoutEligible || isFreeCheckoutEligible || isTimeCreditListing);
  const canAskToBorrow = isLendListing && isActiveNonOwner && Boolean(listing.user?.id);
  const supportsShipping = listing.delivery_method === 'shipping' || listing.delivery_method === 'both';
  const supportsPickup = Boolean(listing.local_pickup || listing.delivery_method === 'pickup' || listing.delivery_method === 'both');
  const selectedShippingOptionId = fulfilmentChoice?.startsWith('shipping:')
    ? Number(fulfilmentChoice.slice('shipping:'.length))
    : null;
  const fulfilmentReady = !supportsShipping
    || fulfilmentChoice === 'pickup'
    || (selectedShippingOptionId !== null && shippingOptions.some((option) => option.id === selectedShippingOptionId));
  const pickupSlotReady = fulfilmentChoice !== 'pickup'
    || pickupSlots.length === 0
    || selectedSlotId !== null;
  const couponsEnabled = !isAcceptedOfferCheckout && hasFeature('merchant_coupons');
  /*
    🔴 What the member is actually about to pay. Until 2026-09-07 the screen showed the item
    price at the top, each delivery option's price separately, and "Applied" for a coupon
    with no figure — the first place a total appeared was the Stripe sheet, and for a
    time-credit purchase there was no sheet at all (audit D/F-1).
  */
  const selectedShippingOption = selectedShippingOptionId !== null
    ? shippingOptions.find((option) => option.id === selectedShippingOptionId) ?? null
    : null;
  const shippingCost = selectedShippingOption ? Number(selectedShippingOption.price) || 0 : 0;
  const appliedDiscount = couponApplied && couponDiscount !== null ? couponDiscount : 0;
  const checkoutCurrency = listing.price_currency || tenant?.currency || undefined;
  const checkoutTotal = Math.max(0, checkoutMoneyPrice + shippingCost - appliedDiscount);
  const timeCreditCost = Number(listing.time_credit_price ?? 0);
  const checkoutTotalLabel = effectivePaymentMethod === 'free'
    ? t('common.free')
    : effectivePaymentMethod === 'time_credits'
      ? t('common.timeCredits', { count: timeCreditCost })
      : formatMarketplaceCurrency(checkoutTotal, checkoutCurrency);
  const templateEntries = getListingTemplateEntries(listing.template_data);

  async function handleToggleSave() {
    if (!listing || saveSubmittingRef.current) return;
    saveSubmittingRef.current = true;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const previous = listing;
    const intendedSaved = !listing.is_saved;
    setListing({ ...listing, is_saved: intendedSaved });
    try {
      if (listing.is_saved) await unsaveMarketplaceListing(listing.id);
      else await saveMarketplaceListing(listing.id);
    } catch (err) {
      if (err instanceof ApiResponseError && err.status === 0) {
        try {
          const readback = await getMarketplaceListing(listing.id, acceptedOfferId);
          if (readback.data.is_saved === intendedSaved) {
            if (isMountedRef.current) setListing(readback.data);
            return;
          }
        } catch {
          // Preserve the original transport error below when readback is unavailable.
        }
      }
      if (isMountedRef.current) {
        setListing(previous);
        showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('common.save_failed')), variant: 'danger' });
      }
    } finally {
      saveSubmittingRef.current = false;
    }
  }

  /*
    🔴 A time-credit or free checkout has no payment sheet, so the tap on "Buy" WAS the
    purchase: the server debits the wallet as the order is created
    (`MarketplaceOrderService::settleTimeCreditOrder`). One mis-tap spent a member's credits
    with nothing to confirm and nothing to undo (audit 2026-09-07, D/F-2). A card purchase
    keeps its single tap, because the Stripe sheet is itself the confirmation — and now
    shows the total before it opens.
  */
  function handleBuyNow() {
    if (!listing || isActionLoading || !canBuy) return;
    if (!fulfilmentReady || !pickupSlotReady) {
      showToast({ title: t('common:errors.alertTitle'), description: t('checkout.deliveryRequired'), variant: 'warning' });
      return;
    }
    if (effectivePaymentMethod === 'cash') {
      void completePurchase();
      return;
    }
    confirm({
      title: t('checkout.confirmPurchaseTitle'),
      message: effectivePaymentMethod === 'time_credits'
        ? t('checkout.confirmTimeCredits', { count: timeCreditCost, title: listing.title })
        : t('checkout.confirmFree', { title: listing.title }),
      confirmLabel: t('detail.buyNow'),
      cancelLabel: t('common:buttons.cancel'),
      confirmTestID: 'marketplace-confirm-purchase',
      onConfirm: () => void completePurchase(),
    });
  }

  async function completePurchase() {
    if (!listing || checkoutSubmittingRef.current) return;
    checkoutSubmittingRef.current = true;
    setIsActionLoading(true);
    try {
      const payload: CheckoutPayload = {
        listing_id: listing.id,
        ...(acceptedOfferId ? { offer_id: acceptedOfferId } : {}),
        quantity: 1,
        ...(selectedShippingOptionId !== null ? { shipping_option_id: selectedShippingOptionId } : {}),
        ...(fulfilmentChoice === 'pickup'
          ? {
              shipping_method: 'pickup' as const,
              ...(selectedSlotId ? { pickup_slot_id: selectedSlotId } : {}),
            }
          : listing.delivery_method === 'community_delivery'
            ? { shipping_method: 'community_delivery' as const }
            : {}),
        ...(!isAcceptedOfferCheckout && effectivePaymentMethod === 'cash' && couponApplied && couponCode.trim()
          ? { coupon_code: couponCode.trim().toUpperCase() }
          : {}),
        payment_method: effectivePaymentMethod,
      };
      const identity = { userId: user?.id ?? 0, tenantSlug: tenant?.slug ?? '' };
      const reserved = revision
        ? { operation: await reviseMarketplaceCheckout(identity, revision, payload), recovered: false }
        : await reserveMarketplaceCheckout(identity, payload);
      if (!isMountedRef.current) return;
      if (reserved.recovered) {
        onUncertain();
        return;
      }
      checkoutOperationRef.current = reserved.operation;
      const response = await createMarketplaceOrder({ ...reserved.operation.payload, idempotency_key: reserved.operation.key });
      if (!isMountedRef.current) return;
      const orderId = Number(response.data?.id);
      const orderNumber = response.data?.order_number;
      if (!Number.isInteger(orderId) || orderId <= 0 || !orderNumber) {
        showToast({ title: t('common:errors.alertTitle'), description: t('detail.orderFailed'), variant: 'danger' });
        onUncertain();
        return;
      }
      if (response.data.requires_payment === false || response.data.status === 'paid') {
        // This purchase is finished; the next one is a different purchase and must claim its
        // own key, or the server replays this order instead of creating one (D/F-4).
        await acknowledgeMarketplaceCheckout(reserved.operation);
        if (!isMountedRef.current) return;
        checkoutOperationRef.current = null;
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        if (!isMountedRef.current) return;
        showToast({
          title: t('detail.orderCreated'),
          description: t('detail.orderCreatedHint', { order: orderNumber }),
          variant: 'success',
        });
        router.push({ pathname: '/(modals)/marketplace-orders', params: { mode: 'purchases' } } as unknown as Href);
        return;
      }
      let payment;
      try {
        payment = await createMarketplacePaymentIntent(orderId);
      } catch (err) {
        if (!isMountedRef.current) return;
        showToast({ title: t('checkout.paymentRecoveryTitle'), description: describeApiError(err, t('checkout.paymentRecoveryHint', { order: orderNumber })), variant: 'danger' });
        router.push({ pathname: '/(modals)/marketplace-orders', params: { mode: 'purchases' } } as unknown as Href);
        return;
      }
      if (!isMountedRef.current) return;
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      if (!isMountedRef.current) return;
      if (payment.data.checkout_url) {
        // F-445: the checkout URL goes through the app's one validating opener —
        // never straight to Linking.openURL, which would hand a javascript:,
        // data:, file: or content: URL to whatever app claims that scheme. The
        // recovery below is unchanged: it says the payment may already have been
        // taken and sends the member to their orders.
        if (await openExternalUrl(payment.data.checkout_url) !== 'opened') {
          if (!isMountedRef.current) return;
          showToast({ title: t('checkout.paymentRecoveryTitle'), description: t('checkout.paymentRecoveryHint', { order: orderNumber }), variant: 'danger' });
          router.push({ pathname: '/(modals)/marketplace-orders', params: { mode: 'purchases' } } as unknown as Href);
        }
        return;
      }
      if (payment.data.client_secret) {
        const paymentResult = await presentMarketplacePayment({
          clientSecret: payment.data.client_secret,
          merchantDisplayName: t('checkout.merchantDisplayName'),
          tenantSlug: tenant?.slug,
        });
        if (!isMountedRef.current) return;
        if (paymentResult.status === 'completed' && payment.data.payment_intent_id) {
          /*
            🔴 The card has been charged by this point. If our confirm call then fails —
            dropped connection, timeout, 5xx — the member used to be told "Payment failed"
            and could pay a second time (audit 2026-09-07, D/F-3). The webhook completes the
            order either way, so say what is true: the money went, we are still catching up.
          */
          try {
            await confirmMarketplacePayment(payment.data.payment_intent_id);
            if (!isMountedRef.current) return;
            showToast({ title: t('checkout.paymentCompleteTitle'), description: t('checkout.paymentCompleteHint'), variant: 'success' });
          } catch {
            if (!isMountedRef.current) return;
            checkoutOperationRef.current = null;
            showToast({ title: t('checkout.paymentTakenTitle'), description: t('checkout.paymentTakenHint', { order: orderNumber }), variant: 'warning' });
          }
          checkoutOperationRef.current = null;
          router.push({ pathname: '/(modals)/marketplace-orders', params: { mode: 'purchases' } } as unknown as Href);
          return;
        }
        if (paymentResult.status === 'failed') {
          showToast({ title: t('common:errors.alertTitle'), description: paymentResult.message || t('checkout.paymentSheetFailed'), variant: 'danger' });
          return;
        }
        if (paymentResult.status === 'canceled') {
          /*
            🔴 The member closed the sheet. They used to be told "Complete payment from the
            web checkout if the payment sheet does not open on this device" — which did open
            — and left on the listing with no route to the unpaid order (D/F-4).
          */
          showToast({ title: t('checkout.paymentCancelledTitle'), description: t('checkout.paymentCancelledHint', { order: orderNumber }), variant: 'default' });
          router.push({ pathname: '/(modals)/marketplace-orders', params: { mode: 'purchases', order_id: String(orderId) } } as unknown as Href);
          return;
        }
        showToast({ title: t('checkout.openedTitle'), description: t('checkout.clientSecretHint'), variant: 'default' });
        return;
      }
      showToast({ title: t('checkout.paymentRecoveryTitle'), description: t('checkout.paymentRecoveryHint', { order: orderNumber }), variant: 'danger' });
      router.push({ pathname: '/(modals)/marketplace-orders', params: { mode: 'purchases' } } as unknown as Href);
    } catch (err) {
      if (!isMountedRef.current) return;
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.orderFailed')), variant: 'danger' });
      if (checkoutOperationRef.current) onUncertain();
    } finally {
      checkoutSubmittingRef.current = false;
      if (isMountedRef.current) setIsActionLoading(false);
    }
  }

  async function applyCoupon() {
    if (!listing || !couponCode.trim()) return;
    setIsActionLoading(true);
    try {
      const validated = await validateMarketplaceCoupon({
        code: couponCode.trim().toUpperCase(),
        listing_id: listing.id,
        ...(selectedShippingOptionId !== null ? { shipping_option_id: selectedShippingOptionId } : {}),
      });
      const discount = Number(validated.data?.discount_amount ?? 0);
      setCouponDiscount(Number.isFinite(discount) && discount > 0 ? discount : null);
      setCouponApplied(true);
      showToast({ title: t('checkout.couponAppliedTitle'), description: t('checkout.couponAppliedHint'), variant: 'success' });
    } catch (err) {
      setCouponApplied(false);
      setCouponDiscount(null);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('checkout.invalidCoupon')), variant: 'danger' });
    } finally {
      setIsActionLoading(false);
    }
  }

  function togglePickupSlot(slotId: number) {
    setFulfilmentChoice('pickup');
    setSelectedSlotId((current) => current === slotId ? null : slotId);
  }

  function chooseFulfilment(choice: FulfilmentChoice) {
    setFulfilmentChoice(choice);
    if (choice !== 'pickup') setSelectedSlotId(null);
    // The coupon was validated against the previous delivery choice.
    setCouponApplied(false);
    setCouponDiscount(null);
  }

  async function handleSubmitOffer() {
    if (!listing || offerSubmittingRef.current) return;
    // 🔴 This stripped commas before Number(): a German member's "12,50" was sent as 1250.
    const amount = parseDecimalInput(offerAmount);
    if (amount === null || !Number.isFinite(amount) || amount <= 0) {
      showToast({ title: t('forms.validation'), description: t('offers.amountRequired'), variant: 'warning' });
      return;
    }
    offerSubmittingRef.current = true;
    setIsActionLoading(true);
    try {
      const message = offerMessage.trim() || null;
      let sent = false;
      try {
        await makeMarketplaceOffer(listing.id, { amount, message });
        sent = true;
      } catch (err) {
        if (isMountedRef.current && err instanceof ApiResponseError && err.status === 0) {
          try {
            const readback = await getMarketplaceOffers('sent');
            sent = readback.data.some((offer) => (
              offer.listing?.id === listing.id
              && offer.status === 'pending'
              && Number(offer.amount) === amount
              && (offer.message ?? null) === message
            ));
          } catch {
            // Preserve the original transport error below when readback is unavailable.
          }
        }
        if (!sent) throw err;
      }
      if (!isMountedRef.current) return;
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setOfferOpen(false);
      setOfferAmount('');
      setOfferMessage('');
      showToast({ title: t('offers.sent'), description: t('offers.sentHint'), variant: 'success' });
    } catch (err) {
      if (isMountedRef.current) {
        showToast({ title: t('common:errors.alertTitle'), description: err instanceof Error ? err.message : t('offers.failed'), variant: 'danger' });
      }
    } finally {
      offerSubmittingRef.current = false;
      if (isMountedRef.current) setIsActionLoading(false);
    }
  }

  async function handleSubmitReport() {
    if (!listing || isActionLoading) return;
    if (!reportDescription.trim()) {
      showToast({ title: t('forms.validation'), description: t('detail.reportRequired'), variant: 'warning' });
      return;
    }
    setIsActionLoading(true);
    try {
      await reportMarketplaceListing(listing.id, {
        reason: reportReason,
        description: reportDescription.trim(),
      });
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setReportOpen(false);
      setReportReason('misleading');
      setReportDescription('');
      showToast({ title: t('detail.reportSubmittedTitle'), description: t('detail.reportSubmittedHint'), variant: 'success' });
    } catch (err) {
      showToast({ title: t('common:errors.alertTitle'), description: err instanceof Error ? err.message : t('detail.reportFailed'), variant: 'danger' });
    } finally {
      setIsActionLoading(false);
    }
  }

  async function openCollections() {
    setCollectionOpen(true);
    if (collections.length > 0 || isCollectionLoading) return;
    setIsCollectionLoading(true);
    try {
      const response = await getMarketplaceCollections();
      setCollections(response.data);
    } catch (err) {
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('collections.unableToLoad')), variant: 'danger' });
    } finally {
      setIsCollectionLoading(false);
    }
  }

  async function addToCollection(collection: MarketplaceCollection) {
    if (!listing) return;
    setIsActionLoading(true);
    try {
      await addMarketplaceCollectionItem(collection.id, listing.id);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setCollectionOpen(false);
      showToast({ title: t('collections.addedTitle'), description: t('collections.addedHint', { name: collection.name }), variant: 'success' });
    } catch (err) {
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('collections.addFailed')), variant: 'danger' });
    } finally {
      setIsActionLoading(false);
    }
  }

  async function handleShare() {
    try {
      await Share.share({
        title: listing!.title,
        // Slug-prefixed so the link resolves to this community on the shared host.
        message: `${listing!.title}\n\n${buildWebUrl(tenant?.slug, `/marketplace/${listing!.id}`)}`,
        url: buildWebUrl(tenant?.slug, `/marketplace/${listing!.id}`),
      });
    } catch {
      // Share dismissed.
    }
  }

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar
        title={t('detail.title')}
        backLabel={t('common:back')}
        fallbackHref={'/(modals)/marketplace' as Href}
        rightAction={{ accessibilityLabel: t('detail.share'), icon: 'share-outline', onPress: handleShare }}
      />

      <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingBottom: 142 }}>
        <HeroCard className="mb-3 overflow-hidden rounded-panel p-0">
          <View className="h-1.5" style={{ backgroundColor: accent }} />
          <HeroCard.Body className="gap-4 p-4">
            {videoUrl ? (
              <Surface variant="secondary" className="aspect-video overflow-hidden rounded-panel-inner bg-black p-0">
                <NativeVideo
                  accessibilityLabel={t('detail.video')}
                  source={{ uri: videoUrl }}
                  style={{ width: '100%', height: '100%' }}
                />
              </Surface>
            ) : null}

            {activeImageUrl || !videoUrl ? (
              <Surface variant="secondary" className="aspect-[4/3] items-center justify-center overflow-hidden rounded-panel-inner p-0">
                {activeImageUrl ? (
                  <RemoteImage
                    uri={activeImageUrl}
                    className="h-full w-full"
                    fallback={<ItemCover colour={colourForSeed(appSeed.marketplaceItem(listing.id), palette)} icon="bag-handle-outline" size="lg" style={{ width: '100%', height: '100%' }} />}
                    // The seller's description for screen-reader users (AWID report, Oct 2026).
                    accessibilityLabel={images[activeImage]?.alt_text?.trim() || undefined}
                  />
                ) : (
                  // No photos: the item's own colour, the same as its card and on the website (was a grey box).
                  <ItemCover colour={colourForSeed(appSeed.marketplaceItem(listing.id), palette)} icon="bag-handle-outline" size="lg" style={{ width: '100%', height: '100%' }} testID="marketplace-detail-cover" />
                )}
              </Surface>
            ) : null}

            {images.length > 1 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {images.map((image, index) => {
                  const thumb = resolveImageUrl(image.thumbnail_url ?? image.url);
                  return (
                    <HeroButton
                      key={`${image.id ?? index}`}
                      isIconOnly
                      variant={activeImage === index ? 'primary' : 'secondary'}
                      onPress={() => setActiveImage(index)}
                      accessibilityLabel={image.alt_text?.trim() || t('common:aria.carouselImage', { current: index + 1, total: images.length })}
                    >
                      {thumb ? <RemoteImage uri={thumb} className="size-9 rounded-xl" /> : activeImage === index ? <AccentIcon name="image-outline" size={17} /> : <Ionicons name="image-outline" size={17} color={primary} />}
                    </HeroButton>
                  );
                })}
              </ScrollView>
            ) : null}

            <View className="gap-2">
              <View className="flex-row flex-wrap gap-2">
                <Chip size="sm" variant="secondary">
                  <Ionicons name={priceChipIcon(isAcceptedOfferCheckout ? 'fixed' : listing.price_type)} size={12} color={accent} />
                  <Chip.Label>{priceLabel}</Chip.Label>
                </Chip>
                <Chip size="sm" variant="secondary">
                  <Chip.Label>{t(`priceType.${listing.price_type}`)}</Chip.Label>
                </Chip>
                {listing.condition ? (
                  <Chip size="sm" variant="secondary">
                    <Chip.Label>{t(`condition.${listing.condition}`)}</Chip.Label>
                  </Chip>
                ) : null}
              </View>
              <Text className="text-2xl font-bold leading-8" style={{ color: theme.text }}>{listing.title}</Text>
              {listing.tagline ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{listing.tagline}</Text> : null}
            </View>
          </HeroCard.Body>
        </HeroCard>

        <HeroCard className="mb-3 rounded-panel p-0">
          <HeroCard.Body className="gap-3 p-4">
            <Text className="text-base font-bold" style={{ color: theme.text }}>{t('detail.seller')}</Text>
            <Surface variant="secondary" className="flex-row items-center gap-3 rounded-panel-inner p-3">
              <Avatar uri={listing.user?.avatar_url} name={listing.user?.name} size={44} />
              <View className="min-w-0 flex-1">
                <Text className="text-base font-semibold" style={{ color: theme.text }} numberOfLines={1}>
                  {listing.user?.name ?? t('common.seller')}
                </Text>
                <Text className="text-xs" style={{ color: theme.textSecondary }} numberOfLines={1}>
                  {listing.user?.is_verified ? t('detail.verifiedSeller') : t('detail.communitySeller')}
                </Text>
              </View>
              {listing.user?.is_verified ? <Ionicons name="shield-checkmark-outline" size={20} color={theme.success} /> : null}
            </Surface>
            {listing.user?.id ? (
              <HeroButton variant="secondary" onPress={() => router.push({ pathname: '/(modals)/marketplace-seller', params: { id: String(listing.user?.id) } } as unknown as Href)}>
                <Ionicons name="storefront-outline" size={16} color={primary} />
                <HeroButton.Label>{t('detail.viewSeller')}</HeroButton.Label>
              </HeroButton>
            ) : null}
          </HeroCard.Body>
        </HeroCard>

        <HeroCard className="mb-3 rounded-panel p-0">
          <HeroCard.Body className="gap-3 p-4">
            <Text className="text-base font-bold" style={{ color: theme.text }}>{t('detail.description')}</Text>
            <Text className="text-sm leading-6" style={{ color: theme.textSecondary }}>{listing.description}</Text>
            <ContentTranslation contentType="marketplace_listing" contentId={listing.id} fields={{ title: listing.title, body: listing.description }} />
            {templateEntries.length > 0 ? (
              <View className="gap-3 border-t pt-3" style={{ borderColor: theme.border }}>
                <Text className="text-sm font-bold" style={{ color: theme.text }}>{t('detail.additionalDetails')}</Text>
                <View className="gap-2">
                  {templateEntries.map((entry) => (
                    <Surface key={entry.key} variant="secondary" className="gap-1 rounded-panel-inner p-3">
                      <Text className="text-[11px] font-bold uppercase" style={{ color: theme.textMuted }}>
                        {t('detail.templateFieldLabel', { field: entry.label })}
                      </Text>
                      <Text className="text-sm font-semibold" style={{ color: theme.text }}>{entry.value}</Text>
                    </Surface>
                  ))}
                </View>
              </View>
            ) : null}
            <View className="flex-row flex-wrap gap-2">
              {listing.location ? (
                <Chip size="sm" variant="secondary">
                  <Ionicons name="location-outline" size={12} color={primary} />
                  <Chip.Label>{listing.location}</Chip.Label>
                </Chip>
              ) : null}
              <Chip size="sm" variant="secondary">
                <Ionicons name="cube-outline" size={12} color={theme.textSecondary} />
                <Chip.Label>{t('detail.quantity', { count: listing.quantity })}</Chip.Label>
              </Chip>
              <Chip size="sm" variant="secondary">
                <Ionicons name="eye-outline" size={12} color={theme.textSecondary} />
                <Chip.Label>{t('detail.views', { count: listing.views_count })}</Chip.Label>
              </Chip>
              <Chip size="sm" variant="secondary">
                <Ionicons name="car-outline" size={12} color={theme.textSecondary} />
                <Chip.Label>{t(`delivery_method.${listing.delivery_method || 'other'}`)}</Chip.Label>
              </Chip>
            </View>
          </HeroCard.Body>
        </HeroCard>

        {isLendListing ? (
          <HeroCard className="mb-3 rounded-panel p-0" testID="marketplace-loan-terms">
            <HeroCard.Body className="gap-3 p-4">
              <View className="flex-row items-center gap-2">
                <Ionicons name="hammer-outline" size={18} color={primary} />
                <Text className="text-base font-bold" style={{ color: theme.text }}>{t('borrow.termsTitle')}</Text>
              </View>
              <Text className="text-sm leading-6" style={{ color: theme.textSecondary }}>
                {listing.loan_terms?.trim() ? listing.loan_terms : t('borrow.termsMissing')}
              </Text>
              {!isOwner ? (
                <Text className="text-xs leading-5" style={{ color: theme.textMuted }}>{t('borrow.howItWorks')}</Text>
              ) : null}
            </HeroCard.Body>
          </HeroCard>
        ) : null}

        {listing.delivery_method === 'community_delivery' ? (
          <CommunityDeliveryInfoCard primary={primary} theme={theme} />
        ) : null}

        {sellerListings.length > 0 ? (
          <MoreFromSellerCard
            listings={sellerListings}
            sellerName={listing.user?.name ?? t('common.seller')}
            primary={primary}
            theme={theme}
          />
        ) : null}

        {isOwner ? (
          <HeroCard className="rounded-panel p-0">
            <HeroCard.Body className="gap-3 p-4">
              <Text className="text-base font-bold" style={{ color: theme.text }}>{t('owner.title')}</Text>
              <View className="flex-row gap-2">
                <HeroButton className="flex-1" variant="primary" onPress={() => router.push({ pathname: '/(modals)/edit-marketplace-listing', params: { id: String(listing.id) } } as unknown as Href)}>
                  <AccentIcon name="create-outline" size={16} />
                  <HeroButton.Label>{t('owner.edit')}</HeroButton.Label>
                </HeroButton>
                <HeroButton className="flex-1" variant="secondary" onPress={() => router.push('/(modals)/marketplace-my-listings' as Href)}>
                  <Ionicons name="stats-chart-outline" size={16} color={primary} />
                  <HeroButton.Label>{t('owner.manage')}</HeroButton.Label>
                </HeroButton>
              </View>
            </HeroCard.Body>
          </HeroCard>
        ) : null}

        {canBuy ? (
          <HeroCard className="mb-3 rounded-panel p-0">
            <HeroCard.Body className="gap-3 p-4">
              <Text className="text-base font-bold" style={{ color: theme.text }}>{t('checkout.title')}</Text>
              {isHybridCheckout ? (
                <View className="gap-2" accessibilityRole="radiogroup" accessibilityLabel={t('checkout.paymentMethodLabel')}>
                  <Text className="text-xs font-bold uppercase" style={{ color: theme.textSecondary }}>{t('checkout.paymentMethodLabel')}</Text>
                  <View className="flex-row gap-2">
                    <HeroButton
                      className="flex-1"
                      variant={checkoutPaymentMethod === 'cash' ? 'primary' : 'secondary'}
                      onPress={() => setCheckoutPaymentMethod('cash')}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: checkoutPaymentMethod === 'cash' }}
                      testID="marketplace-payment-cash"
                    >
                      <HeroButton.Label>{t('checkout.payWithMoney', { amount: priceLabel })}</HeroButton.Label>
                    </HeroButton>
                    <HeroButton
                      className="flex-1"
                      variant={checkoutPaymentMethod === 'time_credits' ? 'primary' : 'secondary'}
                      onPress={() => {
                        setCheckoutPaymentMethod('time_credits');
                        setCouponApplied(false);
                      }}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: checkoutPaymentMethod === 'time_credits' }}
                      testID="marketplace-payment-time-credits"
                    >
                      <HeroButton.Label>{t('checkout.payWithTimeCredits', { count: Number(listing.time_credit_price ?? 0) })}</HeroButton.Label>
                    </HeroButton>
                  </View>
                </View>
              ) : null}
              {supportsShipping ? (
                <View className="gap-2">
                  <Text className="text-xs font-bold uppercase" style={{ color: theme.textSecondary }}>{t('checkout.deliveryTitle')}</Text>
                  {supportsPickup ? (
                    <HeroButton
                      variant={fulfilmentChoice === 'pickup' ? 'primary' : 'secondary'}
                      onPress={() => chooseFulfilment('pickup')}
                      accessibilityState={{ selected: fulfilmentChoice === 'pickup' }}
                      testID="marketplace-fulfilment-pickup"
                    >
                      {fulfilmentChoice === 'pickup' ? <AccentIcon name="location-outline" size={16} /> : <Ionicons name="location-outline" size={16} color={primary} />}
                      <HeroButton.Label>{t('checkout.localPickup')}</HeroButton.Label>
                    </HeroButton>
                  ) : null}
                  {isShippingLoading ? (
                    <Text style={{ color: theme.textSecondary }}>{t('checkout.shippingLoading')}</Text>
                  ) : shippingLoadFailed ? (
                    <Text style={{ color: theme.error }}>{t('checkout.shippingLoadFailed')}</Text>
                  ) : shippingOptions.length === 0 ? (
                    <Text style={{ color: theme.textSecondary }}>{t('checkout.shippingUnavailable')}</Text>
                  ) : (
                    shippingOptions.map((option) => {
                      const choice = `shipping:${option.id}` as FulfilmentChoice;
                      const selected = fulfilmentChoice === choice;
                      return (
                        <HeroButton
                          key={option.id}
                          variant={selected ? 'primary' : 'secondary'}
                          onPress={() => chooseFulfilment(choice)}
                          accessibilityState={{ selected }}
                          testID={`marketplace-shipping-option-${option.id}`}
                        >
                          {selected ? <AccentIcon name="cube-outline" size={16} /> : <Ionicons name="cube-outline" size={16} color={primary} />}
                          <HeroButton.Label>{formatShippingOption(option)}</HeroButton.Label>
                        </HeroButton>
                      );
                    })
                  )}
                </View>
              ) : null}
              {pickupSlots.length > 0 && fulfilmentChoice === 'pickup' ? (
                <View className="gap-2">
                  <Text className="text-xs font-bold uppercase" style={{ color: theme.textSecondary }}>{t('pickup.chooseSlot')}</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                    {pickupSlots.map((slot) => (
                      <HeroButton
                        key={slot.id}
                        size="sm"
                        variant={selectedSlotId === slot.id ? 'primary' : 'secondary'}
                        onPress={() => togglePickupSlot(slot.id)}
                        accessibilityLabel={formatPickupSlot(slot, t('pickup.slotFallback', { id: slot.id }))}
                        accessibilityState={{ selected: selectedSlotId === slot.id }}
                        testID={`marketplace-pickup-slot-${slot.id}`}
                      >
                        <HeroButton.Label onPress={() => togglePickupSlot(slot.id)}>{formatPickupSlot(slot, t('pickup.slotFallback', { id: slot.id }))}</HeroButton.Label>
                      </HeroButton>
                    ))}
                  </ScrollView>
                </View>
              ) : null}
              {/*
                🔴 What the member is about to pay, before they pay it (audit 2026-09-07,
                D/F-1). The item price was at the top of the screen, each delivery option
                carried its own price, and a coupon said only "Applied".
              */}
              <View className="gap-1 rounded-panel-inner p-3" style={{ backgroundColor: theme.borderSubtle }} testID="marketplace-checkout-summary">
                {effectivePaymentMethod === 'cash' ? (
                  <>
                    <SummaryRow label={t('checkout.summaryItem')} value={formatMarketplaceCurrency(checkoutMoneyPrice, checkoutCurrency)} theme={theme} />
                    {shippingCost > 0 ? (
                      <SummaryRow label={t('checkout.summaryShipping')} value={formatMarketplaceCurrency(shippingCost, checkoutCurrency)} theme={theme} />
                    ) : null}
                    {appliedDiscount > 0 ? (
                      <SummaryRow label={t('checkout.summaryDiscount')} value={`-${formatMarketplaceCurrency(appliedDiscount, checkoutCurrency)}`} theme={theme} />
                    ) : null}
                  </>
                ) : null}
                <SummaryRow label={t('checkout.summaryTotal')} value={checkoutTotalLabel} theme={theme} emphasis testID="marketplace-checkout-total" />
              </View>

              {couponsEnabled && effectivePaymentMethod === 'cash' ? (
                <View className="flex-row gap-2">
                  <View className="min-w-0 flex-1">
                    <FormInput label={t('checkout.coupon')} value={couponCode} onChangeText={(value) => { setCouponCode(value); setCouponApplied(false); }} placeholder={t('checkout.couponPlaceholder')} />
                  </View>
                  <HeroButton className="self-end" variant={couponApplied ? 'primary' : 'secondary'} onPress={() => void applyCoupon()} isDisabled={isActionLoading || !couponCode.trim()} style={couponApplied ? { backgroundColor: theme.success } : undefined}>
                    <HeroButton.Label>{couponApplied ? t('checkout.applied') : t('checkout.apply')}</HeroButton.Label>
                  </HeroButton>
                </View>
              ) : null}
            </HeroCard.Body>
          </HeroCard>
        ) : null}

      </ScrollView>

      {/* In a modal route the SafeAreaView's bottom padding is 0 on Android; the footer clears the nav bar itself. */}
      {!isOwner ? (
        <Surface
          testID="marketplace-detail-footer"
          variant="default"
          className="border-t border-border/50 px-4 pt-3"
          style={{ paddingBottom: Math.max(16, bottomInset + 12) }}
        >
          <View className="gap-2">
            <View className="flex-row gap-2">
              <HeroButton className="flex-1" variant="secondary" onPress={handleToggleSave}>
                <Ionicons name={listing.is_saved ? 'heart' : 'heart-outline'} size={17} color={primary} />
                <HeroButton.Label>{listing.is_saved ? t('detail.saved') : t('detail.save')}</HeroButton.Label>
              </HeroButton>
              <HeroButton className="flex-1" variant="secondary" onPress={() => void openCollections()}>
                <Ionicons name="folder-open-outline" size={17} color={primary} />
                <HeroButton.Label>{t('detail.addToCollection')}</HeroButton.Label>
              </HeroButton>
            </View>
            <View className="flex-row gap-2">
              {canAskToBorrow ? (
                <HeroButton
                  className="flex-1"
                  variant="primary"
                  testID="marketplace-ask-to-borrow"
                  onPress={() => router.push({ pathname: '/(modals)/thread', params: { recipientId: String(listing.user?.id), context_type: 'marketplace', context_id: String(listing.id) } } as unknown as Href)}
                >
                  <AccentIcon name="chatbubble-outline" size={17} />
                  <HeroButton.Label>{t('borrow.askToBorrow')}</HeroButton.Label>
                </HeroButton>
              ) : null}
              {!isAcceptedOfferCheckout && !isLendListing ? (
                <HeroButton className="flex-1" variant="secondary" onPress={() => setOfferOpen(true)}>
                  <Ionicons name="hand-left-outline" size={17} color={primary} />
                  <HeroButton.Label>{t('detail.makeOffer')}</HeroButton.Label>
                </HeroButton>
              ) : null}
              {canBuy ? (
                <HeroButton className="flex-1" variant="primary" onPress={handleBuyNow} isDisabled={isActionLoading || !fulfilmentReady || !pickupSlotReady} testID="marketplace-buy-now">
                  <AccentIcon name="card-outline" size={17} />
                  <HeroButton.Label numberOfLines={1}>{t('checkout.buyForAmount', { amount: checkoutTotalLabel })}</HeroButton.Label>
                </HeroButton>
              ) : null}
            </View>
            <HeroButton variant="secondary" onPress={() => setReportOpen(true)}>
              <Ionicons name="flag-outline" size={17} color={theme.error} />
              <HeroButton.Label>{t('detail.reportListing')}</HeroButton.Label>
            </HeroButton>
          </View>
        </Surface>
      ) : null}

      <BottomSheet visible={collectionOpen} onClose={() => setCollectionOpen(false)} snapPoints={['58%', '86%']} scrollable>
        <Surface variant="default" className="rounded-panel p-4">
            <View className="mb-4 flex-row items-center justify-between">
              <Text className="text-lg font-bold" style={{ color: theme.text }}>{t('collections.addTitle')}</Text>
              <CloseButton onPress={() => setCollectionOpen(false)} iconProps={{ size: 20, color: readable(primary) }} />
            </View>
            {isCollectionLoading ? (
              <View className="py-8"><LoadingSpinner /></View>
            ) : collections.length === 0 ? (
              <View className="gap-3">
                <EmptyState icon="folder-open-outline" title={t('collections.empty')} subtitle={t('collections.emptyHint')} />
                <HeroButton variant="primary" onPress={() => { setCollectionOpen(false); router.push('/(modals)/marketplace-tools' as Href); }}>
                  <AccentIcon name="add-outline" size={17} />
                  <HeroButton.Label>{t('collections.manage')}</HeroButton.Label>
                </HeroButton>
              </View>
            ) : (
              <View style={{ gap: 10 }}>
                {collections.map((collection) => (
                  <HeroButton key={collection.id} variant="secondary" onPress={() => void addToCollection(collection)} isDisabled={isActionLoading}>
                    <Ionicons name="folder-outline" size={17} color={primary} />
                    <HeroButton.Label>{collection.name}</HeroButton.Label>
                  </HeroButton>
                ))}
              </View>
            )}
        </Surface>
      </BottomSheet>

      <BottomSheet visible={offerOpen} onClose={() => setOfferOpen(false)} snapPoints={['48%', '78%']} scrollable>
        <Surface variant="default" className="rounded-panel p-4">
            <View className="mb-4 flex-row items-center justify-between">
              <Text className="text-lg font-bold" style={{ color: theme.text }}>{t('offers.makeTitle')}</Text>
              <CloseButton onPress={() => setOfferOpen(false)} iconProps={{ size: 20, color: readable(primary) }} />
            </View>
            <View className="gap-3">
              <FormInput label={t('offers.amount')} value={offerAmount} onChangeText={setOfferAmount} placeholder={t('offers.amountPlaceholder')} keyboardType="decimal-pad" />
              <FormInput label={t('offers.message')} value={offerMessage} onChangeText={setOfferMessage} placeholder={t('offers.messagePlaceholder')} multiline />
              <HeroButton variant="primary" onPress={handleSubmitOffer} isDisabled={isActionLoading}>
                <AccentIcon name="send-outline" size={17} />
                <HeroButton.Label>{t('offers.submit')}</HeroButton.Label>
              </HeroButton>
            </View>
        </Surface>
      </BottomSheet>

      <BottomSheet visible={reportOpen} onClose={() => setReportOpen(false)} snapPoints={['70%', '92%']} scrollable>
        <Surface variant="default" className="rounded-panel p-4">
            <View className="mb-4 flex-row items-center justify-between">
              <Text className="text-lg font-bold" style={{ color: theme.text }}>{t('detail.reportTitle')}</Text>
              <CloseButton onPress={() => setReportOpen(false)} iconProps={{ size: 20, color: readable(primary) }} />
            </View>
            <View style={{ gap: 12 }}>
              <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('detail.reportHint')}</Text>
              <View className="gap-2">
                <Text className="text-xs font-bold uppercase" style={{ color: theme.textSecondary }}>{t('detail.reportReason')}</Text>
                <View className="flex-row flex-wrap gap-2">
                  {REPORT_REASONS.map((reason) => (
                    <HeroButton
                      key={reason}
                      size="sm"
                      variant={reportReason === reason ? 'primary' : 'secondary'}
                      onPress={() => setReportReason(reason)}
                      style={{ minWidth: '46%' }}
                    >
                      <HeroButton.Label>{t(`detail.reportReasons.${reason}`)}</HeroButton.Label>
                    </HeroButton>
                  ))}
                </View>
              </View>
              <FormInput label={t('detail.reportDescription')} value={reportDescription} onChangeText={setReportDescription} placeholder={t('detail.reportDescriptionPlaceholder')} multiline />
              <HeroButton variant="danger" onPress={handleSubmitReport} isDisabled={isActionLoading}>
                <Ionicons name="flag-outline" size={17} color="#fff" />
                <HeroButton.Label>{t('detail.reportSubmit')}</HeroButton.Label>
              </HeroButton>
            </View>
        </Surface>
      </BottomSheet>
      {/* The purchase confirmation for a time-credit or free checkout (D/F-2). */}
      {confirmDialog}
    </SafeAreaView>
  );
}

function MarketplaceDetailRoute() {
  const params = useLocalSearchParams<{ id?: string; offer_id?: string }>();
  const { user } = useAuth();
  const { tenant } = useTenant();
  return (
    <MarketplaceDetailModal
      key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}:${params.id ?? 'invalid'}:${params.offer_id ?? 'no-offer'}`}
    />
  );
}

function CommunityDeliveryInfoCard({ primary, theme }: { primary: string; theme: ReturnType<typeof useTheme> }) {
  const { t } = useTranslation('marketplace');
  const steps: { icon: ComponentProps<typeof Ionicons>['name']; label: string }[] = [
    { icon: 'people-outline', label: t('communityDelivery.step1') },
    { icon: 'time-outline', label: t('communityDelivery.step2') },
    { icon: 'checkmark-circle-outline', label: t('communityDelivery.step3') },
  ];

  return (
    <HeroCard className="mb-3 overflow-hidden rounded-panel p-0">
      <View className="h-1.5" style={{ backgroundColor: theme.success }} />
      <HeroCard.Body className="gap-4 p-4">
        <View className="flex-row items-start gap-3">
          <View className="size-12 items-center justify-center rounded-3xl" style={{ backgroundColor: withAlpha(theme.success, 0.14) }}>
            <Ionicons name="car-outline" size={23} color={theme.success} />
          </View>
          <View className="min-w-0 flex-1 gap-1">
            <Text className="text-xs font-bold uppercase" style={{ color: theme.textSecondary }}>
              {t('communityDelivery.eyebrow')}
            </Text>
            <Text className="text-base font-bold" style={{ color: theme.text }}>
              {t('communityDelivery.title')}
            </Text>
            <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
              {t('communityDelivery.description')}
            </Text>
          </View>
        </View>
        <View className="gap-2">
          {steps.map((step) => (
            <Surface key={step.icon} variant="secondary" className="flex-row items-center gap-3 rounded-panel-inner px-3 py-2.5">
              <View className="size-8 items-center justify-center rounded-2xl" style={{ backgroundColor: withAlpha(primary, 0.12) }}>
                <Ionicons name={step.icon} size={15} color={primary} />
              </View>
              <Text className="min-w-0 flex-1 text-sm leading-5" style={{ color: theme.textSecondary }}>
                {step.label}
              </Text>
            </Surface>
          ))}
        </View>
        <Text className="text-xs leading-5" style={{ color: theme.textMuted }}>
          {t('communityDelivery.orderManagedHint')}
        </Text>
      </HeroCard.Body>
    </HeroCard>
  );
}

function MoreFromSellerCard({
  listings,
  sellerName,
  primary,
  theme,
}: {
  listings: MarketplaceListingItem[];
  sellerName: string;
  primary: string;
  theme: ReturnType<typeof useTheme>;
}) {
  const { t } = useTranslation('marketplace');
  return (
    <HeroCard className="mb-3 rounded-panel p-0">
      <HeroCard.Body className="gap-3 p-4">
        <View className="flex-row items-center justify-between gap-3">
          <Text className="min-w-0 flex-1 text-base font-bold" style={{ color: theme.text }} numberOfLines={2}>
            {t('detail.moreFromSeller', { name: sellerName })}
          </Text>
          <Ionicons name="storefront-outline" size={18} color={primary} />
        </View>
        <View className="gap-2">
          {listings.map((item) => (
            <HeroButton
              key={item.id}
              className="justify-start"
              variant="secondary"
              onPress={() => router.push({ pathname: '/(modals)/marketplace-detail', params: { id: String(item.id) } } as unknown as Href)}
            >
              <Ionicons name="bag-handle-outline" size={16} color={primary} />
              <HeroButton.Label>{item.title}</HeroButton.Label>
            </HeroButton>
          ))}
        </View>
      </HeroCard.Body>
    </HeroCard>
  );
}

function formatPickupSlot(slot: MarketplacePickupSlotOption, fallback: string) {
  try {
    if (!slot.slot_start) return fallback;
    const remaining = Number.isFinite(Number(slot.remaining)) ? ` (${slot.remaining})` : '';
    return `${new Date(slot.slot_start).toLocaleString(dateLocale())}${remaining}`;
  } catch {
    return fallback;
  }
}

function SummaryRow({ label, value, theme, emphasis = false, testID }: { label: string; value: string; theme: ReturnType<typeof useTheme>; emphasis?: boolean; testID?: string }) {
  return (
    <View className="flex-row items-center justify-between gap-3" testID={testID}>
      <Text className={emphasis ? 'text-sm font-bold' : 'text-sm'} style={{ color: emphasis ? theme.text : theme.textSecondary }}>{label}</Text>
      <Text className={emphasis ? 'text-base font-bold' : 'text-sm'} style={{ color: emphasis ? theme.text : theme.textSecondary }}>{value}</Text>
    </View>
  );
}

function formatShippingOption(option: MarketplaceShippingOption): string {
  const amount = Number(option.price);
  if (!Number.isFinite(amount)) {
    return `${option.courier_name} · ${option.currency} ${String(option.price)}`;
  }
  // The same symbol style as the item price and the total; this printed "EUR 5.00" beside
  // an item priced "€20.00" (audit 2026-09-07, D/F-18).
  return `${option.courier_name} · ${formatMarketplaceCurrency(amount, option.currency)}`;
}

function getListingTemplateEntries(templateData?: Record<string, unknown> | null): { key: string; label: string; value: string }[] {
  if (!templateData) return [];
  return Object.entries(templateData).flatMap(([key, value]) => {
    if (value === null || value === undefined) return [];
    const text = Array.isArray(value) ? value.map((item) => String(item)).join(', ') : String(value);
    if (!text.trim()) return [];
    return [{ key, label: formatTemplateFieldLabel(key), value: text }];
  });
}

function formatTemplateFieldLabel(key: string): string {
  const label = key
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return label ? label.charAt(0).toUpperCase() + label.slice(1) : key;
}

function FormInput({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType = 'default',
  multiline = false,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  keyboardType?: 'default' | 'decimal-pad';
  multiline?: boolean;
}) {
  const theme = useTheme();
  return (
    <View className="gap-2">
      <Text className="text-xs font-bold uppercase" style={{ color: theme.textSecondary }}>{label}</Text>
      <Input
        className={`${multiline ? 'min-h-24' : 'min-h-12'} text-sm`}
        style={{ color: theme.text, textAlignVertical: multiline ? 'top' : 'center' }}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={theme.textMuted}
        keyboardType={keyboardType}
        multiline={multiline}
        accessibilityLabel={label}
      />
    </View>
  );
}

export default withRouteGate(MarketplaceDetailRoute, 'marketplace-detail');
