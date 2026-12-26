// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useRef, useState } from 'react';
import { FlatList, RefreshControl, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, type Href } from 'expo-router';
import { Spinner, Surface } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import GroupExchangeCard from '@/components/groupExchanges/GroupExchangeCard';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import AppTopBar from '@/components/ui/AppTopBar';
import { Choice, ChoiceStrip } from '@/components/ui/ChoiceStrip';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import { Ionicons } from '@/components/ui/Icon';
import ListMessage from '@/components/ui/ListMessage';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { SkeletonBox } from '@/components/ui/Skeleton';
import { withRouteGate } from '@/components/withRouteGate';
import { getGroupExchanges, type GroupExchange, type GroupExchangeListResponse } from '@/lib/api/groupExchanges';
import { isRefusalStatus } from '@/lib/api/refusal';
import { groupExchangeChanges } from '@/lib/groupExchanges/presentation';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';

/*
  No "Active": nothing on the server has ever set that status, so the filter was always empty,
  while a draft, which its organiser still has to start, had no filter at all.
*/
const filters = ['all', 'pending_confirmation', 'pending_broker', 'draft', 'completed', 'cancelled'] as const;
type Filter = typeof filters[number];

const PAGE_SIZE = 20;
/** Other people's confirmations change these rows, so they go stale sooner than a directory does. */
const FRESH_FOR_MS = 60_000;

/** Each answer carries the filter it answers, and where the next page starts. */
type Page = { items: GroupExchange[]; hasMore: boolean; next: string; filter: Filter };

/**
 * 🔴 The server sends the rows as `data` and paging as `meta`. This screen once read them one level
 * down and was always empty. The nested form is still accepted, so an envelope change cannot
 * silently empty the list.
 */
function readPage(response: GroupExchangeListResponse): { items: GroupExchange[]; hasMore: boolean } {
  const payload = response.data as unknown;
  if (Array.isArray(payload)) return { items: payload as GroupExchange[], hasMore: Boolean(response.meta?.has_more) };
  const nested = payload as { data?: GroupExchange[]; has_more?: boolean } | null;
  return { items: nested?.data ?? [], hasMore: Boolean(nested?.has_more) };
}

const extractPage = (page: Page) => ({ items: page.items, cursor: page.next, hasMore: page.hasMore });

/** The shape and height of `GroupExchangeCard`, so the page does not jump when the list arrives. */
function GroupExchangeCardSkeleton() {
  const theme = useTheme();
  return (
    <Surface variant="default" className="mx-4 my-1 gap-2 overflow-hidden rounded-panel p-3" style={{ borderWidth: 1, borderColor: theme.borderSubtle }}>
      <SkeletonBox width="70%" height={18} />
      <SkeletonBox width="38%" height={20} borderRadius={10} />
      <SkeletonBox width="45%" height={12} />
      <SkeletonBox width="80%" height={12} />
    </Surface>
  );
}

