// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { Card as HeroCard, Spinner, Surface } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import ChoiceRow from '@/components/groups/ChoiceRow';
import GroupTaskDueDateField, { formatDueDay } from '@/components/groups/GroupTaskDueDateField';
import { EmptyCard, LoadingCard, LoadMoreRow, SectionTitle, useAsyncMutationBoundary } from '@/components/groups/panels/shared';
import ReadMoreText from '@/components/groups/ReadMoreText';
import RecoveryErrorCard from '@/components/groups/RecoveryErrorCard';
import { useAppToast } from '@/components/ui/AppToast';
import ErrorState from '@/components/ui/ErrorState';
import { Ionicons } from '@/components/ui/Icon';
import Input from '@/components/ui/Input';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { Chip } from '@/components/ui/StatusChip';
import TextArea from '@/components/ui/TextArea';
import { useConfirm } from '@/components/ui/useConfirm';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  createGroupTask,
  deleteGroupTask,
  getGroupMembers,
  getGroupTask,
  getGroupTasks,
  getGroupTaskStats,
  updateGroupTask,
  type GroupMemberListItem,
  type GroupTask,
  type GroupTaskPriority,
  type GroupTaskStats,
  type GroupTaskStatus,
} from '@/lib/api/groups';
import {
  completeGroupTaskCreationOperation,
  discardGroupTaskCreationOperation,
  loadGroupTaskCreationOperation,
  reserveGroupTaskCreationOperation,
  type GroupTaskCreationOperation,
} from '@/lib/groupTaskCreationOperation';
import { definitelyRefused } from '@/lib/groups/definitelyRefused';
import * as Haptics from '@/lib/haptics';
import { useTheme } from '@/lib/hooks/useTheme';
import { toPlainText } from '@/lib/utils/plainText';

const PRIORITIES: GroupTaskPriority[] = ['low', 'medium', 'high', 'urgent'];
const NEXT_STATUS: Record<GroupTaskStatus, GroupTaskStatus> = { todo: 'in_progress', in_progress: 'done', done: 'todo' };
const STATUS_ICON = { todo: 'ellipse-outline', in_progress: 'time-outline', done: 'checkmark-outline' } as const;

