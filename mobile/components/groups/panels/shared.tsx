// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect,useRef,type ReactNode } from 'react';
import {
Text,
View
} from 'react-native';
import { Ionicons } from '@/components/ui/Icon';
import { Card as HeroCard,Spinner,Surface } from 'heroui-native';
import { Chip } from '@/components/ui/StatusChip';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useTranslation } from 'react-i18next';

import ErrorState from '@/components/ui/ErrorState';
import { isRefusalStatus } from '@/lib/api/refusal';
import type { PaginatedApiState } from '@/lib/hooks/usePaginatedApi';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { withAlpha } from '@/lib/utils/color';
import { dateLocale } from '@/lib/utils/dateLocale';
import { formatDecimal } from '@/lib/utils/decimal';

export const CARD_MIN_HEIGHT = 118;

export type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

export function useAsyncMutationBoundary() {
  const isMountedRef = useRef(true);
  const mutationPendingRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  function beginMutation() {
    if (!isMountedRef.current || mutationPendingRef.current) return false;
    mutationPendingRef.current = true;
    return true;
  }

  function finishMutation() {
    mutationPendingRef.current = false;
  }

  return { isMountedRef, beginMutation, finishMutation };
}

export function stripHtml(value?: string | null) {
  return (value ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function formatDate(value?: string | null) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
}

/** A calendar month sent as `2026-06`. Built in local time, so it cannot slip back a month. */
export function formatMonth(value: string) {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value);
  if (!match) return value;
  return new Intl.DateTimeFormat(dateLocale(), { month: 'long', year: 'numeric' }).format(new Date(Number(match[1]), Number(match[2]) - 1, 1));
}

export function formatFileSize(bytes?: number | null) {
  const value = Number(bytes ?? 0);
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
  const amount = value / Math.pow(1024, index);
  // Locale-aware, so a file reads "1,5 MB" where the member's language uses a comma.
  return `${formatDecimal(amount, index === 0 ? 0 : 1)} ${units[index]}`;
}

export function formatMetric(value?: number | null, options?: Intl.NumberFormatOptions) {
  const amount = Number(value ?? 0);
  return new Intl.NumberFormat(dateLocale(), options).format(Number.isFinite(amount) ? amount : 0);
}

export function StatusChip({ icon, label, color }: { icon: IoniconName; label: string; color: string }) {
  return (
    <Chip size="sm" variant="secondary" color="default">
      <Ionicons name={icon} size={12} color={color} />
      <Chip.Label>{label}</Chip.Label>
    </Chip>
  );
}

export function SectionTitle({ title, action }: { title: string; action?: React.ReactNode }) {
  const theme = useTheme();
  return (
    <View className="flex-row items-center justify-between gap-3">
      <Text accessibilityRole="header" className="min-w-0 shrink text-xs font-semibold uppercase" style={{ color: theme.textSecondary }}>
        {title}
      </Text>
      {action}
    </View>
  );
}

export function StatTile({
  label,
  value,
  tone,
  theme,
}: {
  label: string;
  value: string;
  tone: string;
  theme: ReturnType<typeof useTheme>;
}) {
  return (
    <Surface variant="secondary" className="min-w-[46%] flex-1 gap-1 rounded-panel-inner p-4">
      <Text className="text-[11px] font-semibold uppercase" style={{ color: theme.textSecondary }} numberOfLines={1}>
        {label}
      </Text>
      <View className="flex-row items-end justify-between gap-2">
        <Text className="text-2xl font-bold" style={{ color: theme.text }} numberOfLines={1}>
          {value}
        </Text>
        <View className="h-1.5 w-10 rounded-full" style={{ backgroundColor: tone }} />
      </View>
    </Surface>
  );
}

/**
 * The end of a paged list inside this screen.
 *
 * 🔴 A button rather than `onEndReached`: the whole screen is one ScrollView with a tab
 * strip, and there is no FlatList per tab to hang infinite scroll on. Turning each tab
 * into its own list would be a large change for the same member-visible result.
 */
