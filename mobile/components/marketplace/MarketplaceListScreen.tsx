// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useState, type ReactNode } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Href } from 'expo-router';
import { useTranslation } from 'react-i18next';

import MarketplaceFiltersSheet from '@/components/marketplace/MarketplaceFiltersSheet';
import MarketplaceItemList from '@/components/marketplace/MarketplaceItemList';
import AccentIcon from '@/components/ui/AccentIcon';
import AppTopBar from '@/components/ui/AppTopBar';
import { Choice, ChoiceStrip } from '@/components/ui/ChoiceStrip';
import { Ionicons } from '@/components/ui/Icon';
import ListMessage from '@/components/ui/ListMessage';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import SearchInput from '@/components/ui/SearchInput';
import { getMarketplaceListings } from '@/lib/api/marketplace';
import { useDebounce } from '@/lib/hooks/useDebounce';
import { useTheme } from '@/lib/hooks/useTheme';
import { countFilters, filtersToQuery, hasPrices, NO_FILTERS, withType, type MarketplaceFilters } from '@/lib/marketplace/filters';
import { useMarketplaceCategories } from '@/lib/marketplace/useMarketplaceCategories';
import { useMarketplaceList } from '@/lib/marketplace/useMarketplaceList';
import { useMarketplaceSettings } from '@/lib/marketplace/useMarketplaceSettings';

/** What the list on screen was asked for. */
export interface MarketplaceSearch {
  query: string;
  filters: MarketplaceFilters;
  /** Words or choices have cut the list down. */
  isNarrowed: boolean;
}

interface MarketplaceListScreenProps {
  title: string;
  /** Back, when there is nowhere to go back to. */
  fallbackHref?: Href;
  /** A page of one type: categories take the place of the row of types. */
  type?: 'free' | 'lend';
  /** From a link. Give the screen a `key` made of them, so a second link starts afresh. */
  initialQuery?: string;
  initialFilters?: Partial<MarketplaceFilters>;
  searchPlaceholder?: string;
  /** The + in the top bar, and the button where there is nothing yet. Told which type is on show. */
  add: { label: string; onPress: (type: MarketplaceFilters['type']) => void };
  /** One more button at the end of the row of types ("Near me"). */
  stripTrailing?: ReactNode;
  /** Under the choices, scrolling with the list: doors, a link to another page. */
  header?: ReactNode | ((search: MarketplaceSearch) => ReactNode);
  /** Said when nobody has put anything here yet. */
  empty: { title: string; subtitle?: string };
}

