// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** The result of a ranked poll: who won or tied, the final count, and each round. */

import { useState } from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Ionicons } from '@/components/ui/Icon';
import NativePressable from '@/components/ui/NativePressable';
import type { PollOptionCount, PollOptionRef, RankedPollResults as Results } from '@/lib/api/feed';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { formatPollPercent } from '@/lib/polls/pollState';
import { withAlpha } from '@/lib/utils/color';
import { useReadableColour } from '@/lib/theme/accentForeground';

interface RankedPollResultsProps {
  results: Results;
  isOpen: boolean;
  isLargeText: boolean;
}

export default function RankedPollResults({ results, isOpen, isLargeText }: RankedPollResultsProps) {
  const readable = useReadableColour();
  const { t } = useTranslation('home');
  const primary = usePrimaryColor();
  const theme = useTheme();
  const [roundsOpen, setRoundsOpen] = useState(false);

  const rounds = results.rounds ?? [];
  const hasRounds = rounds.length > 1;
  const finalCounts = rounds.length > 0 ? rounds[rounds.length - 1].counts : results.results;
  const names = (options: PollOptionRef[]) => options.map((option) => option.text).join(', ');

  let headline: string | null = null;
  if (results.total_voters === 0) headline = t('poll.nobodyVoted');
  else if (results.winner) headline = t(isOpen ? 'poll.leading' : 'poll.winner', { name: results.winner.text });
  else if (results.is_tie && results.tied?.length) headline = t('poll.tie', { names: names(results.tied) });

  return (
    <View className="gap-3" testID="ranked-poll-results">
      {headline ? (
        <View
          className="flex-row items-start gap-2 rounded-panel-inner border px-3 py-3"
          style={{ borderColor: withAlpha(primary, 0.5), backgroundColor: withAlpha(primary, 0.1) }}
        >
          <Ionicons name="trophy-outline" size={18} color={primary} />
          <Text className="min-w-0 flex-1 text-sm font-bold leading-5" style={{ color: theme.text }}>{headline}</Text>
        </View>
      ) : null}
      {results.total_voters > 0 ? (
        <>
          <Text className="text-xs font-semibold" style={{ color: theme.textSecondary }}>
            {t(hasRounds ? 'poll.finalRound' : 'poll.firstChoices')}
          </Text>
          <Counts counts={finalCounts} isLargeText={isLargeText} testIDPrefix="ranked-result" />
        </>
      ) : null}
      {hasRounds ? (
        <NativePressable
          className="min-h-[48px] items-center justify-center rounded-panel-inner border px-4 py-3"
          style={{ borderColor: withAlpha(primary, 0.65) }}
          onPress={() => setRoundsOpen((open) => !open)}
          accessibilityState={{ expanded: roundsOpen }}
          accessibilityLabel={t(roundsOpen ? 'poll.hideRounds' : 'poll.showRounds')}
        >
          <Text className="font-semibold" style={{ color: readable(primary) }}>{t(roundsOpen ? 'poll.hideRounds' : 'poll.showRounds')}</Text>
        </NativePressable>
      ) : null}
      {hasRounds && roundsOpen ? (
        <View className="gap-3">
          <Text className="text-sm font-semibold" style={{ color: theme.text }}>{t('poll.roundsHeading')}</Text>
          <Text className="text-xs leading-4" style={{ color: theme.textSecondary }}>{t('poll.roundsExplained')}</Text>
          {rounds.map((round) => (
            <View key={round.number} className="gap-2" testID={`ranked-round-${round.number}`}>
              <Text className="text-sm font-semibold" style={{ color: theme.text }}>{t('poll.round', { number: round.number })}</Text>
              <Counts counts={round.counts} isLargeText={isLargeText} testIDPrefix={`ranked-round-${round.number}`} />
              {round.eliminated.length > 0 ? (
                <Text className="text-xs" style={{ color: theme.textSecondary }}>{t('poll.eliminated', { name: names(round.eliminated) })}</Text>
              ) : null}
              {round.exhausted > 0 ? (
                <Text className="text-xs" style={{ color: theme.textSecondary }}>{t('poll.exhausted', { count: round.exhausted })}</Text>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function Counts({ counts, isLargeText, testIDPrefix }: { counts: PollOptionCount[]; isLargeText: boolean; testIDPrefix: string }) {
  const { t } = useTranslation('home');
  const theme = useTheme();
  return (
    <View className="gap-2">
      {counts.map((count) => {
        const votes = t('poll.totalVotes', { count: count.votes });
        return (
          <View
            key={count.option_id}
            testID={`${testIDPrefix}-${count.option_id}`}
            accessible
            className={`min-h-[48px] gap-2 rounded-panel-inner border px-3 py-2 ${isLargeText ? 'items-start' : 'flex-row items-center'}`}
            style={{ borderColor: theme.border }}
          >
            <Text
              testID={`${testIDPrefix}-label-${count.option_id}`}
              className={`${isLargeText ? 'w-full' : 'min-w-0 flex-1'} text-sm font-semibold leading-5`}
              style={{ color: theme.text }}
              numberOfLines={isLargeText ? 0 : 3}
            >{count.text}</Text>
            <Text className={`${isLargeText ? 'w-full' : ''} text-xs font-semibold`} style={{ color: theme.textSecondary }}>
              {count.percentage == null ? votes : t('poll.optionFigures', { votes, percent: formatPollPercent(count.percentage) })}
            </Text>
          </View>
        );
      })}
    </View>
  );
}
