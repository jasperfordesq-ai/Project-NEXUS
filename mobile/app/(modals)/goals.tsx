// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import KeyboardAvoidingView from '@/components/ui/KeyboardAvoidingView';
import ErrorState from '@/components/ui/ErrorState';
import { parseDecimalInput } from '@/lib/utils/decimal';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  FlatList,
  Platform,
  RefreshControl,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, type Href } from 'expo-router';
import { Ionicons } from '@/components/ui/Icon';
import { Card as HeroCard, Spinner, Surface } from 'heroui-native';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { Chip } from '@/components/ui/StatusChip';
import * as Haptics from '@/lib/haptics';
import { useTranslation } from 'react-i18next';

import {
  completeGoal,
  createGoal,
  createGoalFromTemplate,
  getGoalTemplateCategories,
  getGoalTemplates,
  getGoals,
  updateGoalStatus,
  type Goal,
  type GoalTemplate,
} from '@/lib/api/goals';
import { useApi } from '@/lib/hooks/useApi';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useAuth } from '@/lib/hooks/useAuth';
import { useTheme } from '@/lib/hooks/useTheme';
import { withAlpha , contrastText } from '@/lib/utils/color';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import { useConfirm } from '@/components/ui/useConfirm';
import EmptyState from '@/components/ui/EmptyState';
import BottomSheet from '@/components/ui/BottomSheet';
import Input from '@/components/ui/Input';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import DraftStorageWarning from '@/components/ui/DraftStorageWarning';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import { dateLocale } from '@/lib/utils/dateLocale';
import { describeApiError } from '@/lib/api/describeApiError';
import { withRouteGate } from '@/components/withRouteGate';
import { completeGoalCreationOperation, reserveGoalCreationOperation } from '@/lib/goalCreationOperation';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import {
  clearCreationDraft,
  loadCreationDraft,
  saveCreationDraft,
  type CreationDraftScope,
} from '@/lib/creationDraftStore';
import { useReadableColour } from '@/lib/theme/accentForeground';

interface GoalCreationDraft {
  title: string;
  description: string;
  targetValue: string;
}

function isGoalCreationDraft(value: unknown): value is GoalCreationDraft {
  if (!value || typeof value !== 'object') return false;
  const draft = value as Partial<GoalCreationDraft>;
  return typeof draft.title === 'string'
    && typeof draft.description === 'string'
    && typeof draft.targetValue === 'string';
}

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];
type ApiGoal = Goal & {
  target_value?: number | string | null;
  current_value?: number | string | null;
  deadline?: string | null;
  progress_percentage?: number | string | null;
  is_public?: boolean;
  is_owner?: boolean;
  buddy_name?: string | null;
  streak_count?: number | null;
};

function numberOrFallback(value: unknown, fallback = 0) {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(numeric) ? numeric : fallback;
}

function getGoalTarget(goal: ApiGoal) {
  return numberOrFallback(goal.target_hours, numberOrFallback(goal.target_value));
}

function getGoalProgress(goal: ApiGoal) {
  return numberOrFallback(goal.progress_hours, numberOrFallback(goal.current_value));
}

function getGoalProgressPercent(goal: ApiGoal) {
  const explicit = numberOrFallback(goal.progress_percentage, NaN);
  if (Number.isFinite(explicit)) {
    return Math.max(0, Math.min(100, Math.round(explicit)));
  }
  const target = getGoalTarget(goal);
  return target > 0 ? Math.max(0, Math.min(100, Math.round((getGoalProgress(goal) / target) * 100))) : 0;
}

function getGoalDueDate(goal: ApiGoal) {
  return goal.due_date ?? goal.deadline ?? null;
}

function getTemplateTarget(template: GoalTemplate) {
  return numberOrFallback(template.target_value, numberOrFallback(template.default_target_value, 0));
}

function statusTone(goal: ApiGoal, primary: string, theme: ReturnType<typeof useTheme>) {
  if (goal.status === 'completed') return theme.success;
  if (goal.status === 'abandoned') return theme.textMuted;
  return primary;
}

function StatusChip({
  goal,
  primary,
  theme,
  t,
}: {
  goal: ApiGoal;
  primary: string;
  theme: ReturnType<typeof useTheme>;
  t: (key: string) => string;
}) {
  const tone = statusTone(goal, primary, theme);
  const icon: IoniconName =
    goal.status === 'completed' ? 'checkmark-circle-outline' :
    goal.status === 'abandoned' ? 'close-circle-outline' :
    'flag-outline';

  return (
    <Chip size="sm" variant="secondary" color={goal.status === 'completed' ? 'success' : 'default'}>
      <Ionicons name={icon} size={12} color={tone} />
      <Chip.Label>{t(`status.${goal.status}`)}</Chip.Label>
    </Chip>
  );
}

