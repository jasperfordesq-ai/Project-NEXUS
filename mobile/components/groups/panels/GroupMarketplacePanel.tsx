// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { EmptyCard, ListFailed, LoadingCard, LoadMoreRow, SectionTitle, StatusChip } from '@/components/groups/panels/shared';
import MarketplaceListingCard from '@/components/marketplace/MarketplaceListingCard';
import { useAppToast } from '@/components/ui/AppToast';
import { Choice, ChoiceStrip } from '@/components/ui/ChoiceStrip';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  getGroupMarketplaceListings,
  getGroupMarketplaceStats,
  marketplaceHasMore,
  marketplaceNextCursor,
  saveMarketplaceListing,
  unsaveMarketplaceListing,
  type MarketplaceCategory,
  type MarketplaceListingItem,
} from '@/lib/api/marketplace';
import { useApi } from '@/lib/hooks/useApi';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';

export function GroupMarketplacePanel({ groupId, canView }: { groupId: number; canView: boolean }) {
  const { t } = useTranslation(['groups', 'marketplace', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const [selectedCategory, setSelectedCategory] = useState<number | null>(null);
  const [items, setItems] = useState<MarketplaceListingItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<{ message: string; status: number | null } | null>(null);
  const statsApi = useApi(() => getGroupMarketplaceStats(groupId), [groupId], { enabled: canView });
  const stats = statsApi.data?.data;

  const loadListings = useCallback(async (append = false, categoryId = selectedCategory) => {
    if (!canView) return;
    if (append) setIsLoadingMore(true);
    else setIsLoading(true);
    setError(null);

    try {
      const response = await getGroupMarketplaceListings(groupId, {
        category_id: categoryId,
        cursor: append ? cursor : null,
        limit: 20,
        sort: 'newest',
      });
      setCursor(marketplaceNextCursor(response));
      setHasMore(marketplaceHasMore(response));
      setItems((current) => append ? [...current, ...response.data] : response.data);
    } catch (err) {
      if (!append) {
        setItems([]);
        setError({
          message: describeApiError(err, t('detail.marketplace.loadFailed')),
          status: err instanceof ApiResponseError ? err.status : null,
        });
      } else showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.marketplace.loadMoreFailed')), variant: 'danger' });
    } finally {
      setIsLoading(false);
      setIsLoadingMore(false);
    }
  }, [canView, cursor, groupId, selectedCategory, showToast, t]);

  useEffect(() => {
    void loadListings(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId, selectedCategory, canView]);

  function chooseCategory(category: MarketplaceCategory | null) {
    setCursor(null);
    setItems([]);
    setSelectedCategory(category?.id ?? null);
  }

  async function toggleSave(item: MarketplaceListingItem) {
    const nextSaved = !item.is_saved;
    setItems((current) => current.map((listing) => listing.id === item.id ? { ...listing, is_saved: nextSaved } : listing));
    try {
      if (nextSaved) await saveMarketplaceListing(item.id);
      else await unsaveMarketplaceListing(item.id);
    } catch (err) {
      setItems((current) => current.map((listing) => listing.id === item.id ? item : listing));
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('marketplace:common.save_failed')), variant: 'danger' });
    }
  }

  if (!canView) {
    return <EmptyCard icon="lock-closed-outline" message={t('detail.marketplace.joinToView')} />;
  }

  return (
    <View className="gap-3">
      <SectionTitle
        title={t('detail.marketplace.title')}
        action={(
          <HeroButton size="sm" onPress={() => router.push({ pathname: '/(modals)/new-marketplace-listing', params: { group_id: String(groupId) } } as never)}>
            <HeroButton.Label>{t('detail.marketplace.sellToGroup')}</HeroButton.Label>
          </HeroButton>
        )}
      />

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
            <Choice label={t('marketplace:filters.allCategories')} selected={selectedCategory === null} onPress={() => chooseCategory(null)} />
            {stats.categories.map((category) => (
              <Choice key={category.id} label={category.name} selected={selectedCategory === category.id} onPress={() => chooseCategory(category)} />
            ))}
          </ChoiceStrip>
        </View>
      ) : null}

      {isLoading && items.length === 0 ? (
        <LoadingCard />
      ) : error ? (
        <ListFailed error={error.message} errorStatus={error.status} refusedMessage={t('detail.marketplace.joinToView')} isRetrying={isLoading} onRetry={() => void loadListings(false)} testID="group-marketplace-load-error" />
      ) : items.length === 0 ? (
        <EmptyCard icon="bag-handle-outline" message={t('detail.marketplace.empty')} />
      ) : (
        <>
          {items.map((item) => (
            <MarketplaceListingCard
              key={item.id}
              item={item}
              onPress={() => router.push({ pathname: '/(modals)/marketplace-detail', params: { id: String(item.id) } } as never)}
              onSavePress={() => void toggleSave(item)}
            />
          ))}
          <LoadMoreRow hasMore={hasMore} isLoadingMore={isLoadingMore} onPress={() => void loadListings(true)} testID="group-marketplace-load-more" />
        </>
      )}
    </View>
  );
}
