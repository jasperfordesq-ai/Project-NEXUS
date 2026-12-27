// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { memo } from 'react';
import { Text, View } from 'react-native';
import { Card as HeroCard, Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import type { MarketplaceListingItem } from '@/lib/api/marketplace';
import Avatar from '@/components/ui/Avatar';
import CategoryLabel from '@/components/ui/CategoryLabel';
import { Ionicons } from '@/components/ui/Icon';
import ItemCover from '@/components/ui/ItemCover';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import NativePressable from '@/components/ui/NativePressable';
import RemoteImage from '@/components/ui/RemoteImage';
import { Chip } from '@/components/ui/StatusChip';
import { useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { isForSale, marketplacePriceLabel, priceChipIcon } from '@/lib/marketplace/price';
import { useReadableAccent } from '@/lib/theme/accentForeground';
import { appSeed, colourForSeed, coverSeed } from '@/lib/theme/itemColours';
import { useCategoryListColours, useItemPalette } from '@/lib/theme/useItemColours';
import { formatDecimal } from '@/lib/utils/decimal';
import { formatRelativeTime } from '@/lib/utils/formatRelativeTime';
import { labelWithImageDescription } from '@/lib/utils/imageDescription';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';

// Moved to lib/marketplace/price.ts; the item page still asks for them here.
export { formatMarketplacePrice, priceChipIcon } from '@/lib/marketplace/price';

const TILE = { width: 76, height: 76, borderRadius: 12 } as const;
const SAVE_SIZE = 48;
const DELIVERY_METHODS = ['pickup', 'shipping', 'both', 'community_delivery'];

interface MarketplaceListingCardProps {
  item: MarketplaceListingItem;
  /** Left out: there is no page to open, so the card is not a button. */
  onPress?: () => void;
  /** Left out: no bookmark. The member's own items say "Yours" instead of having one. */
  onSavePress?: () => void;
  isSaving?: boolean;
}

function MarketplaceListingCardRow({ item, onPress, onSavePress, isSaving = false }: MarketplaceListingCardProps) {
  const { t } = useTranslation(['marketplace', 'members']);
  const { tenant } = useTenant();
  const theme = useTheme();
  const accent = useReadableAccent();
  const palette = useItemPalette();
  const categoryColour = useCategoryListColours('marketplace');

  const image = item.image ?? item.images?.[0];
  const imageUrl = resolveImageUrl(image?.thumbnail_url ?? image?.url);
  // The item's own colour, as on the website, where it has no photo.
  const cover = (
    <ItemCover
      colour={colourForSeed(appSeed.marketplaceItem(item.id), palette)}
      icon="bag-handle-outline"
      size="sm"
      style={TILE}
      testID="marketplace-card-cover"
    />
  );

  const price = marketplacePriceLabel(item, t, tenant?.currency);
  const priceColour = item.price_type === 'free' ? theme.success : theme.text;
  // Borrowing conditions matter before opening the item; otherwise the owner's own short line.
  const note = (item.price_type === 'lend' ? item.loan_terms : item.tagline)?.trim() || null;
  const condition = item.condition ? t(`condition.${item.condition}`) : null;
  // The number is sent to the seller only; everybody else hears no more than that few are left.
  const inStock = item.inventory_count ?? null;
  const isSoldOut = item.stock_status === 'sold_out' || (inStock !== null && inStock <= 0);
  const stock = item.is_available === false && !item.is_own ? t('card.gone')
    : !isForSale(item.price_type) ? null
      : isSoldOut ? t('inventory.soldOut')
        : inStock !== null && inStock > 1 ? t('detail.quantity', { count: inStock })
          : inStock === null && item.stock_status === 'low' ? t('card.fewLeft') : null;
  const distance = typeof item.distance_km !== 'number' ? null
    : item.distance_km < 1 ? t('members:nearby.underOneKm')
      : t('members:nearby.kmAway', { distance: formatDecimal(Math.round(item.distance_km)) });
  const place = item.location?.trim() || null;
  const delivery = DELIVERY_METHODS.includes(item.delivery_method) ? t(`delivery_method.${item.delivery_method}`) : null;
  const facts = [stock, condition, distance, place, delivery].filter(Boolean).join(' · ');

  // "Yours" says it on the member's own item; their name is the full one, only for themselves.
  const name = item.is_own ? null : item.user?.name?.trim() || null;
  const who = !name ? null
    : item.price_type === 'free' ? t('card.givenBy', { name })
      : item.price_type === 'lend' ? t('card.ownedBy', { name }) : name;
  const posted = item.created_at ? formatRelativeTime(item.created_at) : null;
  const canSave = Boolean(onSavePress) && !item.is_own;

  // The card is one button, so a screen reader reads this label and nothing inside it. The
  // photo's written description joins the title, and only when the photo is shown.
  const spoken = [
    imageUrl ? labelWithImageDescription(item.title, image?.alt_text) : item.title,
    item.is_own ? t('card.yours') : null, price, item.is_promoted ? t('card.featured') : null, item.category?.name,
    note, stock, condition, distance, place, delivery, who, name && item.user?.is_verified ? t('detail.verifiedSeller') : null, posted,
  ].filter(Boolean).join('. ');

  const face = (
    <View className="flex-row gap-3 p-3">
      {imageUrl ? <RemoteImage uri={imageUrl} style={TILE} fallback={cover} testID="marketplace-card-image" /> : cover}
      <View className="min-w-0 flex-1 gap-1">
        <Text
          className="text-base font-bold leading-6"
          style={{ color: theme.text }}
          numberOfLines={2}
          // A long German word breaks at a syllable rather than anywhere.
          android_hyphenationFrequency="normal"
        >
          {item.title}
        </Text>
        <View className="flex-row flex-wrap items-center gap-1.5">
          <View className="min-w-0 shrink flex-row items-center gap-1">
            <Ionicons name={priceChipIcon(item.price_type)} size={14} color={priceColour} />
            <Text className="min-w-0 shrink text-sm font-bold" style={{ color: priceColour }}>{price}</Text>
          </View>
          {item.is_promoted ? (
            <Chip size="sm" variant="soft" color="warning">
              <Chip.Label style={{ color: theme.warning }}>{t('card.featured')}</Chip.Label>
            </Chip>
          ) : null}
          {item.category?.name ? (
            // Each category in its own colour, as on the website's category chips.
            <CategoryLabel
              label={item.category.name}
              colour={categoryColour(item.category.id) ?? colourForSeed(coverSeed.marketplaceCategory(item.category.slug || item.category.id), palette)}
              testID="marketplace-card-category"
            />
          ) : null}
        </View>
        {note ? (
          <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={1}>{note}</Text>
        ) : null}
        {facts ? (
          <Text className="text-xs font-semibold leading-4" style={{ color: theme.textSecondary }} numberOfLines={2}>{facts}</Text>
        ) : null}
        <View className="min-h-6 flex-row items-center gap-2" style={canSave ? { paddingRight: SAVE_SIZE - 8 } : undefined}>
          {/* Decorative: the name is written beside it. */}
          {name ? <Avatar uri={item.user?.avatar_url} name={name} compact decorative /> : null}
          {name && item.user?.is_verified ? <Ionicons name="shield-checkmark-outline" size={14} color={theme.success} /> : null}
          <Text className="min-w-0 flex-1 text-xs" style={{ color: theme.textSecondary }} numberOfLines={1}>
            {[who, posted].filter(Boolean).join(' · ')}
          </Text>
          {item.is_own ? (
            <Chip size="sm" variant="secondary" testID="marketplace-card-yours">
              <Chip.Label>{t('card.yours')}</Chip.Label>
            </Chip>
          ) : null}
        </View>
      </View>
    </View>
  );

  return (
    <HeroCard
      variant="default"
      // 🔴 p-0 is load-bearing: the Card has its own padding.
      className="mb-2 overflow-hidden rounded-panel p-0"
      style={{ borderWidth: 1, borderColor: theme.borderSubtle }}
    >
      {onPress ? (
        <NativePressable className="w-full" onPress={onPress} accessibilityLabel={spoken} feedback="highlight" testID={`marketplace-item-${item.id}`}>{face}</NativePressable>
      ) : (
        <View accessible accessibilityLabel={spoken} testID={`marketplace-item-${item.id}`}>{face}</View>
      )}
      {/* 🔴 Beside the card's button, not inside it: VoiceOver cannot reach a button within a button. */}
      {canSave ? (
        <HeroButton
          isIconOnly
          size="sm"
          variant="ghost"
          onPress={onSavePress}
          isDisabled={isSaving}
          testID={`marketplace-save-${item.id}`}
          accessibilityLabel={[item.is_saved ? t('detail.unsave') : t('detail.save'), item.title].join('. ')}
          accessibilityState={{ selected: item.is_saved, busy: isSaving, disabled: isSaving }}
          style={{ position: 'absolute', right: 0, bottom: 0, width: SAVE_SIZE, height: SAVE_SIZE }}
        >
          {isSaving ? <Spinner size="sm" /> : (
            <Ionicons name={item.is_saved ? 'bookmark' : 'bookmark-outline'} size={20} color={item.is_saved ? accent : theme.textSecondary} />
          )}
        </HeroButton>
      ) : null}
    </HeroCard>
  );
}

/*
  🔴 Memoised because this renders once per row in a long list, and the screens holding those
  lists re-render on every filter change, refresh and page. They pass inline callbacks, a new
  function every time, so only what the card draws is compared: a callback closes over its own
  row and cannot go stale in a way the member can see.
*/
const MarketplaceListingCard = memo(MarketplaceListingCardRow, (prev, next) => (
  prev.item === next.item
  && Boolean(prev.isSaving) === Boolean(next.isSaving)
  && Boolean(prev.onPress) === Boolean(next.onPress)
  && Boolean(prev.onSavePress) === Boolean(next.onSavePress)
));

export default MarketplaceListingCard;
