// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { Text, View } from 'react-native';
import { Card as HeroCard } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import BadgeIcon from '@/components/gamification/BadgeIcon';
import BadgeShowcaseSheet from '@/components/gamification/BadgeShowcaseSheet';
import ChoiceChips from '@/components/ui/ChoiceChips';
import { Ionicons } from '@/components/ui/Icon';
import ListMessage from '@/components/ui/ListMessage';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import ProgressBar from '@/components/ui/ProgressBar';
import type { Badge } from '@/lib/api/gamification';
import { badgeKey, badgeRatio, badgesToEarn, isEarned } from '@/lib/gamification/badges';
import { useBadgeCopy } from '@/lib/gamification/useBadgeCopy';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { dateLocale } from '@/lib/utils/dateLocale';
import { formatDecimal } from '@/lib/utils/decimal';

type Filter = 'earned' | 'toEarn' | 'all';

export default function BadgesTab({ badges, onShowcaseSaved }: { badges: Badge[]; onShowcaseSaved: () => void }) {
  const { t } = useTranslation(['gamification', 'common']);
  const { hasFeature, hasModule } = useTenant();
  const theme = useTheme();
  const primary = usePrimaryColor();
  const { badgeName, badgeDescription } = useBadgeCopy();
  const [chosen, setChosen] = useState<Filter | null>(null);
  const [showcaseOpen, setShowcaseOpen] = useState(false);
  const earned = badges.filter(isEarned);
  const toEarn = badgesToEarn(badges, { feature: hasFeature, module: hasModule });
  const lists: Record<Filter, Badge[]> = { earned, toEarn, all: [...earned, ...toEarn] };
  const filter = chosen ?? (earned.length > 0 ? 'earned' : 'toEarn');
  const shown = lists[filter];

  return (
    <View className="gap-4">
      <ChoiceChips<Filter>
        options={(['earned', 'toEarn', 'all'] as const).map((value) => ({ value, label: `${t(`badges.${value}`)} (${lists[value].length})` }))}
        selected={filter}
        onSelect={(value) => { if (value) setChosen(value); }}
        testID="badge-filter"
      />
      {earned.length > 0 && filter !== 'toEarn' ? (
        <HeroButton variant="secondary" onPress={() => setShowcaseOpen(true)} testID="badge-showcase-open">
          <Ionicons name="star-outline" size={18} color={primary} />
          <HeroButton.Label>{t('showcase.choose')}</HeroButton.Label>
        </HeroButton>
      ) : null}
      {shown.length === 0 ? (
        <ListMessage icon="ribbon-outline" title={t(filter === 'toEarn' && earned.length > 0 ? 'badges.allEarned' : 'badges.empty')} />
      ) : (
        <HeroCard className="rounded-panel p-0">
          <HeroCard.Body className="px-4 py-1">
            {shown.map((badge, index) => {
              const has = isEarned(badge);
              const ratio = has ? null : badgeRatio(badge);
              const when = badge.awarded_at ?? badge.earned_at;
              const date = has && when ? new Date(when.replace(' ', 'T')).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' }) : null;
              // A profile is so much per cent complete; everything else is counted.
              const progress = ratio === null ? null : badge.type === 'profile'
                ? t('percent', { percent: Math.round(ratio * 100) })
                : t('badges.progress', { current: formatDecimal(badge.progress ?? 0), total: formatDecimal(badge.threshold ?? 0) });
              const isShown = has && Boolean(badge.is_showcased);
              const label = [badgeName(badge), badgeDescription(badge), date ?? progress ?? (has ? null : t('badges.toEarn')), isShown ? t('showcase.shown') : null].filter(Boolean).join('. ');
              return (
                <View key={badgeKey(badge)} accessible accessibilityLabel={label} className={`flex-row gap-3 py-3${index > 0 ? ' border-t border-border' : ''}`} testID={`badge-${badgeKey(badge)}`}>
                  <View className="w-8 items-center pt-0.5" style={{ opacity: has ? 1 : 0.5 }}><BadgeIcon icon={badge.icon} size={24} color={has ? primary : theme.textMuted} /></View>
                  <View className="min-w-0 flex-1 gap-1">
                    <Text className="text-base font-semibold" style={{ color: theme.text }}>{badgeName(badge)}</Text>
                    {badgeDescription(badge) ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{badgeDescription(badge)}</Text> : null}
                    {ratio !== null ? <ProgressBar percent={Math.floor(ratio * 100)} color={primary} label={progress ?? ''} /> : null}
                    {date ?? progress ? <Text className="text-sm" style={{ color: theme.textSecondary }}>{date ?? progress}</Text> : null}
                  </View>
                  {isShown ? <Ionicons name="star" size={16} color={primary} /> : null}
                </View>
              );
            })}
          </HeroCard.Body>
        </HeroCard>
      )}
      <BadgeShowcaseSheet badges={earned} visible={showcaseOpen} onClose={() => setShowcaseOpen(false)} onSaved={onShowcaseSaved} />
    </View>
  );
}
