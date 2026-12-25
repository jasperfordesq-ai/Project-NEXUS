// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { memo } from 'react';

import { formatDecimal } from '@/lib/utils/decimal';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@/components/ui/Icon';
import { Card as HeroCard } from 'heroui-native';

import { useTranslation } from 'react-i18next';

import { type Member } from '@/lib/api/members';
import Avatar from '@/components/ui/Avatar';
import VerificationBadgeRow from '@/components/verification/VerificationBadgeRow';
import NativePressable from '@/components/ui/NativePressable';
import { useTheme } from '@/lib/hooks/useTheme';

interface MemberCardProps {
  member: Member;
}

/** The number as the card shows it; `count` itself stays a number for the plural rules. */
const written = (hours: number) => ({ count: formatDecimal(hours) });

function MemberCardRow({ member }: MemberCardProps) {
  const { t } = useTranslation(['members', 'common']);
  const theme = useTheme();

  const displayName = member.name?.trim() ||
    [member.first_name, member.last_name].filter(Boolean).join(' ') ||
    t('common:labels.member');
  const given = member.total_hours_given ?? 0;
  const received = member.total_hours_received ?? 0;

  // Whole kilometres: the server measures to a position rounded to about 1 km, so metres
  // or decimals would claim more than anyone knows.
  const distance = typeof member.distance !== 'number' ? null
    : member.distance < 1 ? t('nearby.underOneKm')
      : t('nearby.kmAway', { distance: formatDecimal(Math.round(member.distance)) });
  const place = [distance, member.location?.trim()].filter(Boolean).join(' · ');
  // Someone who has not exchanged yet gets no "0 hours" line.
  const hours = [
    given > 0 ? t('memberCard.hoursGiven', { count: given, replace: written(given) }) : null,
    received > 0 ? t('memberCard.hoursReceived', { count: received, replace: written(received) }) : null,
  ].filter(Boolean).join(' · ');
  const rating = member.rating != null ? formatDecimal(member.rating, 1, 1) : null;

  // The card is one button, so a screen reader reads this label and nothing inside it.
  const spoken = [
    t('memberCard.accessibilityLabel', { name: displayName }),
    ...(member.verification_badges ?? []).map((badge) =>
      t(`common:verification.badge.${badge.type ?? badge.badge_type}`, { defaultValue: badge.label ?? '' })),
    member.tagline?.trim(),
    distance,
    member.location?.trim(),
    rating ? t('memberCard.rating', { rating }) : null,
    hours,
  ].filter(Boolean).join('. ');

  return (
    <NativePressable
      className="mx-4 my-1"
      onPress={() => {
        router.push({ pathname: '/(modals)/member-profile', params: { id: String(member.id) } });
      }}
      accessibilityLabel={spoken}
      feedback="highlight"
    >
      <HeroCard
        variant="default"
        className="w-full overflow-hidden rounded-panel p-0"
        style={{ borderWidth: 1, borderColor: theme.borderSubtle }}
      >
        <HeroCard.Body className="flex-row items-start gap-3 p-3">
          {/* Decorative: the card is already labelled with this member's name. */}
          <Avatar uri={member.avatar ?? member.avatar_url ?? null} name={displayName} size={48} decorative />
          <View className="min-h-12 min-w-0 flex-1 justify-center gap-1">
            <View className="flex-row items-center gap-2">
              <Text className="min-w-0 flex-1 text-base font-bold leading-6" style={{ color: theme.text }} numberOfLines={2}>
                {displayName}
              </Text>
              {rating ? (
                <View className="flex-row items-center gap-1">
                  <Ionicons name="star" size={13} color={theme.warning} />
                  <Text className="text-xs font-semibold" style={{ color: theme.textSecondary }}>{rating}</Text>
                </View>
              ) : null}
              <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
            </View>

            {member.tagline?.trim() ? (
              <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={2}>
                {member.tagline.trim()}
              </Text>
            ) : null}

            {place ? (
              <View className="flex-row items-center gap-1">
                <Ionicons name="location-outline" size={13} color={theme.textMuted} />
                <Text className="min-w-0 flex-1 text-xs leading-4" style={{ color: theme.textSecondary }} numberOfLines={2}>
                  {place}
                </Text>
              </View>
            ) : null}

            {hours ? (
              <View className="flex-row items-center gap-1">
                <Ionicons name="time-outline" size={13} color={theme.textMuted} />
                <Text className="min-w-0 flex-1 text-xs leading-4" style={{ color: theme.textSecondary }}>{hours}</Text>
              </View>
            ) : null}

            {/*
              Only what has been checked; "Not ID verified" on every other card read as a
              warning about ordinary members. The badges arrive with the list; an older server
              sends none, and the row then asks for them itself.
            */}
            <VerificationBadgeRow userId={member.id} badges={member.verification_badges} showUnverified={false} />
          </View>
        </HeroCard.Body>
      </HeroCard>
    </NativePressable>
  );
}

/*
  🔴 Memoised because this renders once per row in a long list, and the screens holding
  those lists re-render on every filter change, refresh and pagination. Only `FeedItem` was
  memoised; the cards below it were not, so scrolling re-rendered every visible row on each
  parent update. Audit 2026-09-09, item 13.

  A shallow comparison is not enough on its own: the list screens pass inline callbacks,
  which are a new function identity every render, so the comparator ignores them and
  compares the fields the card actually draws. That is safe here only because those
  callbacks close over the row's own id and cannot go stale in a way the member can see.
*/
const MemberCard = memo(MemberCardRow, (prev, next) => prev.member === next.member);

export default MemberCard;
