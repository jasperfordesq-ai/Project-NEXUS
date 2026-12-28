// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * The member's exchanges — the requests they have sent and received.
 *
 * 🔴 NEW on 2026-08-21, and until now there was nowhere in the app to see this at all.
 * `GET /api/v2/exchanges` had never been called from mobile, so an exchange request sent
 * from the phone became invisible the moment the sheet closed, and one received arrived
 * only as a notification whose link led to "Listing not found".
 *
 * Split into "waiting on you" and everything else, because the whole point of the screen
 * is that an exchange stalls until somebody acts. Accepting, starting and finishing are the
 * listing owner's steps and confirming the hours is both members', and each must be told.
 */

import { useCallback, useMemo, useRef } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, type Href } from 'expo-router';
import { Card as HeroCard, Spinner } from 'heroui-native';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { Chip } from '@/components/ui/StatusChip';
import { useTranslation } from 'react-i18next';

import {
  exchangeNeedsMember,
  exchangeSides,
  listExchangeRequests,
  type ExchangeRequest,
} from '@/lib/api/exchangeRequests';
import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { useTheme } from '@/lib/hooks/useTheme';
import AppTopBar from '@/components/ui/AppTopBar';
import Avatar from '@/components/ui/Avatar';
import ErrorState from '@/components/ui/ErrorState';
import ListMessage from '@/components/ui/ListMessage';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import NativePressable from '@/components/ui/NativePressable';
import { dateLocale } from '@/lib/utils/dateLocale';
import { formatDecimal } from '@/lib/utils/decimal';
import { withRouteGate } from '@/components/withRouteGate';

