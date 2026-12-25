// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import AccentIcon from '@/components/ui/AccentIcon';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { FlatList, RefreshControl, ScrollView, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@/components/ui/Icon';
import { Card as HeroCard, Spinner, Surface } from 'heroui-native';
import { Button as HeroButton } from '@/components/ui/NativeButton';

import { useTranslation } from 'react-i18next';

import { getMe } from '@/lib/api/auth';
import { getMembers, getNearbyMembers, type Member, type MemberListResponse, type MemberSort } from '@/lib/api/members';
import { useAuth } from '@/lib/hooks/useAuth';
import { useDebounce } from '@/lib/hooks/useDebounce';
import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import MemberCard from '@/components/MemberCard';
import SearchInput from '@/components/ui/SearchInput';
import ErrorState from '@/components/ui/ErrorState';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { SkeletonBox } from '@/components/ui/Skeleton';
import AppTopBar from '@/components/ui/AppTopBar';
import { withRouteGate } from '@/components/withRouteGate';

/** One choice at a time: the nearby list is always nearest first, so it takes no other order. */
type MembersView = 'all' | 'nearby' | MemberSort;

const VIEWS: { value: MembersView; labelKey: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { value: 'all', labelKey: 'filters.all', icon: 'people-outline' },
  { value: 'nearby', labelKey: 'filters.nearMe', icon: 'location-outline' },
  { value: 'joined', labelKey: 'filters.newMembers', icon: 'sparkles-outline' },
  { value: 'hours_given', labelKey: 'filters.mostActive', icon: 'time-outline' },
  { value: 'rating', labelKey: 'filters.topRated', icon: 'star-outline' },
  { value: 'name', labelKey: 'filters.byName', icon: 'text-outline' },
];

const RADIUS_OPTIONS = [5, 10, 25, 50, 100] as const;
const DEFAULT_RADIUS_KM = 25;

function MemberCardSkeleton() {
  const theme = useTheme();
  return (
    <Surface
      variant="default"
      className="mx-4 my-1 overflow-hidden rounded-panel p-3"
      style={{ borderWidth: 1, borderColor: theme.borderSubtle }}
    >
      <View className="flex-row items-center gap-3">
        <SkeletonBox width={48} height={48} borderRadius={24} />
        <View className="flex-1 gap-2">
          <SkeletonBox width="52%" height={16} />
          <SkeletonBox width="78%" height={12} />
        </View>
      </View>
    </Surface>
  );
}

/** A page of members, marked with the choice (order, radius, search) it answers. */
type MembersPage = MemberListResponse & { listKey: string };

function extractMembersPage(response: MembersPage) {
  const nextOffset = response.meta.offset + response.data.length;
  return {
    items: response.data,
    cursor: response.meta.has_more ? String(nextOffset) : null,
    hasMore: response.meta.has_more,
  };
}

