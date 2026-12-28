// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { Card as HeroCard, Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { Button as HeroButton } from '@/components/ui/NativeButton';
import ProgressBar from '@/components/ui/ProgressBar';
import type { DailyRewardStatus, GamificationProfile } from '@/lib/api/gamification';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { formatDecimal } from '@/lib/utils/decimal';

/** Level, XP and the daily reward: the same above every tab, so kept to one card. */
export default function AchievementsHeader({ profile, reward, isClaimed, isClaiming, onClaim }: {
  profile: GamificationProfile;
  reward: DailyRewardStatus | null;
  isClaimed: boolean;
  isClaiming: boolean;
  onClaim: () => void;
}) {
  const { t } = useTranslation(['gamification', 'common']);
  const theme = useTheme();
  const primary = usePrimaryColor();
  const steps = profile.level_progress;
  const next = steps?.xp_for_next_level ?? 0;
  const isTop = Boolean(steps) && next <= (steps?.xp_for_current_level ?? 0);
  const towards = isTop ? t('topLevel') : t('xpToLevel', { xp: formatDecimal(Math.max(0, next - profile.xp)), level: profile.level + 1 });
  const streak = reward?.current_streak ?? profile.current_streak ?? 0;
  const facts = [
    profile.badges_count === undefined ? null : t('badges.count', { count: profile.badges_count }),
    streak > 1 ? t('dailyReward.streak', { count: streak }) : null,
  ].filter(Boolean).join(' · ');

  return (
    <HeroCard className="rounded-panel p-0">
      <HeroCard.Body className="gap-2.5 p-4">
        <View className="flex-row flex-wrap items-baseline justify-between gap-x-3">
          <Text accessibilityRole="header" className="text-xl font-bold" style={{ color: theme.text }}>{t('level', { level: profile.level })}</Text>
          <Text className="text-base font-semibold" style={{ color: theme.text }}>{t('xp', { xp: formatDecimal(profile.xp) })}</Text>
        </View>
        {steps ? (
          <>
            <ProgressBar percent={isTop ? 100 : Math.max(0, Math.min(100, steps.progress_percentage ?? 0))} color={primary} label={towards} />
            <Text className="text-sm" style={{ color: theme.textSecondary }}>{towards}</Text>
          </>
        ) : null}
        {facts ? <Text className="text-sm" style={{ color: theme.textSecondary }}>{facts}</Text> : null}
        {reward ? (
          <View className="flex-row items-center gap-3 border-t border-border pt-3">
            <View className="min-w-0 flex-1">
              <Text className="text-base font-semibold" style={{ color: theme.text }}>{t('dailyReward.title')}</Text>
              <Text className="text-sm" style={{ color: theme.textSecondary }}>
                {isClaimed ? t('dailyReward.tomorrow', { xp: reward.next_reward_xp }) : t('dailyReward.today', { xp: reward.reward_xp })}
              </Text>
            </View>
            {isClaimed ? null : (
              <HeroButton onPress={onClaim} isDisabled={isClaiming} accessibilityLabel={`${t('dailyReward.claim')}: ${t('dailyReward.title')}`} testID="daily-reward-claim">
                {isClaiming ? <Spinner size="sm" /> : null}
                <HeroButton.Label>{t('dailyReward.claim')}</HeroButton.Label>
              </HeroButton>
            )}
          </View>
        ) : null}
      </HeroCard.Body>
    </HeroCard>
  );
}
