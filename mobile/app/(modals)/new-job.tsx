// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Platform, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import {
  changedPayload,
  jobFormErrors,
  jobFormFrom,
  jobPayload,
  SERVER_FIELDS,
  skillsOf,
  type JobForm,
  type JobFormErrors,
} from '@/components/jobs/employer/jobForm';
import JobFormFields from '@/components/jobs/employer/JobFormFields';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import FormActionFooter from '@/components/ui/FormActionFooter';
import KeyboardAvoidingView from '@/components/ui/KeyboardAvoidingView';
import { ListSkeleton } from '@/components/ui/Skeleton';
import { useConfirm } from '@/components/ui/useConfirm';
import { withRouteGate } from '@/components/withRouteGate';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import { createJob, generateJobDescription, getJobDetail, updateJob, type JobChange, type JobVacancy, type UpdateJobPayload } from '@/lib/api/jobs';
import { isRefusal } from '@/lib/api/refusal';
import * as Haptics from '@/lib/haptics';
import { useAuth } from '@/lib/hooks/useAuth';
import { useTenant } from '@/lib/hooks/useTenant';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import { defaultClosingDays, jobTypesOffered, useJobSettings } from '@/lib/jobs/settings';
import { jobState } from '@/lib/jobs/state';
import { aiDescriptionAvailable } from '@/lib/tenancy/aiDescriptions';
import { mutationIdempotencyKey } from '@/lib/utils/idempotencyKey';

function NewJobRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { user } = useAuth();
  const { tenant } = useTenant();
  return (
    <ModalErrorBoundary>
      <JobFormLoader key={`${tenant?.id ?? tenant?.slug}:${user?.id}:${id ?? 'new'}`} jobId={Number(id) > 0 ? Number(id) : 0} />
    </ModalErrorBoundary>
  );
}

/** Loads the job first when there is one: an empty form with a live button would wipe it. */
function JobFormLoader({ jobId }: { jobId: number }) {
  const { t } = useTranslation(['jobs', 'common']);
  const [saved, setSaved] = useState<JobVacancy | null>(null);
  const [failure, setFailure] = useState<'refused' | 'failed' | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (jobId === 0) return undefined;
    let isCurrent = true;
    setFailure(null);
    getJobDetail(jobId)
      .then(({ data }) => {
        if (!isCurrent) return;
        if (data.can_manage === false) setFailure('refused');
        else setSaved(data);
      })
      .catch((error: unknown) => { if (isCurrent) setFailure(isRefusal(error) ? 'refused' : 'failed'); });
    return () => { isCurrent = false; };
  }, [attempt, jobId]);

  if (jobId === 0 || saved) return <JobFormPage saved={saved} />;
  return (
    <Page title={t('create.editTitle')}>
      {failure === 'refused' ? (
        <EmptyState icon="lock-closed-outline" title={t('common:errors.notAvailableTitle')} subtitle={t('common:errors.notAvailableHint')} testID="new-job-refused" />
      ) : failure === 'failed' ? (
        <ErrorState subtitle={t('create.loadFailed')} onRetry={() => setAttempt((count) => count + 1)} testID="new-job-load-failed" />
      ) : <ListSkeleton testID="new-job-loading" />}
    </Page>
  );
}

function Page({ title, children }: { title: string; children: ReactNode }) {
  const { t } = useTranslation('common');
  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar title={title} backLabel={t('back')} fallbackHref="/(modals)/jobs" />
      {children}
    </SafeAreaView>
  );
}

