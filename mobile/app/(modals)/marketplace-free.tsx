// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';

import MarketplaceListScreen from '@/components/marketplace/MarketplaceListScreen';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import Door from '@/components/ui/Door';
import { withRouteGate } from '@/components/withRouteGate';
import { openNewMarketplaceItem, readMarketplaceParams } from '@/lib/navigation/marketplaceParams';

function MarketplaceFreeRoute() {
  return (
    <ModalErrorBoundary>
      <MarketplaceFreeScreen />
    </ModalErrorBoundary>
  );
}

function MarketplaceFreeScreen() {
  const { t } = useTranslation('marketplace');
  const params = useLocalSearchParams<{ q?: string; category_id?: string }>();
  const start = readMarketplaceParams({ ...params, price_type: 'free' });

  return (
    <MarketplaceListScreen
      key={JSON.stringify(params)}
      type="free"
      title={t('free.title')}
      fallbackHref={'/(modals)/marketplace' as Href}
      initialQuery={start.query}
      initialFilters={start.filters}
      add={{ label: t('free.giveAway'), onPress: () => openNewMarketplaceItem('free') }}
      header={
        <View className="flex-row px-4">
          <Door
            testID="marketplace-free-to-borrow"
            icon="hammer-outline"
            label={t('free.seeBorrow')}
            // In place of this page: going to and fro must not pile them up.
            onPress={() => router.replace('/(modals)/marketplace-borrow' as Href)}
          />
        </View>
      }
      empty={{ title: t('free.emptyTitle'), subtitle: t('free.emptySubtitle') }}
    />
  );
}

export default withRouteGate(MarketplaceFreeRoute, 'marketplace-free');
