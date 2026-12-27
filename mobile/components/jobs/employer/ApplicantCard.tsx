// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { Card as HeroCard } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import ReadMoreText from '@/components/groups/ReadMoreText';
import {
  applicantStage,
  applicantSteps,
  isDecided,
  openInterview,
  waitingOffer,
  type ApplicantStep,
} from '@/components/jobs/employer/applicantSteps';
import { JobStatusChip } from '@/components/jobs/JobChips';
import MemberLink from '@/components/MemberLink';
import ActionSheet from '@/components/ui/ActionSheet';
import { useAppToast } from '@/components/ui/AppToast';
import Avatar from '@/components/ui/Avatar';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import type { ConfirmOptions } from '@/components/ui/useConfirm';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  cancelJobInterview,
  getJobApplications,
  updateJobApplication,
  withdrawJobOffer,
  type JobApplicationStatus,
  type JobOwnerApplication,
  type JobVacancy,
} from '@/lib/api/jobs';
import * as Haptics from '@/lib/haptics';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { interviewFacts, jobDay } from '@/lib/jobs/dates';
import { openApplicationCv } from '@/lib/jobs/openApplicationCv';
import { offerPayLabel } from '@/lib/jobs/pay';
import { useJobSettings } from '@/lib/jobs/settings';
import { applicationStatusLabel } from '@/lib/jobs/state';
import { useMessagingOn } from '@/lib/marketplace/useMessageSeller';
import { DOWNLOAD_CANCELLED, SHARING_UNAVAILABLE } from '@/lib/volunteering/authenticatedFileDownload';

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** Where names are hidden the server writes "Candidate #3", in English for everybody. */
export function applicantName(application: JobOwnerApplication, t: Translate): string {
  const name = application.applicant?.name?.trim();
  const number = /^Candidate #(\d+)$/.exec(name ?? '')?.[1];
  return number ? t('jobs:applicants.hiddenName', { number }) : name || t('jobs:owner.unknownApplicant');
}

