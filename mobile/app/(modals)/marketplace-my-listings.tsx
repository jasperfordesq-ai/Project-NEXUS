// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useState } from 'react';
import { FlatList, RefreshControl, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, type Href, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import OwnItemTools from '@/components/marketplace/item/OwnItemTools';
import { useOwnItemActions } from '@/components/marketplace/item/useOwnItemActions';
import { openMarketplaceItem } from '@/components/marketplace/MarketplaceItemList';
import MarketplaceListingCard from '@/components/marketplace/MarketplaceListingCard';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import AppTopBar from '@/components/ui/AppTopBar';
import ChoiceChips, { toOptions } from '@/components/ui/ChoiceChips';
import Door from '@/components/ui/Door';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import ListMessage from '@/components/ui/ListMessage';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { withRouteGate } from '@/components/withRouteGate';
import {
  getMarketplaceDashboard,
  getMerchantOnboardingStatus,
  getMyMarketplaceListings,
  type MarketplaceDashboard,
  type MarketplaceListingItem,
  type MarketplaceModerationStatus,
} from '@/lib/api/marketplace';
import { useApi } from '@/lib/hooks/useApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useMarketplaceList } from '@/lib/marketplace/useMarketplaceList';
import { useRefreshOnReturn } from '@/lib/marketplace/useRefreshOnReturn';
import { storage } from '@/lib/storage';

type ItemTab = 'active' | 'pending' | 'rejected' | 'draft' | 'sold' | 'expired';

/** What each tab asks the server for, and which of its totals belongs to it. */
const TABS: Record<ItemTab, {
  status: string;
  moderation?: MarketplaceModerationStatus;
  count: (totals: MarketplaceDashboard) => number;
}> = {
  // An accepted offer reserves an item; it is still the member's to follow.
  active: { status: 'active,reserved', moderation: 'approved', count: (totals) => (totals.active_listings ?? 0) + (totals.reserved_listings ?? 0) },
  pending: { status: 'active', moderation: 'pending', count: (totals) => totals.pending_listings ?? 0 },
  rejected: { status: 'draft', moderation: 'rejected', count: (totals) => totals.rejected_listings ?? 0 },
  draft: { status: 'draft', count: (totals) => totals.draft_listings ?? 0 },
  sold: { status: 'sold', count: (totals) => totals.sold_listings ?? 0 },
  expired: { status: 'expired', count: (totals) => totals.expired_listings ?? 0 },
};
const ALL_TABS = Object.keys(TABS) as ItemTab[];
const NEW_ITEM = '/(modals)/new-marketplace-listing' as Href;
const ONBOARDING_DISMISS_KEY = 'nx_merchant_onboarding_dismissed';

function MarketplaceMyListingsRoute() {
  return (
    <ModalErrorBoundary>
      <MarketplaceMyListingsScreen />
    </ModalErrorBoundary>
  );
}

function MarketplaceMyListingsScreen() {
  const { t } = useTranslation(['marketplace', 'common', 'auth']);
  const primary = usePrimaryColor();
  const { user, isAuthenticated, isLoading: isAuthLoading } = useAuth();
  // A notice that an item has ended opens the list it is now in.
  const { tab: asked } = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<ItemTab>(asked === 'expired' ? 'expired' : 'active');
  const enabled = isAuthenticated && Boolean(user?.id);
  const dashboard = useApi(() => getMarketplaceDashboard(), [], { enabled });
  const list = useMarketplaceList(
    `mine:${user?.id}:${tab}`,
    (cursor) => getMyMarketplaceListings(cursor, user?.id, TABS[tab].status, TABS[tab].moderation),
    { enabled },
  );
  const refresh = () => { list.refresh(); dashboard.refresh(); };
  useRefreshOnReturn(dashboard.refresh);
  const actions = useOwnItemActions(refresh);

  if (isAuthLoading || !isAuthenticated) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('myListings.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace' as Href} />
        {isAuthLoading ? <View className="py-16"><LoadingSpinner /></View> : (
          <EmptyState
            icon="storefront-outline"
            title={t('myListings.signInTitle')}
            subtitle={t('myListings.signInHint')}
            actionLabel={t('auth:login.submit')}
            onAction={() => router.push('/(auth)/login' as Href)}
          />
        )}
      </SafeAreaView>
    );
  }

  const totals = dashboard.data?.data;
  // Waiting and refused items are the exception: their tabs are there only when they are needed.
  const tabs = ALL_TABS.filter((value) => (value !== 'pending' && value !== 'rejected') || value === tab || (totals && TABS[value].count(totals) > 0));
  const error = list.error ?? list.moreError;

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar
        title={t('myListings.title')}
        backLabel={t('common:back')}
        fallbackHref={'/(modals)/marketplace' as Href}
        rightAction={{ accessibilityLabel: t('actions.add'), icon: 'add-outline', onPress: () => router.push(NEW_ITEM) }}
      />
      <FlatList<MarketplaceListingItem>
        testID="marketplace-my-items"
        data={list.items}
        extraData={actions.busyId}
        keyExtractor={(item) => String(item.id)}
        contentContainerStyle={{ paddingBottom: 32 }}
        refreshControl={<RefreshControl refreshing={list.isRefreshing} onRefresh={refresh} tintColor={primary} colors={[primary]} />}
        ListHeaderComponent={(
          <View className="gap-3 px-4 pb-3">
            <View className="flex-row flex-wrap gap-2">
              <Door testID="marketplace-my-sales" icon="receipt-outline" label={t('myListings.salesOrders')} onPress={() => router.push({ pathname: '/(modals)/marketplace-orders', params: { mode: 'sales' } } as unknown as Href)} />
              <Door testID="marketplace-my-offers" icon="pricetags-outline" label={totals?.pending_offers ? t('myListings.offers', { count: totals.pending_offers }) : t('myListings.offersCta')} onPress={() => router.push({ pathname: '/(modals)/marketplace-offers', params: { mode: 'received' } } as unknown as Href)} />
              <Door testID="marketplace-my-tools" icon="construct-outline" label={t('myListings.sellerTools')} onPress={() => router.push('/(modals)/marketplace-tools' as Href)} />
            </View>
            <OnboardingNudge enabled={enabled} />
            <ChoiceChips
              options={toOptions(tabs, (value) => (totals
                ? `${t(`myListings.tab.${value}`)} (${TABS[value].count(totals)})`
                : t(`myListings.tab.${value}`)))}
              selected={tab}
              onSelect={(value) => { if (value) setTab(value); }}
              testID="marketplace-my-tab"
            />
            <RefreshFailedNotice error={list.items.length > 0 ? list.error : null} onRetry={refresh} isRetrying={list.isRefreshing} />
          </View>
        )}
        renderItem={({ item }) => (
          <View className="mb-4 px-4">
            <MarketplaceListingCard item={item} onPress={() => openMarketplaceItem(item)} />
            <OwnItemTools item={item} actions={actions} inList />
          </View>
        )}
        ListEmptyComponent={
          list.isLoading ? <View className="py-16"><LoadingSpinner /></View>
            : error ? <ErrorState subtitle={error} onRetry={list.refresh} testID="marketplace-my-items-error" />
              : (
                <ListMessage icon="albums-outline" title={t(`myListings.emptyState.${tab}.title`)} subtitle={t(`myListings.emptyState.${tab}.subtitle`)}>
                  {tab === 'active' || tab === 'draft' ? (
                    <HeroButton size="sm" variant="primary" style={{ minHeight: 48 }} onPress={() => router.push(NEW_ITEM)}>
                      <HeroButton.Label>{t('actions.add')}</HeroButton.Label>
                    </HeroButton>
                  ) : null}
                </ListMessage>
              )
        }
        ListFooterComponent={
          list.items.length === 0 ? null
            : list.moreError ? <ErrorState subtitle={list.moreError} onRetry={list.retryMore} isRetrying={list.isLoadingMore} />
              : list.isLoadingMore ? <LoadingSpinner /> : null
        }
        onEndReached={list.loadMore}
        onEndReachedThreshold={0.35}
      />
      {actions.confirmDialog}
    </SafeAreaView>
  );
}

