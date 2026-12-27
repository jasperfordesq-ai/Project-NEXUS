// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, type Href, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { ChallengeCardSkeleton } from '@/components/ideation/ChallengeCard';
import ChallengeComments from '@/components/ideation/ChallengeComments';
import {
  ChallengeAbout, ChallengeDrafts, ChallengeOutcome, ChallengeRules, ChallengeTags, ChallengeTeams,
} from '@/components/ideation/challengeSections';
import IdeaCard from '@/components/ideation/IdeaCard';
import IdeaForm from '@/components/ideation/IdeaForm';
import { ListEnd, ListFailed } from '@/components/ideation/listParts';
import OutcomeSheet from '@/components/ideation/OutcomeSheet';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import ActionSheet from '@/components/ui/ActionSheet';
import AccentIcon from '@/components/ui/AccentIcon';
import { useAppToast } from '@/components/ui/AppToast';
import AppTopBar from '@/components/ui/AppTopBar';
import { Choice, ChoiceStrip } from '@/components/ui/ChoiceStrip';
import EmptyState from '@/components/ui/EmptyState';
import { Ionicons } from '@/components/ui/Icon';
import ListMessage from '@/components/ui/ListMessage';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { useConfirm } from '@/components/ui/useConfirm';
import { withRouteGate } from '@/components/withRouteGate';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  deleteIdeationChallenge,
  duplicateIdeationChallenge,
  getIdeationCampaigns,
  getIdeationChallenge,
  getIdeationDrafts,
  getIdeationIdeas,
  getIdeationOutcome,
  getIdeationTeams,
  linkIdeationCampaign,
  setIdeationChallengeStatus,
  toggleIdeationSaved,
  type IdeationCampaign,
  type IdeationChallenge,
  type IdeationIdea,
  type IdeationSort,
  type IdeationStatus,
} from '@/lib/api/ideation';
import { isRefusalStatus } from '@/lib/api/refusal';
import { useApi } from '@/lib/hooks/useApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { NEXT_STATUSES } from '@/lib/ideation/challengeStage';
import { announceIdeationChange, onIdeationChange } from '@/lib/ideation/ideationChanges';
import { mayRunChallenges } from '@/lib/ideation/organiser';
import { leavePage, sharePage } from '@/lib/ideation/pageActions';
import { useIdeaSupport } from '@/components/ideation/useIdeaSupport';
import { useIdeationList } from '@/lib/ideation/useIdeationList';
import { useBottomInset } from '@/lib/ui/rootInsets';

const LIST = '/(modals)/ideation' as Href;
type Sheet = 'menu' | 'status' | 'campaign' | 'outcome' | null;

