// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshControl, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Spinner, Surface } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import { useAppToast } from '@/components/ui/AppToast';
import AppTopBar from '@/components/ui/AppTopBar';
import Avatar from '@/components/ui/Avatar';
import { Choice, ChoiceStrip } from '@/components/ui/ChoiceStrip';
import { Ionicons } from '@/components/ui/Icon';
import ListMessage from '@/components/ui/ListMessage';
import { Button } from '@/components/ui/NativeButton';
import NativePressable from '@/components/ui/NativePressable';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { ListSkeleton } from '@/components/ui/Skeleton';
import { Chip } from '@/components/ui/StatusChip';
import BalanceCard from '@/components/wallet/BalanceCard';
import CommunityFundCard from '@/components/wallet/CommunityFundCard';
import WalletActionSheet, { type WalletActionRequest } from '@/components/wallet/WalletActionSheet';
import WalletLinks from '@/components/wallet/WalletLinks';
import WalletStatementSheet from '@/components/wallet/WalletStatementSheet';
import { withRouteGate } from '@/components/withRouteGate';
import { getCommunityFundBalance, getWalletBalance, getWalletConfig, type TransactionItem, type WalletTransactionType } from '@/lib/api/wallet';
import { useApi } from '@/lib/hooks/useApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { counterpartyName, formatDay, photoOf, signedAmount, statusLabel, transactionLabel, transactionTitle } from '@/lib/wallet/presentation';
import { useWalletHistory } from '@/lib/wallet/useWalletHistory';

type Sheet = 'transfer' | 'donate' | 'statement';

const EMPTY_TEXT = {
  all: { title: 'history.emptyTitle', subtitle: 'history.emptyBody' },
  received: { title: 'history.emptyReceived', subtitle: 'history.emptyFilterBody' },
  sent: { title: 'history.emptySent', subtitle: 'history.emptyFilterBody' },
  pending: { title: 'history.emptyPending', subtitle: 'history.emptyFilterBody' },
} as const;

