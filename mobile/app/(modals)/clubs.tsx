// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useRef, useState } from 'react';
import { FlatList, RefreshControl, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Card as HeroCard } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import AppTopBar from '@/components/ui/AppTopBar';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import EmptyState from '@/components/ui/EmptyState';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import NativePressable from '@/components/ui/NativePressable';
import SearchInput from '@/components/ui/SearchInput';
import { getClubs, type Club, type ClubsPage } from '@/lib/api/clubs';
import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';
import ErrorState from '@/components/ui/ErrorState';
import { withRouteGate } from '@/components/withRouteGate';
import { isRefusalStatus } from '@/lib/api/refusal';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useOpenExternalUrl } from '@/components/ui/useOpenExternalUrl';
import RemoteImage from '@/components/ui/RemoteImage';

function extractClubsPage(response: ClubsPage) {
  return { items: response.items, cursor: response.hasMore ? String(response.page + 1) : null, hasMore: response.hasMore };
}

function ClubsScreen() {
  const { t } = useTranslation(['clubs', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const requestedCursor = useRef<string | null>(null);
  const fetchClubs = useCallback((cursor: string | null) => {
    requestedCursor.current = cursor;
    return getClubs({ search: query || undefined, page: cursor ? Number(cursor) : 1 });
  }, [query]);
  const clubs = usePaginatedApi<Club, ClubsPage>(fetchClubs, extractClubsPage, [query], { clearOnRefusal: true });

  return (
    <ModalErrorBoundary>
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
        <AppTopBar title={t('title')} backLabel={t('common:back')} fallbackHref="/(tabs)/profile" />
        <FlatList
          data={clubs.items}
          keyExtractor={(club) => String(club.id)}
          contentContainerStyle={{ padding: 16, paddingBottom: 40, flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={clubs.isLoading && clubs.items.length > 0} onRefresh={clubs.refresh} tintColor={primary} colors={[primary]} />}
          ListHeaderComponent={(
            <View className="mb-4 gap-4">
              <RefreshFailedNotice error={clubs.items.length > 0 && !requestedCursor.current ? clubs.error : null} onRetry={clubs.refresh} />
              <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('subtitle')}</Text>
              <SearchInput
                value={search}
                onChangeText={(value) => { setSearch(value); if (!value) setQuery(''); }}
                onSubmitEditing={() => setQuery(search.trim())}
                placeholder={t('search_placeholder')}
                accessibilityLabel={t('search_placeholder')}
                clearLabel={t('common:actions.clear')}
                returnKeyType="search"
              />
            </View>
          )}
          renderItem={({ item }) => <ClubCard club={item} />}
          onEndReached={() => { if (clubs.hasMore && !clubs.error) clubs.loadMore(); }}
          onEndReachedThreshold={0.4}
          ListFooterComponent={clubs.isLoadingMore ? <LoadingSpinner /> : clubs.items.length > 0 && clubs.error && requestedCursor.current ? (
            <ErrorState subtitle={clubs.error} onRetry={clubs.loadMore} />
          ) : null}
          ListEmptyComponent={clubs.isLoading ? <LoadingSpinner /> : isRefusalStatus(clubs.errorStatus) ? (
            <EmptyState icon="lock-closed-outline" title={t('common:errors.notAvailableTitle')} subtitle={t('common:errors.notAvailableHint')} />
          ) : (
            <EmptyState
              icon={clubs.error ? 'warning-outline' : 'people-outline'}
              title={clubs.error ?? t('empty.title')}
              subtitle={clubs.error ? undefined : t('empty.body')}
              actionLabel={clubs.error ? t('common:buttons.retry') : undefined}
              onAction={clubs.error ? clubs.refresh : undefined}
            />
          )}
        />
      </SafeAreaView>
    </ModalErrorBoundary>
  );
}

function ClubsRoute() {
  const { user } = useAuth();
  const { tenant } = useTenant();
  return <ClubsScreen key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}`} />;
}

export default withRouteGate(ClubsRoute, 'clubs');

function ClubCard({ club }: { club: Club }) {
  const openExternal = useOpenExternalUrl();
  const { t } = useTranslation('clubs');
  const theme = useTheme();
  const content = (
    <HeroCard className="mb-3 rounded-panel">
      <HeroCard.Body className="gap-3 p-4">
        <View className="flex-row items-start gap-3">
          {club.logo_url ? <RemoteImage uri={club.logo_url} className="h-14 w-14 rounded-panel-inner" fallbackIcon="people-circle-outline" /> : <View className="h-14 w-14 rounded-panel-inner bg-default-100" />}
          <View className="min-w-0 flex-1 gap-1">
            <Text className="text-lg font-bold" style={{ color: theme.text }}>{club.name}</Text>
            <Text className="text-xs" style={{ color: theme.textMuted }}>{t('member_count', { count: club.member_count })}</Text>
          </View>
        </View>
        {club.description ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{club.description}</Text> : null}
        {club.meeting_schedule ? <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('meeting_schedule', { schedule: club.meeting_schedule })}</Text> : null}
        {club.website ? <Text className="text-sm font-semibold text-accent-soft-foreground">{t('view')}</Text> : null}
      </HeroCard.Body>
    </HeroCard>
  );
  return club.website ? (
    <NativePressable accessibilityLabel={`${t('view')}: ${club.name}`} onPress={() => void openExternal(club.website)} feedback="highlight">{content}</NativePressable>
  ) : content;
}
