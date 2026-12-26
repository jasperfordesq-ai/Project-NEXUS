// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { FlatList, Linking, RefreshControl, Text, useWindowDimensions, View } from 'react-native';
import { useScrollToTop } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams, useNavigation, type Href } from 'expo-router';
import * as Location from 'expo-location';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import EventCard from '@/components/events/EventCard';
import AccentIcon from '@/components/ui/AccentIcon';
import { Choice, ChoiceStrip } from '@/components/ui/ChoiceStrip';
import ErrorState from '@/components/ui/ErrorState';
import { Ionicons } from '@/components/ui/Icon';
import ListMessage from '@/components/ui/ListMessage';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import SearchInput from '@/components/ui/SearchInput';
import { EventCardSkeleton } from '@/components/ui/Skeleton';
import { withRouteGate } from '@/components/withRouteGate';
import {
  getCanonicalEvents,
  getEventCategories,
  type CanonicalEvent,
  type CanonicalEventsResponse,
  type EventCategory,
  type EventStepFreeFilter,
} from '@/lib/api/events';
import { eventsVersion, onEventAnnounced } from '@/lib/events/eventChanges';
import { mayCreateEvents } from '@/lib/events/eventState';
import * as Haptics from '@/lib/haptics';
import { useAuth } from '@/lib/hooks/useAuth';
import { useDebounce } from '@/lib/hooks/useDebounce';
import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';

/** A page of events, marked with the choices (search, filters, place) it answers. */
type EventsPage = CanonicalEventsResponse & { listKey: string };

function extractEventsPage(response: EventsPage) {
  return { items: response.data, cursor: response.meta.cursor ?? null, hasMore: response.meta.has_more };
}

type When = 'upcoming' | 'past';
type StepFreeSelection = 'any' | EventStepFreeFilter;

const WHEN_OPTIONS: readonly When[] = ['upcoming', 'past'];
const STEP_FREE_OPTIONS: readonly StepFreeSelection[] = ['any', 'yes', 'no', 'unknown'];
const RADIUS_OPTIONS = [5, 10, 25, 50, 100] as const;
const DEFAULT_RADIUS_KM = 25;

/** Away longer than this, a member is shown what is new rather than where they were. */
const FRESH_FOR_MS = 10 * 60_000;

