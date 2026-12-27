// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Ionicons } from '@/components/ui/Icon';
import { Card as HeroCard, CloseButton, Surface, Text } from 'heroui-native';
import { Chip } from '@/components/ui/StatusChip';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useTranslation } from 'react-i18next';

import ModeTabs from '@/components/marketplace/ModeTabs';
import { RowButton } from '@/components/marketplace/tools/shared';
import MarketplaceListingCard from '@/components/marketplace/MarketplaceListingCard';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import { useConfirm } from '@/components/ui/useConfirm';
import BottomSheet from '@/components/ui/BottomSheet';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import Input from '@/components/ui/Input';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import Toggle from '@/components/ui/Toggle';
import {
  createMarketplaceCollection,
  deleteMarketplaceCollection,
  deleteMarketplaceSavedSearch,
  getMarketplaceCollectionItems,
  getMarketplaceCollections,
  getMarketplaceSavedSearches,
  marketplaceHasMore,
  marketplaceNextCursor,
  removeMarketplaceCollectionItem,
  type MarketplaceCollection,
  type MarketplaceCollectionItem,
  type MarketplaceSavedSearch,
} from '@/lib/api/marketplace';
import { useApi } from '@/lib/hooks/useApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useRefreshOnReturn } from '@/lib/marketplace/useRefreshOnReturn';
import { withAlpha } from '@/lib/utils/color';
import { describeApiError } from '@/lib/api/describeApiError';
import { useReadableColour } from '@/lib/theme/accentForeground';
import AccentIcon from '@/components/ui/AccentIcon';
import { withRouteGate } from '@/components/withRouteGate';

type TabKey = 'collections' | 'saved';

function routeTab(value: string | string[] | undefined): TabKey {
  return value === 'saved' || value === 'searches' ? 'saved' : 'collections';
}

function MarketplaceCollectionsRoute() {
  return (
    <ModalErrorBoundary>
      <MarketplaceCollectionsScreen />
    </ModalErrorBoundary>
  );
}

