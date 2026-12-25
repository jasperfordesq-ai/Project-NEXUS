// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { memo } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Card as HeroCard } from 'heroui-native';

import Avatar from '@/components/ui/Avatar';
import CategoryLabel from '@/components/ui/CategoryLabel';
import { Ionicons } from '@/components/ui/Icon';
import ItemCover from '@/components/ui/ItemCover';
import NativePressable from '@/components/ui/NativePressable';
import RemoteImage from '@/components/ui/RemoteImage';
import { Chip } from '@/components/ui/StatusChip';
import type { CanonicalEvent } from '@/lib/api/events';
import { STANDING_CHIP, eventAttendance, eventIsOpen, eventRepeatsKey, eventStanding, eventStateChip } from '@/lib/events/eventState';
import { useTheme } from '@/lib/hooks/useTheme';
import { bandColours, colourForSeed, coverSeed } from '@/lib/theme/itemColours';
import { useCategoryListColours, useColourScheme, useItemPalette } from '@/lib/theme/useItemColours';
import { formatDecimal } from '@/lib/utils/decimal';
import { formatEventSchedule, formatEventWhen } from '@/lib/utils/eventDateTime';
import { labelWithImageDescription } from '@/lib/utils/imageDescription';
import { toPlainText } from '@/lib/utils/plainText';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';

const PHOTO = { width: 72, height: 56 } as const;

function EventCardRow({ event }: { event: CanonicalEvent }) {
  const { t } = useTranslation(['events', 'members']);
  const theme = useTheme();
  const palette = useItemPalette();
  const scheme = useColourScheme();
  const categoryColour = useCategoryListColours('event');

  const tile = formatEventSchedule(event.schedule);
  const when = formatEventWhen(event.schedule);
  const whenShort = when?.short ?? (event.schedule.all_day ? t('allDay') : null);
  // Its category's colour from the community's own list, else the event's seed colour, as on
  // the website. 🔴 `category.colour` is a stored NAME ('blue'), not a colour to draw with.
  const colour = categoryColour(event.category?.id) ?? colourForSeed(coverSeed.event(event.id, event.category?.id), palette);
  const band = bandColours(colour, scheme);
  const photo = resolveImageUrl(event.primary_image?.url);

  const standing = eventStanding(event);
  const standingChip = standing ? STANDING_CHIP[standing] : null;
  const stateChip = eventStateChip(event);
  const { is_full: isFull, remaining } = event.relationship.capacity;
  const open = eventIsOpen(event);
  // Whether there is room matters to somebody who has no place yet.
  const showsRoom = open && event.schedule.state === 'upcoming' && (standing === null || standing === 'interested');
  const full = showsRoom && isFull;

  const online = eventAttendance(event);
  const place = online === 'online' ? t('online')
    : [event.location.label?.trim() || null, online === 'hybrid' ? t('alsoOnline') : null].filter(Boolean).join(' · ') || null;
  const distance = typeof event.distance_km !== 'number' ? null
    : event.distance_km < 1 ? t('members:nearby.underOneKm')
      : t('members:nearby.kmAway', { distance: formatDecimal(Math.round(event.distance_km)) });

  const repeatsKey = eventRepeatsKey(event);
  const dates = event.series.recurrence?.occurrence_count ?? 0;
  const repeats = repeatsKey
    ? [t(repeatsKey), dates > 1 ? t('repeats.dates', { count: dates }) : null].filter(Boolean).join(' · ')
    : event.series.named?.title ?? null;

  const { confirmed_count: going, interested_count: interested } = event.metrics;
  const people = [
    going > 0 ? t('goingCount', { count: going }) : null,
    interested > 0 ? t('interestedCount', { count: interested }) : null,
    showsRoom && !isFull && remaining !== null ? t('placesLeft', { count: remaining }) : null,
  ].filter(Boolean).join(' · ');
  // Two lines at most, so its paragraphs run on.
  const description = toPlainText(event.description).replace(/\s+/g, ' ').trim();

  // The card is one button, so a screen reader reads this label and nothing inside it. The
  // photo's written description joins the title; `alt_text` repeats the title, so it is not used.
  const title = event.title ?? '';
  const spoken = [
    photo ? labelWithImageDescription(title, event.primary_image?.description) : title,
    stateChip ? t(stateChip.labelKey) : null,
    standingChip ? t(standingChip.labelKey) : null,
    full ? t('full') : null,
    when?.dates,
    when?.times ?? (event.schedule.all_day ? t('allDay') : null),
    place, distance, event.category?.name, repeats, people,
  ].filter(Boolean).join('. ');

  return (
    <HeroCard
      variant="default"
      // 🔴 p-0 is load-bearing: the Card has its own padding, which this card had twice.
      className="mx-4 my-1 overflow-hidden rounded-panel p-0"
      style={{ borderWidth: 1, borderColor: theme.borderSubtle }}
    >
      <NativePressable
        className="w-full"
        testID={`event-card-${event.id}`}
        onPress={() => router.push({ pathname: '/(modals)/event-detail', params: { id: String(event.id) } })}
        accessibilityLabel={spoken}
        feedback="highlight"
      >
        <View className="flex-row gap-3 p-3">
          <View className="self-start overflow-hidden rounded-xl" style={{ minWidth: PHOTO.width, backgroundColor: band.background }}>
            <View className="items-center px-2 py-2" testID="event-card-date" style={{ backgroundColor: band.background }}>
              {tile.weekdayLabel ? <Text className="text-xs" style={{ color: band.text }}>{tile.weekdayLabel}</Text> : null}
              <Text className="text-2xl font-bold" style={{ color: band.text }}>{tile.dayLabel ?? '–'}</Text>
              {tile.monthLabel ? <Text className="text-xs font-semibold" style={{ color: band.text }}>{tile.monthLabel}</Text> : null}
            </View>
            {photo ? (
              <RemoteImage
                uri={photo}
                style={{ width: '100%', height: PHOTO.height }}
                contentFit="cover"
                fallback={<ItemCover colour={colour} icon="calendar-outline" size="sm" style={{ width: '100%', height: PHOTO.height }} testID="event-card-cover" />}
                testID="event-card-image"
              />
            ) : null}
          </View>

          <View className="min-w-0 flex-1 gap-1">
            {stateChip || standingChip || full || event.category?.name ? (
              <View className="flex-row flex-wrap items-center gap-1.5">
                {stateChip ? (
                  <Chip size="sm" variant="soft" color={stateChip.color}><Chip.Label>{t(stateChip.labelKey)}</Chip.Label></Chip>
                ) : null}
                {standingChip ? (
                  <Chip size="sm" variant="soft" color={standingChip.color}><Chip.Label>{t(standingChip.labelKey)}</Chip.Label></Chip>
                ) : null}
                {full ? (
                  <Chip size="sm" variant="soft" color="danger"><Chip.Label>{t('full')}</Chip.Label></Chip>
                ) : null}
                {event.category?.name ? (
                  <CategoryLabel label={event.category.name} colour={colour} testID="event-card-category" />
                ) : null}
              </View>
            ) : null}
            <Text className="text-base font-bold leading-6" style={{ color: theme.text }} numberOfLines={3}>{title}</Text>
            {whenShort ? <Fact icon="time-outline" text={whenShort} strong /> : null}
            {place || distance ? (
              <Fact icon={online === 'online' ? 'videocam-outline' : 'location-outline'} text={[place, distance].filter(Boolean).join(' · ')} />
            ) : null}
            {repeats ? <Fact icon="repeat-outline" text={repeats} /> : null}
            {description ? (
              <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={2} testID="event-card-description">
                {description}
              </Text>
            ) : null}
            {people ? (
              <View className="min-h-6 flex-row items-center gap-2">
                <GoingFaces people={event.going_preview ?? []} />
                <Text className="min-w-0 flex-1 text-xs" style={{ color: theme.textSecondary }} numberOfLines={2}>{people}</Text>
              </View>
            ) : null}
          </View>
        </View>
      </NativePressable>
    </HeroCard>
  );
}

