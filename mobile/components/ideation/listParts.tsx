// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import ErrorState from '@/components/ui/ErrorState';
import ListMessage from '@/components/ui/ListMessage';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useTheme } from '@/lib/hooks/useTheme';

/** The foot of a list that loads as it is scrolled: what is on its way, what failed, or the end. */
export function ListEnd({ count, isLoading, isLoadingMore, hasMore, error, onRetry }: {
  count: number;
  isLoading: boolean;
  isLoadingMore: boolean;
  hasMore: boolean;
  /** Only when it was the NEXT page that failed. */
  error: string | null;
  onRetry: () => void;
}) {
  const { t } = useTranslation('common');
  const theme = useTheme();
  if (count === 0) return null;
  if (error) return <ErrorState subtitle={error} onRetry={onRetry} isRetrying={isLoadingMore} />;
  if (isLoadingMore) return <View className="items-center py-4"><Spinner size="sm" /></View>;
  if (hasMore || isLoading) return null;
  return (
    <View className="items-center py-4">
      <Text className="text-xs" style={{ color: theme.textSecondary }}>{t('endOfList')}</Text>
    </View>
  );
}

/** A list that did not load at all, with the way to ask again. */
export function ListFailed({ title, error, onRetry, testID }: { title: string; error: string; onRetry: () => void; testID?: string }) {
  const { t } = useTranslation('common');
  const theme = useTheme();
  return (
    <ListMessage icon="warning-outline" iconColor={theme.error} title={title} subtitle={error}>
      <ListAction label={t('buttons.retry')} onPress={onRetry} testID={testID} primary />
    </ListMessage>
  );
}

export function ListAction({ label, onPress, primary = false, testID }: { label: string; onPress: () => void; primary?: boolean; testID?: string }): ReactNode {
  return (
    <HeroButton size="sm" variant={primary ? 'primary' : 'secondary'} onPress={onPress} testID={testID} style={{ minHeight: 48 }}>
      <HeroButton.Label>{label}</HeroButton.Label>
    </HeroButton>
  );
}
