// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { Spinner, Surface } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import AccentIcon from '@/components/ui/AccentIcon';
import { Ionicons } from '@/components/ui/Icon';
import { Button } from '@/components/ui/NativeButton';
import type { WalletBalance } from '@/lib/api/wallet';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { formatDecimal } from '@/lib/utils/decimal';

/** The exact balance, what can be done with it, and one quiet line of totals. */
export default function BalanceCard({ wallet, isLoading, unsettled, onRetry, onSend, onDonate }: {
  /** Null until it has loaded once. */
  wallet: WalletBalance | null;
  isLoading: boolean;
  /** Forms holding a send with no known answer. They open at any balance: it may be why it is zero. */
  unsettled: { transfer: boolean; donate: boolean };
  onRetry: () => void;
  onSend: () => void;
  onDonate: () => void;
}) {
  const { t } = useTranslation(['wallet', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();

  if (!wallet) {
    return (
      <Surface variant="default" className="gap-3 rounded-panel p-4" style={{ borderWidth: 1, borderColor: theme.borderSubtle }}>
        <Text accessibilityRole="header" className="text-sm font-semibold" style={{ color: theme.textSecondary }}>{t('yourBalance')}</Text>
        {isLoading ? <View className="items-start"><Spinner size="lg" /></View> : (
          <>
            <Text accessibilityLiveRegion="polite" className="text-base" style={{ color: theme.text }}>{t('balanceUnavailable')}</Text>
            <Button size="sm" variant="secondary" className="self-start" style={{ minHeight: 48 }} onPress={onRetry} testID="wallet-balance-retry">
              <Button.Label>{t('common:buttons.retry')}</Button.Label>
            </Button>
          </>
        )}
      </Surface>
    );
  }

  const balance = wallet.balance ?? 0;
  const received = wallet.total_earned ?? wallet.total_credits;
  const sent = wallet.total_spent ?? wallet.total_debits;
  const pendingIn = wallet.pending_in ?? wallet.pending_incoming ?? 0;
  const pendingOut = wallet.pending_out ?? wallet.pending_outgoing ?? 0;
  // 🔴 Two directions, two figures. They were once added together, which is a number nobody has.
  const pending = [
    pendingIn > 0 ? t('pendingIn', { hours: t('hoursAmount', { count: pendingIn }) }) : null,
    pendingOut > 0 ? t('pendingOut', { hours: t('hoursAmount', { count: pendingOut }) }) : null,
  ].filter(Boolean).join(' · ');
  const canSend = balance > 0;

  return (
    <Surface variant="default" className="gap-3 rounded-panel p-4" style={{ borderWidth: 1, borderColor: theme.borderSubtle }}>
      <View className="gap-0.5">
        <Text accessibilityRole="header" className="text-sm font-semibold" style={{ color: theme.textSecondary }}>{t('yourBalance')}</Text>
        <View accessible accessibilityLabel={t('hoursAmount', { count: balance })} className="flex-row flex-wrap items-baseline gap-x-2">
          <Text className="text-4xl font-bold leading-[46px]" style={{ color: theme.text }} testID="wallet-balance">{formatDecimal(balance, 2)}</Text>
          <Text className="text-lg font-semibold" style={{ color: theme.textSecondary }}>{t('hoursUnit', { count: balance })}</Text>
        </View>
        {typeof received === 'number' && typeof sent === 'number' ? (
          <Text className="text-sm" style={{ color: theme.textSecondary }} testID="wallet-totals">
            {t('totals', { received: t('hoursAmount', { count: received }), sent: t('hoursAmount', { count: sent }) })}
          </Text>
        ) : null}
        {pending ? (
          <View className="mt-1 flex-row items-start gap-1.5">
            <Ionicons name="time-outline" size={16} color={theme.warning} style={{ marginTop: 2 }} />
            <Text className="min-w-0 flex-1 text-sm font-semibold" style={{ color: theme.warning }} testID="wallet-pending">{pending}</Text>
          </View>
        ) : null}
      </View>
      <View className="flex-row flex-wrap gap-2">
        <Button variant="primary" style={{ flexGrow: 1, minHeight: 48 }} onPress={onSend} isDisabled={!canSend && !unsettled.transfer} testID="wallet-send">
          <AccentIcon name="send-outline" size={16} />
          <Button.Label>{t('sendCredits')}</Button.Label>
        </Button>
        <Button variant="secondary" style={{ flexGrow: 1, minHeight: 48 }} onPress={onDonate} isDisabled={!canSend && !unsettled.donate} testID="wallet-donate">
          <Ionicons name="heart-outline" size={16} color={primary} />
          <Button.Label>{t('donate')}</Button.Label>
        </Button>
      </View>
      {canSend ? null : <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('nothingToSend')}</Text>}
    </Surface>
  );
}
