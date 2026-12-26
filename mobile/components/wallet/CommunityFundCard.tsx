// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { Spinner, Surface } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { Ionicons } from '@/components/ui/Icon';
import { Button } from '@/components/ui/NativeButton';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';

/** What the community fund holds. A figure that could not be loaded is never shown as zero. */
export default function CommunityFundCard({ balance, isLoading, canDonate, onRetry, onDonate }: {
  balance: number | null;
  isLoading: boolean;
  canDonate: boolean;
  onRetry: () => void;
  onDonate: () => void;
}) {
  const { t } = useTranslation(['wallet', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const failed = balance === null && !isLoading;

  return (
    <Surface variant="default" className="flex-row flex-wrap items-center gap-3 rounded-panel p-4" style={{ borderWidth: 1, borderColor: theme.borderSubtle }} testID="wallet-community-fund">
      <Ionicons name="people-circle-outline" size={24} color={primary} />
      <View className="min-w-[45%] flex-1">
        <Text accessibilityRole="header" className="text-base font-bold" style={{ color: theme.text }}>{t('communityFund')}</Text>
        {balance === null && isLoading ? <View className="items-start"><Spinner size="sm" /></View> : (
          <Text className="text-sm" style={{ color: theme.textSecondary }}>
            {balance === null ? t('fundUnavailable') : t('fundBalance', { hours: t('hoursAmount', { count: balance }) })}
          </Text>
        )}
      </View>
      {failed ? (
        <Button size="sm" variant="secondary" style={{ minHeight: 48 }} onPress={onRetry} testID="wallet-fund-retry">
          <Button.Label>{t('common:buttons.retry')}</Button.Label>
        </Button>
      ) : null}
      <Button size="sm" variant="secondary" style={{ minHeight: 48 }} onPress={onDonate} isDisabled={!canDonate} accessibilityLabel={t('donateToFund')} testID="wallet-fund-donate">
        <Ionicons name="heart-outline" size={16} color={primary} />
        <Button.Label>{t('donate')}</Button.Label>
      </Button>
    </Surface>
  );
}
