// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Ionicons } from '@/components/ui/Icon';
import { Card as HeroCard, Surface, Text } from 'heroui-native';
import { Chip } from '@/components/ui/StatusChip';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useTranslation } from 'react-i18next';

import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import {
  getMarketplaceSellerBalance,
  getMarketplaceSellerPayouts,
  getMarketplaceStripeOnboardingStatus,
  startMarketplaceStripeOnboarding,
  type MarketplaceSellerBalance,
  type MarketplaceSellerFigures,
  type MarketplaceSellerPayout,
  type MarketplaceStripeOnboardingStatus,
} from '@/lib/api/marketplace';
import { describeApiError } from '@/lib/api/describeApiError';
import { useMarketplaceSettings } from '@/lib/marketplace/useMarketplaceSettings';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { withAlpha } from '@/lib/utils/color';
import { dateLocale } from '@/lib/utils/dateLocale';
import { formatMarketplaceCurrency } from '@/lib/utils/marketplaceCurrency';
import { openExternalUrl } from '@/lib/utils/openExternalUrl';
import { useReadableColour } from '@/lib/theme/accentForeground';
import AccentIcon from '@/components/ui/AccentIcon';
import { withRouteGate } from '@/components/withRouteGate';

function MarketplaceStripeOnboardingRoute() {
  return (
    <ModalErrorBoundary>
      <MarketplaceStripeOnboardingScreen />
    </ModalErrorBoundary>
  );
}

