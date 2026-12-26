// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/NativeButton';
import { useTheme } from '@/lib/hooks/useTheme';

/** Shown in place of a list that could not be fetched, so a fault never reads as "none". */
export function PartFailed({ onRetry, isRetrying }: { onRetry: () => void; isRetrying: boolean }) {
  const { t } = useTranslation(['members', 'common']);
  const theme = useTheme();
  return (
    <View className="gap-2">
      <Text accessibilityRole="alert" className="text-sm" style={{ color: theme.textSecondary }}>{t('profile.partFailed')}</Text>
      <Button size="sm" variant="secondary" className="self-start" isDisabled={isRetrying} onPress={onRetry}>
        <Button.Label>{t('common:buttons.retry')}</Button.Label>
      </Button>
    </View>
  );
}

/** The button that opens a short list out, and what went wrong if it could not. */
export function ShowMore({ paged, testID }: {
  paged: { canShowMore: boolean; loading: boolean; failed: boolean; showMore: () => Promise<void> };
  testID: string;
}) {
  const { t } = useTranslation('members');
  const theme = useTheme();
  if (!paged.canShowMore) return null;
  return (
    <View className="gap-2">
      {paged.failed ? <Text accessibilityRole="alert" className="text-sm" style={{ color: theme.error }}>{t('profile.moreFailed')}</Text> : null}
      <Button variant="secondary" isDisabled={paged.loading} onPress={() => void paged.showMore()} accessibilityState={{ busy: paged.loading }} testID={testID}>
        {paged.loading ? <Spinner size="sm" /> : null}
        <Button.Label>{t('profile.showMore')}</Button.Label>
      </Button>
    </View>
  );
}