function MembersScreen() {
  const { t } = useTranslation(['members', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { user, refreshUser, captureSessionGuard } = useAuth();
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 400).trim();
  const [view, setView] = useState<MembersView>('all');
  const [radiusKm, setRadiusKm] = useState<number>(DEFAULT_RADIUS_KM);
  const [isCheckingTown, setIsCheckingTown] = useState(false);
  const [townCheckFailed, setTownCheckFailed] = useState(false);
  const townCheckInFlight = useRef(false);
  // Which request failed, and for which choice: a failed refresh is said at the top of the
  // list, a failed next page at its end, and neither under a choice made since.
  const [failure, setFailure] = useState<{ listKey: string; page: 'first' | 'next' } | null>(null);

  /*
    "Near me" measures from the town on the member's profile, as the website does, not from
    the phone's own position: it needs no permission, and it is the same answer on both.
    The slim user that arrives with sign-in has no position, hence the `in` checks.
  */
  const latitude = user && 'latitude' in user ? user.latitude ?? null : null;
  const longitude = user && 'longitude' in user ? user.longitude ?? null : null;
  const town = user && 'location' in user ? user.location?.trim() ?? '' : '';
  const isNearby = view === 'nearby';
  const hasPosition = latitude !== null && longitude !== null;
  const nearbyWithoutPosition = isNearby && !hasPosition;

  // Only what the current list depends on: a new radius or position must not reload the full directory.
  const listKey = [view, isNearby ? `${latitude}|${longitude}|${radiusKm}` : '', debouncedSearch].join('|');

  const currentListKey = useRef(listKey);
  useEffect(() => { currentListKey.current = listKey; }, [listKey]);

  const fetchPage = useCallback(
    async (cursor: string | null): Promise<MembersPage> => {
      const parsed = cursor ? Number(cursor) : 0;
      const offset = Number.isFinite(parsed) ? parsed : 0;
      if (isNearby && latitude !== null && longitude !== null) {
        const near = await getNearbyMembers({ latitude, longitude, radiusKm, offset, search: debouncedSearch || undefined });
        return { ...near, listKey };
      }
      const sort = view === 'all' || view === 'nearby' ? undefined : view;
      return { ...await getMembers(offset, debouncedSearch || undefined, sort), listKey };
    },
    [debouncedSearch, isNearby, latitude, listKey, longitude, radiusKm, view],
  );
  const fetchMembers = useCallback(async (cursor: string | null) => {
    try {
      return await fetchPage(cursor);
    } catch (err) {
      if (currentListKey.current === listKey) setFailure({ listKey, page: cursor === null ? 'first' : 'next' });
      throw err;
    }
  }, [fetchPage, listKey]);

  const { items: loadedItems, response, isLoading: isFetching, isLoadingMore, error: loadError, hasMore, loadMore, refresh } =
    usePaginatedApi<Member, MembersPage>(
      fetchMembers,
      extractMembersPage,
      [listKey],
      { enabled: !nearbyWithoutPosition },
    );
  /*
    The hook starts the new request just AFTER the screen has drawn the new choice. Seen on a
    device: "32 members within 25 km" over the old list, and "No members within 25 km" before
    anything had been asked. So an answer to another choice, or its error, counts as still loading.
  */
  const isAnswered = response?.listKey === listKey;
  const items = isAnswered ? loadedItems : [];
  const error = failure?.listKey === listKey ? loadError : null;
  const isLoading = isFetching || (!isAnswered && !error);

  /** The town may have been changed, or placed on the map, since this session loaded the profile. */
  const checkTown = useCallback(async () => {
    if (townCheckInFlight.current) return;
    townCheckInFlight.current = true;
    const isCurrentSession = captureSessionGuard();
    setIsCheckingTown(true);
    setTownCheckFailed(false);
    try {
      const { data } = await getMe();
      if (isCurrentSession()) refreshUser(data);
    } catch {
      if (isCurrentSession()) setTownCheckFailed(true);
    } finally {
      townCheckInFlight.current = false;
      if (isCurrentSession()) setIsCheckingTown(false);
    }
  }, [captureSessionGuard, refreshUser]);

  const selectView = useCallback((next: MembersView) => {
    setView(next);
    if (next === 'nearby') void checkTown();
  }, [checkTown]);

  const total = response?.meta.total_items ?? null;
  // With no rows the message below says why; "0 members" after a failed load would be untrue.
  const countLabel = nearbyWithoutPosition
    ? null
    : items.length === 0
      ? isLoading ? t('resultsLoading') : null
      : isNearby
        ? total === null
          ? t('nearby.within', { radius: radiusKm })
          : t('nearby.count', { count: total, radius: radiusKm })
        : total === null ? null : t('memberCount', { count: total });

  const header = (
    <View className="gap-3 pb-2">
      <ChoiceStrip label={t('filters.label')}>
        {VIEWS.map((option) => (
          <Choice
            key={option.value}
            testID={`members-view-${option.value}`}
            label={t(option.labelKey)}
            icon={option.icon}
            selected={view === option.value}
            onPress={() => selectView(option.value)}
          />
        ))}
      </ChoiceStrip>

      {isNearby && hasPosition ? (
        <View className="gap-2">
          <ChoiceStrip label={t('nearby.radiusLabel')}>
            {RADIUS_OPTIONS.map((option) => (
              <Choice
                key={option}
                testID={`members-radius-${option}`}
                label={t('nearby.radiusOption', { radius: option })}
                selected={radiusKm === option}
                onPress={() => setRadiusKm(option)}
              />
            ))}
          </ChoiceStrip>
          {town ? (
            <Text className="px-4 text-xs leading-4" style={{ color: theme.textSecondary }}>
              {t('nearby.measuredFrom', { place: town })}
            </Text>
          ) : null}
        </View>
      ) : null}

      {countLabel ? (
        <Text
          testID="members-count"
          accessibilityLiveRegion="polite"
          className="px-4 text-sm font-semibold"
          style={{ color: theme.textSecondary }}
        >
          {countLabel}
        </Text>
      ) : null}

      {error && items.length > 0 && failure?.page === 'first' ? (
        <View className="px-4">
          <RefreshFailedNotice error={error} onRetry={refresh} isRetrying={isLoading} />
        </View>
      ) : null}
    </View>
  );

  const widerRadius = RADIUS_OPTIONS.find((option) => option > radiusKm);

  function renderEmpty() {
    if (nearbyWithoutPosition) {
      if (isCheckingTown) return <Skeletons />;
      if (townCheckFailed) {
        return (
          <Message icon="warning-outline" iconColor={theme.error} title={t('nearby.checkFailed')}>
            <HeroButton size="sm" variant="primary" onPress={() => void checkTown()}>
              <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
            </HeroButton>
          </Message>
        );
      }
      return town ? (
        <Message
          icon="map-outline"
          title={t('nearby.placingTitle', { place: town })}
          subtitle={t('nearby.placingSubtitle')}
        >
          <HeroButton size="sm" variant="primary" onPress={() => void checkTown()}>
            <HeroButton.Label>{t('nearby.checkAgain')}</HeroButton.Label>
          </HeroButton>
          <HeroButton size="sm" variant="secondary" onPress={() => router.push('/(modals)/edit-profile' as Href)}>
            <HeroButton.Label>{t('nearby.changeTown')}</HeroButton.Label>
          </HeroButton>
        </Message>
      ) : (
        <Message icon="location-outline" title={t('nearby.noTownTitle')} subtitle={t('nearby.noTownSubtitle')}>
          <HeroButton size="sm" variant="primary" onPress={() => router.push('/(modals)/edit-profile' as Href)}>
            <HeroButton.Label>{t('nearby.addTown')}</HeroButton.Label>
          </HeroButton>
        </Message>
      );
    }

    if (isLoading) return <Skeletons />;

    if (error) {
      return (
        <Message icon="warning-outline" iconColor={theme.error} subtitle={error}>
          <HeroButton size="sm" variant="primary" onPress={refresh}>
            <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
          </HeroButton>
        </Message>
      );
    }

    const clearSearch = debouncedSearch ? (
      <HeroButton size="sm" variant="secondary" onPress={() => setSearch('')}>
        <HeroButton.Label>{t('clearSearch')}</HeroButton.Label>
      </HeroButton>
    ) : null;

    if (isNearby) {
      return (
        <Message
          icon="location-outline"
          title={debouncedSearch
            ? t('empty.noResults', { query: debouncedSearch })
            : t('nearby.emptyTitle', { radius: radiusKm })}
          subtitle={t('nearby.emptySubtitle')}
        >
          {widerRadius ? (
            <HeroButton size="sm" variant="primary" testID="members-widen" onPress={() => setRadiusKm(widerRadius)}>
              <HeroButton.Label>{t('nearby.widen', { radius: widerRadius })}</HeroButton.Label>
            </HeroButton>
          ) : null}
          {clearSearch}
        </Message>
      );
    }

    return debouncedSearch ? (
      <Message
        icon="search-outline"
        title={t('empty.noResults', { query: debouncedSearch })}
        subtitle={t('empty.subtitle')}
      >
        {clearSearch}
      </Message>
    ) : (
      <Message icon="people-outline" title={t('empty.title')} subtitle={t('empty.nobodyYet')} />
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar title={t('title')} backLabel={t('back')} fallbackHref="/(tabs)/home" />
      {/* Pinned, as on Listings: searching is the one thing wanted without scrolling back up. */}
      <View className="px-4 pb-3">
        <SearchInput
          testID="members-search"
          value={search}
          onChangeText={setSearch}
          placeholder={t('search.placeholder')}
          clearLabel={t('clearSearch')}
          returnKeyType="search"
          accessibilityLabel={t('search.placeholder')}
          containerClassName="mb-0"
        />
      </View>
      <FlatList<Member>
        data={items}
        keyExtractor={(item) => String(item.id)}
        renderItem={({ item }) => <MemberCard member={item} />}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ListHeaderComponent={header}
        refreshControl={
          <RefreshControl
            refreshing={isLoading && items.length > 0}
            onRefresh={nearbyWithoutPosition ? () => void checkTown() : refresh}
            tintColor={primary}
            colors={[primary]}
          />
        }
        onEndReached={loadMore}
        onEndReachedThreshold={0.3}
        ListEmptyComponent={renderEmpty()}
        ListFooterComponent={
          nearbyWithoutPosition ? null
          : error && items.length > 0 && failure?.page === 'next' ? (
            <ErrorState subtitle={error} onRetry={loadMore} isRetrying={isLoading || isLoadingMore} />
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

function Skeletons() {
  return (
    <>
      <MemberCardSkeleton />
      <MemberCardSkeleton />
      <MemberCardSkeleton />
      <MemberCardSkeleton />
      <MemberCardSkeleton />
      <MemberCardSkeleton />
    </>
  );
}

function ChoiceStrip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
      contentContainerStyle={{ gap: 8, paddingHorizontal: 16 }}
    >
      {children}
    </ScrollView>
  );
}

function Choice({ label, icon, selected, onPress, testID }: {
  label: string;
  icon?: keyof typeof Ionicons.glyphMap;
  selected: boolean;
  onPress: () => void;
  testID: string;
}) {
  const theme = useTheme();
  return (
    <HeroButton
      size="sm"
      variant={selected ? 'primary' : 'secondary'}
      onPress={onPress}
      testID={testID}
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      style={{ minHeight: 48 }}
    >
      {icon ? (selected ? <AccentIcon name={icon} size={15} /> : <Ionicons name={icon} size={15} color={theme.textMuted} />) : null}
      <HeroButton.Label>{label}</HeroButton.Label>
    </HeroButton>
  );
}

function Message({ icon, iconColor, title, subtitle, children }: {
  icon: keyof typeof Ionicons.glyphMap;
  iconColor?: string;
  title?: string;
  subtitle?: string;
  children?: ReactNode;
}) {
  const primary = usePrimaryColor();
  const theme = useTheme();
  return (
    <HeroCard variant="secondary" className="mx-4 my-4">
      <HeroCard.Body className="items-center gap-3">
        <Ionicons name={icon} size={32} color={iconColor ?? primary} />
        {title ? (
          <Text className="text-center text-[17px] font-semibold" style={{ color: theme.text }}>{title}</Text>
        ) : null}
        {subtitle ? (
          <Text className="text-center text-sm leading-5" style={{ color: theme.textSecondary }}>{subtitle}</Text>
        ) : null}
        {children ? <View className="flex-row flex-wrap justify-center gap-2">{children}</View> : null}
      </HeroCard.Body>
    </HeroCard>
  );
}

export default withRouteGate(MembersScreen, 'members');
