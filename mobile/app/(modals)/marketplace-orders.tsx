// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { LoadMoreRow } from '@/components/groups/panels/shared';
import ModeTabs from '@/components/marketplace/ModeTabs';
import OrderCard, { orderHasRating } from '@/components/marketplace/orders/OrderCard';
import { CancelForm, DeliveryOffers, OrderFormSheet, ProblemForm, RateForm, ShipForm } from '@/components/marketplace/orders/OrderSheets';
import { isCollected, timeCreditsText, type OrderMode } from '@/components/marketplace/orders/orderWording';
import { useReturnToList } from '@/components/marketplace/orders/useReturnToList';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import { useAppToast } from '@/components/ui/AppToast';
import AppTopBar from '@/components/ui/AppTopBar';
import ChoiceChips, { toOptions } from '@/components/ui/ChoiceChips';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { useConfirm } from '@/components/ui/useConfirm';
import { withRouteGate } from '@/components/withRouteGate';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  acceptMarketplaceDeliveryOffer,
  cancelMarketplaceOrder,
  cancelMarketplaceDeliveryOffer,
  confirmMarketplaceDeliveryOffer,
  confirmMarketplaceOrderDelivery,
  confirmMarketplacePayment,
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
import { useApi } from '@/lib/hooks/useApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { markMarketplaceStale } from '@/lib/marketplace/marketplaceChanges';
import { presentMarketplacePayment } from '@/lib/payments/marketplacePayment';
import { openExternalUrl } from '@/lib/utils/openExternalUrl';

type OrderStatusTab = 'all' | 'active' | 'completed' | 'cancelled';
type SheetKind = 'ship' | 'cancel' | 'rate' | 'report' | 'delivery';

const ORDER_STATUS_FILTERS: Record<OrderStatusTab, string | null> = {
  all: null,
  active: 'pending_payment,paid,processing,shipped,disputed',
  completed: 'delivered,completed',
  cancelled: 'cancelled,refunded',
};

const RECEIVED = ['delivered', 'completed'];

const first = (value?: string | string[]) => Array.isArray(value) ? value[0] : value;

/** What a buyer can do about a helper, and the state it leads to. */
const DELIVERY_OFFER_ACTIONS = {
  accept: { title: 'orders.helper.acceptTitle', message: 'orders.helper.acceptMessage', label: 'orders.acceptDeliveryOffer', send: acceptMarketplaceDeliveryOffer, becomes: 'accepted', done: 'orders.done.deliveryAccepted' },
  confirm: { title: 'orders.helper.payTitle', message: 'orders.helper.payMessage', label: 'orders.confirmDeliveryOffer', send: confirmMarketplaceDeliveryOffer, becomes: 'completed', done: 'orders.done.deliveryConfirmed' },
  cancel: { title: 'orders.helper.cancelTitle', message: 'orders.helper.cancelMessage', label: 'orders.helper.cancelAction', send: cancelMarketplaceDeliveryOffer, becomes: 'cancelled', done: 'orders.done.deliveryCancelled' },
} as const;

