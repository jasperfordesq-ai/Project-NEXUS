// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import AccentIcon from '@/components/ui/AccentIcon';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { FlatList, Linking, RefreshControl, Text, useWindowDimensions, View } from 'react-native';
import { useScrollToTop } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams, useNavigation, type Href } from 'expo-router';
import { Ionicons } from '@/components/ui/Icon';
import * as Location from 'expo-location';
import * as Haptics from '@/lib/haptics';
import { Spinner } from 'heroui-native';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useTranslation } from 'react-i18next';

import {
  getExchangeCategories,
  getExchanges,
  saveExchange,
  unsaveExchange,
  type Exchange,
  type ExchangeCategory,
  type ExchangeListResponse,
  type ExchangeType,
} from '@/lib/api/exchanges';
import { announceListingSaved, listingsVersion, onListingSaved } from '@/lib/listings/listingChanges';
import { listingSavingEnabled } from '@/lib/listings/listingSettings';
import { useDebounce } from '@/lib/hooks/useDebounce';
import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useReadableAccent } from '@/lib/theme/accentForeground';
import ExchangeCard from '@/components/ExchangeCard';
import { Choice, ChoiceStrip } from '@/components/ui/ChoiceStrip';
import ErrorState from '@/components/ui/ErrorState';
import ListMessage from '@/components/ui/ListMessage';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import SearchInput from '@/components/ui/SearchInput';
import { ExchangeCardSkeleton } from '@/components/ui/Skeleton';
import { useAppToast } from '@/components/ui/AppToast';
import { describeApiError } from '@/lib/api/describeApiError';
import { withRouteGate } from '@/components/withRouteGate';

/** A page of listings, marked with the choices (search, filters, place) it answers. */
type ListingsPage = ExchangeListResponse & { listKey: string };

function extractListingsPage(response: ListingsPage) {
  return { items: response.data, cursor: response.meta.cursor, hasMore: response.meta.has_more };
}

type TypeFilter = 'all' | ExchangeType;
type HoursRange = 'any' | 'quick' | 'short' | 'half_day' | 'full_day';
type ServiceFilter = 'any' | 'remote' | 'in_person';
type PostedWithin = 'any' | '1' | '7' | '30';
type SortMode = 'recommended' | 'newest';

interface NearMeCoordinates {
  lat: number;
  lng: number;
}

type Option<T> = { value: T; labelKey: string; icon?: keyof typeof Ionicons.glyphMap };

const RADIUS_OPTIONS = [5, 10, 25, 50, 100] as const;
const DEFAULT_RADIUS_KM = 25;

/** Away longer than this, a member is shown what is new rather than where they were. */
const FRESH_FOR_MS = 10 * 60_000;

const typeOptions: Option<TypeFilter>[] = [
  { value: 'all', labelKey: 'filterAllTypes' },
  { value: 'offer', labelKey: 'offer', icon: 'gift-outline' },
  { value: 'request', labelKey: 'request', icon: 'hand-left-outline' },
];

const sortOptions: Option<SortMode>[] = [
  { value: 'recommended', labelKey: 'sort.recommended', icon: 'sparkles-outline' },
  { value: 'newest', labelKey: 'sort.newest', icon: 'arrow-down-outline' },
];

const durationOptions: Option<HoursRange>[] = [
  { value: 'any', labelKey: 'duration.any' },
  { value: 'quick', labelKey: 'duration.quick' },
  { value: 'short', labelKey: 'duration.short' },
  { value: 'half_day', labelKey: 'duration.halfDay' },
  { value: 'full_day', labelKey: 'duration.fullDay' },
];

const serviceOptions: Option<ServiceFilter>[] = [
  { value: 'any', labelKey: 'service.any' },
  { value: 'remote', labelKey: 'service.remote', icon: 'desktop-outline' },
  { value: 'in_person', labelKey: 'service.inPerson', icon: 'walk-outline' },
];

/** A hybrid listing can be done either way, and one that depends on the place is done at a place. */
const SERVICE_TYPES: Record<Exclude<ServiceFilter, 'any'>, string> = {
  remote: 'remote_only,hybrid',
  in_person: 'physical_only,hybrid,location_dependent',
};

const postedOptions: Option<PostedWithin>[] = [
  { value: 'any', labelKey: 'posted.any' },
  { value: '1', labelKey: 'posted.today' },
  { value: '7', labelKey: 'posted.week' },
  { value: '30', labelKey: 'posted.month' },
];

