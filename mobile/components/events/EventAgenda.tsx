// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { EventAgendaEnterprisePanel } from '@/components/events/EventAgendaEnterprisePanel';
import { EventSection } from '@/components/events/EventSection';
import { Ionicons } from '@/components/ui/Icon';
import { Button } from '@/components/ui/NativeButton';
import { Chip } from '@/components/ui/StatusChip';
import { getEventAgenda, type EventAgenda as Agenda } from '@/lib/api/events';
import { isRefusalStatus } from '@/lib/api/refusal';
import { useApi } from '@/lib/hooks/useApi';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { formatEventWhen } from '@/lib/utils/eventDateTime';

type Session = Agenda['sessions'][number];

/** The programme, in the event's own clock. Nothing at all when there is none. */
export default function EventAgenda({ eventId, canManage, refreshSignal }: { eventId: number; canManage: boolean; refreshSignal: number }) {
  const { t } = useTranslation('events');
  const theme = useTheme();
  const primary = usePrimaryColor();
  const agendaApi = useApi(() => getEventAgenda(eventId), [eventId]);
  const agenda = agendaApi.data?.data ?? null;
  const [changed, setChanged] = useState<Record<number, Session>>({});

  const { refresh } = agendaApi;
  useEffect(() => { if (refreshSignal > 0) refresh(); }, [refresh, refreshSignal]);
  // A newly read programme replaces what a sign-up had changed here in the meantime.
  useEffect(() => { setChanged({}); }, [agenda]);

  if (!agenda && agendaApi.error && !isRefusalStatus(agendaApi.errorStatus)) {
    return (
      <EventSection title={t('agenda.title')} icon="list-outline">
        <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('agenda.loadError')}</Text>
        <Button variant="secondary" size="sm" className="self-start" onPress={refresh} accessibilityLabel={t('agenda.retry')}>
          <Ionicons name="refresh-outline" size={16} color={primary} />
          <Button.Label>{t('agenda.retry')}</Button.Label>
        </Button>
      </EventSection>
    );
  }
  if (!agenda || !Array.isArray(agenda.sessions) || agenda.sessions.length === 0) return null;

  const rows = agenda.sessions.map((session) => {
    const current = changed[session.id] ?? session;
    return {
      session: current,
      when: formatEventWhen({ start_at: current.start_at, end_at: current.end_at, timezone: agenda.timezone, all_day: false }),
    };
  });
  // The day is said once, and only when the programme covers more than one.
  const severalDays = new Set(rows.map((row) => row.when?.dates)).size > 1;

  return (
    <EventSection title={t('agenda.title')} icon="list-outline" testID="event-agenda">
      {rows.map(({ session, when }, index) => (
        <View key={session.id} className="gap-2">
          {severalDays && when?.dates !== rows[index - 1]?.when?.dates ? (
            <Text accessibilityRole="header" className="pt-1 text-sm font-semibold" style={{ color: theme.textSecondary }}>{when?.dates}</Text>
          ) : null}
          <View className="gap-1.5 py-2" style={{ borderTopWidth: 1, borderTopColor: theme.borderSubtle }}>
            {when?.times ? <Text className="text-sm font-semibold" style={{ color: theme.text }}>{when.times}</Text> : null}
            <Text className="text-base font-semibold" style={{ color: theme.text }}>{session.title}</Text>
            <View className="flex-row flex-wrap gap-2">
              {session.status === 'cancelled' ? (
                <Chip size="sm" variant="soft" color="danger"><Chip.Label>{t('agenda.status.cancelled')}</Chip.Label></Chip>
              ) : null}
              {session.type !== 'session' && session.type !== 'other' ? (
                <Chip size="sm" variant="soft" color="default"><Chip.Label>{t(`agenda.type.${session.type}`)}</Chip.Label></Chip>
              ) : null}
              {canManage ? (
                <Chip size="sm" variant="soft" color={session.visibility === 'staff' ? 'warning' : 'default'}>
                  <Chip.Label>{t(`agenda.visibility.${session.visibility}`)}</Chip.Label>
                </Chip>
              ) : null}
            </View>
            {session.description ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{session.description}</Text> : null}
            <Detail label={t('agenda.track')} value={session.track} />
            <Detail label={t('agenda.room')} value={session.room} />
            <Detail
              label={t('agenda.speakers')}
              value={session.speakers.map((speaker) => {
                const name = speaker.display_name ?? t('agenda.speakerFallback');
                return speaker.role ? t('agenda.speakerWithRole', { name, role: speaker.role }) : name;
              }).join(', ')}
            />
            <EventAgendaEnterprisePanel
              eventId={agenda.event_id}
              session={session}
              onSessionChange={(updated) => {
                if (updated) setChanged((current) => ({ ...current, [updated.id]: updated }));
                refresh();
              }}
            />
          </View>
        </View>
      ))}
    </EventSection>
  );
}

function Detail({ label, value }: { label: string; value: string | null }) {
  const { t } = useTranslation('events');
  const theme = useTheme();
  if (!value) return null;
  return <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('page.factValue', { label, value })}</Text>;
}