function EventsScreen() {
  const { t, i18n } = useTranslation(['events', 'exchanges', 'common']);
  const { user } = useAuth();
  const brand = usePrimaryColor();
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const stackHeader = fontScale > 1.3;
  const mayCreate = mayCreateEvents(user);
  const listRef = useRef<FlatList<CanonicalEvent>>(null);
  useScrollToTop(listRef);

  /*
    "My events" — only events the member organises or is going to (`scope=mine`), whichever of
    Upcoming and Past is showing. The member's own profile opens the page on it with
    ?scope=mine, also while this tab is already open. The word is taken off the address once
    it has been obeyed, or the same link would do nothing the second time.
  */
  const navigation = useNavigation();
  const { scope, when: linkedWhen } = useLocalSearchParams<{ scope?: string; when?: string }>();
  const [mine, setMine] = useState(scope === 'mine');
  useEffect(() => {
    if (scope !== 'mine') return;
    setMine(true);
    navigation.setParams({ scope: undefined } as never);
  }, [navigation, scope]);

  const [when, setWhen] = useState<When>('upcoming');
  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [categories, setCategories] = useState<EventCategory[]>([]);
  const [categoriesLoading, setCategoriesLoading] = useState(true);
  const [categoriesError, setCategoriesError] = useState(false);
  const [categoriesAttempt, setCategoriesAttempt] = useState(0);
  const [stepFree, setStepFree] = useState<StepFreeSelection>('any');
  const [showFilters, setShowFilters] = useState(false);
  const [position, setPosition] = useState<{ lat: number; lng: number } | null>(null);
  const [radiusKm, setRadiusKm] = useState<number>(DEFAULT_RADIUS_KM);
  const [isLocating, setIsLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  // The phone will not ask again after a permanent refusal, so the only way back is the app's
  // page in the phone settings.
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
    getEventCategories()
      .then((response) => { if (!cancelled) setCategories(response.data ?? []); })
      .catch(() => { if (!cancelled) setCategoriesError(true); })
      .finally(() => { if (!cancelled) setCategoriesLoading(false); });
    return () => { cancelled = true; };
  }, [categoriesAttempt, language]);

  const listKey = [
    language, when, mine, categoryId, stepFree,
    position ? `${position.lat},${position.lng},${radiusKm}` : '',
    debouncedSearch,
  ].join('|');
  const currentListKey = useRef(listKey);
  useEffect(() => { currentListKey.current = listKey; }, [listKey]);

  const fetchEvents = useCallback(async (cursor: string | null): Promise<EventsPage> => {
    try {
      const page = await getCanonicalEvents(when, cursor, 20, {
        stepFree: stepFree === 'any' ? null : stepFree,
        ...(mine ? { mine: true } : {}),
        ...(categoryId !== null ? { categoryId } : {}),
        ...(debouncedSearch ? { search: debouncedSearch } : {}),
        ...(position ? { near: { ...position, radiusKm } } : {}),
      });
      return { ...page, listKey };
    } catch (err) {
      if (currentListKey.current === listKey) setFailure({ listKey, page: cursor === null ? 'first' : 'next' });
      throw err;
    }
  }, [categoryId, debouncedSearch, listKey, mine, position, radiusKm, stepFree, when]);

  const { items: loadedItems, response, isLoading: isFetching, isLoadingMore, error: loadError, hasMore, loadMore, refresh, mutateItems } =
    usePaginatedApi<CanonicalEvent, EventsPage>(fetchEvents, extractEventsPage, [listKey]);
  // The hook starts the new request just AFTER the screen has drawn the new choice, so an
  // answer to another choice, or its error, counts as still loading (as on Listings).
  const isAnswered = response?.listKey === listKey;
  const items = isAnswered ? loadedItems : [];
  const error = failure?.listKey === listKey ? loadError : null;
  const isLoading = isFetching || (!isAnswered && !error);
  const nextPageFailed = Boolean(error) && failure?.page === 'next';

  /*
    🔴 Coming back from an event keeps the member's place. Loading again on every return cut
    the list to its first 20. What changed on the event's own page arrives through
    `onEventAnnounced`; the list loads again only when `eventsVersion()` moved or after a long
    time away. Through a ref, or the effect would ask the server again on every new choice.
  */
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const seenVersion = useRef(eventsVersion());
  const leftAt = useRef<number | null>(null);
  useFocusEffect(
    useCallback(() => {
      const wasAwayLong = leftAt.current !== null && Date.now() - leftAt.current > FRESH_FOR_MS;
      if (seenVersion.current !== eventsVersion() || wasAwayLong) {
        seenVersion.current = eventsVersion();
        refreshRef.current();
      }
      return () => { leftAt.current = Date.now(); };
    }, []),
  );
  useEffect(() => onEventAnnounced((changed) => {
    // One event read on its own has no distance and no faces: those stay as they were listed.
    mutateItems((rows) => rows.map((row) => (row.id === changed.id
      ? { ...changed, distance_km: row.distance_km, going_preview: row.going_preview, series: row.series }
      : row)));
  }), [mutateItems]);

  const filterCount = [categoryId !== null, stepFree !== 'any'].filter(Boolean).length;
  // From the delayed text, which is what the answer on screen was asked for.
  const isNarrowed = Boolean(debouncedSearch) || filterCount > 0 || position !== null;

  const clearLocationProblem = useCallback(() => {
    setLocationError(null);
    setLocationBlocked(false);
  }, []);

  const resetFilters = useCallback(() => {
    setSearch('');
    setCategoryId(null);
    setStepFree('any');
    setShowFilters(false);
    setPosition(null);
    setRadiusKm(DEFAULT_RADIUS_KM);
    clearLocationProblem();
  }, [clearLocationProblem]);

  const handleNearMePress = useCallback(async () => {
    clearLocationProblem();
    if (position) {
      setPosition(null);
      return;
    }
    setIsLocating(true);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== 'granted') {
        setLocationError(t('nearMe.permissionDenied'));
        setLocationBlocked(permission.canAskAgain === false);
        return;
      }
      const current = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      setPosition({ lat: current.coords.latitude, lng: current.coords.longitude });
      void Haptics.selectionAsync();
    } catch {
      setLocationError(t('exchanges:locationUnavailable'));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      setIsLocating(false);
    }
  }, [clearLocationProblem, position, t]);

  // Explore's "See all" (?when=upcoming): every upcoming event, whatever was chosen here before.
  useEffect(() => {
    if (linkedWhen !== 'upcoming') return;
    resetFilters();
    setMine(false);
    setWhen('upcoming');
    navigation.setParams({ when: undefined } as never);
  }, [linkedWhen, navigation, resetFilters]);

  const openCreate = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    router.push('/(modals)/new-event' as Href);
  }, []);

  // The server sends no total, so a number is shown only once the whole list is here: "20
  // events" with more to come would be untrue. With no rows the message below says why.
  const countLabel = items.length === 0
    ? isLoading ? t('resultsLoading') : null
    : hasMore ? null : t('resultsCount', { count: items.length });

  const controls = (
    <View className="gap-2 pb-2">
      <View
        testID="events-header-row"
        // At large text the title and the buttons cannot share a row: the title would break mid-word.
        className={stackHeader ? 'gap-2 px-4' : 'flex-row items-center justify-between gap-3 px-4'}
      >
        <View className="min-w-0 shrink">
          <Text accessibilityRole="header" className="text-xl font-bold" style={{ color: theme.text }}>{t('title')}</Text>
          {countLabel ? (
            <Text testID="events-count" accessibilityLiveRegion="polite" className="text-xs" style={{ color: theme.textSecondary }}>
              {countLabel}
            </Text>
          ) : null}
        </View>
        <View className="flex-row flex-wrap items-center gap-2">
          <HeroButton
            size="sm"
            variant={showFilters ? 'primary' : 'secondary'}
            testID="events-filters"
            onPress={() => setShowFilters((current) => !current)}
            accessibilityState={{ expanded: showFilters }}
            style={{ minHeight: 48 }}
          >
            {showFilters ? <AccentIcon name="options-outline" size={15} /> : <Ionicons name="options-outline" size={15} color={theme.textMuted} />}
            <HeroButton.Label>
              {filterCount > 0 ? t('exchanges:filtersWithCount', { count: filterCount }) : t('exchanges:filters')}
            </HeroButton.Label>
          </HeroButton>
          {mayCreate ? (
            <HeroButton isIconOnly size="md" variant="primary" testID="events-new" onPress={openCreate} accessibilityLabel={t('createEvent')}>
              <AccentIcon name="add" size={20} />
            </HeroButton>
          ) : null}
        </View>
      </View>

      <ChoiceStrip
        label={t('whenLabel')}
        trailing={
          <>
            <Choice
              testID="events-my-events-toggle"
              label={t('myEvents.button')}
              icon="person-outline"
              selected={mine}
              onPress={() => setMine((current) => !current)}
            />
            <Choice
              testID="events-near-me"
              label={t('exchanges:nearMe')}
              icon="location-outline"
              selected={position !== null}
              busy={isLocating}
              onPress={() => void handleNearMePress()}
            />
          </>
        }
      >
        {WHEN_OPTIONS.map((option) => (
          <Choice key={option} testID={`events-when-${option}`} label={t(option)} selected={when === option} onPress={() => setWhen(option)} />
        ))}
      </ChoiceStrip>

      {position ? (
        <View className="gap-1">
          <ChoiceStrip label={t('exchanges:radiusLabel')}>
            {RADIUS_OPTIONS.map((option) => (
              <Choice
                key={option}
                testID={`events-radius-${option}`}
                label={t('exchanges:radiusKm', { radius: option })}
                selected={radiusKm === option}
                onPress={() => setRadiusKm(option)}
              />
            ))}
          </ChoiceStrip>
          <Text className="px-4 text-xs leading-4" style={{ color: theme.textSecondary }}>{t('nearMe.note')}</Text>
        </View>
      ) : null}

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
          {categories.length > 0 || categoriesLoading || categoriesError ? (
            <FilterSection label={t('exchanges:category')}>
              {categoriesError ? (
                <Choice
                  label={t('exchanges:categoriesRetry')}
                  icon="refresh-outline"
                  selected={false}
                  onPress={() => setCategoriesAttempt((n) => n + 1)}
                />
              ) : null}
              <Choice
                label={categories.length === 0 && categoriesLoading ? t('exchanges:categoriesLoading') : t('exchanges:filterAllCategories')}
                selected={categoryId === null}
                onPress={() => setCategoryId(null)}
              />
              {categories.map((category) => (
                <Choice
                  key={category.id}
                  testID={`events-category-${category.id}`}
                  label={category.name}
                  selected={categoryId === category.id}
                  onPress={() => setCategoryId(category.id)}
                />
              ))}
            </FilterSection>
          ) : null}
          <FilterSection label={t('accessibilityFilter.label')} hint={t('accessibilityFilter.hint')}>
            {STEP_FREE_OPTIONS.map((option) => (
              <Choice
                key={option}
                testID={`events-step-free-${option}`}
                label={t(`accessibilityFilter.options.${option}`)}
                selected={stepFree === option}
                onPress={() => setStepFree(option)}
              />
            ))}
          </FilterSection>
        </View>
      ) : null}

      {/* With no rows the message below has the same button. */}
      {isNarrowed && items.length > 0 ? (
        <View className="flex-row px-4">
          <HeroButton size="sm" variant="ghost" onPress={resetFilters}>
            <Ionicons name="close-outline" size={16} color={theme.textMuted} />
            <HeroButton.Label style={{ color: theme.textSecondary }}>{t('exchanges:clearFilters')}</HeroButton.Label>
          </HeroButton>
        </View>
      ) : null}

      {error && items.length > 0 && failure?.page === 'first' ? (
        <View className="px-4"><RefreshFailedNotice error={error} onRetry={refresh} isRetrying={isLoading} /></View>
      ) : null}
    </View>
  );

  function renderEmpty() {
    if (isLoading) {
      return <><EventCardSkeleton /><EventCardSkeleton /><EventCardSkeleton /><EventCardSkeleton /><EventCardSkeleton /></>;
    }
    if (error) {
      return (
        <ListMessage icon="warning-outline" iconColor={theme.error} title={t('loadError')} subtitle={error}>
          <HeroButton size="sm" variant="primary" onPress={refresh}>
            <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
          </HeroButton>
        </ListMessage>
      );
    }
    if (isNarrowed) {
      return (
        <ListMessage icon="search-outline" title={t('emptyFiltered')} subtitle={t('exchanges:emptySubtitle')}>
          <HeroButton size="sm" variant="secondary" onPress={resetFilters}>
            <HeroButton.Label>{t('exchanges:clearFilters')}</HeroButton.Label>
          </HeroButton>
        </ListMessage>
      );
    }
    const other: When = when === 'upcoming' ? 'past' : 'upcoming';
    return (
      <ListMessage
        icon="calendar-outline"
        title={t(when === 'upcoming' ? 'emptyUpcoming' : 'emptyPast')}
        subtitle={mine ? t('myEvents.hint') : undefined}
      >
        {/* Somebody who has been to things may have nothing coming up, and the other way round. */}
        {mine ? (
          <>
            <HeroButton size="sm" variant="secondary" testID="events-empty-other" onPress={() => setWhen(other)}>
              <HeroButton.Label>{t(other === 'past' ? 'showPast' : 'showUpcoming')}</HeroButton.Label>
            </HeroButton>
            <HeroButton size="sm" variant="secondary" onPress={() => setMine(false)}>
              <HeroButton.Label>{t('showEveryones')}</HeroButton.Label>
            </HeroButton>
          </>
        ) : mayCreate && when === 'upcoming' ? (
          <HeroButton size="sm" variant="primary" onPress={openCreate}>
            <AccentIcon name="add" size={16} />
            <HeroButton.Label>{t('createEvent')}</HeroButton.Label>
          </HeroButton>
        ) : null}
      </ListMessage>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      {/* 🔴 The only thing pinned: everything else scrolls with the list (as on Listings). */}
      <View className="px-4 pb-2 pt-3">
        <SearchInput
          testID="events-search"
          value={search}
          onChangeText={setSearch}
          placeholder={t('searchPlaceholder')}
          clearLabel={t('exchanges:clearSearch')}
          returnKeyType="search"
          containerClassName="mb-0"
        />
      </View>

      <FlatList<CanonicalEvent>
        ref={listRef}
        data={items}
        keyExtractor={(item) => String(item.id)}
        renderItem={({ item }) => <EventCard event={item} />}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ListHeaderComponent={controls}
        refreshControl={
          <RefreshControl
            refreshing={isLoading && items.length > 0}
            onRefresh={() => {
              setCategoriesAttempt((n) => n + 1);
              refresh();
            }}
            tintColor={brand}
            colors={[brand]}
          />
        }
        // 🔴 After a failure only Retry asks again: a FlatList calls this each time its footer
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
            <View testID="events-load-more-error">
              <ErrorState subtitle={error ?? undefined} onRetry={loadMore} isRetrying={isLoading || isLoadingMore} />
            </View>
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

function FilterSection({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const theme = useTheme();
  return (
    <View className="gap-1">
      <Text className="px-4 text-xs font-bold" style={{ color: theme.textSecondary }}>{label}</Text>
      {hint ? <Text className="px-4 text-xs leading-4" style={{ color: theme.textSecondary }}>{hint}</Text> : null}
      <ChoiceStrip label={label}>{children}</ChoiceStrip>
    </View>
  );
}

export default withRouteGate(EventsScreen, 'events');
