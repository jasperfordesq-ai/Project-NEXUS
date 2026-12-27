// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { Platform, ScrollView, Share, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Card as HeroCard, Surface, Text } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import ContentTranslation from '@/components/ContentTranslation';
import CheckoutCard from '@/components/marketplace/item/CheckoutCard';
import ItemActionBar, { type ItemBarAction } from '@/components/marketplace/item/ItemActionBar';
import { CollectionSheet, OfferSheet, ReportSheet } from '@/components/marketplace/item/ItemSheets';
import OwnItemTools from '@/components/marketplace/item/OwnItemTools';
import { useItemCheckout } from '@/components/marketplace/item/useItemCheckout';
import { useOwnItemActions } from '@/components/marketplace/item/useOwnItemActions';
import { useMarketplaceSave } from '@/components/marketplace/useMarketplaceSave';
import NativeVideo from '@/components/media/NativeVideo';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import AppTopBar from '@/components/ui/AppTopBar';
import Avatar from '@/components/ui/Avatar';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import { Ionicons } from '@/components/ui/Icon';
import ImageCarousel from '@/components/ui/ImageCarousel';
import ItemCover from '@/components/ui/ItemCover';
import KeyboardAvoidingView from '@/components/ui/KeyboardAvoidingView';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import NativePressable from '@/components/ui/NativePressable';
import { useConfirm } from '@/components/ui/useConfirm';
import { withRouteGate } from '@/components/withRouteGate';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  createMarketplaceOrder,
  getMarketplaceCheckoutOutcome,
  getMarketplaceListing,
  getMarketplaceOffers,
  getMarketplaceSellerListings,
  type MarketplaceListingDetail,
  type MarketplaceListingItem,
} from '@/lib/api/marketplace';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { marketplaceVersion, onItemSaved, savedClock, savedSince } from '@/lib/marketplace/marketplaceChanges';
import { isForSale, marketplacePriceLabel, priceChipIcon } from '@/lib/marketplace/price';
import { useMessageSeller, useMessagingOn } from '@/lib/marketplace/useMessageSeller';
import { useRefreshOnReturn } from '@/lib/marketplace/useRefreshOnReturn';
import {
  acknowledgeMarketplaceCheckout,
  readMarketplaceCheckout,
  type CheckoutIdentity,
  type CheckoutOperation,
} from '@/lib/marketplaceCheckoutOperation';
import { appSeed, colourForSeed } from '@/lib/theme/itemColours';
import { useItemPalette } from '@/lib/theme/useItemColours';
import { formatRelativeTime } from '@/lib/utils/formatRelativeTime';
import { formatMarketplaceCurrency } from '@/lib/utils/marketplaceCurrency';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';
import { buildWebUrl } from '@/lib/utils/webUrl';

const MARKETPLACE = '/(modals)/marketplace' as Href;
const DELIVERY_METHODS = ['pickup', 'shipping', 'both', 'community_delivery'];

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
  if (!loading && ((!operation && !error) || editing)) return <MarketplaceDetailScreen revision={editing ? operation : null} onUncertain={() => void load()} onOrdered={() => { setOperation(null); setEditing(false); }} />;
  return <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
    <AppTopBar title={t('detail.title')} backLabel={t('common:back')} fallbackHref={MARKETPLACE} />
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

