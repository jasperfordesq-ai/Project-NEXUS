// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Card as HeroCard, Text } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import ContentTranslation from '@/components/ContentTranslation';
import EditGoalSheet from '@/components/goals/EditGoalSheet';
import GoalBuddySection from '@/components/goals/GoalBuddySection';
import GoalCheckinSheet from '@/components/goals/GoalCheckinSheet';
import ProgressBar from '@/components/ui/ProgressBar';
import { formatDueDay } from '@/components/groups/GroupTaskDueDateField';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import SourceRepositoryLink from '@/components/SourceRepositoryLink';
import { ChoiceRow, InfoRow, SettingsSection } from '@/components/settings/SettingsList';
import ActionSheet from '@/components/ui/ActionSheet';
import { useAppToast } from '@/components/ui/AppToast';
import AppTopBar from '@/components/ui/AppTopBar';
import ChoiceChips, { toOptions } from '@/components/ui/ChoiceChips';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import { Ionicons } from '@/components/ui/Icon';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { Chip } from '@/components/ui/StatusChip';
import { useConfirm } from '@/components/ui/useConfirm';
import { withRouteGate } from '@/components/withRouteGate';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  completeGoal, deleteGoal, deleteGoalReminder, getGoal, getGoalHistory, getGoalInsights, getGoalReminder,
  setGoalReminder, updateGoalStatus,
  type Goal, type GoalHistoryEntry, type GoalInsights, type GoalReminder, type GoalReminderFrequency,
} from '@/lib/api/goals';
import { goalDueDay, goalPercent, goalStatus, isOverdue, progressText } from '@/lib/goals/goalValues';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { dateLocale } from '@/lib/utils/dateLocale';

type ReminderChoice = 'none' | GoalReminderFrequency;
const REMINDERS: readonly ReminderChoice[] = ['none', 'daily', 'weekly', 'biweekly', 'monthly'];

function formatDate(value: string | null | undefined): string {
  const date = new Date(value ?? '');
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' });
}

function reminderChoice(reminder: GoalReminder | null): ReminderChoice {
  return reminder && reminder.enabled !== false && reminder.enabled !== 0 ? reminder.frequency : 'none';
}

