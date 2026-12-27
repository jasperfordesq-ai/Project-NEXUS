// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';

import MarketplaceItemList from '@/components/marketplace/MarketplaceItemList';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import AppTopBar from '@/components/ui/AppTopBar';
import Door from '@/components/ui/Door';
import ListMessage from '@/components/ui/ListMessage';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { withRouteGate } from '@/components/withRouteGate';
import { getSavedMarketplaceListings } from '@/lib/api/marketplace';
import { useMarketplaceList } from '@/lib/marketplace/useMarketplaceList';

function MarketplaceSavedRoute() {
  return (
    <ModalErrorBoundary>
      <MarketplaceSavedScreen />
    </ModalErrorBoundary>
  );
}

/** Items the member put a bookmark on. One they take off stays until the page is opened again, so it can be put back. */
function MarketplaceSavedScreen() {
  const { t } = useTranslation(['marketplace', 'common']);
  const list = useMarketplaceList('saved', (cursor) => getSavedMarketplaceListings(cursor));

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar title={t('saved.title')} backLabel={t('common:buttons.back')} fallbackHref={'/(modals)/marketplace' as Href} />
      <MarketplaceItemList
        testID="marketplace-saved-items"
        list={list}
        header={
          <View className="flex-row flex-wrap gap-2 px-4 pb-3">
            <Door
              testID="marketplace-saved-collections"
              icon="albums-outline"
              label={t('collections.title')}
              onPress={() => router.push('/(modals)/marketplace-collections' as Href)}
            />
            <Door
              testID="marketplace-saved-searches"
              icon="search-outline"
              label={t('collections.savedTab')}
              onPress={() => router.push({ pathname: '/(modals)/marketplace-collections', params: { tab: 'saved' } } as unknown as Href)}
            />
          </View>
        }
        empty={
          <ListMessage icon="bookmark-outline" title={t('saved.emptyTitle')} subtitle={t('saved.emptySubtitle')}>
            <HeroButton size="sm" variant="primary" onPress={() => router.replace('/(modals)/marketplace' as Href)} style={{ minHeight: 48 }}>
              <HeroButton.Label>{t('actions.browse')}</HeroButton.Label>
            </HeroButton>
          </ListMessage>
        }
      />
    </SafeAreaView>
  );
}

export default withRouteGate(MarketplaceSavedRoute, 'marketplace-saved');