function JobFormPage({ saved }: { saved: JobVacancy | null }) {
  const { t } = useTranslation(['jobs', 'common']);
  const { tenant } = useTenant();
  const settings = useJobSettings();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const [start] = useState(() => jobFormFrom(saved, (tenant?.currency ?? '').trim().toUpperCase()));
  const [typed, setTyped] = useState<JobForm>(start);
  const [showErrors, setShowErrors] = useState(false);
  const [serverErrors, setServerErrors] = useState<JobFormErrors>({});
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [hasSubmitted, setHasSubmitted] = useState(false);
  const isBusy = useRef(false);
  const isMounted = useRef(true);
  const createAttempt = useRef<{ payload: string; key: string } | null>(null);
  useEffect(() => {
    isMounted.current = true;
    return () => { isMounted.current = false; };
  }, []);

  const offered = jobTypesOffered(settings);
  // A job keeps the kind it has, even when the community no longer offers it.
  const types = saved && !offered.includes(saved.type) ? [saved.type, ...offered] : offered;
  const form: JobForm = { ...typed, type: types.includes(typed.type) ? typed.type : types[0] ?? typed.type };
  const errors: JobFormErrors = { ...serverErrors };
  if (showErrors) {
    for (const [key, words] of Object.entries(jobFormErrors(form, saved ? start : undefined))) errors[key as keyof JobForm] = t(words);
  }

  function change(part: Partial<JobForm>) {
    setTyped((current) => ({ ...current, ...part }));
    setServerErrors((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !(key in part))));
  }

  useUnsavedChangesGuard({
    isDirty: JSON.stringify(typed) !== JSON.stringify(start),
    isSaving: isSubmitting,
    hasSaved: hasSubmitted,
    confirm,
    title: saved ? t('create.unsavedEditTitle') : t('create.unsavedTitle'),
    message: saved ? t('create.unsavedEditMessage') : t('create.unsavedMessage'),
    discardLabel: t('create.discard'),
    cancelLabel: t('common:buttons.cancel'),
  });

  function leave(jobId: number) {
    setHasSubmitted(true);
    // An edit was opened from the job's own page, which is still there and loads again.
    if (saved && router.canGoBack()) router.back();
    else router.replace({ pathname: '/(modals)/job-detail', params: { id: String(jobId) } });
  }

  async function send(request: () => Promise<JobChange>, isDraft: boolean) {
    if (isBusy.current) return;
    isBusy.current = true;
    setIsSubmitting(true);
    try {
      const { data, meta } = await request();
      // Another account may be signed in by now.
      if (!isMounted.current) return;
      createAttempt.current = null;
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      if (!isMounted.current) return;
      if (meta?.notice) showToast({ title: t('create.savedTitle'), description: meta.notice, variant: 'default' });
      else if (isDraft) showToast({ title: t('create.draftSaved'), description: t('create.draftSavedHint'), variant: 'success' });
      else if (saved) showToast({ title: t('create.savedTitle'), variant: 'success' });
      leave(data.id);
    } catch (error) {
      if (!isMounted.current) return;
      const field = error instanceof ApiResponseError && error.field ? SERVER_FIELDS[error.field] : undefined;
      const description = describeApiError(error, saved ? t('create.editFailedDescription') : t('create.failedDescription'));
      if (field) setServerErrors({ [field]: description });
      showToast({ title: saved ? t('create.editFailedTitle') : t('create.failedTitle'), description, variant: 'danger' });
    } finally {
      isBusy.current = false;
      if (isMounted.current) setIsSubmitting(false);
    }
  }

  function submit(status: 'open' | 'draft') {
    const [problem] = Object.values(jobFormErrors(form, saved ? start : undefined));
    if (problem) {
      setShowErrors(true);
      showToast({ title: t('create.validationTitle'), description: t(problem), variant: 'warning' });
      return;
    }
    const payload = jobPayload(form, settings);
    if (saved) {
      update(saved, changedPayload(jobPayload(start, settings), payload));
      return;
    }
    const signature = JSON.stringify([payload, status]);
    // The same key for the same job, so that a lost answer cannot post it twice.
    if (createAttempt.current?.payload !== signature) {
      createAttempt.current = { payload: signature, key: mutationIdempotencyKey('mobile-job-create') };
    }
    const { key } = createAttempt.current;
    void send(() => createJob({ ...payload, status, idempotency_key: key }), status === 'draft');
  }

  function update(job: JobVacancy, changes: UpdateJobPayload) {
    if (Object.keys(changes).length === 0) {
      leave(job.id);
      return;
    }
    // Correcting a refused job is how it is sent for approval again.
    const payload: UpdateJobPayload = jobState(job) === 'refused' ? { ...changes, status: 'open' } : changes;
    const save = () => send(() => updateJob(job.id, payload), false);
    if (!settings.needsApproval || job.status !== 'open') {
      void save();
      return;
    }
    confirm({
      title: t('create.approvalTitle'),
      message: t('create.approvalMessage'),
      confirmLabel: t('create.updateSubmit'),
      cancelLabel: t('common:buttons.cancel'),
      onConfirm: save,
    });
  }

  async function generateDescription() {
    const before = form.description;
    setIsGenerating(true);
    try {
      const { data } = await generateJobDescription({ title: form.title.trim(), skills: skillsOf(form), type: form.type, commitment: form.commitment });
      // Words typed in the meantime win.
      setTyped((current) => (current.description === before ? { ...current, description: data.description } : current));
    } catch (error) {
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(error, t('create.generateDescriptionFailed')), variant: 'danger' });
    } finally {
      setIsGenerating(false);
    }
  }

  function askToGenerate() {
    if (!form.description.trim()) {
      void generateDescription();
      return;
    }
    confirm({
      title: t('create.replaceTitle'),
      message: t('create.replaceMessage'),
      confirmLabel: t('create.replaceConfirm'),
      cancelLabel: t('common:buttons.cancel'),
      onConfirm: generateDescription,
    });
  }

  return (
    <Page title={saved ? t('create.editTitle') : t('create.title')}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView className="flex-1" contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 14 }} keyboardShouldPersistTaps="handled">
          <JobFormFields
            form={form}
            change={change}
            errors={errors}
            disabled={isSubmitting}
            types={types}
            settings={settings}
            closingDays={saved ? 0 : defaultClosingDays(tenant)}
            isGenerating={isGenerating}
            onGenerate={aiDescriptionAvailable(tenant, 'jobs') ? askToGenerate : undefined}
          />
        </ScrollView>
        <FormActionFooter
          title={saved ? t('create.editReviewTitle') : t('create.reviewTitle')}
          subtitle={!form.title.trim() || !form.description.trim() ? t('create.footerMissing') : saved ? t('create.editReviewSubtitle') : t('create.reviewSubtitle')}
          submitLabel={saved ? t('create.updateSubmit') : t('create.submit')}
          secondaryLabel={saved ? undefined : t('create.saveDraft')}
          onSecondary={saved ? undefined : () => submit('draft')}
          isSubmitting={isSubmitting}
          onSubmit={() => submit('open')}
        />
      </KeyboardAvoidingView>
      {confirmDialog}
    </Page>
  );
}

export default withRouteGate(NewJobRoute, 'new-job');