function MarketplaceStripeOnboardingScreen() {
  const { t } = useTranslation(['marketplace', 'common']);
  const { hasFeature, tenant } = useTenant();
  const { settings, isKnown } = useMarketplaceSettings();
  const params = useLocalSearchParams<{ return?: string; complete?: string; refresh?: string }>();
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const handledReturnKeyRef = useRef('');
  const [status, setStatus] = useState<MarketplaceStripeOnboardingStatus | null>(null);
  const [balance, setBalance] = useState<MarketplaceSellerBalance | null>(null);
  const [payouts, setPayouts] = useState<MarketplaceSellerPayout[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isStarting, setIsStarting] = useState(false);
  /* 🔴 Whether the BALANCE specifically could not be read. See the comment on load(). */
  const [balanceFailed, setBalanceFailed] = useState(false);
  const [payoutsFailed, setPayoutsFailed] = useState(false);
  /* Not knowing is not "you have not started": that told a seller who was set up to begin again. */
  const [statusFailed, setStatusFailed] = useState(false);

  /*
    🔴 This told a seller they had earned nothing when it had simply failed to ask.
    `Promise.all` rejects on the FIRST failure, the catch set all three pieces to null, and
    the balance tiles render `formatMoney(undefined)` as "0.00" — so a seller with £240
    waiting saw three zeroes and no hint that anything had gone wrong. On a screen about
    money that is not a cosmetic bug.

    `allSettled` also stops one failure taking the other two down with it: a payout list
    that 500s no longer blanks a balance that loaded perfectly well.
  */
  async function load() {
    setIsLoading(true);
    const [statusResult, balanceResult, payoutsResult] = await Promise.allSettled([
      getMarketplaceStripeOnboardingStatus(),
      getMarketplaceSellerBalance(),
      getMarketplaceSellerPayouts(1, 5),
    ]);
    setStatus(statusResult.status === 'fulfilled' ? statusResult.value.data : null);
    setStatusFailed(statusResult.status === 'rejected');
    setBalance(balanceResult.status === 'fulfilled' ? balanceResult.value.data : null);
    setBalanceFailed(balanceResult.status === 'rejected');
    setPayouts(payoutsResult.status === 'fulfilled' ? payoutsResult.value.data : []);
    setPayoutsFailed(payoutsResult.status === 'rejected');
    setIsLoading(false);
  }

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    const returnKey = `${params.return ?? ''}-${params.complete ?? ''}-${params.refresh ?? ''}`;
    const isReturn = params.return === '1' || params.complete === '1' || params.refresh === '1';
    if (!isReturn || isLoading || !status || handledReturnKeyRef.current === returnKey) return;
    handledReturnKeyRef.current = returnKey;
    if (status.stripe_onboarding_complete) {
      showToast({ title: t('stripeOnboarding.returnCompleteTitle'), description: t('stripeOnboarding.returnCompleteMessage'), variant: 'success' });
    } else {
      showToast({ title: t('stripeOnboarding.returnIncompleteTitle'), description: t('stripeOnboarding.returnIncompleteMessage'), variant: 'warning' });
    }
  }, [isLoading, params.complete, params.refresh, params.return, showToast, status, t]);

  async function start() {
    setIsStarting(true);
    try {
      const response = await startMarketplaceStripeOnboarding();
      const url = response.data.onboarding_url ?? response.data.url;
      // F-445: the onboarding URL goes through the app's one validating opener —
      // never straight to Linking.openURL, which would hand a javascript:, data:,
      // file: or content: URL to whatever app claims that scheme. The seller is
      // still told which step failed, and now in their own language rather than
      // in whatever string the operating system returned.
      const outcome = url ? await openExternalUrl(url) : 'invalid';
      if (outcome !== 'opened') {
        showToast({
          title: t('common:errors.alertTitle'),
          description: !url
            ? t('stripeOnboarding.startFailed')
            : t(outcome === 'invalid' ? 'common:errors.linkUnavailable' : 'common:errors.linkOpenFailed'),
          variant: 'danger',
        });
      }
    } catch (err) {
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('stripeOnboarding.startFailed')), variant: 'danger' });
    } finally {
      setIsStarting(false);
    }
  }

  if (!hasFeature('marketplace')) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('stripeOnboarding.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace-my-listings' as Href} />
        <View className="flex-1 items-center justify-center px-6">
          <Text style={{ color: theme.textSecondary }}>{t('featureGate.description')}</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (isLoading) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('stripeOnboarding.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace-my-listings' as Href} />
        <View className="flex-1 items-center justify-center"><LoadingSpinner /></View>
      </SafeAreaView>
    );
  }

  const cardsOff = isKnown && !settings.card_payments;
  // Only a community that once took cards has any earlier money to show here.
  if (cardsOff && !statusFailed && !status?.stripe_account_id) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('stripeOnboarding.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace-my-listings' as Href} />
        <EmptyState icon="card-outline" title={t('stripeOnboarding.offTitle')} subtitle={t('stripeOnboarding.offHint')} />
      </SafeAreaView>
    );
  }

  const canSetUp = !cardsOff && !statusFailed;
  const figures: MarketplaceSellerFigures[] = balance?.balances_by_currency?.length
    ? balance.balances_by_currency
    : [{
      currency: balance?.currency || tenant?.currency || '',
      pending: balance?.pending ?? 0,
      available: balance?.available ?? 0,
      total_earned: balance?.total_earned ?? 0,
    }];
  const complete = Boolean(status?.stripe_onboarding_complete);
  const incomplete = Boolean(status?.stripe_account_id && !complete);
  const statusTone = complete ? theme.success : incomplete ? theme.warning : primary;
  const statusIcon = complete ? 'shield-checkmark-outline' : incomplete ? 'alert-circle-outline' : 'card-outline';
  const statusTitle = cardsOff
    ? t('stripeOnboarding.offTitle')
    : complete
    ? t('stripeOnboarding.completeTitle')
    : incomplete
      ? t('stripeOnboarding.incompleteTitle')
      : t('stripeOnboarding.title');
  const statusSubtitle = cardsOff
    ? t('stripeOnboarding.offHint')
    : complete
    ? t('stripeOnboarding.completeSubtitle')
    : incomplete
      ? t('stripeOnboarding.incompleteSubtitle')
      : t('stripeOnboarding.subtitle');
  const primaryActionLabel = complete
    ? t('stripeOnboarding.completeButton')
    : incomplete
      ? t('stripeOnboarding.continue')
      : t('stripeOnboarding.start');
  const readinessItems = [
    { key: 'details', label: t('stripeOnboarding.details'), ready: Boolean(status?.details_submitted) },
    { key: 'charges', label: t('stripeOnboarding.charges'), ready: Boolean(status?.charges_enabled) },
    { key: 'payouts', label: t('stripeOnboarding.payouts'), ready: Boolean(status?.payouts_enabled) },
  ];

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar title={t('stripeOnboarding.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace-my-listings' as Href} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 132 }}>
        {statusFailed ? (
          <ErrorState
            title={t('stripeOnboarding.statusUnavailable')}
            subtitle={t('stripeOnboarding.statusUnavailableHint')}
            onRetry={() => void load()}
            testID="stripe-status-unavailable"
          />
        ) : (
          <HeroCard className="mb-3 overflow-hidden rounded-panel p-0">
            <View className="h-1.5" style={{ backgroundColor: statusTone }} />
            <HeroCard.Body className="gap-4 p-4">
              <View className="flex-row items-start gap-3">
                <View className="size-13 items-center justify-center rounded-3xl" style={{ backgroundColor: withAlpha(statusTone, 0.14) }}>
                  <Ionicons name={statusIcon} size={25} color={statusTone} />
                </View>
                <View className="min-w-0 flex-1 gap-1">
                  <Text className="text-xs font-bold uppercase" style={{ color: theme.textSecondary }}>{t('stripeOnboarding.eyebrow')}</Text>
                  <Text className="text-2xl font-bold" style={{ color: theme.text }}>{statusTitle}</Text>
                  <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{statusSubtitle}</Text>
                </View>
              </View>
              <View className="flex-row flex-wrap gap-2">
                <StatusChip label={t('stripeOnboarding.charges')} enabled={Boolean(status?.charges_enabled)} />
                <StatusChip label={t('stripeOnboarding.payouts')} enabled={Boolean(status?.payouts_enabled)} />
                <StatusChip label={t('stripeOnboarding.details')} enabled={Boolean(status?.details_submitted)} />
              </View>
            </HeroCard.Body>
          </HeroCard>
        )}

        {status?.stripe_account_id && canSetUp ? (
          <HeroCard className="mb-3 rounded-panel p-0">
            <HeroCard.Body className="gap-3 p-4">
              <View className="flex-row items-start gap-3">
                <View className="size-10 items-center justify-center rounded-2xl" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
                  <Ionicons name="shield-checkmark-outline" size={20} color={primary} />
                </View>
                <View className="min-w-0 flex-1">
                  <Text className="text-base font-bold" style={{ color: theme.text }}>{t('stripeOnboarding.readinessTitle')}</Text>
                  <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('stripeOnboarding.readinessHint')}</Text>
                </View>
              </View>
              <View className="gap-2">
                {readinessItems.map((item) => (
                  <ReadinessRow key={item.key} label={item.label} ready={item.ready} />
                ))}
              </View>
            </HeroCard.Body>
          </HeroCard>
        ) : null}

        {!canSetUp ? null : (
          <HeroCard className="mb-3 rounded-panel p-0">
            <HeroCard.Body className="gap-3 p-4">
              <ChecklistRow icon="business-outline" title={t('stripeOnboarding.needBank')} subtitle={t('stripeOnboarding.needBankHint')} />
              <ChecklistRow icon="id-card-outline" title={t('stripeOnboarding.needIdentity')} subtitle={t('stripeOnboarding.needIdentityHint')} />
              <ChecklistRow icon="lock-closed-outline" title={t('stripeOnboarding.secure')} subtitle={t('stripeOnboarding.secureHint')} />
            </HeroCard.Body>
          </HeroCard>
        )}

        <HeroCard className="mb-3 rounded-panel p-0">
          <HeroCard.Body className="gap-3 p-4">
            <View className="flex-row items-center justify-between gap-3">
              <View className="min-w-0 flex-1">
                <Text className="text-base font-bold" style={{ color: theme.text }}>{t('stripeOnboarding.balanceTitle')}</Text>
                <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('stripeOnboarding.balanceSubtitle')}</Text>
              </View>
              <Ionicons name="wallet-outline" size={22} color={primary} />
            </View>
            {balanceFailed ? (
              /* Never a zero the seller could mistake for their real balance. */
              <Surface variant="secondary" className="gap-3 rounded-panel-inner p-3" testID="stripe-balance-unavailable">
                <Text accessibilityRole="alert" className="text-sm leading-5" style={{ color: theme.textSecondary }}>
                  {t('stripeOnboarding.balanceUnavailable')}
                </Text>
                <HeroButton size="sm" variant="secondary" onPress={() => void load()}>
                  <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
                </HeroButton>
              </Surface>
            ) : (
              /* One row for each currency: adding pounds to euro would say nothing. */
              figures.map((row) => (
                <View key={row.currency} className="flex-row flex-wrap gap-2">
                  <BalanceTile label={t('stripeOnboarding.pending')} value={formatMoney(row.pending, row.currency)} tone={theme.warning} />
                  <BalanceTile label={t('stripeOnboarding.available')} value={formatMoney(row.available, row.currency)} tone={theme.success} />
                  <BalanceTile label={t('stripeOnboarding.totalEarned')} value={formatMoney(row.total_earned, row.currency)} tone={primary} />
                </View>
              ))
            )}
          </HeroCard.Body>
        </HeroCard>

        <HeroCard className="mb-3 rounded-panel p-0">
          <HeroCard.Body className="gap-3 p-4">
            <View className="flex-row items-center justify-between gap-3">
              <View className="min-w-0 flex-1">
                <Text className="text-base font-bold" style={{ color: theme.text }}>{t('stripeOnboarding.payoutHistory')}</Text>
                <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('stripeOnboarding.payoutHistoryHint')}</Text>
              </View>
              <Ionicons name="receipt-outline" size={22} color={primary} />
            </View>
            {payoutsFailed ? (
              /* "No payouts yet" is a claim about money. Do not make it on a failed request. */
              <Surface variant="secondary" className="gap-3 rounded-panel-inner p-3" testID="stripe-payouts-unavailable">
                <Text accessibilityRole="alert" className="text-sm leading-5" style={{ color: theme.textSecondary }}>
                  {t('stripeOnboarding.payoutsUnavailable')}
                </Text>
                <HeroButton size="sm" variant="secondary" onPress={() => void load()}>
                  <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
                </HeroButton>
              </Surface>
            ) : payouts.length === 0 ? (
              <Surface variant="secondary" className="rounded-panel-inner p-3">
                <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('stripeOnboarding.noPayouts')}</Text>
              </Surface>
            ) : (
              <View className="gap-2">
                {payouts.map((payout) => (
                  <PayoutRow key={payout.id} payout={payout} />
                ))}
              </View>
            )}
          </HeroCard.Body>
        </HeroCard>

        <HeroCard className="rounded-panel p-0">
          <HeroCard.Body className="gap-3 p-4">
            {!canSetUp ? null : (
              <>
                <HeroButton variant="primary" onPress={() => void start()} isDisabled={isStarting || complete} style={{ backgroundColor: complete ? theme.success : primary }}>
                  <AccentIcon name={complete ? 'checkmark-circle-outline' : incomplete ? 'refresh-outline' : 'open-outline'} size={17} />
                  <HeroButton.Label>{primaryActionLabel}</HeroButton.Label>
                </HeroButton>
                <HeroButton variant="secondary" onPress={() => void load()} isDisabled={isStarting}>
                  <Ionicons name="refresh-outline" size={17} color={primary} />
                  <HeroButton.Label>{t('stripeOnboarding.checkStatus')}</HeroButton.Label>
                </HeroButton>
              </>
            )}
            <HeroButton variant="secondary" onPress={() => router.replace('/(modals)/marketplace-my-listings' as Href)}>
              <Ionicons name="albums-outline" size={17} color={primary} />
              <HeroButton.Label>{t('stripeOnboarding.goListings')}</HeroButton.Label>
            </HeroButton>
          </HeroCard.Body>
        </HeroCard>
      </ScrollView>
    </SafeAreaView>
  );
}

