// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { Card as HeroCard } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import MemberLink from '@/components/MemberLink';
import Avatar from '@/components/ui/Avatar';
import ListMessage from '@/components/ui/ListMessage';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { LEADERBOARD_MAX, type LeaderboardResponse } from '@/lib/api/gamification';
import { useTheme } from '@/lib/hooks/useTheme';
import { formatDecimal } from '@/lib/utils/decimal';

export default function LeaderboardTab({ board, limit, isLoading, onShowMore }: {
  board: LeaderboardResponse;
  limit: number;
  isLoading: boolean;
  onShowMore: () => void;
}) {
  const { t } = useTranslation(['gamification', 'common']);
  const theme = useTheme();
  const entries = board.data ?? [];
  const { your_position: place, total_entries: total, has_more: hasMore } = board.meta ?? {};
  if (entries.length === 0) return <ListMessage icon="podium-outline" title={t('leaderboard.empty')} />;

  return (
    <View className="gap-3">
      {place && total ? (
        <Text className="text-sm font-semibold" style={{ color: theme.text }}>{t('leaderboard.yourPosition', { position: formatDecimal(place), total: formatDecimal(total) })}</Text>
      ) : null}
      <HeroCard className="rounded-panel p-0">
        <HeroCard.Body className="px-4 py-1">
          {entries.map((entry, index) => {
            const name = entry.user.name || t('common:labels.member');
            const level = t('level', { level: entry.level });
            const xp = t('xp', { xp: formatDecimal(entry.xp) });
            return (
              <MemberLink
                key={entry.user.id}
                memberId={entry.user.id}
                name={name}
                details={[String(entry.position), entry.is_current_user && t('leaderboard.you'), level, xp]}
                className={index > 0 ? 'border-t border-border' : undefined}
                testID={`leaderboard-row-${entry.user.id}`}
              >
                <View className="flex-row items-center gap-3 py-2.5">
                  <Text className="min-w-6 text-center text-base font-semibold" style={{ color: theme.textSecondary }}>{entry.position}</Text>
                  <Avatar uri={entry.user.avatar_url} name={name} size={40} decorative />
                  <View className="min-w-0 flex-1">
                    <Text className={`text-base ${entry.is_current_user ? 'font-bold' : 'font-medium'}`} style={{ color: theme.text }}>
                      {entry.is_current_user ? `${name} (${t('leaderboard.you')})` : name}
                    </Text>
                    <Text className="text-sm" style={{ color: theme.textSecondary }}>{level}</Text>
                  </View>
                  <Text className="text-sm font-semibold" style={{ color: theme.text }}>{xp}</Text>
                </View>
              </MemberLink>
            );
          })}
        </HeroCard.Body>
      </HeroCard>
      {/* There are no further pages: more means asking again for a longer list, up to the server's most. */}
      {hasMore && limit < LEADERBOARD_MAX ? (
        <HeroButton variant="secondary" isDisabled={isLoading} testID="leaderboard-show-more" onPress={onShowMore}>
          <HeroButton.Label>{t('leaderboard.showMore')}</HeroButton.Label>
        </HeroButton>
      ) : hasMore ? (
        <Text className="text-center text-sm" style={{ color: theme.textSecondary }} testID="leaderboard-cap">{t('leaderboard.showingTop', { count: entries.length })}</Text>
      ) : null}
    </View>
  );
}
