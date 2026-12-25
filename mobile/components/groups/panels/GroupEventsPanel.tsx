// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { Card as HeroCard } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { EmptyCard, GroupList, StatusChip } from '@/components/groups/panels/shared';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import NativePressable from '@/components/ui/NativePressable';
import type { Event, EventsResponse } from '@/lib/api/events';
import type { PaginatedApiState } from '@/lib/hooks/usePaginatedApi';
import { useReadableColour } from '@/lib/theme/accentForeground';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { withAlpha } from '@/lib/utils/color';
import { formatEventSchedule } from '@/lib/utils/eventDateTime';
import { toPlainText } from '@/lib/utils/plainText';

export function GroupEventsPanel({ groupId, list, canCreate }: {
  groupId: number;
  list: PaginatedApiState<Event, EventsResponse>;
  canCreate: boolean;
}) {
  const { t } = useTranslation(['groups', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();

  return (
    <View className="gap-3">
      <View className="gap-3">
        <View className="gap-1">
          <Text accessibilityRole="header" className="text-lg font-bold" style={{ color: theme.text }}>
            {t('detail.eventsHeading')}
          </Text>
          <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
            {t('detail.eventsSubtitle')}
          </Text>
        </View>
        {canCreate ? (
          <HeroButton
            variant="secondary"
            onPress={() => router.push({ pathname: '/(modals)/new-event', params: { group_id: String(groupId) } } as never)}
          >
            <Ionicons name="add-outline" size={16} color={primary} />
            <HeroButton.Label>{t('detail.createEvent')}</HeroButton.Label>
          </HeroButton>
        ) : null}
      </View>

      <GroupList
        list={list}
        empty={<EmptyCard icon="calendar-outline" message={t('detail.emptyEvents')} />}
        refusedMessage={t('common:errors.notAvailableTitle')}
        testID="group-events"
      >
        {(event) => <EventRow key={event.id} event={event} />}
      </GroupList>
    </View>
  );
}

function EventRow({ event }: { event: Event }) {
  const { t } = useTranslation('groups');
  const primary = usePrimaryColor();
  const readable = useReadableColour();
  const theme = useTheme();

  // The event's own zone, like the Events tab and detail (audit 2026-09-07, C/F-16):
  // this panel formatted in the device zone and showed "00:00" for all-day events.
  const schedule = formatEventSchedule({
    start_at: event.start_date,
    end_at: event.end_date ?? null,
    timezone: event.timezone ?? 'UTC',
    all_day: Boolean(event.all_day),
  });
  const date = schedule.dateLabel ?? t('detail.eventDateFallback');
  const time = schedule.allDay ? null : schedule.timeLabel;
  const place = event.is_online ? t('detail.eventOnline') : event.location;
  const attending = t('detail.eventAttending', { count: event.attendees_count ?? event.rsvp_counts?.going ?? 0 });
  const description = toPlainText(event.description).replace(/\s+/g, ' ');

  return (
    <NativePressable
      testID={`group-event-${event.id}`}
      feedback="highlight"
      // The card is one button, so a screen reader reads this label and nothing inside it.
      accessibilityLabel={[event.title, date, time, place, attending, description].filter(Boolean).join('. ')}
      onPress={() => router.push({ pathname: '/(modals)/event-detail', params: { id: String(event.id) } } as never)}
    >
      <HeroCard className="w-full rounded-panel p-0" style={{ borderWidth: 1, borderColor: theme.borderSubtle }}>
        <HeroCard.Body className="flex-row items-start gap-3 p-3">
          <View
            className="min-w-14 items-center rounded-panel-inner px-2 py-2"
            style={{ backgroundColor: withAlpha(primary, 0.12) }}
          >
            {schedule.dayLabel ? (
              <>
                <Text className="text-xs font-semibold uppercase" style={{ color: readable(primary) }}>{schedule.monthLabel}</Text>
                <Text className="text-xl font-bold" style={{ color: theme.text }}>{schedule.dayLabel}</Text>
              </>
            ) : (
              <Ionicons name="calendar-outline" size={22} color={primary} />
            )}
          </View>
          <View className="min-w-0 flex-1 gap-2">
            <View className="flex-row items-start gap-2">
              <Text className="min-w-0 flex-1 text-base font-semibold" style={{ color: theme.text }}>
                {event.title}
              </Text>
              <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
            </View>
            {description ? (
              <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={2}>
                {description}
              </Text>
            ) : null}
            <View className="flex-row flex-wrap gap-2">
              {time ? <StatusChip icon="time-outline" label={time} color={primary} /> : null}
              {place ? <StatusChip icon={event.is_online ? 'videocam-outline' : 'location-outline'} label={place} color={primary} /> : null}
              <StatusChip icon="people-outline" label={attending} color={theme.textMuted} />
            </View>
          </View>
        </HeroCard.Body>
      </HeroCard>
    </NativePressable>
  );
}