/*
  The whole screen is keyed on the community and the member. When either changes, everything typed,
  loaded or on its way belongs to somebody else, so it is thrown away rather than carried across.
*/
function WalletModal() {
  const { tenant } = useTenant();
  const { user } = useAuth();
  return (
    <ModalErrorBoundary key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}`}>
      <WalletModalInner />
    </ModalErrorBoundary>
  );
}

function WalletModalInner() {
  const { t } = useTranslation(['wallet', 'common']);
  const params = useLocalSearchParams<{ to?: string | string[] }>();
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { hasModule } = useTenant();
  const { show: showToast } = useAppToast();

  const [filter, setFilter] = useState<WalletTransactionType>('all');
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [request, setRequest] = useState<{ action: 'transfer' | 'donate'; detail: WalletActionRequest } | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [unsettledTransfer, setUnsettledTransfer] = useState(false);
  const [unsettledDonation, setUnsettledDonation] = useState(false);
  const [isPulled, setIsPulled] = useState(false);
  const scrollRef = useRef<ScrollView>(null);
  const historyYRef = useRef(0);
  const requestIdRef = useRef(0);

  const balanceQuery = useApi(() => getWalletBalance(), []);
  const fundQuery = useApi(() => getCommunityFundBalance(), []);
  const configQuery = useApi(() => getWalletConfig(), [], { enabled: sheet === 'transfer' || sheet === 'donate' });
  const history = useWalletHistory(filter);

  const wallet = balanceQuery.data?.data ?? null;
  const balance = wallet ? wallet.balance ?? 0 : null;
  const fund = fundQuery.data?.data ?? null;
  const limit = Number(configQuery.data?.data?.max_transfer);
  const hasPending = [wallet?.pending_in ?? wallet?.pending_incoming, wallet?.pending_out ?? wallet?.pending_outgoing].some((hours) => (hours ?? 0) > 0);
  const isBusy = balanceQuery.isLoading || fundQuery.isLoading || history.isLoading;
  const staleError = (wallet ? balanceQuery.error : null)
    ?? (history.items.length > 0 && !history.nextPageFailed ? history.error : null)
    ?? (fund ? fundQuery.error : null);

  // Pending is only offered while something is: a member on it when the last one settles goes back to all.
  useEffect(() => {
    if (filter === 'pending' && wallet && !hasPending) setFilter('all');
  }, [filter, hasPending, wallet]);

  useEffect(() => {
    if (!isBusy) setIsPulled(false);
  }, [isBusy, isPulled]);

  function refresh() {
    balanceQuery.refresh();
    fundQuery.refresh();
    history.refresh();
  }

  const open = useCallback((action: 'transfer' | 'donate', detail: Omit<WalletActionRequest, 'id'>) => {
    requestIdRef.current += 1;
    setRequest({ action, detail: { id: requestIdRef.current, ...detail } });
    setSheet(action);
  }, []);

  /*
    🔴 "Send credits" on a profile opens the wallet with `?to=`. It is used once and then taken out
    of the address: left there, it chose the same member again every time the form was opened.
  */
  const linkedRecipient = Array.isArray(params.to) ? params.to[0] : params.to;
  useEffect(() => {
    if (!linkedRecipient) return;
    open('transfer', { recipientId: linkedRecipient });
    router.setParams({ to: undefined, name: undefined });
  }, [linkedRecipient, open]);

  const closeSheet = useCallback(() => setSheet(null), []);
  const reviewHistory = () => {
    setSheet(null);
    setFilter('all');
    scrollRef.current?.scrollTo({ y: Math.max(0, historyYRef.current - 16), animated: true });
  };
  const requestFor = (action: 'transfer' | 'donate') => (request?.action === action ? request.detail : null);
  const actionSheet = (action: 'transfer' | 'donate') => (
    <WalletActionSheet
      action={action}
      visible={sheet === action}
      request={requestFor(action)}
      balance={balance}
      maxTransfer={limit > 0 ? limit : null}
      onClose={closeSheet}
      onComplete={() => { setSheet(null); refresh(); }}
      onRefresh={refresh}
      onReviewHistory={reviewHistory}
      onSendingChange={setIsSending}
      onUncertainChange={action === 'transfer' ? setUnsettledTransfer : setUnsettledDonation}
    />
  );

  const filters: { value: WalletTransactionType; label: string }[] = [
    { value: 'all', label: t('filter.all') },
    { value: 'received', label: t('filter.received') },
    { value: 'sent', label: t('filter.sent') },
    ...(hasPending ? [{ value: 'pending' as const, label: t('filter.pending') }] : []),
  ];

  function renderHistory() {
    if (history.items.length > 0) {
      return (
        <View className="gap-3 px-4">
          <Surface variant="default" className="overflow-hidden rounded-panel p-0" style={{ borderWidth: 1, borderColor: theme.borderSubtle }}>
            {history.items.map((transaction, index) => (
              <TransactionCard key={`${transaction.source ?? ''}:${transaction.id}`} transaction={transaction} isFirst={index === 0} />
            ))}
          </Surface>
          {history.nextPageFailed ? (
            <Text accessibilityRole="alert" className="text-center text-sm" style={{ color: theme.error }}>{history.error}</Text>
          ) : null}
          {history.hasMore ? (
            <Button variant="secondary" style={{ minHeight: 48 }} onPress={history.loadMore} isDisabled={history.isLoadingMore} accessibilityState={{ busy: history.isLoadingMore, disabled: history.isLoadingMore }} testID="wallet-load-more">
              {history.isLoadingMore ? <Spinner size="sm" /> : <Ionicons name="chevron-down-outline" size={16} color={primary} />}
              <Button.Label>{t(history.nextPageFailed ? 'common:buttons.retry' : 'loadMore')}</Button.Label>
            </Button>
          ) : null}
        </View>
      );
    }
    if (history.isLoading) return <ListSkeleton rows={5} showLeadingCircle testID="wallet-transactions-skeleton" />;
    if (history.error) {
      return (
        <ListMessage icon="warning-outline" iconColor={theme.error} title={t('history.failedTitle')} subtitle={history.error}>
          <Button size="sm" variant="primary" style={{ minHeight: 48 }} onPress={history.refresh} testID="wallet-history-retry">
            <Button.Label>{t('common:buttons.retry')}</Button.Label>
          </Button>
        </ListMessage>
      );
    }
    const text = EMPTY_TEXT[filter];
    return (
      <ListMessage icon="receipt-outline" title={t(text.title)} subtitle={t(text.subtitle)}>
        {filter !== 'all' ? (
          <Button size="sm" variant="secondary" style={{ minHeight: 48 }} onPress={() => setFilter('all')} testID="wallet-show-all">
            <Button.Label>{t('history.showAll')}</Button.Label>
          </Button>
        ) : hasModule('listings') ? (
          <Button size="sm" variant="primary" style={{ minHeight: 48 }} onPress={() => router.push('/(tabs)/exchanges' as Href)} testID="wallet-browse-offers">
            <Button.Label>{t('browseOffers')}</Button.Label>
          </Button>
        ) : null}
      </ListMessage>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar
        title={t('title')}
        backLabel={t('common:buttons.back')}
        fallbackHref="/(tabs)/profile"
        // Leaving now would hide whether the credits went.
        onBack={isSending ? () => showToast({ title: t('actions.stillSending'), variant: 'warning' }) : undefined}
      />
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={{ paddingTop: 12, paddingBottom: 40, gap: 12 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={isPulled && isBusy} onRefresh={() => { setIsPulled(true); refresh(); }} tintColor={primary} colors={[primary]} />}
        testID="wallet-scroll"
      >
        <RefreshFailedNotice error={staleError} onRetry={refresh} isRetrying={isBusy} />
        <View className="gap-3 px-4">
          <BalanceCard
            wallet={wallet}
            isLoading={balanceQuery.isLoading}
            unsettled={{ transfer: unsettledTransfer, donate: unsettledDonation }}
            onRetry={balanceQuery.refresh}
            onSend={() => open('transfer', {})}
            onDonate={() => open('donate', {})}
          />
          <WalletLinks onStatement={() => setSheet('statement')} />
        </View>

        <View className="gap-2" onLayout={(event) => { historyYRef.current = event.nativeEvent.layout.y; }}>
          <Text accessibilityRole="header" className="px-4 text-lg font-bold" style={{ color: theme.text }}>{t('transactions')}</Text>
          <ChoiceStrip label={t('history.filterLabel')}>
            {filters.map(({ value, label }) => (
              <Choice key={value} label={label} selected={filter === value} onPress={() => setFilter(value)} testID={`wallet-filter-${value}`} />
            ))}
          </ChoiceStrip>
          {renderHistory()}
        </View>

        <View className="px-4">
          <CommunityFundCard
            balance={fund ? fund.balance ?? 0 : null}
            isLoading={fundQuery.isLoading}
            canDonate={(balance ?? 0) > 0}
            onRetry={fundQuery.refresh}
            onDonate={() => open('donate', { donationTarget: 'community_fund' })}
          />
        </View>
      </ScrollView>
      {actionSheet('transfer')}
      {actionSheet('donate')}
      <WalletStatementSheet visible={sheet === 'statement'} onClose={closeSheet} />
    </SafeAreaView>
  );
}

/*
  🔴 A NativePressable, not a button: a button caps its own height, which once cropped the title and
  the amount off every row.
*/
function TransactionCard({ transaction, isFirst }: { transaction: TransactionItem; isFirst: boolean }) {
  const { t } = useTranslation('wallet');
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const name = counterpartyName(transaction, t);
  const amount = signedAmount(transaction, t);
  // With large text the amount goes under the title, so neither is ever cut.
  const isStacked = fontScale >= 1.4;
  const amountText = (
    <Text className="shrink-0 text-base font-bold" style={{ color: transaction.type === 'credit' ? theme.success : theme.text }}>{amount}</Text>
  );

  return (
    <NativePressable
      feedback="highlight"
      className="w-full"
      accessibilityRole="button"
      accessibilityLabel={transactionLabel(transaction, t)}
      onPress={() => router.push({ pathname: '/(modals)/wallet-transaction', params: { id: String(transaction.id) } } as unknown as Href)}
      testID={`wallet-transaction-${transaction.id}`}
    >
      <View className="flex-row items-start gap-3 px-4 py-3" style={isFirst ? undefined : { borderTopWidth: 1, borderTopColor: theme.borderSubtle }}>
        <Avatar uri={photoOf(transaction.other_user)} name={name.split(' (')[0]} size={40} decorative />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="text-base font-semibold" style={{ color: theme.text }} numberOfLines={isStacked ? undefined : 2}>{transactionTitle(transaction, t)}</Text>
          <Text className="text-sm" style={{ color: theme.textSecondary }}>{[name, formatDay(transaction.created_at)].filter(Boolean).join(' · ')}</Text>
          {transaction.status === 'completed' ? null : (
            <Chip size="sm" variant="secondary" color="warning" className="self-start"><Chip.Label>{statusLabel(transaction.status, t)}</Chip.Label></Chip>
          )}
          {isStacked ? amountText : null}
        </View>
        {isStacked ? null : amountText}
      </View>
    </NativePressable>
  );
}

export default withRouteGate(WalletModal, 'wallet');
