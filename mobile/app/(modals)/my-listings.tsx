// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * My listings — the signed-in member's own offers and requests, in every state.
 *
 * Every other listings view in the app (the Listings tab, search, a member's profile)
 * shows only listings that are live and approved. So until this screen existed, a member
 * could not find their own listing again once it had expired, was waiting for an
 * administrator, or was not approved — the case the website's /listings/mine page was
 * built for. Same endpoint (GET /v2/listings/mine), same five groups, same wording.
 *
 * Renew, edit and delete live on the listing's own screen (`exchange-detail`), which
 * already offers them to the owner; a row here opens it.
 */

import { useCallback, useRef, useState } from 'react';
import { FlatList, RefreshControl, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import ExchangeCard from '@/components/ExchangeCard';
import AppTopBar from '@/components/ui/AppTopBar';
import { Choice, ChoiceStrip } from '@/components/ui/ChoiceStrip';
import ErrorState from '@/components/ui/ErrorState';
import ListMessage from '@/components/ui/ListMessage';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { ExchangeCardSkeleton } from '@/components/ui/Skeleton';
import { withRouteGate } from '@/components/withRouteGate';
import {
  getMyListings,
  OWNED_LISTING_GROUPS,
  type OwnedListing,
  type OwnedListingGroup,
  type OwnedListingsResponse,
} from '@/lib/api/exchanges';
import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { listingsVersion } from '@/lib/listings/listingChanges';
import { dateLocale } from '@/lib/utils/dateLocale';

type GroupCounts = Partial<Record<OwnedListingGroup, number>>;

/** Shown even when empty — the two states every member can reach (as on the website). */
const ALWAYS_SHOWN: readonly OwnedListingGroup[] = ['live', 'expired'];

function isGroup(value: unknown): value is OwnedListingGroup {
  return typeof value === 'string' && (OWNED_LISTING_GROUPS as readonly string[]).includes(value);
}

function formatDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' });
}

function MyListingsRoute() {
  return (
    <ModalErrorBoundary>
      <MyListingsScreen />
    </ModalErrorBoundary>
  );
}

function MyListingsScreen() {
  const { t } = useTranslation(['exchanges', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  // `?tab=expired` (the website's own parameter) opens straight on that group.
  const { tab: tabParam } = useLocalSearchParams<{ tab?: string }>();
  const [group, setGroup] = useState<OwnedListingGroup>(isGroup(tabParam) ? tabParam : 'live');
  // Null until the server has answered: "Live (0)" before that told members their listings were gone.
  const [counts, setCounts] = useState<GroupCounts | null>(null);
  const lastCursor = useRef<string | null>(null);

  const extractPage = useCallback((response: OwnedListingsResponse) => {
    if (response.meta?.counts) setCounts(response.meta.counts);
    return {
      items: Array.isArray(response.data) ? response.data : [],
      cursor: response.meta?.cursor ?? null,
      hasMore: Boolean(response.meta?.has_more),
    };
  }, []);

  const fetcher = useCallback((cursor: string | null) => {
    lastCursor.current = cursor;
    return getMyListings(group, cursor, 20);
  }, [group]);

  const { items, isLoading, isLoadingMore, error, hasMore, hasLoadedMore, loadMore, refresh } =
    usePaginatedApi<OwnedListing, OwnedListingsResponse>(fetcher, extractPage, [group]);

  /*
    Renewing, editing or deleting happens on the listing's own screen, and moves it to another
    group. A member who has scrolled on keeps their place unless something really changed.
  */
  const shownVersion = useRef<number | null>(null);
  const keepsPlace = useRef(false);
  keepsPlace.current = Boolean(hasLoadedMore);
  // Held in a ref: it is a new function for every group, which made each switch load twice.
  const latestRefresh = useRef(refresh);
  latestRefresh.current = refresh;
  useFocusEffect(
    useCallback(() => {
      const isFirst = shownVersion.current === null;
      const hasChanged = shownVersion.current !== listingsVersion();
      shownVersion.current = listingsVersion();
      if (!isFirst && (hasChanged || !keepsPlace.current)) latestRefresh.current();
    }, []),
  );

  const groups = OWNED_LISTING_GROUPS.filter((value) => ALWAYS_SHOWN.includes(value) || (counts?.[value] ?? 0) > 0 || value === group);

  /** What differs from one listing to the next. What they share is said once, above them. */
  function lineFor(listing: OwnedListing): string | null {
    if (group === 'rejected' && listing.rejection_reason) return t('mine.rejectedReason', { reason: listing.rejection_reason });
    const until = group === 'live' ? formatDate(listing.expires_at) : null;
    return until ? t('mine.visibleUntil', { date: until }) : null;
  }

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar
        title={t('mine.title')}
        backLabel={t('common:back')}
        fallbackHref={'/(tabs)/exchanges' as Href}
        rightAction={{
          accessibilityLabel: t('mine.newListing'),
          icon: 'add-outline',
          onPress: () => router.push('/(modals)/new-exchange'),
        }}
      />
      <View className="pb-2 pt-1">
        <ChoiceStrip label={t('mine.tabsLabel')}>
          {groups.map((value) => (
            <Choice
              key={value}
              label={counts ? `${t(`mine.tab.${value}`)} (${counts[value] ?? 0})` : t(`mine.tab.${value}`)}
              selected={value === group}
              onPress={() => setGroup(value)}
              testID={`my-listings-group-${value}`}
            />
          ))}
        </ChoiceStrip>
      </View>
      <FlatList<OwnedListing>
        // Each group starts at its own top.
        key={group}
        testID="my-listings-list"
        data={items}
        keyExtractor={(item) => String(item.id)}
        renderItem={({ item }) => {
          const line = lineFor(item);
          return (
            <View>
              <ExchangeCard exchange={item} />
              {line ? (
                <Text
                  className="mx-6 -mt-1 mb-2 text-xs leading-4"
                  style={{ color: group === 'rejected' ? theme.error : theme.textSecondary }}
                >
                  {line}
                </Text>
              ) : null}
            </View>
          );
        }}
        refreshControl={
          <RefreshControl
            refreshing={isLoading && items.length > 0}
            onRefresh={refresh}
            tintColor={primary}
            colors={[primary]}
          />
        }
        onEndReached={() => { if (hasMore) loadMore(); }}
        onEndReachedThreshold={0.3}
        ListHeaderComponent={group !== 'live' && items.length > 0 ? (
          <Text className="px-4 pb-2 text-sm leading-5" style={{ color: theme.textSecondary }} testID="my-listings-state">
            {t(`mine.group.${group}`)}
          </Text>
        ) : null}
        ListEmptyComponent={
          isLoading ? (
            <><ExchangeCardSkeleton /><ExchangeCardSkeleton /></>
          ) : error ? (
            <ErrorState title={t('mine.loadError')} subtitle={error} onRetry={refresh} isRetrying={isLoading} />
          ) : (
            <ListMessage
              icon="clipboard-outline"
              title={t(`mine.empty.${group}`)}
              subtitle={group === 'live' ? t('mine.emptyLiveBody') : undefined}
            >
              {group === 'live' ? (
                <HeroButton onPress={() => router.push('/(modals)/new-exchange')} testID="my-listings-new">
                  <HeroButton.Label>{t('mine.newListing')}</HeroButton.Label>
                </HeroButton>
              ) : null}
            </ListMessage>
          )
        }
        ListFooterComponent={
          error && items.length > 0 ? (
            // Tries again what failed: with every page already loaded, "load more" does nothing.
            <ErrorState subtitle={error} onRetry={() => { if (lastCursor.current === null) refresh(); else loadMore(); }} isRetrying={isLoading || isLoadingMore} />
          ) : isLoadingMore ? (
            <View className="items-center py-4"><Spinner size="sm" /></View>
          ) : !hasMore && items.length > 0 && !isLoading ? (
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

export default withRouteGate(MyListingsRoute, 'my-listings');
