// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';

import AccentIcon from '@/components/ui/AccentIcon';
import Avatar from '@/components/ui/Avatar';
import { Ionicons } from '@/components/ui/Icon';
import { Button } from '@/components/ui/NativeButton';
import { useOpenExternalUrl } from '@/components/ui/useOpenExternalUrl';
import EventCalendarSheet from '@/components/events/EventCalendarSheet';
import { EventLinkRow } from '@/components/events/EventSection';
import type { CanonicalEvent } from '@/lib/api/events';
import { eventAttendance } from '@/lib/events/eventState';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { formatEventWhen } from '@/lib/utils/eventDateTime';

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

const ACCESS_FEATURES = [
  'step_free_access', 'accessible_toilet', 'accessible_parking', 'hearing_loop', 'quiet_space', 'seating_available',
] as const;

/** The phone's own map app, on the exact spot when the organiser marked one. */
export function eventDirectionsUrl(location: Pick<CanonicalEvent['location'], 'latitude' | 'longitude' | 'label'>): string | null {
  const { latitude, longitude, label } = location;
  const place = latitude !== null && longitude !== null ? `${latitude},${longitude}` : label?.trim();
  if (!place) return null;
  return Platform.OS === 'ios'
    ? `https://maps.apple.com/?q=${encodeURIComponent(place)}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`;
}

/** When, where, how to join and who runs it: what a member needs before the description. */
export default function EventFacts({ event, places, isGoing, canAddToCalendar }: {
  event: CanonicalEvent;
  /** "9 going · 3 places left", already in words. */
  places: string;
  isGoing: boolean;
  canAddToCalendar: boolean;
}) {
  const { t } = useTranslation(['events', 'common', 'members']);
  const theme = useTheme();
  const openExternal = useOpenExternalUrl();
  const [calendarOpen, setCalendarOpen] = useState(false);
  const when = formatEventWhen(event.schedule);
  const isOnlineOnly = eventAttendance(event) === 'online';
  const isOff = event.schedule.operational_state === 'cancelled';
  const directions = isOnlineOnly || isOff ? null : eventDirectionsUrl(event.location);
  const organizer = event.organizer;
  const organisedBy = t('page.organisedBy', { name: organizer.display_name ?? t('common:unknown') });

  return (
    <View className="gap-1" testID="event-facts">
      <Fact icon="calendar-outline">
        <Text className="text-base font-semibold" style={{ color: theme.text }}>{when?.dates ?? '-'}</Text>
        {when && (when.times || event.schedule.all_day) ? (
          <Text className="text-base" style={{ color: theme.text }}>{when.times ?? t('allDay')}</Text>
        ) : null}
      </Fact>

      {event.location.label && !isOnlineOnly ? (
        <Fact icon="location-outline">
          <Text className="text-base" style={{ color: theme.text }}>{event.location.label}</Text>
        </Fact>
      ) : null}

      {event.online_access.mode !== 'in_person' ? (
        <OnlineFact event={event} isGoing={isGoing} onOpen={(url) => void openExternal(url)} />
      ) : null}

      {canAddToCalendar || directions ? (
        <View className="flex-row flex-wrap gap-2 py-1">
          {canAddToCalendar ? (
            <SmallAction label={t('page.addToCalendar')} icon="calendar-number-outline" onPress={() => setCalendarOpen(true)} testID="event-add-to-calendar" />
          ) : null}
          {directions ? (
            <SmallAction label={t('page.directions')} icon="navigate-outline" onPress={() => void openExternal(directions)} testID="event-directions" />
          ) : null}
        </View>
      ) : null}

      {places && !isOff ? (
        <Fact icon="people-outline">
          <Text className="text-base" style={{ color: theme.text }} accessibilityLiveRegion="polite" testID="event-places">{places}</Text>
        </Fact>
      ) : null}

      {isOnlineOnly ? null : <VenueAccess access={event.location.accessibility} />}

      {organizer.actions.view_profile ? (
        <EventLinkRow
          leading={<OrganiserPicture organizer={organizer} />}
          title={organisedBy}
          accessibilityLabel={`${organisedBy}. ${t('members:memberCard.accessibilityLabel', { name: organizer.display_name ?? t('common:unknown') })}`}
          onPress={() => router.push({ pathname: '/(modals)/member-profile', params: { id: String(organizer.id) } } as unknown as Href)}
          testID="event-organiser"
        />
      ) : (
        <View className="flex-row items-center gap-3 py-1" style={{ minHeight: 48 }}>
          <OrganiserPicture organizer={organizer} />
          <Text className="min-w-0 flex-1 text-base" style={{ color: theme.text }}>{organisedBy}</Text>
        </View>
      )}

      {canAddToCalendar ? <EventCalendarSheet eventId={event.id} visible={calendarOpen} onClose={() => setCalendarOpen(false)} /> : null}
    </View>
  );
}

