// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { View } from 'react-native';
import { router, type Href } from 'expo-router';
import { Text } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { EmptyCard, ListFailed, LoadingCard, LoadMoreRow, SectionTitle, StatusChip } from '@/components/groups/panels/shared';
import { openMarketplaceItem } from '@/components/marketplace/MarketplaceItemList';
import MarketplaceListingCard from '@/components/marketplace/MarketplaceListingCard';
import { Choice, ChoiceStrip } from '@/components/ui/ChoiceStrip';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { getGroupMarketplaceListings, getGroupMarketplaceStats } from '@/lib/api/marketplace';
import { useApi } from '@/lib/hooks/useApi';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useMarketplaceList } from '@/lib/marketplace/useMarketplaceList';

export function GroupMarketplacePanel({ groupId, canView }: { groupId: number; canView: boolean }) {
  const { t } = useTranslation(['groups', 'marketplace', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const [selectedCategory, setSelectedCategory] = useState<number | null>(null);
  const statsApi = useApi(() => getGroupMarketplaceStats(groupId), [groupId], { enabled: canView });
  const stats = statsApi.data?.data;
  const list = useMarketplaceList(
    `group:${groupId}:${selectedCategory ?? 'all'}`,
    (cursor) => getGroupMarketplaceListings(groupId, { category_id: selectedCategory, cursor, limit: 20, sort: 'newest' }),
    { enabled: canView },
  );

  const failure = list.error ?? list.moreError;

  if (!canView) {
    return <EmptyCard icon="lock-closed-outline" message={t('detail.marketplace.joinToView')} />;
  }

  return (
    <View className="gap-3">
      <SectionTitle
        title={t('detail.marketplace.title')}
        action={(
          <HeroButton size="sm" style={{ minHeight: 44 }} onPress={() => router.push('/(modals)/new-marketplace-listing' as Href)} testID="group-marketplace-add">
            <HeroButton.Label>{t('detail.marketplace.addItem')}</HeroButton.Label>
          </HeroButton>
        )}
      />
      <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('detail.marketplace.everyoneSees')}</Text>

      {stats ? (
        <View className="flex-row flex-wrap gap-2">
          <StatusChip icon="cube-outline" label={t('detail.marketplace.active', { count: stats.active_listings ?? 0 })} color={primary} />
          <StatusChip icon="pricetag-outline" label={t('detail.marketplace.total', { count: stats.total_listed ?? 0 })} color={theme.success} />
          <StatusChip icon="people-outline" label={t('detail.marketplace.sellers', { count: stats.total_sellers ?? 0 })} color={theme.textMuted} />
        </View>
      ) : null}

      {stats?.categories?.length ? (
        <View className="-mx-4">
          <ChoiceStrip label={t('marketplace:filters.allCategories')}>
            <Choice label={t('marketplace:filters.allCategories')} selected={selectedCategory === null} onPress={() => setSelectedCategory(null)} />
            {stats.categories.map((category) => (
              <Choice key={category.id} label={category.name} selected={selectedCategory === category.id} onPress={() => setSelectedCategory(category.id)} />
            ))}
          </ChoiceStrip>
        </View>
      ) : null}

      {list.items.length > 0 ? (
        <>
          <RefreshFailedNotice error={list.error} onRetry={list.refresh} isRetrying={list.isRefreshing} />
          {list.items.map((item) => (
            <MarketplaceListingCard
              key={item.id}
              item={item}
              onPress={() => openMarketplaceItem(item)}
              onSavePress={() => void list.toggleSave(item)}
              isSaving={list.isSaving(item.id)}
            />
          ))}
          <LoadMoreRow hasMore={list.hasMore} isLoadingMore={list.isLoadingMore} error={list.moreError} onPress={list.retryMore} testID="group-marketplace-load-more" />
        </>
      ) : list.isLoading ? (
        <LoadingCard />
      ) : failure ? (
        <ListFailed error={failure} errorStatus={list.errorStatus} refusedMessage={t('detail.marketplace.joinToView')} isRetrying={false} onRetry={list.refresh} testID="group-marketplace-load-error" />
      ) : (
        <EmptyCard icon="bag-handle-outline" message={t('detail.marketplace.empty')} />
      )}
    </View>
  );
}
