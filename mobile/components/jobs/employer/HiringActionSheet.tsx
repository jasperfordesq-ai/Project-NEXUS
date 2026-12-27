// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import { useTranslation } from 'react-i18next';

import EventDateTimeField from '@/components/events/EventDateTimeField';
import { applicantName } from '@/components/jobs/employer/ApplicantCard';
import { useAppToast } from '@/components/ui/AppToast';
import BottomSheet from '@/components/ui/BottomSheet';
import ChoiceChips, { toOptions } from '@/components/ui/ChoiceChips';
import Input from '@/components/ui/Input';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import TextArea from '@/components/ui/TextArea';
import { useConfirm } from '@/components/ui/useConfirm';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  createJobOffer,
  getJobApplications,
  proposeJobInterview,
  type CreateJobOfferPayload,
  type JobOwnerApplication,
  type JobVacancy,
  type ProposeJobInterviewPayload,
} from '@/lib/api/jobs';
import { parseServerInstant } from '@/lib/feed/feedCard';
import * as Haptics from '@/lib/haptics';
import { useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { completeJobHiringActionOperation, reserveJobHiringActionOperation } from '@/lib/jobHiringActionOperation';
import { timeCreditsLabel } from '@/lib/jobs/pay';
import { responsiveActionStyle } from '@/lib/layout/responsiveActions';
import { dayFromToday } from '@/lib/polls/pollForm';
import { nextWholeHourInput } from '@/lib/utils/dateTimeInput';
import { parseDecimalInput } from '@/lib/utils/decimal';

export type HiringAction = { kind: 'interview' | 'offer'; application: JobOwnerApplication };

const INTERVIEW_TYPES = ['video', 'phone', 'in_person'] as const;
const INTERVIEW_DURATIONS = ['30', '45', '60', '90'] as const;
const PAY_TYPES = ['hourly', 'monthly', 'annual'] as const;

/** Did the interview or offer arrive, although its answer did not? */
function hasArrived(latest: JobOwnerApplication, interview: ProposeJobInterviewPayload | null, offer: CreateJobOfferPayload | null): boolean {
  if (interview) {
    const start = parseServerInstant(latest.interview?.scheduled_at);
    return start !== null
      && Math.abs(start.getTime() - new Date(interview.scheduled_at).getTime()) < 60_000
      && latest.interview?.interview_type === interview.interview_type
      && latest.interview.duration_mins === interview.duration_mins;
  }
  return latest.offer?.status === 'pending' && (latest.offer.message ?? '').trim() === offer?.message;
}

/** Writes an interview invitation or an offer for one applicant. */
export default function HiringActionSheet({ action, job, onClose, onSent, onOutOfDate }: {
  action: HiringAction;
  job: JobVacancy;
  onClose: () => void;
  onSent: () => void;
  /** The server said no: what the page behind shows may have changed. */
  onOutOfDate: () => void;
}) {
  const { t } = useTranslation(['jobs', 'common']);
  const theme = useTheme();
  const { tenant } = useTenant();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const { width, fontScale } = useWindowDimensions();
  const isMounted = useRef(true);
  const isBusy = useRef(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [showProblems, setShowProblems] = useState(false);
  const [form, setForm] = useState(() => ({
    // What the clock on the employer's wall says: `YYYY-MM-DDTHH:mm`.
    // Tomorrow morning: the hour somebody happens to be writing at is no time for an interview.
    when: `${nextWholeHourInput(1).slice(0, 10)}T10:00`,
    type: 'video' as (typeof INTERVIEW_TYPES)[number],
    minutes: '60' as (typeof INTERVIEW_DURATIONS)[number],
    joining: '',
    message: '',
    pay: '',
    currency: (job.salary_currency?.trim() || tenant?.currency || '').toUpperCase(),
    payType: job.salary_type ?? ('annual' as const),
    startDate: '',
  }));
  const change = (part: Partial<typeof form>) => {
    setForm((current) => ({ ...current, ...part }));
    setIsDirty(true);
  };

  useEffect(() => {
    isMounted.current = true;
    return () => { isMounted.current = false; };
  }, []);

  const { application } = action;
  const isInterview = action.kind === 'interview';
  const name = applicantName(application, t);
  const amount = job.type === 'paid' && form.pay.trim() ? parseDecimalInput(form.pay) : null;
  const credits = job.type === 'timebank' ? timeCreditsLabel(job.time_credits, t) : null;

  function problems() {
    if (isInterview) return { when: new Date(`${form.when}:00`).getTime() > Date.now() ? undefined : t('owner.interviewFutureError') };
    return {
      message: form.message.trim() ? undefined : t('owner.offerMessageRequired'),
      pay: job.type === 'paid' && form.pay.trim() && !(amount !== null && amount > 0) ? t('owner.offerSalaryInvalid') : undefined,
      currency: amount !== null && !/^[A-Z]{3}$/.test(form.currency) ? t('owner.offerCurrencyInvalid') : undefined,
    };
  }
  const problem: { when?: string; message?: string; pay?: string; currency?: string } = showProblems ? problems() : {};

  function requestClose() {
    if (isSubmitting) return;
    if (!isDirty) return onClose();
    confirm({
      title: t('owner.discardActionTitle'),
      message: t('owner.discardActionMessage'),
      confirmLabel: t('owner.discardAction'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: onClose,
    });
  }

  async function submit() {
    if (isBusy.current) return;
    if (Object.values(problems()).some(Boolean)) {
      setShowProblems(true);
      return;
    }
    const interview: ProposeJobInterviewPayload | null = isInterview ? {
      scheduled_at: new Date(`${form.when}:00`).toISOString(),
      interview_type: form.type,
      duration_mins: Number(form.minutes),
      location_notes: form.joining.trim() || null,
    } : null;
    const offer: CreateJobOfferPayload | null = isInterview ? null : {
      salary_offered: amount,
      salary_currency: amount === null ? null : form.currency,
      salary_type: amount === null ? null : form.payType,
      start_date: form.startDate || null,
      message: form.message.trim(),
    };

    isBusy.current = true;
    setIsSubmitting(true);
    try {
      const operation = await reserveJobHiringActionOperation(JSON.stringify([action.kind, application.id, interview ?? offer]));
      try {
        if (interview) await proposeJobInterview(application.id, { ...interview, idempotency_key: operation.key });
        else await createJobOffer(application.id, { ...offer, idempotency_key: operation.key });
      } catch (error) {
        if (!(error instanceof ApiResponseError) || error.status !== 0) throw error;
        const latest = (await getJobApplications(application.vacancy_id)).data.find(({ id }) => id === application.id);
        if (!latest || !hasArrived(latest, interview, offer)) throw error;
      }
      await completeJobHiringActionOperation(operation);
      if (!isMounted.current) return;
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      if (!isMounted.current) return;
      showToast({ title: isInterview ? t('owner.interviewCreated') : t('owner.offerCreated'), variant: 'success' });
      onSent();
    } catch (error) {
      if (!isMounted.current) return;
      if (error instanceof ApiResponseError && error.status !== 0) onOutOfDate();
      showToast({
        title: t('common:errors.alertTitle'),
        description: describeApiError(error, isInterview ? t('owner.interviewCreateError') : t('owner.offerCreateError')),
        variant: 'danger',
      });
    } finally {
      isBusy.current = false;
      if (isMounted.current) setIsSubmitting(false);
    }
  }

  const footer = (
    <View className="flex-row flex-wrap gap-3">
      <HeroButton style={responsiveActionStyle(width, fontScale)} variant="secondary" isDisabled={isSubmitting} onPress={requestClose} testID="hiring-action-cancel">
        <HeroButton.Label>{t('common:buttons.cancel')}</HeroButton.Label>
      </HeroButton>
      <HeroButton style={responsiveActionStyle(width, fontScale)} variant="primary" isDisabled={isSubmitting} onPress={() => void submit()} testID="hiring-action-submit">
        <HeroButton.Label>{isSubmitting ? t('owner.sendingAction') : isInterview ? t('owner.sendInterview') : t('owner.sendOffer')}</HeroButton.Label>
      </HeroButton>
    </View>
  );

  return (
    <>
      <BottomSheet
        visible
        onClose={requestClose}
        dismissible={!isSubmitting}
        title={isInterview ? t('owner.scheduleInterviewFor', { name }) : t('owner.sendOfferTo', { name })}
        snapPoints={['72%', '94%']}
        scrollable
        footer={footer}
        testID="hiring-action-sheet"
      >
        <View className="gap-4 pt-4">
          {isInterview ? (
            <>
              <EventDateTimeField
                dateLabel={t('applicants.interviewDate')}
                timeLabel={t('applicants.interviewTime')}
                value={form.when}
                firstDay={dayFromToday(0)}
                disabled={isSubmitting}
                error={problem.when}
                onChange={(when) => change({ when })}
                testID="hiring-interview"
              />
              <ChoiceChips
                label={t('owner.interviewType')}
                options={toOptions(INTERVIEW_TYPES, (value) => t(`owner.interviewTypes.${value}`))}
                selected={form.type}
                onSelect={(type) => { if (type) change({ type }); }}
              />
              <ChoiceChips
                label={t('owner.interviewDuration')}
                options={toOptions(INTERVIEW_DURATIONS, (value) => t('owner.interviewMinutes', { count: Number(value) }))}
                selected={form.minutes}
                onSelect={(minutes) => { if (minutes) change({ minutes }); }}
              />
              <TextArea
                label={t('owner.interviewLocationNotes')}
                accessibilityLabel={t('owner.interviewLocationNotes')}
                placeholder={t('owner.interviewLocationPlaceholder')}
                value={form.joining}
                onChangeText={(joining) => change({ joining })}
                editable={!isSubmitting}
              />
            </>
          ) : (
            <>
              {credits ? <Text className="text-sm leading-5" style={{ color: theme.text }}>{t('applicants.offerCredits', { name, credits })}</Text> : null}
              <TextArea
                label={t('owner.offerMessage')}
                accessibilityLabel={t('owner.offerMessage')}
                placeholder={t('owner.offerMessagePlaceholder')}
                value={form.message}
                onChangeText={(message) => change({ message })}
                editable={!isSubmitting}
                error={problem.message}
              />
              {job.type === 'paid' ? (
                <Input
                  label={t('owner.offerSalary')}
                  accessibilityLabel={t('owner.offerSalary')}
                  placeholder={t('owner.offerSalaryPlaceholder')}
                  value={form.pay}
                  onChangeText={(pay) => change({ pay })}
                  keyboardType="decimal-pad"
                  editable={!isSubmitting}
                  error={problem.pay}
                />
              ) : null}
              {job.type === 'paid' && form.pay.trim() ? (
                <>
                  <Input
                    label={t('owner.offerCurrency')}
                    accessibilityLabel={t('owner.offerCurrency')}
                    value={form.currency}
                    onChangeText={(currency) => change({ currency: currency.toUpperCase() })}
                    maxLength={3}
                    autoCapitalize="characters"
                    autoCorrect={false}
                    editable={!isSubmitting}
                    error={problem.currency}
                  />
                  <ChoiceChips
                    label={t('owner.offerPayType')}
                    options={toOptions(PAY_TYPES, (value) => t(`create.salaryType.${value}`))}
                    selected={form.payType}
                    onSelect={(payType) => { if (payType) change({ payType }); }}
                  />
                </>
              ) : null}
              <EventDateTimeField
                dateOnly
                dateLabel={t('owner.offerStartDate')}
                value={form.startDate}
                startFrom={dayFromToday(1)}
                firstDay={dayFromToday(0)}
                disabled={isSubmitting}
                onChange={(startDate) => change({ startDate })}
                testID="hiring-offer-start"
              />
              {form.startDate ? (
                <HeroButton variant="ghost" isDisabled={isSubmitting} onPress={() => change({ startDate: '' })}>
                  <HeroButton.Label>{t('owner.clearStartDate')}</HeroButton.Label>
                </HeroButton>
              ) : null}
            </>
          )}
        </View>
      </BottomSheet>
      {confirmDialog}
    </>
  );
}