/** The marketplace, free and borrow pages: search, choices, items. */
export default function MarketplaceListScreen({
  title, fallbackHref, type, initialQuery = '', initialFilters, searchPlaceholder, add, stripTrailing, header, empty,
}: MarketplaceListScreenProps) {
  const { t } = useTranslation(['marketplace', 'exchanges', 'common']);
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const { settings } = useMarketplaceSettings();
  const categories = useMarketplaceCategories();

  const start = { ...NO_FILTERS, type: type ?? NO_FILTERS.type };
  const [text, setText] = useState(initialQuery);
  const [filters, setFilters] = useState<MarketplaceFilters>(() => ({ ...start, ...initialFilters, type: type ?? initialFilters?.type ?? '' }));
  const [showFilters, setShowFilters] = useState(false);
  const query = useDebounce(text, 400).trim();

  const filterCount = countFilters(filters);
  const isNarrowed = query !== '' || filterCount > 0 || (!type && filters.type !== '');
  const freeIsOff = !settings.free_items && filters.type === 'free';
  const list = useMarketplaceList(
    JSON.stringify([query, filters]),
    (cursor) => getMarketplaceListings({
      ...filtersToQuery(filters),
      q: query,
      cursor,
      // Featured items come first only on the page as it opens.
      featured_first: !type && !isNarrowed,
    }),
    { enabled: !freeIsOff },
  );

  const clearFilters = useCallback(() => {
    // The type is chosen on the page itself, so clearing the sheet leaves All, Free, Borrow or For sale.
    setFilters((current) => ({ ...NO_FILTERS, type: hasPrices(current.type) && current.type !== '' ? 'sale' : current.type }));
  }, []);
  const clearAll = () => {
    setText('');
    setFilters(start);
  };

  const countLabel = list.items.length === 0 ? null
    : list.total !== null ? t('list.count', { count: list.total })
      : list.hasMore ? t('list.countOrMore', { shown: list.items.length }) : t('list.count', { count: list.items.length });

  const controls = (
    <View className="gap-2 pb-2">
      {/* At large text the count and the button cannot share a row. */}
      <View className={fontScale > 1.3 ? 'gap-2 px-4' : 'min-h-12 flex-row items-center justify-between gap-3 px-4'}>
        <Text testID="marketplace-count" accessibilityLiveRegion="polite" className="min-w-0 shrink text-sm" style={{ color: theme.textSecondary }}>
          {countLabel}
        </Text>
        <HeroButton
          size="sm"
          variant={filterCount > 0 ? 'primary' : 'secondary'}
          testID="marketplace-filters"
          onPress={() => setShowFilters(true)}
          style={{ minHeight: 48 }}
        >
          {filterCount > 0 ? <AccentIcon name="options-outline" size={15} /> : <Ionicons name="options-outline" size={15} color={theme.textMuted} />}
          <HeroButton.Label>
            {filterCount > 0 ? t('exchanges:filtersWithCount', { count: filterCount }) : t('exchanges:filters')}
          </HeroButton.Label>
        </HeroButton>
      </View>

      {type ? (
        categories.failed ? (
          <View className="flex-row px-4">
            <Choice label={t('exchanges:categoriesRetry')} icon="refresh-outline" selected={false} onPress={categories.reload} />
          </View>
        ) : categories.categories.length > 0 ? (
          <ChoiceStrip label={t('exchanges:category')}>
            <Choice
              label={t('filters.allCategories')}
              selected={filters.categoryId === null}
              onPress={() => setFilters((current) => ({ ...current, categoryId: null }))}
            />
            {categories.categories.map((category) => (
              <Choice
                key={category.id}
                testID={`marketplace-strip-category-${category.id}`}
                label={category.name}
                selected={filters.categoryId === category.id}
                onPress={() => setFilters((current) => ({ ...current, categoryId: category.id }))}
              />
            ))}
          </ChoiceStrip>
        ) : null
      ) : (
        <ChoiceStrip label={t('exchanges:type')} trailing={stripTrailing}>
          <Choice testID="marketplace-type-all" label={t('list.all')} selected={filters.type === ''} onPress={() => setFilters((current) => withType(current, ''))} />
          {settings.free_items ? (
            <Choice
              testID="marketplace-type-free"
              label={t('common.free')}
              icon="gift-outline"
              selected={filters.type === 'free'}
              onPress={() => setFilters((current) => withType(current, 'free'))}
            />
          ) : null}
          <Choice
            testID="marketplace-type-lend"
            label={t('actions.borrowLend')}
            icon="hammer-outline"
            selected={filters.type === 'lend'}
            onPress={() => setFilters((current) => withType(current, 'lend'))}
          />
          <Choice
            testID="marketplace-type-sale"
            label={t('list.forSale')}
            icon="pricetag-outline"
            selected={filters.type !== '' && hasPrices(filters.type)}
            onPress={() => setFilters((current) => withType(current, 'sale'))}
          />
        </ChoiceStrip>
      )}

      {typeof header === 'function' ? header({ query, filters, isNarrowed }) : header}
    </View>
  );

  const addButton = (
    <HeroButton size="sm" variant="primary" onPress={() => add.onPress(filters.type)} style={{ minHeight: 48 }}>
      <AccentIcon name="add" size={16} />
      <HeroButton.Label>{add.label}</HeroButton.Label>
    </HeroButton>
  );

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar
        title={title}
        backLabel={t('common:buttons.back')}
        fallbackHref={fallbackHref}
        rightAction={freeIsOff && type ? undefined : { accessibilityLabel: add.label, icon: 'add', onPress: () => add.onPress(filters.type) }}
      />
      {freeIsOff && type ? (
        <ListMessage icon="gift-outline" title={t('list.freeOffTitle')} subtitle={t('list.freeOffHint')} />
      ) : (
        <>
          <View className="px-4 pb-1">
            <SearchInput
              testID="marketplace-search"
              value={text}
              onChangeText={setText}
              placeholder={searchPlaceholder ?? t('search.placeholder')}
              clearLabel={t('search.clear')}
              returnKeyType="search"
              containerClassName="mb-0"
            />
          </View>
          <MarketplaceItemList
            testID="marketplace-items"
            list={list}
            header={controls}
            onRefresh={categories.reload}
            empty={
              freeIsOff ? (
                <ListMessage icon="gift-outline" title={t('list.freeOffTitle')} subtitle={t('list.freeOffHint')} />
              ) : isNarrowed ? (
                <ListMessage icon="search-outline" title={t('list.noMatchTitle')} subtitle={t('list.noMatchHint')}>
                  <HeroButton size="sm" variant="secondary" onPress={clearAll} style={{ minHeight: 48 }}>
                    <HeroButton.Label>{t('exchanges:clearFilters')}</HeroButton.Label>
                  </HeroButton>
                </ListMessage>
              ) : (
                <ListMessage icon="bag-handle-outline" title={empty.title} subtitle={empty.subtitle}>{addButton}</ListMessage>
              )
            }
          />
          <MarketplaceFiltersSheet
            visible={showFilters}
            onClose={() => setShowFilters(false)}
            filters={filters}
            onChange={setFilters}
            onClear={clearFilters}
            categories={categories}
            hasWords={query !== ''}
          />
        </>
      )}
    </SafeAreaView>
  );
}
