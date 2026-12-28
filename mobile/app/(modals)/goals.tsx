// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Goals: the member's own, the ones other members would like a buddy for, and the ones the
 * member is the buddy of. A card opens the goal; everything that changes it is there.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import CreateGoalSheet from '@/components/goals/CreateGoalSheet';
import GoalCard from '@/components/goals/GoalCard';
import GoalTemplatesSheet from '@/components/goals/GoalTemplatesSheet';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import { useAppToast } from '@/components/ui/AppToast';
import AppTopBar from '@/components/ui/AppTopBar';
import { Choice, ChoiceStrip } from '@/components/ui/ChoiceStrip';
import ErrorState from '@/components/ui/ErrorState';
import ListMessage from '@/components/ui/ListMessage';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useConfirm } from '@/components/ui/useConfirm';
import { withRouteGate } from '@/components/withRouteGate';
import { getBuddyGoals, getDiscoverGoals, getGoals, type Goal, type GoalsResponse, type GoalTemplate } from '@/lib/api/goals';
import { clearCreationDraft, type CreationDraftScope } from '@/lib/creationDraftStore';
import { goalStatus } from '@/lib/goals/goalValues';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';
import { useParamTab } from '@/lib/hooks/useParamTab';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';

const TABS = ['mine', 'discover', 'buddying'] as const;
type Tab = (typeof TABS)[number];
const FETCHERS: Record<Tab, (cursor: string | null) => Promise<GoalsResponse>> = {
  mine: getGoals,
  discover: getDiscoverGoals,
  buddying: getBuddyGoals,
};
const RANK = { active: 0, completed: 1, abandoned: 2 };

function resolveTab(raw: string | undefined): Tab | null {
  return TABS.find((tab) => tab === raw) ?? null;
}

function extractPage(response: GoalsResponse) {
  return {
    items: Array.isArray(response.data) ? response.data : [],
    cursor: response.meta?.cursor ?? null,
    hasMore: Boolean(response.meta?.has_more),
  };
}

