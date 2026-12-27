// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, FlatList, RefreshControl, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';

import ModeTabs from '@/components/marketplace/ModeTabs';
import CouponsPanel from '@/components/marketplace/tools/CouponsPanel';
import PickupsPanel from '@/components/marketplace/tools/PickupsPanel';
import PromotionsPanel from '@/components/marketplace/tools/PromotionsPanel';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import AppTopBar from '@/components/ui/AppTopBar';
import Door from '@/components/ui/Door';
import EmptyState from '@/components/ui/EmptyState';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { withRouteGate } from '@/components/withRouteGate';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useMarketplaceSettings } from '@/lib/marketplace/useMarketplaceSettings';

/** For people who sell. Collections and saved searches are on their own page, for everyone. */
type ToolTab = 'pickups' | 'promotions' | 'coupons';

const TABS: ToolTab[] = ['pickups', 'promotions', 'coupons'];

function isToolTab(value: string | string[] | undefined): value is ToolTab {
  return typeof value === 'string' && TABS.includes(value as ToolTab);
}

function MarketplaceToolsRoute() {
  return (
    <ModalErrorBoundary>
      <MarketplaceToolsScreen />
    </ModalErrorBoundary>
  );
}

function MarketplaceToolsScreen() {
  const { t } = useTranslation(['marketplace', 'common', 'auth']);
  const { hasFeature } = useTenant();
  const { isAuthenticated, isLoading: isAuthLoading } = useAuth();
  const { settings } = useMarketplaceSettings();
  const primary = usePrimaryColor();
  const params = useLocalSearchParams<{ tab?: string }>();
  const initialTab = isToolTab(params.tab) ? params.tab : 'pickups';
  const [chosenTab, setTab] = useState<ToolTab>(initialTab);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const listRef = useRef<FlatList<ToolTab>>(null);
  const headerHeight = useRef(0);
  const showForm = useCallback((title: string) => {
    listRef.current?.scrollToOffset({ offset: headerHeight.current, animated: true });
    AccessibilityInfo.announceForAccessibility(title);
  }, []);
  const marketplaceEnabled = hasFeature('marketplace');
  const availableTabs = useMemo(
    () => marketplaceEnabled ? TABS.filter((item) => (
      (item !== 'coupons' || hasFeature('merchant_coupons')) && (item !== 'promotions' || settings.promotions)
    )) : [],
    [hasFeature, marketplaceEnabled, settings.promotions],
  );

  useEffect(() => {
    if (isToolTab(params.tab)) setTab(params.tab);
  }, [params.tab]);

  // A link may ask for a tab this community has switched off.
  const tab = availableTabs.includes(chosenTab) ? chosenTab : 'pickups';

  if (!marketplaceEnabled) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('tools.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace' as Href} />
        <View className="flex-1 justify-center px-4">
          <EmptyState icon="construct-outline" title={t('featureGate.title')} subtitle={t('featureGate.description')} />
        </View>
      </SafeAreaView>
    );
  }

  if (isAuthLoading) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('tools.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace' as Href} />
        <View className="py-16">
          <LoadingSpinner />
        </View>
      </SafeAreaView>
    );
  }

  if (!isAuthenticated) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('tools.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace' as Href} />
        <View className="flex-1 justify-center px-4">
          <EmptyState
            icon="construct-outline"
            title={t('tools.signInTitle')}
            subtitle={t('tools.signInHint')}
            actionLabel={t('auth:login.submit')}
            onAction={() => router.push('/(auth)/login' as Href)}
          />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar title={t('tools.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace' as Href} />
      <FlatList
        ref={listRef}
        data={[tab]}
        keyExtractor={(item) => item}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 132 }}
        /* The panels own their loading state, so the hub cannot honestly say when a
           refresh has finished; the gesture snaps back and the panel shows its own
           spinner. Same compromise as the clubs and courses lists. */
        refreshControl={<RefreshControl refreshing={false} onRefresh={() => setRefreshNonce((n) => n + 1)} tintColor={primary} colors={[primary]} />}
        ListHeaderComponent={
          <View onLayout={(event) => { headerHeight.current = event.nativeEvent.layout.height; }}>
            <View className="flex-row flex-wrap gap-2 pb-3">
              <Door testID="marketplace-tools-setup" icon="storefront-outline" label={t('tools.onboarding')} onPress={() => router.push('/(modals)/marketplace-merchant-onboarding' as Href)} />
              {settings.card_payments ? (
                <Door testID="marketplace-tools-payments" icon="card-outline" label={t('tools.payments')} onPress={() => router.push('/(modals)/marketplace-stripe-onboarding' as Href)} />
              ) : null}
              {settings.shipping ? (
                <Door testID="marketplace-tools-shipping" icon="car-outline" label={t('tools.shipping')} onPress={() => router.push('/(modals)/marketplace-shipping-options' as Href)} />
              ) : null}
            </View>

            {availableTabs.length > 1 ? (
              <View className="mb-3">
                <ModeTabs
                  options={availableTabs.map((value) => ({ value, label: t(`tools.tabs.${value}`) }))}
                  selected={tab}
                  onSelect={setTab}
                />
              </View>
            ) : null}
          </View>
        }
        renderItem={() => (
          <>
            {tab === 'promotions' ? <PromotionsPanel refreshNonce={refreshNonce} onShowForm={showForm} /> : null}
            {tab === 'pickups' ? <PickupsPanel refreshNonce={refreshNonce} onShowForm={showForm} /> : null}
            {tab === 'coupons' ? <CouponsPanel refreshNonce={refreshNonce} onShowForm={showForm} /> : null}
          </>
        )}
      />
    </SafeAreaView>
  );
}

export default withRouteGate(MarketplaceToolsRoute, 'marketplace-tools');