function MarketplaceCollectionsScreen() {
  const { t } = useTranslation(['marketplace', 'common', 'auth']);
  const { hasFeature } = useTenant();
  const { isAuthenticated, isLoading: isAuthLoading } = useAuth();
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const params = useLocalSearchParams<{ tab?: string }>();
  const currentRouteTab = routeTab(params.tab);
  const [tab, setTab] = useState<TabKey>(currentRouteTab);
  const [selectedCollection, setSelectedCollection] = useState<MarketplaceCollection | null>(null);
  const [items, setItems] = useState<MarketplaceCollectionItem[]>([]);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newIsPublic, setNewIsPublic] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [isLoadingItems, setIsLoadingItems] = useState(false);
  const [itemsError, setItemsError] = useState<string | null>(null);

  // Read apart, so that one failing does not empty the other.
  const canLoad = hasFeature('marketplace') && !isAuthLoading && isAuthenticated;
  const collections = useApi(() => getMarketplaceCollections(), [], { enabled: canLoad });
  const searches = useApi(() => getMarketplaceSavedSearches(), [], { enabled: canLoad });
  const { refresh: refreshCollections } = collections;
  const { refresh: refreshSearches } = searches;
  useRefreshOnReturn(() => {
    refreshCollections();
    refreshSearches();
  });

  useEffect(() => {
    if (params.tab !== undefined) {
      setTab(currentRouteTab);
    }
  }, [currentRouteTab, params.tab]);

  // Opening another collection (or going back) starts a new generation; a late answer
  // for an earlier collection must never land under the one now on screen.
  const itemsGenerationRef = useRef(0);
  const [itemsCursor, setItemsCursor] = useState<string | null>(null);
  const [isLoadingMoreItems, setIsLoadingMoreItems] = useState(false);

  async function openCollection(collection: MarketplaceCollection) {
    const generation = ++itemsGenerationRef.current;
    setSelectedCollection(collection);
    setIsLoadingItems(true);
    setItemsError(null);
    setItems([]);
    setItemsCursor(null);
    try {
      const response = await getMarketplaceCollectionItems(collection.id, null, 50);
      if (generation !== itemsGenerationRef.current) return;
      setItems(response.data);
      // The server pages collections; without the cursor, items after the first 50 never appeared.
      setItemsCursor(marketplaceHasMore(response) ? marketplaceNextCursor(response) : null);
    } catch (err) {
      if (generation !== itemsGenerationRef.current) return;
      setItemsError(describeApiError(err, t('collections.itemsLoadFailed')));
    } finally {
      if (generation === itemsGenerationRef.current) setIsLoadingItems(false);
    }
  }

  async function loadMoreItems() {
    const collection = selectedCollection;
    const cursor = itemsCursor;
    if (!collection || !cursor || isLoadingMoreItems) return;
    const generation = itemsGenerationRef.current;
    setIsLoadingMoreItems(true);
    try {
      const response = await getMarketplaceCollectionItems(collection.id, cursor, 50);
      if (generation !== itemsGenerationRef.current) return;
      setItems((current) => {
        const seen = new Set(current.map((entry) => entry.listing.id));
        return [...current, ...response.data.filter((entry) => !seen.has(entry.listing.id))];
      });
      setItemsCursor(marketplaceHasMore(response) ? marketplaceNextCursor(response) : null);
    } catch (err) {
      if (generation !== itemsGenerationRef.current) return;
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('collections.itemsLoadFailed')), variant: 'danger' });
    } finally {
      if (generation === itemsGenerationRef.current) setIsLoadingMoreItems(false);
    }
  }

  function closeCollection() {
    itemsGenerationRef.current += 1;
    setSelectedCollection(null);
    setIsLoadingItems(false);
    setIsLoadingMoreItems(false);
  }

  async function removeItem(item: MarketplaceCollectionItem) {
    if (!selectedCollection) return;
    try {
      await removeMarketplaceCollectionItem(selectedCollection.id, item.listing.id);
      setItems((current) => current.filter((entry) => entry.listing.id !== item.listing.id));
      refreshCollections();
      setSelectedCollection((current) => current ? { ...current, item_count: Math.max(0, current.item_count - 1) } : current);
    } catch (err) {
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('collections.removeItemFailed')), variant: 'danger' });
    }
  }

  function deleteCollection(collection: MarketplaceCollection) {
    confirm({
      title: t('collections.deleteTitle'),
      message: t('collections.deleteMessage', { name: collection.name }),
      confirmLabel: t('tools.delete'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        try {
          await deleteMarketplaceCollection(collection.id);
          closeCollection();
          refreshCollections();
        } catch (err) {
          showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('collections.deleteFailed')), variant: 'danger' });
        }
      },
    });
  }

  function deleteSavedSearch(search: MarketplaceSavedSearch) {
    confirm({
      title: t('savedSearches.deleteTitle'),
      message: t('savedSearches.deleteMessage', { name: search.name }),
      confirmLabel: t('tools.delete'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        try {
          await deleteMarketplaceSavedSearch(search.id);
          refreshSearches();
        } catch (err) {
          showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('savedSearches.deleteFailed')), variant: 'danger' });
        }
      },
    });
  }

  async function createCollection() {
    const name = newName.trim();
    if (!name) {
      showToast({ title: t('common:errors.alertTitle'), description: t('collections.nameRequired'), variant: 'warning' });
      return;
    }
    setIsCreating(true);
    try {
      await createMarketplaceCollection({
        name,
        description: newDescription.trim() || null,
        is_public: newIsPublic,
      });
      refreshCollections();
      setNewName('');
      setNewDescription('');
      setNewIsPublic(false);
      setIsCreateOpen(false);
    } catch (err) {
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('collections.createFailed')), variant: 'danger' });
    } finally {
      setIsCreating(false);
    }
  }

  function runSavedSearch(search: MarketplaceSavedSearch) {
    const params: Record<string, string> = {};
    if (search.search_query) params.q = search.search_query;
    if (search.filters) {
      Object.entries(search.filters).forEach(([key, value]) => {
        if (value !== null && value !== undefined && value !== '') {
          params[key] = Array.isArray(value) ? value.join(',') : String(value);
        }
      });
    }
    router.push({ pathname: '/(modals)/marketplace-search', params } as unknown as Href);
  }

  if (!hasFeature('marketplace')) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('collections.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace' as Href} />
        <EmptyState icon="folder-open-outline" title={t('featureGate.title')} subtitle={t('featureGate.description')} />
      </SafeAreaView>
    );
  }

  if (isAuthLoading) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('collections.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace' as Href} />
        <View className="py-16"><LoadingSpinner /></View>
      </SafeAreaView>
    );
  }

  if (!isAuthenticated) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('collections.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace' as Href} />
        <EmptyState
          icon="folder-open-outline"
          title={t('collections.signInTitle')}
          subtitle={t('collections.signInHint')}
          actionLabel={t('auth:login.submit')}
          onAction={() => router.push('/(auth)/login' as Href)}
        />
      </SafeAreaView>
    );
  }

  if (selectedCollection) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={selectedCollection.name} backLabel={t('common:back')} onBack={closeCollection} fallbackHref={'/(modals)/marketplace-collections' as Href} />
        <FlatList
          data={items}
          keyExtractor={(item) => `${selectedCollection.id}-${item.listing.id}`}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 132 }}
          ListHeaderComponent={
            <HeroCard className="mb-3 overflow-hidden rounded-panel p-0">
              <View className="h-1.5" style={{ backgroundColor: primary }} />
              <HeroCard.Body className="gap-3 p-4">
                <Text className="text-2xl font-bold" style={{ color: theme.text }}>{selectedCollection.name}</Text>
                {selectedCollection.description ? (
                  <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{selectedCollection.description}</Text>
                ) : null}
                <View className="flex-row flex-wrap gap-2">
                  <Chip size="sm" variant="secondary"><Chip.Label>{t('collections.count', { count: selectedCollection.item_count })}</Chip.Label></Chip>
                  <Chip size="sm" variant="secondary"><Chip.Label>{selectedCollection.is_public ? t('collections.public') : t('collections.private')}</Chip.Label></Chip>
                </View>
                <HeroButton variant="secondary" onPress={() => deleteCollection(selectedCollection)}>
                  <Ionicons name="trash-outline" size={16} color={theme.error} />
                  <HeroButton.Label>{t('collections.delete')}</HeroButton.Label>
                </HeroButton>
              </HeroCard.Body>
            </HeroCard>
          }
          renderItem={({ item }) => (
            <View>
              <MarketplaceListingCard
                item={item.listing}
                onPress={() => router.push({ pathname: '/(modals)/marketplace-detail', params: { id: String(item.listing.id) } } as unknown as Href)}
              />
              <HeroButton className="-mt-2 mb-3" variant="secondary" accessibilityLabel={`${t('collections.removeItem')}: ${item.listing.title}`} onPress={() => void removeItem(item)}>
                <Ionicons name="trash-outline" size={16} color={theme.error} />
                <HeroButton.Label>{t('collections.removeItem')}</HeroButton.Label>
              </HeroButton>
            </View>
          )}
          ListFooterComponent={itemsCursor ? (
            <HeroButton className="mb-4" variant="secondary" isDisabled={isLoadingMoreItems} onPress={() => void loadMoreItems()}>
              <HeroButton.Label>{t('common:buttons.loadMore')}</HeroButton.Label>
            </HeroButton>
          ) : null}
          ListEmptyComponent={isLoadingItems ? <View className="py-16"><LoadingSpinner /></View> : itemsError ? (
            <ErrorState subtitle={itemsError} onRetry={() => void openCollection(selectedCollection)} testID="marketplace-collection-error" />
          ) : (
            <EmptyState icon="folder-open-outline" title={t('collections.emptyItems')} subtitle={t('collections.emptyItemsHint')} />
          )}
        />
        {confirmDialog}
      </SafeAreaView>
    );
  }

  const shown = tab === 'collections' ? collections : searches;
  const collectionRows = collections.data?.data ?? [];
  const searchRows = searches.data?.data ?? [];

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar title={t('collections.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace' as Href} />

      <FlatList
        data={tab === 'collections' ? collectionRows : []}
        keyExtractor={(item) => String(item.id)}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 132 }}
        refreshControl={<RefreshControl refreshing={shown.isLoading && shown.data !== null} onRefresh={shown.refresh} />}
        ListHeaderComponent={
          <View>
            <View className="mb-3 gap-3">
              <ModeTabs
                options={[
                  { value: 'collections', label: t('collections.collectionsTab') },
                  { value: 'saved', label: t('collections.savedTab') },
                ]}
                selected={tab}
                onSelect={setTab}
              />
              {tab === 'collections' ? (
                <HeroButton variant="primary" onPress={() => setIsCreateOpen(true)}>
                  <AccentIcon name="add-outline" size={16} />
                  <HeroButton.Label>{t('collections.create')}</HeroButton.Label>
                </HeroButton>
              ) : null}
            </View>

            {shown.data ? <RefreshFailedNotice error={shown.error} onRetry={shown.refresh} isRetrying={shown.isLoading} /> : null}
            {tab === 'saved' ? (
              <View className="gap-3">
                {searchRows.map((search) => (
                  <SavedSearchRow key={search.id} search={search} onRun={() => runSavedSearch(search)} onDelete={() => deleteSavedSearch(search)} />
                ))}
                {searches.data && searchRows.length === 0 ? (
                  <EmptyState icon="search-outline" title={t('savedSearches.empty')} subtitle={t('savedSearches.emptyHint')} actionLabel={t('savedSearches.search')} onAction={() => router.push('/(modals)/marketplace-search' as Href)} />
                ) : null}
              </View>
            ) : null}
          </View>
        }
        renderItem={({ item }) => <CollectionRow collection={item} onPress={() => void openCollection(item)} />}
        ListEmptyComponent={
          !shown.data ? (
            shown.error
              ? <ErrorState subtitle={shown.error} onRetry={shown.refresh} testID="marketplace-collections-error" />
              : <View className="py-16"><LoadingSpinner /></View>
          ) : tab === 'collections' ? (
            <EmptyState
              icon="folder-open-outline"
              title={t('collections.empty')}
              subtitle={t('collections.emptyHint')}
              actionLabel={t('collections.create')}
              onAction={() => setIsCreateOpen(true)}
            />
          ) : null
        }
      />

      <CreateCollectionModal
        visible={isCreateOpen}
        name={newName}
        description={newDescription}
        isPublic={newIsPublic}
        isCreating={isCreating}
        onNameChange={setNewName}
        onDescriptionChange={setNewDescription}
        onPublicChange={setNewIsPublic}
        onClose={() => setIsCreateOpen(false)}
        onCreate={() => void createCollection()}
      />
      {confirmDialog}
    </SafeAreaView>
  );
}

