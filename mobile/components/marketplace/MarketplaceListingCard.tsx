// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { memo } from 'react';

import { View } from 'react-native';
import { Ionicons } from '@/components/ui/Icon';
import { Card as HeroCard, Spinner, Surface, Text } from 'heroui-native';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { Chip } from '@/components/ui/StatusChip';
import { useTranslation } from 'react-i18next';

import type { MarketplaceListingItem } from '@/lib/api/marketplace';
import Avatar from '@/components/ui/Avatar';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { withAlpha } from '@/lib/utils/color';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';
import { formatMarketplaceCurrency } from '@/lib/utils/marketplaceCurrency';
import RemoteImage from '@/components/ui/RemoteImage';
import ItemCover from '@/components/ui/ItemCover';
import CategoryLabel from '@/components/ui/CategoryLabel';
import { appSeed, colourForSeed, coverSeed } from '@/lib/theme/itemColours';
import { useCategoryListColours, useItemPalette } from '@/lib/theme/useItemColours';
import { useReadableColour } from '@/lib/theme/accentForeground';

/**
 * The price a member sees on a card and at the top of a listing.
 *
 * 🔴 "Free" used to be returned for ANY empty price. A "contact seller" listing and one
 * priced only in time credits therefore both showed a green Free chip everywhere — while
 * the detail screen offered "Pay with 3 time credits" underneath it (audit 2026-09-07,
 * D/F-5). Only `price_type: 'free'` is free. A zero or missing money price with no time
 * credits now reads as the formatted zero price (as the web PriceBadge does), not "Free".
 */
export function formatMarketplacePrice(
  price: number | null | undefined,
  priceType: string | undefined,
  currency: string | undefined,
  freeLabel: string,
  fallbackCurrency?: string,
  options?: { timeCreditPrice?: number | null; contactLabel?: string; timeCreditsLabel?: string; borrowLabel?: string },
): string {
  if (priceType === 'free') return freeLabel;
  // A lend listing is never for sale: it shows "Borrow", never a price and never "Free".
  if (priceType === 'lend' && options?.borrowLabel) return options.borrowLabel;
  if (priceType === 'contact' && options?.contactLabel) return options.contactLabel;

  // Same rule as the web PriceBadge: a contact chip only for `contact`, otherwise the
  // formatted price — a zero-priced fixed listing reads as its zero price, never "Free".
  const money = Number(price ?? 0);
  if (!(money > 0)) {
    const credits = Number(options?.timeCreditPrice ?? 0);
    if (credits > 0 && options?.timeCreditsLabel) return options.timeCreditsLabel;
  }

  return formatMarketplaceCurrency(Number.isFinite(money) ? money : 0, currency || fallbackCurrency);
}