function Fact({ icon, text, strong = false }: { icon: 'time-outline' | 'videocam-outline' | 'location-outline' | 'repeat-outline'; text: string; strong?: boolean }) {
  const theme = useTheme();
  return (
    <View className="flex-row items-start gap-1.5">
      <Ionicons name={icon} size={14} color={theme.textMuted} style={{ marginTop: 2 }} />
      <Text
        className={strong ? 'min-w-0 flex-1 text-sm font-semibold leading-5' : 'min-w-0 flex-1 text-sm leading-5'}
        style={{ color: strong ? theme.text : theme.textSecondary }}
        // The time is never cut short: half a time is worse than none.
        numberOfLines={strong ? undefined : 2}
      >
        {text}
      </Text>
    </View>
  );
}

/** Decorative: the number going is written beside them. */
function GoingFaces({ people }: { people: NonNullable<CanonicalEvent['going_preview']> }) {
  const theme = useTheme();
  if (people.length === 0) return null;
  return (
    <View className="flex-row" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {people.slice(0, 3).map((person, index) => (
        <View key={person.id} className="rounded-full" style={{ marginLeft: index === 0 ? 0 : -8, borderWidth: 1.5, borderColor: theme.surface }}>
          <Avatar uri={person.avatar_url} name={person.name ?? ''} compact decorative />
        </View>
      ))}
    </View>
  );
}

/** Once per row in a long list, while the page around it draws again on every letter typed. */
const EventCard = memo(EventCardRow);

export default EventCard;
