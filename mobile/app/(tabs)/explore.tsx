// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, type Href } from 'expo-router';
import { useScrollToTop } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import { Card as HeroCard } from 'heroui-native';

import ExploreSection from '@/components/explore/ExploreSection';
import AppTopBar from '@/components/ui/AppTopBar';
import { Choice, ChoiceStrip } from '@/components/ui/ChoiceStrip';
import { Ionicons } from '@/components/ui/Icon';
import ListMessage from '@/components/ui/ListMessage';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import NativePressable from '@/components/ui/NativePressable';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { ListSkeleton } from '@/components/ui/Skeleton';
import { withRouteGate } from '@/components/withRouteGate';
import { getExplore, type ExploreCategory, type ExploreStats } from '@/lib/api/explore';
import { useOptionalTenantCapabilities } from '@/lib/context/TenantContext';
import { buildExploreSections, tabsFor, type ExploreRowModel, type ExploreTab } from '@/lib/explore/exploreSections';
import { useApi } from '@/lib/hooks/useApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { isRouteAllowed } from '@/lib/navigation/routeRequirements';
import { bandColours, colourForSeed } from '@/lib/theme/itemColours';
import { listingColour, useCategoryListColours, useColourScheme, useItemPalette, useListingThemeColours } from '@/lib/theme/useItemColours';
import { formatDecimal } from '@/lib/utils/decimal';

/** Away longer than this, a member is shown what is new. */
const FRESH_FOR_MS = 10 * 60_000;

const openSearch = () => router.push('/(modals)/search' as Href);

function ExploreScreen() {
  const { t, i18n } = useTranslation(['explore', 'common', 'events', 'exchanges', 'groups', 'home', 'jobs', 'blog', 'members', 'organisations']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { user } = useAuth();
  const capabilities = useOptionalTenantCapabilities();
  const palette = useItemPalette();
  const themeColours = useListingThemeColours();
  const eventColour = useCategoryListColours('event');
  const scrollRef = useRef<ScrollView>(null);
  useScrollToTop(scrollRef);

  const [chosenTab, setChosenTab] = useState<ExploreTab>('all');
  // The server words some reasons and names themes in the member's language.
  const { data: response, isLoading, error, refresh } = useApi(() => getExplore(), [i18n.language]);
  const data = response?.data ?? null;

  // Through a ref: `refresh` is new on every load, and would run the effect again.
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const leftAt = useRef<number | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (leftAt.current !== null && Date.now() - leftAt.current > FRESH_FOR_MS) refreshRef.current();
      return () => { leftAt.current = Date.now(); };
    }, []),
  );

  const isAllowed = useCallback((routeName: string) => isRouteAllowed(capabilities, routeName), [capabilities]);
  const sections = useMemo(
    () => (data ? buildExploreSections(data, { t, viewerId: user?.id, isAllowed }) : []),
    [data, isAllowed, t, user?.id],
  );
  const tabs = tabsFor(sections);
  // A kind that has gone since it was chosen would leave an empty page.
  const activeTab = tabs.includes(chosenTab) ? chosenTab : 'all';
  const shown = activeTab === 'all' ? sections : sections.filter((section) => section.tabs.includes(activeTab));

  const colourOf = useCallback((row: ExploreRowModel) => {
    if (row.listing) return listingColour(row.listing, themeColours, palette);
    return eventColour(row.eventCategoryId) ?? colourForSeed(row.seed, palette);
  }, [eventColour, palette, themeColours]);

  const canSearch = isAllowed('search');
  const themes = isAllowed('exchanges') ? data?.categories ?? [] : [];

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
      {/* Explore is opened from the More menu, so Back returns there rather than to Home. */}
      <AppTopBar title={t('title')} backLabel={t('common:back')} onBack={() => router.navigate('/(tabs)/profile')} />
      <ScrollView
        ref={scrollRef}
        className="flex-1"
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: 32, gap: 12 }}
        refreshControl={<RefreshControl refreshing={isLoading && Boolean(data)} onRefresh={refresh} tintColor={primary} />}
      >
        {canSearch ? (
          <NativePressable testID="explore-search" accessibilityLabel={t('search')} onPress={openSearch} feedback="highlight" className="mx-4 rounded-panel">
            <View
              className="min-h-12 flex-row items-center gap-3 rounded-panel px-4 py-2"
              style={{ backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}
            >
              <Ionicons name="search-outline" size={18} color={theme.textMuted} />
              <Text className="min-w-0 flex-1 text-base" style={{ color: theme.textSecondary }}>{t('search')}</Text>
            </View>
          </NativePressable>
        ) : null}

        {error && data ? (
          <View className="px-4"><RefreshFailedNotice error={error} onRetry={refresh} isRetrying={isLoading} /></View>
        ) : null}

        {themes.length > 0 ? <Themes themes={themes} colours={themeColours} palette={palette} /> : null}

        {tabs.length > 2 ? (
          <ChoiceStrip label={t('show')}>
            {tabs.map((tab) => (
              <Choice key={tab} testID={`explore-tab-${tab}`} label={t(`tabs.${tab}`)} selected={activeTab === tab} onPress={() => setChosenTab(tab)} />
            ))}
          </ChoiceStrip>
        ) : null}

        {!data ? (
          error ? (
            <ListMessage icon="warning-outline" iconColor={theme.error} title={t('errorTitle')} subtitle={error}>
              <HeroButton size="sm" variant="primary" onPress={refresh}>
                <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
              </HeroButton>
            </ListMessage>
          ) : (
            <View accessible accessibilityLabel={t('loading')}><ListSkeleton rows={5} testID="explore-loading" /></View>
          )
        ) : shown.length === 0 ? (
          <ListMessage icon="compass-outline" title={t('emptyTitle')} subtitle={t('emptySubtitle')}>
            {canSearch ? (
              <HeroButton size="sm" variant="secondary" onPress={openSearch}>
                <HeroButton.Label>{t('search')}</HeroButton.Label>
              </HeroButton>
            ) : null}
          </ListMessage>
        ) : (
          shown.map((section) => (
            <ExploreSection key={section.key} section={section} showAll={activeTab !== 'all'} colourOf={colourOf} />
          ))
        )}

        {data && activeTab === 'all' ? <Figures stats={data.community_stats} isAllowed={isAllowed} /> : null}
      </ScrollView>
    </SafeAreaView>
  );
}

