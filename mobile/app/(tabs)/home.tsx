// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { contrastText , withAlpha } from '@/lib/utils/color';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FlatList, RefreshControl, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';
import { useScrollToTop } from '@react-navigation/native';
import { Ionicons } from '@/components/ui/Icon';
import { Card as HeroCard, Surface } from 'heroui-native';
import { Tabs } from '@/components/ui/NativeTabs';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { Chip } from '@/components/ui/StatusChip';

import { reportException } from '@/lib/observability/report';
import { useTranslation } from 'react-i18next';
import ErrorState from '@/components/ui/ErrorState';
import { excludeGamificationMilestones, getFeed, type FeedFilter, type FeedItem as FeedItemType, type FeedMode, type FeedResponse } from '@/lib/api/feed';
import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { getMe, type User } from '@/lib/api/auth';
import { useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useRealtimeContext } from '@/lib/context/RealtimeContext';
import FeedItem, { type FeedCommentTarget, type FeedReactorsTarget } from '@/components/FeedItem';
import CommentSheet from '@/components/comments/CommentSheet';
import ReactorsSheet from '@/components/reactions/ReactorsSheet';
import LocationMissingCard from '@/components/LocationMissingCard';
import PushPermissionCard from '@/components/PushPermissionCard';
import CommunityMonthHighlight, { useCommunityMonthTotals } from '@/components/CommunityMonthHighlight';
import TenantBanner from '@/components/TenantBanner';
import { FeedItemSkeleton } from '@/components/ui/Skeleton';
import FAB from '@/components/ui/FAB';
import EmptyState from '@/components/ui/EmptyState';
import AccentIcon from '@/components/ui/AccentIcon';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { useFeedListEdits } from '@/lib/feed/feedListEdits';
import { useNewPostsNotice } from '@/lib/feed/useNewPostsNotice';
import { useAccentForeground, useReadableAccent } from '@/lib/theme/accentForeground';
import * as Haptics from '@/lib/haptics';
import { feedVersion } from '@/lib/feedRefreshSignal';
import NativePressable from '@/components/ui/NativePressable';

