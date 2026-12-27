// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { ReactElement, ReactNode } from 'react';
import { FlatList, RefreshControl, Text, View } from 'react-native';
import { Surface } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import ListMessage from '@/components/ui/ListMessage';
import { Ionicons } from '@/components/ui/Icon';
import { Button } from '@/components/ui/NativeButton';
import NativePressable from '@/components/ui/NativePressable';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { SkeletonBox } from '@/components/ui/Skeleton';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';

interface SkillListProps<T> {
  testID: string;
  /** Null until the first answer. */
  items: T[] | null;
  keyOf: (item: T) => string;
  renderItem: (item: T) => ReactElement;
  isLoading: boolean;
  error: string | null;
  onRetry: () => void;
  pulling: boolean;
  onPull: () => void;
  header?: ReactNode;
  footer?: ReactNode;
  /** What is said when there is nothing in the list. */
  empty: ReactElement | null;
  /** While people are on their way, instead of plain rows. */
  skeleton?: ReactElement;
}

/** The list every skills page is made of: loading, failed, empty and stale each said in one way. */
export default function SkillList<T>({ testID, items, keyOf, renderItem, isLoading, error, onRetry, pulling, onPull, header, footer, empty, skeleton }: SkillListProps<T>) {
  const { t } = useTranslation('common');
  const theme = useTheme();
  const primary = usePrimaryColor();
  return (
    <FlatList<T>
      testID={testID}
      data={items ?? []}
      keyExtractor={keyOf}
      renderItem={({ item }) => renderItem(item)}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} tintColor={primary} colors={[primary]} />}
      contentContainerStyle={{ flexGrow: 1, paddingTop: 4, paddingBottom: 32 }}
      ListHeaderComponent={(
        <>
          {error && items ? <View className="px-4 pt-1"><RefreshFailedNotice error={error} onRetry={onRetry} isRetrying={isLoading} /></View> : null}
          {header}
        </>
      )}
      ListEmptyComponent={items ? empty : error ? (
        <ListMessage icon="warning-outline" iconColor={theme.error} subtitle={error}>
          <Button size="sm" variant="primary" onPress={onRetry} testID={`${testID}-retry`}>
            <Button.Label>{t('buttons.retry')}</Button.Label>
          </Button>
        </ListMessage>
      ) : skeleton ?? <RowsSkeleton />}
      ListFooterComponent={footer ? <>{footer}</> : null}
    />
  );
}

function RowsSkeleton() {
  const theme = useTheme();
  return (
    <View testID="skills-loading">
      {[72, 48, 60, 40, 64].map((width) => (
        <Surface key={width} variant="default" className="mx-4 my-1 gap-2 rounded-panel p-4" style={{ borderWidth: 1, borderColor: theme.borderSubtle }}>
          <SkeletonBox width={`${width}%`} height={16} />
          <SkeletonBox width="36%" height={12} />
        </Surface>
      ))}
    </View>
  );
}

export function SkillsHeading({ children, detail }: { children: string; detail?: string }) {
  const theme = useTheme();
  return (
    <View className="gap-1 px-4 pb-1 pt-4">
      <Text accessibilityRole="header" className="text-base font-bold" style={{ color: theme.text }}>{children}</Text>
      {detail ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{detail}</Text> : null}
    </View>
  );
}

/** A skill or a category that opens a page of its own. */
export function SkillDoorRow({ title, detail, onPress, testID }: { title: string; detail?: string; onPress: () => void; testID: string }) {
  const theme = useTheme();
  return (
    <NativePressable
      testID={testID}
      onPress={onPress}
      feedback="highlight"
      accessibilityLabel={[title, detail].filter(Boolean).join('. ')}
      className="mx-4 my-1 overflow-hidden rounded-panel bg-surface"
      style={{ borderWidth: 1, borderColor: theme.borderSubtle }}
    >
      <View className="flex-row items-center gap-3 px-4 py-3" style={{ minHeight: 56 }}>
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="text-base font-semibold" style={{ color: theme.text }}>{title}</Text>
          {detail ? <Text className="text-sm" style={{ color: theme.textSecondary }}>{detail}</Text> : null}
        </View>
        <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
      </View>
    </NativePressable>
  );
}