function CollectionRow({ collection, onPress }: { collection: MarketplaceCollection; onPress: () => void }) {
  const { t } = useTranslation('marketplace');
  const primary = usePrimaryColor();
  const theme = useTheme();
  return (
    <HeroButton variant="ghost" feedbackVariant="scale" className="mb-3 h-auto w-full p-0" accessibilityLabel={collection.name} onPress={onPress}>
      <HeroCard className="w-full flex-1 rounded-panel p-0">
        <HeroCard.Body className="gap-2 p-4">
          <View className="flex-row items-center gap-3">
            <View className="size-11 items-center justify-center rounded-2xl" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
              <Ionicons name="folder-outline" size={21} color={primary} />
            </View>
            <View className="min-w-0 flex-1">
              <Text className="text-base font-bold" style={{ color: theme.text }} numberOfLines={1}>{collection.name}</Text>
              {collection.description ? <Text className="text-xs" style={{ color: theme.textSecondary }} numberOfLines={2}>{collection.description}</Text> : null}
            </View>
            <Ionicons name="chevron-forward-outline" size={18} color={theme.textMuted} />
          </View>
          <View className="flex-row flex-wrap gap-2">
            <Chip size="sm" variant="secondary"><Chip.Label>{t('collections.count', { count: collection.item_count })}</Chip.Label></Chip>
            <Chip size="sm" variant="secondary"><Chip.Label>{collection.is_public ? t('collections.public') : t('collections.private')}</Chip.Label></Chip>
          </View>
        </HeroCard.Body>
      </HeroCard>
    </HeroButton>
  );
}