/** The community's themes: each opens the listings of that theme. */
function Themes({ themes, colours, palette }: { themes: readonly ExploreCategory[]; colours: Readonly<Record<string, string>>; palette: readonly string[] }) {
  const { t } = useTranslation('explore');
  const theme = useTheme();
  const scheme = useColourScheme();
  return (
    <View className="gap-2">
      <Text accessibilityRole="header" className="px-4 text-lg font-bold" style={{ color: theme.text }}>{t('themes')}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 16 }}>
        {themes.map((item) => {
          const band = bandColours(colours[item.slug] ?? item.color ?? colourForSeed(item.id, palette), scheme);
          return (
            <NativePressable
              key={item.id}
              testID={`explore-theme-${item.id}`}
              accessibilityLabel={t('themeListings', { theme: item.name })}
              onPress={() => router.push({ pathname: '/(tabs)/exchanges', params: { category: String(item.id) } } as unknown as Href)}
              feedback="highlight"
              className="rounded-2xl"
            >
              <View className="min-h-12 justify-center rounded-2xl px-4 py-2" style={{ backgroundColor: band.background }}>
                <Text className="text-sm font-semibold" style={{ color: band.text }}>{item.name}</Text>
              </View>
            </NativePressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

/** What the community has done, last on the page. A figure of nothing is left out. */
function Figures({ stats, isAllowed }: { stats: ExploreStats | undefined; isAllowed: (routeName: string) => boolean }) {
  const { t } = useTranslation('explore');
  const theme = useTheme();
  const figures = [
    { key: 'members', value: stats?.total_members, route: 'members' },
    { key: 'listings', value: stats?.active_listings, route: 'exchanges' },
    { key: 'exchanges', value: stats?.exchanges_this_month, route: 'wallet' },
    { key: 'hours', value: stats?.hours_exchanged, route: 'wallet' },
  ].filter((figure) => typeof figure.value === 'number' && figure.value > 0 && isAllowed(figure.route));
  if (figures.length === 0) return null;

  return (
    <View className="gap-2" testID="explore-figures">
      <Text accessibilityRole="header" className="px-4 text-lg font-bold" style={{ color: theme.text }}>{t('stats.title')}</Text>
      <HeroCard className="mx-4 flex-row flex-wrap rounded-panel p-2" style={{ borderWidth: 1, borderColor: theme.borderSubtle }}>
        {figures.map((figure) => {
          const value = formatDecimal(figure.value ?? 0);
          const label = t(`stats.${figure.key}`);
          return (
            <View key={figure.key} accessible accessibilityLabel={`${label}: ${value}`} className="basis-1/2 p-2" testID={`explore-figure-${figure.key}`}>
              <Text className="text-xl font-bold" style={{ color: theme.text }}>{value}</Text>
              <Text className="text-xs leading-4" style={{ color: theme.textSecondary }}>{label}</Text>
            </View>
          );
        })}
      </HeroCard>
    </View>
  );
}

export default withRouteGate(ExploreScreen, 'explore');
