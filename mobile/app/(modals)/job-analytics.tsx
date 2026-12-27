// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { ReactNode } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Card } from 'heroui-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';

import { countByWeek, mondayOfWeek } from '@/components/jobs/employer/weeks';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import AppTopBar from '@/components/ui/AppTopBar';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { ListSkeleton } from '@/components/ui/Skeleton';
import { withRouteGate } from '@/components/withRouteGate';
import { getJobAnalytics, getJobDetail, getJobPredictions, type JobPredictionsData } from '@/lib/api/jobs';
import { isRefusalStatus } from '@/lib/api/refusal';
import { useApi } from '@/lib/hooks/useApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { jobDay } from '@/lib/jobs/dates';
import { offerPayLabel } from '@/lib/jobs/pay';
import { applicationStatusLabel } from '@/lib/jobs/state';
import { withAlpha } from '@/lib/utils/color';
import { dateLocale } from '@/lib/utils/dateLocale';

function JobAnalyticsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();
  const { tenant } = useTenant();
  return (
    <ModalErrorBoundary>
      <FiguresPage key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}:${id}`} jobId={Number(id) > 0 ? Number(id) : 0} />
    </ModalErrorBoundary>
  );
}

/** How one job is doing, for the people who run it. */
function FiguresPage({ jobId }: { jobId: number }) {
  const { t } = useTranslation(['jobs', 'common']);
  const theme = useTheme();
  const primary = usePrimaryColor();
  const figuresApi = useApi(() => getJobAnalytics(jobId), [jobId], { enabled: jobId > 0 });
  const similarApi = useApi(() => getJobPredictions(jobId), [jobId], { enabled: jobId > 0 });
  // Only for its title: the figures do without.
  const jobApi = useApi(() => getJobDetail(jobId), [jobId], { enabled: jobId > 0 });
  const figures = figuresApi.data?.data ?? null;
  const similar = similarApi.data?.data ?? null;
  const title = jobApi.data?.data.title;

  function refresh() {
    figuresApi.refresh();
    similarApi.refresh();
  }

  function content() {
    // 🔴 A refusal is not a failure: trying again cannot change it.
    if (jobId === 0 || (figuresApi.error && isRefusalStatus(figuresApi.errorStatus))) {
      const isMissing = jobId === 0 || figuresApi.errorStatus === 404;
      return (
        <EmptyState
          icon="lock-closed-outline"
          title={isMissing ? t('detail.notFound') : t('owner.notYoursTitle')}
          subtitle={isMissing ? t('detail.notFoundHint') : t('owner.notYoursHint')}
          actionLabel={t('detail.browseJobs')}
          onAction={() => router.replace('/(modals)/jobs')}
          testID="job-analytics-refused"
        />
      );
    }
    if (!figures) {
      return figuresApi.error && !figuresApi.isLoading
        ? <ErrorState subtitle={figuresApi.error} onRetry={refresh} testID="job-analytics-error" />
        : <ListSkeleton testID="job-analytics-loading" />;
    }

    const week = (monday: string) => t('analytics.week_of', { date: jobDay(monday) });
    return (
      <ScrollView
        contentContainerStyle={{ gap: 12, padding: 16, paddingBottom: 32 }}
        refreshControl={<RefreshControl refreshing={figuresApi.isLoading} onRefresh={refresh} tintColor={primary} colors={[primary]} />}
      >
        {title ? <Text accessibilityRole="header" className="text-xl font-bold" style={{ color: theme.text }}>{title}</Text> : null}
        <RefreshFailedNotice error={figuresApi.error} onRetry={refresh} isRetrying={figuresApi.isLoading} />
        <FigureCard
          rows={[
            { label: t('analytics.total_views'), value: whole(figures.total_views) },
            { label: t('analytics.unique_viewers'), value: whole(figures.unique_viewers) },
            { label: t('analytics.total_applications'), value: whole(figures.total_applications) },
            ...(figures.time_to_fill_days === null ? [] : [{ label: t('analytics.time_to_fill'), value: t('analytics.days_value', { count: figures.time_to_fill_days }) }]),
          ]}
        />
        <FigureCard title={t('analytics.applications_by_stage')} rows={counted(figures.applications_by_stage, ({ stage }) => applicationStatusLabel(stage, t))} />
        <FigureCard title={t('analytics.weekly_trend')} rows={counted(figures.weekly_trend, (each) => week(mondayOfWeek(each.week)))} />
        <FigureCard title={t('analytics.views_over_time')} rows={counted(countByWeek(figures.views_by_day), ({ monday }) => week(monday))} />
        {similar ? <SimilarJobs similar={similar} /> : null}
        <RefreshFailedNotice error={similarApi.error} onRetry={similarApi.refresh} isRetrying={similarApi.isLoading} testID="job-predictions-error" />
      </ScrollView>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar
        title={t('analytics.title')}
        backLabel={t('common:back')}
        fallbackHref={jobId > 0 ? { pathname: '/(modals)/job-detail', params: { id: String(jobId) } } : '/(modals)/jobs'}
      />
      {content()}
    </SafeAreaView>
  );
}

/** What the server knows of other jobs here. Nothing at all while there are none to compare with. */
function SimilarJobs({ similar }: { similar: JobPredictionsData }) {
  const { t } = useTranslation('jobs');
  const { tenant } = useTenant();
  const pay = similar.salary_comparison;
  const payOf = (amount: number) => offerPayLabel(
    { salary_offered: amount, salary_type: pay?.salary_type ?? null, salary_currency: pay?.currency ?? null }, t, tenant?.currency,
  );
  const difference = pay ? Math.round(pay.diff_percent) : 0;
  const insights = similar.ai_insights ?? [];
  const daysToFill = similar.estimated_time_to_fill.value;
  return (
    <>
      {similar.similar_jobs_analyzed > 0 ? (
        <FigureCard
          title={t('analytics.predictions')}
          rows={[
            { label: t('analytics.expected_apps'), value: whole(similar.expected_applications.value) },
            ...(daysToFill ? [{ label: t('analytics.similar_filled'), value: t('analytics.days_value', { count: daysToFill }) }] : []),
          ]}
        />
      ) : null}
      {pay ? (
        <TextCard
          title={t('analytics.salary_comparison')}
          lines={[
            difference === 0 ? t('analytics.pay_average')
              : t(difference > 0 ? 'analytics.pay_above' : 'analytics.pay_below', { percent: Math.abs(difference) }),
            t('analytics.salary_comparison_value', { yours: payOf(pay.your_salary), average: payOf(pay.market_avg) }),
          ]}
        />
      ) : null}
      {insights.length > 0 ? <TextCard title={t('analytics.ai_insights')} lines={insights} /> : null}
    </>
  );
}

interface FigureRow {
  label: string;
  value: string;
  /** Its part of the largest, from 0 to 1. Drawn as a bar. */
  share?: number;
}

const whole = (value: number) => Number(value).toLocaleString(dateLocale());

function counted<T extends { count: number }>(items: T[], labelOf: (item: T) => string): FigureRow[] {
  const largest = Math.max(...items.map(({ count }) => Number(count)), 1);
  return items.map((item) => ({ label: labelOf(item), value: whole(item.count), share: Number(item.count) / largest }));
}

function FigureCard({ title, rows }: { title?: string; rows: FigureRow[] }) {
  const theme = useTheme();
  const primary = usePrimaryColor();
  if (rows.length === 0) return null;
  return (
    <TitledCard title={title}>
      {rows.map(({ label, value, share }, index) => (
        <View key={index} accessible accessibilityLabel={`${label}: ${value}`} className="gap-1">
          <View className="flex-row items-baseline justify-between gap-3">
            <Text className="min-w-0 flex-1 text-sm" style={{ color: theme.textSecondary }}>{label}</Text>
            <Text className="text-base font-bold" style={{ color: theme.text }}>{value}</Text>
          </View>
          {share === undefined ? null : (
            <View className="h-2 overflow-hidden rounded-full" style={{ backgroundColor: withAlpha(primary, 0.12) }}>
              <View className="h-full rounded-full" style={{ width: `${Math.round(share * 100)}%`, backgroundColor: primary }} />
            </View>
          )}
        </View>
      ))}
    </TitledCard>
  );
}

function TextCard({ title, lines }: { title: string; lines: string[] }) {
  const theme = useTheme();
  return (
    <TitledCard title={title}>
      {lines.map((line) => <Text key={line} className="text-sm leading-5" style={{ color: theme.text }}>{line}</Text>)}
    </TitledCard>
  );
}

function TitledCard({ title, children }: { title?: string; children: ReactNode }) {
  const theme = useTheme();
  return (
    <Card variant="default">
      <Card.Body className="gap-3 p-4">
        {title ? <Text accessibilityRole="header" className="text-base font-bold" style={{ color: theme.text }}>{title}</Text> : null}
        {children}
      </Card.Body>
    </Card>
  );
}

export default withRouteGate(JobAnalyticsScreen, 'job-analytics');
