// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useState } from 'react';
import { Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';

import MarketplaceListScreen from '@/components/marketplace/MarketplaceListScreen';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import AppTopBar from '@/components/ui/AppTopBar';
import ListMessage from '@/components/ui/ListMessage';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { withRouteGate } from '@/components/withRouteGate';
import { describeApiError } from '@/lib/api/describeApiError';
import { getMarketplaceCategories, type MarketplaceCategory } from '@/lib/api/marketplace';
import { useTheme } from '@/lib/hooks/useTheme';
import { firstParam, openNewMarketplaceItem, readMarketplaceParams } from '@/lib/navigation/marketplaceParams';

const MARKETPLACE = '/(modals)/marketplace' as Href;

function MarketplaceCategoryRoute() {
  return (
    <ModalErrorBoundary>
      <MarketplaceCategoryScreen />
    </ModalErrorBoundary>
  );
}

/**
 * The marketplace opened on one category. The app gives its number and name; a shared link
 * gives only the website's slug, which the list of categories turns into a number.
 */
function MarketplaceCategoryScreen() {
  const { t } = useTranslation(['marketplace', 'common']);
  const theme = useTheme();
  const params = useLocalSearchParams<{ id?: string; slug?: string; name?: string }>();
  const slug = firstParam(params.slug);
  const givenId = Number(firstParam(params.id));
  const [categories, setCategories] = useState<MarketplaceCategory[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (isWanted: () => boolean = () => true) => {
    setError(null);
    try {
      const { data } = await getMarketplaceCategories();
      if (isWanted()) setCategories(data ?? []);
    } catch (err) {
      if (isWanted()) setError(describeApiError(err, t('category.unableToLoad')));
    }
  }, [t]);
  useEffect(() => {
    let isWanted = true;
    void load(() => isWanted);
    return () => { isWanted = false; };
  }, [load]);

  const linkedId = givenId > 0 ? givenId : categories?.find((category) => category.slug === slug)?.id;

  if (!linkedId) {
    const isMissing = categories !== null || (!slug && !error);
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('category.title')} backLabel={t('common:buttons.back')} fallbackHref={MARKETPLACE} />
        {isMissing ? (
          <ListMessage icon="pricetag-outline" title={t('category.notFound')} subtitle={t('category.notFoundHint')}>
            <HeroButton size="sm" variant="primary" onPress={() => router.replace(MARKETPLACE)} style={{ minHeight: 48 }}>
              <HeroButton.Label>{t('actions.browse')}</HeroButton.Label>
            </HeroButton>
          </ListMessage>
        ) : error ? (
          <ListMessage icon="warning-outline" iconColor={theme.error} subtitle={error}>
            <HeroButton size="sm" variant="primary" onPress={() => void load()} style={{ minHeight: 48 }}>
              <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
            </HeroButton>
          </ListMessage>
        ) : <LoadingSpinner />}
      </SafeAreaView>
    );
  }

  const start = readMarketplaceParams(params);
  const nameOf = (id: number | null) => (
    categories?.find((category) => category.id === id)?.name ?? (id === linkedId ? firstParam(params.name) : undefined)
  );
  return (
    <MarketplaceListScreen
      key={JSON.stringify(params)}
      title={t('title')}
      fallbackHref={MARKETPLACE}
      initialQuery={start.query}
      initialFilters={{ ...start.filters, categoryId: linkedId }}
      add={{ label: t('actions.add'), onPress: openNewMarketplaceItem }}
      // Follows the choice: another category, or none, can be picked under Filters.
      header={({ filters }) => {
        const name = nameOf(filters.categoryId);
        return name ? (
          <Text accessibilityRole="header" className="px-4 text-lg font-bold" style={{ color: theme.text }}>{name}</Text>
        ) : null;
      }}
      empty={{ title: t('empty.title'), subtitle: t('empty.subtitle') }}
    />
  );
}

export default withRouteGate(MarketplaceCategoryRoute, 'marketplace-category');