function IdeationDetailScreen({ challengeId }: { challengeId: number }) {
  const { t } = useTranslation(['ideation', 'common']);
  const { user } = useAuth();
  const { tenant } = useTenant();
  const theme = useTheme();
  const primary = usePrimaryColor();
  const bottomInset = useBottomInset();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const { supportingId, support } = useIdeaSupport();

  const [sort, setSort] = useState<IdeationSort>('votes');
  const [sheet, setSheet] = useState<Sheet>(null);
  const [campaigns, setCampaigns] = useState<IdeationCampaign[]>([]);
  const [isWriting, setIsWriting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const enabled = challengeId > 0;
  const { data, isLoading, error, errorStatus, refresh } = useApi(() => getIdeationChallenge(challengeId), [challengeId], { enabled });
  // What changed since the page was read. A fresh reading replaces it.
  const [patch, setPatch] = useState<{ of: IdeationChallenge | null; fields: Partial<IdeationChallenge> }>({ of: null, fields: {} });
  const dataRef = useRef(data);
  dataRef.current = data;
  const challenge = useMemo(
    () => (data && patch.of === data ? { ...data, ...patch.fields } : data),
    [data, patch],
  );
  const isManager = challenge?.can_manage ?? mayRunChallenges(user);

  const hasEnded = challenge?.status === 'closed' || challenge?.status === 'archived';
  const ideas = useIdeationList<IdeationIdea>(`${challengeId}:${sort}`, (cursor) => getIdeationIdeas(challengeId, sort, cursor), enabled);
  const drafts = useApi(() => getIdeationDrafts(challengeId), [challengeId], { enabled });
  const teams = useApi(() => getIdeationTeams(challengeId), [challengeId], { enabled });
  const outcome = useApi(() => getIdeationOutcome(challengeId), [challengeId], { enabled: enabled && (hasEnded || (Boolean(challenge) && isManager)) });
  // The author's own are listed apart, and nobody else's are for this page.
  const shownIdeas = useMemo(() => ideas.items.filter((idea) => idea.status !== 'draft'), [ideas.items]);

  const { refresh: refreshIdeas, mutateItems } = ideas;
  const { refresh: refreshDrafts } = drafts;
  const { refresh: refreshTeams } = teams;
  const { refresh: refreshOutcome } = outcome;

  useEffect(() => { if (!isLoading && !ideas.isLoading) setPulling(false); }, [isLoading, ideas.isLoading]);

  // The lists behind this page learn how many ideas there are now, and which stage it is at.
  useEffect(() => {
    if (data) announceIdeationChange({ type: 'challenge', id: data.id, fields: { status: data.status, ideas_count: data.ideas_count, is_favorited: data.is_favorited } });
  }, [data]);

  useEffect(() => onIdeationChange((change) => {
    if (change.type === 'challenges-stale') { refresh(); refreshIdeas(); return; }
    if (change.type === 'challenge') {
      if (change.id !== challengeId) return;
      const of = dataRef.current;
      setPatch((current) => ({ of, fields: current.of === of ? { ...current.fields, ...change.fields } : change.fields }));
      return;
    }
    if (change.type === 'challenge-deleted' || change.challengeId !== challengeId) return;
    if (change.type === 'outcome') { refreshOutcome(); refreshIdeas(); return; }
    if (change.type === 'idea') {
      mutateItems((rows) => rows.map((row) => (row.id === change.id ? { ...row, ...change.fields } : row)));
      return;
    }
    if (change.type === 'idea-deleted') mutateItems((rows) => rows.filter((row) => row.id !== change.id));
    else refreshIdeas();
    refreshDrafts();
    refreshTeams();
    refresh();
  }), [challengeId, mutateItems, refresh, refreshDrafts, refreshIdeas, refreshOutcome, refreshTeams]);

  function refreshAll() {
    refresh();
    refreshIdeas();
    refreshDrafts();
    refreshTeams();
    refreshOutcome();
    setRefreshSignal((value) => value + 1);
  }

  const failed = useCallback((failure: unknown, title = t('common:errors.alertTitle')) => {
    if (mountedRef.current) showToast({ title, description: describeApiError(failure, t('ideation:toast.error_generic')), variant: 'danger' });
  }, [showToast, t]);

  /** One organiser's action at a time; nothing more happens on a page the member has left. */
  async function run(action: () => Promise<void>, title?: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      await action();
    } catch (failure) {
      failed(failure, title);
    } finally {
      busyRef.current = false;
    }
  }

  async function toggleSaved() {
    if (isSaving) return;
    setIsSaving(true);
    try {
      const { favorited } = await toggleIdeationSaved(challengeId);
      announceIdeationChange({ type: 'challenge', id: challengeId, fields: { is_favorited: favorited } });
    } catch (failure) {
      failed(failure);
    } finally {
      if (mountedRef.current) setIsSaving(false);
    }
  }

  function askStatus(to: IdeationStatus, label: string) {
    confirm({
      title: label,
      message: t('ideation:admin.status_message'),
      confirmLabel: label,
      cancelLabel: t('common:buttons.cancel'),
      confirmTestID: 'challenge-status-confirm',
      onConfirm: () => run(async () => {
        await setIdeationChallengeStatus(challengeId, to);
        announceIdeationChange({ type: 'challenge', id: challengeId, fields: { status: to } });
        if (!mountedRef.current) return;
        showToast({ title: t('ideation:admin.status_updated'), variant: 'success' });
        // Who may share or support has changed with it.
        refresh();
        refreshIdeas();
      }),
    });
  }

  function askDelete() {
    confirm({
      title: t('ideation:admin.delete_challenge_title'),
      message: t('ideation:admin.delete_confirm'),
      confirmLabel: t('common:buttons.delete'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      confirmTestID: 'challenge-delete-confirm',
      onConfirm: () => run(async () => {
        await deleteIdeationChallenge(challengeId);
        announceIdeationChange({ type: 'challenge-deleted', id: challengeId });
        if (!mountedRef.current) return;
        showToast({ title: t('ideation:toast.challenge_deleted'), variant: 'success' });
        leavePage(LIST);
      }),
    });
  }

  const duplicate = () => run(async () => {
    const copy = await duplicateIdeationChallenge(challengeId);
    announceIdeationChange({ type: 'challenges-stale' });
    if (!mountedRef.current) return;
    showToast({ title: t('ideation:duplicate.success'), variant: 'success' });
    router.push({ pathname: '/(modals)/ideation-detail', params: { id: String(copy.id) } } as unknown as Href);
  }, t('ideation:duplicate.error'));

  const chooseCampaign = () => run(async () => {
    const page = await getIdeationCampaigns();
    if (!mountedRef.current) return;
    if (page.items.length === 0) showToast({ title: t('ideation:admin.no_campaigns'), variant: 'warning' });
    else { setCampaigns(page.items); setSheet('campaign'); }
  });

  const addToCampaign = (campaign: IdeationCampaign) => run(async () => {
    await linkIdeationCampaign(campaign.id, challengeId);
    if (mountedRef.current) showToast({ title: t('ideation:admin.added_to_campaign'), description: campaign.title, variant: 'success' });
  });

  const share = () => sharePage(challenge?.title ?? '', tenant?.slug, `/ideation/${challengeId}`);
  const nextStatuses = challenge ? NEXT_STATUSES[challenge.status] ?? [] : [];

  const refused = !challenge && isRefusalStatus(errorStatus);
  const unavailable = submissionUnavailableReason(challenge);
  const canShare = Boolean(challenge) && unavailable === null;

  function renderPage() {
    if (!challenge) {
      if (refused || !enabled) {
        return <EmptyState icon="lock-closed-outline" title={t('common:errors.notAvailableTitle')} subtitle={t('common:errors.notAvailableHint')} testID="ideation-challenge-refused" />;
      }
      if (error) {
        return <EmptyState icon="warning-outline" title={t('ideation:detail.load_error')} subtitle={error} actionLabel={t('common:buttons.retry')} onAction={refreshAll} />;
      }
      return <View className="items-center justify-center py-14"><LoadingSpinner /></View>;
    }

    return (
      <FlatList<IdeationIdea>
        testID="ideation-detail-scroll"
        data={shownIdeas}
        keyExtractor={(item) => String(item.id)}
        renderItem={({ item }) => (
          <IdeaCard idea={item} challengeId={challengeId} isSupporting={supportingId === item.id} isLocked={supportingId !== null} onSupport={support} />
        )}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={() => { setPulling(true); refreshAll(); }} tintColor={primary} colors={[primary]} />}
        onEndReached={() => { if (!ideas.nextPageError) ideas.loadMore(); }}
        onEndReachedThreshold={0.3}
        contentContainerStyle={{ paddingBottom: canShare ? 24 : bottomInset + 24 }}
        ListHeaderComponent={(
          <View className="gap-3 pb-2">
            <View className="gap-3 px-4">
              <RefreshFailedNotice error={error} onRetry={refreshAll} isRetrying={isLoading} />
              <ChallengeAbout challenge={challenge} isSaving={isSaving} onSave={() => void toggleSaved()} />
              {outcome.data ? <ChallengeOutcome outcome={outcome.data} /> : null}
              <ChallengeRules challenge={challenge} hasOutcome={Boolean(outcome.data)} />
              <ChallengeTags tags={challenge.tags ?? []} />
              <ChallengeTeams teams={teams.data ?? []} />
              {challenge.status === 'draft' ? null : <ChallengeComments challengeId={challengeId} refreshSignal={refreshSignal} />}
              <ChallengeDrafts drafts={drafts.data ?? []} challengeId={challengeId} />
            </View>
            <View className="gap-3 pt-2">
              <Text accessibilityRole="header" className="px-4 text-lg font-bold" style={{ color: theme.text }}>{t('ideation:ideas.title')}</Text>
              {unavailable ? (
                <View testID="ideation-submission-unavailable" className="mx-4 flex-row items-start gap-2">
                  <Ionicons name="information-circle-outline" size={18} color={theme.textMuted} />
                  <Text className="min-w-0 flex-1 text-sm leading-5" style={{ color: theme.textSecondary }}>
                    {t(`ideation:submissionUnavailable.${unavailable}`)}
                  </Text>
                </View>
              ) : null}
              {shownIdeas.length > 1 || sort === 'newest' ? (
                <ChoiceStrip label={t('ideation:ideas.sort_label')}>
                  <Choice label={t('ideation:ideas.sort_votes')} selected={sort === 'votes'} onPress={() => setSort('votes')} testID="ideas-sort-votes" />
                  <Choice label={t('ideation:ideas.sort_newest')} selected={sort === 'newest'} onPress={() => setSort('newest')} testID="ideas-sort-newest" />
                </ChoiceStrip>
              ) : null}
              {shownIdeas.length > 0 && ideas.firstPageError ? (
                <View className="px-4"><RefreshFailedNotice error={ideas.firstPageError} onRetry={refreshIdeas} isRetrying={ideas.isLoading} /></View>
              ) : null}
            </View>
          </View>
        )}
        ListEmptyComponent={ideas.isLoading
          ? <>{[0, 1, 2].map((key) => <ChallengeCardSkeleton key={key} />)}</>
          : ideas.firstPageError
            ? <ListFailed title={t('ideation:ideas.load_error')} error={ideas.firstPageError} onRetry={refreshIdeas} />
            : <ListMessage icon="bulb-outline" title={t('ideation:noIdeasTitle')} subtitle={canShare ? t('ideation:ideas.empty_description') : undefined} />}
        ListFooterComponent={(
          <ListEnd count={shownIdeas.length} isLoading={ideas.isLoading} isLoadingMore={ideas.isLoadingMore} hasMore={ideas.hasMore} error={ideas.nextPageError} onRetry={ideas.loadMore} />
        )}
      />
    );
  }

  return (
    <SafeAreaView edges={['top', 'left', 'right']} testID="ideation-detail-screen" className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
      {/* The page stays behind the form, so closing the form is a return to the same place in it. */}
      <View style={{ flex: 1 }}>
        <View
          style={{ flex: 1 }}
          accessibilityElementsHidden={isWriting}
          importantForAccessibility={isWriting ? 'no-hide-descendants' : 'auto'}
        >
          {/* One bar at a time: each listens for the phone's Back button. */}
          {isWriting ? null : (
            <AppTopBar
              title={t('ideation:challengeTitle')}
              backLabel={t('common:back')}
              fallbackHref={LIST}
              rightAction={!challenge ? undefined : isManager
                ? { accessibilityLabel: t('ideation:detail.open_menu'), icon: 'ellipsis-horizontal', onPress: () => setSheet('menu') }
                : { accessibilityLabel: t('ideation:detail.share'), icon: 'share-outline', onPress: share }}
            />
          )}
          <View style={{ flex: 1 }}>{renderPage()}</View>
          {canShare ? (
            <View
              className="px-4 pt-3"
              style={{ backgroundColor: theme.bg, borderTopWidth: 1, borderTopColor: theme.border, paddingBottom: Math.max(12, bottomInset + 8) }}
            >
              <HeroButton variant="primary" onPress={() => setIsWriting(true)} testID="ideation-share-idea">
                <AccentIcon name="bulb-outline" size={18} />
                <HeroButton.Label>{t('ideation:ideas.submit')}</HeroButton.Label>
              </HeroButton>
            </View>
          ) : null}
        </View>
        {isWriting ? (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: theme.bg }]}>
            <IdeaForm
              challengeId={challengeId}
              onClose={() => setIsWriting(false)}
              onSaved={(how) => {
                setIsWriting(false);
                // A new idea has no support yet: by "most supported" its author would not find it.
                if (how === 'published') setSort('newest');
                announceIdeationChange({ type: 'ideas-stale', challengeId });
              }}
            />
          </View>
        ) : null}
      </View>

      <ActionSheet
        visible={sheet === 'menu'}
        onClose={() => setSheet(null)}
        title={t('ideation:admin.section')}
        actions={[
          { label: t('ideation:detail.share'), icon: 'share-outline', onPress: () => void share() },
          { label: t('ideation:admin.edit_challenge'), icon: 'create-outline', onPress: () => router.push({ pathname: '/(modals)/new-challenge', params: { id: String(challengeId), mode: 'edit' } } as unknown as Href) },
          ...(nextStatuses.length > 0 ? [{ label: t('ideation:admin.change_status'), icon: 'swap-horizontal-outline', onPress: () => setSheet('status') }] : []),
          { label: t('ideation:admin.record_result'), icon: 'trophy-outline', onPress: () => setSheet('outcome') },
          { label: t('ideation:admin.add_to_campaign'), icon: 'layers-outline', onPress: () => void chooseCampaign() },
          { label: t('ideation:duplicate.button'), icon: 'copy-outline', onPress: () => void duplicate() },
          { label: t('ideation:admin.delete_challenge'), icon: 'trash-outline', destructive: true, onPress: askDelete },
        ]}
      />
      <ActionSheet
        visible={sheet === 'status'}
        onClose={() => setSheet(null)}
        title={t('ideation:admin.change_status')}
        actions={nextStatuses.map(({ to, labelKey }) => {
          const label = t(`ideation:${labelKey}`);
          return { label, onPress: () => askStatus(to, label) };
        })}
      />
      <ActionSheet
        visible={sheet === 'campaign'}
        onClose={() => setSheet(null)}
        title={t('ideation:admin.add_to_campaign')}
        actions={campaigns.map((campaign) => ({ label: campaign.title, icon: 'layers-outline', onPress: () => void addToCampaign(campaign) }))}
      />
      {sheet === 'outcome' ? (
        <OutcomeSheet
          challengeId={challengeId}
          saved={outcome}
          ideas={shownIdeas}
          onMoreIdeas={ideas.hasMore ? ideas.loadMore : undefined}
          isLoadingMore={ideas.isLoadingMore}
          onClose={() => setSheet(null)}
          onSaved={() => { setSheet(null); announceIdeationChange({ type: 'outcome', challengeId }); }}
        />
      ) : null}
      {confirmDialog}
    </SafeAreaView>
  );
}

function submissionUnavailableReason(challenge?: IdeationChallenge | null): IdeationChallenge['submission_unavailable_reason'] {
  if (!challenge || challenge.accepting_submissions === true) return null;
  if (challenge.submission_unavailable_reason) return challenge.submission_unavailable_reason;
  if (challenge.status !== 'open') return 'phase';
  if (challenge.submission_deadline && Date.parse(challenge.submission_deadline) <= Date.now()) return 'deadline';
  if (challenge.max_ideas_per_user != null && (challenge.user_idea_count ?? 0) >= challenge.max_ideas_per_user) return 'limit';
  return null;
}

function IdeationDetailRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { user } = useAuth();
  const { tenant } = useTenant();
  return (
    <ModalErrorBoundary>
      <IdeationDetailScreen
        key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}:${id ?? 'invalid'}`}
        challengeId={Number(id ?? 0) || 0}
      />
    </ModalErrorBoundary>
  );
}

export default withRouteGate(IdeationDetailRoute, 'ideation-detail');
