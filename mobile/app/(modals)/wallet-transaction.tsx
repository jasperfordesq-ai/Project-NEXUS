// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** One time-credit transaction, in full, with a way to the member and the exchange behind it. */

import type { ComponentProps } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Surface } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import AppTopBar from '@/components/ui/AppTopBar';
import Avatar from '@/components/ui/Avatar';
import EmptyState from '@/components/ui/EmptyState';
import { Ionicons } from '@/components/ui/Icon';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { Button } from '@/components/ui/NativeButton';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { withRouteGate } from '@/components/withRouteGate';
import { isRefusalStatus } from '@/lib/api/refusal';
import { getWalletTransaction } from '@/lib/api/wallet';
import { useApi } from '@/lib/hooks/useApi';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { dateLocale } from '@/lib/utils/dateLocale';
import { counterpartyName, kindLabel, openableMemberId, photoOf, relatedExchange, signedAmount, statusLabel, transactionTitle } from '@/lib/wallet/presentation';

function formatWhen(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(dateLocale(), {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  }).format(date);
}

function Row({ label, value }: { label: string; value: string }) {
  const theme = useTheme();
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} className="gap-0.5">
      <Text className="text-sm" style={{ color: theme.textSecondary }}>{label}</Text>
      <Text className="text-base font-semibold" style={{ color: theme.text }}>{value}</Text>
    </View>
  );
}

