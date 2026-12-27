// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Card as HeroCard, Text } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import BottomSheet from '@/components/ui/BottomSheet';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import Input from '@/components/ui/Input';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { Chip } from '@/components/ui/StatusChip';
import { withRouteGate } from '@/components/withRouteGate';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  appealMarketplaceReport,
  getMyMarketplaceReports,
  MARKETPLACE_APPEAL_MAX_LENGTH,
  MARKETPLACE_APPEAL_MIN_LENGTH,
  type MarketplaceMyReport,
} from '@/lib/api/marketplace';
import { useApi } from '@/lib/hooks/useApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useRefreshOnReturn } from '@/lib/marketplace/useRefreshOnReturn';
import { dateLocale } from '@/lib/utils/dateLocale';

function MarketplaceReportsRoute() {
  return (
    <ModalErrorBoundary>
      <MarketplaceReportsScreen />
    </ModalErrorBoundary>
  );
}

/** What the member has reported, and what was reported about their items: where it stands, and a second look. */
function MarketplaceReportsScreen() {
  const { t } = useTranslation(['marketplace', 'common', 'auth']);
  const { isAuthenticated, isLoading: isAuthLoading } = useAuth();
  const primary = usePrimaryColor();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const reports = useApi(() => getMyMarketplaceReports(), [], { enabled: !isAuthLoading && isAuthenticated });
  const [appealing, setAppealing] = useState<MarketplaceMyReport | null>(null);
  useRefreshOnReturn(reports.refresh);

  // A message about one report opens the list with that one on top.
  const rows = [...(reports.data?.data ?? [])].sort((a, b) => Number(String(b.id) === id) - Number(String(a.id) === id));

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar title={t('reports.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace' as Href} />
      {!isAuthLoading && !isAuthenticated ? (
        <EmptyState
          icon="flag-outline"
          title={t('reports.signIn')}
          actionLabel={t('auth:login.submit')}
          onAction={() => router.push('/(auth)/login' as Href)}
        />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(report) => String(report.id)}
          contentContainerStyle={{ padding: 16, paddingBottom: 132, gap: 12 }}
          refreshControl={(
            <RefreshControl
              refreshing={reports.isLoading && reports.data !== null}
              onRefresh={reports.refresh}
              tintColor={primary}
              colors={[primary]}
            />
          )}
          ListHeaderComponent={reports.data ? (
            <RefreshFailedNotice error={reports.error} onRetry={reports.refresh} isRetrying={reports.isLoading} />
          ) : null}
          renderItem={({ item }) => <ReportCard report={item} onAppeal={() => setAppealing(item)} />}
          ListEmptyComponent={
            reports.data ? (
              <EmptyState icon="flag-outline" title={t('reports.empty')} subtitle={t('reports.emptyHint')} />
            ) : reports.error ? (
              <ErrorState subtitle={reports.error} onRetry={reports.refresh} testID="marketplace-reports-error" />
            ) : (
              <View className="py-16"><LoadingSpinner /></View>
            )
          }
        />
      )}
      <BottomSheet visible={appealing !== null} onClose={() => setAppealing(null)} title={t('reports.appeal')} scrollable>
        {appealing ? (
          <AppealForm
            key={appealing.id}
            report={appealing}
            onSent={() => {
              setAppealing(null);
              reports.refresh();
            }}
          />
        ) : null}
      </BottomSheet>
    </SafeAreaView>
  );
}

