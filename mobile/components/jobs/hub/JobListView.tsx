// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { ReactElement } from 'react';
import { FlatList, RefreshControl, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import type { JobList } from '@/components/jobs/hub/useJobList';
import AccentIcon from '@/components/ui/AccentIcon';
import ErrorState from '@/components/ui/ErrorState';
import ListMessage from '@/components/ui/ListMessage';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { ListSkeleton } from '@/components/ui/Skeleton';
import * as Haptics from '@/lib/haptics';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';

export function openJob(id: number): void {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  router.push({ pathname: '/(modals)/job-detail', params: { id: String(id) } });
}

export function openNewJob(): void {
  router.push('/(modals)/new-job');
}

/** The button of a list that has nothing in it. */
export function EmptyAction({ label, icon, onPress, testID }: { label: string; icon?: 'add'; onPress: () => void; testID: string }) {
  return (
    <HeroButton size="sm" variant="primary" onPress={onPress} testID={testID} style={{ minHeight: 48 }}>
      {icon ? <AccentIcon name={icon} size={16} /> : null}
      <HeroButton.Label>{label}</HeroButton.Label>
    </HeroButton>
  );
}

interface JobListViewProps<T> {
  list: JobList<T>;
  renderItem: (item: T) => ReactElement;
  /** Scrolls with the rows. */
  header?: ReactElement | null;
  /** Shown when there is nothing, and nothing went wrong. */
  empty: ReactElement;
  testID: string;
}

/** The rows of one tab, with everything a list has to say: loading, failed, older, empty, more, end. */
export default function JobListView<T extends { id: number }>({ list, renderItem, header, empty, testID }: JobListViewProps<T>) {
  const { t } = useTranslation('common');
  const theme = useTheme();
  const primary = usePrimaryColor();
  const hasRows = list.items.length > 0;

  return (
    <FlatList<T>
      testID={testID}
      data={list.items}
      keyExtractor={(item) => String(item.id)}
      renderItem={({ item }) => <View className="px-4">{renderItem(item)}</View>}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      ListHeaderComponent={
        <>
          {header}
          {hasRows && list.error ? (
            <View className="px-4"><RefreshFailedNotice error={list.error} onRetry={list.refresh} isRetrying={list.isRefreshing} /></View>
          ) : null}
        </>
      }
      refreshControl={<RefreshControl refreshing={list.isRefreshing} onRefresh={list.refresh} tintColor={primary} colors={[primary]} />}
      onEndReached={list.loadMore}
      onEndReachedThreshold={0.35}
      ListEmptyComponent={
        list.isLoading ? <ListSkeleton rows={5} showLeadingCircle testID={`${testID}-skeleton`} />
        : list.error ? (
          <ListMessage icon="warning-outline" iconColor={theme.error} subtitle={list.error}>
            <EmptyAction label={t('buttons.retry')} onPress={list.refresh} testID={`${testID}-retry`} />
          </ListMessage>
        ) : empty
      }
      ListFooterComponent={
        !hasRows ? null
        : list.moreError ? <ErrorState subtitle={list.moreError} onRetry={list.retryMore} isRetrying={list.isLoadingMore} />
        : list.isLoadingMore ? <View className="items-center py-4"><Spinner size="sm" /></View>
        : !list.hasMore && !list.error ? (
          <Text className="py-4 text-center text-xs" style={{ color: theme.textSecondary }}>{t('endOfList')}</Text>
        ) : null
      }
      contentContainerStyle={{ paddingTop: 8, paddingBottom: 32 }}
    />
  );
}