/** One applicant: who, when, what they wrote, their CV, interview and offer, and what to do next. */
export default function ApplicantCard({ application, job, confirm, onChanged, onOpenAction }: {
  application: JobOwnerApplication;
  job: JobVacancy;
  confirm: (options: ConfirmOptions) => void;
  onChanged: () => void;
  onOpenAction: (kind: 'interview' | 'offer') => void;
}) {
  const { t } = useTranslation(['jobs', 'common']);
  const theme = useTheme();
  const primary = usePrimaryColor();
  const { user } = useAuth();
  const { tenant } = useTenant();
  const settings = useJobSettings();
  const messagingOn = useMessagingOn();
  const { show: showToast } = useAppToast();
  const [isUpdating, setIsUpdating] = useState(false);
  const [isOpeningCv, setIsOpeningCv] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const isBusy = useRef(false);
  const isMounted = useRef(true);
  useEffect(() => {
    isMounted.current = true;
    return () => { isMounted.current = false; };
  }, []);

  const name = applicantName(application, t);
  const applicantId = application.applicant?.id ?? 0;
  const stage = applicantStage(application);
  const { interview, offer } = application;
  // The server takes an interview or an offer only from the person who posted the job.
  const isPoster = job.user_id === user?.id;
  // Nor for a job that somebody has already got.
  const isFilled = job.status === 'filled';
  const { next, others } = applicantSteps(application, {
    interview: settings.interviews && isPoster && !isFilled,
    offer: settings.offers && isPoster && !isFilled,
    acceptByHand: !settings.offers,
  });

  /** One change at a time. When the answer is lost on the way, the server's own list decides whether it worked. */
  async function run(change: () => Promise<unknown>, worked: (latest: JobOwnerApplication) => boolean, failed: string) {
    if (isBusy.current) return;
    isBusy.current = true;
    setIsUpdating(true);
    try {
      try {
        await change();
      } catch (error) {
        if (!(error instanceof ApiResponseError) || error.status !== 0) throw error;
        const latest = (await getJobApplications(application.vacancy_id)).data.find(({ id }) => id === application.id);
        if (!latest || !worked(latest)) throw error;
      }
      if (!isMounted.current) return;
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      if (isMounted.current) onChanged();
    } catch (error) {
      if (!isMounted.current) return;
      // What is on screen is out of date: somebody else decided, or the answer was lost.
      if (error instanceof ApiResponseError) onChanged();
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(error, failed), variant: 'danger' });
    } finally {
      isBusy.current = false;
      if (isMounted.current) setIsUpdating(false);
    }
  }

  const moveTo = (status: JobApplicationStatus) => run(
    () => updateJobApplication(application.id, { status, expected_status: application.stage ?? application.status }),
    (latest) => applicantStage(latest) === status,
    t('owner.updateError'),
  );

  const ask = (title: string, message: string, confirmLabel: string, onConfirm: () => Promise<void>, variant: 'danger' | 'primary' = 'danger') =>
    confirm({ title, message, confirmLabel, cancelLabel: t('common:buttons.cancel'), variant, onConfirm });

  const stepLabel: Record<ApplicantStep, string> = {
    pending: t('applicants.step.pending'),
    screening: t('applicants.step.screening'),
    reviewed: t('applicants.step.reviewed'),
    shortlisted: t('applicants.step.shortlisted'),
    interview: t('owner.scheduleInterview'),
    offer: offer ? t('applicants.newOffer') : t('owner.sendOffer'),
    accept: t('applicants.accept'),
  };

  function take(step: ApplicantStep) {
    if (step === 'interview' || step === 'offer') onOpenAction(step);
    else if (step === 'accept') {
      ask(t('applicants.acceptTitle'), t('applicants.acceptMessage', { name }), t('applicants.accept'), () => moveTo('accepted'), 'primary');
    } else void moveTo(step);
  }

  const pendingInterview = openInterview(application);
  const pendingOffer = waitingOffer(application);
  const menu = isDecided(application) ? [] : [
    ...others.map((step) => ({ label: stepLabel[step], onPress: () => take(step) })),
    ...(pendingInterview && isPoster ? [{
      label: t('owner.cancelInterview'),
      destructive: true,
      onPress: () => ask(t('owner.cancelInterviewConfirmTitle'), t('owner.cancelInterviewConfirmMessage', { name }), t('owner.cancelInterview'), () => run(
        () => cancelJobInterview(pendingInterview.id),
        (latest) => latest.interview?.id === pendingInterview.id && latest.interview.status === 'cancelled',
        t('owner.cancelInterviewError'),
      )),
    }] : []),
    ...(pendingOffer && isPoster ? [{
      label: t('owner.withdrawOffer'),
      destructive: true,
      onPress: () => ask(t('owner.withdrawOfferConfirmTitle'), t('owner.withdrawOfferConfirmMessage', { name }), t('owner.withdrawOffer'), () => run(
        () => withdrawJobOffer(pendingOffer.id),
        (latest) => latest.offer?.id === pendingOffer.id && latest.offer.status === 'withdrawn',
        t('owner.withdrawOfferError'),
      )),
    }] : []),
    {
      label: t('owner.reject'),
      destructive: true,
      onPress: () => ask(t('owner.rejectConfirmTitle'), t('owner.rejectConfirmMessage', { name }), t('owner.reject'), () => moveTo('rejected')),
    },
  ];

  async function openCv() {
    setIsOpeningCv(true);
    try {
      await openApplicationCv(application.id, application.cv_filename, () => isMounted.current);
    } catch (error) {
      const reason = error instanceof Error ? error.message : '';
      if (!isMounted.current || reason === DOWNLOAD_CANCELLED) return;
      showToast({
        title: t('common:errors.alertTitle'),
        description: reason === SHARING_UNAVAILABLE ? t('applicants.cvNoApp') : describeApiError(error, t('applicants.cvError')),
        variant: 'danger',
      });
    } finally {
      if (isMounted.current) setIsOpeningCv(false);
    }
  }

  const appliedOn = t('owner.appliedOn', { date: jobDay(application.created_at) ?? '' });
  const canMessage = messagingOn && applicantId > 0;
  const startDate = jobDay(offer?.start_date);
  const offerFacts = offer ? [
    offerPayLabel(offer, t, job.salary_currency ?? tenant?.currency),
    startDate ? t('applicants.startsOn', { date: startDate }) : null,
  ].filter(Boolean).join(' · ') : '';
  const answerBy = pendingOffer ? jobDay(pendingOffer.expires_at) : null;

  return (
    <HeroCard className="rounded-panel p-0">
      <HeroCard.Body className="gap-3 p-4">
        <MemberLink
          memberId={applicantId}
          name={name}
          details={[appliedOn, applicationStatusLabel(stage, t)]}
          contentClassName="min-h-12 flex-row items-start gap-3"
          testID={`applicant-${application.id}`}
        >
          <Avatar uri={application.applicant?.avatar_url ?? null} name={name} size={42} decorative />
          <View className="min-w-0 flex-1 items-start gap-1">
            <Text className="text-base font-bold" style={{ color: theme.text }}>{name}</Text>
            <Text className="text-sm" style={{ color: theme.textSecondary }}>{appliedOn}</Text>
            <JobStatusChip status={stage} />
          </View>
        </MemberLink>

        {application.message?.trim() ? <ReadMoreText text={application.message.trim()} className="text-sm leading-5" selectable /> : null}

        {interview ? (
          <Happening title={applicationStatusLabel('interview', t)} status={interview.status} statusLabel={t(`owner.interviewStatus.${interview.status}`)}>
            <Text className="text-sm leading-5" style={{ color: theme.text }}>{interviewFacts(interview, t)}</Text>
            {interview.location_notes ? <Text selectable className="text-sm leading-5" style={{ color: theme.textSecondary }}>{interview.location_notes}</Text> : null}
          </Happening>
        ) : null}
        {offer ? (
          <Happening title={applicationStatusLabel('offer', t)} status={offer.status} statusLabel={t(`owner.offerStatus.${offer.status}`)}>
            {offerFacts ? <Text className="text-sm leading-5" style={{ color: theme.text }}>{offerFacts}</Text> : null}
            {answerBy ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('applicants.answerBy', { date: answerBy })}</Text> : null}
          </Happening>
        ) : null}

        <View className="flex-row flex-wrap gap-2">
          {application.has_cv ? (
            <CardButton label={t('applicants.openCv')} name={name} icon="document-text-outline" colour={primary} isDisabled={isOpeningCv} onPress={() => void openCv()} testID={`applicant-cv-${application.id}`} />
          ) : null}
          {canMessage ? (
            <CardButton
              label={t('applicants.message')}
              name={name}
              icon="chatbubble-outline"
              colour={primary}
              onPress={() => router.push({
                pathname: '/(modals)/thread',
                params: { recipientId: String(applicantId), name, context_type: 'job', context_id: String(application.vacancy_id) },
              } as unknown as Href)}
              testID={`applicant-message-${application.id}`}
            />
          ) : null}
          {next ? <CardButton label={stepLabel[next]} name={name} variant="primary" isDisabled={isUpdating} onPress={() => take(next)} testID={`applicant-next-${application.id}`} /> : null}
          {menu.length > 0 ? (
            <CardButton label={t('applicants.more')} name={name} icon="ellipsis-horizontal" colour={primary} isDisabled={isUpdating} onPress={() => setMenuOpen(true)} testID={`applicant-more-${application.id}`} />
          ) : null}
        </View>
        <ActionSheet visible={menuOpen} onClose={() => setMenuOpen(false)} title={name} actions={menu} />
      </HeroCard.Body>
    </HeroCard>
  );
}

