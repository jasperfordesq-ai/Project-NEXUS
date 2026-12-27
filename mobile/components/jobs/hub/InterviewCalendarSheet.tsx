// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useTranslation } from 'react-i18next';

import ActionSheet from '@/components/ui/ActionSheet';
import { useAppToast } from '@/components/ui/AppToast';
import { useOpenExternalUrl } from '@/components/ui/useOpenExternalUrl';
import { describeApiError } from '@/lib/api/describeApiError';
import { getInterviewCalendarLinks } from '@/lib/api/jobs';
import { API_V2 } from '@/lib/constants';
import { downloadAuthenticatedFile } from '@/lib/volunteering/authenticatedFileDownload';

/** The same three ways as for an event: Google, Outlook, or a file for any other calendar. */
export default function InterviewCalendarSheet({ interviewId, visible, onClose }: { interviewId: number; visible: boolean; onClose: () => void }) {
  const { t } = useTranslation('events');
  const { show: showToast } = useAppToast();
  const openExternal = useOpenExternalUrl();

  async function attempt(work: () => Promise<unknown>) {
    try {
      await work();
    } catch (error) {
      showToast({ title: t('page.calendarFailed'), description: describeApiError(error, '') || undefined, variant: 'danger' });
    }
  }
  const openLink = (which: 'google' | 'outlook') => attempt(async () => openExternal((await getInterviewCalendarLinks(interviewId))[which]));

  return (
    <ActionSheet
      visible={visible}
      onClose={onClose}
      title={t('page.addToCalendar')}
      actions={[
        { label: t('page.calendarGoogle'), icon: 'logo-google', onPress: () => void openLink('google') },
        { label: 'Outlook', icon: 'mail-outline', onPress: () => void openLink('outlook') },
        {
          label: t('page.calendarFile'),
          icon: 'calendar-outline',
          onPress: () => void attempt(() => downloadAuthenticatedFile(`${API_V2}/jobs/interviews/${interviewId}/calendar`, `interview-${interviewId}.ics`)),
        },
      ]}
    />
  );
}