function getHoursParams(value: HoursRange): Record<string, string> {
  switch (value) {
    case 'quick':
      return { max_hours: '1' };
    case 'short':
      return { min_hours: '1', max_hours: '3' };
    case 'half_day':
      return { min_hours: '3', max_hours: '6' };
    case 'full_day':
      return { min_hours: '6' };
    default:
      return {};
  }
}

function ExchangesScreen() {
  const { t, i18n } = useTranslation(['exchanges', 'common']);
  const { tenant } = useTenant();
  const brand = usePrimaryColor();
  const accent = useReadableAccent();
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const stackHeader = fontScale > 1.3;
  const { show: showToast } = useAppToast();
  const canSave = listingSavingEnabled(tenant);
  const listRef = useRef<FlatList<Exchange>>(null);
  useScrollToTop(listRef);

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [categories, setCategories] = useState<ExchangeCategory[]>([]);
  const [categoriesLoading, setCategoriesLoading] = useState(true);
  const [categoriesError, setCategoriesError] = useState(false);
  const [categoriesAttempt, setCategoriesAttempt] = useState(0);
  const [hoursRange, setHoursRange] = useState<HoursRange>('any');
  const [serviceFilter, setServiceFilter] = useState<ServiceFilter>('any');
  const [postedWithin, setPostedWithin] = useState<PostedWithin>('any');
  const [sortMode, setSortMode] = useState<SortMode>('recommended');
  const [showFilters, setShowFilters] = useState(false);
  const [nearMeCoordinates, setNearMeCoordinates] = useState<NearMeCoordinates | null>(null);
  const [radiusKm, setRadiusKm] = useState<number>(DEFAULT_RADIUS_KM);
  const [isLocating, setIsLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  // The phone will not ask again after a permanent refusal (always so on iOS), so
  // the only way back is the app's page in the phone settings.
  const [locationBlocked, setLocationBlocked] = useState(false);
  // Which request failed, and for which choices: a failed refresh is said at the top of the
  // list, a failed next page at its end, and neither under choices made since.
  const [failure, setFailure] = useState<{ listKey: string; page: 'first' | 'next' } | null>(null);
  const debouncedSearch = useDebounce(search, 400).trim();

  // The server names categories in the member's language, so a new language asks again.
  const language = i18n.language;
  useEffect(() => {
    let cancelled = false;

    setCategoriesLoading(true);
    setCategoriesError(false);
    getExchangeCategories()
      .then((response) => {
        if (!cancelled) setCategories(response.data ?? []);
      })
      .catch(() => {
        // The strip used to vanish silently; now it offers a retry (the F02 twin).
        if (!cancelled) setCategoriesError(true);
      })
      .finally(() => {
        if (!cancelled) setCategoriesLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [categoriesAttempt, language]);

  const listKey = [
    language, typeFilter, categoryId, hoursRange, serviceFilter, postedWithin,
    // A nearby list is always nearest first, so it takes no other order.
    nearMeCoordinates ? `${nearMeCoordinates.lat},${nearMeCoordinates.lng},${radiusKm}` : sortMode,
    debouncedSearch,
  ].join('|');
  const currentListKey = useRef(listKey);
  useEffect(() => { currentListKey.current = listKey; }, [listKey]);

  const fetchListings = useCallback(
    async (cursor: string | null): Promise<ListingsPage> => {
      const params: Record<string, string> = {
        personalised: sortMode === 'recommended' ? 'true' : 'false',
      };

      if (debouncedSearch) params.search = debouncedSearch;
      if (typeFilter !== 'all') params.type = typeFilter;
      if (categoryId !== null) params.category_id = String(categoryId);
      Object.assign(params, getHoursParams(hoursRange));
      if (serviceFilter !== 'any') params.service_type = SERVICE_TYPES[serviceFilter];
      if (postedWithin !== 'any') params.posted_within = postedWithin;
      if (sortMode === 'newest') params.sort = 'newest';
      if (nearMeCoordinates) {
        params.near_lat = String(nearMeCoordinates.lat);
        params.near_lng = String(nearMeCoordinates.lng);
        params.radius_km = String(radiusKm);
      }

      try {
        return { ...await getExchanges(cursor, params), listKey };
      } catch (err) {
        if (currentListKey.current === listKey) setFailure({ listKey, page: cursor === null ? 'first' : 'next' });
        throw err;
      }
    },
    [categoryId, debouncedSearch, hoursRange, listKey, nearMeCoordinates, postedWithin, radiusKm, serviceFilter, sortMode, typeFilter],
  );

  const { items: loadedItems, response, isLoading: isFetching, isLoadingMore, error: loadError, hasMore, loadMore, refresh, mutateItems } =
    usePaginatedApi<Exchange, ListingsPage>(fetchListings, extractListingsPage, [listKey]);
  // The hook starts the new request just AFTER the screen has drawn the new choice, so an
  // answer to another choice, or its error, counts as still loading (as on Members).
  const isAnswered = response?.listKey === listKey;
  const items = isAnswered ? loadedItems : [];
  const error = failure?.listKey === listKey ? loadError : null;
  const isLoading = isFetching || (!isAnswered && !error);
  const nextPageFailed = Boolean(error) && failure?.page === 'next';

  /*
    🔴 Coming back from a listing keeps the member's place. Loading again cut the list to its
    first 20, so it happens only when a listing was made, changed or removed, or after a long
    time away. Through a ref: with `refresh` as a dependency the effect ran again, and asked
    the server again, on every new choice.
  */
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const seenVersion = useRef(listingsVersion());
  const leftAt = useRef<number | null>(null);
  useFocusEffect(
    useCallback(() => {
      const wasAwayLong = leftAt.current !== null && Date.now() - leftAt.current > FRESH_FOR_MS;
      if (seenVersion.current !== listingsVersion() || wasAwayLong) {
        seenVersion.current = listingsVersion();
        refreshRef.current();
      }
      return () => { leftAt.current = Date.now(); };
    }, []),
  );

  // Saved here or on the listing's own page: the row itself is changed, so the two agree.
  useEffect(() => onListingSaved((id, saved) => {
    mutateItems((rows) => rows.map((row) => (row.id === id ? { ...row, is_favorited: saved } : row)));
  }), [mutateItems]);

  const handleRefresh = useCallback(() => {
    setCategoriesAttempt((n) => n + 1);
    refresh();
  }, [refresh]);

  const filterCount = [
    categoryId !== null,
    hoursRange !== 'any',
    serviceFilter !== 'any',
    postedWithin !== 'any',
    sortMode !== 'recommended' && !nearMeCoordinates,
  ].filter(Boolean).length;

  // From the delayed text, which is what the answer on screen was asked for.
  const isNarrowed = Boolean(debouncedSearch) || typeFilter !== 'all' || filterCount > 0 || nearMeCoordinates !== null;

  // The phone can take many seconds to say where it is. An answer to a question the member has
  // left behind must not narrow what they opened since.
  const locateRequest = useRef(0);

  const resetFilters = useCallback(() => {
    locateRequest.current += 1;
    setIsLocating(false);
    setSearch('');
    setTypeFilter('all');
    setCategoryId(null);
    setHoursRange('any');
    setServiceFilter('any');
    setPostedWithin('any');
    setSortMode('recommended');
    setShowFilters(false);
    setNearMeCoordinates(null);
    setRadiusKm(DEFAULT_RADIUS_KM);
    setLocationError(null);
    setLocationBlocked(false);
  }, []);

  const showNearMe = useCallback(async () => {
    locateRequest.current += 1;
    const request = locateRequest.current;
    const isWanted = () => locateRequest.current === request;
    setIsLocating(true);
    setLocationError(null);
    setLocationBlocked(false);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!isWanted()) return;
      if (permission.status !== 'granted') {
        setLocationError(t('locationPermissionDenied'));
        setLocationBlocked(permission.canAskAgain === false);
        return;
      }

      const current = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      if (!isWanted()) return;
      setNearMeCoordinates({
        lat: current.coords.latitude,
        lng: current.coords.longitude,
      });
      void Haptics.selectionAsync();
    } catch {
      if (!isWanted()) return;
      setLocationError(t('locationUnavailable'));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      if (isWanted()) setIsLocating(false);
    }
  }, [t]);

  const handleNearMePress = useCallback(async () => {
    if (nearMeCoordinates) {
      setNearMeCoordinates(null);
      setLocationError(null);
      setLocationBlocked(false);
      return;
    }
    await showNearMe();
  }, [nearMeCoordinates, showNearMe]);

  /*
    Explore opens this page on one theme (?category=7), on what is near (?near=1) or on every
    listing (?all=1), also while the tab is already open. Choices made earlier go, or the link would show something else.
    The words are taken off the address once obeyed, or the same link would do nothing twice.
  */
  const navigation = useNavigation();
  const { category: linkedCategory, near: linkedNear, all: linkedAll } = useLocalSearchParams<{ category?: string; near?: string; all?: string }>();
  useEffect(() => {
    if (!linkedCategory && !linkedNear && !linkedAll) return;
    resetFilters();
    if (Number(linkedCategory) > 0) setCategoryId(Number(linkedCategory));
    if (linkedNear === '1') void showNearMe();
    navigation.setParams({ category: undefined, near: undefined, all: undefined } as never);
  }, [linkedAll, linkedCategory, linkedNear, navigation, resetFilters, showNearMe]);

  // Listings with a save/unsave request in flight. A second tap while the first is still
  // travelling used to race the two requests and could leave the icon and the server
  // disagreeing (audit 2026-09-07, A/F-19).
  const savingListingsRef = useRef(new Set<number>());
  const handleToggleSave = useCallback(async (listingId: number, currentlySaved: boolean) => {
    if (savingListingsRef.current.has(listingId)) return;
    savingListingsRef.current.add(listingId);
    announceListingSaved(listingId, !currentlySaved);

    try {
      if (currentlySaved) {
        await unsaveExchange(listingId);
      } else {
        await saveExchange(listingId);
      }
      // Again: a page asked for before the save may have arrived in the meantime.
      announceListingSaved(listingId, !currentlySaved);
      void Haptics.selectionAsync();
    } catch (err) {
      announceListingSaved(listingId, currentlySaved);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({
        title: t('detail.actionFailedTitle'),
        description: describeApiError(err, t('detail.saveFailed')),
        variant: 'danger',
      });
    } finally {
      savingListingsRef.current.delete(listingId);
    }
  }, [showToast, t]);

  /**
   * 🔴 The search field is the ONLY thing pinned.
   *
   * Everything else — the title, the count, the choices — scrolls with the list, which is what
   * the app's other list screens do. Measured at 420dpi before the change: the pinned block
   * was 331dp and left 48% of the screen for the list. Searching is the one thing a member
   * wants without scrolling back to the top; the rest is set once and then in the way.
   */
  const pinnedSearch = (
    <SearchInput
      testID="listings-search"
      value={search}
      onChangeText={(text) => {
        setSearch(text);
        setLocationError(null);
        setLocationBlocked(false);
      }}
      placeholder={t('searchPlaceholder')}
      clearLabel={t('clearSearch')}
      returnKeyType="search"
      accessibilityLabel={t('searchPlaceholder')}
      containerClassName="mb-0"
    />
  );

  const total = response?.meta.total_items ?? null;
  // With no rows the message below says why; "0 results" after a failed load would be untrue.
  const countLabel = items.length === 0
    ? isLoading ? t('resultsLoading') : null
    : total === null ? null : t('resultsCount', { count: total });

  /*
    Kept slim on purpose: with the old block (426dp) no whole listing was visible when the
    page opened. The order and the rarer choices are behind Filters.
  */
  const controls = (
    <View className="gap-2 pb-2">
      {/* At large text the title and the two buttons cannot share a row: the title broke
          mid-word ("Listin / gs"). Stack them instead. */}
      <View
        testID="exchanges-header-row"
        className={stackHeader ? 'gap-2 px-4' : 'flex-row items-center justify-between gap-3 px-4'}
      >
        <View className="min-w-0 shrink">
          <Text accessibilityRole="header" className="text-xl font-bold" style={{ color: theme.text }}>
            {t('title')}
          </Text>
          {countLabel ? (
            <Text
              testID="listings-count"
              accessibilityLiveRegion="polite"
              className="text-xs"
              style={{ color: theme.textSecondary }}
            >
              {countLabel}
            </Text>
          ) : null}
        </View>
        <View className="flex-row flex-wrap items-center gap-2">
          <HeroButton
            size="sm"
            variant={showFilters ? 'primary' : 'secondary'}
            testID="listings-filters"
            onPress={() => setShowFilters((current) => !current)}
            accessibilityState={{ expanded: showFilters }}
            style={{ minHeight: 48 }}
          >
            {showFilters ? <AccentIcon name="options-outline" size={15} /> : <Ionicons name="options-outline" size={15} color={theme.textMuted} />}
            <HeroButton.Label>
              {filterCount > 0 ? t('filtersWithCount', { count: filterCount }) : t('filters')}
            </HeroButton.Label>
          </HeroButton>
          <HeroButton
            isIconOnly
            size="md"
            variant="primary"
            testID="listings-new"
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              router.push('/(modals)/new-exchange');
            }}
            accessibilityLabel={t('newListing')}
          >
            <AccentIcon name="add" size={20} />
          </HeroButton>
        </View>
      </View>

      {/*
        🔴 The only in-app doors to the member's own listings (in every state: this list shows
        only live, approved ones) and to the exchanges they are part of. Both had been
        reachable by link alone (audit 2026-09-06), so both keep their words.
      */}
      <View className="flex-row flex-wrap gap-2 px-4">
        <Door
          testID="exchanges-my-listings"
          icon="clipboard-outline"
          label={t('mine.title')}
          color={accent}
          onPress={() => router.push('/(modals)/my-listings' as Href)}
        />
        <Door
          testID="exchanges-my-exchanges"
          icon="swap-horizontal-outline"
          label={t('requests.title')}
          color={accent}
          onPress={() => router.push('/(modals)/exchange-requests')}
        />
      </View>

      <ChoiceStrip
        label={t('type')}
        trailing={
          <Choice
            testID="listings-near-me"
            label={t('nearMe')}
            icon="location-outline"
            selected={nearMeCoordinates !== null}
            busy={isLocating}
            onPress={() => void handleNearMePress()}
          />
        }
      >
        {typeOptions.map((option) => (
          <Choice
            key={option.value}
            testID={`listings-type-${option.value}`}
            label={t(option.labelKey)}
            icon={option.icon}
            selected={typeFilter === option.value}
            onPress={() => setTypeFilter(option.value)}
          />
        ))}
      </ChoiceStrip>

      {nearMeCoordinates ? (
        <View className="gap-1">
          <ChoiceStrip label={t('radiusLabel')}>
            {RADIUS_OPTIONS.map((option) => (
              <Choice
                key={option}
                testID={`listings-radius-${option}`}
                label={t('radiusKm', { radius: option })}
                selected={radiusKm === option}
                onPress={() => setRadiusKm(option)}
              />
            ))}
          </ChoiceStrip>
          <Text className="px-4 text-xs leading-4" style={{ color: theme.textSecondary }}>
            {t('nearMeNote')}
          </Text>
        </View>
      ) : null}

      {/* No distance choice without a position: it used to be offered, and did nothing. */}
      {locationError ? (
        <View className="flex-row flex-wrap items-center gap-2 px-4" accessibilityRole="alert">
          <Text className="text-sm leading-5" style={{ color: theme.error }}>{locationError}</Text>
          {locationBlocked ? (
            <HeroButton size="sm" variant="secondary" onPress={() => { void Linking.openSettings().catch(() => undefined); }}>
              <HeroButton.Label>{t('notifications:permissionCard.openSettings')}</HeroButton.Label>
            </HeroButton>
          ) : null}
        </View>
      ) : null}

      {showFilters ? (
        <View className="gap-3 py-1">
          {nearMeCoordinates ? null : (
            <FilterStrip label={t('sort.label')} options={sortOptions} value={sortMode} onChange={setSortMode} />
          )}
          {categories.length > 0 || categoriesLoading || categoriesError ? (
            <FilterSection label={t('category')}>
              {categoriesError ? (
                <Choice
                  label={t('categoriesRetry')}
                  icon="refresh-outline"
                  selected={false}
                  onPress={() => setCategoriesAttempt((n) => n + 1)}
                />
              ) : null}
              <Choice
                label={categories.length === 0 && categoriesLoading ? t('categoriesLoading') : t('filterAllCategories')}
                selected={categoryId === null}
                onPress={() => setCategoryId(null)}
              />
              {categories.map((category) => (
                <Choice
                  key={category.id}
                  label={category.name}
                  selected={categoryId === category.id}
                  onPress={() => setCategoryId(category.id)}
                />
              ))}
            </FilterSection>
          ) : null}
          <FilterStrip label={t('duration.label')} options={durationOptions} value={hoursRange} onChange={setHoursRange} />
          <FilterStrip label={t('service.label')} options={serviceOptions} value={serviceFilter} onChange={setServiceFilter} />
          <FilterStrip label={t('posted.label')} options={postedOptions} value={postedWithin} onChange={setPostedWithin} />
        </View>
      ) : null}

      {/* With no rows the message below has the same button. */}
      {isNarrowed && items.length > 0 ? (
        <View className="flex-row px-4">
          <HeroButton size="sm" variant="ghost" onPress={resetFilters}>
            <Ionicons name="close-outline" size={16} color={theme.textMuted} />
            <HeroButton.Label style={{ color: theme.textSecondary }}>{t('clearFilters')}</HeroButton.Label>
          </HeroButton>
        </View>
      ) : null}

      {error && items.length > 0 && failure?.page === 'first' ? (
        <View className="px-4">
          <RefreshFailedNotice error={error} onRetry={refresh} isRetrying={isLoading} />
        </View>
      ) : null}
    </View>
  );

  function renderEmpty() {
    if (isLoading) {
      return (
        <><ExchangeCardSkeleton /><ExchangeCardSkeleton /><ExchangeCardSkeleton /><ExchangeCardSkeleton /><ExchangeCardSkeleton /></>
      );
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
    return (
      <ListMessage icon="search-outline" title={t('empty')} subtitle={isNarrowed ? t('emptySubtitle') : t('emptyNoListings')}>
        {isNarrowed ? (
          <HeroButton size="sm" variant="secondary" onPress={resetFilters}>
            <HeroButton.Label>{t('clearFilters')}</HeroButton.Label>
          </HeroButton>
        ) : (
          <HeroButton size="sm" variant="primary" onPress={() => router.push('/(modals)/new-exchange')}>
            <AccentIcon name="add" size={16} />
            <HeroButton.Label>{t('newListing')}</HeroButton.Label>
          </HeroButton>
        )}
      </ListMessage>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>

      <View className="px-4 pb-2 pt-3">
        {pinnedSearch}
      </View>

      <FlatList<Exchange>
        ref={listRef}
        data={items}
        keyExtractor={(item) => String(item.id)}
        renderItem={({ item }) => <ExchangeCard exchange={item} onToggleSave={canSave ? handleToggleSave : undefined} />}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        /*
          🔴 The controls are the list's HEADER, not a fixed block above it. As a sibling
          they were on screen for ever and the list lived in what was left.
        */
        ListHeaderComponent={controls}
        refreshControl={
          <RefreshControl refreshing={isLoading && items.length > 0} onRefresh={handleRefresh} tintColor={brand} colors={[brand]} />
        }
        // 🔴 After a failure only Retry asks again. A FlatList calls this each time its footer
        // changes height, so the message itself would set off the next request.
        onEndReached={() => { if (!nextPageFailed) loadMore(); }}
        onEndReachedThreshold={0.3}
        initialNumToRender={6}
        maxToRenderPerBatch={8}
        windowSize={11}
        ListEmptyComponent={renderEmpty()}
        ListFooterComponent={
          items.length === 0 ? null
          : nextPageFailed ? (
            <ErrorState subtitle={error ?? undefined} onRetry={loadMore} isRetrying={isLoading || isLoadingMore} />
          ) : isLoadingMore ? (
            <View className="items-center py-4"><Spinner size="sm" /></View>
          ) : !hasMore && !isLoading && !error ? (
            <View className="items-center py-4">
              <Text className="text-xs" style={{ color: theme.textSecondary }}>{t('common:endOfList')}</Text>
            </View>
          ) : null
        }
        contentContainerStyle={{ paddingBottom: 112 }}
      />
    </SafeAreaView>
  );
}

function Door({ testID, icon, label, color, onPress }: {
  testID: string;
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  color: string;
  onPress: () => void;
}) {
  return (
    // Shares the row, and takes one of its own when the words need it.
    <HeroButton size="sm" variant="secondary" testID={testID} onPress={onPress} style={{ flexGrow: 1, minHeight: 48 }}>
      <Ionicons name={icon} size={15} color={color} />
      <HeroButton.Label>{label}</HeroButton.Label>
    </HeroButton>
  );
}

function FilterSection({ label, children }: { label: string; children: ReactNode }) {
  const theme = useTheme();
  return (
    <View className="gap-1">
      <Text className="px-4 text-xs font-bold" style={{ color: theme.textSecondary }}>{label}</Text>
      <ChoiceStrip label={label}>{children}</ChoiceStrip>
    </View>
  );
}

function FilterStrip<T extends string>({ label, options, value, onChange }: {
  label: string;
  options: Option<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  const { t } = useTranslation('exchanges');
  return (
    <FilterSection label={label}>
      {options.map((option) => (
        <Choice
          key={option.value}
          label={t(option.labelKey)}
          icon={option.icon}
          selected={value === option.value}
          onPress={() => onChange(option.value)}
        />
      ))}
    </FilterSection>
  );
}

export default withRouteGate(ExchangesScreen, 'exchanges');
