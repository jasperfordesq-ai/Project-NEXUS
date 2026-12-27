// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState, type ComponentProps } from 'react';
import { Text, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';

import MarketplaceListScreen, { type MarketplaceSearch } from '@/components/marketplace/MarketplaceListScreen';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import BottomSheet from '@/components/ui/BottomSheet';
import { Choice } from '@/components/ui/ChoiceStrip';
import Door from '@/components/ui/Door';
import { Ionicons } from '@/components/ui/Icon';
import NativePressable from '@/components/ui/NativePressable';
import { withRouteGate } from '@/components/withRouteGate';
import { useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useMarketplaceSettings } from '@/lib/marketplace/useMarketplaceSettings';
import { marketplaceParams, openNewMarketplaceItem, readMarketplaceParams } from '@/lib/navigation/marketplaceParams';

function MarketplaceRoute() {
  return (
    <ModalErrorBoundary>
      <MarketplaceScreen />
    </ModalErrorBoundary>
  );
}

function MarketplaceScreen() {
  const { t } = useTranslation(['marketplace', 'exchanges']);
  const params = useLocalSearchParams<{ q?: string; category?: string; category_id?: string; price_type?: string }>();
  const start = readMarketplaceParams(params);

  return (
    <MarketplaceListScreen
      key={JSON.stringify(params)}
      title={t('title')}
      fallbackHref={'/(tabs)/profile' as Href}
      initialQuery={start.query}
      initialFilters={start.filters}
      add={{ label: t('actions.add'), onPress: openNewMarketplaceItem }}
      stripTrailing={
        <Choice
          testID="marketplace-near-me"
          label={t('exchanges:nearMe')}
          icon="navigate-outline"
          selected={false}
          onPress={() => router.push('/(modals)/marketplace-map' as Href)}
        />
      }
      header={(search) => <Doors search={search} />}
      empty={{ title: t('empty.title'), subtitle: t('empty.subtitle') }}
    />
  );
}

interface MorePage {
  id: string;
  icon: ComponentProps<typeof Ionicons>['name'];
  label: string;
  href: Href;
}

function Doors({ search }: { search: MarketplaceSearch }) {
  const { t } = useTranslation('marketplace');
  const { hasFeature } = useTenant();
  const { settings } = useMarketplaceSettings();
  const theme = useTheme();
  const [showMore, setShowMore] = useState(false);

  const page = (id: string, icon: MorePage['icon'], label: string, params?: Record<string, string>): MorePage => ({
    id, icon, label, href: (params ? { pathname: `/(modals)/marketplace-${id}`, params } : `/(modals)/marketplace-${id}`) as unknown as Href,
  });
  const more = [
    page('offers', 'hand-left-outline', t('actions.offers')),
    page('pickups', 'bag-check-outline', t('actions.pickups')),
    ...(settings.community_delivery ? [page('deliveries', 'bicycle-outline', t('actions.deliveries'))] : []),
    page('tools', 'construct-outline', t('actions.sellerTools')),
    ...(hasFeature('merchant_coupons') ? [page('coupons', 'ticket-outline', t('actions.coupons'))] : []),
    page('reports', 'flag-outline', t('actions.reports')),
    // With what is already typed and chosen.
    page('search', 'search-outline', t('actions.search'), marketplaceParams(search.query, search.filters)),
  ];

  return (
    <>
      <View className="flex-row flex-wrap gap-2 px-4">
        <Door testID="marketplace-door-mine" icon="cube-outline" label={t('actions.myItems')} onPress={() => router.push('/(modals)/marketplace-my-listings' as Href)} />
        <Door testID="marketplace-door-orders" icon="receipt-outline" label={t('actions.orders')} onPress={() => router.push('/(modals)/marketplace-orders' as Href)} />
        <Door testID="marketplace-door-saved" icon="bookmark-outline" label={t('actions.saved')} onPress={() => router.push('/(modals)/marketplace-saved' as Href)} />
        <Door testID="marketplace-door-more" iconOnly icon="ellipsis-horizontal" label={t('actions.more')} onPress={() => setShowMore(true)} />
      </View>
      {/* Not the shared ActionSheet: it does not scroll, and cuts long names at large text. */}
      <BottomSheet visible={showMore} onClose={() => setShowMore(false)} title={t('actions.more')} scrollable>
        {more.map(({ id, icon, label, href }) => (
          <NativePressable
            key={id}
            feedback="highlight"
            accessibilityLabel={label}
            testID={`marketplace-more-${id}`}
            onPress={() => {
              setShowMore(false);
              // Once the sheet has started to close, as the shared ActionSheet does.
              setTimeout(() => router.push(href), 200);
            }}
          >
            <View className="flex-row items-center gap-3 py-2" style={{ minHeight: 52 }}>
              <Ionicons name={icon} size={22} color={theme.text} />
              <Text className="min-w-0 flex-1 text-base font-medium" style={{ color: theme.text }}>{label}</Text>
            </View>
          </NativePressable>
        ))}
      </BottomSheet>
    </>
  );
}

export default withRouteGate(MarketplaceRoute, 'marketplace');
