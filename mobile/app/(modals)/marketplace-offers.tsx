// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, type Href, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import { LoadMoreRow } from '@/components/groups/panels/shared';
import ModeTabs from '@/components/marketplace/ModeTabs';
import OfferCard, { isPaidInPerson, type OfferAction, type OfferMode } from '@/components/marketplace/orders/OfferCard';
import { useReturnToList } from '@/components/marketplace/orders/useReturnToList';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { useConfirm } from '@/components/ui/useConfirm';
import { withRouteGate } from '@/components/withRouteGate';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  acceptMarketplaceCounterOffer,
  acceptMarketplaceOffer,
  counterMarketplaceOffer,
  declineMarketplaceOffer,
  getMarketplaceOffers,
  marketplaceHasMore,
  marketplaceNextCursor,
  withdrawMarketplaceOffer,
  type MarketplaceOffer,
} from '@/lib/api/marketplace';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { markMarketplaceStale } from '@/lib/marketplace/marketplaceChanges';
import { useMarketplaceSettings } from '@/lib/marketplace/useMarketplaceSettings';

const ACTIONS: Record<OfferAction, { run: (id: number) => Promise<unknown>; status: MarketplaceOffer['status'] }> = {
  accept: { run: (id) => acceptMarketplaceOffer(id), status: 'accepted' },
  acceptCounter: { run: (id) => acceptMarketplaceCounterOffer(id), status: 'accepted' },
  decline: { run: (id) => declineMarketplaceOffer(id), status: 'declined' },
  withdraw: { run: (id) => withdrawMarketplaceOffer(id), status: 'withdrawn' },
};

const first = (value?: string | string[]) => Array.isArray(value) ? value[0] : value;

/** Notices say `?mode=received` to the seller and `?tab=sent` to the buyer. */
function useOfferMode(): OfferMode {
  const params = useLocalSearchParams<{ mode?: string | string[]; tab?: string | string[] }>();
  return (first(params.mode) ?? first(params.tab)) === 'received' ? 'received' : 'sent';
}

