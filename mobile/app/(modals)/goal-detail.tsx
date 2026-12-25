// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import ContentTranslation from '@/components/ContentTranslation';
import ErrorState from '@/components/ui/ErrorState';
import { parseDecimalInput } from '@/lib/utils/decimal';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@/components/ui/Icon';
import { Card as HeroCard, Surface, Text } from 'heroui-native';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { Chip } from '@/components/ui/StatusChip';
import { useTranslation } from 'react-i18next';

import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import EmptyState from '@/components/ui/EmptyState';
import Input from '@/components/ui/Input';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import SourceRepositoryLink from '@/components/SourceRepositoryLink';
import {
  deleteGoalReminder,
  getGoal,
  getGoalHistory,
  getGoalInsights,
  getGoalReminder,
  setGoalReminder,
  updateGoalProgress,
  type Goal,
  type GoalHistoryEntry,
  type GoalInsights,
  type GoalReminder,
  type GoalReminderFrequency,
} from '@/lib/api/goals';
import { useTheme } from '@/lib/hooks/useTheme';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useAuth } from '@/lib/hooks/useAuth';
import { withAlpha } from '@/lib/utils/color';
import { dateLocale } from '@/lib/utils/dateLocale';
import { describeApiError } from '@/lib/api/describeApiError';
import { ApiResponseError } from '@/lib/api/client';
import { useReadableColour } from '@/lib/theme/accentForeground';
import { withRouteGate } from '@/components/withRouteGate';

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

const REMINDER_FREQUENCIES: GoalReminderFrequency[] = ['daily', 'weekly', 'biweekly', 'monthly'];

function numberOrFallback(value: unknown, fallback = 0) {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(numeric) ? numeric : fallback;
}

function goalTarget(goal: Goal) {
  return numberOrFallback(goal.target_hours, numberOrFallback(goal.target_value));
}

function goalProgress(goal: Goal) {
  return numberOrFallback(goal.progress_hours, numberOrFallback(goal.current_value));
}

function goalPercent(goal: Goal) {
  const explicit = numberOrFallback(goal.progress_percentage, NaN);
  if (Number.isFinite(explicit)) return Math.max(0, Math.min(100, Math.round(explicit)));
  const target = goalTarget(goal);
  return target > 0 ? Math.max(0, Math.min(100, Math.round((goalProgress(goal) / target) * 100))) : 0;
}

function formatDate(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' });
}

function ProgressBar({ percent, color }: { percent: number; color: string }) {
  return (
    <View className="h-2.5 overflow-hidden rounded-full bg-default-200">
      <View className="h-2.5 rounded-full" style={{ width: `${percent}%`, backgroundColor: color }} />
    </View>
  );
}

function InsightTile({
  icon,
  label,
  value,
  tone,
}: {
  icon: IoniconName;
  label: string;
  value: string;
  tone: string;
}) {
  return (
    <Surface variant="secondary" className="min-w-[46%] flex-1 rounded-panel-inner p-3">
      <View className="flex-row items-center gap-2">
        <View className="size-8 items-center justify-center rounded-full" style={{ backgroundColor: withAlpha(tone, 0.14) }}>
          <Ionicons name={icon} size={16} color={tone} />
        </View>
        <View className="min-w-0 flex-1">
          <Text className="text-[11px] font-bold uppercase text-muted-foreground" numberOfLines={1}>{label}</Text>
          <Text className="text-base font-bold text-foreground" numberOfLines={1}>{value}</Text>
        </View>
      </View>
    </Surface>
  );
}

