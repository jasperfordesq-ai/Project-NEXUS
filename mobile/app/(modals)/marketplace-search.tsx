// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';

import MarketplaceListScreen, { type MarketplaceSearch } from '@/components/marketplace/MarketplaceListScreen';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import { useAppToast } from '@/components/ui/AppToast';
import BottomSheet from '@/components/ui/BottomSheet';
import Door from '@/components/ui/Door';
import Input from '@/components/ui/Input';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { withRouteGate } from '@/components/withRouteGate';
import { describeApiError } from '@/lib/api/describeApiError';
import { createMarketplaceSavedSearch } from '@/lib/api/marketplace';
import { marketplaceParams, openNewMarketplaceItem, readMarketplaceParams } from '@/lib/navigation/marketplaceParams';

const MAX_NAME = 100;

function MarketplaceSearchRoute() {
  return (
    <ModalErrorBoundary>
      <MarketplaceSearchScreen />
    </ModalErrorBoundary>
  );
}

function MarketplaceSearchScreen() {
  const { t } = useTranslation('marketplace');
  const params = useLocalSearchParams<{
    q?: string; category_id?: string; price_min?: string; price_max?: string; price_type?: string;
    condition?: string; delivery_method?: string; posted_within?: string; sort?: string;
  }>();
  const start = readMarketplaceParams(params);

  return (
    <MarketplaceListScreen
      key={JSON.stringify(params)}
      title={t('advancedSearch.title')}
      fallbackHref={'/(modals)/marketplace' as Href}
      initialQuery={start.query}
      initialFilters={start.filters}
      add={{ label: t('actions.add'), onPress: openNewMarketplaceItem }}
      header={(search) => (search.isNarrowed ? <SaveSearch search={search} /> : null)}
      empty={{ title: t('empty.title'), subtitle: t('empty.subtitle') }}
    />
  );
}

/** Keeps the words and choices under a name, to be run again from Saved. */
function SaveSearch({ search }: { search: MarketplaceSearch }) {
  const { t } = useTranslation(['marketplace', 'common']);
  const { show } = useAppToast();
  const [isOpen, setIsOpen] = useState(false);
  const [name, setName] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  async function save() {
    if (isSaving || !name.trim()) return;
    setIsSaving(true);
    const { q, ...filters } = marketplaceParams(search.query, search.filters);
    try {
      await createMarketplaceSavedSearch({ name: name.trim(), search_query: q ?? null, filters });
      setIsOpen(false);
      show({ title: t('saveSearch.saved'), description: t('saveSearch.savedHint'), variant: 'success' });
    } catch (err) {
      show({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('saveSearch.failed')), variant: 'danger' });
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <View className="flex-row px-4">
      <Door
        testID="marketplace-save-search"
        icon="bookmark-outline"
        label={t('saveSearch.open')}
        onPress={() => { setName(search.query.slice(0, MAX_NAME)); setIsOpen(true); }}
      />
      <BottomSheet visible={isOpen} onClose={() => setIsOpen(false)} title={t('saveSearch.open')} scrollable>
        <View className="gap-3">
          <Input
            testID="marketplace-save-search-name"
            containerClassName="w-full"
            label={t('saveSearch.name')}
            value={name}
            onChangeText={setName}
            maxLength={MAX_NAME}
            returnKeyType="done"
            onSubmitEditing={() => void save()}
          />
          <HeroButton
            testID="marketplace-save-search-confirm"
            variant="primary"
            isDisabled={isSaving || !name.trim()}
            onPress={() => void save()}
            style={{ minHeight: 48 }}
          >
            <HeroButton.Label>{t('common:buttons.save')}</HeroButton.Label>
          </HeroButton>
        </View>
      </BottomSheet>
    </View>
  );
}

export default withRouteGate(MarketplaceSearchRoute, 'marketplace-search');