function ReadinessRow({ label, ready }: { label: string; ready: boolean }) {
  const { t } = useTranslation('marketplace');
  const theme = useTheme();
  const tone = ready ? theme.success : theme.warning;
  return (
    <Surface variant="secondary" className="flex-row items-center gap-3 rounded-panel-inner p-3">
      <Ionicons name={ready ? 'checkmark-circle-outline' : 'alert-circle-outline'} size={18} color={tone} />
      <Text className="text-sm font-semibold" style={{ color: theme.text }}>
        {t(ready ? 'stripeOnboarding.requirementReady' : 'stripeOnboarding.requirementMissing', { label })}
      </Text>
    </Surface>
  );
}

function formatMoney(value?: number | null, currency?: string | null) {
  return formatMarketplaceCurrency(Number(value ?? 0), currency);
}

function StatusChip({ label, enabled }: { label: string; enabled: boolean }) {
  const theme = useTheme();
  return (
    <Chip size="sm" variant="secondary">
      <Ionicons name={enabled ? 'checkmark-circle-outline' : 'ellipse-outline'} size={12} color={enabled ? theme.success : theme.textMuted} />
      <Chip.Label>{label}</Chip.Label>
    </Chip>
  );
}

function BalanceTile({ label, value, tone }: { label: string; value: string; tone: string }) {
  const readable = useReadableColour();
  const theme = useTheme();
  return (
    <Surface variant="secondary" className="min-w-[46%] flex-1 rounded-panel-inner p-3">
      <Text className="text-xs font-bold uppercase" style={{ color: theme.textSecondary }}>{label}</Text>
      <Text className="mt-1 text-lg font-bold" style={{ color: readable(tone) }}>{value}</Text>
    </Surface>
  );
}

