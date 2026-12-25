// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { FlatList, RefreshControl, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Ionicons } from '@/components/ui/Icon';
import { Card as HeroCard, CloseButton, Surface, Text } from 'heroui-native';
import { Chip } from '@/components/ui/StatusChip';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useTranslation } from 'react-i18next';

import AppTopBar from '@/components/ui/AppTopBar';
import ChoiceChips, { toOptions } from '@/components/ui/ChoiceChips';
import { useAppToast } from '@/components/ui/AppToast';
import { useConfirm } from '@/components/ui/useConfirm';
import Avatar from '@/components/ui/Avatar';
import BottomSheet from '@/components/ui/BottomSheet';
import EmptyState from '@/components/ui/EmptyState';
import Input from '@/components/ui/Input';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import {
  cancelMarketplaceOrder,
  acceptMarketplaceDeliveryOffer,
  confirmMarketplacePayment,
  confirmMarketplaceOrderDelivery,
  confirmMarketplaceDeliveryOffer,
  createMarketplacePaymentIntent,
  disputeMarketplaceOrder,
  getMarketplaceDeliveryOffers,
  getMarketplaceOrder,
  getMarketplaceOrders,
  marketplaceHasMore,
  marketplaceNextCursor,
  rateMarketplaceOrder,
  shipMarketplaceOrder,
  type MarketplaceDeliveryOffer,
  type MarketplaceOrder,
} from '@/lib/api/marketplace';
import { describeApiError } from '@/lib/api/describeApiError';
import { ApiResponseError } from '@/lib/api/client';
import { useAuth } from '@/lib/hooks/useAuth';
import { useApi } from '@/lib/hooks/useApi';
import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { presentMarketplacePayment } from '@/lib/payments/marketplacePayment';
import { withAlpha } from '@/lib/utils/color';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';
import { dateLocale } from '@/lib/utils/dateLocale';
import { formatMarketplaceCurrency } from '@/lib/utils/marketplaceCurrency';
import AccentIcon from '@/components/ui/AccentIcon';
import { withRouteGate } from '@/components/withRouteGate';
import { useOpenExternalUrl } from '@/components/ui/useOpenExternalUrl';
import { openExternalUrl } from '@/lib/utils/openExternalUrl';
import RemoteImage from '@/components/ui/RemoteImage';
import { responsiveActionStyle } from '@/lib/layout/responsiveActions';
import { useReadableColour } from '@/lib/theme/accentForeground';

type OrderMode = 'purchases' | 'sales';
type OrderStatusTab = 'all' | 'active' | 'completed' | 'cancelled';
type DisputeReason = 'not_received' | 'not_as_described' | 'damaged' | 'wrong_item' | 'other';
type OrderStatusTone = 'default' | 'success' | 'warning' | 'danger' | 'accent';
const DISPUTE_REASONS: DisputeReason[] = ['not_received', 'not_as_described', 'damaged', 'wrong_item', 'other'];
const ORDER_STATUSES = new Set(['pending', 'pending_payment', 'paid', 'processing', 'shipped', 'delivered', 'completed', 'cancelled', 'disputed', 'refunded']);
const DELIVERY_STATUSES = new Set(['pending', 'accepted', 'declined', 'completed', 'cancelled']);
const ORDER_STATUS_FILTERS: Record<OrderStatusTab, string | null> = {
  all: null,
  active: 'pending_payment,paid,processing,shipped',
  completed: 'delivered,completed',
  cancelled: 'cancelled,refunded',
};

function formatOrderTotal(value: number, currency: string): string {
  return formatMarketplaceCurrency(value, currency);
}

function translatedOrderStatus(status: string, t: (key: string) => string): string {
  return ORDER_STATUSES.has(status) ? t(`orders.status.${status}`) : t('orders.status.unknown');
}

function translatedDeliveryStatus(status: string, t: (key: string) => string): string {
  return DELIVERY_STATUSES.has(status) ? t(`orders.deliveryStatus.${status}`) : t('orders.deliveryStatus.unknown');
}

function orderStatusTone(status: string): OrderStatusTone {
  switch (status) {
    case 'pending_payment':
    case 'pending':
      return 'warning';
    case 'paid':
    case 'processing':
    case 'shipped':
      return 'accent';
    case 'delivered':
    case 'completed':
      return 'success';
    case 'disputed':
      return 'danger';
    default:
      return 'default';
  }
}

function orderStatusIcon(status: string): ComponentProps<typeof Ionicons>['name'] {
  switch (status) {
    case 'pending_payment':
      return 'card-outline';
    case 'paid':
    case 'processing':
      return 'cube-outline';
    case 'shipped':
      return 'car-outline';
    case 'delivered':
    case 'completed':
      return 'checkmark-circle-outline';
    case 'disputed':
      return 'alert-circle-outline';
    case 'cancelled':
    case 'refunded':
      return 'close-circle-outline';
    default:
      return 'information-circle-outline';
  }
}

function orderHasRating(item: MarketplaceOrder, role: 'buyer' | 'seller'): boolean {
  return item.ratings?.some((rating) => rating.rater_role === role) ?? false;
}

function MarketplaceOrdersModal() {
  return (
    <ModalErrorBoundary>
      <MarketplaceOrdersScreen />
    </ModalErrorBoundary>
  );
}

