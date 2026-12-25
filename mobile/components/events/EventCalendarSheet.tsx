// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useTranslation } from 'react-i18next';

import ActionSheet from '@/components/ui/ActionSheet';
import { useAppToast } from '@/components/ui/AppToast';
import { useOpenExternalUrl } from '@/components/ui/useOpenExternalUrl';
import { downloadEventCalendarFile, getEventCalendarLinks } from '@/lib/api/events';
import { describeApiError } from '@/lib/api/describeApiError';

/**
 * The same three ways as the website: Google, Outlook, or the event as a file for whatever
 * other calendar the phone has. The app has no calendar permission, and this needs none.
 */
export default function EventCalendarSheet({ eventId, visible, onClose }: { eventId: number; visible: boolean; onClose: () => void }) {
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

  const openLink = (which: 'google_url' | 'outlook_url') => attempt(async () => openExternal((await getEventCalendarLinks(eventId))[which]));

  return (
    <ActionSheet
      visible={visible}
      onClose={onClose}
      title={t('page.addToCalendar')}
      actions={[
        { label: t('page.calendarGoogle'), icon: 'logo-google', onPress: () => void openLink('google_url') },
        { label: 'Outlook', icon: 'mail-outline', onPress: () => void openLink('outlook_url') },
        { label: t('page.calendarFile'), icon: 'calendar-outline', onPress: () => void attempt(() => downloadEventCalendarFile(eventId)) },
      ]}
    />
  );
}
