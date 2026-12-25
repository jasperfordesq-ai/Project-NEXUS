// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import KeyboardAvoidingView from '@/components/ui/KeyboardAvoidingView';
import AccentIcon from '@/components/ui/AccentIcon';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, FlatList, Platform, RefreshControl, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { Ionicons } from '@/components/ui/Icon';
import { Card as HeroCard, Spinner } from 'heroui-native';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { Chip } from '@/components/ui/StatusChip';
import { useTranslation } from 'react-i18next';
import { markFeedStale } from '@/lib/feedRefreshSignal';

import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import ChoiceChips, { toOptions } from '@/components/ui/ChoiceChips';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import DraftStorageWarning from '@/components/ui/DraftStorageWarning';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import PollCard from '@/components/PollCard';
import PollEndDateField from '@/components/polls/PollEndDateField';
import PollWordFields from '@/components/polls/PollWordFields';
import { getFeed, getFeedAuthor, type FeedItem, type PollData } from '@/lib/api/feed';
import { createPoll, getPollCategories, listPolls, type Poll, type PollListResponse } from '@/lib/api/polls';
import { announcePollChange, onPollChange } from '@/lib/polls/pollChanges';
import {
  POLL_LIMITS,
  dayFromToday,
  defaultPollEndDate,
  emptyPollForm,
  endDateProblem,
  filledOptions,
  wordsProblem,
  type PollFormValues,
} from '@/lib/polls/pollForm';
import { isPollOpen } from '@/lib/polls/pollState';
import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useAuth } from '@/lib/hooks/useAuth';
import { useTheme } from '@/lib/hooks/useTheme';
import { withAlpha } from '@/lib/utils/color';
import { describeApiError } from '@/lib/api/describeApiError';
import { withRouteGate } from '@/components/withRouteGate';
import { completePollCreationOperation, reservePollCreationOperation } from '@/lib/pollCreationOperation';
import { useConfirm } from '@/components/ui/useConfirm';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import {
  clearCreationDraft,
  loadCreationDraft,
  saveCreationDraft,
  type CreationDraftScope,
} from '@/lib/creationDraftStore';

interface PollCreationDraft {
  question: string;
  description: string;
  options: string[];
  pollType: 'standard' | 'ranked';
  isAnonymous: boolean;
  // Absent from drafts saved before these fields existed.
  category?: string;
  endDate?: string | null;
}

const FILTERS = ['open', 'closed', 'mine'] as const;
type PollFilter = (typeof FILTERS)[number];
const FILTER_LABELS: Record<PollFilter, string> = {
  open: 'pollsScreen.filterOpen',
  closed: 'pollsScreen.filterClosed',
  mine: 'pollsScreen.filterMine',
};
const ALL_CATEGORIES = '__all__';

function isPollCreationDraft(value: unknown): value is PollCreationDraft {
  if (!value || typeof value !== 'object') return false;
  const draft = value as Partial<PollCreationDraft>;
  return typeof draft.question === 'string'
    && typeof draft.description === 'string'
    && Array.isArray(draft.options)
    && draft.options.length >= 2
    && draft.options.length <= POLL_LIMITS.maxOptions
    && draft.options.every(option => typeof option === 'string')
    && (draft.pollType === 'standard' || draft.pollType === 'ranked')
    && typeof draft.isAnonymous === 'boolean'
    && (draft.category === undefined || typeof draft.category === 'string')
    && (draft.endDate == null || typeof draft.endDate === 'string');
}

/** A group's polls come from its feed: the polls list has no group filter. */
async function listGroupPolls(groupId: number, cursor: string | null, memberLabel: string): Promise<PollListResponse> {
  const response = await getFeed(1, cursor, { filter: 'polls', mode: 'recent', perPage: 20, groupId });
  return {
    data: (response?.data ?? []).flatMap((item) => pollFromFeed(item, memberLabel)),
    meta: response?.meta,
  };
}

function pollFromFeed(item: FeedItem, memberLabel: string): Poll[] {
  if (item.type !== 'poll' || !item.poll_data) return [];
  const author = getFeedAuthor(item, memberLabel);
  return [{ ...item.poll_data, id: item.id, creator: { id: author.id ?? 0, name: author.name } }];
}