function MarketplaceOrdersScreen() {
  const readable = useReadableColour();
  const { t } = useTranslation(['marketplace', 'common', 'auth']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const { user, isAuthenticated, isLoading: isAuthLoading } = useAuth();
  const { tenant } = useTenant();
  const params = useLocalSearchParams<{ mode?: string | string[]; order_id?: string | string[] }>();
  const requestedMode = Array.isArray(params.mode) ? params.mode[0] : params.mode;
  const rawOrderId = Array.isArray(params.order_id) ? params.order_id[0] : params.order_id;
  const requestedOrderId = /^\d+$/.test(rawOrderId ?? '') ? Number(rawOrderId) : null;
  const initialMode: OrderMode = requestedMode === 'sales' ? 'sales' : 'purchases';
  const [mode, setMode] = useState<OrderMode>(initialMode);
  const [statusTab, setStatusTab] = useState<OrderStatusTab>('all');
  const [shipOrder, setShipOrder] = useState<MarketplaceOrder | null>(null);
  const [cancelOrder, setCancelOrder] = useState<MarketplaceOrder | null>(null);
  const [rateOrder, setRateOrder] = useState<MarketplaceOrder | null>(null);
  const [disputeOrder, setDisputeOrder] = useState<MarketplaceOrder | null>(null);
  const [deliveryOrder, setDeliveryOrder] = useState<MarketplaceOrder | null>(null);
  const [deliveryOffers, setDeliveryOffers] = useState<MarketplaceDeliveryOffer[]>([]);
  const [isLoadingDeliveryOffers, setIsLoadingDeliveryOffers] = useState(false);
  const [trackingNumber, setTrackingNumber] = useState('');
  const [trackingUrl, setTrackingUrl] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  const [rating, setRating] = useState(5);
  const [ratingComment, setRatingComment] = useState('');
  const [isAnonymousRating, setIsAnonymousRating] = useState(false);
  const [disputeReason, setDisputeReason] = useState<DisputeReason>('not_received');
  const [disputeDescription, setDisputeDescription] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const isMountedRef = useRef(true);
  const canLoadOrders = !isAuthLoading && isAuthenticated;
  const orders = usePaginatedApi<MarketplaceOrder, Awaited<ReturnType<typeof getMarketplaceOrders>>>(
    (cursor) => getMarketplaceOrders(mode, cursor, ORDER_STATUS_FILTERS[statusTab]),
    (response) => ({
      items: response.data,
      cursor: marketplaceNextCursor(response),
      hasMore: marketplaceHasMore(response),
    }),
    [mode, statusTab, tenant?.id, tenant?.slug, user?.id],
    { enabled: canLoadOrders },
  );
  const targetOrderState = useApi(
    () => getMarketplaceOrder(requestedOrderId ?? 0),
    [requestedOrderId],
    { enabled: canLoadOrders && requestedOrderId !== null },
  );

  useEffect(() => {
    setMode(requestedMode === 'sales' ? 'sales' : 'purchases');
  }, [requestedMode]);

  useEffect(() => () => {
    isMountedRef.current = false;
  }, []);

  async function recoverOrder(
    error: unknown,
    orderId: number,
    matches: (order: MarketplaceOrder) => boolean,
  ): Promise<boolean> {
    if (!isMountedRef.current || !(error instanceof ApiResponseError) || error.status !== 0) return false;
    try {
      const readback = await getMarketplaceOrder(orderId);
      return matches(readback.data);
    } catch {
      return false;
    }
  }

  const visibleOrders = useMemo(() => {
    if (requestedOrderId === null) return orders.items;
    const target = targetOrderState.data?.data;
    const complete = target && !orders.items.some((item) => item.id === target.id)
      ? [target, ...orders.items]
      : orders.items;
    return [...complete].sort((left, right) =>
      Number(right.id === requestedOrderId) - Number(left.id === requestedOrderId));
  }, [orders.items, requestedOrderId, targetOrderState.data]);

  function openShipModal(order: MarketplaceOrder) {
    setShipOrder(order);
    setTrackingNumber(order.tracking_number ?? '');
    setTrackingUrl(order.tracking_url ?? '');
  }

  function openCancelModal(order: MarketplaceOrder) {
    setCancelOrder(order);
    setCancelReason('');
  }

  function openRateModal(order: MarketplaceOrder) {
    setRateOrder(order);
    setRating(5);
    setRatingComment('');
    setIsAnonymousRating(false);
  }

  function openDisputeModal(order: MarketplaceOrder) {
    setDisputeOrder(order);
    setDisputeReason('not_received');
    setDisputeDescription('');
  }

  async function openDeliveryModal(order: MarketplaceOrder) {
    setDeliveryOrder(order);
    setDeliveryOffers([]);
    setIsLoadingDeliveryOffers(true);
    try {
      const response = await getMarketplaceDeliveryOffers(order.id);
      if (isMountedRef.current) setDeliveryOffers(response.data);
    } catch (err) {
      if (isMountedRef.current) showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('orders.deliveryOffersLoadFailed')), variant: 'danger' });
    } finally {
      if (isMountedRef.current) setIsLoadingDeliveryOffers(false);
    }
  }

  async function submitShipment() {
    if (!shipOrder || submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      await shipMarketplaceOrder(shipOrder.id, {
        tracking_number: trackingNumber.trim() || null,
        tracking_url: trackingUrl.trim() || null,
      });
      if (!isMountedRef.current) return;
      setShipOrder(null);
      orders.refresh();
    } catch (err) {
      const trackingNumberValue = trackingNumber.trim() || null;
      const trackingUrlValue = trackingUrl.trim() || null;
      const recovered = await recoverOrder(err, shipOrder.id, (order) => (
        order.status === 'shipped'
        && (order.tracking_number ?? null) === trackingNumberValue
        && (order.tracking_url ?? null) === trackingUrlValue
      ));
      if (isMountedRef.current) {
        if (recovered) {
          setShipOrder(null);
          orders.refresh();
        } else showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('orders.actionFailed')), variant: 'danger' });
      }
    } finally {
      submittingRef.current = false;
      if (isMountedRef.current) setIsSubmitting(false);
    }
  }

  /*
    🔴 This starts the 14-day dispute window, so it needs an explicit confirmation and an
    accurate explanation of the protection that remains (audit 2026-09-07, D/F-6).
  */
  function confirmDelivery(order: MarketplaceOrder) {
    confirm({
      title: t('orders.confirmDeliveryTitle'),
      message: t('orders.confirmDeliveryMessage', { order: order.order_number }),
      confirmLabel: t('orders.confirmDeliveryAction'),
      cancelLabel: t('common:buttons.cancel'),
      confirmTestID: 'marketplace-confirm-delivery',
      onConfirm: () => void runConfirmDelivery(order),
    });
  }

  async function runConfirmDelivery(order: MarketplaceOrder) {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      await confirmMarketplaceOrderDelivery(order.id);
      if (isMountedRef.current) orders.refresh();
    } catch (err) {
      const recovered = await recoverOrder(err, order.id, (current) => ['delivered', 'completed'].includes(current.status));
      if (isMountedRef.current) {
        if (recovered) orders.refresh();
        else showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('orders.actionFailed')), variant: 'danger' });
      }
    } finally {
      submittingRef.current = false;
      if (isMountedRef.current) setIsSubmitting(false);
    }
  }

  async function continuePayment(order: MarketplaceOrder) {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      let payment;
      try {
        payment = await createMarketplacePaymentIntent(order.id);
      } catch (error) {
        if (!(error instanceof ApiResponseError) || error.status !== 0 || !isMountedRef.current) throw error;
        // Laravel and Stripe bind this operation to tenant + order. A retry resumes
        // the existing provider intent when the first response was lost.
        payment = await createMarketplacePaymentIntent(order.id);
      }
      if (!isMountedRef.current) return;
      if (payment.data.checkout_url) {
        // F-445: the checkout URL goes through the app's one validating opener —
        // never straight to Linking.openURL, which would hand a javascript:,
        // data:, file: or content: URL to whatever app claims that scheme.
        // Throwing keeps the existing recovery: the catch below tells the member
        // the payment may already have been taken.
        if (await openExternalUrl(payment.data.checkout_url) !== 'opened') {
          throw new Error('checkout_url could not be opened');
        }
      } else if (payment.data.client_secret) {
        const paymentResult = await presentMarketplacePayment({
          clientSecret: payment.data.client_secret,
          merchantDisplayName: t('orders.paymentMerchantDisplayName'),
          tenantSlug: tenant?.slug,
        });
        if (!isMountedRef.current) return;
        if (paymentResult.status === 'completed' && payment.data.payment_intent_id) {
          // The card has been charged by now. A failure in OUR confirm call is not a failed
          // payment, and saying so invited a second one (audit 2026-09-07, D/F-3).
          try {
            await confirmMarketplacePayment(payment.data.payment_intent_id);
            if (isMountedRef.current) showToast({ title: t('orders.paymentCompleteTitle'), description: t('orders.paymentCompleteHint'), variant: 'success' });
          } catch {
            if (isMountedRef.current) showToast({ title: t('orders.paymentTakenTitle'), description: t('orders.paymentTakenHint', { order: order.order_number }), variant: 'warning' });
          }
          if (isMountedRef.current) orders.refresh();
          return;
        }
        if (paymentResult.status === 'canceled') {
          showToast({ title: t('orders.paymentCancelledTitle'), description: t('orders.paymentCancelledHint'), variant: 'default' });
          return;
        }
        if (paymentResult.status === 'failed') {
          showToast({ title: t('common:errors.alertTitle'), description: paymentResult.message || t('orders.paymentSheetFailed'), variant: 'danger' });
          return;
        }
        showToast({ title: t('orders.paymentStartedTitle'), description: t('orders.paymentClientSecretHint'), variant: 'default' });
      } else {
        showToast({ title: t('orders.paymentStartedTitle'), description: t('orders.paymentStartedHint'), variant: 'default' });
      }
      orders.refresh();
    } catch (err) {
      if (isMountedRef.current) showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('orders.paymentFailed')), variant: 'danger' });
    } finally {
      submittingRef.current = false;
      if (isMountedRef.current) setIsSubmitting(false);
    }
  }

  async function submitCancel() {
    if (!cancelOrder || !cancelReason.trim()) {
      showToast({ title: t('common:errors.alertTitle'), description: t('orders.cancelReasonRequired'), variant: 'warning' });
      return;
    }
    if (submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      await cancelMarketplaceOrder(cancelOrder.id, cancelReason.trim());
      if (!isMountedRef.current) return;
      setCancelOrder(null);
      setCancelReason('');
      orders.refresh();
    } catch (err) {
      const recovered = await recoverOrder(err, cancelOrder.id, (order) => order.status === 'cancelled');
      if (isMountedRef.current) {
        if (recovered) {
          setCancelOrder(null);
          setCancelReason('');
          orders.refresh();
        } else showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('orders.actionFailed')), variant: 'danger' });
      }
    } finally {
      submittingRef.current = false;
      if (isMountedRef.current) setIsSubmitting(false);
    }
  }

  async function submitRating() {
    if (!rateOrder || rating < 1) {
      showToast({ title: t('common:errors.alertTitle'), description: t('orders.ratingRequired'), variant: 'warning' });
      return;
    }
    if (submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      await rateMarketplaceOrder(rateOrder.id, {
        rating,
        comment: ratingComment.trim() || null,
        is_anonymous: isAnonymousRating,
      });
      if (!isMountedRef.current) return;
      setRateOrder(null);
      setRatingComment('');
      orders.refresh();
    } catch (err) {
      const role = mode === 'sales' ? 'seller' : 'buyer';
      const recovered = await recoverOrder(err, rateOrder.id, (order) => orderHasRating(order, role));
      if (isMountedRef.current) {
        if (recovered) {
          setRateOrder(null);
          setRatingComment('');
          orders.refresh();
        } else showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('orders.actionFailed')), variant: 'danger' });
      }
    } finally {
      submittingRef.current = false;
      if (isMountedRef.current) setIsSubmitting(false);
    }
  }

  async function submitDispute() {
    if (!disputeOrder || !disputeDescription.trim()) {
      showToast({ title: t('common:errors.alertTitle'), description: t('orders.disputeDescriptionRequired'), variant: 'warning' });
      return;
    }
    if (submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      await disputeMarketplaceOrder(disputeOrder.id, {
        reason: disputeReason,
        description: disputeDescription.trim(),
      });
      if (!isMountedRef.current) return;
      setDisputeOrder(null);
      setDisputeDescription('');
      orders.refresh();
    } catch (err) {
      const recovered = await recoverOrder(err, disputeOrder.id, (order) => order.status === 'disputed');
      if (isMountedRef.current) {
        if (recovered) {
          setDisputeOrder(null);
          setDisputeDescription('');
          orders.refresh();
        } else showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('orders.actionFailed')), variant: 'danger' });
      }
    } finally {
      submittingRef.current = false;
      if (isMountedRef.current) setIsSubmitting(false);
    }
  }

  async function updateDeliveryOffer(offer: MarketplaceDeliveryOffer, action: 'accept' | 'confirm') {
    if (!deliveryOrder || submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      if (action === 'accept') {
        await acceptMarketplaceDeliveryOffer(deliveryOrder.id, offer.deliverer_id);
      } else {
        await confirmMarketplaceDeliveryOffer(deliveryOrder.id, offer.deliverer_id);
      }
      const response = await getMarketplaceDeliveryOffers(deliveryOrder.id);
      if (!isMountedRef.current) return;
      setDeliveryOffers(response.data);
      orders.refresh();
    } catch (err) {
      let recoveredOffers: MarketplaceDeliveryOffer[] | null = null;
      if (isMountedRef.current && err instanceof ApiResponseError && err.status === 0) {
        try {
          const response = await getMarketplaceDeliveryOffers(deliveryOrder.id);
          const expectedStatus = action === 'accept' ? 'accepted' : 'completed';
          if (response.data.some((candidate) => candidate.deliverer_id === offer.deliverer_id && candidate.status === expectedStatus)) {
            recoveredOffers = response.data;
          }
        } catch {
          // Preserve the original transport error below when readback is unavailable.
        }
      }
      if (isMountedRef.current) {
        if (recoveredOffers) {
          setDeliveryOffers(recoveredOffers);
          orders.refresh();
        } else showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('orders.actionFailed')), variant: 'danger' });
      }
    } finally {
      submittingRef.current = false;
      if (isMountedRef.current) setIsSubmitting(false);
    }
  }

  if (isAuthLoading) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('orders.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace' as Href} />
        <View className="py-16">
          <LoadingSpinner />
        </View>
      </SafeAreaView>
    );
  }

  if (!isAuthenticated) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('orders.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace' as Href} />
        <EmptyState
          icon="receipt-outline"
          title={t('orders.signInTitle')}
          subtitle={t('orders.signInHint')}
          actionLabel={t('auth:login.submit')}
          onAction={() => router.push('/(auth)/login' as Href)}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar title={t('orders.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace' as Href} />
      <FlatList
        data={visibleOrders}
        keyExtractor={(item) => String(item.id)}
        // A payment hand-off (Stripe browser checkout, a bank app) returns here, and a
        // seller can act from the web, so this list went stale where it matters (D/F-10).
        refreshControl={<RefreshControl refreshing={orders.isLoading && orders.items.length > 0} onRefresh={orders.refresh} tintColor={primary} colors={[primary]} />}
        contentContainerStyle={{ gap: 12, paddingHorizontal: 16, paddingBottom: 132 }}
        ListHeaderComponent={
          <HeroCard className="overflow-hidden rounded-panel p-0" style={{ borderWidth: 1, borderColor: theme.border }}>
            <View className="h-1.5" style={{ backgroundColor: primary }} />
            <HeroCard.Body className="gap-3 p-4">
              <View className="flex-row items-start gap-3">
                <View
                  className="h-12 w-12 items-center justify-center rounded-3xl"
                  style={{ backgroundColor: withAlpha(primary, 0.14), borderWidth: 1, borderColor: withAlpha(primary, 0.2) }}
                >
                  <Ionicons name="receipt-outline" size={23} color={primary} />
                </View>
                <View className="min-w-0 flex-1">
                  <Text className="text-xs font-bold uppercase" style={{ color: theme.textSecondary }} numberOfLines={1}>{t('orders.eyebrow')}</Text>
                  <Text className="text-xl font-bold leading-7" style={{ color: theme.text }} numberOfLines={1}>{t('orders.title')}</Text>
                  <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={2}>{t('orders.subtitle')}</Text>
                </View>
              </View>
              <View className="flex-row gap-2">
                <HeroButton className="min-w-0 flex-1" variant={mode === 'purchases' ? 'primary' : 'secondary'} onPress={() => setMode('purchases')}>
                  <HeroButton.Label>{t('orders.purchases')}</HeroButton.Label>
                </HeroButton>
                <HeroButton className="min-w-0 flex-1" variant={mode === 'sales' ? 'primary' : 'secondary'} onPress={() => setMode('sales')}>
                  <HeroButton.Label>{t('orders.sales')}</HeroButton.Label>
                </HeroButton>
              </View>
              <ChoiceChips
                options={toOptions(['all', 'active', 'completed', 'cancelled'] as OrderStatusTab[], (tab) => t(`orders.tabs.${tab}`))}
                selected={statusTab}
                onSelect={(value) => { if (value) setStatusTab(value); }}
              />
            </HeroCard.Body>
          </HeroCard>
        }
        renderItem={({ item }) => (
          <OrderCard
            item={item}
            mode={mode}
            highlighted={item.id === requestedOrderId}
            isSubmitting={isSubmitting}
            onShip={() => openShipModal(item)}
            onConfirmDelivery={() => void confirmDelivery(item)}
            onContinuePayment={() => void continuePayment(item)}
            onCancel={() => openCancelModal(item)}
            onRate={() => openRateModal(item)}
            onDispute={() => openDisputeModal(item)}
            onDeliveryOffers={() => void openDeliveryModal(item)}
          />
        )}
        ListEmptyComponent={
          orders.isLoading ? (
            <View className="py-16"><LoadingSpinner /></View>
          ) : (
            <EmptyState icon="receipt-outline" title={orders.error ?? t('orders.empty')} subtitle={t('orders.emptyHint')} />
          )
        }
        ListFooterComponent={
          orders.isLoadingMore ? (
            <LoadingSpinner />
          ) : orders.hasMore ? (
            <HeroButton variant="secondary" onPress={orders.loadMore}>
              <HeroButton.Label>{t('loadMore')}</HeroButton.Label>
            </HeroButton>
          ) : null
        }
        onEndReached={orders.loadMore}
        onEndReachedThreshold={0.35}
      />

      <BottomSheet visible={Boolean(shipOrder)} onClose={() => setShipOrder(null)} snapPoints={['58%', '86%']} scrollable>
        <Surface variant="default" className="rounded-panel p-4">
            <View className="mb-4 flex-row items-center justify-between">
              <Text className="min-w-0 flex-1 pr-3 text-lg font-bold" style={{ color: theme.text }} numberOfLines={1}>{t('orders.shipTitle')}</Text>
              <CloseButton onPress={() => setShipOrder(null)} iconProps={{ size: 20, color: readable(primary) }} />
            </View>
            <View className="gap-3">
              <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('orders.shipHint')}</Text>
              <OrderInput label={t('orders.trackingNumber')} value={trackingNumber} onChangeText={setTrackingNumber} placeholder={t('orders.trackingNumberPlaceholder')} />
              <OrderInput label={t('orders.trackingUrl')} value={trackingUrl} onChangeText={setTrackingUrl} placeholder={t('orders.trackingUrlPlaceholder')} />
              <HeroButton variant="primary" isDisabled={isSubmitting} onPress={() => void submitShipment()}>
                <AccentIcon name="car-outline" size={17} />
                <HeroButton.Label>{t('orders.confirmShipped')}</HeroButton.Label>
              </HeroButton>
            </View>
        </Surface>
      </BottomSheet>

      <BottomSheet visible={Boolean(cancelOrder)} onClose={() => setCancelOrder(null)} snapPoints={['40%', '66%']} scrollable>
        <Surface variant="default" className="rounded-panel p-4">
            <View className="mb-4 flex-row items-center justify-between">
              <Text className="min-w-0 flex-1 pr-3 text-lg font-bold" style={{ color: theme.text }} numberOfLines={1}>{t('orders.cancelTitle')}</Text>
              <CloseButton onPress={() => setCancelOrder(null)} iconProps={{ size: 20, color: readable(primary) }} />
            </View>
            <View className="gap-3">
              <OrderInput label={t('orders.cancelReason')} value={cancelReason} onChangeText={setCancelReason} placeholder={t('orders.cancelReasonPlaceholder')} multiline />
              <HeroButton variant="danger" isDisabled={isSubmitting} onPress={() => void submitCancel()}>
                <Ionicons name="close-circle-outline" size={17} color="#fff" />
                <HeroButton.Label>{t('orders.confirmCancel')}</HeroButton.Label>
              </HeroButton>
            </View>
        </Surface>
      </BottomSheet>

      <BottomSheet visible={Boolean(rateOrder)} onClose={() => setRateOrder(null)} snapPoints={['58%', '86%']} scrollable>
        <Surface variant="default" className="rounded-panel p-4">
            <View className="mb-4 flex-row items-center justify-between">
              <Text className="min-w-0 flex-1 pr-3 text-lg font-bold" style={{ color: theme.text }} numberOfLines={1}>{t('orders.rateTitle')}</Text>
              <CloseButton onPress={() => setRateOrder(null)} iconProps={{ size: 20, color: readable(primary) }} />
            </View>
            <View className="gap-3">
              <View className="gap-2">
                <Text className="text-xs font-bold uppercase" style={{ color: theme.textSecondary }} numberOfLines={1}>{t('orders.rating')}</Text>
                <View className="flex-row gap-2">
                  {[1, 2, 3, 4, 5].map((value) => (
                    <HeroButton
                      key={value}
                      isIconOnly
                      size="sm"
                      variant={rating >= value ? 'primary' : 'secondary'}
                      onPress={() => setRating(value)}
                      accessibilityLabel={`${t('orders.rating')}: ${value}/5`}
                      style={rating >= value ? { backgroundColor: theme.warning } : undefined}
                    >
                      <Ionicons name={rating >= value ? 'star' : 'star-outline'} size={17} color={rating >= value ? '#111827' : primary} />
                    </HeroButton>
                  ))}
                </View>
              </View>
              <OrderInput label={t('orders.ratingComment')} value={ratingComment} onChangeText={setRatingComment} placeholder={t('orders.ratingCommentPlaceholder')} multiline />
              <HeroButton variant={isAnonymousRating ? 'primary' : 'secondary'} onPress={() => setIsAnonymousRating((value) => !value)}>
                {isAnonymousRating ? <AccentIcon name={isAnonymousRating ? 'eye-off-outline' : 'eye-outline'} size={17} /> : <Ionicons name={isAnonymousRating ? 'eye-off-outline' : 'eye-outline'} size={17} color={primary} />}
                <HeroButton.Label>{t('orders.anonymousRating')}</HeroButton.Label>
              </HeroButton>
              <HeroButton variant="primary" isDisabled={isSubmitting} onPress={() => void submitRating()}>
                <AccentIcon name="star-outline" size={17} />
                <HeroButton.Label>{t('orders.submitRating')}</HeroButton.Label>
              </HeroButton>
            </View>
        </Surface>
      </BottomSheet>

      <BottomSheet visible={Boolean(disputeOrder)} onClose={() => setDisputeOrder(null)} snapPoints={['70%', '92%']} scrollable>
        <Surface variant="default" className="rounded-panel p-4">
            <View className="mb-4 flex-row items-center justify-between">
              <Text className="min-w-0 flex-1 pr-3 text-lg font-bold" style={{ color: theme.text }} numberOfLines={1}>{t('orders.disputeTitle')}</Text>
              <CloseButton onPress={() => setDisputeOrder(null)} iconProps={{ size: 20, color: readable(primary) }} />
            </View>
            <View style={{ gap: 12 }}>
              <View className="gap-2">
                <Text className="text-xs font-bold uppercase" style={{ color: theme.textSecondary }} numberOfLines={1}>{t('orders.disputeReason')}</Text>
                <View className="flex-row flex-wrap gap-2">
                  {DISPUTE_REASONS.map((reason) => (
                    <HeroButton
                      key={reason}
                      className="min-w-[46%] flex-1"
                      size="sm"
                      variant={disputeReason === reason ? 'primary' : 'secondary'}
                      onPress={() => setDisputeReason(reason)}
                    >
                      <HeroButton.Label>{t(`orders.disputeReasons.${reason}`)}</HeroButton.Label>
                    </HeroButton>
                  ))}
                </View>
              </View>
              <OrderInput label={t('orders.disputeDescription')} value={disputeDescription} onChangeText={setDisputeDescription} placeholder={t('orders.disputeDescriptionPlaceholder')} multiline />
              <HeroButton variant="danger" isDisabled={isSubmitting} onPress={() => void submitDispute()}>
                <Ionicons name="alert-circle-outline" size={17} color="#fff" />
                <HeroButton.Label>{t('orders.submitDispute')}</HeroButton.Label>
              </HeroButton>
            </View>
        </Surface>
      </BottomSheet>

      <BottomSheet visible={Boolean(deliveryOrder)} onClose={() => setDeliveryOrder(null)} snapPoints={['70%', '92%']} scrollable>
        <Surface variant="default" className="rounded-panel p-4">
            <View className="mb-4 flex-row items-center justify-between">
              <View className="min-w-0 flex-1">
                <Text className="text-lg font-bold" style={{ color: theme.text }} numberOfLines={1}>{t('orders.deliveryOffersTitle')}</Text>
                <Text className="text-xs" style={{ color: theme.textSecondary }} numberOfLines={1}>{deliveryOrder ? t('orders.number', { number: deliveryOrder.order_number }) : ''}</Text>
              </View>
              <CloseButton onPress={() => setDeliveryOrder(null)} iconProps={{ size: 20, color: readable(primary) }} />
            </View>
            {isLoadingDeliveryOffers ? (
              <View className="py-10"><LoadingSpinner /></View>
            ) : deliveryOffers.length === 0 ? (
              <EmptyState icon="car-outline" title={t('orders.deliveryOffersEmpty')} subtitle={t('orders.deliveryOffersEmptyHint')} />
            ) : (
              <View style={{ gap: 12 }}>
                {deliveryOffers.map((offer) => (
                  <DeliveryOfferCard
                    key={offer.id}
                    offer={offer}
                    canManage={mode === 'purchases'}
                    isSubmitting={isSubmitting}
                    onAccept={() => void updateDeliveryOffer(offer, 'accept')}
                    onConfirm={() => void updateDeliveryOffer(offer, 'confirm')}
                  />
                ))}
              </View>
            )}
        </Surface>
      </BottomSheet>
      {confirmDialog}
    </SafeAreaView>
  );
}