function MarketplaceOffersScreen({ initialMode }: { initialMode: OfferMode }) {
  const { t } = useTranslation(['marketplace', 'common', 'auth']);
  const { tenant } = useTenant();
  const { user, isAuthenticated, isLoading: isAuthLoading } = useAuth();
  const primary = usePrimaryColor();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const marketplace = useMarketplaceSettings();
  const [mode, setMode] = useState<OfferMode>(initialMode);
  // The offer that is being changed (audit 2026-09-07, D/F-8).
  const [busyOfferId, setBusyOfferId] = useState<number | null>(null);
  const isBusyRef = useRef(false);
  const isMountedRef = useRef(true);
  const offers = usePaginatedApi<MarketplaceOffer, Awaited<ReturnType<typeof getMarketplaceOffers>>>(
    (cursor) => getMarketplaceOffers(mode, cursor),
    (response) => ({
      items: response.data,
      cursor: marketplaceNextCursor(response),
      hasMore: marketplaceHasMore(response),
    }),
    [mode, tenant?.id, tenant?.slug, user?.id],
    { enabled: !isAuthLoading && isAuthenticated },
  );
  const refresh = useReturnToList(offers.hasLoadedMore, offers.refresh);

  useEffect(() => {
    isMountedRef.current = true;
    return () => { isMountedRef.current = false; };
  }, []);

  /** Changes one offer, once. A lost answer is looked up before anything is called a failure. */
  async function change(
    offer: MarketplaceOffer,
    run: () => Promise<unknown>,
    happened: (current: MarketplaceOffer) => boolean,
    success: string,
    failure: string,
  ): Promise<boolean> {
    if (isBusyRef.current) return false;
    isBusyRef.current = true;
    setBusyOfferId(offer.id);
    try {
      try {
        await run();
      } catch (error) {
        const isLost = isMountedRef.current && error instanceof ApiResponseError && error.status === 0;
        const current = isLost
          ? await getMarketplaceOffers(mode).then(({ data }) => data.find(({ id }) => id === offer.id), () => undefined)
          : undefined;
        if (!current || !happened(current)) {
          if (isMountedRef.current) {
            showToast({ title: t('common:errors.alertTitle'), description: describeApiError(error, failure), variant: 'danger' });
          }
          return false;
        }
      }
      markMarketplaceStale();
      if (!isMountedRef.current) return false;
      showToast({ title: success, variant: 'success' });
      refresh();
      return true;
    } finally {
      isBusyRef.current = false;
      if (isMountedRef.current) setBusyOfferId(null);
    }
  }

  /** Each of these changes what somebody else can do: accepting reserves the item for one buyer. */
  function requestAction(action: OfferAction, offer: MarketplaceOffer) {
    if (isBusyRef.current) return;
    const { run, status } = ACTIONS[action];
    confirm({
      title: t(`offers.confirm.${action}Title`),
      // Accepting asks for a payment only where one can be made.
      message: t(`offers.confirm.${action}Message${status === 'accepted' && isPaidInPerson(offer, marketplace) ? 'InPerson' : ''}`),
      confirmLabel: t(`offers.${action}`),
      cancelLabel: t('common:buttons.cancel'),
      variant: status === 'accepted' ? 'primary' : 'danger',
      confirmTestID: `marketplace-offer-confirm-${action}`,
      onConfirm: () => void change(
        offer,
        () => run(offer.id),
        (current) => current.status === status,
        t(`offers.done.${action}`),
        t('offers.actionFailed'),
      ),
    });
  }

  function counter(offer: MarketplaceOffer, amount: number, message: string | null) {
    return change(
      offer,
      () => counterMarketplaceOffer(offer.id, { amount, message }),
      (current) => current.status === 'countered'
        && Number(current.counter_amount) === amount
        && (current.counter_message ?? null) === message,
      t('offers.done.counter'),
      t('offers.counterFailed'),
    );
  }

  const topBar = <AppTopBar title={t('offers.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace' as Href} />;

  if (isAuthLoading || !isAuthenticated) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        {topBar}
        {isAuthLoading ? <View className="py-16"><LoadingSpinner /></View> : (
          <EmptyState
            icon="hand-left-outline"
            title={t('offers.signInTitle')}
            subtitle={t('offers.signInHint')}
            actionLabel={t('auth:login.submit')}
            onAction={() => router.push('/(auth)/login' as Href)}
          />
        )}
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      {topBar}
      <FlatList
        // iOS only: without it the keyboard covers the fields below. Android is already
        // covered by the manifest's windowSoftInputMode="adjustResize". Audit 2026-09-09.
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        data={offers.items}
        keyExtractor={(item) => String(item.id)}
        refreshControl={<RefreshControl refreshing={offers.isLoading && offers.items.length > 0} onRefresh={refresh} tintColor={primary} colors={[primary]} />}
        contentContainerStyle={{ gap: 12, paddingHorizontal: 16, paddingBottom: 132 }}
        ListHeaderComponent={
          <View className="gap-3">
            <ModeTabs
              options={[{ value: 'received', label: t('offers.received') }, { value: 'sent', label: t('offers.sentTab') }]}
              selected={mode}
              onSelect={setMode}
            />
            <RefreshFailedNotice error={offers.items.length > 0 ? offers.error : null} onRetry={refresh} isRetrying={offers.isLoading} />
          </View>
        }
        renderItem={({ item }) => (
          <OfferCard offer={item} mode={mode} isBusy={busyOfferId !== null} onAction={requestAction} onCounter={counter} />
        )}
        ListEmptyComponent={
          offers.isLoading ? (
            <View className="py-16"><LoadingSpinner /></View>
          ) : offers.error ? (
            <ErrorState subtitle={offers.error} onRetry={refresh} testID="marketplace-offers-error" />
          ) : (
            <EmptyState
              icon={mode === 'sent' ? 'send-outline' : 'archive-outline'}
              title={t(mode === 'sent' ? 'offers.emptySent' : 'offers.emptyReceived')}
              subtitle={t(mode === 'sent' ? 'offers.emptySentHint' : 'offers.emptyReceivedHint')}
            />
          )
        }
        ListFooterComponent={
          <LoadMoreRow hasMore={offers.hasMore} isLoadingMore={offers.isLoadingMore} onPress={offers.loadMore} error={offers.items.length > 0 ? offers.error : null} testID="marketplace-offers-more" />
        }
        onEndReached={offers.loadMore}
        onEndReachedThreshold={0.35}
      />
      {confirmDialog}
    </SafeAreaView>
  );
}

function MarketplaceOffersRoute() {
  const mode = useOfferMode();
  const { user } = useAuth();
  const { tenant } = useTenant();
  return (
    <ModalErrorBoundary key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}:${mode}`}>
      <MarketplaceOffersScreen initialMode={mode} />
    </ModalErrorBoundary>
  );
}

export default withRouteGate(MarketplaceOffersRoute, 'marketplace-offers');