function ProgressBar({
  percent,
  color,
}: {
  percent: number;
  color: string;
}) {
  return (
    <View className="h-2.5 overflow-hidden rounded-full bg-default-200">
      <View className="h-2.5 rounded-full" style={{ width: `${percent}%`, backgroundColor: color }} />
    </View>
  );
}

function StatTile({
  icon,
  label,
  value,
  tone,
  theme,
}: {
  icon: IoniconName;
  label: string;
  value: string;
  tone: string;
  theme: ReturnType<typeof useTheme>;
}) {
  return (
    <Surface variant="secondary" className="min-w-[46%] flex-1 gap-2 rounded-panel-inner p-3">
      <View className="flex-row items-center gap-2">
        <View className="size-8 items-center justify-center rounded-full" style={{ backgroundColor: withAlpha(tone, 0.14) }}>
          <Ionicons name={icon} size={16} color={tone} />
        </View>
        <Text className="flex-1 text-[11px] font-semibold uppercase text-muted-foreground" numberOfLines={1}>
          {label}
        </Text>
      </View>
      <Text className="text-lg font-bold" style={{ color: theme.text }} numberOfLines={1}>
        {value}
      </Text>
    </Surface>
  );
}

function GoalsHero({
  goals,
  primary,
  theme,
  t,
}: {
  goals: ApiGoal[];
  primary: string;
  theme: ReturnType<typeof useTheme>;
  t: (key: string, opts?: Record<string, unknown>) => string;
}) {
  const readable = useReadableColour();
  const activeGoals = goals.filter((goal) => goal.status === 'active').length;
  const completedGoals = goals.filter((goal) => goal.status === 'completed').length;
  const totalProgress = goals.length > 0
    ? Math.round(goals.reduce((sum, goal) => sum + getGoalProgressPercent(goal), 0) / goals.length)
    : 0;

  return (
    <HeroCard className="gap-5 overflow-hidden rounded-panel p-0">
      <View className="h-1.5" style={{ backgroundColor: primary }} />
      <HeroCard.Body className="gap-5 p-4 pt-0">
        <View className="flex-row items-start gap-3">
          <View className="size-12 items-center justify-center rounded-2xl" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
            <Ionicons name="flag-outline" size={24} color={primary} />
          </View>
          <View className="min-w-0 flex-1 gap-1">
            <Text className="text-xs font-semibold uppercase text-muted-foreground">
              {t('heroEyebrow')}
            </Text>
            <Text className="text-2xl font-bold text-foreground" numberOfLines={1}>
              {t('title')}
            </Text>
            <Text className="text-sm text-muted-foreground">
              {t('subtitle')}
            </Text>
          </View>
        </View>

        <View className="gap-2">
          <View className="flex-row items-center justify-between">
            <Text className="text-xs font-semibold uppercase text-muted-foreground">
              {t('stats.averageProgress')}
            </Text>
            <Text className="text-sm font-bold" style={{ color: readable(primary) }}>
              {t('percent', { percent: totalProgress })}
            </Text>
          </View>
          <ProgressBar percent={totalProgress} color={primary} />
        </View>

        <View className="flex-row flex-wrap gap-3">
          <StatTile icon="flag-outline" label={t('stats.active')} value={String(activeGoals)} tone={primary} theme={theme} />
          <StatTile icon="checkmark-circle-outline" label={t('stats.completed')} value={String(completedGoals)} tone={theme.success} theme={theme} />
          <StatTile icon="layers-outline" label={t('stats.total')} value={String(goals.length)} tone="#f59e0b" theme={theme} />
          <StatTile icon="sparkles-outline" label={t('stats.momentum')} value={goals.length > 0 ? t('momentumOn') : t('momentumEmpty')} tone="#8b5cf6" theme={theme} />
        </View>
      </HeroCard.Body>
    </HeroCard>
  );
}

