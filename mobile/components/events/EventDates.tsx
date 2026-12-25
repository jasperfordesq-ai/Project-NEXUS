// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { Text } from 'react-native';
import { router, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { EventLinkRow, EventSection } from '@/components/events/EventSection';
import { Ionicons } from '@/components/ui/Icon';
import { Button } from '@/components/ui/NativeButton';
import { getEventSeries, type CanonicalEvent } from '@/lib/api/events';
import { useApi } from '@/lib/hooks/useApi';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { formatEventWhen } from '@/lib/utils/eventDateTime';

const SHOWN_AT_FIRST = 5;

function openEvent(id: number) {
  router.push({ pathname: '/(modals)/event-detail', params: { id: String(id) } } as unknown as Href);
}

function isToCome(startAt: string | null): boolean {
  const start = startAt ? Date.parse(startAt) : Number.NaN;
  return !Number.isNaN(start) && start > Date.now();
}

/**
 * The dates of a repeating event. On the page of the series itself nobody can sign up, so
 * there this is what the member came for; on one date's page it is the way to the others.
 */
export function EventDates({ event }: { event: CanonicalEvent }) {
  const { t } = useTranslation('events');
  const theme = useTheme();
  const primary = usePrimaryColor();
  const [showAll, setShowAll] = useState(false);
  const recurrence = event.series.recurrence;
  if (!recurrence) return null;

  const isSeriesPage = recurrence.is_template;
  const dates = recurrence.occurrences.filter((date) => date.id !== event.id && isToCome(date.start_at));
  if (dates.length === 0 && !isSeriesPage) return null;
  const shown = showAll ? dates : dates.slice(0, SHOWN_AT_FIRST);

  return (
    <EventSection
      title={t(isSeriesPage ? 'page.chooseDate' : 'page.otherDates')}
      icon="repeat-outline"
      testID="event-dates"
    >
      {isSeriesPage ? (
        <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
          {t(dates.length > 0 ? 'page.chooseDateHint' : 'page.noDates')}
        </Text>
      ) : null}
      {shown.map((date) => {
        const when = formatEventWhen({ start_at: date.start_at, end_at: null, timezone: event.schedule.timezone, all_day: event.schedule.all_day });
        return (
          <EventLinkRow
            key={date.id}
            icon="calendar-outline"
            title={when?.dates ?? '-'}
            detail={when?.times}
            onPress={() => openEvent(date.id)}
            testID={`event-date-${date.id}`}
          />
        );
      })}
      {dates.length > shown.length ? (
        <Button variant="secondary" size="sm" className="self-start" onPress={() => setShowAll(true)} testID="event-dates-all">
          <Ionicons name="chevron-down" size={16} color={primary} />
          <Button.Label>{t('page.showAllDates')}</Button.Label>
        </Button>
      ) : null}
    </EventSection>
  );
}

/** The next few other events the organiser put in the same named series. */
export function EventNamedSeries({ event }: { event: CanonicalEvent }) {
  const { t } = useTranslation('events');
  const theme = useTheme();
  const series = event.series.named;
  const seriesId = series?.id ?? 0;
  const seriesApi = useApi(() => getEventSeries(seriesId), [seriesId], { enabled: seriesId > 0 });
  if (!series?.title) return null;

  const others = (seriesApi.data?.data.occurrences ?? [])
    .filter((item) => item.id !== event.id && item.status !== 'cancelled' && isToCome(item.start_at))
    .slice(0, SHOWN_AT_FIRST);

  return (
    <EventSection title={t('page.partOf', { title: series.title })} icon="albums-outline" testID="event-named-series">
      {series.description ? (
        <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{series.description}</Text>
      ) : null}
      {others.map((item) => {
        const when = formatEventWhen({ start_at: item.start_at, end_at: null, timezone: event.schedule.timezone, all_day: false });
        return (
          <EventLinkRow
            key={item.id}
            icon="calendar-outline"
            title={item.title ?? series.title ?? ''}
            detail={[when?.dates, when?.times].filter(Boolean).join(', ')}
            onPress={() => openEvent(item.id)}
          />
        );
      })}
    </EventSection>
  );
}
