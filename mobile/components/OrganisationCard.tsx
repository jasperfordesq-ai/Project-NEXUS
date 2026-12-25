// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { memo } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import { Card as HeroCard } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import type { Organisation } from '@/lib/api/organisations';
import Avatar from '@/components/ui/Avatar';
import { Ionicons } from '@/components/ui/Icon';
import NativePressable from '@/components/ui/NativePressable';
import { useTheme } from '@/lib/hooks/useTheme';
import { formatDecimal } from '@/lib/utils/decimal';
import { toPlainText } from '@/lib/utils/plainText';

/**
 * One organisation in the list, in the shape of `MemberCard`: the whole card opens it.
 *
 * No "Verified" mark. The server lists only organisations an admin has approved and sends no
 * separate check, so the mark was true of every card and told a member nothing.
 */
function OrganisationCardRow({ organisation }: { organisation: Organisation }) {
  const { t } = useTranslation(['organisations', 'members']);
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;

  const description = toPlainText(organisation.description);
  const opportunityCount = organisation.opportunity_count ?? 0;
  const volunteerCount = organisation.volunteer_count ?? 0;
  const hours = organisation.total_hours ?? 0;
  const reviewCount = organisation.review_count ?? 0;
  const rating = organisation.average_rating ? formatDecimal(organisation.average_rating, 1, 1) : null;

  const opportunities = opportunityCount > 0 ? t('opportunities', { count: opportunityCount }) : null;
  const activity = [
    volunteerCount > 0 ? t('volunteers', { count: volunteerCount }) : null,
    hours > 0 ? t('hoursLogged', { hours: formatDecimal(hours) }) : null,
  ].filter(Boolean).join(' · ');

  // The card is one button, so a screen reader reads this label and nothing inside it.
  const spoken = [
    organisation.name,
    rating ? t('members:memberCard.rating', { rating }) : null,
    rating && reviewCount > 0 ? t('members:profile.reviewCount', { count: reviewCount }) : null,
    opportunities,
    activity.replace(' · ', '. '),
    description,
  ].filter(Boolean).join('. ');

  return (
    <NativePressable
      className="mx-4 my-1"
      onPress={() => {
        router.push({ pathname: '/(modals)/organisation-detail', params: { id: String(organisation.id) } });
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
          {/* Decorative: the card is already labelled with this organisation's name. */}
          <Avatar uri={organisation.logo_url ?? null} name={organisation.name} size={48} decorative />
          <View className="min-h-12 min-w-0 flex-1 justify-center gap-1">
            <View className="flex-row items-center gap-2">
              <Text
                className="min-w-0 flex-1 text-base font-bold leading-6"
                style={{ color: theme.text }}
                numberOfLines={largeText ? undefined : 2}
              >
                {organisation.name}
              </Text>
              {rating ? (
                <View className="flex-row items-center gap-1">
                  <Ionicons name="star" size={13} color={theme.warning} />
                  <Text className="text-xs font-semibold" style={{ color: theme.textSecondary }}>
                    {reviewCount > 0 ? `${rating} (${reviewCount})` : rating}
                  </Text>
                </View>
              ) : null}
              <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
            </View>

            {description ? (
              <Text
                className="text-sm leading-5"
                style={{ color: theme.textSecondary }}
                numberOfLines={largeText ? 4 : 2}
              >
                {description}
              </Text>
            ) : null}

            {opportunities || activity ? (
              <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
                {/* First and strongest: it is the one thing here a member can act on. */}
                {opportunities ? (
                  <View className="flex-row items-center gap-1">
                    <Ionicons name="heart-outline" size={13} color={theme.text} />
                    <Text className="text-xs font-semibold leading-4" style={{ color: theme.text }}>{opportunities}</Text>
                  </View>
                ) : null}
                {activity ? (
                  <Text className="text-xs leading-4" style={{ color: theme.textSecondary }}>{activity}</Text>
                ) : null}
              </View>
            ) : null}
          </View>
        </HeroCard.Body>
      </HeroCard>
    </NativePressable>
  );
}

/** Memoised like the other list cards: the list re-renders on every keystroke in its search box. */
const OrganisationCard = memo(OrganisationCardRow);

export default OrganisationCard;