/** Read out with the applicant's name: every card has the same words on its buttons. */
function CardButton({ label, name, icon, colour, variant = 'secondary', isDisabled, onPress, testID }: {
  label: string;
  name: string;
  icon?: React.ComponentProps<typeof Ionicons>['name'];
  colour?: string;
  variant?: 'primary' | 'secondary';
  isDisabled?: boolean;
  onPress: () => void;
  testID: string;
}) {
  return (
    <HeroButton
      className="h-auto"
      size="sm"
      variant={variant}
      isDisabled={isDisabled}
      onPress={onPress}
      accessibilityLabel={`${label}: ${name}`}
      style={{ minHeight: 48, maxWidth: '100%' }}
      testID={testID}
    >
      {icon ? <Ionicons name={icon} size={16} color={colour} /> : null}
      <HeroButton.Label>{label}</HeroButton.Label>
    </HeroButton>
  );
}

/** An interview or an offer: what it is, how it stands, and its details. */
function Happening({ title, status, statusLabel, children }: { title: string; status: string; statusLabel: string; children: React.ReactNode }) {
  const theme = useTheme();
  return (
    <View className="gap-1 rounded-panel-inner border p-3" style={{ borderColor: theme.border }}>
      <View className="flex-row flex-wrap items-center gap-2">
        <Text className="text-sm font-bold" style={{ color: theme.text }}>{title}</Text>
        <JobStatusChip status={status} label={statusLabel} />
      </View>
      {children}
    </View>
  );
}