function MarketplaceListingCardRow({
  item,
  onPress,
  onSavePress,
  isSaving = false,
}: {
  item: MarketplaceListingItem;
  onPress: () => void;
  onSavePress?: () => void;
  isSaving?: boolean;
}) {
  const readable = useReadableColour();
  const { t } = useTranslation('marketplace');
  const { tenant } = useTenant();
  const primary = usePrimaryColor();
  const theme = useTheme();
  const palette = useItemPalette();
  const marketplaceCategoryColour = useCategoryListColours('marketplace');
  // The item's own colour, as on the website, where it has no photo (was a grey box).
  const cover = <ItemCover colour={colourForSeed(appSeed.marketplaceItem(item.id), palette)} icon="bag-handle-outline" style={{ width: '100%', height: '100%' }} testID="marketplace-card-cover" />;
  const accent =
    item.price_type === 'free'
      ? theme.success
      : item.is_promoted
        ? theme.warning
        : primary;
  const imageUrl = resolveImageUrl(item.image?.thumbnail_url ?? item.image?.url ?? item.images?.[0]?.thumbnail_url ?? item.images?.[0]?.url);
  const price = formatMarketplacePrice(
    item.price,
    item.price_type,
    item.price_currency,
    t('common.free'),
    tenant?.currency,
    {
      timeCreditPrice: item.time_credit_price,
      contactLabel: t('priceType.contact'),
      timeCreditsLabel: t('common.timeCreditsPrice', { count: Number(item.time_credit_price ?? 0) }),
      borrowLabel: t('common.borrow'),
    },
  );
  const inventory = inventoryChip(item);

  return (
    <HeroCard className="mb-3 overflow-hidden rounded-panel p-0" style={{ borderWidth: 1, borderColor: theme.borderSubtle }}>
      <View className="h-1.5" style={{ backgroundColor: accent }} />
      <HeroCard.Body className="gap-3 p-3">
        <View className="flex-row gap-3">
          <Surface variant="secondary" className="h-24 w-24 items-center justify-center overflow-hidden rounded-panel-inner p-0">
            {imageUrl ? (
              <RemoteImage
                uri={imageUrl}
                className="h-full w-full"
                fallback={cover}
                // What the seller wrote for screen-reader users, else the listing title.
                accessibilityLabel={(item.image ? item.image.alt_text : item.images?.[0]?.alt_text)?.trim() || item.title}
              />
            ) : cover}
          </Surface>

          <View className="min-w-0 flex-1">
            <View className="flex-row items-start gap-2">
              <View className="min-w-0 flex-1">
                <Text className="text-base font-bold" style={{ color: theme.text }} numberOfLines={2}>
                  {item.title}
                </Text>
                {item.tagline ? (
                  <Text className="mt-1 text-xs leading-4" style={{ color: theme.textSecondary }} numberOfLines={3}>
                    {item.tagline}
                  </Text>
                ) : null}
              </View>
              {onSavePress ? (
                <HeroButton
                  isIconOnly
                  size="sm"
                  variant="secondary"
                  accessibilityLabel={item.is_saved ? t('detail.unsave') : t('detail.save')}
                  onPress={onSavePress}
                  isDisabled={isSaving}
                  accessibilityState={{ busy: isSaving, disabled: isSaving }}
                  style={{ backgroundColor: withAlpha(primary, 0.12) }}
                >
                  {isSaving ? <Spinner size="sm" /> : <Ionicons name={item.is_saved ? 'heart' : 'heart-outline'} size={18} color={primary} />}
                </HeroButton>
              ) : null}
            </View>
          </View>
        </View>

        <View className="flex-row flex-wrap gap-1.5">
          <Chip size="sm" variant="secondary">
            <Ionicons name={priceChipIcon(item.price_type)} size={12} color={accent} />
            <Chip.Label>{price}</Chip.Label>
          </Chip>
          {item.condition ? (
            <Chip size="sm" variant="secondary">
              <Chip.Label>{t(`condition.${item.condition}`)}</Chip.Label>
            </Chip>
          ) : null}
          {item.category?.name ? (
            // Each category in its own colour, as on the website's category chips.
            <CategoryLabel
              label={item.category.name}
              colour={marketplaceCategoryColour(item.category.id) ?? colourForSeed(coverSeed.marketplaceCategory(item.category.slug || item.category.id), palette)}
              testID="marketplace-card-category"
            />
          ) : null}
          {inventory ? (
            <Chip size="sm" variant="secondary">
              <Ionicons name={inventory.icon} size={12} color={inventory.tone} />
              <Chip.Label style={{ color: readable(inventory.tone) }}>{t(inventory.labelKey, inventory.params)}</Chip.Label>
            </Chip>
          ) : null}
        </View>

        <View className="flex-row items-center justify-between gap-3">
          <View className="min-w-0 flex-1 flex-row items-center gap-2">
            <Avatar uri={item.user?.avatar_url} name={item.user?.name} size={28} />
            <View className="min-w-0 flex-1">
              <View className="flex-row items-center gap-1">
                <Text className="min-w-0 text-xs font-semibold" style={{ color: theme.text }} numberOfLines={1}>
                  {item.user?.name ?? t('common.seller')}
                </Text>
                {item.user?.is_verified ? <Ionicons name="shield-checkmark-outline" size={14} color={theme.success} /> : null}
              </View>
              <Text className="text-[11px] leading-4" style={{ color: theme.textMuted }} numberOfLines={1}>
                {item.location || t(`delivery_method.${item.delivery_method || 'other'}`)}
              </Text>
            </View>
          </View>
          <HeroButton
            size="sm"
            variant="secondary"
            className="shrink-0"
            accessibilityLabel={t('actions.viewListing', { title: item.title })}
            onPress={onPress}
          >
            <HeroButton.Label>{t('actions.view')}</HeroButton.Label>
          </HeroButton>
        </View>
      </HeroCard.Body>
    </HeroCard>
  );
}

/** The glyph beside the price label: gift for free, hammer for borrow & lend, tag otherwise. */
export function priceChipIcon(priceType: string | undefined): React.ComponentProps<typeof Ionicons>['name'] {
  if (priceType === 'free') return 'gift-outline';
  if (priceType === 'lend') return 'hammer-outline';
  return 'pricetag-outline';
}

function inventoryChip(item: MarketplaceListingItem): null | {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  labelKey: string;
  params?: Record<string, number>;
  tone: string;
} {
  const inventory = item.inventory_count;
  if (inventory === null || inventory === undefined) return null;
  if (inventory <= 0) {
    return { icon: 'close-circle-outline', labelKey: 'inventory.soldOut', tone: '#ef4444' };
  }
  if (item.low_stock_threshold !== null && item.low_stock_threshold !== undefined && inventory <= item.low_stock_threshold) {
    return { icon: 'alert-circle-outline', labelKey: 'inventory.low', params: { count: inventory }, tone: '#f59e0b' };
  }
  return { icon: 'cube-outline', labelKey: 'inventory.count', params: { count: inventory }, tone: '#64748b' };
}

/*
  🔴 Memoised because this renders once per row in a long list, and the screens holding
  those lists re-render on every filter change, refresh and pagination. Only `FeedItem` was
  memoised; the cards below it were not, so scrolling re-rendered every visible row on each
  parent update. Audit 2026-09-09, item 13.

  A shallow comparison is not enough on its own: the list screens pass inline callbacks,
  which are a new function identity every render, so the comparator ignores them and
  compares the fields the card actually draws. That is safe here only because those
  callbacks close over the row's own id and cannot go stale in a way the member can see.
*/
const MarketplaceListingCard = memo(MarketplaceListingCardRow, (prev, next) => prev.item === next.item);

export default MarketplaceListingCard;
