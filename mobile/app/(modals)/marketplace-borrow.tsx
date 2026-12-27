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
import { useMarketplaceSettings } from '@/lib/marketplace/useMarketplaceSettings';
import { openNewMarketplaceItem, readMarketplaceParams } from '@/lib/navigation/marketplaceParams';

function MarketplaceBorrowRoute() {
  return (
    <ModalErrorBoundary>
      <MarketplaceBorrowScreen />
    </ModalErrorBoundary>
  );
}

function MarketplaceBorrowScreen() {
  const { t } = useTranslation('marketplace');
  const { settings } = useMarketplaceSettings();
  const params = useLocalSearchParams<{ q?: string; category_id?: string }>();
  const start = readMarketplaceParams({ ...params, price_type: 'lend' });

  return (
    <MarketplaceListScreen
      key={JSON.stringify(params)}
      type="lend"
      title={t('borrow.title')}
      fallbackHref={'/(modals)/marketplace' as Href}
      initialQuery={start.query}
      initialFilters={start.filters}
      add={{ label: t('borrow.lendSomething'), onPress: () => openNewMarketplaceItem('lend') }}
      header={settings.free_items ? (
        <View className="flex-row px-4">
          <Door
            testID="marketplace-borrow-to-free"
            icon="gift-outline"
            label={t('borrow.seeFree')}
            // In place of this page: going to and fro must not pile them up.
            onPress={() => router.replace('/(modals)/marketplace-free' as Href)}
          />
        </View>
      ) : null}
      empty={{ title: t('borrow.emptyTitle'), subtitle: t('borrow.emptySubtitle') }}
    />
  );
}

export default withRouteGate(MarketplaceBorrowRoute, 'marketplace-borrow');