function extractFeedPage(response: FeedResponse) {
  if (!response?.data || !response?.meta) {
    console.error('Unexpected feed response shape:', response);
    reportException(new Error('Unexpected feed response shape'));
    return { items: [], cursor: null, hasMore: false };
  }
  const seen = new Set<string>();
  // Gamification milestone cards are not feed content — see
  // excludeGamificationMilestones. Dropped before dedupe so a stale cached page
  // cannot leave a blank row behind.
  const unique = excludeGamificationMilestones(response.data).filter((item) => {
    const key = `${item.type}-${item.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return {
    items: unique,
    cursor: response.meta.cursor ?? null,
    hasMore: response.meta.has_more ?? false,
  };
}

const FILTER_OPTIONS: { key: FeedFilter; icon: keyof typeof Ionicons.glyphMap }[] = [
  { key: 'all', icon: 'albums-outline' },
  { key: 'following', icon: 'people-outline' },
  { key: 'saved', icon: 'bookmark-outline' },
  { key: 'posts', icon: 'chatbox-ellipses-outline' },
  { key: 'listings', icon: 'swap-horizontal-outline' },
  { key: 'events', icon: 'calendar-outline' },
  { key: 'polls', icon: 'stats-chart-outline' },
  { key: 'challenges', icon: 'trophy-outline' },
  { key: 'volunteering', icon: 'heart-outline' },
];

const LISTING_SUBFILTERS = ['offer', 'request'] as const;

/** The month in the community comes after this many posts: above them it pushed the first one off most screens. */
const POSTS_BEFORE_MONTH = 3;

export default function HomeScreen() {
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  const { t } = useTranslation(['home', 'common', 'exchanges']);
  const { displayName, user } = useAuth();
  const { hasModule, tenant } = useTenant();
  /*
    A community with the feed module OFF still had its whole feed fetched and rendered here —
    only the composer was hidden (audit 2026-09-07, A/F-10). Unknown configuration (tenant
    still loading, offline cold start) keeps the feed, like every other gate in the app.
  */
  const feedUnavailable = tenant !== null && !hasModule('feed');
  const primary = useReadableAccent();
  const onAccent = useAccentForeground();
  const theme = useTheme();
  // "Show latest activity first" in Settings decides how the page opens; the tabs above the
  // feed still change it for now. Until 28 Dec 2026 the setting was saved and never read here.
  const knownPreference = (user as User | null)?.prefers_chronological_feed;
  const [fetchedPreference, setFetchedPreference] = useState(false);
  const latestFirst = knownPreference ?? fetchedPreference;
  const userId = user?.id;
  // The profile that comes with signing in is a short one, without this setting.
  const mustAsk = userId !== undefined && knownPreference === undefined;
  useEffect(() => {
    if (!mustAsk) return undefined;
    let cancelled = false;
    void getMe()
      .then(({ data: me }) => { if (!cancelled) setFetchedPreference(me?.prefers_chronological_feed === true); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [mustAsk, userId]);
  const [pickedMode, setFeedMode] = useState<FeedMode | null>(null);
  useEffect(() => { setFeedMode(null); }, [latestFirst]);
  const feedMode: FeedMode = pickedMode ?? (latestFirst ? 'recent' : 'ranking');
  const [filter, setFilter] = useState<FeedFilter>('all');
  const [subFilter, setSubFilter] = useState<string | null>(null);
  const [commentTarget, setCommentTarget] = useState<FeedCommentTarget | null>(null);
  const [reactorsTarget, setReactorsTarget] = useState<FeedReactorsTarget | null>(null);

  const fetchFeed = useCallback(
    (cursor: string | null) => getFeed(1, cursor, { filter, mode: feedMode, subtype: subFilter }),
    [feedMode, filter, subFilter],
  );

  const { items, isLoading, isLoadingMore, error, hasMore, loadMore, refresh, mutateItems } =
    usePaginatedApi<FeedItemType, FeedResponse>(fetchFeed, extractFeedPage, [feedMode, filter, subFilter], {
      enabled: !feedUnavailable,
      /*
        The feed is the one list where `id` alone is not identity: a post and a listing can
        carry the same number, so the pair is the key. Deliberately the same expression as
        `keyExtractor` below — if the two ever disagree, the list de-duplicates on one rule
        and renders on another.
      */
      getKey: (item) => `${item.type}-${item.id}`,
    });

  useFeedListEdits(mutateItems);

  const listRef = useRef<FlatList<FeedItemType>>(null);
  useScrollToTop(listRef);

  /*
    The hook reports one `error` for a refresh and for the next page, so each result is kept
    when its request ends. A failed refresh stays true while older posts are loaded below it:
    the newest ones are still missing.
  */
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [moreFailed, setMoreFailed] = useState(false);
  const errorRef = useRef(error);
  errorRef.current = error;
  const hasItemsRef = useRef(false);
  hasItemsRef.current = items.length > 0;
  useEffect(() => {
    setMoreFailed(false);
    // While a retry runs the notice stays, with its own spinner.
    if (!isLoading) setRefreshError(hasItemsRef.current ? errorRef.current : null);
  }, [isLoading]);
  const wasLoadingMoreRef = useRef(false);
  // Before the screen is drawn, so the list never sees a failed page without its message.
  useLayoutEffect(() => {
    if (wasLoadingMoreRef.current && !isLoadingMore) setMoreFailed(Boolean(errorRef.current));
    wasLoadingMoreRef.current = isLoadingMore;
  }, [isLoadingMore]);
  // 🔴 After a failure only Retry asks again. A FlatList calls this each time its footer changes
  // height, so the message itself set off the next request, for as long as the member stayed there.
  const loadMoreOnScroll = useCallback(() => {
    if (!moreFailed) loadMore();
  }, [loadMore, moreFailed]);

  const { hasNewPosts, check: checkForNewPosts } = useNewPostsNotice({
    // Saved items are the member's own list; nobody else adds to it.
    enabled: !feedUnavailable && filter !== 'saved',
    items,
    isLoading,
    failed: Boolean(error),
    ownUserId: user?.id ?? null,
    fetchLatest: useCallback(
      () => getFeed(1, null, { filter, mode: 'recent', subtype: subFilter, perPage: 5 })
        .then((response) => excludeGamificationMilestones(response.data ?? [])),
      [filter, subFilter],
    ),
  });

  const [isRefreshing, setIsRefreshing] = useState(false);
  const wasRefreshingRef = useRef(false);
  // Pull to refresh also re-reads the month's community totals.
  const [highlightRefreshKey, setHighlightRefreshKey] = useState(0);

  const handleRefresh = useCallback(() => {
    setHighlightRefreshKey((key) => key + 1);
    // Nothing is fetched here, so nothing would end the spinner.
    if (feedUnavailable) return;
    setIsRefreshing(true);
    wasRefreshingRef.current = true;
    refresh();
  }, [feedUnavailable, refresh]);
  const monthTotals = useCommunityMonthTotals(highlightRefreshKey);

  const showNewPosts = useCallback(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: true });
    // For You is ranked and may put a new post far down. Recent always starts with it.
    if (feedMode === 'recent') handleRefresh();
    else setFeedMode('recent');
  }, [feedMode, handleRefresh]);

  /*
    🔴 Re-read on focus ONLY when a writer says the feed moved on.
    This screen deliberately does not refetch on every focus — it is the app's busiest
    list and a request per tab switch is real cost. But a member who writes a post and
    comes back to a list without it in reads that as a post that was not saved. The
    marker in lib/feedRefreshSignal.ts is the narrow fix: one comparison, no extra fetch
    unless something was written.
  */
  const seenFeedVersion = useRef(feedVersion());
  useFocusEffect(
    useCallback(() => {
      const current = feedVersion();
      if (current !== seenFeedVersion.current) {
        seenFeedVersion.current = current;
        refresh();
      } else {
        checkForNewPosts();
      }
    }, [checkForNewPosts, refresh]),
  );

  useEffect(() => {
    if (wasRefreshingRef.current && !isLoading) {
      wasRefreshingRef.current = false;
      setIsRefreshing(false);
    }
  }, [isLoading]);

  const { unreadNotifications } = useRealtimeContext();
  const notificationBadgeText =
    unreadNotifications > 99 ? '99+' : unreadNotifications > 0 ? String(unreadNotifications) : null;

  const handleOpenComments = useCallback((target: FeedCommentTarget) => {
    setCommentTarget(target);
  }, []);

  const handleOpenReactors = useCallback((target: FeedReactorsTarget) => {
    setReactorsTarget(target);
  }, []);

  const handleCommentCountChange = useCallback((count: number) => {
    setCommentTarget((current) => (current ? { ...current, initialCount: count } : current));
  }, []);

  const monthIndex = Math.min(POSTS_BEFORE_MONTH, items.length) - 1;
  const renderItem = useCallback(({ item, index }: { item: FeedItemType; index: number }) => {
    return (
      <>
        <FeedItem
          item={item}
          onOpenComments={handleOpenComments}
          onOpenReactors={handleOpenReactors}
        />
        {/*
          "November in {community}": what everyone has shared so far this month, as on the
          website's dashboard (AWID feedback, Nov 2026: "energy, warmth, and community"). It
          renders nothing in a quiet month or when the totals cannot load.
        */}
        {index === monthIndex ? <CommunityMonthHighlight totals={monthTotals} /> : null}
      </>
    );
  }, [handleOpenComments, handleOpenReactors, monthIndex, monthTotals]);
  const keyExtractor = useCallback((item: FeedItemType) => `${item.type}-${item.id}`, []);

  const isFiltered = filter !== 'all' || subFilter !== null;
  const clearFilters = useCallback(() => {
    setFilter('all');
    setSubFilter(null);
  }, []);

  const handleFilterChange = useCallback((nextFilter: FeedFilter) => {
    setFilter(nextFilter);
    if (nextFilter !== 'listings') {
      setSubFilter(null);
    }
  }, []);

  /**
   * 🔴 `style={{ flex: 1 }}` on the SafeAreaView is REQUIRED; the className is inert.
   * uniwind does not patch className onto react-native-safe-area-context's SafeAreaView
   * — see components/safeAreaFlex.test.ts — so `flex-1` here does nothing. The feed
   * itself survived that, which is why home was left out of the earlier sweep. The
   * COMMENT SHEET did not: tapping Comment fetched the comments (confirmed in the API
   * log: `GET /api/v2/comments?target_type=listing&target_id=515`) and nothing ever
   * appeared on screen, because a gorhom bottom sheet inside a zero-height parent has
   * nowhere to draw.
   */
  return (
    // No bottom edge: the tab bar already keeps clear of the phone's own bar, and both of them
    // doing it left a blank band above the tabs.
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }} edges={['top', 'left', 'right']}>
      <TenantBanner />

      <View className="flex-1" style={{ flex: 1 }}>
      <FlatList<FeedItemType>
        ref={listRef}
        testID="feed-list"
        // The location reminder in the header has a text field and a Save button. Without these a
        // tap on Save with the keyboard open only closed the keyboard (two taps), and on iOS the
        // keyboard covered the field.
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        data={feedUnavailable ? [] : items}
        keyExtractor={keyExtractor}
        renderItem={renderItem}
        refreshControl={
          <RefreshControl refreshing={isRefreshing} onRefresh={handleRefresh} tintColor={primary} colors={[primary]} />
        }
        onEndReached={loadMoreOnScroll}
        onEndReachedThreshold={0.7}
        removeClippedSubviews
        // Cards are tall: four fill any phone, and the default of ten is drawn before the first is seen.
        initialNumToRender={4}
        maxToRenderPerBatch={8}
        windowSize={5}
        ListHeaderComponent={
          <View className="pb-2">
            {/*
              Offers notifications once to a member who has never been asked — nothing else
              in the app ever raises the system permission dialog. Inside the list header so
              it scrolls away rather than holding a permanent strip above the feed, and
              first so it is not buried under the greeting panel. It renders nothing at all
              once the member has answered. Audit 2026-09-09, item 1.
            */}
            <PushPermissionCard />
            {/*
              Reminds a member with no location to add one. NEVER hideable (owner decision, 9 Oct
              2026) — no "Not now", nothing stored. It renders nothing unless the server has said
              `location_missing === true` for a member who has finished onboarding.
            */}
            <LocationMissingCard />
            <Surface
              variant="default"
              className="mx-3 mt-2 gap-2.5 overflow-hidden rounded-panel px-3 py-2.5"
              style={{ borderWidth: 1, borderColor: theme.borderSubtle }}
            >
              <View className="absolute bottom-0 left-0 top-0 w-1" style={{ backgroundColor: primary }} />
              <View className="flex-row items-center justify-between gap-2 pl-1">
                {/*
                  🔴 The feed's own furniture goes when the module goes.

                  `feedUnavailable` used to blank only the LIST. Everything framing it
                  stayed: the "Community Feed" heading, "here's what's happening in your
                  timebank", the hashtag door, the For You / Recent tabs and the filter
                  chips — all of it above a padlock saying the feature is off. A member of
                  a community with the feed switched off got a working-looking feed screen
                  with a hole in the middle, and controls that filtered nothing.

                  The greeting stays: "Hello, Nuala" is true either way, and it keeps the
                  panel from collapsing to a lone notification bell. The bell itself is NOT
                  gated — it is the only door to notifications on this screen.
                */}
                <View className="min-w-0 flex-1 gap-1">
                  {!feedUnavailable ? (
                    <View className="flex-row items-center gap-2">
                      <View className="h-7 w-7 items-center justify-center rounded-2xl" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
                        <Ionicons name="albums-outline" size={15} color={primary} />
                      </View>
                      {/* At large text a one-line cap cut this to "Community F…"; let it wrap. */}
                      <Text accessibilityRole="header" className={`min-w-0 flex-1 text-lg font-bold ${largeText ? '' : 'leading-6'}`} style={{ color: theme.text }} numberOfLines={largeText ? undefined : 1}>
                        {t('feed.title')}
                      </Text>
                    </View>
                  ) : null}
                  <Text className="text-xs font-semibold" style={{ color: primary }} numberOfLines={1}>
                    {t('feed.greeting', { name: (displayName || '').split(' ')[0] || t('common:labels.friend') })}
                  </Text>
                </View>
                {/*
                  🔴 The only in-app door to hashtag discovery. `feed-hashtags` — and
                  through it `feed-hashtag`, the single-tag feed — was reachable by
                  deep link alone, so hashtags shown on a post led somewhere a member
                  could never navigate to deliberately. The web feed carries the same
                  entry point (`TrendingHashtags` → /feed/hashtags). Found by the
                  2026-09-06 audit.
                */}
                {/*
                  Gated on the module too: `feed-hashtags` requires M('feed') in
                  routeRequirements, so with the feed off this button led straight to a
                  blocked screen and bounced the member back here.
                */}
                {!feedUnavailable ? (
                  <HeroButton
                    isIconOnly
                    size="sm"
                    variant="secondary"
                    testID="home-hashtags"
                    className="mr-2 h-12 w-12 rounded-2xl"
                    onPress={() => router.push('/(modals)/feed-hashtags')}
                    accessibilityLabel={t('hashtags.title')}
                    accessibilityRole="button"
                    style={{
                      backgroundColor: withAlpha(primary, 0.12),
                      borderColor: withAlpha(primary, 0.24),
                      borderWidth: 1,
                    }}
                  >
                    <Ionicons name="pricetags-outline" size={20} color={primary} />
                  </HeroButton>
                ) : null}
                <View className="relative h-12 w-12 items-center justify-center">
                  <HeroButton
                    isIconOnly
                    size="sm"
                    variant="secondary"
                    className="h-12 w-12 rounded-2xl"
                    onPress={() => {
                      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                      router.push('/(modals)/notifications');
                    }}
                    accessibilityLabel={notificationBadgeText
                      ? t('notifications.titleWithCount', { unread: notificationBadgeText })
                      : t('notifications.title')}
                    accessibilityRole="button"
                    style={{
                      backgroundColor: withAlpha(primary, 0.12),
                      borderColor: withAlpha(primary, 0.24),
                      borderWidth: 1,
                    }}
                  >
                    <Ionicons name="notifications-outline" size={20} color={primary} />
                  </HeroButton>
                  {notificationBadgeText ? (
                    /*
                      🔴 `pointerEvents="none"`, and it is not decoration.

                      This badge is absolutely positioned INSIDE the bell button and sits on
                      top of it. React Native hands a touch to the topmost view, so the badge
                      — which has no press handler — swallowed every tap that landed on it,
                      and the bell did nothing. Measured on the emulator on 2026-09-06: the
                      button occupies [910,386]–[1015,491] and the badge [969,396]–[999,428],
                      about 9% of the button and precisely the corner a right thumb reaches
                      first. Tapping (984,412) stayed on the feed; tapping the centre opened
                      Notifications. Reported by the owner as "sometimes you click them and
                      they do nothing", which is exactly right.

                      `accessibilityElementsHidden` / `importantForAccessibility` keep the
                      count from being announced as a separate element — the button's own
                      label carries it.
                    */
                    <View
                      pointerEvents="none"
                      accessibilityElementsHidden
                      importantForAccessibility="no-hide-descendants"
                      className="absolute right-0 top-0 h-5 min-w-5 items-center justify-center rounded-full border-2 border-background px-1"
                      style={{ backgroundColor: primary }}
                    >
                      <Text className="text-[10px] font-bold leading-3" style={{ color: contrastText(primary) }}>
                        {notificationBadgeText}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>

              {/* Controls for a feed that is not there: gated with the list itself. */}
              {!feedUnavailable ? (
                <>
                  <View className="flex-row items-center justify-between gap-3">
                    <Tabs value={feedMode} onValueChange={(value) => setFeedMode(value as FeedMode)} variant="secondary" className="flex-1">
                      <Tabs.List>
                        <Tabs.Indicator />
                        {/*
                          🔴 `h-12`: the two mode tabs measured 36dp tall on the emulator
                          (scripts/audit-touch-targets.mjs, 420dpi), under Android's 48dp
                          guidance and part of the same "sometimes a tap does nothing" report
                          as the filter chips beneath them.
                        */}
                        <Tabs.Trigger value="ranking" className="h-12">
                          <Ionicons name="sparkles-outline" size={15} color={primary} />
                          <Tabs.Label>{t('mode.forYou')}</Tabs.Label>
                        </Tabs.Trigger>
                        <Tabs.Trigger value="recent" className="h-12">
                          <Ionicons name="time-outline" size={15} color={primary} />
                          <Tabs.Label>{t('mode.recent')}</Tabs.Label>
                        </Tabs.Trigger>
                      </Tabs.List>
                    </Tabs>
                    {isFiltered ? (
                      <HeroButton
                        isIconOnly
                        size="sm"
                        variant="ghost"
                        className="h-12 w-12 rounded-2xl"
                        onPress={clearFilters}
                        accessibilityLabel={t('filter.clear')}
                        style={{ backgroundColor: withAlpha(primary, 0.08) }}
                      >
                        <Ionicons name="close-circle-outline" size={20} color={primary} />
                      </HeroButton>
                    ) : null}
                  </View>

                  {/*
                    The filter row scrolls, and it has to LOOK like it scrolls. It was
                    laid out inside the Surface's padding, so the last visible chip was
                    sliced mid-word ("Exchan") with a gap after it — which reads as broken
                    text rather than as more content to the right.

                    `-mx-4` cancels the Surface's base `p-4` so the row bleeds to the
                    card's own edge, and `px-4` inside the content container keeps the
                    first chip aligned with the heading above it. A chip cut at the card
                    boundary is the conventional "scroll for more" cue.

                    🔴 A gradient fade would be better still, and `heroui-native` ships
                    `ScrollShadow` for exactly this — but it requires
                    `LinearGradientComponent`, and `expo-linear-gradient` is not a
                    dependency of this app. Adding a native module and a rebuild for a
                    fade was not worth it here; revisit if that dependency arrives for
                    another reason.
                  */}
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    className="-mx-4"
                    contentContainerClassName="gap-2 px-4"
                  >
                    {FILTER_OPTIONS.map((option) => (
                      /*
                        🔴 `h-12` — a measured minimum, not a taste.

                        `size="sm"` gives a chip `px-2 py-0.5`, which measured **24dp tall** on
                        the emulator (scripts/audit-touch-targets.mjs, 420dpi). That scrapes the
                        WCAG 2.2 AA floor of 24dp and is half Android's own 48dp guidance, so a
                        fingertip covering ~100px had a 63px band to land in and a miss did
                        nothing at all — the owner's "sometimes you click the filters and they
                        do nothing". The chip keeps its small type; only the target grows.
                      */
                      <Chip
                        key={option.key}
                        size="sm"
                        className="min-h-12 px-3"
                        variant={filter === option.key ? 'primary' : 'soft'}
                        color={filter === option.key ? 'accent' : 'default'}
                        onPress={() => handleFilterChange(option.key)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: filter === option.key }}
                        accessibilityLabel={t(`filter.${option.key}`)}
                      >
                        <Ionicons name={option.icon} size={13} color={filter === option.key ? onAccent : theme.textSecondary} />
                        <Chip.Label>{t(`filter.${option.key}`)}</Chip.Label>
                      </Chip>
                    ))}
                  </ScrollView>

                  {filter === 'listings' ? (
                    <View className="flex-row flex-wrap gap-2">
                      {LISTING_SUBFILTERS.map((option) => (
                        <Chip
                          key={option}
                          size="sm"
                          // Same measured 48dp minimum as the filter row above.
                          className="min-h-12 px-3"
                          variant={subFilter === option ? 'primary' : 'soft'}
                          color={subFilter === option ? 'accent' : 'default'}
                          onPress={() => setSubFilter(subFilter === option ? null : option)}
                          accessibilityRole="button"
                          accessibilityState={{ selected: subFilter === option }}
                          accessibilityLabel={t(`subFilter.${option}`)}
                        >
                          <Chip.Label>{t(`subFilter.${option}`)}</Chip.Label>
                        </Chip>
                      ))}
                    </View>
                  ) : null}
                </>
              ) : null}
            </Surface>

            {/*
              🔴 The way in to writing a post. There was none at all until 2026-08-23 —
              this app could read a community's feed and never add to it (journey 2.9).
              A NativePressable rather than a HeroButton because a button caps its own
              height and crops row-shaped content, which cost two other screens their
              contents in the same week.
            */}
            {/*
              `!feedUnavailable`, not `hasModule('feed')`: the latter is false while the
              tenant config is still unknown (cold start, offline first paint), so the
              composer blinked out for every member for as long as that lasted. Unknown
              configuration keeps the feed and its composer, as above.
            */}
            {!feedUnavailable ? (
              <NativePressable
                feedback="scale"
                testID="feed-composer-trigger"
                className="mx-3 mt-2"
                accessibilityRole="button"
                accessibilityLabel={t('newPost.title')}
                onPress={() => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  router.push('/(modals)/new-post');
                }}
              >
                <Surface
                  variant="default"
                  className="flex-row items-center gap-3 overflow-hidden rounded-panel px-3 py-2.5"
                  style={{ borderWidth: 1, borderColor: theme.borderSubtle }}
                >
                  <View
                    className="h-9 w-9 items-center justify-center rounded-2xl"
                    style={{ backgroundColor: withAlpha(primary, 0.14) }}
                  >
                    <Ionicons name="create-outline" size={18} color={primary} />
                  </View>
                  <Text className="min-w-0 flex-1 text-sm" style={{ color: theme.textSecondary }} numberOfLines={1}>
                    {t('newPost.placeholder')}
                  </Text>
                  <Ionicons name="chevron-forward-outline" size={18} color={theme.textSecondary} />
                </Surface>
              </NativePressable>
            ) : null}
            {refreshError && items.length > 0 ? (
              <View className="mx-4 mt-3">
                <RefreshFailedNotice error={refreshError} onRetry={handleRefresh} isRetrying={isLoading} />
              </View>
            ) : null}
            {/* Normally after the first few posts (see renderItem); here when there are none. */}
            {feedUnavailable || (items.length === 0 && !isLoading) ? <CommunityMonthHighlight totals={monthTotals} /> : null}
          </View>
        }
        ListEmptyComponent={
          feedUnavailable ? (
            <EmptyState
              icon="lock-closed-outline"
              title={t('common:featureUnavailable.title')}
              subtitle={t('common:featureUnavailable.subtitle')}
              testID="feed-unavailable"
            />
          ) : isLoading ? (
            <>
              <FeedItemSkeleton />
              <FeedItemSkeleton />
              <FeedItemSkeleton />
            </>
          ) : error ? (
            <HeroCard variant="secondary" className="mx-4 my-8">
              <HeroCard.Body className="items-center gap-4">
                <Ionicons name="cloud-offline-outline" size={30} color={primary} />
                <Text className="text-center text-sm leading-5 text-danger">{error}</Text>
                <HeroButton
                  variant="primary"
                  onPress={() => void refresh()}
                >
                  <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
                </HeroButton>
              </HeroCard.Body>
            </HeroCard>
          ) : isFiltered ? (
            <EmptyState
              icon="funnel-outline"
              title={t('feed.emptyFilteredTitle')}
              subtitle={t('feed.emptyFilteredSubtitle')}
              actionLabel={t('feed.showAll')}
              onAction={clearFilters}
              testID="feed-empty-filtered"
            />
          ) : (
            <HeroCard variant="secondary" className="mx-4 my-8">
              <HeroCard.Body className="items-center gap-2">
                <Ionicons name="sparkles-outline" size={30} color={primary} />
                <Text className="text-center text-[17px] font-semibold" style={{ color: theme.text }}>{t('feed.emptyTitle')}</Text>
                <Text className="text-center text-sm leading-5" style={{ color: theme.textSecondary }}>{t('feed.emptySubtitle')}</Text>
              </HeroCard.Body>
            </HeroCard>
          )
        }
        ListFooterComponent={
          moreFailed && items.length > 0 ? (
            <ErrorState subtitle={error ?? undefined} onRetry={loadMore} isRetrying={isLoadingMore} />
          ) : isLoadingMore ? (
            <>
              <FeedItemSkeleton />
              <FeedItemSkeleton />
            </>
          ) : !hasMore && items.length > 0 && !isLoading ? (
            <View className="items-center py-4">
              <Text className="text-xs" style={{ color: theme.textSecondary }}>{t('common:endOfList')}</Text>
            </View>
          ) : null
        }
        // Room to scroll the last card clear of the round "+" button.
        contentContainerStyle={{ paddingBottom: 88 }}
      />
      {hasNewPosts ? (
        <View className="absolute left-0 right-0 top-2 items-center px-4" pointerEvents="box-none" accessibilityLiveRegion="polite">
          <HeroButton size="sm" className="h-12 rounded-full" onPress={showNewPosts} testID="feed-new-posts">
            <AccentIcon name="arrow-up" size={16} />
            <HeroButton.Label>{t('feed.newPosts')}</HeroButton.Label>
          </HeroButton>
        </View>
      ) : null}
      </View>

      {/*
        🔴 An explicit name, because the default is "Action button" — measured with TalkBack
        on 2026-08-24, where the only floating button on the home screen announced itself as
        "Action button" and told a blind member nothing about what it does.
      */}
      <FAB
        icon="add"
        onPress={() => router.push('/(modals)/new-exchange')}
        position="bottom-right"
        accessibilityLabel={t('home:composer.exchange')}
      />
      <ReactorsSheet
        visible={Boolean(reactorsTarget)}
        targetType={reactorsTarget?.targetType ?? 'post'}
        targetId={reactorsTarget?.targetId ?? 0}
        reactions={reactorsTarget?.reactions ?? null}
        onClose={() => setReactorsTarget(null)}
      />
      <CommentSheet
        visible={Boolean(commentTarget)}
        targetType={commentTarget?.targetType ?? 'post'}
        targetId={commentTarget?.targetId ?? 0}
        initialCount={commentTarget?.initialCount ?? 0}
        strings={{
          title: t('comment'),
          placeholder: t('exchanges:detail.commentPlaceholder'),
          empty: t('exchanges:detail.noComments'),
          loadFailed: t('exchanges:detail.commentsFailed'),
          submitFailed: t('exchanges:detail.commentFailed'),
          actionFailedTitle: t('exchanges:detail.actionFailedTitle'),
          reactionFailed: t('exchanges:detail.likeFailed'),
          send: t('common:buttons.send'),
          authorFallback: t('common:labels.member'),
          reply: t('exchanges:detail.commentReply'),
          replyingTo: t('exchanges:detail.commentReplyingTo'),
          edit: t('common:buttons.edit'),
          editing: t('exchanges:detail.commentEditing'),
          delete: t('common:buttons.delete'),
          deleteConfirmTitle: t('exchanges:detail.commentDeleteTitle'),
          deleteConfirmMessage: t('exchanges:detail.commentDeleteMessage'),
          edited: t('exchanges:detail.commentEdited'),
          cancel: t('common:buttons.cancel'),
          like: t('exchanges:detail.commentLike'),
          editFailed: t('exchanges:detail.commentEditFailed'),
          deleteFailed: t('exchanges:detail.commentDeleteFailed'),
        }}
        onClose={() => setCommentTarget(null)}
        onCountChange={handleCommentCountChange}
      />
    </SafeAreaView>
  );
}
