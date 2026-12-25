// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';

import EventCheckinCredentialCard from '@/components/events/EventCheckinCredentialCard';
import EventReminders from '@/components/events/EventReminders';
import { EventLinkRow, EventSection } from '@/components/events/EventSection';
import { getEventTickets } from '@/lib/api/eventTickets';
import { useApi } from '@/lib/hooks/useApi';

/** What somebody with a confirmed place needs on the day: code, ticket and reminders. */
export default function EventYourPlace({ eventId }: { eventId: number }) {
  const { t } = useTranslation('events');
  const [codeOpen, setCodeOpen] = useState(false);
  const ticketsApi = useApi(() => getEventTickets(eventId), [eventId]);
  // Most events have no tickets, and a row leading to an empty page helps nobody.
  const tickets = ticketsApi.data;
  const hasTickets = Boolean(tickets && (tickets.own_entitlements.length > 0 || tickets.ticket_types.some((type) => type.status === 'active')));

  return (
    <EventSection title={t('page.yourPlace')} icon="person-circle-outline" testID="event-your-place">
      <View>
        <EventLinkRow
          icon="qr-code-outline"
          title={t('page.checkInCode')}
          detail={t('page.checkInCodeHint')}
          onPress={() => setCodeOpen((open) => !open)}
          expanded={codeOpen}
          trailingIcon={codeOpen ? 'chevron-up' : 'chevron-down'}
          testID="event-checkin-code-toggle"
        />
        {codeOpen ? <EventCheckinCredentialCard eventId={eventId} /> : null}
        {hasTickets ? (
          <EventLinkRow
            icon="ticket-outline"
            title={t('page.tickets')}
            detail={t('page.ticketsHint')}
            onPress={() => router.push({ pathname: '/(modals)/event-tickets', params: { id: String(eventId) } } as unknown as Href)}
            testID="event-tickets-row"
          />
        ) : null}
        <EventReminders eventId={eventId} />
      </View>
    </EventSection>
  );
}