function GroupTaskAssigneePicker({
  groupId,
  initialMembers,
  selectedId,
  selectedMember,
  disabled,
  testIDPrefix,
  onSelect,
}: {
  groupId: number;
  initialMembers: GroupMemberListItem[];
  selectedId: number | null;
  selectedMember?: { id: number; name: string } | null;
  disabled: boolean;
  testIDPrefix: string;
  onSelect: (memberId: number | null) => void;
}) {
  const { t } = useTranslation(['groups', 'common']);
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GroupMemberListItem[]>([]);
  const [chosenMember, setChosenMember] = useState<{ id: number; name: string } | null>(selectedMember ?? null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const requestVersionRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => () => { mountedRef.current = false; }, []);
  useEffect(() => {
    if (selectedId === null) setChosenMember(null);
    else if (selectedMember?.id === selectedId) setChosenMember(selectedMember);
  }, [selectedId, selectedMember]);

  const search = async (append = false) => {
    const cleanQuery = query.trim();
    if (cleanQuery.length < 2 || (append && (!hasMore || !cursor || isSearching))) return;
    const requestVersion = append ? requestVersionRef.current : ++requestVersionRef.current;
    setIsSearching(true);
    if (!append) {
      setHasSearched(true);
      setSearchError(null);
    }
    try {
      const response = await getGroupMembers(groupId, append ? cursor : null, { query: cleanQuery });
      if (!mountedRef.current || requestVersion !== requestVersionRef.current) return;
      const page = response.data ?? [];
      setResults((current) => append
        ? Array.from(new Map([...current, ...page].map((member) => [member.id, member])).values())
        : page);
      setCursor(response.meta?.cursor ?? null);
      setHasMore(Boolean(response.meta?.has_more));
    } catch (err) {
      if (!mountedRef.current || requestVersion !== requestVersionRef.current) return;
      setSearchError(describeApiError(err, t('detail.tasks.assigneeSearchError')));
    } finally {
      if (mountedRef.current && requestVersion === requestVersionRef.current) setIsSearching(false);
    }
  };

  const changeQuery = (value: string) => {
    requestVersionRef.current += 1;
    setQuery(value);
    setResults([]);
    setCursor(null);
    setHasMore(false);
    setHasSearched(false);
    setSearchError(null);
    setIsSearching(false);
  };
  const choose = (member: { id: number; name: string } | null) => {
    setChosenMember(member);
    onSelect(member?.id ?? null);
  };
  const baseMembers = hasSearched ? results : initialMembers;
  const visibleMembers = chosenMember && !baseMembers.some((member) => member.id === chosenMember.id)
    ? [chosenMember, ...baseMembers]
    : baseMembers;

  return (
    <View className="gap-2">
      <ChoiceRow
        label={t('detail.tasks.assigneeLabel')}
        options={[
          { value: null, label: t('detail.tasks.unassigned') },
          ...visibleMembers.map((member) => ({ value: member.id, label: member.name, testID: `${testIDPrefix}-member-${member.id}` })),
        ]}
        value={selectedId}
        onChange={(memberId) => choose(visibleMembers.find((member) => member.id === memberId) ?? null)}
        disabled={disabled}
      />
      <Input
        value={query}
        onChangeText={changeQuery}
        placeholder={t('detail.tasks.assigneeSearchPlaceholder')}
        accessibilityLabel={t('detail.tasks.assigneeSearchPlaceholder')}
        returnKeyType="search"
        editable={!disabled}
        testID={`${testIDPrefix}-search`}
        onSubmitEditing={() => void search()}
      />
      <HeroButton
        size="sm"
        variant="secondary"
        isDisabled={disabled || isSearching || query.trim().length < 2}
        testID={`${testIDPrefix}-search-button`}
        accessibilityState={{ busy: isSearching }}
        onPress={() => void search()}
      >
        {isSearching ? <Spinner size="sm" /> : null}
        <HeroButton.Label>{t('common:search')}</HeroButton.Label>
      </HeroButton>
      {searchError ? (
        <View className="gap-2" testID={`${testIDPrefix}-error`}>
          <Text accessibilityRole="alert" className="text-sm" style={{ color: theme.error }}>{searchError}</Text>
          <HeroButton size="sm" variant="secondary" isDisabled={disabled || isSearching} onPress={() => void search()}>
            <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
          </HeroButton>
        </View>
      ) : null}
      {hasSearched && !isSearching && !searchError && results.length === 0 ? (
        <Text className="text-sm" style={{ color: theme.textMuted }}>{t('common:noResults')}</Text>
      ) : null}
      <LoadMoreRow hasMore={hasMore} isLoadingMore={isSearching} onPress={() => void search(true)} testID={`${testIDPrefix}-load-more`} />
    </View>
  );
}