/** For somebody who runs a shop; one tap and it stays away. */
function OnboardingNudge({ enabled }: { enabled: boolean }) {
  const { t } = useTranslation('marketplace');
  const theme = useTheme();
  const [isDismissed, setIsDismissed] = useState(true);
  const status = useApi(() => getMerchantOnboardingStatus(), [], { enabled: enabled && !isDismissed });

  useEffect(() => {
    let isCurrent = true;
    void storage.get(ONBOARDING_DISMISS_KEY).then((value) => { if (isCurrent) setIsDismissed(value === '1'); });
    return () => { isCurrent = false; };
  }, []);

  if (isDismissed || !status.data?.data || status.data.data.onboarding_completed) return null;
  return (
    <View className="gap-2 rounded-panel-inner p-3" style={{ borderWidth: 1, borderColor: theme.border }} testID="marketplace-my-setup">
      <Text className="text-sm font-semibold" style={{ color: theme.text }}>{t('myListings.onboardingNudge.title')}</Text>
      <View className="flex-row flex-wrap gap-2">
        <HeroButton size="sm" variant="primary" style={{ minHeight: 48 }} onPress={() => router.push('/(modals)/marketplace-merchant-onboarding' as Href)}>
          <HeroButton.Label>{t('myListings.onboardingNudge.start')}</HeroButton.Label>
        </HeroButton>
        <HeroButton
          size="sm"
          variant="secondary"
          style={{ minHeight: 48 }}
          onPress={() => { setIsDismissed(true); void storage.set(ONBOARDING_DISMISS_KEY, '1'); }}
        >
          <HeroButton.Label>{t('myListings.onboardingNudge.dismiss')}</HeroButton.Label>
        </HeroButton>
      </View>
    </View>
  );
}

export default withRouteGate(MarketplaceMyListingsRoute, 'marketplace-my-listings');
