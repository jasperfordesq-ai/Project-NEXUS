// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';

import BottomSheet from '@/components/ui/BottomSheet';
import { Choice } from '@/components/ui/ChoiceStrip';
import ChoiceChips, { toOptions } from '@/components/ui/ChoiceChips';
import Input from '@/components/ui/Input';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import type { MarketplaceCondition, MarketplaceDeliveryMethod, MarketplacePriceType } from '@/lib/api/marketplace';
import { useDebounce } from '@/lib/hooks/useDebounce';
import {
  countFilters,
  hasPrices,
  withType,
  type MarketplaceFilters,
  type MarketplacePostedWithin,
  type MarketplaceSort,
} from '@/lib/marketplace/filters';
import type { MarketplaceCategoriesState } from '@/lib/marketplace/useMarketplaceCategories';
import { useMarketplaceSettings } from '@/lib/marketplace/useMarketplaceSettings';
import { parseDecimalInput } from '@/lib/utils/decimal';

const PRICE_TYPES: readonly MarketplacePriceType[] = ['fixed', 'negotiable', 'contact'];
const CONDITIONS: readonly MarketplaceCondition[] = ['new', 'like_new', 'good', 'fair', 'poor'];
const TYPING_PAUSE_MS = 600;

interface MarketplaceFiltersSheetProps {
  visible: boolean;
  onClose: () => void;
  filters: MarketplaceFilters;
  /** Called at each choice; for a price, once the member stops typing. */
  onChange: (update: (current: MarketplaceFilters) => MarketplaceFilters) => void;
  onClear: () => void;
  categories: MarketplaceCategoriesState;
  /** Words are being searched for, so the best match can come first. */
  hasWords: boolean;
}

/** The choices behind the Filters button. Each takes effect at once, on the list behind. */
export default function MarketplaceFiltersSheet({ visible, onClose, filters, onChange, onClear, categories, hasWords }: MarketplaceFiltersSheetProps) {
  const { t } = useTranslation(['marketplace', 'exchanges', 'common']);
  const { settings } = useMarketplaceSettings();
  const price = usePriceRange(filters, onChange);

  const set = (choice: Partial<MarketplaceFilters>) => onChange((current) => ({ ...current, ...choice }));
  const deliveries: (MarketplaceDeliveryMethod | '')[] = [
    '', 'pickup',
    ...(settings.shipping ? ['shipping', 'both'] as const : []),
    ...(settings.community_delivery ? ['community_delivery'] as const : []),
  ];
  const sorts: Record<MarketplaceSort, string> = {
    '': t('filterSheet.bestMatch'),
    newest: t('exchanges:sort.newest'),
    price_asc: t('filterSheet.cheapestFirst'),
    price_desc: t('filterSheet.dearestFirst'),
    popular: t('filterSheet.popular'),
  };
  const posted: Record<MarketplacePostedWithin, string> = {
    '': t('exchanges:posted.any'),
    '1': t('exchanges:posted.today'),
    '7': t('exchanges:posted.week'),
    '30': t('exchanges:posted.month'),
  };
  const priced = hasPrices(filters.type);
  const hasChoices = countFilters(filters) > 0 || price.min !== '' || price.max !== '';

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      scrollable
      title={t('exchanges:filters')}
      testID="marketplace-filters-sheet"
      footer={
        <View className="flex-row flex-wrap gap-2">
          {hasChoices ? (
            <HeroButton
              variant="secondary"
              testID="marketplace-filters-clear"
              style={{ flexGrow: 1, minHeight: 48 }}
              onPress={() => { price.clear(); onClear(); }}
            >
              <HeroButton.Label>{t('exchanges:clearFilters')}</HeroButton.Label>
            </HeroButton>
          ) : null}
          <HeroButton variant="primary" testID="marketplace-filters-done" style={{ flexGrow: 1, minHeight: 48 }} onPress={onClose}>
            <HeroButton.Label>{t('common:buttons.done')}</HeroButton.Label>
          </HeroButton>
        </View>
      }
    >
      <View className="gap-5">
        <ChoiceChips
          label={t('exchanges:sort.label')}
          testID="marketplace-sort"
          options={toOptions<MarketplaceSort>(
            [...(hasWords ? ['' as const] : []), 'newest', ...(priced ? ['price_asc', 'price_desc'] as const : []), 'popular'],
            (value) => sorts[value],
          )}
          // Without words, newest first is what the list does anyway, so it counts as not chosen.
          selected={filters.sort || (hasWords ? '' : 'newest')}
          onSelect={(value) => set({ sort: value === 'newest' && !hasWords ? '' : value })}
        />
        {categories.failed ? (
          <View className="flex-row">
            <Choice label={t('exchanges:categoriesRetry')} icon="refresh-outline" selected={false} onPress={categories.reload} />
          </View>
        ) : categories.categories.length > 0 ? (
          <ChoiceChips
            label={t('exchanges:category')}
            testID="marketplace-category"
            options={[
              { value: '', label: t('filters.allCategories') },
              ...categories.categories.map((category) => ({ value: String(category.id), label: category.name })),
            ]}
            selected={filters.categoryId === null ? '' : String(filters.categoryId)}
            onSelect={(value) => set({ categoryId: value === '' ? null : Number(value) })}
          />
        ) : null}
        {priced ? (
          <>
            <ChoiceChips<MarketplacePriceType | ''>
              label={t('filterSheet.priceType')}
              testID="marketplace-price-type"
              options={[
                { value: '', label: t('filters.priceType.all') },
                ...toOptions(PRICE_TYPES, (value) => t(`filters.priceType.${value}`)),
              ]}
              selected={PRICE_TYPES.includes(filters.type as MarketplacePriceType) ? filters.type as MarketplacePriceType : ''}
              onSelect={(value) => onChange((current) => withType(current, value || (current.type === '' ? '' : 'sale')))}
            />
            <View className="flex-row flex-wrap gap-3">
              <Input
                label={t('advancedSearch.priceMin')}
                testID="marketplace-price-min"
                value={price.min}
                onChangeText={price.setMin}
                keyboardType="decimal-pad"
                containerClassName="min-w-32 flex-1"
              />
              <Input
                label={t('advancedSearch.priceMax')}
                testID="marketplace-price-max"
                value={price.max}
                onChangeText={price.setMax}
                keyboardType="decimal-pad"
                containerClassName="min-w-32 flex-1"
                error={price.isWrong ? t('filterSheet.priceInvalid') : undefined}
              />
            </View>
          </>
        ) : null}
        <ChoiceChips
          selectionMode="multiple"
          label={t('advancedSearch.condition')}
          testID="marketplace-condition"
          options={toOptions(CONDITIONS, (value) => t(`condition.${value}`))}
          selected={filters.conditions}
          onSelectionChange={(conditions) => set({ conditions })}
        />
        <ChoiceChips
          label={t('advancedSearch.delivery')}
          testID="marketplace-delivery"
          options={toOptions(deliveries, (value) => (value ? t(`delivery_method.${value}`) : t('advancedSearch.anyDelivery')))}
          selected={filters.delivery}
          onSelect={(delivery) => set({ delivery })}
        />
        <ChoiceChips
          label={t('exchanges:posted.label')}
          testID="marketplace-posted"
          options={toOptions(['', '1', '7', '30'], (value: MarketplacePostedWithin) => posted[value])}
          selected={filters.postedWithin}
          onSelect={(postedWithin) => set({ postedWithin })}
        />
      </View>
    </BottomSheet>
  );
}