function MarketplaceDetailScreen({ onUncertain, onOrdered, revision }: {
  onUncertain: () => void;
  onOrdered: () => void;
  revision: CheckoutOperation | null;
}) {
  const { t } = useTranslation(['marketplace', 'common']);
  // F-199: `offer_amount` in the link is deliberately not read — see findAcceptedOfferAmount.
  const params = useLocalSearchParams<{ id?: string; offer_id?: string }>();
  const listingId = Number(params.id);
  const safeId = Number.isInteger(listingId) && listingId > 0 ? listingId : 0;
  const parsedOfferId = Number(params.offer_id);
  const acceptedOfferId = Number.isInteger(parsedOfferId) && parsedOfferId > 0 ? parsedOfferId : null;
  const [acceptedOfferAmount, setAcceptedOfferAmount] = useState<number | null>(null);
  const [listing, setListing] = useState<MarketplaceListingDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(safeId > 0);
  const loadedVersion = useRef(marketplaceVersion());
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    if (safeId) void load();
    return () => { mounted.current = false; };
    // The route's key owns the item, the offer and the member.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => onItemSaved((itemId, saved) => {
    setListing((current) => (current?.id === itemId ? { ...current, is_saved: saved } : current));
  }), []);

  // Back from editing, buying or marking it as gone. Only then: a message or a photo changes nothing.
  useRefreshOnReturn(() => {
    if (listing && loadedVersion.current !== marketplaceVersion()) void load(true);
  });

  async function load(isQuiet = false) {
    if (!isQuiet) {
      setIsLoading(true);
      setError(null);
    }
    const version = marketplaceVersion();
    const askedAt = savedClock();
    try {
      const [response, serverOfferAmount] = await Promise.all([
        getMarketplaceListing(safeId, acceptedOfferId),
        // A failure is a failure: read as "no offer" it would show, and sell at, the full price.
        acceptedOfferId ? findAcceptedOfferAmount(acceptedOfferId, safeId) : null,
      ]);
      if (!mounted.current) return;
      loadedVersion.current = version;
      setAcceptedOfferAmount(serverOfferAmount);
      setListing({ ...response.data, is_saved: savedSince(safeId, askedAt) ?? response.data.is_saved });
    } catch (err) {
      if (!mounted.current) return;
      // Only the server can say the item is gone. A dropped connection used to say it too (S5),
      // and then the server's own "not found" was offered as something to try again.
      if (err instanceof ApiResponseError && err.status === 404) setListing(null);
      else if (!isQuiet) setError(describeApiError(err, t('detail.loadFailed')));
    } finally {
      if (mounted.current && !isQuiet) setIsLoading(false);
    }
  }

  if (listing) {
    return (
      <ItemPage
        listing={listing}
        reload={() => load(true)}
        acceptedOfferId={acceptedOfferId}
        acceptedOfferAmount={acceptedOfferId === null ? null : acceptedOfferAmount}
        revision={revision}
        onUncertain={onUncertain}
        onOrdered={onOrdered}
      />
    );
  }

  return (
    <Page>
      {isLoading ? <View className="flex-1 items-center justify-center"><LoadingSpinner /></View>
        : error ? <ErrorState subtitle={error} onRetry={() => void load()} testID="marketplace-detail-error" />
          : (
            <EmptyState
              icon="bag-handle-outline"
              title={safeId ? t('detail.notFound') : t('detail.invalid')}
              subtitle={safeId ? t('detail.notFoundHint') : t('detail.invalidHint')}
              actionLabel={t('actions.browse')}
              onAction={() => router.replace(MARKETPLACE)}
            />
          )}
    </Page>
  );
}

function Page({ onShare, children }: { onShare?: () => void; children: ReactNode }) {
  const { t } = useTranslation(['marketplace', 'common']);
  const theme = useTheme();
  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar
        title={t('detail.title')}
        backLabel={t('common:back')}
        fallbackHref={MARKETPLACE}
        rightAction={onShare ? { accessibilityLabel: t('detail.share'), icon: 'share-outline', onPress: onShare } : undefined}
      />
      {children}
    </SafeAreaView>
  );
}