export function LoadMoreRow({ hasMore, isLoadingMore, onPress, testID, error, onRefresh }: {
  hasMore: boolean;
  isLoadingMore: boolean;
  onPress: () => void;
  testID: string;
  /** Why the last request failed while rows are on screen; the button then says Retry. */
  error?: string | null;
  /** Retries a failed refresh of a list that has no further page. */
  onRefresh?: () => void;
}) {
  const { t } = useTranslation(['common']);
  const theme = useTheme();
  const retry = hasMore ? onPress : onRefresh;
  if (!hasMore && !(error && retry)) return null;
  const label = error ? t('common:buttons.retry') : t('common:buttons.loadMore');
  return (
    <View className="gap-2">
      {error ? <Text accessibilityRole="alert" className="text-sm" style={{ color: theme.error }}>{error}</Text> : null}
      <HeroButton
        variant="secondary"
        isDisabled={isLoadingMore}
        testID={testID}
        onPress={retry}
        accessibilityLabel={label}
        accessibilityState={{ busy: isLoadingMore }}
      >
        {isLoadingMore ? <Spinner size="sm" /> : null}
        <HeroButton.Label>{label}</HeroButton.Label>
      </HeroButton>
    </View>
  );
}

/** A list's first load, before it has any rows. */
export function LoadingCard() {
  return (
    <HeroCard className="rounded-panel p-0">
      <HeroCard.Body className="min-h-[140px] items-center justify-center">
        <Spinner size="md" />
      </HeroCard.Body>
    </HeroCard>
  );
}

/** A list with no rows because it could not be loaded, which is not the same as an empty one. */
export function ListFailed({ error, errorStatus, refusedMessage, isRetrying, onRetry, testID }: {
  error: string;
  errorStatus?: number | null;
  /** Shown when the server says no: trying again cannot help. */
  refusedMessage: string;
  isRetrying: boolean;
  onRetry: () => void;
  testID?: string;
}) {
  if (isRefusalStatus(errorStatus)) return <EmptyCard icon="lock-closed-outline" message={refusedMessage} />;
  return <ErrorState subtitle={error} onRetry={onRetry} isRetrying={isRetrying} testID={testID} />;
}

/** One paged list: loading, could not be loaded, empty, or its rows with the next page behind a button. */
export function GroupList<T>({ list, empty, refusedMessage, testID, children }: {
  list: PaginatedApiState<T, unknown>;
  empty: ReactNode;
  /** Shown when the server says no: trying again cannot help. */
  refusedMessage: string;
  /** Names the error card (`-error`) and the button under the rows (`-load-more`). */
  testID: string;
  children: (item: T) => ReactNode;
}) {
  if (list.items.length > 0) {
    return (
      <>
        {list.items.map(children)}
        <LoadMoreRow
          hasMore={list.hasMore}
          isLoadingMore={list.isLoadingMore}
          onPress={list.loadMore}
          error={list.error}
          onRefresh={list.refresh}
          testID={`${testID}-load-more`}
        />
      </>
    );
  }
  // A list just switched on has not started loading yet; it is not empty.
  if (list.isLoading || (!list.response && !list.error)) return <LoadingCard />;
  if (list.error) {
    return (
      <ListFailed
        error={list.error}
        errorStatus={list.errorStatus}
        refusedMessage={refusedMessage}
        isRetrying={list.isLoading}
        onRetry={list.refresh}
        testID={`${testID}-error`}
      />
    );
  }
  return empty;
}

export function EmptyCard({ icon, message }: { icon: IoniconName; message: string }) {
  const primary = usePrimaryColor();
  const theme = useTheme();
  return (
    <HeroCard className="rounded-panel p-0">
      <HeroCard.Body className="min-h-[118px] items-center justify-center gap-3 p-5">
        <View className="size-11 items-center justify-center rounded-full" style={{ backgroundColor: withAlpha(primary, 0.12) }}>
          <Ionicons name={icon} size={20} color={primary} />
        </View>
        <Text className="text-center text-sm leading-5" style={{ color: theme.textSecondary }}>
          {message}
        </Text>
      </HeroCard.Body>
    </HeroCard>
  );
}