function WalletTransactionScreenInner() {
  const { t } = useTranslation(['wallet', 'common']);
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useTheme();
  const primary = usePrimaryColor();
  const { hasFeature, hasModule } = useTenant();

  // parseInt, not Number(): a cross-community transaction is addressed by a NEGATIVE id.
  const parsed = Number.parseInt(String(id ?? ''), 10);
  const safeId = Number.isFinite(parsed) && parsed !== 0 ? parsed : 0;

  const { data, isLoading, error, errorStatus, refresh } = useApi(
    () => getWalletTransaction(safeId),
    [safeId],
    { enabled: safeId !== 0 },
  );
  const transaction = data?.data ?? null;

  const topBar = <AppTopBar title={t('transactionDetail.title')} backLabel={t('common:buttons.back')} fallbackHref="/(modals)/wallet" />;

  if (!transaction) {
    // 🔴 A refusal is final, so it offers no Retry. A lost connection is not an answer at all, and
    // must not be reported as "could not be found".
    const refused = isRefusalStatus(errorStatus);
    const failed = Boolean(error) && !refused;
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        {topBar}
        {isLoading && !data ? <LoadingSpinner /> : (
          <View className="flex-1 items-center justify-center px-6" style={{ flex: 1 }}>
            <EmptyState
              icon={refused ? 'lock-closed-outline' : failed ? 'warning-outline' : 'receipt-outline'}
              title={t(refused ? 'common:errors.notAvailableTitle' : failed ? 'transactionDetail.failed' : 'transactionDetail.notFound')}
              subtitle={refused ? t('common:errors.notAvailableHint') : failed ? error ?? undefined : undefined}
              actionLabel={failed ? t('common:actions.retry') : undefined}
              onAction={failed ? refresh : undefined}
              testID={refused ? 'wallet-transaction-refused' : failed ? 'wallet-transaction-failed' : undefined}
            />
          </View>
        )}
      </SafeAreaView>
    );
  }

  const isCredit = transaction.type === 'credit';
  const name = counterpartyName(transaction, t);
  const when = formatWhen(transaction.created_at);
  const memberId = openableMemberId(transaction);
  const related = relatedExchange(transaction);
  const canOpenRelated = related?.type === 'group_exchange'
    ? hasFeature('group_exchanges')
    : hasFeature('exchange_workflow') && hasModule('listings');
  const kind = related?.type === 'group_exchange' && transaction.transaction_type === 'exchange' ? 'group_exchange' : transaction.transaction_type;

  const action = (icon: ComponentProps<typeof Ionicons>['name'], label: string, href: unknown, testID: string) => (
    <Button variant="secondary" style={{ flexGrow: 1, minHeight: 48 }} onPress={() => router.push(href as Href)} testID={testID}>
      <Ionicons name={icon} size={16} color={primary} />
      <Button.Label>{label}</Button.Label>
    </Button>
  );

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      {topBar}
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40, gap: 12 }} refreshControl={<RefreshControl refreshing={isLoading} onRefresh={refresh} tintColor={primary} colors={[primary]} />}>
        <RefreshFailedNotice error={error} onRetry={refresh} isRetrying={isLoading} />
        <Surface variant="default" className="gap-1 rounded-panel p-4" style={{ borderWidth: 1, borderColor: theme.borderSubtle }}>
          <Text className="text-sm font-semibold" style={{ color: theme.textSecondary }}>{t(isCredit ? 'transactionDetail.received' : 'transactionDetail.sent')}</Text>
          <Text
            accessibilityLabel={t('hoursAmount', { count: Math.abs(transaction.amount) })}
            className="text-4xl font-bold leading-[46px]"
            style={{ color: isCredit ? theme.success : theme.text }}
            testID="transaction-amount"
          >
            {signedAmount(transaction, t)}
          </Text>
          <Text accessibilityRole="header" className="text-lg font-semibold" style={{ color: theme.text }}>{transactionTitle(transaction, t)}</Text>
          {transaction.status === 'completed' ? null : (
            <Text className="text-base font-semibold" style={{ color: theme.warning }}>{statusLabel(transaction.status, t)}</Text>
          )}
        </Surface>

        <Surface variant="default" className="gap-3 rounded-panel p-4" style={{ borderWidth: 1, borderColor: theme.borderSubtle }}>
          <View accessible accessibilityLabel={`${t(isCredit ? 'transactionDetail.from' : 'transactionDetail.to')}: ${name}`} className="flex-row items-center gap-3">
            <Avatar uri={photoOf(transaction.other_user)} name={name.split(' (')[0]} size={44} decorative />
            <View className="min-w-0 flex-1">
              <Text className="text-sm" style={{ color: theme.textSecondary }}>{t(isCredit ? 'transactionDetail.from' : 'transactionDetail.to')}</Text>
              <Text className="text-base font-semibold" style={{ color: theme.text }}>{name}</Text>
            </View>
          </View>
          {memberId !== null ? (
            <View className="flex-row flex-wrap gap-2">
              {hasModule('profile') ? action('person-outline', t('transactionDetail.viewProfile'), { pathname: '/(modals)/member-profile', params: { id: String(memberId) } }, 'wallet-transaction-profile') : null}
              {hasModule('messages') && hasFeature('direct_messaging') ? action('chatbubble-outline', t('transactionDetail.sendMessage'), { pathname: '/(modals)/thread', params: { recipientId: String(memberId) } }, 'wallet-transaction-message') : null}
            </View>
          ) : null}
        </Surface>

        <Surface variant="default" className="gap-3 rounded-panel p-4" style={{ borderWidth: 1, borderColor: theme.borderSubtle }}>
          {when ? <Row label={t('transactionDetail.when')} value={when} /> : null}
          <Row label={t('transactionDetail.kind')} value={kindLabel(kind, t)} />
          {/* A cross-community transfer has no number of its own that anyone could look up. */}
          {transaction.id > 0 ? <Row label={t('transactionDetail.reference')} value={String(transaction.id)} /> : null}
          {related && canOpenRelated
            ? action('swap-horizontal-outline', t('transactionDetail.viewExchange'), {
              pathname: related.type === 'group_exchange' ? '/(modals)/group-exchange-detail' : '/(modals)/exchange-request-detail',
              params: { id: String(related.id) },
            }, 'wallet-transaction-exchange')
            : null}
        </Surface>
      </ScrollView>
    </SafeAreaView>
  );
}

function WalletTransactionScreen() {
  return (
    <ModalErrorBoundary>
      <WalletTransactionScreenInner />
    </ModalErrorBoundary>
  );
}

export default withRouteGate(WalletTransactionScreen, 'wallet-transaction');