function ItemPage({ listing, reload, acceptedOfferId, acceptedOfferAmount, revision, onUncertain, onOrdered }: {
  listing: MarketplaceListingDetail;
  reload: () => Promise<void>;
  acceptedOfferId: number | null;
  acceptedOfferAmount: number | null;
  revision: CheckoutOperation | null;
  onUncertain: () => void;
  onOrdered: () => void;
}) {
  const { t } = useTranslation(['marketplace', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const palette = useItemPalette();
  const { tenant } = useTenant();
  const { user } = useAuth();
  const { toggleSave, isSaving } = useMarketplaceSave();
  const messagingOn = useMessagingOn();
  const [openSheet, setOpenSheet] = useState<'offer' | 'collection' | 'report' | null>(null);

  const isOwner = Boolean(listing.is_own || (user?.id && listing.user?.id === user.id));
  const isOfferCheckout = acceptedOfferAmount !== null;
  const isFree = !isOfferCheckout && listing.price_type === 'free';
  // Never for sale: the API answers 422 to an order or an offer on it, so the owner is asked instead.
  const isLend = !isOfferCheckout && listing.price_type === 'lend';
  const isAvailable = listing.status === 'active' && listing.is_available !== false;
  const checkout = useItemCheckout({
    listing, isOwner, acceptedOfferId, acceptedOfferAmount, revision, onUncertain, onOrdered, onRefused: () => void reload(),
  });
  const messageSeller = useMessageSeller({ ...listing, is_own: isOwner });
  // Deleting is offered only in the owner's list, so the item is always still here to read again.
  const ownActions = useOwnItemActions(() => void reload());

  const name = listing.user?.name?.trim() || t('common.seller');
  const price = isOfferCheckout
    ? formatMarketplaceCurrency(acceptedOfferAmount, listing.price_currency || tenant?.currency)
    : marketplacePriceLabel(listing, t, tenant?.currency);
  const priceColour = isFree ? theme.success : theme.text;
  const canOffer = !isOwner && isAvailable && !isOfferCheckout && isForSale(listing.price_type);

  // One thing to do, and a message beside it. Everything else is in the page.
  const message: ItemBarAction | null = messageSeller ? {
    label: isLend ? t('borrow.askToBorrow') : isFree ? t('orders.message') : t('seller.message'),
    icon: 'chatbubble-outline',
    onPress: messageSeller,
    testID: isLend ? 'marketplace-ask-to-borrow' : 'marketplace-message-seller',
  } : null;
  const offer: ItemBarAction = {
    label: t('detail.makeOffer'), icon: 'hand-left-outline', onPress: () => setOpenSheet('offer'), testID: 'marketplace-make-offer',
  };
  const isOfferMain = canOffer && !checkout.canBuy && (listing.price_type === 'negotiable' || !message);
  const main: ItemBarAction | null = checkout.canBuy ? {
    label: isFree ? t('claim.action') : t('checkout.buyForAmount', { amount: checkout.totalLabel }),
    icon: isFree ? 'gift-outline' : 'card-outline',
    onPress: checkout.start,
    isBusy: checkout.isBusy,
    testID: 'marketplace-buy-now',
  } : isOfferMain ? offer : null;

  const photos = (listing.images?.length ? listing.images : listing.image ? [listing.image] : []).flatMap((image) => {
    const uri = resolveImageUrl(image.url ?? image.thumbnail_url);
    // The seller's own words for screen reader users (AWID report, Oct 2026).
    return uri ? [{ uri, alt: image.alt_text?.trim() || undefined }] : [];
  });
  const videoUrl = resolveImageUrl(listing.video_url);
  const templateEntries = getListingTemplateEntries(listing.template_data);
  const facts = [
    listing.condition ? t(`condition.${listing.condition}`) : null,
    isForSale(listing.price_type) && listing.quantity > 1 ? t('detail.quantity', { count: listing.quantity }) : null,
    listing.location?.trim() || null,
    DELIVERY_METHODS.includes(listing.delivery_method) ? t(`delivery_method.${listing.delivery_method}`) : null,
    listing.created_at ? t('detail.posted', { date: formatRelativeTime(listing.created_at) }) : null,
    isOwner ? t('detail.views', { count: listing.views_count }) : null,
  ].filter((fact): fact is string => Boolean(fact));

  async function share() {
    // Slug-prefixed so the link resolves to this community on the shared host.
    const url = buildWebUrl(tenant?.slug, `/marketplace/${listing.id}`);
    try {
      await Share.share({ title: listing.title, message: `${listing.title}\n\n${url}`, url });
    } catch {
      // Share dismissed.
    }
  }

  return (
    <Page onShare={() => void share()}>
      {/* The address and coupon boxes stay above the keyboard. */}
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView
          style={{ flex: 1, backgroundColor: theme.bg }}
          contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingBottom: 24 }}
          keyboardShouldPersistTaps="handled"
        >
          <HeroCard className="mb-3 overflow-hidden rounded-panel p-0">
            <HeroCard.Body className="gap-4 p-4">
              {photos.length > 0 ? <ImageCarousel images={photos} /> : null}
              {videoUrl ? (
                <Surface variant="secondary" className="aspect-video overflow-hidden rounded-panel-inner bg-black p-0">
                  <NativeVideo accessibilityLabel={t('detail.video')} source={{ uri: videoUrl }} style={{ width: '100%', height: '100%' }} />
                </Surface>
              ) : null}
              {photos.length === 0 && !videoUrl ? (
                // The item's own colour, the same as its card and on the website.
                <ItemCover
                  colour={colourForSeed(appSeed.marketplaceItem(listing.id), palette)}
                  icon="bag-handle-outline"
                  size="lg"
                  style={{ width: '100%', height: 160 }}
                  testID="marketplace-detail-cover"
                />
              ) : null}

              <View className="gap-2">
                <View className="flex-row items-start gap-3">
                  <Text accessibilityRole="header" className="min-w-0 flex-1 text-2xl font-bold leading-8" style={{ color: theme.text }} android_hyphenationFrequency="normal">
                    {listing.title}
                  </Text>
                  {isOwner ? null : (
                    <HeroButton
                      isIconOnly
                      variant="secondary"
                      isDisabled={isSaving(listing.id)}
                      onPress={() => void toggleSave(listing, acceptedOfferId)}
                      accessibilityLabel={listing.is_saved ? t('detail.unsave') : t('detail.save')}
                      accessibilityState={{ selected: listing.is_saved, busy: isSaving(listing.id), disabled: isSaving(listing.id) }}
                      testID="marketplace-save"
                    >
                      <Ionicons name={listing.is_saved ? 'bookmark' : 'bookmark-outline'} size={20} color={primary} />
                    </HeroButton>
                  )}
                </View>
                <View className="flex-row items-center gap-1.5">
                  <Ionicons name={priceChipIcon(isOfferCheckout ? 'fixed' : listing.price_type)} size={18} color={priceColour} />
                  <Text className="min-w-0 flex-1 text-lg font-bold" style={{ color: priceColour }} testID="marketplace-detail-price">{price}</Text>
                </View>
                {listing.tagline ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{listing.tagline}</Text> : null}
                <View className="flex-row flex-wrap items-center gap-2">
                  {listing.category ? (
                    <HeroButton
                      size="sm"
                      variant="secondary"
                      style={{ minHeight: 44 }}
                      accessibilityRole="link"
                      accessibilityLabel={listing.category.name}
                      onPress={() => router.push({
                        pathname: '/(modals)/marketplace-category',
                        params: { id: String(listing.category?.id), name: listing.category?.name },
                      } as unknown as Href)}
                      testID="marketplace-detail-category"
                    >
                      <Ionicons name="pricetags-outline" size={15} color={primary} />
                      <HeroButton.Label>{listing.category.name}</HeroButton.Label>
                    </HeroButton>
                  ) : null}
                </View>
                {facts.length > 0 ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{facts.join(' · ')}</Text> : null}
              </View>
            </HeroCard.Body>
          </HeroCard>

          {isOwner ? (
            <Section title={t('owner.title')}>
              <OwnItemTools item={listing} actions={ownActions} />
            </Section>
          ) : !isAvailable && !checkout.canBuy && !isOfferCheckout ? (
            <Note icon="information-circle-outline" text={t('card.gone')} />
          ) : null}

          <Section title={t('detail.description')}>
            <Text className="text-base leading-6" style={{ color: theme.text }}>{listing.description}</Text>
            <ContentTranslation contentType="marketplace_listing" contentId={listing.id} fields={{ title: listing.title, body: listing.description }} />
            {templateEntries.length > 0 ? (
              <View className="gap-2 border-t pt-3" style={{ borderColor: theme.border }}>
                <Text className="text-sm font-bold" style={{ color: theme.text }}>{t('detail.additionalDetails')}</Text>
                {templateEntries.map((entry) => (
                  <View key={entry.key} className="gap-0.5">
                    <Text className="text-xs" style={{ color: theme.textSecondary }}>{t('detail.templateFieldLabel', { field: entry.label })}</Text>
                    <Text className="text-sm font-semibold" style={{ color: theme.text }}>{entry.value}</Text>
                  </View>
                ))}
              </View>
            ) : null}
          </Section>

          {isLend ? (
            <Section title={t('borrow.termsTitle')} testID="marketplace-loan-terms">
              <Text className="text-sm leading-6" style={{ color: theme.textSecondary }}>
                {listing.loan_terms?.trim() ? listing.loan_terms : t('borrow.termsMissing')}
              </Text>
              {isOwner || !messagingOn ? null : <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('borrow.howItWorks')}</Text>}
            </Section>
          ) : null}

          {checkout.canBuy ? <CheckoutCard checkout={checkout} isFree={isFree} sellerName={name} /> : null}

          {isOwner || !(isAvailable || isOfferCheckout) ? null
            : !messagingOn ? <Note icon="chatbubble-ellipses-outline" text={t('messaging.inPerson')} />
              // A priced item that cannot be paid for here: say how it is done instead.
              : !checkout.canBuy && (isOfferCheckout || isForSale(listing.price_type)) ? <Note icon="cash-outline" text={t('detail.arrangePayment')} /> : null}

          {canOffer && !isOfferMain ? (
            <HeroButton variant="secondary" className="mb-3" onPress={offer.onPress} testID={offer.testID}>
              <Ionicons name={offer.icon} size={17} color={primary} />
              <HeroButton.Label>{offer.label}</HeroButton.Label>
            </HeroButton>
          ) : null}

          {!isOwner && listing.user?.id ? (
            <HeroCard className="mb-3 overflow-hidden rounded-panel p-0">
              <NativePressable
                className="w-full"
                feedback="highlight"
                onPress={() => router.push({ pathname: '/(modals)/marketplace-seller', params: { id: String(listing.user?.id) } } as unknown as Href)}
                accessibilityLabel={[t(whoLabel(listing.price_type)), name, listing.user.is_verified ? t('detail.verifiedSeller') : null].filter(Boolean).join('. ')}
                accessibilityHint={t('detail.seeProfile')}
                testID="marketplace-detail-person"
              >
                <View className="flex-row items-center gap-3 p-4">
                  <Avatar uri={listing.user.avatar_url} name={name} size={44} />
                  <View className="min-w-0 flex-1">
                    <Text className="text-xs" style={{ color: theme.textSecondary }}>{t(whoLabel(listing.price_type))}</Text>
                    <Text className="text-base font-semibold" style={{ color: theme.text }}>{name}</Text>
                  </View>
                  {listing.user.is_verified ? <Ionicons name="shield-checkmark-outline" size={20} color={theme.success} /> : null}
                  <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
                </View>
              </NativePressable>
            </HeroCard>
          ) : null}

          {isOwner ? null : <MoreFromSeller listing={listing} name={name} />}

          {isOwner ? null : (
            <View className="gap-2">
              <HeroButton variant="secondary" onPress={() => setOpenSheet('collection')} testID="marketplace-add-to-collection">
                <Ionicons name="folder-open-outline" size={17} color={primary} />
                <HeroButton.Label>{t('detail.addToCollection')}</HeroButton.Label>
              </HeroButton>
              <HeroButton variant="ghost" onPress={() => setOpenSheet('report')} testID="marketplace-report">
                <Ionicons name="flag-outline" size={16} color={theme.textSecondary} />
                <HeroButton.Label style={{ color: theme.textSecondary }}>{t('detail.reportListing')}</HeroButton.Label>
              </HeroButton>
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>

      {isOwner ? null : <ItemActionBar main={main ?? message} second={main ? message : null} />}

      <OfferSheet
        listing={listing}
        visible={openSheet === 'offer'}
        onClose={() => setOpenSheet(null)}
        askingPrice={Number(listing.price ?? 0) > 0 ? price : null}
        currency={listing.price_currency || tenant?.currency || ''}
      />
      <CollectionSheet listing={listing} visible={openSheet === 'collection'} onClose={() => setOpenSheet(null)} />
      <ReportSheet listing={listing} visible={openSheet === 'report'} onClose={() => setOpenSheet(null)} />
      {/* The purchase or claim question (D/F-2), and the owner's own questions. */}
      {checkout.confirmDialog}
      {ownActions.confirmDialog}
    </Page>
  );
}

/** "Seller" is for sales: somebody who gives or lends a thing is not selling it. */
function whoLabel(priceType: string): string {
  if (priceType === 'free') return 'detail.giver';
  return priceType === 'lend' ? 'detail.owner' : 'detail.seller';
}

function Section({ title, children, testID }: { title: string; children: ReactNode; testID?: string }) {
  const theme = useTheme();
  return (
    <HeroCard className="mb-3 rounded-panel p-0" testID={testID}>
      <HeroCard.Body className="gap-3 p-4">
        <Text accessibilityRole="header" className="text-base font-bold" style={{ color: theme.text }}>{title}</Text>
        {children}
      </HeroCard.Body>
    </HeroCard>
  );
}

function Note({ icon, text }: { icon: ComponentProps<typeof Ionicons>['name']; text: string }) {
  const theme = useTheme();
  const primary = usePrimaryColor();
  return (
    <HeroCard variant="secondary" className="mb-3 rounded-panel p-0">
      <HeroCard.Body className="flex-row items-start gap-3 p-4">
        <Ionicons name={icon} size={18} color={primary} />
        <Text className="min-w-0 flex-1 text-sm leading-5" style={{ color: theme.text }}>{text}</Text>
      </HeroCard.Body>
    </HeroCard>
  );
}

function MoreFromSeller({ listing, name }: { listing: MarketplaceListingDetail; name: string }) {
  const { t } = useTranslation('marketplace');
  const primary = usePrimaryColor();
  const [items, setItems] = useState<MarketplaceListingItem[]>([]);
  const sellerId = listing.user?.id;

  useEffect(() => {
    if (!sellerId) return undefined;
    let current = true;
    getMarketplaceSellerListings(sellerId, null, 4)
      .then((response) => { if (current) setItems(response.data.filter((item) => item.id !== listing.id).slice(0, 3)); })
      // An extra at the end of the page: without it, the item still says everything.
      .catch(() => { if (current) setItems([]); });
    return () => { current = false; };
  }, [listing.id, sellerId]);

  if (items.length === 0) return null;
  return (
    <Section title={t('detail.moreFromSeller', { name })}>
      {items.map((item) => (
        <HeroButton
          key={item.id}
          className="justify-start"
          variant="secondary"
          onPress={() => router.push({ pathname: '/(modals)/marketplace-detail', params: { id: String(item.id) } } as unknown as Href)}
        >
          <Ionicons name="bag-handle-outline" size={16} color={primary} />
          <HeroButton.Label className="min-w-0 shrink">{item.title}</HeroButton.Label>
        </HeroButton>
      ))}
    </Section>
  );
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

export default withRouteGate(MarketplaceDetailRoute, 'marketplace-detail');