function ReportCard({ report, onAppeal }: { report: MarketplaceMyReport; onAppeal: () => void }) {
  const { t } = useTranslation('marketplace');
  const theme = useTheme();
  const isMine = report.viewer_role === 'reporter';
  const listing = report.listing;

  return (
    <HeroCard className="rounded-panel p-0" testID={`marketplace-report-${report.id}`}>
      <HeroCard.Body className="gap-3 p-4">
        <View className="gap-1">
          <Text className="text-xs font-semibold" style={{ color: theme.textSecondary }}>
            {t(isMine ? 'reports.byYou' : 'reports.aboutYours')}
          </Text>
          <Text className="text-base font-bold" style={{ color: theme.text }}>{listing?.title ?? t('reports.itemGone')}</Text>
          <Text className="text-sm" style={{ color: theme.textSecondary }}>
            {t(`detail.reportReasons.${report.reason}`, { defaultValue: t('detail.reportReasons.other') })}
          </Text>
        </View>
        <View className="flex-row flex-wrap gap-2">
          <Chip size="sm" variant="secondary">
            <Chip.Label>{t(`reports.status.${report.status}`, { defaultValue: t('reports.status.received') })}</Chip.Label>
          </Chip>
        </View>
        {report.description ? <Detail label={t('reports.yourWords')} text={report.description} /> : null}
        {report.resolved_at ? (
          <Detail
            label={t('reports.decided', { date: new Date(report.resolved_at).toLocaleDateString(dateLocale()) })}
            text={[
              t(`reports.action.${report.action_taken ?? 'none'}`, { defaultValue: t('reports.action.none') }),
              report.resolution_reason,
            ].filter(Boolean).join('\n')}
          />
        ) : null}
        {report.appeal_text ? <Detail label={t('reports.yourAppeal')} text={report.appeal_text} /> : null}
        {report.can_appeal || listing?.status === 'active' ? (
          <View className="flex-row flex-wrap gap-2">
            {report.can_appeal ? (
              <HeroButton className="flex-1" variant="primary" onPress={onAppeal} style={{ minHeight: 48, flexBasis: '45%' }}>
                <HeroButton.Label>{t('reports.appeal')}</HeroButton.Label>
              </HeroButton>
            ) : null}
            {listing?.status === 'active' ? (
              <HeroButton
                className="flex-1"
                variant="secondary"
                onPress={() => router.push({ pathname: '/(modals)/marketplace-detail', params: { id: String(listing.id) } } as unknown as Href)}
                style={{ minHeight: 48, flexBasis: '45%' }}
              >
                <HeroButton.Label>{t('reports.openItem')}</HeroButton.Label>
              </HeroButton>
            ) : null}
          </View>
        ) : null}
      </HeroCard.Body>
    </HeroCard>
  );
}

function Detail({ label, text }: { label: string; text: string }) {
  const theme = useTheme();
  return (
    <View className="gap-0.5">
      <Text className="text-xs font-semibold" style={{ color: theme.textSecondary }}>{label}</Text>
      <Text className="text-sm leading-5" style={{ color: theme.text }}>{text}</Text>
    </View>
  );
}

function AppealForm({ report, onSent }: { report: MarketplaceMyReport; onSent: () => void }) {
  const { t } = useTranslation(['marketplace', 'common']);
  const theme = useTheme();
  const { show } = useAppToast();
  const [text, setText] = useState('');
  const [isSending, setIsSending] = useState(false);

  async function send() {
    setIsSending(true);
    try {
      await appealMarketplaceReport(report.id, text.trim());
      show({ title: t('reports.appealSent'), description: t('reports.appealSentHint'), variant: 'success' });
      onSent();
    } catch (err) {
      show({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('reports.appealFailed')), variant: 'danger' });
    } finally {
      setIsSending(false);
    }
  }

  return (
    <View className="gap-3 py-4">
      <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('reports.appealHint')}</Text>
      <Input
        testID="marketplace-report-appeal"
        label={t('reports.appealLabel')}
        helper={t('reports.appealLength', { min: MARKETPLACE_APPEAL_MIN_LENGTH })}
        inputClassName="w-full min-h-28 text-sm"
        style={{ textAlignVertical: 'top' }}
        value={text}
        onChangeText={setText}
        maxLength={MARKETPLACE_APPEAL_MAX_LENGTH}
        multiline
      />
      <HeroButton
        variant="primary"
        isDisabled={isSending || text.trim().length < MARKETPLACE_APPEAL_MIN_LENGTH}
        onPress={() => void send()}
        style={{ minHeight: 48 }}
      >
        <HeroButton.Label>{t('reports.appealSend')}</HeroButton.Label>
      </HeroButton>
    </View>
  );
}

export default withRouteGate(MarketplaceReportsRoute, 'marketplace-reports');
