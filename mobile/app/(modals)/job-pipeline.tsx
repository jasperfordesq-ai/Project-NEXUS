// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';

import ApplicantCard from '@/components/jobs/employer/ApplicantCard';
import { applicantStage } from '@/components/jobs/employer/applicantSteps';
import HiringActionSheet, { type HiringAction } from '@/components/jobs/employer/HiringActionSheet';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import AppTopBar from '@/components/ui/AppTopBar';
import { Choice, ChoiceStrip } from '@/components/ui/ChoiceStrip';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { ListSkeleton } from '@/components/ui/Skeleton';
import { useConfirm } from '@/components/ui/useConfirm';
import { withRouteGate } from '@/components/withRouteGate';
import { getJobApplications, getJobDetail } from '@/lib/api/jobs';
import { isRefusalStatus } from '@/lib/api/refusal';
import { useApi } from '@/lib/hooks/useApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { applicationStatusLabel } from '@/lib/jobs/state';

const STAGES = ['pending', 'screening', 'reviewed', 'shortlisted', 'interview', 'offer', 'accepted', 'rejected', 'withdrawn'];

function JobPipelineScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();
  const { tenant } = useTenant();
  return (
    <ModalErrorBoundary>
      <ApplicantsPage key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}:${id}`} jobId={Number(id) > 0 ? Number(id) : 0} />
    </ModalErrorBoundary>
  );
}

/** Everybody who applied to one job, for the people who may decide. */
function ApplicantsPage({ jobId }: { jobId: number }) {
  const { t } = useTranslation(['jobs', 'common']);
  const theme = useTheme();
  const primary = usePrimaryColor();
  const { confirm, confirmDialog } = useConfirm();
  const [chosenStage, setChosenStage] = useState('all');
  const [action, setAction] = useState<HiringAction | null>(null);
  const applicationsApi = useApi(() => getJobApplications(jobId), [jobId], { enabled: jobId > 0 });
  const jobApi = useApi(() => getJobDetail(jobId), [jobId], { enabled: jobId > 0 });

  const applications = applicationsApi.data?.data ?? null;
  const job = jobApi.data?.data ?? null;
  // 🔴 A refusal is not a failure: nobody but the owner's side may read this, and trying again cannot change that.
  const refusal = [applicationsApi, jobApi].find((api) => api.error && isRefusalStatus(api.errorStatus));
  const error = applicationsApi.error ?? jobApi.error;
  const isLoading = applicationsApi.isLoading || jobApi.isLoading;

  function refresh() {
    applicationsApi.refresh();
    jobApi.refresh();
  }

  function content() {
    if (jobId === 0 || refusal) {
      const isMissing = jobId === 0 || refusal?.errorStatus === 404;
      return (
        <EmptyState
          icon="lock-closed-outline"
          title={isMissing ? t('detail.notFound') : t('owner.notYoursTitle')}
          subtitle={isMissing ? t('detail.notFoundHint') : t('owner.notYoursHint')}
          actionLabel={t('detail.browseJobs')}
          onAction={() => router.replace('/(modals)/jobs')}
          testID="job-pipeline-refused"
        />
      );
    }
    if (!applications || !job) {
      return error && !isLoading
        ? <ErrorState subtitle={error} onRetry={refresh} testID="job-pipeline-error" />
        : <ListSkeleton showLeadingCircle testID="job-pipeline-loading" />;
    }

    const stages = STAGES.map((stage) => ({ stage, count: applications.filter((application) => applicantStage(application) === stage).length }))
      .filter(({ count }) => count > 0);
    const stage = stages.some((each) => each.stage === chosenStage) ? chosenStage : 'all';
    const shown = stage === 'all' ? applications : applications.filter((application) => applicantStage(application) === stage);
    return (
      <ScrollView
        contentContainerStyle={{ gap: 12, paddingVertical: 16, paddingBottom: 32 }}
        refreshControl={<RefreshControl refreshing={isLoading} onRefresh={refresh} tintColor={primary} colors={[primary]} />}
      >
        <Text accessibilityRole="header" className="px-4 text-xl font-bold" style={{ color: theme.text }}>{job.title}</Text>
        {applications.length > 0 ? (
          <ChoiceStrip label={t('applicants.filterLabel')}>
            {[{ stage: 'all', count: applications.length }, ...stages].map((each) => (
              <Choice
                key={each.stage}
                label={`${each.stage === 'all' ? t('applicants.all') : applicationStatusLabel(each.stage, t)} (${each.count})`}
                selected={each.stage === stage}
                onPress={() => setChosenStage(each.stage)}
                testID={`applicants-stage-${each.stage}`}
              />
            ))}
          </ChoiceStrip>
        ) : null}
        <View className="gap-3 px-4">
          <RefreshFailedNotice error={error} onRetry={refresh} isRetrying={isLoading} />
          {shown.map((application) => (
            <ApplicantCard
              key={application.id}
              application={application}
              job={job}
              confirm={confirm}
              onChanged={applicationsApi.refresh}
              onOpenAction={(kind) => setAction({ kind, application })}
            />
          ))}
          {applications.length === 0 ? <EmptyState icon="people-outline" title={t('card.noApplicants')} subtitle={t('applicants.emptyHint')} /> : null}
        </View>
        {action ? (
          <HiringActionSheet
            key={`${action.kind}:${action.application.id}`}
            action={action}
            job={job}
            onClose={() => setAction(null)}
            onSent={() => { setAction(null); applicationsApi.refresh(); }}
            onOutOfDate={applicationsApi.refresh}
          />
        ) : null}
      </ScrollView>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar
        title={t('applicants.title')}
        backLabel={t('common:back')}
        fallbackHref={jobId > 0 ? { pathname: '/(modals)/job-detail', params: { id: String(jobId) } } : '/(modals)/jobs'}
      />
      {content()}
      {confirmDialog}
    </SafeAreaView>
  );
}

export default withRouteGate(JobPipelineScreen, 'job-pipeline');