function GoalsScreen({ draftScope }: { draftScope: CreationDraftScope }) {
  const { t } = useTranslation(['goals', 'common']);
  const primary = usePrimaryColor();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useParamTab<Tab>(params.tab, resolveTab, 'mine');
  const [showForm, setShowForm] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [template, setTemplate] = useState<{ chosen: GoalTemplate } | null>(null);
  const [draft, setDraft] = useState({ isDirty: false, isSaving: false });
  const [discardVersion, setDiscardVersion] = useState(0);
  const discardingRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => () => { mountedRef.current = false; }, []);

  const { items, isLoading, isLoadingMore, error, hasMore, hasLoadedMore, loadMore, refresh } =
    usePaginatedApi<Goal, GoalsResponse>(FETCHERS[tab], extractPage, [tab]);

  const goals = useMemo(
    () => (tab === 'mine' ? [...items].sort((a, b) => RANK[goalStatus(a)] - RANK[goalStatus(b)]) : items),
    [items, tab],
  );

  // What changed on a goal's own page shows on return, unless that would lose the member's place.
  const latest = useRef({ refresh, keepsPlace: false });
  latest.current = { refresh, keepsPlace: Boolean(hasLoadedMore) };
  const focusedBefore = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (focusedBefore.current && !latest.current.keepsPlace) latest.current.refresh();
      focusedBefore.current = true;
    }, []),
  );

  function open(goal: Goal) {
    router.push({ pathname: '/(modals)/goal-detail', params: { id: String(goal.id) } } as unknown as Href);
  }

  const discardDraft = useCallback(async () => {
    if (discardingRef.current) return;
    discardingRef.current = true;
    if (draft.isDirty) {
      setDraft((current) => ({ ...current, isSaving: true }));
      const cleared = await clearCreationDraft(draftScope);
      if (!cleared) {
        discardingRef.current = false;
        if (mountedRef.current) {
          setDraft((current) => ({ ...current, isSaving: false }));
          showToast({ title: t('common:draftStorage.title'), description: t('common:draftStorage.message'), variant: 'warning' });
        }
        return;
      }
    }
    setDraft({ isDirty: false, isSaving: false });
    setDiscardVersion((version) => version + 1);
    setShowForm(false);
    discardingRef.current = false;
  }, [draft.isDirty, draftScope, showToast, t]);

  function requestCloseForm() {
    if (!showForm) return;
    const close = () => { void discardDraft(); };
    if (!draft.isSaving && !draft.isDirty) { close(); return; }
    const words = draft.isSaving
      ? { title: 'common:unsavedSaving.title', message: 'common:unsavedSaving.message', confirm: 'common:unsavedSaving.leave', cancel: 'common:unsavedSaving.wait' }
      : { title: 'common:unsavedChanges.title', message: 'common:unsavedChanges.message', confirm: 'common:unsavedChanges.discard', cancel: 'common:buttons.cancel' };
    confirm({
      title: t(words.title),
      message: t(words.message),
      confirmLabel: t(words.confirm),
      cancelLabel: t(words.cancel),
      variant: 'danger',
      onConfirm: close,
    });
  }

  useUnsavedChangesGuard({
    isDirty: showForm && draft.isDirty,
    isSaving: draft.isSaving,
    confirm,
    title: t('common:unsavedChanges.title'),
    message: t('common:unsavedChanges.message'),
    discardLabel: t('common:unsavedChanges.discard'),
    cancelLabel: t('common:buttons.cancel'),
  });

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar
        title={t('title')}
        backLabel={t('common:back')}
        fallbackHref="/(tabs)/home"
        rightAction={{ accessibilityLabel: t('addGoal'), icon: 'add-outline', onPress: () => setShowForm(true) }}
      />
      <View className="pb-2 pt-1">
        <ChoiceStrip label={t('tabs.label')}>
          {TABS.map((value) => (
            <Choice key={value} label={t(`tabs.${value}`)} selected={value === tab} onPress={() => setTab(value)} testID={`goals-tab-${value}`} />
          ))}
        </ChoiceStrip>
      </View>
      <FlatList<Goal>
        // Each list starts at its own top.
        key={tab}
        testID="goals-list"
        data={goals}
        keyExtractor={(item) => String(item.id)}
        renderItem={({ item }) => <GoalCard goal={item} showOwner={tab !== 'mine'} onPress={() => open(item)} />}
        contentContainerStyle={{ gap: 12, paddingHorizontal: 16, paddingBottom: 48 }}
        refreshControl={<RefreshControl refreshing={isLoading && items.length > 0} onRefresh={refresh} tintColor={primary} colors={[primary]} />}
        onEndReached={() => { if (hasMore) loadMore(); }}
        onEndReachedThreshold={0.3}
        ListEmptyComponent={isLoading ? <LoadingSpinner /> : error ? (
          <ErrorState subtitle={error} onRetry={refresh} isRetrying={isLoading} />
        ) : (
          <ListMessage
            icon={tab === 'mine' ? 'flag-outline' : 'people-outline'}
            title={t(tab === 'mine' ? 'noGoals' : `empty.${tab}Title`)}
            subtitle={t(tab === 'mine' ? 'noGoalsHint' : `empty.${tab}Hint`)}
          >
            {tab === 'mine' ? (
              <HeroButton onPress={() => setShowForm(true)} testID="goals-add"><HeroButton.Label>{t('addGoal')}</HeroButton.Label></HeroButton>
            ) : tab === 'buddying' ? (
              <HeroButton variant="secondary" onPress={() => setTab('discover')}><HeroButton.Label>{t('tabs.discover')}</HeroButton.Label></HeroButton>
            ) : null}
          </ListMessage>
        )}
        ListFooterComponent={error && items.length > 0 ? (
          <ErrorState subtitle={error} onRetry={hasMore ? loadMore : refresh} isRetrying={isLoading || isLoadingMore} />
        ) : isLoadingMore ? <View className="items-center py-4"><Spinner size="sm" /></View> : null}
      />

      <CreateGoalSheet
        visible={showForm}
        template={template}
        onCreated={(goal) => { setShowForm(false); setTab('mine'); open(goal); }}
        onCancel={requestCloseForm}
        onUseTemplate={() => { setShowForm(false); setShowTemplates(true); }}
        onDraftStateChange={setDraft}
        onDraftRestored={() => setShowForm(true)}
        draftScope={draftScope}
        discardVersion={discardVersion}
      />
      <GoalTemplatesSheet
        visible={showTemplates}
        onClose={() => setShowTemplates(false)}
        onChoose={(chosen) => { setTemplate({ chosen }); setShowTemplates(false); setShowForm(true); }}
      />
      {confirmDialog}
    </SafeAreaView>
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
  return (
    <ModalErrorBoundary>
      <GoalsScreen key={`${tenantIdentity}:${userIdentity}`} draftScope={draftScope} />
    </ModalErrorBoundary>
  );
}

export default withRouteGate(GoalsRoute, 'goals');