function GoalDetailScreen() {
  const readable = useReadableColour();
  const params = useLocalSearchParams<{ id?: string }>();
  const goalId = Number(Array.isArray(params.id) ? params.id[0] : params.id);
  const { t } = useTranslation(['goals', 'common']);
  const theme = useTheme();
  const primary = usePrimaryColor();
  const { show: showToast } = useAppToast();
  const [goal, setGoal] = useState<Goal | null>(null);
  const [history, setHistory] = useState<GoalHistoryEntry[]>([]);
  const [insights, setInsights] = useState<GoalInsights | null>(null);
  const [reminder, setReminder] = useState<GoalReminder | null>(null);
  const [selectedFrequency, setSelectedFrequency] = useState<GoalReminderFrequency>('weekly');
  const [progressIncrement, setProgressIncrement] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const savingRef = useRef(false);
  const mountedRef = useRef(true);
  const loadVersionRef = useRef(0);

  const [loadError, setLoadError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const version = ++loadVersionRef.current;
    if (!Number.isFinite(goalId) || goalId <= 0) {
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    try {
      const [goalResult, historyResult, insightsResult, reminderResult] = await Promise.allSettled([
        getGoal(goalId),
        getGoalHistory(goalId),
        getGoalInsights(goalId),
        getGoalReminder(goalId),
      ]);
      if (!mountedRef.current || version !== loadVersionRef.current) return;

      if (goalResult.status === 'fulfilled') {
        setGoal(goalResult.value.data);
        setLoadError(null);
      } else {
        // allSettled never throws, so the catch below never ran and a timeout read as
        // "Goal not found" with no retry (audit 2026-09-05, S2-07).
        setLoadError(describeApiError(goalResult.reason, t('detail.loadError')));
      }
      if (historyResult.status === 'fulfilled') setHistory(historyResult.value.data ?? []);
      if (insightsResult.status === 'fulfilled') setInsights(insightsResult.value.data);
      if (reminderResult.status === 'fulfilled') {
        const nextReminder = reminderResult.value.data;
        setReminder(nextReminder);
        if (nextReminder?.frequency) setSelectedFrequency(nextReminder.frequency);
      }
    } catch (err) {
      if (!mountedRef.current || version !== loadVersionRef.current) return;
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.loadError')), variant: 'danger' });
    } finally {
      if (mountedRef.current && version === loadVersionRef.current) setIsLoading(false);
    }
  }, [goalId, t, showToast]);

  useEffect(() => {
    mountedRef.current = true;
    void load();
    return () => {
      mountedRef.current = false;
      loadVersionRef.current += 1;
    };
  }, [load]);

  const percent = goal ? goalPercent(goal) : 0;
  const target = goal ? goalTarget(goal) : 0;
  const current = goal ? goalProgress(goal) : 0;
  const dueDate = goal ? formatDate(goal.due_date ?? goal.deadline) : null;
  const reminderEnabled = Boolean(reminder && reminder.enabled !== false && reminder.enabled !== 0);
  const milestones = insights?.milestones ?? [];
  const completedMilestones = milestones.filter((milestone) => milestone.completed_at).length;

  const summaryTiles = useMemo(() => {
    if (!goal) return [];
    return [
      { icon: 'analytics-outline' as const, label: t('detail.summary.progress'), value: t('percent', { percent }), tone: primary },
      { icon: 'checkmark-done-outline' as const, label: t('detail.summary.checkins'), value: String(insights?.checkin_count ?? 0), tone: theme.success },
      { icon: 'flame-outline' as const, label: t('detail.summary.streak'), value: String(insights?.streak_count ?? goal.streak_count ?? 0), tone: '#f59e0b' },
      { icon: 'flag-outline' as const, label: t('detail.summary.milestones'), value: `${completedMilestones}/${milestones.length || insights?.milestone_count || 0}`, tone: '#8b5cf6' },
    ];
  }, [completedMilestones, goal, insights, milestones.length, percent, primary, t, theme.success]);

  /*
    🔴 Progress could only ever go UP. `increment <= 0` returned early and the button
    was disabled below zero, so a member who logged five hours by mistake, or logged the
    same session twice, had no way to correct it from the phone — the goal simply stayed
    wrong, and at a high enough number the server marked it complete.

    The server has always accepted a negative: `GoalService::incrementProgress` does
    `current + increment` with no sign check. It also does no floor check, so it would
    happily store a negative total — which is why the clamp below is on this side.
    Audit 2026-09-07, fixed 2026-09-08.
  */
  async function handleProgressSave() {
    if (savingRef.current) return;
    const requested = parseDecimalInput(progressIncrement) ?? Number.NaN;
    if (!goal || !Number.isFinite(requested) || requested === 0) return;

    // Never let a correction drive the recorded total below zero: the server stores
    // whatever it is sent, and a goal at "-3 hours" is worse than the mistake.
    const currentValue = numberOrFallback(goal.progress_hours, numberOrFallback(goal.current_value));
    const increment = requested < 0 ? Math.max(requested, -currentValue) : requested;
    if (increment === 0) return;
    const desiredValue = currentValue + increment;

    savingRef.current = true;
    setIsSaving(true);
    try {
      const result = await updateGoalProgress(goal.id, increment, currentValue, desiredValue);
      if (!mountedRef.current) return;
      setGoal(result.data);
      setProgressIncrement('');
      await load();
    } catch (err) {
      if (!mountedRef.current) return;
      if (err instanceof ApiResponseError && err.status === 0) {
        try {
          const latest = await getGoal(goal.id);
          if (Math.abs(goalProgress(latest.data) - desiredValue) < 0.000001) {
            if (mountedRef.current) {
              setGoal(latest.data);
              setProgressIncrement('');
            }
            return;
          }
        } catch {
          // Keep the original indeterminate transport error when readback fails.
        }
      }
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.progressError')), variant: 'danger' });
    } finally {
      savingRef.current = false;
      if (mountedRef.current) setIsSaving(false);
    }
  }

  function isFiniteNonZero(value: number | null): boolean {
    return value !== null && Number.isFinite(value) && value !== 0;
  }

  async function handleReminderSave(enabled: boolean) {
    if (!goal || savingRef.current) return;
    savingRef.current = true;
    setIsSaving(true);
    try {
      if (!enabled) {
        await deleteGoalReminder(goal.id);
        if (!mountedRef.current) return;
        setReminder(null);
      } else {
        const result = await setGoalReminder(goal.id, { frequency: selectedFrequency, enabled: true });
        if (!mountedRef.current) return;
        setReminder(result.data);
      }
    } catch (err) {
      if (!mountedRef.current) return;
      if (err instanceof ApiResponseError && err.status === 0) {
        try {
          const latest = (await getGoalReminder(goal.id)).data;
          const matches = enabled
            ? Boolean(latest && latest.enabled !== false && latest.enabled !== 0 && latest.frequency === selectedFrequency)
            : latest === null || latest.enabled === false || latest.enabled === 0;
          if (matches) {
            if (mountedRef.current) setReminder(latest);
            return;
          }
        } catch {
          // Preserve the original transport error when canonical reminder readback fails.
        }
      }
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.reminderError')), variant: 'danger' });
    } finally {
      savingRef.current = false;
      if (mountedRef.current) setIsSaving(false);
    }
  }

  if (isLoading) {
    return (
      <ModalErrorBoundary>
        <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
          <AppTopBar title={t('detail.title')} backLabel={t('common:buttons.back')} fallbackHref="/(modals)/goals" />
          <LoadingSpinner />
        </SafeAreaView>
      </ModalErrorBoundary>
    );
  }

  if (!goal) {
    return (
      <ModalErrorBoundary>
        <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
          <AppTopBar title={t('detail.title')} backLabel={t('common:buttons.back')} fallbackHref="/(modals)/goals" />
          {loadError ? (
            <ErrorState subtitle={loadError} onRetry={() => void load()} isRetrying={isLoading} />
          ) : (
            <EmptyState icon="flag-outline" title={t('detail.notFound')} subtitle={t('detail.notFoundHint')} />
          )}
        </SafeAreaView>
      </ModalErrorBoundary>
    );
  }

  return (
    <ModalErrorBoundary>
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
        <AppTopBar title={t('detail.title')} backLabel={t('common:buttons.back')} fallbackHref="/(modals)/goals" />
        <ScrollView
          // iOS only: without it the keyboard covers the fields below. Android is already
          // covered by the manifest's windowSoftInputMode="adjustResize". Audit 2026-09-09.
          automaticallyAdjustKeyboardInsets style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ flexGrow: 1, padding: 16, paddingBottom: 40, gap: 12 }}>
          <HeroCard className="overflow-hidden rounded-panel p-0">
            <View className="h-1.5" style={{ backgroundColor: primary }} />
            <HeroCard.Body className="gap-4 p-4">
              <View className="flex-row items-start gap-3">
                <View className="size-12 items-center justify-center rounded-2xl" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
                  <Ionicons name={goal.status === 'completed' ? 'checkmark-circle-outline' : 'flag-outline'} size={24} color={primary} />
                </View>
                <View className="min-w-0 flex-1">
                  <Chip size="sm" variant="soft" color={goal.status === 'completed' ? 'success' : 'accent'}>
                    <Chip.Label>{t(`status.${goal.status}`)}</Chip.Label>
                  </Chip>
                  <Text className="mt-2 text-2xl font-bold text-foreground">{goal.title}</Text>
                  {goal.description ? <Text className="text-sm leading-5 text-muted-foreground">{goal.description}</Text> : null}
                  <ContentTranslation contentType="goal" contentId={goal.id} fields={{ title: goal.title, body: goal.description }} />
                </View>
              </View>

              <View className="gap-2">
                <View className="flex-row items-center justify-between">
                  <Text className="text-xs font-bold uppercase text-muted-foreground">
                    {target > 0 ? t('progress', { current, target }) : t('noTarget', { current })}
                  </Text>
                  <Text className="text-sm font-bold" style={{ color: readable(primary) }}>{t('percent', { percent })}</Text>
                </View>
                <ProgressBar percent={percent} color={primary} />
              </View>

              <View className="flex-row flex-wrap gap-2">
                {dueDate ? (
                  <Chip size="sm" variant="secondary" color="default">
                    <Ionicons name="calendar-outline" size={12} color={theme.textMuted} />
                    <Chip.Label>{t('due', { date: dueDate })}</Chip.Label>
                  </Chip>
                ) : null}
                {goal.buddy_name ? (
                  <Chip size="sm" variant="secondary" color="default">
                    <Ionicons name="people-outline" size={12} color={theme.textMuted} />
                    <Chip.Label>{t('buddy', { name: goal.buddy_name })}</Chip.Label>
                  </Chip>
                ) : null}
                {goal.is_public ? (
                  <Chip size="sm" variant="secondary" color="default">
                    <Ionicons name="globe-outline" size={12} color={theme.textMuted} />
                    <Chip.Label>{t('visibility.public')}</Chip.Label>
                  </Chip>
                ) : null}
              </View>
            </HeroCard.Body>
          </HeroCard>

          <HeroCard className="rounded-panel p-0">
            <HeroCard.Body className="gap-3 p-4">
              <Text className="text-base font-bold text-foreground">{t('detail.insights')}</Text>
              <View className="flex-row flex-wrap gap-3">
                {summaryTiles.map((tile) => <InsightTile key={tile.label} {...tile} />)}
              </View>
            </HeroCard.Body>
          </HeroCard>

          {goal.is_owner ? (
            <HeroCard className="rounded-panel p-0">
              <HeroCard.Body className="gap-3 p-4">
                <Text className="text-base font-bold text-foreground">{t('detail.progressUpdate')}</Text>
                <Input
                  label={t('detail.progressIncrement')}
                  value={progressIncrement}
                  onChangeText={setProgressIncrement}
                  editable={!isSaving}
                  /*
                    🔴 `decimal-pad` has no minus key on iOS. A field that accepts a
                    correction the keyboard cannot type is not a correction at all.
                  */
                  keyboardType="numbers-and-punctuation"
                  placeholder={t('detail.progressPlaceholder')}
                  testID="goal-progress-input"
                />
                <Text className="text-xs text-muted-foreground">
                  {t('detail.progressCorrectionHint')}
                </Text>
                <HeroButton
                  variant="primary"
                  testID="goal-progress-save"
                  onPress={handleProgressSave}
                  isDisabled={isSaving || !isFiniteNonZero(parseDecimalInput(progressIncrement))}
                >
                  <HeroButton.Label>{isSaving ? t('detail.saving') : t('detail.saveProgress')}</HeroButton.Label>
                </HeroButton>
              </HeroCard.Body>
            </HeroCard>
          ) : null}

          <HeroCard className="rounded-panel p-0">
            <HeroCard.Body className="gap-3 p-4">
              <View className="flex-row items-center justify-between gap-3">
                <View className="min-w-0 flex-1">
                  <Text className="text-base font-bold text-foreground">{t('detail.reminder')}</Text>
                  <Text className="text-xs text-muted-foreground">{reminderEnabled ? t('detail.reminderOn') : t('detail.reminderOff')}</Text>
                </View>
                <HeroButton size="sm" variant={reminderEnabled ? 'tertiary' : 'primary'} onPress={() => void handleReminderSave(!reminderEnabled)} isDisabled={isSaving}>
                  <HeroButton.Label>{reminderEnabled ? t('detail.disableReminder') : t('detail.enableReminder')}</HeroButton.Label>
                </HeroButton>
              </View>
              <View className="flex-row flex-wrap gap-2">
                {REMINDER_FREQUENCIES.map((frequency) => (
                  <HeroButton
                    key={frequency}
                    size="sm"
                    variant={selectedFrequency === frequency ? 'primary' : 'secondary'}
                    onPress={() => setSelectedFrequency(frequency)}
                    isDisabled={isSaving}
                  >
                    <HeroButton.Label>{t(`detail.frequency.${frequency}`)}</HeroButton.Label>
                  </HeroButton>
                ))}
              </View>
              {reminder?.next_reminder_at ? (
                <Text className="text-xs text-muted-foreground">{t('detail.nextReminder', { date: formatDate(reminder.next_reminder_at) ?? '' })}</Text>
              ) : null}
            </HeroCard.Body>
          </HeroCard>

          <HeroCard className="rounded-panel p-0">
            <HeroCard.Body className="gap-3 p-4">
              <Text className="text-base font-bold text-foreground">{t('detail.milestones')}</Text>
              {milestones.length === 0 ? (
                <Text className="text-sm text-muted-foreground">{t('detail.noMilestones')}</Text>
              ) : milestones.map((milestone) => (
                <Surface key={milestone.id} variant="secondary" className="rounded-panel-inner px-3 py-3">
                  <View className="flex-row items-center gap-3">
                    <Ionicons name={milestone.completed_at ? 'checkmark-circle-outline' : 'ellipse-outline'} size={20} color={milestone.completed_at ? theme.success : theme.textMuted} />
                    <View className="min-w-0 flex-1">
                      <Text className="text-sm font-semibold text-foreground">{milestone.title}</Text>
                      <Text className="text-xs text-muted-foreground">
                        {milestone.completed_at
                          ? t('detail.completedOn', { date: formatDate(milestone.completed_at) ?? '' })
                          : t('detail.pendingMilestone')}
                      </Text>
                    </View>
                  </View>
                </Surface>
              ))}
            </HeroCard.Body>
          </HeroCard>

          <HeroCard className="rounded-panel p-0">
            <HeroCard.Body className="gap-3 p-4">
              <Text className="text-base font-bold text-foreground">{t('detail.history')}</Text>
              {history.length === 0 ? (
                <Text className="text-sm text-muted-foreground">{t('detail.noHistory')}</Text>
              ) : history.slice(0, 8).map((entry) => (
                <Surface key={entry.id} variant="secondary" className="rounded-panel-inner px-3 py-3">
                  <View className="flex-row items-start gap-3">
                    <View className="mt-0.5 size-8 items-center justify-center rounded-full" style={{ backgroundColor: withAlpha(primary, 0.12) }}>
                      <Ionicons name="time-outline" size={16} color={primary} />
                    </View>
                    <View className="min-w-0 flex-1">
                      <Text className="text-sm font-semibold text-foreground">{entry.description}</Text>
                      <Text className="text-xs text-muted-foreground">{formatDate(entry.created_at)}</Text>
                    </View>
                  </View>
                </Surface>
              ))}
            </HeroCard.Body>
          </HeroCard>

          <SourceRepositoryLink />
        </ScrollView>
      </SafeAreaView>
    </ModalErrorBoundary>
  );
}

function GoalDetailRoute() {
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const { tenant } = useTenant();
  const { user } = useAuth();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  return <GoalDetailScreen key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}:${id ?? 'invalid'}`} />;
}

export default withRouteGate(GoalDetailRoute, 'goal-detail');