function extractPollsPage(response: PollListResponse) {
  const seen = new Set<number>();
  return {
    items: (response?.data ?? []).filter((poll) => {
      if (seen.has(poll.id)) return false;
      seen.add(poll.id);
      return true;
    }),
    cursor: response?.meta?.cursor ?? null,
    hasMore: response?.meta?.has_more ?? false,
  };
}

function PollsScreen({ draftScope, groupId, invalidGroupId }: { draftScope: CreationDraftScope; groupId: number | null; invalidGroupId: boolean }) {
  const { t } = useTranslation(['home', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const isLargeText = width < 320 || fontScale > 1.3;
  const scaleKey = isLargeText ? 'large' : 'compact';
  const { show: showToast } = useAppToast();
  const { confirm: confirmDraftLeave, confirmDialog: draftLeaveDialog } = useConfirm();
  const params = useLocalSearchParams<{ create?: string | string[]; group_id?: string | string[] }>();
  const createParam = Array.isArray(params.create) ? params.create[0] : params.create;
  const shouldOpenCreate = createParam === '1' || createParam === 'true';
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showCreate, setShowCreate] = useState(shouldOpenCreate);
  const [form, setForm] = useState<PollFormValues>(emptyPollForm);
  const [pollType, setPollType] = useState<'standard' | 'ranked'>('standard');
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [filter, setFilter] = useState<PollFilter>('open');
  const [category, setCategory] = useState<string | null>(null);
  const [categories, setCategories] = useState<string[]>([]);
  const [draftStorageFailed, setDraftStorageFailed] = useState(false);
  const creatingRef = useRef(false);
  const wasRefreshingRef = useRef(false);
  const mountedRef = useRef(true);
  const draftHydratedRef = useRef(false);
  const draftEditedRef = useRef(false);
  const draftSaveEnabledRef = useRef(false);
  const screenFocusedRef = useRef(false);
  const discardingDraftRef = useRef(false);
  const draftSnapshotRef = useRef<PollCreationDraft>({ ...form, pollType, isAnonymous });
  const [defaultEndDate] = useState(defaultPollEndDate);
  const isDraftDirty = form.question.trim() !== ''
    || form.description.trim() !== ''
    || form.category.trim() !== ''
    || form.options.some((option) => option.trim() !== '')
    || form.options.length !== 2
    || form.endDate !== defaultEndDate
    || pollType !== 'standard'
    || isAnonymous;

  useEffect(() => () => { mountedRef.current = false; }, []);
  useFocusEffect(useCallback(() => {
    screenFocusedRef.current = true;
    return () => { screenFocusedRef.current = false; };
  }, []));

  draftSnapshotRef.current = { ...form, pollType, isAnonymous };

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
    void loadCreationDraft<PollCreationDraft>(draftScope).then((restored) => {
      if (!active || draftEditedRef.current || !isPollCreationDraft(restored)) return;
      const dirty = restored.question.trim() !== ''
        || restored.description.trim() !== ''
        || Boolean(restored.category?.trim())
        || restored.options.some(option => option.trim() !== '')
        || restored.options.length !== 2
        || restored.pollType !== 'standard'
        || restored.isAnonymous;
      if (!dirty) return;
      const endDatePassed = typeof restored.endDate === 'string' && restored.endDate < dayFromToday(0);
      setForm({
        question: restored.question,
        description: restored.description,
        category: restored.category ?? '',
        options: restored.options,
        endDate: restored.endDate === undefined || endDatePassed ? defaultPollEndDate() : restored.endDate,
      });
      setPollType(restored.pollType);
      setIsAnonymous(restored.isAnonymous);
      draftSaveEnabledRef.current = true;
      setShowCreate(true);
    }).finally(() => {
      if (active) draftHydratedRef.current = true;
    });
    return () => { active = false; };
  }, [draftScope]);

  useEffect(() => {
    if (!draftHydratedRef.current) return;
    const timer = setTimeout(() => {
      if (isDraftDirty && draftSaveEnabledRef.current && screenFocusedRef.current) void persistDraft();
      else if (!isDraftDirty) void clearDraft();
    }, 400);
    return () => clearTimeout(timer);
  }, [clearDraft, draftScope, form, isAnonymous, isDraftDirty, persistDraft, pollType]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active' && screenFocusedRef.current && draftHydratedRef.current && draftSaveEnabledRef.current && isDraftDirty) {
        void persistDraft();
      }
    });
    return () => subscription.remove();
  }, [draftScope, isDraftDirty, persistDraft]);

  const memberLabel = t('common:labels.member');
  const requestedCursor = useRef<string | null>(null);
  const fetchPolls = useCallback(
    (cursor: string | null) => {
      requestedCursor.current = cursor;
      return groupId
        ? listGroupPolls(groupId, cursor, memberLabel)
        : listPolls(cursor, filter === 'mine' ? { mine: true, category } : { status: filter, category });
    },
    [category, filter, groupId, memberLabel],
  );

  const { items, isLoading, isLoadingMore, error, hasMore, loadMore, refresh } =
    usePaginatedApi<Poll, PollListResponse>(fetchPolls, extractPollsPage, [groupId, invalidGroupId, filter, category], { enabled: !invalidGroupId });

  const loadCategories = useCallback(async () => {
    if (groupId || invalidGroupId) return;
    try {
      const response = await getPollCategories();
      if (mountedRef.current && Array.isArray(response?.data)) setCategories(response.data);
    } catch {
      // The filter is an extra: without it the list still works.
    }
  }, [groupId, invalidGroupId]);
  useEffect(() => { void loadCategories(); }, [loadCategories]);

  /*
    🔴 Voting used to call `refresh()`, which resets the paginated list to page one.
    A member who had scrolled through four pages of polls, voted on one, and was thrown
    back to the top with everything below page one gone — and their place in the list
    lost. Audit 2026-09-07 F-17, fixed 2026-09-08.

    Refreshing was never needed: the vote endpoint returns the poll's new state and
    `PollCard` already renders from it. This keeps that authoritative copy, so the
    result survives any later re-render of the list, without discarding a single page.
  */
  const [changedPolls, setChangedPolls] = useState<Record<number, Partial<PollData>>>({});
  const [deletedPolls, setDeletedPolls] = useState<number[]>([]);

  const visibleItems = useMemo(
    () => items
      .filter((poll) => !deletedPolls.includes(poll.id))
      .map((poll) => (changedPolls[poll.id] ? { ...poll, ...changedPolls[poll.id] } : poll)),
    [changedPolls, deletedPolls, items],
  );

  const keepChange = useCallback((pollId: number, updated: PollData) => {
    setChangedPolls((current) => ({ ...current, [pollId]: { ...current[pollId], ...updated } }));
  }, []);

  // A vote, an edit or a close made on the poll's own page shows here too.
  useEffect(() => onPollChange((change) => {
    if (change.type === 'updated') keepChange(change.poll.id, change.poll);
    else setDeletedPolls((current) => [...current, change.id]);
  }), [keepChange]);

  const handleRefresh = useCallback(() => {
    setIsRefreshing(true);
    wasRefreshingRef.current = true;
    // A deliberate pull-to-refresh DOES start over, so the server's counts win again.
    setChangedPolls({});
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (wasRefreshingRef.current && !isLoading && isRefreshing) {
      wasRefreshingRef.current = false;
      setIsRefreshing(false);
    }
  }, [isLoading, isRefreshing]);

  useEffect(() => {
    if (shouldOpenCreate) {
      setShowCreate(true);
    }
  }, [shouldOpenCreate]);

  async function handleCreatePoll() {
    if (creatingRef.current || invalidGroupId) return;
    const problem = wordsProblem(form) ?? endDateProblem(form.endDate);
    if (problem) {
      showToast({ title: t('pollsScreen.createMissingTitle'), description: t(problem.key), variant: 'warning' });
      return;
    }

    creatingRef.current = true;
    setIsCreating(true);
    try {
      const payload = {
        question: form.question.trim(),
        description: form.description.trim() || undefined,
        category: form.category.trim() || undefined,
        options: filledOptions(form.options),
        expires_at: form.endDate ?? undefined,
        poll_type: pollType,
        is_anonymous: isAnonymous,
        ...(groupId ? { group_id: groupId } : {}),
      } as const;
      const operation = await reservePollCreationOperation(JSON.stringify(payload));
      await createPoll(payload, operation.key);
      markFeedStale();
      draftSaveEnabledRef.current = false;
      const cleared = await clearDraft();
      if (!cleared) {
        draftSaveEnabledRef.current = true;
        showToast({ title: t('common:draftStorage.title'), description: t('common:draftStorage.message'), variant: 'warning' });
        return;
      }
      await completePollCreationOperation(operation);
      if (!mountedRef.current) return;
      setForm(emptyPollForm());
      setPollType('standard');
      setIsAnonymous(false);
      setShowCreate(false);
      showToast({ title: t('pollsScreen.createdTitle'), description: t('pollsScreen.createdMessage'), variant: 'success' });
      // Show the new poll: it is open, and a category filter must not hide it.
      if (filter === 'closed') setFilter('open');
      if (category !== null) setCategory(null);
      if (filter !== 'closed' && category === null) refresh();
      void loadCategories();
    } catch (err) {
      if (!mountedRef.current) return;
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('pollsScreen.createError')), variant: 'danger' });
    } finally {
      creatingRef.current = false;
      if (mountedRef.current) setIsCreating(false);
    }
  }

  function markDraftEdited() {
    draftEditedRef.current = true;
    draftSaveEnabledRef.current = true;
  }

  function changeForm(patch: Partial<PollFormValues>) {
    markDraftEdited();
    setForm((current) => ({ ...current, ...patch }));
  }

  const discardDraft = useCallback(async () => {
    if (discardingDraftRef.current) return;
    discardingDraftRef.current = true;
    draftEditedRef.current = true;
    draftSaveEnabledRef.current = false;
    if (isDraftDirty) {
      setIsCreating(true);
      const cleared = await clearCreationDraft(draftScope);
      if (!cleared) {
        discardingDraftRef.current = false;
        draftSaveEnabledRef.current = true;
        if (mountedRef.current) {
          setIsCreating(false);
          setDraftStorageFailed(true);
        }
        return;
      }
    }
    setForm({ ...emptyPollForm(), endDate: defaultEndDate });
    setPollType('standard');
    setIsAnonymous(false);
    setShowCreate(false);
    setDraftStorageFailed(false);
    setIsCreating(false);
    discardingDraftRef.current = false;
  }, [defaultEndDate, draftScope, isDraftDirty]);

  const requestCloseCreate = useCallback(() => {
    if (isCreating) {
      confirmDraftLeave({
        title: t('common:unsavedSaving.title'),
        message: t('common:unsavedSaving.message'),
        confirmLabel: t('common:unsavedSaving.leave'),
        cancelLabel: t('common:unsavedSaving.wait'),
        variant: 'danger',
        onConfirm: discardDraft,
      });
      return;
    }
    if (isDraftDirty) {
      confirmDraftLeave({
        title: t('common:unsavedChanges.title'),
        message: t('common:unsavedChanges.message'),
        confirmLabel: t('common:unsavedChanges.discard'),
        cancelLabel: t('common:buttons.cancel'),
        variant: 'danger',
        onConfirm: discardDraft,
      });
      return;
    }
    discardDraft();
  }, [confirmDraftLeave, discardDraft, isCreating, isDraftDirty, t]);

  useUnsavedChangesGuard({
    isDirty: showCreate && isDraftDirty,
    isSaving: isCreating,
    confirm: confirmDraftLeave,
    title: t('common:unsavedChanges.title'),
    message: t('common:unsavedChanges.message'),
    discardLabel: t('common:unsavedChanges.discard'),
    cancelLabel: t('common:buttons.cancel'),
  });

  const renderItem = useCallback(
    ({ item }: { item: Poll }) => (
      <PollListCard poll={item} primary={primary} t={t} onVoted={(updated) => announcePollChange({ type: 'updated', poll: { ...item, ...updated } })} />
    ),
    [primary, t],
  );

  const emptyMessage = category
    ? t('pollsScreen.emptyCategory', { category })
    : t({ open: 'pollsScreen.emptySubtitle', closed: 'pollsScreen.emptyClosed', mine: 'pollsScreen.emptyMine' }[filter]);

  return (
    <ModalErrorBoundary>
      <SafeAreaView testID="polls-screen" className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
        <AppTopBar title={t('pollsScreen.title')} backLabel={t('common:back')} fallbackHref="/(tabs)/home" />

        <KeyboardAvoidingView
          style={{ flex: 1, backgroundColor: theme.bg }}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
        <FlatList
          testID="polls-list"
          data={visibleItems}
          keyExtractor={(poll) => `poll-${poll.id}`}
          renderItem={renderItem}
          style={{ flex: 1, backgroundColor: theme.bg }}
          refreshControl={
            <RefreshControl refreshing={isRefreshing} onRefresh={handleRefresh} tintColor={primary} colors={[primary]} />
          }
          onEndReached={() => { if (hasMore && !error) loadMore(); }}
          onEndReachedThreshold={0.3}
          ListHeaderComponent={
            <View className="gap-3 px-4 pb-4">
              <HeroCard className="overflow-hidden rounded-panel p-0">
                <View className="h-1.5" style={{ backgroundColor: primary }} />
                <HeroCard.Body key={`poll-hero-${scaleKey}`} className="gap-4 p-4">
                  <View testID="polls-hero-layout" className={`${isLargeText ? '' : 'flex-row items-start'} gap-3`}>
                    <View className="size-12 items-center justify-center rounded-2xl" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
                      <Ionicons name="stats-chart-outline" size={24} color={primary} />
                    </View>
                    <View className="min-w-0 flex-1 gap-1">
                      <Text className="text-xs font-semibold uppercase text-muted-foreground" numberOfLines={isLargeText ? 0 : 2}>
                        {t('pollsScreen.heroEyebrow')}
                      </Text>
                      <Text className="text-2xl font-bold leading-8 text-foreground">
                        {t('pollsScreen.title')}
                      </Text>
                      <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={isLargeText ? 0 : 3}>
                        {t('pollsScreen.subtitle')}
                      </Text>
                    </View>
                  </View>

                  <HeroButton
                    variant={showCreate ? 'secondary' : 'primary'}
                    isDisabled={isCreating}
                    onPress={() => {
                      if (showCreate) requestCloseCreate();
                      else setShowCreate(true);
                    }}
                    accessibilityLabel={t('pollsScreen.createPoll')}
                  >
                    {showCreate ? <Ionicons name="close-outline" size={18} color={primary} /> : <AccentIcon name="add-circle-outline" size={18} />}
                    <HeroButton.Label>{showCreate ? t('common:buttons.cancel') : t('pollsScreen.createPoll')}</HeroButton.Label>
                  </HeroButton>
                </HeroCard.Body>
              </HeroCard>
              {showCreate ? (
                <HeroCard variant="secondary" className="rounded-panel p-0">
                  <HeroCard.Body className="gap-4 p-4">
                    <DraftStorageWarning visible={draftStorageFailed} testID="poll-draft-storage-warning" />
                    <View className="flex-row items-center gap-3">
                      <View className="size-10 items-center justify-center rounded-2xl" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
                        <Ionicons name="create-outline" size={20} color={primary} />
                      </View>
                      <Text className="min-w-0 flex-1 text-base font-semibold" style={{ color: theme.text }}>
                        {t('pollsScreen.createTitle')}
                      </Text>
                    </View>
                    <PollWordFields values={form} onChange={changeForm} disabled={isCreating} />
                    <PollEndDateField value={form.endDate} onChange={(endDate) => changeForm({ endDate })} disabled={isCreating} />
                    <View className="gap-2">
                      <Text className="text-sm font-semibold" style={{ color: theme.text }}>{t('pollsScreen.typeLabel')}</Text>
                      <View className="flex-row gap-2">
                        <HeroButton
                          className="flex-1"
                          variant={pollType === 'standard' ? 'primary' : 'secondary'}
                          isDisabled={isCreating}
                          onPress={() => {
                            markDraftEdited();
                            setPollType('standard');
                          }}
                          accessibilityState={{ selected: pollType === 'standard' }}
                        >
                          <HeroButton.Label>{t('pollsScreen.typeStandard')}</HeroButton.Label>
                        </HeroButton>
                        <HeroButton
                          className="flex-1"
                          variant={pollType === 'ranked' ? 'primary' : 'secondary'}
                          isDisabled={isCreating}
                          onPress={() => {
                            markDraftEdited();
                            setPollType('ranked');
                          }}
                          accessibilityState={{ selected: pollType === 'ranked' }}
                        >
                          <HeroButton.Label>{t('pollsScreen.typeRanked')}</HeroButton.Label>
                        </HeroButton>
                      </View>
                      <Text className="text-xs leading-4" style={{ color: theme.textSecondary }}>
                        {t(pollType === 'ranked' ? 'pollsScreen.typeRankedHelp' : 'pollsScreen.typeStandardHelp')}
                      </Text>
                      <HeroButton
                        variant={isAnonymous ? 'primary' : 'secondary'}
                        isDisabled={isCreating}
                        onPress={() => {
                          markDraftEdited();
                          setIsAnonymous((value) => !value);
                        }}
                        accessibilityState={{ checked: isAnonymous }}
                      >
                        <Ionicons name={isAnonymous ? 'checkbox-outline' : 'square-outline'} size={18} color={isAnonymous ? theme.onPrimary : primary} />
                        <HeroButton.Label>{t('pollsScreen.anonymous')}</HeroButton.Label>
                      </HeroButton>
                    </View>
                    <View className="gap-2">
                      <HeroButton
                        variant="primary"
                        isDisabled={isCreating}
                        onPress={() => void handleCreatePoll()}
                        accessibilityLabel={t('pollsScreen.submitPoll')}
                        style={{ backgroundColor: isCreating ? theme.border : primary }}
                      >
                        {isCreating ? <LoadingSpinner /> : <AccentIcon name="checkmark-outline" size={16} />}
                        <HeroButton.Label>{isCreating ? t('pollsScreen.creating') : t('pollsScreen.submitPoll')}</HeroButton.Label>
                      </HeroButton>
                    </View>
                  </HeroCard.Body>
                </HeroCard>
              ) : null}
              {groupId ? null : (
                <View className="gap-3">
                  <View accessibilityLabel={t('pollsScreen.filterLabel')}>
                    <ChoiceChips
                      testID="polls-filter"
                      options={toOptions(FILTERS, (value) => t(FILTER_LABELS[value]))}
                      selected={filter}
                      onSelect={(value) => { if (value) setFilter(value); }}
                    />
                  </View>
                  {categories.length > 0 ? (
                    <ChoiceChips
                      testID="polls-category"
                      label={t('pollsScreen.categoryFilterLabel')}
                      options={toOptions([ALL_CATEGORIES, ...categories], (value) => (value === ALL_CATEGORIES ? t('pollsScreen.allCategories') : value))}
                      selected={category ?? ALL_CATEGORIES}
                      onSelect={(value) => setCategory(!value || value === ALL_CATEGORIES ? null : value)}
                    />
                  ) : null}
                </View>
              )}
            </View>
          }
          ListEmptyComponent={
            isLoading ? (
              <LoadingSpinner />
            ) : error ? (
              <HeroCard variant="secondary" className="mx-4 my-6">
                <HeroCard.Body className="items-center gap-4">
                  <Ionicons name="cloud-offline-outline" size={30} color={primary} />
                  <Text className="text-center text-base font-semibold text-foreground">
                    {t('pollsScreen.errorTitle')}
                  </Text>
                  <Text className="text-center text-sm text-danger">{error}</Text>
                  <HeroButton variant="primary" onPress={() => void refresh()}>
                    <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
                  </HeroButton>
                </HeroCard.Body>
              </HeroCard>
            ) : (
              <EmptyState
                icon="stats-chart-outline"
                title={t('pollsScreen.emptyTitle')}
                subtitle={emptyMessage}
              />
            )
          }
          ListFooterComponent={
            error && items.length > 0 ? (
              <ErrorState subtitle={error} onRetry={() => { if (requestedCursor.current !== null) loadMore(); else refresh(); }} isRetrying={isLoading || isLoadingMore} />
            ) : isLoadingMore ? (
              <View className="items-center py-4">
                <Spinner size="sm" />
              </View>
            ) : !hasMore && items.length > 0 && !isLoading ? (
              <View className="items-center py-4">
                <Text className="text-xs text-muted-foreground">{t('common:endOfList')}</Text>
              </View>
            ) : null
          }
          contentContainerStyle={{ flexGrow: 1, paddingBottom: 112, backgroundColor: theme.bg }}
        />
        </KeyboardAvoidingView>
        {draftLeaveDialog}
      </SafeAreaView>
    </ModalErrorBoundary>
  );
}