export function GroupTasksPanel({
  groupId,
  canView,
  members,
  refreshToken = 0,
}: {
  groupId: number;
  canView: boolean;
  members: GroupMemberListItem[];
  /** Counts up on a pull or a return to the page. What is on screen stays while it loads. */
  refreshToken?: number;
}) {
  const { t } = useTranslation(['groups', 'common']);
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const [statusFilter, setStatusFilter] = useState<GroupTaskStatus | 'all'>('all');
  const [tasks, setTasks] = useState<GroupTask[]>([]);
  const [stats, setStats] = useState<GroupTaskStats | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [showComposer, setShowComposer] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<GroupTaskPriority>('medium');
  const [assignedTo, setAssignedTo] = useState<number | null>(null);
  const [dueDate, setDueDate] = useState('');
  const [creating, setCreating] = useState(false);
  const [isRestoringTaskDraft, setIsRestoringTaskDraft] = useState(true);
  const [taskRecoveryError, setTaskRecoveryError] = useState<string | null>(null);
  const [pendingTaskOperation, setPendingTaskOperation] = useState<GroupTaskCreationOperation | null>(null);
  const [updatingTaskId, setUpdatingTaskId] = useState<number | null>(null);
  const [editingTaskId, setEditingTaskId] = useState<number | null>(null);
  const memberOptions = Array.isArray(members) ? members : [];
  /* 🔴 Fifty tasks and then nothing, though the endpoint answers with a cursor.
     Audit 2026-09-07. */
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const { isMountedRef, beginMutation, finishMutation } = useAsyncMutationBoundary();
  const loadVersionRef = useRef(0);
  const loadMorePendingRef = useRef(false);
  const hasLaterPagesRef = useRef(false);
  const taskRestoreVersionRef = useRef(0);

  const taskPageRef = useRef({ cursor, hasMore, statusFilter, isLoading });
  const [taskLoadError, setTaskLoadError] = useState<string | null>(null);
  taskPageRef.current = { cursor, hasMore, statusFilter, isLoading };

  const loadTasks = useCallback(async (append = false) => {
    if (!canView) return;
    if (append && (loadMorePendingRef.current || taskPageRef.current.isLoading || !taskPageRef.current.hasMore || !taskPageRef.current.cursor)) return;
    if (!append) { loadMorePendingRef.current = false; setIsLoadingMore(false); setTaskLoadError(null); }
    const requestVersion = append ? loadVersionRef.current : ++loadVersionRef.current;
    if (append) loadMorePendingRef.current = true;
    if (append) setIsLoadingMore(true); else setIsLoading(true);
    try {
      const [taskResult, statsResult] = await Promise.allSettled([
        getGroupTasks(groupId, { status: taskPageRef.current.statusFilter, cursor: append ? taskPageRef.current.cursor : null }),
        getGroupTaskStats(groupId),
      ]);
      if (!isMountedRef.current || requestVersion !== loadVersionRef.current) return;
      setStats(statsResult.status === 'fulfilled' ? statsResult.value.data : null);
      if (taskResult.status === 'rejected') throw taskResult.reason;
      const taskResponse = taskResult.value;
      const page = taskResponse.data ?? [];
      setTasks((previous) => (append ? Array.from(new Map([...previous, ...page].map((item) => [item.id, item])).values()) : page));
      hasLaterPagesRef.current = append;
      setCursor(taskResponse.meta?.cursor ?? null);
      setHasMore(Boolean(taskResponse.meta?.has_more));
      if (statsResult.status === 'rejected') {
        showToast({ title: t('common:errors.refreshFailedTitle'), description: t('common:errors.refreshFailedSubtitle'), variant: 'warning' });
      }
    } catch (err) {
      if (!isMountedRef.current || requestVersion !== loadVersionRef.current) return;
      if (!append) setTaskLoadError(describeApiError(err, t('detail.tasks.loadError')));
      showToast({
        title: t('common:errors.alertTitle'),
        description: describeApiError(err, append ? t('detail.tasks.loadMoreError') : t('detail.tasks.loadError')),
        variant: 'danger',
      });
    } finally {
      if (append && requestVersion === loadVersionRef.current) loadMorePendingRef.current = false;
      if (isMountedRef.current && requestVersion === loadVersionRef.current) {
        if (append) setIsLoadingMore(false); else setIsLoading(false);
      }
    }
  // Keep loading tied to data inputs. The i18n function can change identity during test/runtime renders.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canView, groupId, statusFilter]);

  useEffect(() => {
    setTasks([]);
    setCursor(null);
    setHasMore(false);
    void loadTasks();
  }, [loadTasks]);

  useEffect(() => {
    if (refreshToken > 0) void loadTasks();
    // A new filter already loads by itself; only the token asks here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshToken]);

  const restoreTaskDraft = useCallback(async () => {
    const version = ++taskRestoreVersionRef.current;
    setIsRestoringTaskDraft(true);
    setTaskRecoveryError(null);
    setPendingTaskOperation(null);
    if (!canView) {
      setIsRestoringTaskDraft(false);
      return;
    }
    try {
      const operation = await loadGroupTaskCreationOperation(groupId);
      if (!isMountedRef.current || version !== taskRestoreVersionRef.current) return;
      if (operation) {
        setPendingTaskOperation(operation);
        setTitle(operation.draft.title);
        setDescription(operation.draft.description);
        setPriority(operation.draft.priority);
        setAssignedTo(operation.draft.assignedTo);
        setDueDate(operation.draft.dueDate);
        setShowComposer(true);
      }
    } catch (err) {
      if (!isMountedRef.current || version !== taskRestoreVersionRef.current) return;
      setTaskRecoveryError(describeApiError(err, t('detail.tasks.recoveryError')));
    } finally {
      if (isMountedRef.current && version === taskRestoreVersionRef.current) setIsRestoringTaskDraft(false);
    }
  // This recovery is scoped to the authenticated identity inside the durable store.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canView, groupId]);

  useEffect(() => {
    void restoreTaskDraft();
    return () => { taskRestoreVersionRef.current += 1; };
  }, [restoreTaskDraft]);

  /**
   * Shows a changed (or, with null, a deleted) task where it stands. The list is read again only
   * while it is one page long: a reload starts at page one and would lose the reader's place.
   */
  const applyChange = async (taskId: number, change: GroupTask | null) => {
    const { statusFilter: filter } = taskPageRef.current;
    setTasks((current) => current.flatMap((item) => {
      if (item.id !== taskId) return [item];
      if (!change) return [];
      const next = { ...item, ...change };
      return filter === 'all' || next.status === filter ? [next] : [];
    }));
    if (!hasLaterPagesRef.current) {
      await loadTasks();
      return;
    }
    const latestStats = await getGroupTaskStats(groupId).catch(() => null);
    if (isMountedRef.current && latestStats) setStats(latestStats.data);
  };

  const cycleStatus = async (task: GroupTask) => {
    if (!beginMutation()) return;
    const nextStatus = NEXT_STATUS[task.status];
    setUpdatingTaskId(task.id);
    try {
      const response = await updateGroupTask(task.id, { status: nextStatus });
      if (!isMountedRef.current) return;
      await applyChange(task.id, response.data);
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      if (err instanceof ApiResponseError && err.status === 0) {
        try {
          const latest = (await getGroupTask(task.id)).data;
          if (!isMountedRef.current) return;
          if (latest.status === nextStatus) {
            await applyChange(task.id, latest);
            return;
          }
        } catch {
          // Both the response and authoritative readback remain unknown.
        }
      }
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.tasks.updateError')), variant: 'danger' });
    } finally {
      finishMutation();
      if (isMountedRef.current) setUpdatingTaskId(null);
    }
  };

  const updateTaskFields = async (
    task: GroupTask,
    payload: Partial<Pick<GroupTask, 'assigned_to' | 'priority' | 'due_date'>>,
  ) => {
    if (!beginMutation()) return;
    setUpdatingTaskId(task.id);
    try {
      const response = await updateGroupTask(task.id, payload);
      if (!isMountedRef.current) return;
      await applyChange(task.id, response.data);
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      if (err instanceof ApiResponseError && err.status === 0) {
        try {
          const latest = (await getGroupTask(task.id)).data;
          if (!isMountedRef.current) return;
          const matches = Object.entries(payload).every(([key, value]) => latest[key as keyof GroupTask] === value);
          if (matches) {
            await applyChange(task.id, latest);
            return;
          }
        } catch {
          // Both the response and authoritative readback remain unknown.
        }
      }
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.tasks.updateError')), variant: 'danger' });
    } finally {
      finishMutation();
      if (isMountedRef.current) setUpdatingTaskId(null);
    }
  };

  const createTask = async () => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      showToast({ title: t('common:errors.alertTitle'), description: t('detail.tasks.validation'), variant: 'warning' });
      return;
    }

    if (!beginMutation()) return;
    const payload = {
      title: cleanTitle,
      description: description.trim() || null,
      status: 'todo' as const,
      priority,
      assigned_to: assignedTo,
      due_date: dueDate || null,
    };
    const intent = JSON.stringify({ groupId, ...payload });
    const draft = {
      title: cleanTitle,
      description: description.trim(),
      priority,
      assignedTo,
      dueDate,
    };
    setCreating(true);
    let operation: GroupTaskCreationOperation | null = null;
    try {
      operation = await reserveGroupTaskCreationOperation(groupId, intent, draft);
      if (!isMountedRef.current) return;
      setPendingTaskOperation(operation);
      await createGroupTask(groupId, payload, operation.key);
      await completeGroupTaskCreationOperation(operation);
      if (!isMountedRef.current) return;
      setPendingTaskOperation(null);
      setTitle('');
      setDescription('');
      setPriority('medium');
      setAssignedTo(null);
      setDueDate('');
      setShowComposer(false);
      await loadTasks();
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      let displayError = err;
      if (operation && definitelyRefused(err)) {
        try {
          await discardGroupTaskCreationOperation(operation);
          if (isMountedRef.current) setPendingTaskOperation(null);
        } catch (cleanupError) {
          displayError = cleanupError;
        }
      }
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(displayError, t('detail.tasks.createError')), variant: 'danger' });
    } finally {
      finishMutation();
      if (isMountedRef.current) setCreating(false);
    }
  };

  const confirmDelete = (task: GroupTask) => {
    confirm({
      title: t('detail.tasks.deleteTitle'),
      message: t('detail.tasks.deleteMessage', { title: task.title }),
      confirmLabel: t('detail.tasks.delete'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        if (!beginMutation()) return;
        setUpdatingTaskId(task.id);
        try {
          await deleteGroupTask(task.id);
          if (!isMountedRef.current) return;
          showToast({ title: t('detail.tasks.deleted'), variant: 'success' });
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          await applyChange(task.id, null);
        } catch (err) {
          if (err instanceof ApiResponseError && err.status === 0) {
            try {
              await getGroupTask(task.id);
            } catch (readError) {
              if (readError instanceof ApiResponseError && readError.status === 404 && isMountedRef.current) {
                await applyChange(task.id, null);
                return;
              }
            }
          }
          if (!isMountedRef.current) return;
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
          showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.tasks.deleteError')), variant: 'danger' });
        } finally {
          finishMutation();
          if (isMountedRef.current) setUpdatingTaskId(null);
        }
      },
    });
  };

  if (!canView) {
    return <EmptyCard icon="lock-closed-outline" message={t('detail.tasks.joinToView')} />;
  }

  const draftLocked = creating || Boolean(pendingTaskOperation);
  const priorityOptions = PRIORITIES.map((value) => ({ value, label: t(`detail.tasks.priority.${value}`) }));

  const renderTask = (task: GroupTask) => {
    const updating = updatingTaskId === task.id;
    const editing = editingTaskId === task.id;
    const statusLabel = t(`detail.tasks.status.${task.status}`);
    const description = toPlainText(task.description);
    return (
      <HeroCard key={task.id} className="rounded-panel p-0">
        <HeroCard.Body className="gap-3 p-4">
          <View className="flex-row items-start gap-3">
            {task.can_update_status ? (
              <HeroButton
                size="sm"
                variant={task.status === 'done' ? 'primary' : 'secondary'}
                isDisabled={updating}
                testID={`group-task-status-${task.id}`}
                onPress={() => void cycleStatus(task)}
                accessibilityLabel={`${task.title}. ${statusLabel}`}
                accessibilityHint={t('detail.tasks.statusHint', { status: t(`detail.tasks.status.${NEXT_STATUS[task.status]}`) })}
                accessibilityState={{ busy: updating, disabled: updating }}
              >
                {updating ? <Spinner size="sm" /> : <Ionicons name={STATUS_ICON[task.status]} size={16} color={theme.text} />}
              </HeroButton>
            ) : (
              <View className="size-10 items-center justify-center" accessible={false}>
                <Ionicons name={STATUS_ICON[task.status]} size={16} color={theme.textMuted} />
              </View>
            )}
            <View className="min-w-0 flex-1 gap-2">
              <View className="flex-row flex-wrap items-center gap-2">
                <Text className="min-w-0 flex-1 text-base font-semibold" style={{ color: task.status === 'done' ? theme.textMuted : theme.text }}>
                  {task.title}
                </Text>
                <Chip size="sm" variant="secondary" color={task.priority === 'urgent' ? 'danger' : task.priority === 'high' ? 'warning' : 'default'}>
                  <Chip.Label>{t(`detail.tasks.priority.${task.priority}`)}</Chip.Label>
                </Chip>
              </View>
              {description ? <ReadMoreText className="text-sm leading-5" text={description} /> : null}
              <Text className="text-xs" style={{ color: theme.textMuted }}>
                {[
                  statusLabel,
                  task.assignee?.name,
                  task.due_date ? t('detail.tasks.dueDate', { date: formatDueDay(task.due_date) }) : null,
                ].filter(Boolean).join(' - ')}
              </Text>
            </View>
          </View>
          {task.can_edit || task.can_delete ? (
            <View className="flex-row flex-wrap gap-2">
              {task.can_edit ? (
                <HeroButton
                  size="sm"
                  variant="secondary"
                  testID={`group-task-edit-${task.id}`}
                  accessibilityLabel={t('detail.tasks.editNamed', { title: task.title })}
                  accessibilityState={{ expanded: editing }}
                  onPress={() => setEditingTaskId(editing ? null : task.id)}
                >
                  <HeroButton.Label>{editing ? t('common:buttons.done') : t('common:buttons.edit')}</HeroButton.Label>
                </HeroButton>
              ) : null}
              {task.can_delete ? (
                <HeroButton
                  size="sm"
                  variant="danger-soft"
                  isDisabled={updating}
                  testID={`group-task-delete-${task.id}`}
                  accessibilityLabel={t('detail.tasks.deleteNamed', { title: task.title })}
                  accessibilityState={{ disabled: updating }}
                  onPress={() => confirmDelete(task)}
                >
                  <HeroButton.Label>{t('detail.tasks.delete')}</HeroButton.Label>
                </HeroButton>
              ) : null}
            </View>
          ) : null}
          {task.can_edit && editing ? (
            <Surface variant="secondary" className="gap-3 rounded-panel-inner p-3">
              <ChoiceRow
                label={t('detail.tasks.priorityLabel')}
                options={priorityOptions}
                value={task.priority}
                onChange={(value) => void updateTaskFields(task, { priority: value })}
                disabled={updating}
              />
              <GroupTaskDueDateField
                value={task.due_date?.slice(0, 10) ?? ''}
                onChange={(day) => void updateTaskFields(task, { due_date: day || null })}
                disabled={updating}
              />
              <GroupTaskAssigneePicker
                groupId={groupId}
                initialMembers={memberOptions}
                selectedId={task.assigned_to}
                selectedMember={task.assignee ?? memberOptions.find((member) => member.id === task.assigned_to) ?? null}
                disabled={updating}
                testIDPrefix={`group-task-assignee-${task.id}`}
                onSelect={(memberId) => void updateTaskFields(task, { assigned_to: memberId })}
              />
            </Surface>
          ) : null}
        </HeroCard.Body>
      </HeroCard>
    );
  };

  return (
    <View className="gap-3">
      <SectionTitle
        title={t('detail.tasks.title')}
        action={(
          <HeroButton testID="group-task-composer-toggle" size="sm" variant={showComposer ? 'secondary' : 'primary'} isDisabled={creating || isRestoringTaskDraft || Boolean(taskRecoveryError)} onPress={() => setShowComposer((value) => !value)}>
            <HeroButton.Label>{showComposer ? t('common:buttons.cancel') : t('detail.tasks.newTask')}</HeroButton.Label>
          </HeroButton>
        )}
      />

      {taskRecoveryError ? (
        <RecoveryErrorCard message={taskRecoveryError} isRetrying={isRestoringTaskDraft} onRetry={() => void restoreTaskDraft()} testID="group-task-recovery-error" />
      ) : null}

      {showComposer ? (
        <HeroCard className="rounded-panel p-0">
          <HeroCard.Body className="gap-3 p-4">
            {pendingTaskOperation ? (
              <Text accessibilityRole="alert" className="text-sm" style={{ color: theme.textSecondary }}>
                {t('detail.tasks.recoveryNotice')}
              </Text>
            ) : null}
            <Input
              label={t('detail.titleLabel')}
              containerClassName="mb-0"
              value={title}
              onChangeText={setTitle}
              placeholder={t('detail.tasks.titlePlaceholder')}
              editable={!draftLocked}
            />
            <TextArea
              label={t('detail.tasks.descriptionLabel')}
              containerClassName="mb-0"
              value={description}
              onChangeText={setDescription}
              placeholder={t('detail.tasks.descriptionPlaceholder')}
              editable={!draftLocked}
            />
            <GroupTaskDueDateField value={dueDate} onChange={setDueDate} disabled={draftLocked} />
            <ChoiceRow label={t('detail.tasks.priorityLabel')} options={priorityOptions} value={priority} onChange={setPriority} disabled={draftLocked} />
            <GroupTaskAssigneePicker
              groupId={groupId}
              initialMembers={memberOptions}
              selectedId={assignedTo}
              selectedMember={memberOptions.find((member) => member.id === assignedTo) ?? null}
              disabled={draftLocked}
              testIDPrefix="group-task-create-assignee"
              onSelect={setAssignedTo}
            />
            <HeroButton isDisabled={creating} accessibilityState={{ busy: creating, disabled: creating }} onPress={() => void createTask()}>
              {creating ? <Spinner size="sm" /> : null}
              <HeroButton.Label>{t('detail.tasks.create')}</HeroButton.Label>
            </HeroButton>
          </HeroCard.Body>
        </HeroCard>
      ) : null}

      {stats && stats.total > 0 ? (
        <View className="flex-row flex-wrap gap-2">
          {(['total', 'todo', 'in_progress', 'done', 'overdue'] as const).map((key) => (
            <Chip key={key} size="sm" variant="secondary" color={key === 'overdue' && stats.overdue > 0 ? 'danger' : key === 'done' ? 'success' : 'default'}>
              <Chip.Label>{t(`detail.tasks.stats.${key}`, { count: stats[key] })}</Chip.Label>
            </Chip>
          ))}
        </View>
      ) : null}

      <ChoiceRow
        label={t('detail.tasks.title')}
        showLabel={false}
        options={(['all', 'todo', 'in_progress', 'done'] as const).map((value) => ({ value, label: t(`detail.tasks.filters.${value}`) }))}
        value={statusFilter}
        onChange={setStatusFilter}
      />

      {isLoading && tasks.length === 0 ? (
        <LoadingCard />
      ) : taskLoadError && tasks.length === 0 ? (
        <ErrorState title={t('detail.tasks.loadError')} subtitle={taskLoadError} onRetry={() => void loadTasks()} testID="group-tasks-load-error" />
      ) : tasks.length === 0 ? (
        <EmptyCard icon="checkbox-outline" message={t('detail.tasks.empty')} />
      ) : tasks.map(renderTask)}
      <LoadMoreRow hasMore={hasMore} isLoadingMore={isLoadingMore} onPress={() => void loadTasks(true)} testID="group-tasks-load-more" />
      {confirmDialog}
    </View>
  );
}
