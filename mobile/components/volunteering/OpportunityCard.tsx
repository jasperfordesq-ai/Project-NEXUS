// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { memo } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import { Card as HeroCard, Surface } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import type { VolunteerOpportunity } from '@/lib/api/volunteering';
import Avatar from '@/components/ui/Avatar';
import { Ionicons } from '@/components/ui/Icon';
import NativePressable from '@/components/ui/NativePressable';
import { SkeletonBox } from '@/components/ui/Skeleton';
import { Chip } from '@/components/ui/StatusChip';
import { useTheme } from '@/lib/hooks/useTheme';
import { toPlainText } from '@/lib/utils/plainText';
import { formatDay, hasEnded } from '@/lib/volunteering/format';

/** The list sends the category as an object; a single opportunity sends its name. */
function categoryName(category: unknown): string | null {
  if (typeof category === 'string') return category || null;
  const name = (category as { name?: unknown } | null)?.name;
  return typeof name === 'string' && name ? name : null;
}

/**
 * One volunteering opportunity in the list: the whole card opens it.
 *
 * 🔴 No Apply button here. One tap on it sent the application at once, with no message and
 * nothing said, and the opportunity's own page already asks for a message and confirms.
 * The "Open" tag went too: the list holds only open opportunities, so it was on every card.
 */
function OpportunityCardRow({ opportunity }: { opportunity: VolunteerOpportunity }) {
  const { t } = useTranslation('volunteering');
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;

  const organisation = opportunity.organisation ?? opportunity.organization ?? null;
  const description = toPlainText(opportunity.description);
  const place = opportunity.is_remote ? t('remote') : opportunity.location || null;
  const start = formatDay(opportunity.start_date);
  const end = formatDay(opportunity.end_date);
  const dates = start && end
    ? (start === end ? start : `${start} – ${end}`)
    : start ? t('dateFrom', { date: start }) : end ? t('dateUntil', { date: end }) : null;
  const category = categoryName(opportunity.category);
  const status = opportunity.has_applied
    ? t('applied')
    : opportunity.status === 'filled' ? t('status.filled')
      : opportunity.status === 'closed' || hasEnded(opportunity) ? t('status.closed') : null;

  // The card is one button, so a screen reader reads this label and nothing inside it.
  const spoken = [opportunity.title, status, organisation?.name, dates, place, category, description]
    .filter(Boolean).join('. ');

  return (
    <NativePressable
      className="my-1"
      testID={`volunteering-opportunity-${opportunity.id}`}
      onPress={() => {
        router.push({ pathname: '/(modals)/volunteering-detail', params: { id: String(opportunity.id) } });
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
          {/* Decorative: the card's label already names the organisation. */}
          <Avatar uri={organisation?.logo_url ?? organisation?.avatar ?? null} name={organisation?.name ?? opportunity.title} size={44} decorative />
          <View className="min-w-0 flex-1 gap-1" testID={`volunteering-opportunity-body-${opportunity.id}`}>
            <View className={largeText ? 'items-start gap-1' : 'flex-row items-start gap-2'}>
              <Text
                className={largeText ? 'text-base font-bold leading-6' : 'min-w-0 flex-1 text-base font-bold leading-6'}
                style={{ color: theme.text }}
                numberOfLines={largeText ? undefined : 2}
              >
                {opportunity.title}
              </Text>
              {status ? (
                <Chip size="sm" variant="soft" color={opportunity.has_applied ? 'success' : 'default'} testID={`volunteering-opportunity-status-${opportunity.id}`}>
                  <Chip.Label>{status}</Chip.Label>
                </Chip>
              ) : null}
            </View>

            {organisation ? (
              <Text className="text-sm" style={{ color: theme.textSecondary }} numberOfLines={largeText ? undefined : 1}>
                {organisation.name}
              </Text>
            ) : null}

            {description ? (
              <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={largeText ? 4 : 2}>
                {description}
              </Text>
            ) : null}

            {/* When and where: the two things a volunteer needs before opening it. */}
            {dates ? <Fact icon="calendar-outline" text={dates} largeText={largeText} /> : null}
            {place || category ? (
              <Fact
                icon={opportunity.is_remote ? 'globe-outline' : place ? 'location-outline' : 'pricetag-outline'}
                text={[place, category].filter(Boolean).join(' · ')}
                largeText={largeText}
              />
            ) : null}
          </View>
        </HeroCard.Body>
      </HeroCard>
    </NativePressable>
  );
}

function Fact({ icon, text, largeText }: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  text: string;
  largeText: boolean;
}) {
  const theme = useTheme();
  return (
    <View className="flex-row items-center gap-1.5">
      <Ionicons name={icon} size={13} color={theme.textSecondary} />
      <Text className="min-w-0 flex-1 text-xs font-semibold leading-4" style={{ color: theme.text }} numberOfLines={largeText ? undefined : 1}>
        {text}
      </Text>
    </View>
  );
}

/** The shape and height of the card, so the page does not jump when the list arrives. */
export function OpportunityCardSkeleton() {
  const theme = useTheme();
  return (
    <Surface
      variant="default"
      className="my-1 overflow-hidden rounded-panel p-3"
      style={{ borderWidth: 1, borderColor: theme.borderSubtle }}
    >
      <View className="flex-row items-start gap-3">
        <SkeletonBox width={44} height={44} borderRadius={22} />
        <View className="flex-1 gap-2">
          <SkeletonBox width="62%" height={18} />
          <SkeletonBox width="45%" height={12} />
          <SkeletonBox width="100%" height={12} />
          <SkeletonBox width="50%" height={12} />
        </View>
      </View>
    </Surface>
  );
}

/** Memoised like the other list cards: the list re-renders on every keystroke in its search box. */
const OpportunityCard = memo(OpportunityCardRow);

export default OpportunityCard;