function GoalCard({
  goal,
  primary,
  theme,
  t,
  onComplete,
  onAbandon,
  isPending,
}: {
  goal: ApiGoal;
  primary: string;
  theme: ReturnType<typeof useTheme>;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onComplete: (id: number) => void;
  onAbandon: (id: number) => void;
  isPending: boolean;
}) {
  const readable = useReadableColour();
  const { confirm, confirmDialog } = useConfirm();
  const target = getGoalTarget(goal);
  const current = getGoalProgress(goal);
  const percent = getGoalProgressPercent(goal);
  const tone = statusTone(goal, primary, theme);
  const dueDate = getGoalDueDate(goal);
  const dueDateStr = dueDate
    ? new Date(dueDate).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' })
    : null;
  const openDetail = () => {
    router.push({ pathname: '/(modals)/goal-detail', params: { id: String(goal.id) } } as unknown as Href);
  };

  function handleAbandon() {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    confirm({
      title: t('abandonTitle'),
      message: t('abandonMessage'),
      confirmLabel: t('abandon'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: () => onAbandon(goal.id),
    });
  }

  return (
    <>
    <HeroCard className="rounded-panel p-0" accessible accessibilityLabel={goal.title}>
      <HeroCard.Body className="gap-4 p-4">
        <View className="flex-row items-start gap-3">
          <View className="size-11 items-center justify-center rounded-2xl" style={{ backgroundColor: withAlpha(tone, 0.14) }}>
            <Ionicons name={goal.status === 'completed' ? 'checkmark-outline' : 'flag-outline'} size={22} color={tone} />
          </View>
          <View className="min-w-0 flex-1 gap-1">
            <View className="flex-row items-start justify-between gap-2">
              <Text className="min-w-0 flex-1 text-base font-semibold text-foreground" numberOfLines={2}>
                {goal.title}
              </Text>
              <StatusChip goal={goal} primary={primary} theme={theme} t={t} />
            </View>
            {goal.description ? (
              <Text className="text-sm text-muted-foreground" numberOfLines={3}>
                {goal.description}
              </Text>
            ) : null}
          </View>
        </View>

        <View className="gap-2">
          <View className="flex-row items-center justify-between">
            <Text className="text-xs font-semibold uppercase text-muted-foreground">
              {target > 0 ? t('progress', { current, target }) : t('noTarget', { current })}
            </Text>
            <Text className="text-xs font-bold" style={{ color: readable(tone) }}>
              {t('percent', { percent })}
            </Text>
          </View>
          <ProgressBar percent={percent} color={tone} />
        </View>

        <View className="flex-row flex-wrap gap-2">
          {dueDateStr ? (
            <Chip size="sm" variant="secondary" color="default">
              <Ionicons name="calendar-outline" size={12} color={theme.textMuted} />
              <Chip.Label>{t('due', { date: dueDateStr })}</Chip.Label>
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

        {goal.status === 'active' ? (
          <HeroCard.Footer className="gap-2 p-0 pt-1">
            <HeroButton
              className="flex-1"
              size="sm"
              variant="secondary"
              isDisabled={isPending}
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                onComplete(goal.id);
              }}
            >
              <Ionicons name="checkmark-outline" size={15} color={theme.success} />
              <HeroButton.Label>{t('complete')}</HeroButton.Label>
            </HeroButton>
            <HeroButton className="flex-1" size="sm" variant="secondary" onPress={openDetail}>
              <Ionicons name="open-outline" size={15} color={primary} />
              <HeroButton.Label>{t('details')}</HeroButton.Label>
            </HeroButton>
            <HeroButton className="flex-1" size="sm" variant="tertiary" onPress={handleAbandon} isDisabled={isPending}>
              <Ionicons name="close-outline" size={15} color={theme.textMuted} />
              <HeroButton.Label>{t('abandon')}</HeroButton.Label>
            </HeroButton>
          </HeroCard.Footer>
        ) : (
          <HeroCard.Footer className="p-0 pt-1">
            <HeroButton className="flex-1" size="sm" variant="secondary" onPress={openDetail}>
              <Ionicons name="open-outline" size={15} color={primary} />
              <HeroButton.Label>{t('details')}</HeroButton.Label>
            </HeroButton>
          </HeroCard.Footer>
        )}
      </HeroCard.Body>
    </HeroCard>
    {confirmDialog}
    </>
  );
}

/**
 * The goal composer, as a bottom sheet.
 *
 * 🔴 Reproduced on the emulator on 2026-09-09 after the owner reported it as "completely
 * malfunctioning": the sheet opened with the keyboard up on the title field, the
 * description and target fields sat under the keyboard, and the Cancel / Create buttons
 * were not on screen AT ALL — `HeroCard.Footer` has no `flex-row`, so two `flex-1` buttons
 * in a column collapsed to zero height. There was no scroll container either, so nothing
 * the member did could reach them. The sheet is now `scrollable` and the actions live in
 * its sticky footer, which stays above the keyboard however far the form is scrolled.
 */
function CreateGoalSheet({
  visible,
  theme,
  t,
  onCreated,
  onCancel,
  onDraftStateChange,
  onDraftRestored,
  draftScope,
  discardVersion,
}: {
  visible: boolean;
  theme: ReturnType<typeof useTheme>;
  t: (key: string) => string;
  onCreated: (goal: Goal) => void;
  onCancel: () => void;
  onDraftStateChange: (state: { isDirty: boolean; isSaving: boolean }) => void;
  onDraftRestored: () => void;
  draftScope: CreationDraftScope;
  discardVersion: number;
}) {
  const { show: showToast } = useAppToast();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [targetValue, setTargetValue] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [draftStorageFailed, setDraftStorageFailed] = useState(false);
  const submittingRef = useRef(false);
  const mountedRef = useRef(true);
  const draftHydratedRef = useRef(false);
  const draftEditedRef = useRef(false);
  const draftSaveEnabledRef = useRef(false);
  const initialDiscardRef = useRef(true);
  const screenFocusedRef = useRef(false);
  const onDraftRestoredRef = useRef(onDraftRestored);
  const draftSnapshotRef = useRef<GoalCreationDraft>({ title: '', description: '', targetValue: '' });
  const isDirty = title.trim() !== '' || description.trim() !== '' || targetValue.trim() !== '';

  useEffect(() => () => { mountedRef.current = false; }, []);
  useFocusEffect(useCallback(() => {
    screenFocusedRef.current = true;
    return () => { screenFocusedRef.current = false; };
  }, []));
  useEffect(() => { onDraftRestoredRef.current = onDraftRestored; }, [onDraftRestored]);
  draftSnapshotRef.current = { title, description, targetValue };

  const persistDraft = useCallback(async () => {
    const saved = await saveCreationDraft(draftScope, draftSnapshotRef.current);
    if (mountedRef.current) setDraftStorageFailed(!saved);
    return saved;
  }, [draftScope]);
  const clearDraft = useCallback(async () => {
    const cleared = await clearCreationDraft(draftScope);
    if (mountedRef.current) setDraftStorageFailed(!cleared);
    return cleared;
  }, [draftScope]);

  useEffect(() => {
    let active = true;
    setDraftStorageFailed(false);
    void loadCreationDraft<GoalCreationDraft>(draftScope).then((restored) => {
      if (!active || draftEditedRef.current || !isGoalCreationDraft(restored)) return;
      if (!restored.title.trim() && !restored.description.trim() && !restored.targetValue.trim()) return;
      setTitle(restored.title);
      setDescription(restored.description);
      setTargetValue(restored.targetValue);
      draftSaveEnabledRef.current = true;
      onDraftRestoredRef.current();
    }).finally(() => {
      if (active) draftHydratedRef.current = true;
    });
    return () => { active = false; };
  }, [draftScope]);

  useEffect(() => {
    onDraftStateChange({ isDirty, isSaving: submitting });
  }, [isDirty, onDraftStateChange, submitting]);
  useEffect(() => {
    if (initialDiscardRef.current) {
      initialDiscardRef.current = false;
      return;
    }
    draftEditedRef.current = true;
    draftSaveEnabledRef.current = false;
    setTitle('');
    setDescription('');
    setTargetValue('');
  }, [discardVersion, draftScope]);

  useEffect(() => {
    if (!draftHydratedRef.current) return;
    const timer = setTimeout(() => {
      if (isDirty && draftSaveEnabledRef.current && screenFocusedRef.current) void persistDraft();
      else if (!isDirty) void clearDraft();
    }, 400);
    return () => clearTimeout(timer);
  }, [clearDraft, description, draftScope, isDirty, persistDraft, targetValue, title]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active' && screenFocusedRef.current && draftHydratedRef.current && draftSaveEnabledRef.current && isDirty) {
        void persistDraft();
      }
    });
    return () => subscription.remove();
  }, [draftScope, isDirty, persistDraft]);

  async function handleSubmit() {
    if (submittingRef.current) return;
    const trimmedTitle = title.trim();
    if (!trimmedTitle) return;

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const parsed = targetValue.trim() !== '' ? (parseDecimalInput(targetValue) ?? Number.NaN) : undefined;
      const payload = {
        title: trimmedTitle,
        ...(description.trim() ? { description: description.trim() } : {}),
        ...(parsed !== undefined && Number.isFinite(parsed) ? { target_value: parsed } : {}),
      };
      const operation = await reserveGoalCreationOperation(JSON.stringify(['goal', payload]));
      const result = await createGoal(payload, operation.key);
      draftSaveEnabledRef.current = false;
      const cleared = await clearDraft();
      if (!cleared) {
        draftSaveEnabledRef.current = true;
        showToast({ title: t('common:draftStorage.title'), description: t('common:draftStorage.message'), variant: 'warning' });
        return;
      }
      await completeGoalCreationOperation(operation);
      if (!mountedRef.current) return;
      onCreated(result.data);
      setTitle('');
      setDescription('');
      setTargetValue('');
    } catch (err) {
      if (!mountedRef.current) return;
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('create.error')), variant: 'danger' });
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setSubmitting(false);
    }
  }

  return (
    <BottomSheet
      visible={visible}
      onClose={() => {
        onCancel();
      }}
      snapPoints={['75%', '92%']}
      title={t('create.title')}
      scrollable
      dismissible={!isDirty && !submitting}
      testID="goal-composer"
      footer={
        <View className="flex-row gap-2">
          <HeroButton className="flex-1" variant="tertiary" onPress={onCancel} isDisabled={submitting} testID="goal-composer-cancel">
            <HeroButton.Label>{t('common:buttons.cancel')}</HeroButton.Label>
          </HeroButton>
          <HeroButton
            className="flex-[2]"
            variant="primary"
            onPress={() => void handleSubmit()}
            isDisabled={submitting || !title.trim()}
            testID="goal-composer-submit"
          >
            {submitting ? <Spinner size="sm" /> : null}
            <HeroButton.Label>{t('create.submit')}</HeroButton.Label>
          </HeroButton>
        </View>
      }
    >
      <View className="gap-4 py-3">
        <DraftStorageWarning visible={draftStorageFailed} testID="goal-draft-storage-warning" />
        <Text className="text-sm leading-5 text-muted-foreground">{t('create.subtitle')}</Text>

        <Input
          label={t('create.titleLabel')}
          style={{ color: theme.text }}
          placeholder={t('create.titlePlaceholder')}
          placeholderTextColor={theme.textMuted}
          value={title}
          onChangeText={(value) => {
            draftEditedRef.current = true;
            draftSaveEnabledRef.current = true;
            setTitle(value);
          }}
          editable={!submitting}
          returnKeyType="next"
          containerClassName="mb-0"
        />

        <Input
          label={t('create.descriptionLabel')}
          style={{ color: theme.text, minHeight: 82, textAlignVertical: 'top' }}
          placeholder={t('create.descriptionPlaceholder')}
          placeholderTextColor={theme.textMuted}
          value={description}
          onChangeText={(value) => {
            draftEditedRef.current = true;
            draftSaveEnabledRef.current = true;
            setDescription(value);
          }}
          editable={!submitting}
          multiline
          containerClassName="mb-0"
        />

        <Input
          label={t('create.targetHoursLabel')}
          style={{ color: theme.text }}
          placeholder={t('create.targetPlaceholder')}
          placeholderTextColor={theme.textMuted}
          value={targetValue}
          onChangeText={(value) => {
            draftEditedRef.current = true;
            draftSaveEnabledRef.current = true;
            setTargetValue(value);
          }}
          editable={!submitting}
          keyboardType="decimal-pad"
          returnKeyType="done"
          containerClassName="mb-0"
        />
      </View>
    </BottomSheet>
  );
}

