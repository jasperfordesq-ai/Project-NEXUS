// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, RefreshControl, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, type Href } from 'expo-router';
import { Spinner, Surface } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { getOrganisations, type Organisation, type OrganisationsResponse } from '@/lib/api/organisations';
import { isRefusalStatus } from '@/lib/api/refusal';
import { useAuth } from '@/lib/hooks/useAuth';
import { useDebounce } from '@/lib/hooks/useDebounce';
import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import OrganisationCard from '@/components/OrganisationCard';
import AppTopBar from '@/components/ui/AppTopBar';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import { Ionicons } from '@/components/ui/Icon';
import ListMessage from '@/components/ui/ListMessage';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import SearchInput from '@/components/ui/SearchInput';
import { SkeletonBox } from '@/components/ui/Skeleton';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import { withRouteGate } from '@/components/withRouteGate';

/** Away longer than this, a member is shown what is new rather than where they were. */
const FRESH_FOR_MS = 10 * 60_000;

/** Each answer carries the search it answers. */
type OrganisationsPage = OrganisationsResponse & { search: string };

function extractOrganisationPage(response: OrganisationsPage) {
  return {
    items: response.data,
    cursor: response.meta.cursor,
    hasMore: response.meta.has_more,
  };
}

/** The shape and height of `OrganisationCard`, so the page does not jump when the list arrives. */
function OrganisationCardSkeleton() {
  const theme = useTheme();
  return (
    <Surface
      variant="default"
      className="mx-4 my-1 overflow-hidden rounded-panel p-3"
      style={{ borderWidth: 1, borderColor: theme.borderSubtle }}
    >
      <View className="flex-row items-start gap-3">
        <SkeletonBox width={48} height={48} borderRadius={24} />
        <View className="flex-1 gap-2">
          <SkeletonBox width="62%" height={18} />
          <SkeletonBox width="100%" height={12} />
          <SkeletonBox width="80%" height={12} />
          <SkeletonBox width="50%" height={12} />
        </View>
      </View>
    </Surface>
  );
}