/** A typed price: null for none (or 0, which limits nothing), undefined when it is not a price. */
function readPrice(text: string): number | null | undefined {
  if (text.trim() === '') return null;
  const value = parseDecimalInput(text);
  if (value === null || value < 0) return undefined;
  return value || null;
}

/**
 * The two price boxes. What is typed stays as typed ("12,50"); the choice changes only when the
 * member pauses, and only for a range that makes sense.
 */
function usePriceRange(filters: MarketplaceFilters, onChange: MarketplaceFiltersSheetProps['onChange']) {
  const { priceMin, priceMax } = filters;
  const [typed, setTyped] = useState({ min: asText(priceMin), max: asText(priceMax) });
  const settled = useDebounce(typed, TYPING_PAUSE_MS);
  const min = readPrice(settled.min);
  const max = readPrice(settled.max);
  const isWrong = min === undefined || max === undefined || (min !== null && max !== null && min > max);

  // Only the member's own typing is sent. `settled` changes identity with each pause.
  useEffect(() => {
    if (isWrong) return;
    onChange((current) => (
      !hasPrices(current.type) || (current.priceMin === min && current.priceMax === max)
        ? current
        : { ...current, priceMin: min, priceMax: max }
    ));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled]);

  // Cleared or set somewhere else (another type chosen, a link followed): the boxes follow.
  useEffect(() => {
    setTyped((current) => (
      readPrice(current.min) === priceMin && readPrice(current.max) === priceMax
        ? current
        : { min: asText(priceMin), max: asText(priceMax) }
    ));
  }, [priceMin, priceMax]);

  return {
    ...typed,
    isWrong,
    setMin: (value: string) => setTyped((current) => ({ ...current, min: value })),
    setMax: (value: string) => setTyped((current) => ({ ...current, max: value })),
    clear: () => setTyped({ min: '', max: '' }),
  };
}

function asText(price: number | null): string {
  return price === null ? '' : String(price);
}
