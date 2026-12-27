// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { ReactElement, ReactNode } from 'react';
import { FlatList, RefreshControl, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import MarketplaceListingCard from '@/components/marketplace/MarketplaceListingCard';
import ErrorState from '@/components/ui/ErrorState';
import ListMessage from '@/components/ui/ListMessage';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { ExchangeCardSkeleton } from '@/components/ui/Skeleton';
import type { MarketplaceListingItem } from '@/lib/api/marketplace';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import type { MarketplaceList } from '@/lib/marketplace/useMarketplaceList';

export function openMarketplaceItem(item: { id: number }): void {
  router.push({ pathname: '/(modals)/marketplace-detail', params: { id: String(item.id) } } as unknown as Href);
}

interface MarketplaceItemListProps {
  list: MarketplaceList;
  /** Scrolls with the items. */
  header?: ReactNode;
  /** Shown when there is nothing, and nothing went wrong. */
  empty: ReactElement;
  /** What else to load again when the member pulls the list down. */
  onRefresh?: () => void;
  testID?: string;
}

/** The items themselves, with everything a list has to say: loading, failed, older, empty, more, end. */
export default function MarketplaceItemList({ list, header, empty, onRefresh, testID }: MarketplaceItemListProps) {
  const { t } = useTranslation('common');
  const theme = useTheme();
  const brand = usePrimaryColor();
  const { items } = list;

  return (
    <FlatList<MarketplaceListingItem>
      testID={testID}
      data={items}
      keyExtractor={(item) => String(item.id)}
      renderItem={({ item }) => (
        <View className="px-4">
          <MarketplaceListingCard
            item={item}
            // An item that has gone has no page for anybody but its owner.
            onPress={item.is_available === false && !item.is_own ? undefined : () => openMarketplaceItem(item)}
            onSavePress={() => void list.toggleSave(item)}
            isSaving={list.isSaving(item.id)}
          />
        </View>
      )}
      // The card has what it needs from its item, except whether a save is on its way.
      extraData={list.isSaving}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      ListHeaderComponent={
        <>
          {header}
          {list.error && items.length > 0 ? (
            <View className="px-4"><RefreshFailedNotice error={list.error} onRetry={list.refresh} isRetrying={list.isRefreshing} /></View>
          ) : null}
        </>
      }
      refreshControl={
        <RefreshControl
          refreshing={list.isRefreshing}
          onRefresh={() => { onRefresh?.(); list.refresh(); }}
          tintColor={brand}
          colors={[brand]}
        />
      }
      onEndReached={list.loadMore}
      onEndReachedThreshold={0.35}
      initialNumToRender={6}
      maxToRenderPerBatch={8}
      windowSize={11}
      ListEmptyComponent={
        list.isLoading ? (
          <View testID="marketplace-skeleton">
            <ExchangeCardSkeleton /><ExchangeCardSkeleton /><ExchangeCardSkeleton /><ExchangeCardSkeleton /><ExchangeCardSkeleton />
          </View>
        ) : list.error ?? list.moreError ? (
          <ListMessage icon="warning-outline" iconColor={theme.error} subtitle={list.error ?? list.moreError ?? undefined}>
            <HeroButton size="sm" variant="primary" onPress={list.refresh} style={{ minHeight: 48 }}>
              <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
            </HeroButton>
          </ListMessage>
        ) : empty
      }
      ListFooterComponent={
        items.length === 0 ? null
        : list.moreError ? (
          <ErrorState subtitle={list.moreError} onRetry={list.retryMore} isRetrying={list.isLoadingMore} />
        ) : list.isLoadingMore ? (
          <View className="items-center py-4"><Spinner size="sm" /></View>
        ) : !list.hasMore && !list.error ? (
          <Text className="py-4 text-center text-xs" style={{ color: theme.textSecondary }}>{t('common:endOfList')}</Text>
        ) : null
      }
      contentContainerStyle={{ paddingBottom: 32 }}
    />
  );
}