function formatDate(value?: string | null) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(dateLocale(), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

/** Colour only where it says something: it is this member's turn, or it went well. */
function statusTone(status: ExchangeRequest['status'], needsMe: boolean): 'warning' | 'success' | 'default' {
  if (needsMe) return 'warning';
  return status === 'completed' ? 'success' : 'default';
}

function ExchangeRequestsScreen() {
  const { t } = useTranslation('exchanges');
  const theme = useTheme();
  const { user } = useAuth();
  const viewerId = user?.id ?? null;
  const requestedCursor = useRef<string | null>(null);

  /*
    🔴 This fetched ONE page of 50 and read neither `meta.has_more` nor `meta.cursor`, so a
    member with more than fifty exchanges could never see the rest (audit 2026-09-07,
    B/F-08). Paged now, with a deliberate "Show more" tap rather than an automatic fetch:
    the list is grouped into two sections, so an auto-fetch would reshuffle what the member
    is looking at.
  */
  const { items, isLoading, isLoadingMore, error, errorCode, hasMore, hasLoadedMore, loadMore, refresh } = usePaginatedApi<
    ExchangeRequest,
    Awaited<ReturnType<typeof listExchangeRequests>>
  >(
    (cursor) => {
      requestedCursor.current = cursor;
      return listExchangeRequests({ perPage: 50, cursor: cursor ?? undefined });
    },
    (response) => {
      const rows = response?.data;
      return {
        items: Array.isArray(rows) ? rows : [],
        cursor: response?.meta?.cursor ?? null,
        hasMore: Boolean(response?.meta?.has_more),
      };
    },
    [],
  );

  // Re-read on return, for the same reason as the exchange's own screen: the other member acts on
  // their own phone. Not on the first showing (that loaded it twice), and not once further pages
  // are loaded, which a re-read would take away; pulling down still does it.
  const hasShown = useRef(false);
  const latest = useRef({ refresh, keepsPlace: false });
  latest.current = { refresh, keepsPlace: Boolean(hasLoadedMore) };
  useFocusEffect(
    useCallback(() => {
      if (hasShown.current && !latest.current.keepsPlace) latest.current.refresh();
      hasShown.current = true;
    }, []),
  );

  const { waiting, rest } = useMemo(() => {
    const needsMe: ExchangeRequest[] = [];
    const other: ExchangeRequest[] = [];
    for (const item of items) {
      (exchangeNeedsMember(item, viewerId) ? needsMe : other).push(item);
    }
    return { waiting: needsMe, rest: other };
  }, [items, viewerId]);

  const openDetail = useCallback((id: number) => {
    router.push({ pathname: '/(modals)/exchange-request-detail', params: { id: String(id) } });
  }, []);

  const renderRow = (item: ExchangeRequest, needsMe: boolean) => {
    const { other, viewerHelps } = exchangeSides(item, viewerId);
    const title = item.listing?.title ?? t('requests.untitledListing');
    const status = t(`requests.status.${item.status}`);
    const hours = Number(item.final_hours ?? item.proposed_hours) || 0;
    const withWhom = other?.name ? t('requests.withMember', { name: other.name }) : t('requests.withMemberUnknown');
    const role = viewerHelps ? t('requests.roleProvider') : t('requests.roleRequester');
    const facts = [t('requests.hoursValue', { count: hours, replace: { count: formatDecimal(hours, 2) } }), formatDate(item.created_at)]
      .filter(Boolean).join(' · ');

    return (
      <HeroCard key={item.id} variant="default" className="my-1 overflow-hidden rounded-panel p-0" style={{ borderWidth: 1, borderColor: theme.borderSubtle }}>
        <NativePressable
          onPress={() => openDetail(item.id)}
          accessibilityRole="button"
          accessibilityLabel={[t('requests.openLabel', { title }), status, role, withWhom, facts].join('. ')}
          className="w-full"
          contentClassName="flex-row items-start gap-3 p-3"
          testID={`exchange-request-${item.id}`}
        >
          <Avatar uri={other?.avatar} name={other?.name} size={44} decorative />
          <View className="min-w-0 flex-1 gap-1">
            <Text className="text-base font-bold leading-6" style={{ color: theme.text }} numberOfLines={2}>{title}</Text>
            <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={2}>{withWhom}</Text>
            <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={2}>{role}</Text>
            <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1">
              <Chip color={statusTone(item.status, needsMe)} size="sm" variant="soft">
                <Chip.Label>{status}</Chip.Label>
              </Chip>
              <Text className="text-xs" style={{ color: theme.textSecondary }}>{facts}</Text>
            </View>
          </View>
        </NativePressable>
      </HeroCard>
    );
  };

  const section = (title: string | null, rows: ExchangeRequest[], needsMe: boolean) => (rows.length === 0 ? null : (
    <>
      {title ? (
        <Text className="mb-1 mt-4 text-sm font-bold" style={{ color: theme.text }} accessibilityRole="header">{title}</Text>
      ) : null}
      {rows.map((row) => renderRow(row, needsMe))}
    </>
  ));

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar title={t('requests.title')} backLabel={t('common:back')} fallbackHref={'/(tabs)/exchanges' as Href} />

      {isLoading && items.length === 0 ? (
        <LoadingSpinner />
      ) : error && items.length === 0 ? (
        <View className="px-4">
          <ErrorState
            title={t('requests.loadFailed')}
            subtitle={error}
            // Switched off in this community: asking again gets the same answer.
            onRetry={errorCode === 'FEATURE_DISABLED' ? undefined : refresh}
            testID="exchange-requests-error"
          />
        </View>
      ) : (
        <ScrollView
          className="flex-1 px-4"
          contentContainerStyle={{ paddingBottom: 32 }}
          refreshControl={<RefreshControl refreshing={isLoading && items.length > 0} onRefresh={refresh} />}
        >
          {items.length === 0 ? (
            <ListMessage
              icon="swap-horizontal-outline"
              title={t('requests.emptyTitle')}
              subtitle={t('requests.emptySubtitle')}
            />
          ) : (
            <>
              {section(t('requests.sectionWaiting'), waiting, true)}
              {/* With nothing waiting, one list needs no heading to tell it from another. */}
              {section(waiting.length > 0 ? t('requests.sectionOther') : null, rest, false)}

              {error ? (
                <ErrorState title={t('requests.loadFailed')} subtitle={error} onRetry={() => { if (requestedCursor.current !== null) loadMore(); else refresh(); }} isRetrying={isLoading || isLoadingMore} />
              ) : hasMore ? (
                <View className="items-center py-3">
                  <HeroButton
                    variant="secondary"
                    isDisabled={isLoadingMore}
                    onPress={loadMore}
                    accessibilityLabel={t('requests.loadMore')}
                    testID="exchange-requests-load-more"
                  >
                    {isLoadingMore ? <Spinner size="sm" /> : null}
                    <HeroButton.Label>{t('requests.loadMore')}</HeroButton.Label>
                  </HeroButton>
                </View>
              ) : null}
            </>
          )}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

function ExchangeRequestsModal() {
  return (
    <ModalErrorBoundary>
      <ExchangeRequestsScreen />
    </ModalErrorBoundary>
  );
}

export default withRouteGate(ExchangeRequestsModal, 'exchange-requests');