function GoalTemplatesPanel({
  primary,
  theme,
  t,
  onCreated,
}: {
  primary: string;
  theme: ReturnType<typeof useTheme>;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onCreated: (goal: Goal) => void;
}) {
  const { show: showToast } = useAppToast();
  const [templates, setTemplates] = useState<GoalTemplate[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creatingFromId, setCreatingFromId] = useState<number | null>(null);
  const creatingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    let mounted = true;
    mountedRef.current = true;

    async function loadTemplates() {
      setIsLoading(true);
      setError(null);
      try {
        const [templatesResponse, categoriesResponse] = await Promise.all([
          getGoalTemplates(),
          getGoalTemplateCategories(),
        ]);
        if (!mounted) return;
        setTemplates(templatesResponse.data ?? []);
        setCategories(categoriesResponse.data ?? []);
      } catch {
        if (mounted) setError(t('templates.loadError'));
      } finally {
        if (mounted) setIsLoading(false);
      }
    }

    void loadTemplates();
    return () => {
      mounted = false;
      mountedRef.current = false;
    };
    // Keep the template load tied to panel mount. Test/runtime i18n functions can change identity between renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const visibleTemplates = selectedCategory
    ? templates.filter((template) => template.category === selectedCategory)
    : templates;

  async function applyTemplate(template: GoalTemplate) {
    if (creatingRef.current) return;
    creatingRef.current = true;
    setCreatingFromId(template.id);
    try {
      const operation = await reserveGoalCreationOperation(JSON.stringify(['template', template.id]));
      const result = await createGoalFromTemplate(template.id, operation.key);
      await completeGoalCreationOperation(operation);
      if (!mountedRef.current) return;
      onCreated(result.data);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      if (!mountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('templates.createError')), variant: 'danger' });
    } finally {
      creatingRef.current = false;
      if (mountedRef.current) setCreatingFromId(null);
    }
  }

  return (
    <HeroCard className="rounded-panel p-0">
      <HeroCard.Body className="gap-4 p-4">
        <View className="flex-row items-start gap-3">
          <View className="size-10 items-center justify-center rounded-2xl" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
            <Ionicons name="sparkles-outline" size={20} color={primary} />
          </View>
          <View className="min-w-0 flex-1">
            <Text className="text-base font-bold text-foreground">{t('templates.title')}</Text>
            <Text className="text-xs text-muted-foreground">{t('templates.subtitle')}</Text>
          </View>
        </View>

        {isLoading ? (
          <View className="min-h-[120px] items-center justify-center">
            <Spinner size="md" />
          </View>
        ) : error ? (
          <Surface variant="secondary" className="items-center gap-3 rounded-panel-inner p-4">
            <Ionicons name="alert-circle-outline" size={24} color={theme.error} />
            <Text className="text-center text-sm" style={{ color: theme.textSecondary }}>{error}</Text>
          </Surface>
        ) : templates.length === 0 ? (
          <Surface variant="secondary" className="items-center gap-3 rounded-panel-inner p-4">
            <Ionicons name="layers-outline" size={24} color={theme.textMuted} />
            <Text className="text-center text-sm" style={{ color: theme.textSecondary }}>{t('templates.empty')}</Text>
          </Surface>
        ) : (
          <>
            <View className="flex-row flex-wrap gap-2">
              <HeroButton
                size="sm"
                variant={selectedCategory === null ? 'primary' : 'secondary'}
                onPress={() => setSelectedCategory(null)}
              >
                <HeroButton.Label>{t('templates.allCategories')}</HeroButton.Label>
              </HeroButton>
              {categories.map((category) => (
                <HeroButton
                  key={category}
                  size="sm"
                  variant={selectedCategory === category ? 'primary' : 'secondary'}
                  onPress={() => setSelectedCategory(category)}
                >
                  <HeroButton.Label>{category}</HeroButton.Label>
                </HeroButton>
              ))}
            </View>

            {visibleTemplates.length === 0 ? (
              <Text className="text-center text-sm" style={{ color: theme.textSecondary }}>
                {t('templates.emptyCategory')}
              </Text>
            ) : (
              <View className="gap-3">
                {visibleTemplates.map((template) => {
                  const target = getTemplateTarget(template);
                  const duration = numberOrFallback(template.duration_days, 0);
                  return (
                    <Surface key={template.id} variant="secondary" className="gap-3 rounded-panel-inner p-3">
                      <View className="flex-row items-start justify-between gap-3">
                        <View className="min-w-0 flex-1 gap-1">
                          <Text className="text-sm font-semibold" style={{ color: theme.text }} numberOfLines={2}>
                            {template.title}
                          </Text>
                          {template.description ? (
                            <Text className="text-xs leading-5" style={{ color: theme.textSecondary }} numberOfLines={3}>
                              {template.description}
                            </Text>
                          ) : null}
                        </View>
                        <HeroButton
                          size="sm"
                          variant="primary"
                          isDisabled={creatingFromId !== null}
                          onPress={() => void applyTemplate(template)}
                          accessibilityLabel={t('templates.useLabel', { title: template.title })}
                        >
                          {creatingFromId === template.id ? <Spinner size="sm" /> : null}
                          <HeroButton.Label>{t('templates.use')}</HeroButton.Label>
                        </HeroButton>
                      </View>

                      <View className="flex-row flex-wrap gap-2">
                        {target > 0 ? (
                          <Chip size="sm" variant="secondary" color="default">
                            <Ionicons name="flag-outline" size={12} color={theme.textMuted} />
                            <Chip.Label>{t('templates.target', { value: target })}</Chip.Label>
                          </Chip>
                        ) : null}
                        {template.category ? (
                          <Chip size="sm" variant="secondary" color="default">
                            <Chip.Label>{template.category}</Chip.Label>
                          </Chip>
                        ) : null}
                        {duration > 0 ? (
                          <Chip size="sm" variant="secondary" color="default">
                            <Chip.Label>{t('templates.duration', { days: duration })}</Chip.Label>
                          </Chip>
                        ) : null}
                      </View>
                    </Surface>
                  );
                })}
              </View>
            )}
          </>
        )}
      </HeroCard.Body>
    </HeroCard>
  );
}

