// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { Card as HeroCard } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import ProgressBar from '@/components/ui/ProgressBar';
import type { NexusScoreData } from '@/lib/api/gamification';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { formatDecimal } from '@/lib/utils/decimal';

export default function NexusScoreTab({ score }: { score: NexusScoreData }) {
  const { t } = useTranslation(['gamification', 'common']);
  const theme = useTheme();
  const primary = usePrimaryColor();
  // The server names tiers and parts in English; the key says which it is.
  const tier = score.tier?.name ? t(`nexusScore.tiers.${score.tier.name.toLowerCase()}`, { defaultValue: score.tier.name }) : null;
  const total = t('nexusScore.scoreValue', { score: formatDecimal(score.total_score), max: formatDecimal(score.max_score) });
  const insights = (score.insights ?? [])
    .map((insight) => (typeof insight === 'string' ? { title: '', message: insight } : { title: insight.title ?? '', message: insight.message ?? '' }))
    .filter((insight) => insight.title || insight.message);

  return (
    <View className="gap-3">
      <HeroCard className="rounded-panel p-0">
        <HeroCard.Body className="gap-2.5 p-4">
          <View className="flex-row flex-wrap items-baseline justify-between gap-x-3">
            <Text accessibilityRole="header" className="text-xl font-bold" style={{ color: theme.text }}>{total}</Text>
            {tier ? <Text className="text-base font-semibold" style={{ color: theme.text }}>{tier}</Text> : null}
          </View>
          <ProgressBar percent={Math.floor(score.percentage)} color={primary} label={total} />
          <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('nexusScore.percentile', { percentile: Math.round(score.percentile) })}</Text>
          <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('nexusScore.subtitle')}</Text>
        </HeroCard.Body>
      </HeroCard>
      <HeroCard className="rounded-panel p-0">
        <HeroCard.Body className="gap-3.5 p-4">
          {score.breakdown.map((part) => {
            const label = t(`nexusScore.categories.${part.key}`, { defaultValue: part.label });
            const value = t('nexusScore.categoryScore', { score: formatDecimal(part.score), max: formatDecimal(part.max) });
            return (
              <View key={part.key} accessible accessibilityLabel={`${label}. ${value}`} className="gap-1.5">
                <View className="flex-row justify-between gap-3">
                  <Text className="min-w-0 flex-1 text-sm font-medium" style={{ color: theme.text }}>{label}</Text>
                  <Text className="text-sm" style={{ color: theme.textSecondary }}>{value}</Text>
                </View>
                <ProgressBar percent={Math.max(0, Math.min(100, Math.floor(part.percentage)))} color={primary} label={value} />
              </View>
            );
          })}
        </HeroCard.Body>
      </HeroCard>
      {insights.length > 0 ? (
        <HeroCard className="rounded-panel p-0">
          <HeroCard.Body className="gap-3 p-4">
            {insights.map((insight) => (
              <View key={`${insight.title}${insight.message}`} className="gap-0.5">
                {insight.title ? <Text className="text-sm font-semibold" style={{ color: theme.text }}>{insight.title}</Text> : null}
                {insight.message ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{insight.message}</Text> : null}
              </View>
            ))}
          </HeroCard.Body>
        </HeroCard>
      ) : null}
    </View>
  );
}