function OrganiserPicture({ organizer }: { organizer: CanonicalEvent['organizer'] }) {
  return <Avatar uri={organizer.avatar_url ?? undefined} name={organizer.display_name ?? '?'} size={28} />;
}

function OnlineFact({ event, isGoing, onOpen }: { event: CanonicalEvent; isGoing: boolean; onOpen: (url: string) => void }) {
  const { t } = useTranslation('events');
  const theme = useTheme();
  const { reveal_state: state, join_url: join, video_url: video, reveal_at: revealAt } = event.online_access;
  const link = state === 'available' ? join ?? video : null;
  const second = link && join && video && join !== video ? video : null;
  const reveal = revealAt
    ? formatEventWhen({ start_at: revealAt, end_at: null, timezone: event.schedule.timezone, all_day: false })
    : null;

  let note: string | null = null;
  if (!link) {
    if (state === 'expired') note = t('page.linkExpired');
    else if (state === 'scheduled' && reveal) note = t('page.linkScheduled', { time: [reveal.dates, reveal.times].filter(Boolean).join(', ') });
    else if (state === 'not_configured') note = t('page.linkMissing');
    else if (state === 'restricted' && !isGoing) note = t('page.linkForGoing');
  }

  return (
    <Fact icon="videocam-outline">
      <Text className="text-base" style={{ color: theme.text }}>{t('onlineEvent')}</Text>
      {note ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{note}</Text> : null}
      {link ? (
        <Button className="mt-2 self-start" onPress={() => onOpen(link)} testID="event-join-online">
          <AccentIcon name="videocam-outline" size={18} />
          <Button.Label>{t('detail.joinOnline')}</Button.Label>
        </Button>
      ) : null}
      {second ? <SmallAction className="mt-2 self-start" label={t('page.videoLink')} icon="open-outline" onPress={() => onOpen(second)} /> : null}
    </Fact>
  );
}

/** Only what the organiser stated: an unknown is left out, not shown as a "no". */
function VenueAccess({ access }: { access: CanonicalEvent['location']['accessibility'] }) {
  const { t } = useTranslation('events');
  const theme = useTheme();
  if (!access.provided) return null;
  const lines = [
    ...ACCESS_FEATURES.filter((feature) => access[feature] !== null).map((feature) => t('page.factValue', {
      label: t(`create.venueAccessibilityFeatures.${feature}`),
      value: t(`create.venueAccessibilityStatus.${access[feature] ? 'yes' : 'no'}`),
    })),
    ...([
      ['create.venueAccessibilityParkingDetails', access.parking_details],
      ['create.venueAccessibilityTransitDetails', access.transit_details],
      ['create.venueAccessibilityAssistanceContact', access.assistance_contact],
      ['create.venueAccessibilityNotes', access.notes],
    ] as const).filter(([, value]) => value?.trim()).map(([key, value]) => t('page.factValue', { label: t(key), value })),
  ];
  if (lines.length === 0) return null;
  return (
    <Fact icon="accessibility-outline">
      <Text className="text-base" style={{ color: theme.text }}>{t('page.access')}</Text>
      {lines.map((line) => <Text key={line} className="text-sm leading-6" style={{ color: theme.textSecondary }}>{line}</Text>)}
    </Fact>
  );
}

function Fact({ icon, children }: { icon: IoniconName; children: React.ReactNode }) {
  const primary = usePrimaryColor();
  return (
    <View className="flex-row gap-3 py-1.5">
      <View style={{ width: 28, alignItems: 'center', paddingTop: 2 }}>
        <Ionicons name={icon} size={20} color={primary} />
      </View>
      <View className="min-w-0 flex-1">{children}</View>
    </View>
  );
}

function SmallAction({ label, icon, onPress, className, testID }: { label: string; icon: IoniconName; onPress: () => void; className?: string; testID?: string }) {
  const primary = usePrimaryColor();
  return (
    <Button size="sm" variant="secondary" className={className} onPress={onPress} testID={testID}>
      <Ionicons name={icon} size={16} color={primary} />
      <Button.Label>{label}</Button.Label>
    </Button>
  );
}
