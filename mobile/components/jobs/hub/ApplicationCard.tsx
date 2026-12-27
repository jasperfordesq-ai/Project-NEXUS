// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState, type ComponentProps } from 'react';
import { Text, View } from 'react-native';
import { Card as HeroCard } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import ApplicationHistory from '@/components/jobs/hub/ApplicationHistory';
import ApplicationInterview from '@/components/jobs/hub/ApplicationInterview';
import ApplicationOffer from '@/components/jobs/hub/ApplicationOffer';
import { dayOfInstant, type SendAnswer } from '@/components/jobs/hub/applicationAnswer';
import { openJob } from '@/components/jobs/hub/JobListView';
import { useHubAction } from '@/components/jobs/hub/useHubAction';
import { JobStatusChip } from '@/components/jobs/JobChips';
import { useAppToast } from '@/components/ui/AppToast';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import NativePressable from '@/components/ui/NativePressable';
import { useConfirm } from '@/components/ui/useConfirm';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import { getMyApplications, withdrawJobApplication, type JobApplication } from '@/lib/api/jobs';
import { useTheme } from '@/lib/hooks/useTheme';
import { applicationStatusLabel, isActiveApplication, jobState } from '@/lib/jobs/state';

const withdrawn = (application: JobApplication): JobApplication => ({
  ...application,
  status: 'withdrawn',
  interview: application.interview && ['proposed', 'accepted'].includes(application.interview.status)
    ? { ...application.interview, status: 'cancelled' } : application.interview,
  offer: application.offer?.status === 'pending' ? { ...application.offer, status: 'withdrawn' } : application.offer,
});

interface ApplicationCardProps {
  application: JobApplication;
  onChange: (change: (application: JobApplication) => JobApplication) => void;
  /** What is on screen may no longer be true: ask the server again. */
  onStale: () => void;
}