function GoalsScreen({ draftScope }: { draftScope: CreationDraftScope }) {
  const { t } = useTranslation(['goals', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { confirm: confirmGoalDraftLeave, confirmDialog: goalDraftLeaveDialog } = useConfirm();

  const [showForm, setShowForm] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [goals, setGoals] = useState<ApiGoal[]>([]);
  const [initialized, setInitialized] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const pendingGoalIdsRef = useRef(new Set<number>());
  const mountedRef = useRef(true);
  const [pendingGoalIds, setPendingGoalIds] = useState<Set<number>>(new Set());
  const [goalDraft, setGoalDraft] = useState({ isDirty: false, isSaving: false });
  const [goalDraftDiscardVersion, setGoalDraftDiscardVersion] = useState(0);
  const discardingGoalDraftRef = useRef(false);

  const { data, isLoading, error, refresh } = useApi(() => getGoals(null), []);

  useEffect(() => () => { mountedRef.current = false; }, []);

  // Progress saved or an exchange created on a child screen was invisible until a pull to
  // refresh (audit 2026-09-05, S2-10). Refetch on every return; the first mount already fetched.
  const hasFocusedOnceRef = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (!hasFocusedOnceRef.current) {
        hasFocusedOnceRef.current = true;
        return;
      }
      refresh();
    }, [refresh]),
  );

  useEffect(() => {
    if (data) {
      setGoals((data.data ?? []) as ApiGoal[]);
      setInitialized(true);
      setRefreshing(false);
    }
  }, [data]);

  useEffect(() => {
    // A failed refresh never changes `data`, so the pull indicator used to spin for ever.
    if (error) setRefreshing(false);
  }, [error]);

  const sortedGoals = useMemo(() => {
    const rank = { active: 0, completed: 1, abandoned: 2 };
    return [...goals].sort((a, b) => rank[a.status] - rank[b.status]);
  }, [goals]);

  function handleRefresh() {
    setRefreshing(true);
    refresh();
  }

  async function handleUpdateStatus(id: number, status: 'completed' | 'abandoned') {
    if (pendingGoalIdsRef.current.has(id)) return;
    pendingGoalIdsRef.current.add(id);
    setPendingGoalIds(new Set(pendingGoalIdsRef.current));
    try {
      const result = status === 'completed'
        ? await completeGoal(id)
        : await updateGoalStatus(id, status);
      if (mountedRef.current) setGoals((prev) => prev.map((goal) => (goal.id === id ? result.data as ApiGoal : goal)));
    } catch (err) {
      if (!mountedRef.current) return;
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('goals:updateError')), variant: 'danger' });
    } finally {
      pendingGoalIdsRef.current.delete(id);
      if (mountedRef.current) setPendingGoalIds(new Set(pendingGoalIdsRef.current));
    }
  }

  function handleGoalCreated(goal: Goal) {
    setGoals((prev) => [goal as ApiGoal, ...prev]);
    setShowForm(false);
    setShowTemplates(false);
  }

  const discardGoalDraft = useCallback(async (afterClose?: () => void) => {
    if (discardingGoalDraftRef.current) return;
    discardingGoalDraftRef.current = true;
    if (goalDraft.isDirty) {
      setGoalDraft((current) => ({ ...current, isSaving: true }));
      const cleared = await clearCreationDraft(draftScope);
      if (!cleared) {
        discardingGoalDraftRef.current = false;
        if (mountedRef.current) {
          setGoalDraft((current) => ({ ...current, isSaving: false }));
          showToast({ title: t('common:draftStorage.title'), description: t('common:draftStorage.message'), variant: 'warning' });
        }
        return;
      }
    }
    setGoalDraft({ isDirty: false, isSaving: false });
    setGoalDraftDiscardVersion((version) => version + 1);
    setShowForm(false);
    discardingGoalDraftRef.current = false;
    afterClose?.();
  }, [draftScope, goalDraft.isDirty, showToast, t]);

  const requestCloseGoalForm = useCallback((afterClose?: () => void) => {
    if (!showForm) return;
    const close = () => {
      void discardGoalDraft(afterClose);
    };
    if (goalDraft.isSaving) {
      confirmGoalDraftLeave({
        title: t('common:unsavedSaving.title'),
        message: t('common:unsavedSaving.message'),
        confirmLabel: t('common:unsavedSaving.leave'),
        cancelLabel: t('common:unsavedSaving.wait'),
        variant: 'danger',
        onConfirm: close,
      });
      return;
    }
    if (goalDraft.isDirty) {
      confirmGoalDraftLeave({
        title: t('common:unsavedChanges.title'),
        message: t('common:unsavedChanges.message'),
        confirmLabel: t('common:unsavedChanges.discard'),
        cancelLabel: t('common:buttons.cancel'),
        variant: 'danger',
        onConfirm: close,
      });
      return;
    }
    close();
  }, [confirmGoalDraftLeave, discardGoalDraft, goalDraft.isDirty, goalDraft.isSaving, showForm, t]);

  useUnsavedChangesGuard({
    isDirty: showForm && goalDraft.isDirty,
    isSaving: goalDraft.isSaving,
    confirm: confirmGoalDraftLeave,
    title: t('common:unsavedChanges.title'),
    message: t('common:unsavedChanges.message'),
    discardLabel: t('common:unsavedChanges.discard'),
    cancelLabel: t('common:buttons.cancel'),
  });

  const topAction = {
    accessibilityLabel: showForm ? t('goals:create.close') : t('goals:addGoal'),
    icon: (showForm ? 'close-outline' : 'add-outline') as IoniconName,
    onPress: () => {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      if (showForm) requestCloseGoalForm();
      else setShowForm(true);
    },
  };

  return (
    <ModalErrorBoundary>
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('goals:title')} backLabel={t('common:back')} fallbackHref="/(tabs)/home" rightAction={topAction} />

        {isLoading && !initialized ? (
          <View className="flex-1 items-center justify-center">
            <LoadingSpinner />
          </View>
        ) : (
          <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
            <FlatList<ApiGoal>
              data={sortedGoals}
              keyExtractor={(item) => String(item.id)}
              contentContainerClassName="gap-4 px-4 pb-10"
              refreshControl={
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={() => void handleRefresh()}
                  tintColor={primary}
                  colors={[primary]}
                />
              }
              ListHeaderComponent={
                <View className="gap-4">
                  <GoalsHero goals={goals} primary={primary} theme={theme} t={t} />
                  <HeroCard className="rounded-panel p-0">
                    <HeroCard.Body className="gap-3 p-4">
                      <View className="flex-row flex-wrap gap-2">
                        <HeroButton
                          className="flex-1"
                          variant={showForm ? 'primary' : 'secondary'}
                          onPress={() => {
                            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                            setShowTemplates(false);
                            if (showForm) requestCloseGoalForm();
                            else setShowForm(true);
                          }}
                        >
                          <Ionicons name="add-outline" size={16} color={showForm ? contrastText(primary) : primary} />
                          <HeroButton.Label>{t('addGoal')}</HeroButton.Label>
                        </HeroButton>
                        <HeroButton
                          className="flex-1"
                          variant={showTemplates ? 'primary' : 'secondary'}
                          onPress={() => {
                            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                            const toggleTemplates = () => setShowTemplates((visible) => !visible);
                            if (showForm) requestCloseGoalForm(toggleTemplates);
                            else toggleTemplates();
                          }}
                        >
                          <Ionicons name="sparkles-outline" size={16} color={showTemplates ? contrastText(primary) : primary} />
                          <HeroButton.Label>{t('templates.open')}</HeroButton.Label>
                        </HeroButton>
                      </View>
                    </HeroCard.Body>
                  </HeroCard>
                  {showTemplates ? (
                    <GoalTemplatesPanel
                      primary={primary}
                      theme={theme}
                      t={t}
                      onCreated={handleGoalCreated}
                    />
                  ) : null}
                </View>
              }
              ListEmptyComponent={
                !isLoading && !showForm ? (
                  <View className="pt-4">
                    {error ? (
                      <ErrorState subtitle={error} onRetry={refresh} isRetrying={isLoading} />
                    ) : (
                      <EmptyState
                        icon="flag-outline"
                        title={t('goals:noGoals')}
                        subtitle={t('goals:noGoalsHint')}
                        actionLabel={t('goals:addGoal')}
                        onAction={() => setShowForm(true)}
                      />
                    )}
                  </View>
                ) : null
              }
              renderItem={({ item }) => (
                <GoalCard
                  goal={item}
                  primary={primary}
                  theme={theme}
                  t={t}
                  onComplete={(id) => void handleUpdateStatus(id, 'completed')}
                  onAbandon={(id) => void handleUpdateStatus(id, 'abandoned')}
                  isPending={pendingGoalIds.has(item.id)}
                />
              )}
            />
          </KeyboardAvoidingView>
        )}

        {/* Goal composer — a scrollable bottom sheet with its actions in a sticky footer,
            so neither the keyboard nor a short screen can hide them. */}
        <CreateGoalSheet
          visible={showForm}
          theme={theme}
          t={t}
          onCreated={handleGoalCreated}
          onCancel={() => requestCloseGoalForm()}
          onDraftStateChange={setGoalDraft}
          onDraftRestored={() => setShowForm(true)}
          draftScope={draftScope}
          discardVersion={goalDraftDiscardVersion}
        />
        {goalDraftLeaveDialog}
      </SafeAreaView>
    </ModalErrorBoundary>
  );
}

function GoalsRoute() {
  const { tenant } = useTenant();
  const { user } = useAuth();
  const tenantIdentity = tenant?.id ?? tenant?.slug ?? 'no-tenant';
  const userIdentity = user?.id ?? 'no-user';
  const draftScope = useMemo<CreationDraftScope>(() => ({
    kind: 'goal',
    tenantId: tenantIdentity,
    userId: userIdentity,
  }), [tenantIdentity, userIdentity]);
  return <GoalsScreen key={`${tenantIdentity}:${userIdentity}`} draftScope={draftScope} />;
}

export default withRouteGate(GoalsRoute, 'goals');