function OrganisationsContent() {
  const { t } = useTranslation(['organisations', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search.trim(), 350);
  const [failure, setFailure] = useState<{ search: string; page: 'first' | 'next' } | null>(null);
  const currentSearch = useRef(debouncedSearch);
  useEffect(() => { currentSearch.current = debouncedSearch; }, [debouncedSearch]);

  const fetchFn = useCallback(
    async (cursor: string | null): Promise<OrganisationsPage> => {
      try {
        return { ...await getOrganisations(cursor, debouncedSearch || undefined), search: debouncedSearch };
      } catch (err) {
        if (currentSearch.current === debouncedSearch) setFailure({ search: debouncedSearch, page: cursor === null ? 'first' : 'next' });
        throw err;
      }
    },
    [debouncedSearch],
  );

  const { items: loadedItems, response, isLoading: isFetching, isLoadingMore, error: loadError, errorStatus, hasMore, loadMore, refresh } =
    usePaginatedApi<Organisation, OrganisationsPage>(fetchFn, extractOrganisationPage, [debouncedSearch], { clearOnRefusal: true });
  // The hook asks just AFTER the screen has drawn the new search, so an answer to another
  // search, or its error, counts as still loading (as on Members). Without this, "nothing
  // found" was drawn before anything had been asked.
  const isAnswered = response?.search === debouncedSearch;
  const items = isAnswered ? loadedItems : [];
  const error = failure?.search === debouncedSearch ? loadError : null;
  const isLoading = isFetching || (!isAnswered && !error);
  const nextPageFailed = Boolean(error) && failure?.page === 'next';

  /*
    Coming back from an organisation keeps the member's place. Loading again cut the list to its
    first 20, and nothing a member does on the next page changes this one: a new organisation
    waits for an admin before it is listed. Through a ref, so a new search does not run it again.
  */
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const leftAt = useRef<number | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (leftAt.current !== null && Date.now() - leftAt.current > FRESH_FOR_MS) refreshRef.current();
      return () => { leftAt.current = Date.now(); };
    }, []),
  );

  const openRegistration = useCallback(() => {
    router.push('/(modals)/new-organisation' as Href);
  }, []);

  if (isRefusalStatus(errorStatus)) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('title')} backLabel={t('common:back')} fallbackHref="/(tabs)/home" />
        <EmptyState icon="lock-closed-outline" title={t('common:errors.notAvailableTitle')} subtitle={t('common:errors.notAvailableHint')} />
      </SafeAreaView>
    );
  }

  // The server sends no total, so until the last page is in, the number is what is loaded "and more".
  const count = items.length;
  const countLabel = count === 0 ? null
    : t('count', { count, ...(hasMore ? { replace: { count: `${count}+` } } : {}) });

  function renderEmpty() {
    if (isLoading) {
      return <>{[0, 1, 2, 3, 4].map((key) => <OrganisationCardSkeleton key={key} />)}</>;
    }
    if (error) {
      return (
        <ListMessage icon="warning-outline" iconColor={theme.error} subtitle={error}>
          <HeroButton size="sm" variant="primary" onPress={refresh}>
            <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
          </HeroButton>
        </ListMessage>
      );
    }
    return debouncedSearch ? (
      <ListMessage icon="search-outline" title={t('noResults', { query: debouncedSearch })} subtitle={t('tryDifferentSearch')}>
        <HeroButton size="sm" variant="secondary" testID="organisations-clear-search" onPress={() => setSearch('')}>
          <HeroButton.Label>{t('clearSearch')}</HeroButton.Label>
        </HeroButton>
      </ListMessage>
    ) : (
      <ListMessage icon="business-outline" title={t('emptyTitle')} subtitle={t('empty')} />
    );
  }

  return (
    <ModalErrorBoundary>
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('title')} backLabel={t('common:back')} fallbackHref="/(tabs)/home" />
        {/* Pinned, as on Members: in the list it sat behind the keyboard with its own results. */}
        <View className="px-4 pb-3">
          <SearchInput
            testID="organisations-search"
            value={search}
            onChangeText={setSearch}
            placeholder={t('searchPlaceholder')}
            clearLabel={t('clearSearch')}
            returnKeyType="search"
            autoCorrect={false}
            accessibilityLabel={t('searchPlaceholder')}
            containerClassName="mb-0"
          />
        </View>

        <FlatList<Organisation>
          data={items}
          keyExtractor={(item) => String(item.id)}
          renderItem={({ item }) => <OrganisationCard organisation={item} />}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          refreshControl={
            <RefreshControl
              refreshing={isLoading && items.length > 0}
              onRefresh={refresh}
              tintColor={primary}
              colors={[primary]}
            />
          }
          // After a failed page the button below asks again. A failed refresh does not stop the list.
          onEndReached={() => { if (!nextPageFailed) loadMore(); }}
          onEndReachedThreshold={0.3}
          ListHeaderComponent={
            <View className="gap-2 px-4 pb-2">
              <View className="flex-row flex-wrap items-center gap-2">
                {countLabel ? (
                  <Text
                    testID="organisations-count"
                    accessibilityLiveRegion="polite"
                    className="text-sm font-semibold"
                    style={{ color: theme.textSecondary }}
                  >
                    {countLabel}
                  </Text>
                ) : null}
                <HeroButton size="sm" variant="secondary" className="ml-auto" onPress={openRegistration}>
                  <Ionicons name="add" size={16} color={primary} />
                  <HeroButton.Label>{t('registerButton')}</HeroButton.Label>
                </HeroButton>
              </View>
              <RefreshFailedNotice error={items.length > 0 && !nextPageFailed ? error : null} onRetry={refresh} isRetrying={isLoading} />
            </View>
          }
          ListEmptyComponent={renderEmpty()}
          ListFooterComponent={
            error && nextPageFailed && items.length > 0 ? (
              <ErrorState subtitle={error} onRetry={loadMore} isRetrying={isLoadingMore} />
            ) : isLoadingMore ? (
              <View className="items-center py-4"><Spinner size="sm" /></View>
            ) : !hasMore && !error && items.length > 0 && !isLoading ? (
              <View className="items-center py-4">
                <Text className="text-xs" style={{ color: theme.textSecondary }}>{t('common:endOfList')}</Text>
              </View>
            ) : null
          }
          contentContainerStyle={{ flexGrow: 1, paddingBottom: 24 }}
        />
      </SafeAreaView>
    </ModalErrorBoundary>
  );
}

function OrganisationsScreen() {
  const { user } = useAuth();
  const { tenant } = useTenant();
  return <OrganisationsContent key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}`} />;
}

export default withRouteGate(OrganisationsScreen, 'organisations');