function SavedSearchRow({
  search,
  onRun,
  onDelete,
}: {
  search: MarketplaceSavedSearch;
  onRun: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation('marketplace');
  const primary = usePrimaryColor();
  const theme = useTheme();
  return (
    <HeroCard className="rounded-panel p-0">
      <HeroCard.Body className="gap-3 p-4">
        <View className="flex-row items-center gap-3">
          <View className="size-11 items-center justify-center rounded-2xl" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
            <Ionicons name="search-outline" size={21} color={primary} />
          </View>
          <View className="min-w-0 flex-1">
            <Text className="text-base font-bold" style={{ color: theme.text }} numberOfLines={1}>{search.name}</Text>
            <Text className="text-xs" style={{ color: theme.textSecondary }} numberOfLines={1}>{search.search_query || t('savedSearches.anything')}</Text>
          </View>
        </View>
        <View className="flex-row flex-wrap gap-2">
          <RowButton label={t('savedSearches.run')} rowName={search.name} variant="primary" onPress={onRun} />
          <RowButton label={t('tools.delete')} rowName={search.name} onPress={onDelete} />
        </View>
      </HeroCard.Body>
    </HeroCard>
  );
}

function CreateCollectionModal({
  visible,
  name,
  description,
  isPublic,
  isCreating,
  onNameChange,
  onDescriptionChange,
  onPublicChange,
  onClose,
  onCreate,
}: {
  visible: boolean;
  name: string;
  description: string;
  isPublic: boolean;
  isCreating: boolean;
  onNameChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  onPublicChange: (value: boolean) => void;
  onClose: () => void;
  onCreate: () => void;
}) {
  const readable = useReadableColour();
  const { t } = useTranslation(['marketplace', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  return (
    <BottomSheet visible={visible} onClose={onClose} snapPoints={['48%', '78%']} scrollable>
      <Surface variant="default" className="gap-4 rounded-panel p-4">
          <View className="flex-row items-center justify-between gap-3">
            <View className="min-w-0 flex-1">
              <Text className="text-lg font-bold" style={{ color: theme.text }}>{t('collections.createTitle')}</Text>
              <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('collections.createSubtitle')}</Text>
            </View>
            <CloseButton onPress={onClose} iconProps={{ size: 20, color: readable(primary) }} />
          </View>

          <FormInput label={t('collections.name')} value={name} onChangeText={onNameChange} placeholder={t('collections.namePlaceholder')} />
          <FormInput label={t('collections.description')} value={description} onChangeText={onDescriptionChange} placeholder={t('collections.descriptionPlaceholder')} multiline />

          <Toggle label={t('collections.publicToggle')} value={isPublic} onValueChange={onPublicChange} />

          <View className="flex-row gap-2">
            <HeroButton className="flex-1" variant="secondary" onPress={onClose}>
              <HeroButton.Label>{t('common:buttons.cancel')}</HeroButton.Label>
            </HeroButton>
            <HeroButton className="flex-1" variant="primary" onPress={onCreate} isDisabled={isCreating || !name.trim()}>
              <HeroButton.Label>{t('collections.create')}</HeroButton.Label>
            </HeroButton>
          </View>
      </Surface>
    </BottomSheet>
  );
}

function FormInput({
  label,
  value,
  onChangeText,
  placeholder,
  multiline = false,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  multiline?: boolean;
}) {
  const theme = useTheme();
  return (
    <View>
      <Input
        label={label}
        style={{ color: theme.text, minHeight: multiline ? 92 : 48, textAlignVertical: multiline ? 'top' : 'center' }}
        placeholder={placeholder}
        placeholderTextColor={theme.textMuted}
        value={value}
        onChangeText={onChangeText}
        multiline={multiline}
      />
    </View>
  );
}

export default withRouteGate(MarketplaceCollectionsRoute, 'marketplace-collections');
