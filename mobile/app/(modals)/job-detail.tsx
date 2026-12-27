// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState } from 'react';
import { RefreshControl, ScrollView, Share, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';

import JobActionBar, { type JobBarNote } from '@/components/jobs/detail/JobActionBar';
import JobApplySheet from '@/components/jobs/detail/JobApplySheet';
import { JobAbout, JobHeader, JobPostedBy } from '@/components/jobs/detail/JobFacts';
import JobTools from '@/components/jobs/detail/JobTools';
import { useApplicationsElapsed } from '@/components/jobs/detail/useApplicationsElapsed';
import { JobStatusChip } from '@/components/jobs/JobChips';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import ErrorState from '@/components/ui/ErrorState';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { withRouteGate } from '@/components/withRouteGate';
import { describeApiError } from '@/lib/api/describeApiError';
import { getJobDetail, saveJob, unsaveJob, type JobVacancy } from '@/lib/api/jobs';
import { isRefusalStatus } from '@/lib/api/refusal';
import * as Haptics from '@/lib/haptics';
import { useApi } from '@/lib/hooks/useApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useJobSettings } from '@/lib/jobs/settings';
import { jobState, jobStateLabel, myApplication, type JobState } from '@/lib/jobs/state';
import { useRefreshOnReturn } from '@/lib/marketplace/useRefreshOnReturn';
import { buildWebUrl } from '@/lib/utils/webUrl';

const JOBS = '/(modals)/jobs' as Href;
const MY_APPLICATIONS = { pathname: '/(modals)/jobs', params: { view: 'my-applications' } } as unknown as Href;
const MY_JOBS = { pathname: '/(modals)/jobs', params: { view: 'my-postings' } } as unknown as Href;
const jobPage = (name: 'edit-job' | 'job-pipeline' | 'job-analytics', id: number) => (
  { pathname: `/(modals)/${name}`, params: { id: String(id) } } as unknown as Href
);

/** Keyed, so nothing written or loaded for one job, member or community shows on another. */
function JobDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();
  const { tenant } = useTenant();
  return (
    <ModalErrorBoundary>
      <JobDetail key={`${tenant?.id ?? tenant?.slug}:${user?.id}:${id}`} jobId={Number(id)} />
    </ModalErrorBoundary>
  );
}

function JobDetail({ jobId }: { jobId: number }) {
  const { t } = useTranslation(['jobs', 'common']);
  const { tenant } = useTenant();
  const theme = useTheme();
  const isRealId = Number.isSafeInteger(jobId) && jobId > 0;
  const { data, isLoading, error, errorStatus, refresh } = useApi(
    () => getJobDetail(jobId),
    [jobId],
    { enabled: isRealId, clearOnRefusal: true },
  );
  const job = data?.data ?? null;

  function share(shared: JobVacancy) {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const url = buildWebUrl(tenant?.slug, `/jobs/${shared.id}`);
    // Refused only when the member closes the share sheet.
    Share.share({ title: shared.title, message: `${shared.title}\n\n${url}`, url }).catch(() => undefined);
  }

  let content;
  // Whatever is on the page stays there while it is asked for again.
  if (job) content = <JobPage job={job} isRefreshing={isLoading} refreshError={error} refresh={refresh} />;
  else if (isRealId && isLoading) {
    content = <View className="flex-1 items-center justify-center"><LoadingSpinner /></View>;
  // A dropped connection can be tried again; a job that was taken down, or is not for this member, cannot.
  } else if (isRealId && error && !isRefusalStatus(errorStatus)) {
    content = <ErrorState subtitle={error} onRetry={refresh} testID="job-detail-error" />;
  } else content = <JobGone />;

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar
        title={t('detailTitle')}
        backLabel={t('common:back')}
        fallbackHref={JOBS}
        rightAction={job && !UNSHARED.has(jobState(job)) ? { accessibilityLabel: t('detail.share'), icon: 'share-outline', onPress: () => share(job) } : undefined}
      />
      {content}
    </SafeAreaView>
  );
}

/** Only its owner can open a job in one of these states, so a link to it leads nobody anywhere. */
const UNSHARED: ReadonlySet<JobState> = new Set<JobState>(['draft', 'waiting', 'refused']);

/** Closed to this member, taken down, or a link that names no job: why, and two ways on. */
function JobGone() {
  const { t } = useTranslation('jobs');
  return (
    <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', paddingHorizontal: 16, paddingBottom: 32 }}>
      <ErrorState icon="briefcase-outline" title={t('detail.notFound')} subtitle={t('detail.notFoundHint')} testID="job-detail-refused" />
      <View className="gap-3">
        <HeroButton variant="primary" onPress={() => router.replace(JOBS)}>
          <HeroButton.Label>{t('detail.browseJobs')}</HeroButton.Label>
        </HeroButton>
        <HeroButton variant="secondary" onPress={() => router.replace(MY_APPLICATIONS)}>
          <HeroButton.Label>{t('detail.myApplications')}</HeroButton.Label>
        </HeroButton>
      </View>
    </ScrollView>
  );
}