function PayoutRow({ payout }: { payout: MarketplaceSellerPayout }) {
  const { t } = useTranslation('marketplace');
  const theme = useTheme();
  return (
    <Surface variant="secondary" className="rounded-panel-inner p-3">
      <View className="flex-row items-start justify-between gap-3">
        <View className="min-w-0 flex-1">
          <Text className="text-sm font-bold" style={{ color: theme.text }}>
            {t('stripeOnboarding.payoutOrder', { order: payout.order_id })}
          </Text>
          <Text className="mt-1 text-xs" style={{ color: theme.textSecondary }}>
            {payout.created_at ? new Date(payout.created_at).toLocaleDateString(dateLocale()) : t('stripeOnboarding.dateUnknown')}
          </Text>
        </View>
        <View className="items-end">
          <Text className="text-sm font-bold" style={{ color: theme.text }}>{formatMoney(payout.seller_payout, payout.currency)}</Text>
          <Chip size="sm" variant="secondary"><Chip.Label>{t(`stripeOnboarding.payoutStatus.${payout.payout_status}`, { defaultValue: payout.payout_status })}</Chip.Label></Chip>
        </View>
      </View>
    </Surface>
  );
}

function ChecklistRow({ icon, title, subtitle }: { icon: React.ComponentProps<typeof Ionicons>['name']; title: string; subtitle: string }) {
  const primary = usePrimaryColor();
  const theme = useTheme();
  return (
    <Surface variant="secondary" className="flex-row gap-3 rounded-panel-inner p-3">
      <View className="size-10 items-center justify-center rounded-2xl" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
        <Ionicons name={icon} size={19} color={primary} />
      </View>
      <View className="min-w-0 flex-1">
        <Text className="text-sm font-bold" style={{ color: theme.text }}>{title}</Text>
        <Text className="mt-1 text-xs leading-4" style={{ color: theme.textSecondary }}>{subtitle}</Text>
      </View>
    </Surface>
  );
}

export default withRouteGate(MarketplaceStripeOnboardingRoute, 'marketplace-stripe-onboarding');