export default function ApplicationCard({ application, onChange, onStale }: ApplicationCardProps) {
  const { t } = useTranslation(['jobs', 'common']);
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const { busy, run } = useHubAction();
  const [problem, setProblem] = useState<string | null>(null);
  const [showsMessage, setShowsMessage] = useState(false);
  const [showsHistory, setShowsHistory] = useState(false);

  const { vacancy } = application;
  const title = vacancy?.title ?? t('detailTitle');
  const employer = vacancy?.organization?.name?.trim() || vacancy?.creator?.name?.trim() || null;
  const date = dayOfInstant(application.created_at);
  const state = vacancy ? jobState(vacancy) : 'live';
  // The person who got the job knows why it is filled.
  const jobNow = application.status === 'accepted' ? null
    : state === 'filled' ? t('detail.hasBeenFilled')
      : state === 'closed' || state === 'expired' ? t('detail.applicationsClosed') : null;
  const facts = [
    employer,
    application.status === 'withdrawn' ? t('detail.withdrew') : date ? t('applications.appliedOn', { date }) : null,
    jobNow,
  ].filter((fact): fact is string => Boolean(fact));

  const send: SendAnswer = (answer) => {
    setProblem(null);
    return run(
      answer.name,
      async () => {
        try {
          await answer.send();
        } catch (error) {
          const lost = error instanceof ApiResponseError && error.status === 0;
          // Keep the first error: it explains more than a second one from the check.
          if (!lost || !(await answer.arrived?.().catch(() => false))) throw error;
        }
      },
      () => {
        onChange(answer.change);
        showToast({ title: answer.done, variant: 'success' });
      },
      (error) => {
        setProblem(describeApiError(error, answer.failed ?? t('applications.actionFailed')));
        onStale();
      },
    );
  };

  const askToWithdraw = () => confirm({
    title: t('applications.withdrawConfirmTitle'),
    message: t('applications.withdrawConfirmMessage', { title }),
    confirmLabel: t('applications.withdraw'),
    cancelLabel: t('common:buttons.cancel'),
    variant: 'danger',
    confirmTestID: `application-confirm-withdraw-${application.id}`,
    onConfirm: () => send({
      name: 'withdraw',
      send: () => withdrawJobApplication(application.id),
      arrived: async () => (await getMyApplications({ status: 'withdrawn' })).data.some(({ id }) => id === application.id),
      change: withdrawn,
      done: t('applications.withdrawSuccess'),
      failed: t('applications.withdrawError'),
    }),
  });

  const shared = { application, title, busy, send, confirm };

  return (
    <>
      <HeroCard
        variant="default"
        // 🔴 p-0 is load-bearing: the Card has its own padding.
        className="mb-2 overflow-hidden rounded-panel p-0"
        style={{ borderWidth: 1, borderColor: theme.borderSubtle }}
        testID={`application-${application.id}`}
      >
        <NativePressable
          className="w-full"
          feedback="highlight"
          testID={`application-open-${application.id}`}
          accessibilityLabel={[title, applicationStatusLabel(application.status, t), ...facts].join('. ')}
          onPress={() => openJob(application.vacancy_id)}
        >
          <View className="gap-1 p-3">
            <View className="flex-row flex-wrap items-start justify-between gap-2">
              <Text className="min-w-0 shrink text-base font-bold leading-6" style={{ color: theme.text }} numberOfLines={2} android_hyphenationFrequency="normal">
                {title}
              </Text>
              <JobStatusChip status={application.status} />
            </View>
            {facts.map((fact) => <Text key={fact} className="text-sm leading-5" style={{ color: theme.textSecondary }}>{fact}</Text>)}
          </View>
        </NativePressable>

        <View className="gap-3 px-3 pb-3">
          {application.interview ? <ApplicationInterview {...shared} interview={application.interview} /> : null}
          {application.offer ? <ApplicationOffer {...shared} offer={application.offer} /> : null}
          {problem ? (
            <Text accessibilityRole="alert" accessibilityLiveRegion="polite" className="text-sm leading-5" style={{ color: theme.error }}>{problem}</Text>
          ) : null}

          <View className="flex-row flex-wrap gap-2">
            {application.message ? (
              <Disclosure
                testID={`application-message-${application.id}`}
                label={showsMessage ? t('applications.hideMessage') : t('applications.showMessage')}
                title={title}
                isOpen={showsMessage}
                onPress={() => setShowsMessage((open) => !open)}
              />
            ) : null}
            <Disclosure
              testID={`application-history-${application.id}`}
              label={t('applications.history')}
              title={title}
              isOpen={showsHistory}
              onPress={() => setShowsHistory((open) => !open)}
            />
            {isActiveApplication(application.status) ? (
              <HeroButton
                size="sm"
                variant="danger-soft"
                testID={`application-withdraw-${application.id}`}
                accessibilityLabel={`${t('applications.withdraw')}: ${title}`}
                isDisabled={busy !== null}
                accessibilityState={{ busy: busy === 'withdraw', disabled: busy !== null }}
                onPress={askToWithdraw}
                style={{ minHeight: 48 }}
              >
                <HeroButton.Label>{t('applications.withdraw')}</HeroButton.Label>
              </HeroButton>
            ) : null}
          </View>
          {showsMessage && application.message ? (
            <Text selectable className="text-sm leading-5" style={{ color: theme.text }}>{application.message}</Text>
          ) : null}
          {showsHistory ? <ApplicationHistory application={application} /> : null}
        </View>
      </HeroCard>
      {confirmDialog}
    </>
  );
}

function Disclosure({ label, title, isOpen, onPress, testID }: {
  label: string; title: string; isOpen: boolean; onPress: () => void; testID: string;
}) {
  const theme = useTheme();
  const icon: ComponentProps<typeof Ionicons>['name'] = isOpen ? 'chevron-up-outline' : 'chevron-down-outline';
  return (
    <HeroButton
      size="sm"
      variant="ghost"
      testID={testID}
      accessibilityLabel={`${label}: ${title}`}
      accessibilityState={{ expanded: isOpen }}
      onPress={onPress}
      style={{ minHeight: 48 }}
    >
      <HeroButton.Label>{label}</HeroButton.Label>
      <Ionicons name={icon} size={15} color={theme.textSecondary} />
    </HeroButton>
  );
}
