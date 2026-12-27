// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { Text } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { PanelCard, PanelList, ToolRow, useOneRequest, type PanelProps } from '@/components/marketplace/tools/shared';
import { useAppToast } from '@/components/ui/AppToast';
import ChoiceChips from '@/components/ui/ChoiceChips';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import {
  getMarketplacePromotionProducts,
  getMyMarketplaceListings,
  getMyMarketplacePromotions,
  marketplaceHasMore,
  marketplaceNextCursor,
  promoteMarketplaceListing,
  type MarketplaceListingItem,
  type MarketplacePromotion,
  type MarketplacePromotionProduct,
} from '@/lib/api/marketplace';
import { useApi } from '@/lib/hooks/useApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';
import { useTheme } from '@/lib/hooks/useTheme';
import { useAccentForeground } from '@/lib/theme/accentForeground';
import { dateLocale } from '@/lib/utils/dateLocale';

export default function PromotionsPanel({ refreshNonce }: PanelProps) {
  const { t } = useTranslation(['marketplace', 'common']);
  const { show: showToast } = useAppToast();
  const { user } = useAuth();
  const [selectedListing, setSelectedListing] = useState<number | null>(null);
  const [promotionType, setPromotionType] = useState<MarketplacePromotionProduct['type'] | null>(null);
  const { isBusy: isPromoting, send } = useOneRequest();
  const products = useApi(() => getMarketplacePromotionProducts(), [refreshNonce], { enabled: true });
  const promotions = useApi(() => getMyMarketplacePromotions(), [refreshNonce], { enabled: true });
  const listings = usePaginatedApi<MarketplaceListingItem, Awaited<ReturnType<typeof getMyMarketplaceListings>>>(
    (cursor) => getMyMarketplaceListings(cursor, user?.id, 'active'),
    (response) => ({ items: response.data, cursor: marketplaceNextCursor(response), hasMore: marketplaceHasMore(response) }),
    [user?.id],
  );
  const promotionProducts = useMemo(() => products.data?.data ?? [], [products.data?.data]);

  useEffect(() => {
    if (!selectedListing && listings.items[0]) setSelectedListing(listings.items[0].id);
  }, [listings.items, selectedListing]);

  useEffect(() => {
    if (!promotionType && promotionProducts[0]) setPromotionType(promotionProducts[0].type);
  }, [promotionProducts, promotionType]);

  async function promote() {
    if (!selectedListing || !promotionType) return;
    await send(async () => {
      await promoteMarketplaceListing(selectedListing, promotionType);
      showToast({ title: t('tools.promotions.successTitle'), description: t('tools.promotions.successHint'), variant: 'success' });
      promotions.refresh();
    }, t('tools.promotions.failed'));
  }

  return (
    <PanelCard icon="megaphone-outline" title={t('tools.promotions.title')} subtitle={t('tools.promotions.subtitle')}>
      {listings.isLoading && listings.items.length === 0 ? (
        <LoadingSpinner />
      ) : listings.error && listings.items.length === 0 ? (
        <ErrorState subtitle={listings.error} onRetry={listings.refresh} />
      ) : listings.items.length === 0 ? (
        <EmptyState icon="bag-handle-outline" title={t('tools.promotions.noListings')} subtitle={t('tools.promotions.noListingsHint')} />
      ) : (
        <View className="gap-2">
          <ChoiceChips
            options={listings.items.map((listing) => ({ value: String(listing.id), label: listing.title }))}
            selected={String(selectedListing)}
            onSelect={(id) => setSelectedListing(Number(id))}
            testID="promotion-item"
          />
          {listings.hasMore ? (
            <HeroButton size="sm" variant="secondary" style={{ minHeight: 48 }} onPress={listings.loadMore} isDisabled={listings.isLoadingMore}>
              <HeroButton.Label>{t('common:buttons.loadMore')}</HeroButton.Label>
            </HeroButton>
          ) : null}
        </View>
      )}
      {products.isLoading && promotionProducts.length === 0 ? (
        <LoadingSpinner />
      ) : products.error && promotionProducts.length === 0 ? (
        <ErrorState subtitle={products.error} onRetry={products.refresh} />
      ) : promotionProducts.length === 0 ? (
        <EmptyState icon="megaphone-outline" title={t('tools.promotions.noProducts')} subtitle={t('tools.promotions.noProductsHint')} />
      ) : (
        <View className="gap-2" accessibilityRole="radiogroup">
          {promotionProducts.map((product) => (
            <PromotionProductRow
              key={product.type}
              product={product}
              selected={promotionType === product.type}
              onPress={() => setPromotionType(product.type)}
            />
          ))}
        </View>
      )}
      <HeroButton variant="primary" onPress={promote} isDisabled={isPromoting || !selectedListing || !promotionType || promotionProducts.length === 0}>
        <HeroButton.Label>{t('tools.promotions.promote')}</HeroButton.Label>
      </HeroButton>
      <PanelList
        isLoading={promotions.isLoading}
        items={promotions.data?.data ?? []}
        emptyTitle={t('tools.promotions.empty')}
        error={promotions.error}
        onRetry={promotions.refresh}
        renderItem={(item: MarketplacePromotion) => (
          <ToolRow
            key={item.id}
            icon="megaphone-outline"
            title={item.listing?.title ?? t(`tools.promotions.types.${item.promotion_type}`, { defaultValue: item.promotion_type })}
            subtitle={t('tools.promotions.metrics', { impressions: item.impressions ?? 0, clicks: item.clicks ?? 0 })}
          />
        )}
      />
    </PanelCard>
  );
}

function PromotionProductRow({
  product,
  selected,
  onPress,
}: {
  product: MarketplacePromotionProduct;
  selected: boolean;
  onPress: () => void;
}) {
  const { t } = useTranslation('marketplace');
  const theme = useTheme();
  const onAccent = useAccentForeground();
  const price = product.price > 0
    ? formatCurrencyAmount(Number(product.price), product.currency)
    : t('tools.promotions.free');
  return (
    <HeroButton
      variant={selected ? 'primary' : 'secondary'}
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
    >
      <View className="min-w-0 flex-1 items-start">
        <Text className="text-sm font-bold" style={{ color: selected ? onAccent : theme.text }}>{product.label}</Text>
        <Text className="text-xs" style={{ color: selected ? onAccent : theme.textSecondary }}>
          {product.description}
        </Text>
        <Text className="text-xs font-semibold" style={{ color: selected ? onAccent : theme.textSecondary }}>
          {t('tools.promotions.productMeta', { price, duration: formatPromotionDuration(product.duration_hours, t) })}
        </Text>
      </View>
    </HeroButton>
  );
}

function formatCurrencyAmount(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat(dateLocale(), {
      style: 'currency',
      currency,
      currencyDisplay: 'code',
    }).format(amount);
  } catch {
    return `${currency} ${amount}`;
  }
}

function formatPromotionDuration(hours: number, t: (key: string, options?: Record<string, unknown>) => string): string {
  if (hours >= 24) return t('tools.promotions.durationDays', { count: Math.round(hours / 24) });
  return t('tools.promotions.durationHours', { count: hours });
}