function JobPage({ job, isRefreshing, refreshError, refresh }: {
  job: JobVacancy;
  isRefreshing: boolean;
  refreshError: string | null;
  refresh: () => void;
}) {
  const { t } = useTranslation(['jobs', 'common']);
  const theme = useTheme();
  const primary = usePrimaryColor();
  const settings = useJobSettings();
  const { user } = useAuth();
  const hasElapsed = useApplicationsElapsed(job);
  const save = useSave(job);
  const [isApplying, setIsApplying] = useState(false);
  // The answer to an application comes before the job is asked for again.
  const [hasJustApplied, setHasJustApplied] = useState(false);

  const isOwner = user?.id === (job.user_id ?? job.creator.id);
  const mine = myApplication(job);
  const application = mine === 'none' && hasJustApplied ? 'active' : mine;
  const isClosed = job.status !== 'open' || job.accepting_applications === false || hasElapsed;

  // Back from a page that can change what this one says. Only then: a profile or a message cannot.
  const isStale = useRef(false);
  useRefreshOnReturn(() => {
    if (!isStale.current) return;
    isStale.current = false;
    refresh();
  });
  function open(page: Href) {
    isStale.current = true;
    router.push(page);
  }
  const seeApplicants = () => open(jobPage('job-pipeline', job.id));
  const seeApplication = () => open(MY_APPLICATIONS);

  let bar;
  if (isOwner) {
    const edit = { label: t('detail.edit'), icon: 'create-outline', onPress: () => open(jobPage('edit-job', job.id)), testID: 'job-edit' } as const;
    // Nobody can have applied to a job that members have never seen.
    const hasNoApplicants = UNSHARED.has(jobState(job)) && !job.applications_count;
    bar = settings.applicantsPage && !hasNoApplicants ? (
      <JobActionBar
        main={{ label: t('manage.applicants', { number: job.applications_count }), icon: 'people-outline', onPress: seeApplicants, testID: 'job-applicants' }}
        second={edit}
      />
    ) : <JobActionBar main={{ ...edit, isQuiet: jobState(job) === 'draft' }} />;
  } else if (application !== 'none') {
    const isWithdrawn = application === 'withdrawn';
    const note: JobBarNote = isWithdrawn
      ? { icon: 'arrow-undo-outline', colour: theme.textSecondary, text: t('detail.withdrew') }
      : {
        icon: 'checkmark-circle', colour: theme.success, text: t('detail.applied'),
        chip: job.application_status && job.application_status !== 'applied' ? <JobStatusChip status={job.application_status} /> : null,
      };
    bar = <JobActionBar note={note} main={{ label: t('detail.seeApplication'), icon: 'document-text-outline', onPress: seeApplication, testID: 'job-see-application' }} />;
  } else if (isClosed) {
    const state = jobState(job);
    const text = state === 'filled' ? t('detail.hasBeenFilled')
      : state === 'draft' || state === 'waiting' || state === 'refused' ? jobStateLabel(state, t) : t('detail.applicationsClosed');
    bar = (
      <JobActionBar
        note={{ icon: 'lock-closed-outline', colour: theme.textSecondary, text }}
        main={{ label: t('detail.browseOther'), icon: 'search-outline', onPress: () => router.push(JOBS), testID: 'job-browse-other' }}
      />
    );
  } else {
    bar = <JobActionBar main={{ label: t('detail.apply'), icon: 'send-outline', onPress: () => setIsApplying(true), testID: 'job-apply' }} />;
  }

  return (
    <>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ gap: 12, padding: 16 }}
        refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={refresh} tintColor={primary} colors={[primary]} />}
      >
        <RefreshFailedNotice error={refreshError} onRetry={refresh} isRetrying={isRefreshing} />
        <JobHeader job={job} save={!isOwner && settings.savedTab ? save : null} />
        {isOwner || job.can_manage ? (
          <JobTools
            job={job}
            isOwner={isOwner}
            onApplicants={seeApplicants}
            onFigures={() => router.push(jobPage('job-analytics', job.id))}
            onChanged={refresh}
            onDeleted={() => router.replace(MY_JOBS)}
          />
        ) : null}
        <JobAbout job={job} />
        <JobPostedBy job={job} isOwner={isOwner} />
      </ScrollView>
      {bar}
      {isOwner ? null : (
        <JobApplySheet
          job={job}
          visible={isApplying}
          isClosed={isClosed}
          onClose={() => setIsApplying(false)}
          onApplied={() => { setHasJustApplied(true); refresh(); }}
          onSeeApplication={seeApplication}
        />
      )}
    </>
  );
}

function useSave(job: JobVacancy) {
  const { t } = useTranslation(['jobs', 'common']);
  const { show: showToast } = useAppToast();
  const [isSaved, setIsSaved] = useState(job.is_saved ?? false);
  const [isBusy, setIsBusy] = useState(false);
  useEffect(() => setIsSaved(job.is_saved ?? false), [job]);

  async function toggle() {
    if (isBusy) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setIsBusy(true);
    try {
      await (isSaved ? unsaveJob(job.id) : saveJob(job.id));
      setIsSaved(!isSaved);
    } catch (err) {
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.saveError')), variant: 'danger' });
    } finally {
      setIsBusy(false);
    }
  }

  return { isSaved, isBusy, toggle: () => void toggle() };
}

export default withRouteGate(JobDetailScreen, 'job-detail');
