// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { Card as HeroCard } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { Ionicons } from '@/components/ui/Icon';
import ListMessage from '@/components/ui/ListMessage';
import ProgressBar from '@/components/ui/ProgressBar';
import type { BadgeCollection } from '@/lib/api/gamification';
import { useBadgeCopy } from '@/lib/gamification/useBadgeCopy';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';

/** A set of badges to collect, each one named with what it takes. */
export default function JourneysTab({ collections }: { collections: BadgeCollection[] }) {
  const { t } = useTranslation(['gamification', 'common']);
  const theme = useTheme();
  const primary = usePrimaryColor();
  const { badgeName, badgeDescription } = useBadgeCopy();
  if (collections.length === 0) return <ListMessage icon="layers-outline" title={t('journeys.empty')} />;

  return (
    <View className="gap-3">
      {collections.map((collection) => {
        const percent = collection.total_count > 0 ? Math.min(100, Math.floor((collection.earned_count / collection.total_count) * 100)) : 0;
        const facts = [
          t('journeys.badgesCollected', { earned: collection.earned_count, total: collection.total_count }),
          collection.is_completed ? t('journeys.complete') : (collection.bonus_xp ?? 0) > 0 ? t('journeys.xpReward', { xp: collection.bonus_xp }) : null,
        ].filter(Boolean).join(' · ');
        return (
          <HeroCard key={collection.id} className="rounded-panel p-0">
            <HeroCard.Body className="gap-2 p-4">
              <Text accessibilityRole="header" className="text-base font-semibold" style={{ color: theme.text }}>{collection.name}</Text>
              {collection.description ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{collection.description}</Text> : null}
              <ProgressBar percent={percent} color={collection.is_completed ? theme.success : primary} label={facts} />
              <Text className="text-sm" style={{ color: theme.textSecondary }}>{facts}</Text>
              {collection.badges.map((badge) => (
                <View
                  key={badge.key}
                  accessible
                  accessibilityLabel={[badgeName(badge), badgeDescription(badge), t(badge.earned ? 'badges.earned' : 'badges.toEarn')].filter(Boolean).join('. ')}
                  className="flex-row gap-3 pt-1"
                >
                  <Ionicons name={badge.earned ? 'checkmark-circle' : 'ellipse-outline'} size={20} color={badge.earned ? theme.success : theme.textMuted} />
                  <View className="min-w-0 flex-1">
                    <Text className="text-sm font-medium" style={{ color: theme.text }}>{badgeName(badge)}</Text>
                    {!badge.earned && badgeDescription(badge) ? <Text className="text-sm" style={{ color: theme.textSecondary }}>{badgeDescription(badge)}</Text> : null}
                  </View>
                </View>
              ))}
            </HeroCard.Body>
          </HeroCard>
        );
      })}
    </View>
  );
}