function MarketplaceOrdersRoute() {
  const params = useLocalSearchParams<{ mode?: string | string[]; order_id?: string | string[] }>();
  const { user } = useAuth();
  const { tenant } = useTenant();
  const mode = Array.isArray(params.mode) ? params.mode[0] : params.mode;
  const orderId = Array.isArray(params.order_id) ? params.order_id[0] : params.order_id;
  return (
    <MarketplaceOrdersModal
      key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}:${mode ?? 'purchases'}:${orderId ?? 'all'}`}
    />
  );
}

function OrderCard({
  item,
  mode,
  highlighted,
  isSubmitting,
  onShip,
  onConfirmDelivery,
  onContinuePayment,
  onCancel,
  onRate,
  onDispute,
  onDeliveryOffers,
}: {
  item: MarketplaceOrder;
  mode: OrderMode;
  highlighted: boolean;
  isSubmitting: boolean;
  onShip: () => void;
  onConfirmDelivery: () => void;
  onContinuePayment: () => void;
  onCancel: () => void;
  onRate: () => void;
  onDispute: () => void;
  onDeliveryOffers: () => void;
}) {
  const readable = useReadableColour();
  const { t } = useTranslation('marketplace');
  const { tenant } = useTenant();
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const actionStyle = responsiveActionStyle(width, fontScale);
  const openExternal = useOpenExternalUrl();
  /**
   * 🔴 An order paid in time credits has a cash total of zero, so printing the cash total
   * showed the buyer "€0.00" for something they had just paid two credits for. Measured on
   * a device on 2026-08-22 (marketplace_orders 34 and 35, `time_credits_used` 2.00). Show
   * what was actually spent.
   */
  const timeCreditsUsed = Number(item.time_credits_used ?? 0);
  const cashTotal = Number(item.total_price ?? 0);
  const total = timeCreditsUsed > 0 && cashTotal <= 0
    ? t('orders.totalTimeCredits', { count: timeCreditsUsed })
    : formatOrderTotal(cashTotal, item.currency || tenant?.currency || '');
  const imageUrl = resolveImageUrl(item.listing?.image?.url);
  const counterparty = mode === 'purchases' ? item.seller : item.buyer;
  const counterpartyLabel = mode === 'purchases' ? t('orders.sellerLabel') : t('orders.buyerLabel');
  const orderDate = item.created_at ? new Date(item.created_at).toLocaleDateString(dateLocale()) : null;
  const statusTone = orderStatusTone(item.status);
  const statusColor = statusTone === 'success'
    ? theme.success
    : statusTone === 'warning'
      ? theme.warning
      : statusTone === 'danger'
        ? theme.error
        : statusTone === 'accent'
          ? primary
          : theme.textSecondary;
  const statusHintKey = ORDER_STATUSES.has(item.status)
    ? `orders.statusHint.${mode}.${item.status}`
    : 'orders.statusHint.unknown';
  const canManageCommunityDelivery = item.listing?.delivery_method === 'community_delivery'
    && ['paid', 'processing', 'shipped', 'delivered'].includes(item.status);
  const hasBuyerRating = orderHasRating(item, 'buyer');
  const hasCurrentUserRating = orderHasRating(item, mode === 'purchases' ? 'buyer' : 'seller');
  return (
    <HeroCard
      className="overflow-hidden rounded-panel p-0"
      style={{ borderWidth: highlighted ? 2 : 1, borderColor: highlighted ? primary : theme.border }}
      testID={`marketplace-order-card-${item.id}`}
    >
      <HeroCard.Body className="gap-3 p-3.5">
        <View className="flex-row gap-3">
          <View
            className="h-20 w-20 items-center justify-center overflow-hidden rounded-panel-inner"
            style={{ backgroundColor: withAlpha(primary, 0.12), borderWidth: 1, borderColor: withAlpha(primary, 0.16) }}
          >
            {imageUrl ? (
              <RemoteImage uri={imageUrl} className="h-full w-full" fallbackIcon="bag-handle-outline" />
            ) : (
              <Ionicons name="bag-handle-outline" size={28} color={primary} />
            )}
          </View>
          <View className="min-w-0 flex-1 gap-2">
            <View className="flex-row items-start justify-between gap-3">
              <View className="min-w-0 flex-1">
                <Text className="text-base font-bold" style={{ color: theme.text }} numberOfLines={2}>{item.listing?.title ?? item.order_number}</Text>
                <Text className="text-sm font-semibold" style={{ color: theme.textSecondary }} numberOfLines={1}>{total}</Text>
              </View>
              <Chip size="sm" variant="secondary" style={{ backgroundColor: withAlpha(statusColor, 0.14) }}>
                <Chip.Label style={{ color: readable(statusColor) }}>{translatedOrderStatus(item.status, t)}</Chip.Label>
              </Chip>
            </View>
            {counterparty ? (
              <View className="flex-row items-center gap-2">
                <Avatar uri={counterparty.avatar_url ?? null} name={counterparty.name} size={28} />
                <View className="min-w-0 flex-1">
                  <Text className="text-[11px] font-bold uppercase" style={{ color: theme.textMuted }}>{counterpartyLabel}</Text>
                  <Text className="text-xs font-semibold" style={{ color: theme.text }} numberOfLines={1}>{counterparty.name}</Text>
                </View>
              </View>
            ) : null}
          </View>
        </View>
        <View className="flex-row flex-wrap items-center gap-2">
          <Text className="text-xs" style={{ color: theme.textMuted }}>{t('orders.number', { number: item.order_number })}</Text>
          {orderDate ? <Text className="text-xs" style={{ color: theme.textMuted }}>{t('orders.date', { date: orderDate })}</Text> : null}
        </View>
        {item.quantity > 1 ? (
          <Text className="text-xs" style={{ color: theme.textSecondary }} numberOfLines={1}>{t('orders.quantity', { count: item.quantity })}</Text>
        ) : null}
        <Surface variant="secondary" className="flex-row items-start gap-3 rounded-panel-inner p-3" style={{ borderWidth: 1, borderColor: theme.border }}>
          <View className="h-9 w-9 items-center justify-center rounded-2xl" style={{ backgroundColor: withAlpha(statusColor, 0.14) }}>
            <Ionicons name={orderStatusIcon(item.status)} size={17} color={statusColor} />
          </View>
          <View className="min-w-0 flex-1 gap-1">
            <Text className="text-xs font-bold uppercase" style={{ color: readable(statusColor) }} numberOfLines={1}>
              {translatedOrderStatus(item.status, t)}
            </Text>
            <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={3}>
              {t(statusHintKey)}
            </Text>
          </View>
        </Surface>
        {item.tracking_number ? (
          <View className="flex-row flex-wrap items-center gap-2">
            <Text className="text-xs" style={{ color: theme.textSecondary }}>
              {t('orders.tracking', { number: item.tracking_number })}
            </Text>
            {item.tracking_url ? (
              <HeroButton size="sm" variant="secondary" onPress={() => void openExternal(item.tracking_url)}>
                <Ionicons name="open-outline" size={14} color={primary} />
                <HeroButton.Label>{t('orders.track')}</HeroButton.Label>
              </HeroButton>
            ) : null}
          </View>
        ) : null}
        {item.listing?.id ? (
          <HeroButton className="self-start" size="sm" variant="secondary" onPress={() => router.push({ pathname: '/(modals)/marketplace-detail', params: { id: String(item.listing?.id) } } as unknown as Href)}>
            <Ionicons name="open-outline" size={14} color={primary} />
            <HeroButton.Label>{t('actions.view')}</HeroButton.Label>
          </HeroButton>
        ) : null}
        <View className="flex-row flex-wrap gap-2">
          {mode === 'purchases' && item.status === 'paid' ? (
            <Chip className="flex-1" size="md" variant="secondary" style={actionStyle}>
              <Ionicons name="cube-outline" size={14} color={theme.textMuted} />
              <Chip.Label>{t('orders.waitingShipment')}</Chip.Label>

            </Chip>
          ) : null}
          {mode === 'purchases' && item.status === 'pending_payment' ? (
            <HeroButton testID="marketplace-order-action-continue-payment" className="flex-1" size="md" variant="primary" isDisabled={isSubmitting} onPress={onContinuePayment} style={actionStyle}>
              <AccentIcon name="card-outline" size={14} />
              <HeroButton.Label testID="marketplace-order-action-continue-payment-label" numberOfLines={2}>{t('orders.continuePayment')}</HeroButton.Label>
            </HeroButton>
          ) : null}
          {mode === 'sales' && item.status === 'paid' ? (
            <HeroButton className="flex-1" size="md" variant="primary" isDisabled={isSubmitting} onPress={onShip} style={actionStyle}>
              <AccentIcon name="car-outline" size={14} />
              <HeroButton.Label numberOfLines={2}>{t('orders.markShipped')}</HeroButton.Label>
            </HeroButton>
          ) : null}
          {mode === 'sales' && item.status === 'pending_payment' ? (
            <Chip className="flex-1" size="md" variant="secondary" style={actionStyle}>
              <Ionicons name="card-outline" size={14} color={theme.textMuted} />
              <Chip.Label>{t('orders.awaitingPayment')}</Chip.Label>

            </Chip>
          ) : null}
          {mode === 'sales' && item.status === 'shipped' ? (
            <Chip className="flex-1" size="md" variant="secondary" style={actionStyle}>
              <Ionicons name="time-outline" size={14} color={theme.textMuted} />
              <Chip.Label>{t('orders.awaitingConfirmation')}</Chip.Label>

            </Chip>
          ) : null}
          {mode === 'sales' && item.status === 'delivered' ? (
            <Chip className="flex-1" size="md" variant="secondary" style={actionStyle}>
              <Ionicons name="hourglass-outline" size={14} color={theme.textMuted} />
              <Chip.Label>{t('orders.awaitingCompletion')}</Chip.Label>

            </Chip>
          ) : null}
          {mode === 'sales' && item.status === 'completed' ? (
            hasBuyerRating ? (
              <Chip className="flex-1" size="md" variant="secondary" style={actionStyle}>
                <Ionicons name="star" size={14} color={theme.success} />
                <Chip.Label>{t('orders.buyerRated')}</Chip.Label>

              </Chip>
            ) : (
              <Chip className="flex-1" size="md" variant="secondary" style={actionStyle}>
                <Ionicons name="checkmark-circle-outline" size={14} color={theme.success} />
                <Chip.Label>{t('orders.saleCompleted')}</Chip.Label>

              </Chip>
            )
          ) : null}
          {mode === 'sales' && item.status === 'disputed' ? (
            <Chip className="flex-1" size="md" variant="soft" color="danger" style={actionStyle}>
              <Ionicons name="alert-circle-outline" size={14} color={theme.error} />
              <Chip.Label>{t('orders.disputeOpen')}</Chip.Label>

            </Chip>
          ) : null}
          {mode === 'purchases' && item.status === 'shipped' ? (
            <HeroButton className="flex-1" size="md" variant="primary" isDisabled={isSubmitting} onPress={onConfirmDelivery} style={[actionStyle, { backgroundColor: theme.success }]}>
              <AccentIcon name="checkmark-circle-outline" size={14} />
              <HeroButton.Label numberOfLines={2}>{t('orders.confirmDelivery')}</HeroButton.Label>
            </HeroButton>
          ) : null}
          {['pending_payment', 'paid'].includes(item.status) ? (
            <HeroButton className="flex-1" size="md" variant="danger" isDisabled={isSubmitting} onPress={onCancel} style={actionStyle}>
              <Ionicons name="close-circle-outline" size={14} color="#fff" />
              <HeroButton.Label numberOfLines={2}>{t('orders.cancel')}</HeroButton.Label>
            </HeroButton>
          ) : null}
          {mode === 'purchases' && ['delivered', 'completed'].includes(item.status) && !hasCurrentUserRating ? (
            <HeroButton className="flex-1" size="md" variant="secondary" isDisabled={isSubmitting} onPress={onRate} style={actionStyle}>
              <Ionicons name="star-outline" size={14} color={primary} />
              <HeroButton.Label numberOfLines={2}>{t('orders.rate')}</HeroButton.Label>
            </HeroButton>
          ) : null}
          {mode === 'purchases' && item.status === 'completed' && hasCurrentUserRating ? (
            <Chip className="flex-1" size="md" variant="secondary" style={actionStyle}>
              <Ionicons name="star" size={14} color={theme.success} />
              <Chip.Label>{t('orders.rated')}</Chip.Label>

            </Chip>
          ) : null}
          {mode === 'purchases' && ['paid', 'processing', 'shipped', 'delivered'].includes(item.status) ? (
            <HeroButton className="flex-1" size="md" variant="secondary" isDisabled={isSubmitting} onPress={onDispute} style={actionStyle}>
              <Ionicons name="alert-circle-outline" size={14} color={theme.error} />
              <HeroButton.Label numberOfLines={2}>{t('orders.dispute')}</HeroButton.Label>
            </HeroButton>
          ) : null}
          {canManageCommunityDelivery ? (
            <HeroButton className="flex-1" size="md" variant="secondary" isDisabled={isSubmitting} onPress={onDeliveryOffers} style={actionStyle}>
              <Ionicons name="people-outline" size={14} color={primary} />
              <HeroButton.Label numberOfLines={2}>{t('orders.deliveryOffers')}</HeroButton.Label>
            </HeroButton>
          ) : null}
        </View>
      </HeroCard.Body>
    </HeroCard>
  );
}

function DeliveryOfferCard({
  offer,
  canManage,
  isSubmitting,
  onAccept,
  onConfirm,
}: {
  offer: MarketplaceDeliveryOffer;
  canManage: boolean;
  isSubmitting: boolean;
  onAccept: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation('marketplace');
  const theme = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const actionStyle = responsiveActionStyle(width, fontScale);
  const delivererName = offer.deliverer?.name?.trim() || t('orders.deliveryUnknown');
  const avatarUri = offer.deliverer?.avatar_url ?? null;
  const isVerified = Boolean(offer.deliverer?.is_verified);
  return (
    <HeroCard className="rounded-panel p-0" style={{ borderWidth: 1, borderColor: theme.border }}>
      <HeroCard.Body className="gap-3 p-3.5">
        <View className="flex-row items-start gap-3">
          <Avatar uri={avatarUri} name={delivererName} size={40} />
          <View className="min-w-0 flex-1">
            <View className="flex-row flex-wrap items-center gap-2">
              <Text className="min-w-0 flex-1 text-base font-bold" style={{ color: theme.text }} numberOfLines={1}>{delivererName}</Text>
              {isVerified ? (
                <Chip size="sm" variant="secondary" style={{ backgroundColor: withAlpha(theme.success, 0.14) }}>
                  <Ionicons name="shield-checkmark-outline" size={12} color={theme.success} />
                  <Chip.Label style={{ color: theme.success }}>{t('orders.deliveryVerified')}</Chip.Label>
                </Chip>
              ) : null}
            </View>
            <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={2}>
              {t('orders.deliveryTimeCredits', { count: offer.time_credits })}
              {offer.estimated_minutes ? ` - ${t('orders.deliveryEstimate', { count: offer.estimated_minutes })}` : ''}
            </Text>
          </View>
          <Chip size="sm" variant="secondary"><Chip.Label>{translatedDeliveryStatus(offer.status, t)}</Chip.Label></Chip>
        </View>
        {offer.notes ? (
          <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={4}>{offer.notes}</Text>
        ) : null}
        <View className="flex-row flex-wrap gap-2">
          {canManage && offer.status === 'pending' ? (
            <HeroButton className="flex-1" size="md" variant="primary" isDisabled={isSubmitting} onPress={onAccept} style={actionStyle}>
              <AccentIcon name="checkmark-circle-outline" size={14} />
              <HeroButton.Label numberOfLines={2}>{t('orders.acceptDeliveryOffer')}</HeroButton.Label>
            </HeroButton>
          ) : null}
          {canManage && offer.status === 'accepted' ? (
            <HeroButton className="flex-1" size="md" variant="primary" isDisabled={isSubmitting} onPress={onConfirm} style={[actionStyle, { backgroundColor: theme.success }]}>
              <AccentIcon name="flag-outline" size={14} />
              <HeroButton.Label numberOfLines={2}>{t('orders.confirmDeliveryOffer')}</HeroButton.Label>
            </HeroButton>
          ) : null}
          {!canManage && ['pending', 'accepted'].includes(offer.status) ? (
            <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('orders.deliveryBuyerDecides')}</Text>
          ) : null}
        </View>
      </HeroCard.Body>
    </HeroCard>
  );
}

function OrderInput({
  label,
  value,
  onChangeText,
  placeholder,
  multiline = false,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  multiline?: boolean;
}) {
  const theme = useTheme();
  return (
    <View className="w-full gap-2">
      <Text className="text-xs font-bold uppercase" style={{ color: theme.textSecondary }} numberOfLines={1}>{label}</Text>
      <Input
        containerClassName="mb-0 w-full"
        inputClassName={`w-full ${multiline ? 'min-h-24' : 'min-h-12'} text-sm`}
        style={{ color: theme.text, textAlignVertical: multiline ? 'top' : 'center' }}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={theme.textMuted}
        multiline={multiline}
        accessibilityLabel={label}
      />
    </View>
  );
}

export default withRouteGate(MarketplaceOrdersRoute, 'marketplace-orders');
