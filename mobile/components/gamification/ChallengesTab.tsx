// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { Card as HeroCard } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import ListMessage from '@/components/ui/ListMessage';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import ProgressBar from '@/components/ui/ProgressBar';
import type { Challenge } from '@/lib/api/gamification';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { dateLocale } from '@/lib/utils/dateLocale';
import { formatDecimal } from '@/lib/utils/decimal';

/** Ones with XP waiting come first, then the ones still going, then the finished. */
function rank(challenge: Challenge): number {
  if (challenge.reward_claimed) return 2;
  return challenge.is_completed ? 0 : 1;
}

export default function ChallengesTab({ challenges, claimingId, onClaim }: {
  challenges: Challenge[];
  claimingId: number | null;
  onClaim: (challenge: Challenge) => void;
}) {
  const { t } = useTranslation(['gamification', 'common']);
  const theme = useTheme();
  const primary = usePrimaryColor();
  if (challenges.length === 0) return <ListMessage icon="flag-outline" title={t('challenges.empty')} />;

  return (
    <View className="gap-3">
      {[...challenges].sort((a, b) => rank(a) - rank(b)).map((challenge) => {
        const percent = Math.max(0, Math.min(100, Math.floor(challenge.progress_percent ?? (challenge.target_count > 0 ? (challenge.user_progress / challenge.target_count) * 100 : 0))));
        const facts = [
          t('challenges.progress', { current: formatDecimal(challenge.user_progress), target: formatDecimal(challenge.target_count) }),
          challenge.is_completed || !challenge.end_date ? null
            : t('challenges.until', { date: new Date(challenge.end_date).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' }) }),
          challenge.reward_claimed ? t('challenges.claimed', { xp: challenge.reward_xp }) : challenge.is_completed ? null : t('challenges.xpReward', { xp: challenge.reward_xp }),
        ].filter(Boolean).join(' · ');
        return (
          <HeroCard key={challenge.id} className="rounded-panel p-0">
            <HeroCard.Body className="gap-2 p-4">
              <Text className="text-base font-semibold" style={{ color: theme.text }}>{challenge.title}</Text>
              {challenge.description ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{challenge.description}</Text> : null}
              <ProgressBar percent={percent} color={challenge.is_completed ? theme.success : primary} label={facts} />
              <Text className="text-sm" style={{ color: theme.textSecondary }}>{facts}</Text>
              {challenge.is_completed && !challenge.reward_claimed ? (
                <HeroButton isDisabled={claimingId === challenge.id} onPress={() => onClaim(challenge)} testID={`challenge-claim-${challenge.id}`}>
                  <HeroButton.Label>{t('challenges.claimXp', { xp: challenge.reward_xp })}</HeroButton.Label>
                </HeroButton>
              ) : null}
            </HeroCard.Body>
          </HeroCard>
        );
      })}
    </View>
  );
}