function PollListCard({
  poll,
  primary,
  t,
  onVoted,
}: {
  poll: Poll;
  primary: string;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onVoted: (updated: PollData) => void;
}) {
  const { width, fontScale } = useWindowDimensions();
  const isLargeText = width < 320 || fontScale > 1.3;
  const scaleKey = isLargeText ? 'large' : 'compact';
  const isOpen = isPollOpen(poll);

  return (
    <HeroCard variant="default" className="mx-4 mb-4 overflow-hidden rounded-panel p-0">
      <HeroCard.Body key={`poll-feed-${poll.id}-${scaleKey}`} className="gap-4 p-4">
        <View testID={`poll-feed-header-${poll.id}`} className={`${isLargeText ? '' : 'flex-row items-start'} gap-3`}>
          <View className="size-10 items-center justify-center rounded-2xl" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
            <Ionicons name="stats-chart-outline" size={19} color={primary} />
          </View>
          <View className="min-w-0 flex-1 gap-1">
            <Text
              testID={`poll-feed-title-${poll.id}`}
              accessibilityRole="header"
              className="text-base font-semibold leading-6 text-foreground"
              numberOfLines={isLargeText ? 0 : 4}
            >
              {poll.question}
            </Text>
            <Text className="text-xs text-muted-foreground" numberOfLines={isLargeText ? 0 : 1}>
              {poll.creator?.name || t('common:labels.member')}
            </Text>
          </View>
        </View>

        <View className="flex-row flex-wrap gap-2">
          <Chip size="sm" variant={isOpen ? 'secondary' : 'soft'} color={isOpen ? 'accent' : 'default'}>
            <Ionicons name={isOpen ? 'radio-button-on-outline' : 'lock-closed-outline'} size={12} color={primary} />
            <Chip.Label>{isOpen ? t('pollsScreen.statusOpen') : t('pollsScreen.statusClosed')}</Chip.Label>
          </Chip>
          {poll.category ? (
            <Chip size="sm" variant="soft">
              <Chip.Label>{poll.category}</Chip.Label>
            </Chip>
          ) : null}
        </View>

        <PollCard pollData={poll} itemId={poll.id} onVoted={onVoted} showQuestion={false} />

        <HeroButton
          variant="secondary"
          onPress={() => router.push({ pathname: '/(modals)/poll-detail', params: { id: String(poll.id) } } as unknown as Href)}
          accessibilityLabel={`${t('pollsScreen.viewPoll')}: ${poll.question}`}
        >
          <HeroButton.Label>{t('pollsScreen.viewPoll')}</HeroButton.Label>
        </HeroButton>
      </HeroCard.Body>
    </HeroCard>
  );
}

function PollsRoute() {
  const { tenant } = useTenant();
  const { user } = useAuth();
  const params = useLocalSearchParams<{ group_id?: string | string[] }>();
  const rawGroupId = Array.isArray(params.group_id) ? params.group_id[0] : params.group_id;
  const parsedGroupId = rawGroupId === undefined ? null : Number(rawGroupId);
  const groupId = parsedGroupId !== null && Number.isInteger(parsedGroupId) && parsedGroupId > 0 ? parsedGroupId : null;
  const invalidGroupId = rawGroupId !== undefined && groupId === null;
  const tenantIdentity = tenant?.id ?? tenant?.slug ?? 'no-tenant';
  const userIdentity = user?.id ?? 'no-user';
  const draftScope = useMemo<CreationDraftScope>(() => ({
    kind: 'poll',
    tenantId: tenantIdentity,
    userId: userIdentity,
    ...(groupId ? { contextId: `group:${groupId}` } : {}),
  }), [groupId, tenantIdentity, userIdentity]);
  return <PollsScreen key={`${tenantIdentity}:${userIdentity}:${groupId ?? 'community'}`} draftScope={draftScope} groupId={groupId} invalidGroupId={invalidGroupId} />;
}

export default withRouteGate(PollsRoute, 'polls');