function GoalDetailScreen({ goalId }: { goalId: number }) {
  const { t } = useTranslation(['goals', 'common']);
  const theme = useTheme();
  const primary = usePrimaryColor();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const [goal, setGoal] = useState<Goal | null>(null);
  const [insights, setInsights] = useState<GoalInsights | null>(null);
  const [reminder, setReminder] = useState<GoalReminder | null>(null);
  const [history, setHistory] = useState<{ items: GoalHistoryEntry[]; cursor: string | null; failed: boolean }>({ items: [], cursor: null, failed: false });
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [sheet, setSheet] = useState<'actions' | 'edit' | 'checkin' | null>(null);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const loadVersionRef = useRef(0);

  const load = useCallback(async () => {
    const version = ++loadVersionRef.current;
    if (!Number.isFinite(goalId) || goalId <= 0) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    const [goalResult, historyResult, insightsResult, reminderResult] = await Promise.allSettled([
      getGoal(goalId), getGoalHistory(goalId), getGoalInsights(goalId), getGoalReminder(goalId),
    ]);
    if (!mountedRef.current || version !== loadVersionRef.current) return;
    if (goalResult.status === 'fulfilled') {
      setGoal(goalResult.value.data);
      setLoadError(null);
    } else {
      // A timeout is not "Goal not found" (audit 2026-09-05, S2-07).
      setLoadError(describeApiError(goalResult.reason, t('detail.loadError')));
    }
    setHistory((current) => (historyResult.status === 'fulfilled'
      ? { items: historyResult.value.data ?? [], cursor: historyResult.value.meta?.has_more ? historyResult.value.meta.cursor : null, failed: false }
      : { ...current, failed: true }));
    if (insightsResult.status === 'fulfilled') setInsights(insightsResult.value.data);
    if (reminderResult.status === 'fulfilled') setReminder(reminderResult.value.data);
    setIsLoading(false);
    // `t` changes with the language only; the words above are for a failure being shown now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goalId]);

  useEffect(() => {
    mountedRef.current = true;
    void load();
    return () => {
      mountedRef.current = false;
      loadVersionRef.current += 1;
    };
  }, [load]);

  /** One change at a time; a failure says why and leaves the page as it was. */
  async function run(action: () => Promise<void>, failed: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    setIsBusy(true);
    try {
      await action();
    } catch (err) {
      if (mountedRef.current) showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t(failed)), variant: 'danger' });
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setIsBusy(false);
    }
  }

  async function loadMoreHistory() {
    if (!history.cursor) return;
    await run(async () => {
      const page = await getGoalHistory(goalId, history.cursor);
      if (!mountedRef.current) return;
      setHistory((current) => ({
        items: [...current.items, ...(page.data ?? []).filter((entry) => !current.items.some((known) => known.id === entry.id))],
        cursor: page.meta?.has_more ? page.meta.cursor : null,
        failed: false,
      }));
    }, 'detail.loadError');
  }

  function saveReminder(choice: ReminderChoice) {
    void run(async () => {
      try {
        if (choice === 'none') {
          await deleteGoalReminder(goalId);
          if (mountedRef.current) setReminder(null);
        } else {
          const { data } = await setGoalReminder(goalId, { frequency: choice, enabled: true });
          if (mountedRef.current) setReminder(data);
        }
      } catch (err) {
        // No answer is not a refusal: read back what the server holds before saying it failed.
        const kept = err instanceof ApiResponseError && err.status === 0
          ? await getGoalReminder(goalId).then(({ data }) => ({ data }), () => null)
          : null;
        if (!kept || reminderChoice(kept.data) !== choice) throw err;
        if (mountedRef.current) setReminder(kept.data);
      }
    }, 'detail.reminderError');
  }

  function markComplete() {
    confirm({
      title: t('completeTitle'),
      message: t('completeMessage'),
      confirmLabel: t('complete'),
      cancelLabel: t('common:buttons.cancel'),
      onConfirm: () => run(async () => {
        await completeGoal(goalId);
        if (!mountedRef.current) return;
        showToast({ title: t('completed'), variant: 'success' });
        await load();
      }, 'updateError'),
    });
  }

  function giveUp() {
    confirm({
      title: t('abandonTitle'),
      message: t('abandonMessage'),
      confirmLabel: t('abandon'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: () => run(async () => { await updateGoalStatus(goalId, 'abandoned'); await load(); }, 'updateError'),
    });
  }

  function remove() {
    confirm({
      title: t('delete.title'),
      message: t('delete.confirm', { title: goal?.title ?? '' }),
      confirmLabel: t('common:buttons.delete'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: () => run(async () => {
        await deleteGoal(goalId);
        if (router.canGoBack()) router.back();
        else router.replace('/(modals)/goals' as Href);
      }, 'delete.error'),
    });
  }

  const isOwner = Boolean(goal?.is_owner);
  const topBar = (
    <AppTopBar
      title={t('detail.title')}
      backLabel={t('common:buttons.back')}
      fallbackHref="/(modals)/goals"
      rightAction={isOwner ? { accessibilityLabel: t('actions'), icon: 'ellipsis-horizontal', onPress: () => setSheet('actions') } : undefined}
    />
  );

  if (!goal) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
        {topBar}
        {isLoading ? <LoadingSpinner /> : loadError ? (
          <ErrorState subtitle={loadError} onRetry={() => void load()} isRetrying={isLoading} />
        ) : (
          <EmptyState icon="flag-outline" title={t('detail.notFound')} subtitle={t('detail.notFoundHint')} />
        )}
      </SafeAreaView>
    );
  }

  const status = goalStatus(goal);
  const overdue = isOverdue(goal);
  const day = goalDueDay(goal);
  const progress = progressText(goal, t);
  const milestones = insights?.milestones ?? [];
  const streak = insights?.streak_count ?? 0;
  const bestStreak = insights?.best_streak_count ?? 0;
  const nextCheckin = status === 'active' && insights?.next_checkin_due_at
    ? insights.is_checkin_due ? t('detail.checkinDue') : formatDate(insights.next_checkin_due_at)
    : null;

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
      {topBar}
      <ScrollView
        style={{ flex: 1, backgroundColor: theme.bg }}
        contentContainerStyle={{ flexGrow: 1, padding: 16, paddingBottom: 40, gap: 16 }}
        refreshControl={<RefreshControl refreshing={isLoading} onRefresh={() => void load()} tintColor={primary} colors={[primary]} />}
      >
        <HeroCard className="rounded-panel p-0">
          <HeroCard.Body className="gap-3 p-4">
            {status !== 'active' ? (
              <Chip size="sm" variant="soft" color={status === 'completed' ? 'success' : 'default'} className="self-start">
                <Chip.Label>{t(`status.${status}`)}</Chip.Label>
              </Chip>
            ) : null}
            <Text accessibilityRole="header" className="text-xl font-bold text-foreground">{goal.title}</Text>
            {!isOwner && goal.user_name && goal.user_id ? (
              <Pressable accessibilityRole="link" className="min-h-[44px] justify-center self-start active:opacity-60" onPress={() => router.push({ pathname: '/(modals)/member-profile', params: { id: String(goal.user_id) } } as unknown as Href)}>
                <Text className="text-base font-semibold text-foreground underline">{goal.user_name}</Text>
              </Pressable>
            ) : null}
            {goal.description ? <Text className="text-base leading-6 text-foreground">{goal.description}</Text> : null}
            <ContentTranslation contentType="goal" contentId={goal.id} fields={{ title: goal.title, body: goal.description }} />
            <ProgressBar percent={goalPercent(goal)} color={status === 'completed' ? theme.success : primary} label={progress} />
            <Text className="text-base font-semibold text-foreground">{progress}</Text>
            {day ? <Text className="text-sm" style={{ color: overdue ? theme.error : theme.textSecondary }}>{t(overdue ? 'overdueSince' : 'due', { date: formatDueDay(day) })}</Text> : null}
            {isOwner ? <Text className="text-sm text-muted-foreground">{t(goal.is_public ? 'visibility.publicHelp' : 'visibility.privateHelp')}</Text> : null}
            {goal.buddy_name ? <Text className="text-sm text-muted-foreground">{t('buddy', { name: goal.buddy_name })}</Text> : null}
            {isOwner && status === 'active' ? (
              <View className="flex-row flex-wrap gap-2 pt-1">
                <HeroButton className="flex-1" onPress={() => setSheet('checkin')} isDisabled={isBusy} testID="goal-checkin-open">
                  <HeroButton.Label>{t('checkin.title')}</HeroButton.Label>
                </HeroButton>
                <HeroButton className="flex-1" variant="secondary" onPress={markComplete} isDisabled={isBusy} testID="goal-complete">
                  <HeroButton.Label>{t('complete')}</HeroButton.Label>
                </HeroButton>
              </View>
            ) : isOwner ? (
              <HeroButton variant="secondary" isDisabled={isBusy} testID="goal-reopen" onPress={() => void run(async () => { await updateGoalStatus(goalId, 'active'); await load(); }, 'updateError')}>
                <HeroButton.Label>{t('reopen')}</HeroButton.Label>
              </HeroButton>
            ) : null}
          </HeroCard.Body>
        </HeroCard>

        <GoalBuddySection goal={goal} notes={insights?.buddy_notes ?? []} onChanged={() => void load()} />

        {(insights?.checkin_count ?? 0) > 0 || nextCheckin ? (
          <SettingsSection title={t('detail.checkins')}>
            {(insights?.checkin_count ?? 0) > 0 ? <InfoRow label={t('detail.checkinCount')} value={String(insights?.checkin_count)} /> : null}
            {streak > 1 ? <InfoRow label={t('detail.streak')} value={String(streak)} /> : null}
            {bestStreak > streak && bestStreak > 1 ? <InfoRow label={t('detail.bestStreak')} value={String(bestStreak)} /> : null}
            {nextCheckin ? <InfoRow label={t('detail.nextCheckin')} value={nextCheckin} /> : null}
          </SettingsSection>
        ) : null}

        {isOwner && status === 'active' ? (
          <SettingsSection title={t('detail.reminder')}>
            <ChoiceRow
              label={t('detail.reminderQuestion')}
              description={reminder?.next_reminder_at && reminderChoice(reminder) !== 'none' ? t('detail.nextReminder', { date: formatDate(reminder.next_reminder_at) }) : undefined}
            >
              <ChoiceChips
                options={toOptions(REMINDERS, (choice) => t(choice === 'none' ? 'detail.reminderOff' : `frequency.${choice}`)).map((option) => ({ ...option, disabled: isBusy }))}
                selected={reminderChoice(reminder)}
                onSelect={(choice) => { if (choice) saveReminder(choice); }}
                testID="goal-reminder"
              />
            </ChoiceRow>
          </SettingsSection>
        ) : null}

        {milestones.length > 0 ? (
          <HeroCard className="rounded-panel p-0">
            <HeroCard.Body className="gap-3 p-4">
              <Text accessibilityRole="header" className="text-base font-bold text-foreground">{t('detail.milestones')}</Text>
              {milestones.map((milestone) => (
                <View key={milestone.id} className="flex-row items-center gap-3" accessible accessibilityLabel={`${milestone.title}. ${milestone.completed_at ? t('detail.completedOn', { date: formatDate(milestone.completed_at) }) : t('detail.pendingMilestone')}`}>
                  <Ionicons name={milestone.completed_at ? 'checkmark-circle' : 'ellipse-outline'} size={20} color={milestone.completed_at ? theme.success : theme.textMuted} />
                  <Text className="min-w-0 flex-1 text-sm text-foreground">{milestone.title}</Text>
                  {milestone.completed_at ? <Text className="text-xs text-muted-foreground">{formatDate(milestone.completed_at)}</Text> : null}
                </View>
              ))}
            </HeroCard.Body>
          </HeroCard>
        ) : null}

        <HeroCard className="rounded-panel p-0">
          <HeroCard.Body className="gap-3 p-4">
            <Text accessibilityRole="header" className="text-base font-bold text-foreground">{t('detail.history')}</Text>
            {history.failed ? <ErrorState onRetry={() => void load()} isRetrying={isLoading} /> : history.items.length === 0 ? (
              <Text className="text-sm text-muted-foreground">{t('detail.noHistory')}</Text>
            ) : history.items.map((entry) => (
              <View key={entry.id}>
                <Text className="text-sm text-foreground">{entry.description}</Text>
                {typeof entry.data?.note === 'string' && entry.data.note ? <Text className="text-sm leading-5 text-muted-foreground">{entry.data.note}</Text> : null}
                <Text className="text-xs text-muted-foreground">{formatDate(entry.created_at)}</Text>
              </View>
            ))}
            {history.cursor ? (
              <HeroButton variant="ghost" onPress={() => void loadMoreHistory()} isDisabled={isBusy} testID="goal-history-more">
                <HeroButton.Label>{t('common:buttons.loadMore')}</HeroButton.Label>
              </HeroButton>
            ) : null}
          </HeroCard.Body>
        </HeroCard>

        <SourceRepositoryLink />
      </ScrollView>

      {isOwner ? (
        <>
          <ActionSheet
            visible={sheet === 'actions'}
            onClose={() => setSheet(null)}
            actions={[
              { label: t('edit.title'), icon: 'create-outline', onPress: () => setSheet('edit') },
              ...(status === 'active' ? [{ label: t('abandon'), icon: 'pause-circle-outline', onPress: giveUp }] : []),
              { label: t('delete.title'), icon: 'trash-outline', destructive: true, onPress: remove },
            ]}
          />
          <EditGoalSheet goal={goal} visible={sheet === 'edit'} onClose={() => setSheet(null)} onSaved={() => void load()} />
          <GoalCheckinSheet
            goal={goal}
            checkinCount={insights?.checkin_count ?? null}
            visible={sheet === 'checkin'}
            onClose={() => setSheet(null)}
            onSaved={(completed) => {
              showToast({ title: t(completed ? 'completed' : 'checkin.saved'), variant: 'success' });
              void load();
            }}
          />
        </>
      ) : null}
      {confirmDialog}
    </SafeAreaView>
  );
}

function GoalDetailRoute() {
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const { tenant } = useTenant();
  const { user } = useAuth();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  return (
    <ModalErrorBoundary>
      <GoalDetailScreen key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}:${id ?? 'invalid'}`} goalId={Number(id)} />
    </ModalErrorBoundary>
  );
}

export default withRouteGate(GoalDetailRoute, 'goal-detail');
