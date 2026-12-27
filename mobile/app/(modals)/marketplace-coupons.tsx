// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { FlatList, RefreshControl, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, type Href } from 'expo-router';
import { Card as HeroCard, Surface, Text } from 'heroui-native';
import { Chip } from '@/components/ui/StatusChip';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useTranslation } from 'react-i18next';

import AppTopBar from '@/components/ui/AppTopBar';
import EmptyState from '@/components/ui/EmptyState';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import { getPublicMerchantCoupons, type PublicMerchantCoupon } from '@/lib/api/marketplace';
import { useApi } from '@/lib/hooks/useApi';
import { couponDiscountLabel, couponTerms } from '@/lib/marketplace/coupons';
import { useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { withAlpha } from '@/lib/utils/color';
import { dateLocale } from '@/lib/utils/dateLocale';
import { withRouteGate } from '@/components/withRouteGate';

function MarketplaceCouponsRoute() {
  return (
    <ModalErrorBoundary>
      <MarketplaceCouponsScreen />
    </ModalErrorBoundary>
  );
}

function MarketplaceCouponsScreen() {
  const { t } = useTranslation(['marketplace', 'common']);
  const { hasFeature, tenant } = useTenant();
  const coupons = useApi(() => getPublicMerchantCoupons(), [], { enabled: hasFeature('merchant_coupons') });
  const items = coupons.data?.data.items ?? [];

  if (!hasFeature('merchant_coupons')) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('publicCoupons.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace' as Href} />
        <View className="flex-1 justify-center px-4">
          <EmptyState icon="ticket-outline" title={t('publicCoupons.unavailableTitle')} subtitle={t('publicCoupons.unavailableSubtitle')} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar title={t('publicCoupons.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace' as Href} />
      <FlatList
        data={items}
        keyExtractor={(item) => String(item.id)}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 132 }}
        refreshControl={<RefreshControl refreshing={coupons.isLoading && items.length > 0} onRefresh={coupons.refresh} />}
        ListHeaderComponent={<RefreshFailedNotice error={items.length > 0 ? coupons.error : null} onRetry={coupons.refresh} isRetrying={coupons.isLoading} />}
        renderItem={({ item }) => <CouponCard item={item} currency={tenant?.currency} />}
        ListEmptyComponent={
          coupons.isLoading ? (
            <View className="py-16">
              <LoadingSpinner />
            </View>
          ) : coupons.error ? (
            /* A failed request read as "No coupons" (audit 2026-09-07, D/F-15). */
            <EmptyState
              icon="cloud-offline-outline"
              title={t('common:errors.generic')}
              subtitle={coupons.error}
              actionLabel={t('common:buttons.retry')}
              onAction={coupons.refresh}
              testID="marketplace-coupons-error"
            />
          ) : (
            <EmptyState
              icon="ticket-outline"
              title={t('publicCoupons.empty')}
              subtitle={t('publicCoupons.emptyHint')}
              actionLabel={t('actions.browse')}
              onAction={() => router.push('/(modals)/marketplace' as Href)}
            />
          )
        }
      />
    </SafeAreaView>
  );
}

function CouponCard({ item, currency }: { item: PublicMerchantCoupon; currency?: string }) {
  const { t } = useTranslation('marketplace');
  const theme = useTheme();
  const terms = couponTerms(item, currency, t);
  return (
    <HeroCard className="mb-3 rounded-panel p-0">
      <HeroCard.Body className="gap-3 p-4">
        <View className="flex-row items-start justify-between gap-3">
          <View className="min-w-0 flex-1 gap-1">
            <Text className="text-lg font-bold" style={{ color: theme.text }}>{item.title}</Text>
            {item.seller_name ? <Text className="text-sm font-semibold" style={{ color: theme.textSecondary }}>{item.seller_name}</Text> : null}
            {item.description ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{item.description}</Text> : null}
          </View>
          <Chip size="sm" variant="secondary" style={{ backgroundColor: withAlpha(theme.success, 0.15) }}>
            <Chip.Label style={{ color: theme.success }}>{couponDiscountLabel(item, currency, t)}</Chip.Label>
          </Chip>
        </View>
        <Surface variant="secondary" className="rounded-2xl px-3 py-2">
          <Text className="font-mono text-base font-bold" style={{ color: theme.text }}>{item.code}</Text>
        </Surface>
        {item.valid_until ? (
          <Text className="text-xs" style={{ color: theme.textSecondary }}>
            {t('publicCoupons.validUntil', { date: new Date(item.valid_until).toLocaleDateString(dateLocale()) })}
          </Text>
        ) : null}
        {terms.length > 0 ? (
          <View className="flex-row flex-wrap gap-2">
            {terms.map((term) => (
              <Chip key={term} size="sm" variant="secondary">
                <Chip.Label>{term}</Chip.Label>
              </Chip>
            ))}
          </View>
        ) : null}
        {item.discount_type === 'bogo' ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('publicCoupons.bogoInPerson')}</Text> : null}
        <HeroButton variant="primary" accessibilityLabel={`${t('publicCoupons.details')}. ${item.title}`} onPress={() => router.push({ pathname: '/(modals)/marketplace-coupon-detail', params: { id: String(item.id) } } as unknown as Href)}>
          <HeroButton.Label>{t('publicCoupons.details')}</HeroButton.Label>
        </HeroButton>
      </HeroCard.Body>
    </HeroCard>
  );
}

export default withRouteGate(MarketplaceCouponsRoute, 'marketplace-coupons');
