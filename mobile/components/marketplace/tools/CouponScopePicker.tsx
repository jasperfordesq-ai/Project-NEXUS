// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import type { CouponAppliesTo } from '@/components/marketplace/tools/couponForm';
import ChoiceChips from '@/components/ui/ChoiceChips';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import {
  getMarketplaceCategories,
  getMyMarketplaceListings,
  marketplaceHasMore,
  marketplaceNextCursor,
  type MarketplaceListingItem,
} from '@/lib/api/marketplace';
import { useApi } from '@/lib/hooks/useApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';

interface PickerProps {
  selected: number[];
  onChange: (ids: number[]) => void;
}

/** Which of the seller's items, or which categories, a coupon counts for. */
export default function CouponScopePicker({ scope, ...props }: PickerProps & { scope: CouponAppliesTo }) {
  return scope === 'listing_ids' ? <ItemPicker {...props} /> : <CategoryPicker {...props} />;
}

function Choices({ label, rows, selected, onChange }: PickerProps & { label: string; rows: { id: number; name: string }[] }) {
  // An item that is no longer on sale has no chip here. It stays chosen, as it was saved.
  return (
    <ChoiceChips
      selectionMode="multiple"
      label={label}
      options={rows.map((row) => ({ value: String(row.id), label: row.name }))}
      selected={selected.map(String)}
      onSelectionChange={(values) => onChange(values.map(Number))}
      testID="coupon-scope"
    />
  );
}

function ItemPicker(props: PickerProps) {
  const { t } = useTranslation(['marketplace', 'common']);
  const { user } = useAuth();
  const items = usePaginatedApi<MarketplaceListingItem, Awaited<ReturnType<typeof getMyMarketplaceListings>>>(
    (cursor) => getMyMarketplaceListings(cursor, user?.id, 'active'),
    (response) => ({ items: response.data, cursor: marketplaceNextCursor(response), hasMore: marketplaceHasMore(response) }),
    [user?.id],
  );
  if (items.items.length === 0) {
    if (items.isLoading) return <LoadingSpinner />;
    if (items.error) return <ErrorState subtitle={items.error} onRetry={items.refresh} />;
    return <EmptyState icon="bag-handle-outline" title={t('tools.coupons.noItems')} />;
  }
  return (
    <View className="gap-2">
      <Choices {...props} label={t('tools.coupons.items')} rows={items.items.map((item) => ({ id: item.id, name: item.title }))} />
      {items.hasMore ? (
        <HeroButton size="sm" variant="secondary" onPress={items.loadMore} isDisabled={items.isLoadingMore}>
          <HeroButton.Label>{t('common:buttons.loadMore')}</HeroButton.Label>
        </HeroButton>
      ) : null}
    </View>
  );
}

function CategoryPicker(props: PickerProps) {
  const { t } = useTranslation('marketplace');
  const categories = useApi(() => getMarketplaceCategories(), []);
  if (!categories.data) {
    return categories.error
      ? <ErrorState subtitle={categories.error} onRetry={categories.refresh} />
      : <LoadingSpinner />;
  }
  return <Choices {...props} label={t('tools.coupons.categories')} rows={categories.data.data} />;
}
