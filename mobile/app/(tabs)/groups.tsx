// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, RefreshControl, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { Spinner, Surface } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { getGroupFormCapabilities, getGroups, type Group, type GroupsResponse, type GroupTypeRef } from '@/lib/api/groups';
import { groupsListVersion } from '@/lib/groups/listVersion';
import { useAuth } from '@/lib/hooks/useAuth';
import { useDebounce } from '@/lib/hooks/useDebounce';
import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import GroupCard, { GROUP_PICTURE } from '@/components/groups/GroupCard';
import AppTopBar from '@/components/ui/AppTopBar';
import { Choice, ChoiceStrip } from '@/components/ui/ChoiceStrip';
import ErrorState from '@/components/ui/ErrorState';
import type { Ionicons } from '@/components/ui/Icon';
import ListMessage from '@/components/ui/ListMessage';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import SearchInput from '@/components/ui/SearchInput';
import { SkeletonBox } from '@/components/ui/Skeleton';
import { withRouteGate } from '@/components/withRouteGate';

/** Away longer than this, a member is shown what is new rather than where they were. */
const FRESH_FOR_MS = 10 * 60_000;

/** One choice at a time. `joined` is "My Groups"; `type:3` is one of the community's group types. */
type GroupsView = 'all' | 'joined' | 'public' | 'private' | `type:${string}`;

const VIEWS: { value: GroupsView; labelKey: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { value: 'all', labelKey: 'filter.all', icon: 'people-outline' },
  { value: 'joined', labelKey: 'filter.joined', icon: 'checkmark-circle-outline' },
  { value: 'public', labelKey: 'filter.public', icon: 'globe-outline' },
  { value: 'private', labelKey: 'filter.private', icon: 'lock-closed-outline' },
];

/** The view a link asks for, in the website's own words: /groups?scope=joined, ?type=3, ?visibility=private. */
function viewFromLink({ scope, visibility, type }: Record<string, string | undefined>, canShowJoined: boolean): GroupsView | null {
  if (scope === 'joined') return canShowJoined ? 'joined' : null;
  if (type && /^[1-9]\d*$/.test(type)) return `type:${type}`;
  return visibility === 'public' || visibility === 'private' ? visibility : null;
}

/** Each answer carries the choice it answers. */
type GroupsPage = GroupsResponse & { listKey: string };

function extractGroupPage(response: GroupsPage) {
  return {
    items: response.data,
    cursor: response.meta.cursor,
    hasMore: response.meta.has_more,
  };
}

/** The shape and height of `GroupCard`, so the page does not jump when the list arrives. */
function GroupCardSkeleton() {
  const theme = useTheme();
  return (
    <Surface
      variant="default"
      className="mx-4 my-1 overflow-hidden rounded-panel p-3"
      style={{ borderWidth: 1, borderColor: theme.borderSubtle }}
    >
      <View className="flex-row items-start gap-3">
        <SkeletonBox width={GROUP_PICTURE.width} height={GROUP_PICTURE.height} borderRadius={GROUP_PICTURE.borderRadius} />
        <View className="flex-1 gap-2">
          <SkeletonBox width="62%" height={18} />
          <SkeletonBox width="50%" height={12} />
          <SkeletonBox width="100%" height={12} />
          <SkeletonBox width="80%" height={12} />
        </View>
      </View>
    </Surface>
  );
}

