// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { router, useFocusEffect, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { EventSection } from '@/components/events/EventSection';
import Avatar from '@/components/ui/Avatar';
import { Button } from '@/components/ui/NativeButton';
import NativePressable from '@/components/ui/NativePressable';
import { getEventAttendees } from '@/lib/api/events';
import { useApi } from '@/lib/hooks/useApi';
import { useTheme } from '@/lib/hooks/useTheme';

const SHOWN_AT_FIRST = 8;

/**
 * Who said they are going. The server decides who may be listed and by which name; people
 * who hid themselves from the directory count, but are not here.
 */
export default function EventPeople({ eventId, goingCount, waitlistCount, refreshSignal }: {
  eventId: number;
  goingCount: number;
  waitlistCount: number;
  refreshSignal: number;
}) {
  const { t } = useTranslation(['events', 'members']);
  const theme = useTheme();
  const [showAll, setShowAll] = useState(false);
  const peopleApi = useApi(
    () => getEventAttendees(eventId, { perPage: 50, status: 'going' }),
    [eventId, goingCount, refreshSignal],
  );
  // Back from somebody's profile, where they may have blocked that person: ask again.
  const refreshRef = useRef(peopleApi.refresh);
  refreshRef.current = peopleApi.refresh;
  const visited = useRef(false);
  useFocusEffect(useCallback(() => {
    if (visited.current) refreshRef.current();
    visited.current = true;
  }, []));
  const people = peopleApi.data?.data ?? [];
  const shown = showAll ? people : people.slice(0, SHOWN_AT_FIRST);
  const more = goingCount - shown.length;

  return (
    <EventSection title={t('page.whosGoing')} icon="people-outline" testID="event-people">
      <Text className="text-sm" style={{ color: theme.textSecondary }}>
        {[t('goingCount', { count: goingCount }), waitlistCount > 0 ? t('detail.waitlistCount', { count: waitlistCount }) : null].filter(Boolean).join(' · ')}
      </Text>
      {shown.length > 0 ? (
        <View className="flex-row flex-wrap gap-y-2">
          {shown.map((person) => {
            const name = person.member.display_name || t('detail.communityMember');
            return (
              <NativePressable
                key={person.member.id}
                onPress={() => router.push({ pathname: '/(modals)/member-profile', params: { id: String(person.member.id) } } as unknown as Href)}
                accessibilityRole="button"
                accessibilityLabel={t('members:memberCard.accessibilityLabel', { name })}
                testID={`event-person-${person.member.id}`}
              >
                <View style={{ width: 76, minHeight: 64, paddingHorizontal: 2, gap: 4, alignItems: 'center' }}>
                  <View style={{ width: 48 }}><Avatar uri={person.member.avatar_url ?? undefined} name={name} size={40} /></View>
                  <Text className="text-xs" style={{ color: theme.text, textAlign: 'center' }} numberOfLines={2}>{name}</Text>
                </View>
              </NativePressable>
            );
          })}
        </View>
      ) : null}
      {shown.length > 0 && more > 0 ? (
        people.length > shown.length ? (
          <Button variant="secondary" size="sm" className="self-start" onPress={() => setShowAll(true)} testID="event-people-more">
            <Button.Label>{t('detail.moreAttendees', { count: more })}</Button.Label>
          </Button>
        ) : (
          <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('detail.moreAttendees', { count: more })}</Text>
        )
      ) : null}
    </EventSection>
  );
}