function MarketplaceOrdersScreen() {
  const { t } = useTranslation(['marketplace', 'common', 'auth']);
  const primary = usePrimaryColor();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const { user, isAuthenticated, isLoading: isAuthLoading } = useAuth();
  const { tenant } = useTenant();
  const params = useLocalSearchParams<{ mode?: string | string[]; order_id?: string | string[] }>();
  const rawOrderId = first(params.order_id);
  const [mode, setMode] = useState<OrderMode>(first(params.mode) === 'sales' ? 'sales' : 'purchases');
  const [statusTab, setStatusTab] = useState<OrderStatusTab>('all');
  // The order a link asked for stays on top until the member looks at another list.
  const [pinnedId, setPinnedId] = useState(/^\d+$/.test(rawOrderId ?? '') ? Number(rawOrderId) : null);
  const [sheet, setSheet] = useState<{ kind: SheetKind; order: MarketplaceOrder } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const isMountedRef = useRef(true);
  const usedIdRef = useRef<number | null>(null);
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
  const pinned = useApi(
    () => getMarketplaceOrder(pinnedId ?? 0),
    [pinnedId],
    { enabled: canLoadOrders && pinnedId !== null },
  );

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  /** The order the member went away from: it may have been collected, paid or looked at meanwhile. */
  function reloadUsedOrder() {
    const id = usedIdRef.current;
    if (id === null) return;
    if (id === pinnedId) pinned.refresh();
    getMarketplaceOrder(id).then(
      ({ data }) => orders.mutateItems((rows) => rows.map((row) => (row.id === id ? data : row))),
      orders.refresh,
    );
  }

  // Back from the pickup scanner, a message, a bank app or the website's checkout (D/F-10).
  const refresh = useReturnToList(orders.hasLoadedMore, () => {
    orders.refresh();
    if (pinnedId !== null) pinned.refresh();
  }, reloadUsedOrder);

  const visibleOrders = useMemo(() => {
    if (pinnedId === null) return orders.items;
    const target = pinned.data?.data ?? orders.items.find((item) => item.id === pinnedId);
    return target ? [target, ...orders.items.filter((item) => item.id !== pinnedId)] : orders.items;
  }, [orders.items, pinnedId, pinned.data]);

  function open(kind: SheetKind, order: MarketplaceOrder) {
    setSheet({ kind, order });
  }

  function fail(error: unknown, fallback = t('orders.actionFailed')) {
    showToast({ title: t('common:errors.alertTitle'), description: describeApiError(error, fallback), variant: 'danger' });
  }

  function warn(description: string) {
    showToast({ title: t('common:errors.alertTitle'), description, variant: 'warning' });
  }

  /**
   * Does one thing to an order, once. When the answer is lost on the way back, `happened` looks
   * whether the server did it after all, so the member is not told that something failed that did not.
   */
  async function act(run: () => Promise<unknown>, happened: () => Promise<boolean>, success: string): Promise<boolean> {
    if (submittingRef.current) return false;
    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      try {
        await run();
      } catch (error) {
        const isLost = isMountedRef.current && error instanceof ApiResponseError && error.status === 0;
        const didHappen = isLost && await happened().catch(() => false);
        if (!didHappen) {
          if (isMountedRef.current) fail(error);
          return false;
        }
      }
      markMarketplaceStale();
      if (!isMountedRef.current) return false;
      showToast({ title: success, variant: 'success' });
      refresh();
      return true;
    } finally {
      submittingRef.current = false;
      if (isMountedRef.current) setIsSubmitting(false);
    }
  }

  const orderIs = (id: number, matches: (order: MarketplaceOrder) => boolean) => async () => matches((await getMarketplaceOrder(id)).data);

  async function submit(run: () => Promise<unknown>, happened: () => Promise<boolean>, success: string) {
    if (await act(run, happened, success)) setSheet(null);
  }

  /*
    🔴 This starts the 14-day dispute window, so it needs an explicit confirmation and an
    accurate explanation of the protection that remains (audit 2026-09-07, D/F-6).
  */
  function confirmDelivery(order: MarketplaceOrder) {
    const collected = isCollected(order);
    confirm({
      title: t(collected ? 'orders.collect.confirmTitle' : 'orders.confirmDeliveryTitle'),
      message: collected && order.given_away
        ? t('orders.collect.confirmMessage')
        : t('orders.confirmDeliveryMessage', { order: order.order_number }),
      confirmLabel: t(collected ? 'orders.collect.markCollected' : 'orders.confirmDeliveryAction'),
      cancelLabel: t('common:buttons.cancel'),
      confirmTestID: 'marketplace-confirm-delivery',
      onConfirm: () => void act(
        () => confirmMarketplaceOrderDelivery(order.id),
        orderIs(order.id, ({ status }) => RECEIVED.includes(status)),
        t(collected ? 'orders.collect.markedCollected' : 'orders.done.received'),
      ),
    });
  }

  /** The person who gives it hands it over; the other person is then asked to say they have it. */
  function markHandedOver(order: MarketplaceOrder) {
    confirm({
      title: t('orders.collect.handedTitle'),
      message: t('orders.collect.handedMessage'),
      confirmLabel: t('orders.collect.markCollected'),
      cancelLabel: t('common:buttons.cancel'),
      confirmTestID: 'marketplace-confirm-handed-over',
      onConfirm: () => void act(
        () => shipMarketplaceOrder(order.id, { tracking_number: null, tracking_url: null }),
        orderIs(order.id, ({ status }) => status === 'shipped' || RECEIVED.includes(status)),
        t('orders.collect.markedCollected'),
      ),
    });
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
          if (isMountedRef.current) refresh();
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
      refresh();
    } catch (err) {
      if (isMountedRef.current) fail(err, t('orders.paymentFailed'));
    } finally {
      submittingRef.current = false;
      if (isMountedRef.current) setIsSubmitting(false);
    }
  }

  function submitCancel(order: MarketplaceOrder, reason: string) {
    if (!reason) {
      warn(t('orders.cancelReasonRequired'));
      return;
    }
    void submit(
      () => cancelMarketplaceOrder(order.id, reason),
      orderIs(order.id, ({ status }) => status === 'cancelled'),
      t(order.given_away ? 'orders.collect.cancelled' : 'orders.done.cancelled'),
    );
  }

  function submitProblem(order: MarketplaceOrder, values: Parameters<typeof disputeMarketplaceOrder>[1]) {
    if (!values.description) {
      warn(t('orders.disputeDescriptionRequired'));
      return;
    }
    void submit(
      () => disputeMarketplaceOrder(order.id, values),
      orderIs(order.id, ({ status }) => status === 'disputed'),
      t('orders.done.reported'),
    );
  }

  /** Accepting agrees the price, confirming sends the credits at once, and cancelling is told to the helper: all ask first. */
  function updateDeliveryOffer(order: MarketplaceOrder, offer: MarketplaceDeliveryOffer, action: 'accept' | 'confirm' | 'cancel', onDone: () => void) {
    const { title, message, label, send, becomes, done } = DELIVERY_OFFER_ACTIONS[action];
    const named = {
      name: offer.deliverer?.name?.trim() || t('orders.deliveryUnknown'),
      credits: timeCreditsText(offer.time_credits, t),
    };
    confirm({
      title: t(title, named),
      message: t(message, named),
      confirmLabel: t(label),
      cancelLabel: t('common:buttons.cancel'),
      confirmTestID: `marketplace-helper-${action}`,
      onConfirm: async () => {
        const isDone = await act(
          () => send(order.id, offer.deliverer_id),
          async () => (await getMarketplaceDeliveryOffers(order.id)).data.some((candidate) => candidate.id === offer.id && candidate.status === becomes),
          t(done),
        );
        if (isDone) onDone();
      },
    });
  }

  const topBar = <AppTopBar title={t('orders.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace' as Href} />;

  if (isAuthLoading || !isAuthenticated) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        {topBar}
        {isAuthLoading ? <View className="py-16"><LoadingSpinner /></View> : (
          <EmptyState
            icon="receipt-outline"
            title={t('orders.signInTitle')}
            subtitle={t('orders.signInHint')}
            actionLabel={t('auth:login.submit')}
            onAction={() => router.push('/(auth)/login' as Href)}
          />
        )}
      </SafeAreaView>
    );
  }

  const sheetOrder = (kind: SheetKind) => sheet?.kind === kind ? sheet.order : null;
  const closeSheet = () => setSheet(null);

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      {topBar}
      <FlatList
        data={visibleOrders}
        keyExtractor={(item) => String(item.id)}
        refreshControl={<RefreshControl refreshing={orders.isLoading && orders.items.length > 0} onRefresh={refresh} tintColor={primary} colors={[primary]} />}
        contentContainerStyle={{ gap: 12, paddingHorizontal: 16, paddingBottom: 132 }}
        ListHeaderComponent={
          <View className="gap-3">
            <ModeTabs
              options={[{ value: 'purchases', label: t('orders.purchases') }, { value: 'sales', label: t('orders.sales') }]}
              selected={mode}
              onSelect={(value) => { setMode(value); setPinnedId(null); }}
            />
            <ChoiceChips
              options={toOptions(['all', 'active', 'completed', 'cancelled'] as OrderStatusTab[], (tab) => t(`orders.tabs.${tab}`))}
              selected={statusTab}
              onSelect={(value) => { if (value) { setStatusTab(value); setPinnedId(null); } }}
            />
            <RefreshFailedNotice error={visibleOrders.length > 0 ? orders.error : null} onRetry={refresh} isRetrying={orders.isLoading} />
            {pinned.error && !visibleOrders.some((item) => item.id === pinnedId) ? (
              <ErrorState title={t('orders.pinnedFailed')} subtitle={pinned.error} onRetry={pinned.refresh} isRetrying={pinned.isLoading} testID="marketplace-order-pinned-error" />
            ) : null}
          </View>
        }
        renderItem={({ item }) => (
          <OrderCard
            item={item}
            mode={mode}
            highlighted={item.id === pinnedId}
            isSubmitting={isSubmitting}
            onUse={() => { usedIdRef.current = item.id; }}
            onShip={() => open('ship', item)}
            onCollected={() => (mode === 'sales' ? markHandedOver(item) : confirmDelivery(item))}
            onConfirmDelivery={() => confirmDelivery(item)}
            onContinuePayment={() => void continuePayment(item)}
            onCancel={() => open('cancel', item)}
            onRate={() => open('rate', item)}
            onReport={() => open('report', item)}
            onDeliveryOffers={() => open('delivery', item)}
          />
        )}
        ListEmptyComponent={
          orders.isLoading ? (
            <View className="py-16"><LoadingSpinner /></View>
          ) : orders.error ? (
            <ErrorState subtitle={orders.error} onRetry={refresh} testID="marketplace-orders-error" />
          ) : (
            <EmptyState icon="receipt-outline" title={t(`orders.none.${mode}`)} subtitle={t(`orders.noneHint.${mode}`)} />
          )
        }
        ListFooterComponent={
          <LoadMoreRow hasMore={orders.hasMore} isLoadingMore={orders.isLoadingMore} onPress={orders.loadMore} error={orders.items.length > 0 ? orders.error : null} testID="marketplace-orders-more" />
        }
        onEndReached={orders.loadMore}
        onEndReachedThreshold={0.35}
      />

      <OrderFormSheet order={sheetOrder('ship')} title={t('orders.shipTitle')} onClose={closeSheet}>
        {(order) => (
          <ShipForm
            order={order}
            isSubmitting={isSubmitting}
            onSubmit={(values) => void submit(
              () => shipMarketplaceOrder(order.id, values),
              orderIs(order.id, (current) => current.status === 'shipped'
                && (current.tracking_number ?? null) === values.tracking_number
                && (current.tracking_url ?? null) === values.tracking_url),
              t('orders.done.shipped'),
            )}
          />
        )}
      </OrderFormSheet>
      <OrderFormSheet order={sheetOrder('cancel')} title={t(sheet?.order.given_away ? 'orders.collect.cancel' : 'orders.cancelTitle')} onClose={closeSheet}>
        {(order) => <CancelForm order={order} isSubmitting={isSubmitting} onSubmit={(reason) => submitCancel(order, reason)} />}
      </OrderFormSheet>
      <OrderFormSheet order={sheetOrder('rate')} title={t('orders.rateTitle')} onClose={closeSheet}>
        {(order) => (
          <RateForm
            isSubmitting={isSubmitting}
            onSubmit={(values) => void submit(
              () => rateMarketplaceOrder(order.id, values),
              orderIs(order.id, (current) => orderHasRating(current, 'buyer')),
              t('orders.done.rated'),
            )}
          />
        )}
      </OrderFormSheet>
      <OrderFormSheet order={sheetOrder('report')} title={t('orders.disputeTitle')} onClose={closeSheet}>
        {(order) => <ProblemForm isSubmitting={isSubmitting} onSubmit={(values) => submitProblem(order, values)} />}
      </OrderFormSheet>
      <OrderFormSheet order={sheetOrder('delivery')} title={t('orders.deliveryOffersTitle')} onClose={closeSheet}>
        {(order) => (
          <DeliveryOffers
            order={order}
            canManage={mode === 'purchases'}
            isSubmitting={isSubmitting}
            onAction={(offer, action, onDone) => updateDeliveryOffer(order, offer, action, onDone)}
          />
        )}
      </OrderFormSheet>
      {confirmDialog}
    </SafeAreaView>
  );
}

function MarketplaceOrdersRoute() {
  const params = useLocalSearchParams<{ mode?: string | string[]; order_id?: string | string[] }>();
  const { user } = useAuth();
  const { tenant } = useTenant();
  return (
    <ModalErrorBoundary key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}:${first(params.mode) ?? 'purchases'}:${first(params.order_id) ?? 'all'}`}>
      <MarketplaceOrdersScreen />
    </ModalErrorBoundary>
  );
}

export default withRouteGate(MarketplaceOrdersRoute, 'marketplace-orders');