function GroupsScreen() {
  const { t } = useTranslation(['groups', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { user } = useAuth();
  const memberUserId = Number(user?.id);
  const canShowJoined = Number.isFinite(memberUserId) && memberUserId > 0;

  const link = useLocalSearchParams<{ scope?: string; visibility?: string; type?: string; q?: string }>();
  const linkedView = viewFromLink(link, canShowJoined);
  const linkedSearch = link.q ?? '';
  const [search, setSearch] = useState(linkedSearch);
  const debouncedSearch = useDebounce(search, 400).trim();
  const [chosenView, setChosenView] = useState<GroupsView>(linkedView ?? 'all');
  // A later link, while the screen is already open.
  useEffect(() => { if (linkedView) setChosenView(linkedView); }, [linkedView]);
  useEffect(() => { if (linkedSearch) setSearch(linkedSearch); }, [linkedSearch]);

  /*
    The community's group types, and whether this member may start a group. Both only add to
    the page: if they do not arrive there are no type choices, and + stays (the form says no).
  */
  const [types, setTypes] = useState<GroupTypeRef[] | null>(null);
  const [canCreate, setCanCreate] = useState(true);
  const loadOptions = useCallback(async () => {
    try {
      const options = await getGroupFormCapabilities();
      setTypes(options.groupTypes ?? []);
      setCanCreate(options.canCreate !== false);
    } catch {
      setTypes((loaded) => loaded ?? []);
    }
  }, []);
  useEffect(() => { void loadOptions(); }, [loadOptions]);

  // A link to a type this community no longer has would be an empty list with no choice lit.
  const isUnknownType = chosenView.startsWith('type:') && types !== null
    && !types.some((type) => chosenView === `type:${type.id}`);
  const view = isUnknownType ? 'all' : chosenView;

  const listKey = `${view}|${view === 'joined' ? memberUserId : ''}|${debouncedSearch}`;
  // Which request failed, and for which choice: a failed refresh is said at the top of the
  // list, a failed next page at its end, and neither under a choice made since.
  const [failure, setFailure] = useState<{ listKey: string; page: 'first' | 'next' } | null>(null);
  const currentListKey = useRef(listKey);
  useEffect(() => { currentListKey.current = listKey; }, [listKey]);

  const fetchGroups = useCallback(
    async (cursor: string | null): Promise<GroupsPage> => {
      try {
        const page = await getGroups(cursor, {
          search: debouncedSearch || undefined,
          visibility: view === 'public' || view === 'private' ? view : undefined,
          memberUserId: view === 'joined' ? memberUserId : undefined,
          typeId: view.startsWith('type:') ? Number(view.slice('type:'.length)) : undefined,
        });
        return { ...page, listKey };
      } catch (err) {
        if (currentListKey.current === listKey) setFailure({ listKey, page: cursor === null ? 'first' : 'next' });
        throw err;
      }
    },
    [debouncedSearch, listKey, memberUserId, view],
  );

  const { items: loadedItems, response, isLoading: isFetching, isLoadingMore, error: loadError, hasMore, loadMore, refresh } =
    usePaginatedApi<Group, GroupsPage>(fetchGroups, extractGroupPage, [listKey]);
  // The hook asks just AFTER the screen has drawn the new choice, so an answer to another
  // choice, or its error, counts as still loading (as on Members).
  const isAnswered = response?.listKey === listKey;
  const items = isAnswered ? loadedItems : [];
  const error = failure?.listKey === listKey ? loadError : null;
  const isLoading = isFetching || (!isAnswered && !error);
  const nextPageFailed = Boolean(error) && failure?.page === 'next';

  /*
    🔴 Coming back from a group keeps the member's place. Loading again cut the list to its
    first 20, so it happens only when something the list shows was changed (a join, a new
    group: `markGroupsChanged`), or after a long time away. Through a ref: with `refresh` as a
    dependency the server was asked twice on every new choice.
  */
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const seenVersion = useRef(groupsListVersion());
  const leftAt = useRef<number | null>(null);
  useFocusEffect(
    useCallback(() => {
      const wasAwayLong = leftAt.current !== null && Date.now() - leftAt.current > FRESH_FOR_MS;
      if (seenVersion.current !== groupsListVersion() || wasAwayLong) {
        seenVersion.current = groupsListVersion();
        refreshRef.current();
      }
      return () => { leftAt.current = Date.now(); };
    }, []),
  );

  const openNewGroup = useCallback(() => { router.push('/(modals)/new-group' as Href); }, []);

  function renderEmpty() {
    if (isLoading) return <>{[0, 1, 2, 3, 4].map((key) => <GroupCardSkeleton key={key} />)}</>;

    if (error) {
      return (
        <ListMessage icon="warning-outline" iconColor={theme.error} subtitle={error}>
          <HeroButton size="sm" variant="primary" onPress={refresh}>
            <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
          </HeroButton>
        </ListMessage>
      );
    }

    const showAll = view === 'all' ? null : (
      <HeroButton size="sm" variant="secondary" testID="groups-show-all" onPress={() => setChosenView('all')}>
        <HeroButton.Label>{t('list.showAll')}</HeroButton.Label>
      </HeroButton>
    );

    if (debouncedSearch) {
      return (
        <ListMessage icon="search-outline" title={t('list.noResults', { query: debouncedSearch })} subtitle={t('list.noResultsHint')}>
          <HeroButton size="sm" variant="secondary" testID="groups-clear-search" onPress={() => setSearch('')}>
            <HeroButton.Label>{t('clearSearch')}</HeroButton.Label>
          </HeroButton>
          {showAll}
        </ListMessage>
      );
    }
    if (view === 'joined') {
      return <ListMessage icon="people-outline" title={t('list.noneJoined')} subtitle={t('list.noneJoinedHint')}>{showAll}</ListMessage>;
    }
    if (view === 'private') {
      return <ListMessage icon="lock-closed-outline" title={t('list.nonePrivate')} subtitle={t('list.nonePrivateHint')}>{showAll}</ListMessage>;
    }
    if (view !== 'all') return <ListMessage icon="people-outline" title={t('empty')}>{showAll}</ListMessage>;
    return (
      <ListMessage icon="people-outline" title={t('list.none')}>
        {canCreate ? (
          <HeroButton size="sm" variant="primary" onPress={openNewGroup}>
            <HeroButton.Label>{t('newGroup')}</HeroButton.Label>
          </HeroButton>
        ) : null}
      </ListMessage>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar
        title={t('title')}
        backLabel={t('common:back')}
        fallbackHref="/(tabs)/home"
        rightAction={canCreate ? { accessibilityLabel: t('newGroup'), icon: 'add-outline', onPress: openNewGroup } : undefined}
      />
      {/* Pinned, as on Members: in the list it sat behind the keyboard with its own results. */}
      <View className="px-4 pb-3">
        <SearchInput
          testID="groups-search"
          value={search}
          onChangeText={setSearch}
          placeholder={t('searchPlaceholder')}
          clearLabel={t('clearSearch')}
          returnKeyType="search"
          accessibilityLabel={t('searchPlaceholder')}
          containerClassName="mb-0"
        />
      </View>

      <FlatList<Group>
        data={items}
        keyExtractor={(item) => String(item.id)}
        renderItem={({ item }) => <GroupCard group={item} />}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={
          <RefreshControl
            refreshing={isLoading && items.length > 0}
            onRefresh={() => { refresh(); void loadOptions(); }}
            tintColor={primary}
            colors={[primary]}
          />
        }
        // After a failed page the button below asks again. A failed refresh does not stop the list.
        onEndReached={() => { if (!nextPageFailed) loadMore(); }}
        onEndReachedThreshold={0.3}
        ListHeaderComponent={
          <View className="gap-3 pb-2">
            <ChoiceStrip label={t('list.filterLabel')}>
              {VIEWS.filter(({ value }) => value !== 'joined' || canShowJoined).map(({ value, labelKey, icon }) => (
                <Choice
                  key={value}
                  testID={`groups-view-${value}`}
                  label={t(labelKey)}
                  icon={icon}
                  selected={view === value}
                  onPress={() => setChosenView(value)}
                />
              ))}
              {(types ?? []).map(({ id, name }) => (
                <Choice
                  key={id}
                  testID={`groups-view-type-${id}`}
                  label={name}
                  selected={view === `type:${id}`}
                  onPress={() => setChosenView(`type:${id}`)}
                />
              ))}
            </ChoiceStrip>
            {items.length > 0 && error && !nextPageFailed ? (
              <View className="px-4">
                <RefreshFailedNotice error={error} onRetry={refresh} isRetrying={isLoading} />
              </View>
            ) : null}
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

export default withRouteGate(GroupsScreen, 'groups');
