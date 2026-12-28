// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import type { SendAnswer } from '@/components/jobs/hub/applicationAnswer';
import { AnswerButtons, ApplicationPart, PartText } from '@/components/jobs/hub/ApplicationParts';
import InterviewCalendarSheet from '@/components/jobs/hub/InterviewCalendarSheet';
import LinkedText from '@/components/messages/LinkedText';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import type { useConfirm } from '@/components/ui/useConfirm';
import { useOpenExternalUrl } from '@/components/ui/useOpenExternalUrl';
import { acceptInterview, declineInterview, getMyInterviews, type JobApplication, type JobInterview } from '@/lib/api/jobs';
import { useTheme } from '@/lib/hooks/useTheme';
import { interviewFacts, interviewHasPassed } from '@/lib/jobs/dates';
import { isActiveApplication } from '@/lib/jobs/state';
import { useReadableAccent } from '@/lib/theme/accentForeground';

interface ApplicationInterviewProps {
  application: JobApplication;
  interview: JobInterview;
  title: string;
  busy: string | null;
  send: SendAnswer;
  confirm: ReturnType<typeof useConfirm>['confirm'];
}

/** When, where and how, shown before the answer is asked for and kept after it. */
export default function ApplicationInterview({ application, interview, title, busy, send, confirm }: ApplicationInterviewProps) {
  const { t } = useTranslation(['jobs', 'events', 'common']);
  const theme = useTheme();
  const accent = useReadableAccent();
  const openExternal = useOpenExternalUrl();
  const [showsCalendar, setShowsCalendar] = useState(false);

  // Taking the job cancels its interviews, the winner's too. That is not news to them.
  if (application.status === 'accepted' && interview.status === 'cancelled') return null;

  const hasPassed = interviewHasPassed(interview);
  // A cancelled or declined interview has nowhere to go to.
  const isOn = interview.status !== 'cancelled' && interview.status !== 'declined';
  const waits = interview.status === 'proposed' && isActiveApplication(application.status);
  const answer = (status: 'accepted' | 'declined') => send({
    name: `interview-${status}`,
    send: () => (status === 'accepted' ? acceptInterview(interview.id) : declineInterview(interview.id)),
    arrived: async () => (await getMyInterviews()).some((current) => current.id === interview.id && current.status === status),
    change: (current) => ({ ...current, interview: { ...interview, status } }),
    done: t(status === 'accepted' ? 'applications.done.acceptInterview' : 'applications.done.declineInterview'),
  });

  return (
    <ApplicationPart
      testID={`application-interview-${application.id}`}
      heading={t('applications.status.interview')}
      status={interview.status}
      label={waits ? t(hasPassed ? 'applications.notAnswered' : 'applications.yourAnswer') : t(`owner.interviewStatus.${interview.status}`)}
    >
      <PartText strong>{interviewFacts(interview, t)}</PartText>
      {isOn && interview.location_notes?.trim() ? (
        <View>
          <Text className="text-xs font-semibold" style={{ color: theme.textSecondary }}>{t('owner.interviewLocationNotes')}</Text>
          <LinkedText text={interview.location_notes.trim()} textColor={theme.text} linkColor={accent} onOpenLink={(url) => void openExternal(url)} />
        </View>
      ) : null}
      {waits && hasPassed ? <PartText>{t('applications.interviewPassed')}</PartText> : null}
      {waits && !hasPassed ? (
        <AnswerButtons
          testID={`application-interview-${application.id}`}
          accept={t('applications.accept_interview')}
          decline={t('applications.decline_interview')}
          title={`${t('applications.status.interview')}, ${title}`}
          busy={busy}
          onAccept={() => void answer('accepted')}
          onDecline={() => confirm({
            title: t('applications.declineInterviewTitle'),
            message: t('applications.declineInterviewMessage', { title }),
            confirmLabel: t('applications.decline_interview'),
            cancelLabel: t('common:buttons.cancel'),
            variant: 'danger',
            confirmTestID: `application-confirm-decline-interview-${application.id}`,
            onConfirm: () => answer('declined'),
          })}
        />
      ) : null}
      {interview.status === 'accepted' && !hasPassed ? (
        <View className="flex-row">
          <HeroButton
            size="sm"
            variant="secondary"
            testID={`application-calendar-${application.id}`}
            accessibilityLabel={`${t('events:page.addToCalendar')}: ${title}`}
            onPress={() => setShowsCalendar(true)}
            style={{ minHeight: 48 }}
          >
            <Ionicons name="calendar-outline" size={15} color={theme.textMuted} />
            <HeroButton.Label>{t('events:page.addToCalendar')}</HeroButton.Label>
          </HeroButton>
          <InterviewCalendarSheet interviewId={interview.id} visible={showsCalendar} onClose={() => setShowsCalendar(false)} />
        </View>
      ) : null}
    </ApplicationPart>
  );
}
