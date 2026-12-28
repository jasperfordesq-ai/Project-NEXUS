// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Pressable, Text, View } from 'react-native';
import { Card as HeroCard } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import ProgressBar from '@/components/ui/ProgressBar';
import { formatDueDay } from '@/components/groups/GroupTaskDueDateField';
import { Ionicons } from '@/components/ui/Icon';
import { Chip } from '@/components/ui/StatusChip';
import type { Goal } from '@/lib/api/goals';
import { goalDueDay, goalPercent, goalStatus, isOverdue, progressText } from '@/lib/goals/goalValues';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';

/** One goal in a list. The whole card opens it; everything that changes it is on its own page. */
export default function GoalCard({ goal, showOwner = false, onPress }: { goal: Goal; showOwner?: boolean; onPress: () => void }) {
  const { t } = useTranslation(['goals', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const status = goalStatus(goal);
  const overdue = isOverdue(goal);
  const day = goalDueDay(goal);
  const offers = goal.pending_buddy_requests_count ?? 0;
  const progress = progressText(goal, t);
  // Who sees it is worth saying of the member's own goals only: the rest are all public.
  const facts = [
    status === 'active' && day ? t(overdue ? 'overdueSince' : 'due', { date: formatDueDay(day) }) : null,
    goal.is_owner ? t(goal.is_public ? 'visibility.public' : 'visibility.private') : null,
    !showOwner && goal.buddy_name ? t('buddy', { name: goal.buddy_name }) : null,
    goal.buddy_request_pending ? t('buddies.offerSent') : null,
  ].filter(Boolean).join(' · ');

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={[goal.title, showOwner ? goal.user_name : null, status === 'active' ? null : t(`status.${status}`), progress, facts, offers > 0 ? `${t('buddies.offers')} (${offers})` : null].filter(Boolean).join('. ')}
      className="active:opacity-70"
      testID={`goal-card-${goal.id}`}
    >
      <HeroCard className="rounded-panel p-0">
        <HeroCard.Body className="gap-2.5 p-4">
          <View className="flex-row items-start gap-2">
            <View className="min-w-0 flex-1">
              <Text className="text-base font-semibold" style={{ color: theme.text }} numberOfLines={2}>{goal.title}</Text>
              {showOwner && goal.user_name ? <Text className="text-sm" style={{ color: theme.textSecondary }}>{goal.user_name}</Text> : null}
            </View>
            {status === 'active' ? <Ionicons name="chevron-forward" size={18} color={theme.textMuted} /> : (
              <Chip size="sm" variant="secondary" color={status === 'completed' ? 'success' : 'default'}>
                <Chip.Label>{t(`status.${status}`)}</Chip.Label>
              </Chip>
            )}
          </View>
          <ProgressBar percent={goalPercent(goal)} color={status === 'active' ? primary : status === 'completed' ? theme.success : theme.textMuted} label={progress} />
          <Text className="text-sm" style={{ color: theme.textSecondary }}>{progress}</Text>
          {facts ? <Text className="text-sm" style={{ color: overdue ? theme.error : theme.textSecondary }}>{facts}</Text> : null}
          {offers > 0 ? (
            <Text className="text-sm font-semibold" style={{ color: theme.text }}>{`${t('buddies.offers')} (${offers})`}</Text>
          ) : null}
        </HeroCard.Body>
      </HeroCard>
    </Pressable>
  );
}