function GroupExchangesContent({ viewerId }: { viewerId?: number }) {
  const { t } = useTranslation(['exchanges', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const [filter, setFilter] = useState<Filter>('all');
  const [failure, setFailure] = useState<{ filter: Filter; page: 'first' | 'next' } | null>(null);
  const currentFilter = useRef(filter);
  currentFilter.current = filter;

  const fetchPage = useCallback(async (cursor: string | null): Promise<Page> => {
    const offset = Number(cursor ?? 0);
    try {
      const page = readPage(await getGroupExchanges({ status: filter, limit: PAGE_SIZE, offset }));
      return { ...page, next: String(offset + page.items.length), filter };
    } catch (err) {
      if (currentFilter.current === filter) setFailure({ filter, page: cursor === null ? 'first' : 'next' });
      throw err;
    }
  }, [filter]);

  const { items: loaded, response, isLoading: isFetching, isLoadingMore, error: loadError, errorStatus, hasMore, loadMore, refresh } =
    usePaginatedApi<GroupExchange, Page>(fetchPage, extractPage, [filter], { clearOnRefusal: true });
  // The hook asks just after the screen has drawn the new filter: an answer to another one is still loading.
  const isAnswered = response?.filter === filter;
  const items = isAnswered ? loaded : [];
  const error = failure?.filter === filter ? loadError : null;
  const isLoading = isFetching || (!isAnswered && !error);
  const nextPageFailed = Boolean(error) && failure?.page === 'next';

  // Coming back keeps the member's place, unless something changed or they were away a while.
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const left = useRef<{ at: number; changes: number } | null>(null);
  useFocusEffect(
    useCallback(() => {
      const last = left.current;
      if (last && (last.changes !== groupExchangeChanges() || Date.now() - last.at > FRESH_FOR_MS)) refreshRef.current();
      return () => { left.current = { at: Date.now(), changes: groupExchangeChanges() }; };
    }, []),
  );

  const topBar = <AppTopBar title={t('groupExchanges.title')} backLabel={t('common:buttons.back')} fallbackHref="/(tabs)/profile" />;

  if (isRefusalStatus(errorStatus)) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        {topBar}
        <EmptyState icon="lock-closed-outline" title={t('common:errors.notAvailableTitle')} subtitle={t('common:errors.notAvailableHint')} testID="group-exchanges-refused" />
      </SafeAreaView>
    );
  }

  function renderEmpty() {
    if (isLoading) return <>{[0, 1, 2, 3, 4].map((key) => <GroupExchangeCardSkeleton key={key} />)}</>;
    if (error) {
      return (
        <ListMessage icon="warning-outline" iconColor={theme.error} title={t('groupExchanges.errorTitle')} subtitle={error}>
          <HeroButton size="sm" variant="primary" onPress={refresh}>
            <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
          </HeroButton>
        </ListMessage>
      );
    }
    return (
      <ListMessage
        icon="people-outline"
        title={t('groupExchanges.emptyTitle')}
        subtitle={t(filter === 'all' ? 'groupExchanges.emptyAll' : 'groupExchanges.emptyFiltered')}
      />
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      {topBar}
      <View className="pb-3">
        <ChoiceStrip label={t('groupExchanges.filters.label')}>
          {filters.map((value) => (
            <Choice
              key={value}
              label={t(`groupExchanges.filters.${value}`)}
              selected={filter === value}
              onPress={() => setFilter(value)}
              testID={`group-exchanges-filter-${value}`}
            />
          ))}
        </ChoiceStrip>
      </View>
      <FlatList<GroupExchange>
        data={items}
        keyExtractor={(item) => String(item.id)}
        renderItem={({ item }) => <GroupExchangeCard exchange={item} viewerId={viewerId} />}
        refreshControl={
          <RefreshControl refreshing={isLoading && items.length > 0} onRefresh={refresh} tintColor={primary} colors={[primary]} />
        }
        // After a failed page the button below asks again. A failed refresh does not stop the list.
        onEndReached={() => { if (!nextPageFailed) loadMore(); }}
        onEndReachedThreshold={0.3}
        ListHeaderComponent={
          <View className="gap-2 px-4 pb-2">
            <View className="flex-row flex-wrap items-center gap-2">
              <Text className="min-w-40 flex-1 text-sm leading-5" style={{ color: theme.textSecondary }}>{t('groupExchanges.subtitle')}</Text>
              <HeroButton
                size="sm"
                variant="secondary"
                accessibilityLabel={t('groupExchanges.create.open')}
                testID="group-exchanges-create"
                onPress={() => router.push('/(modals)/new-group-exchange' as Href)}
              >
                <Ionicons name="add" size={16} color={primary} />
                <HeroButton.Label>{t('groupExchanges.create.short')}</HeroButton.Label>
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
  );
}

function GroupExchangesScreen() {
  const { user } = useAuth();
  const { tenant } = useTenant();
  return (
    <ModalErrorBoundary>
      <GroupExchangesContent key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}`} viewerId={user?.id} />
    </ModalErrorBoundary>
  );
}

export default withRouteGate(GroupExchangesScreen, 'group-exchanges');
