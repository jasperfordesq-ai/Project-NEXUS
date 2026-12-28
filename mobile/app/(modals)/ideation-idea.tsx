// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { type Href, router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import ContentTranslation from '@/components/ContentTranslation';
import { EventLinkRow, EventSection } from '@/components/events/EventSection';
import { openIdea } from '@/components/ideation/challengeSections';
import IdeaComments from '@/components/ideation/IdeaComments';
import IdeaForm from '@/components/ideation/IdeaForm';
import ProgressSteps from '@/components/ideation/ProgressSteps';
import SupportButton from '@/components/ideation/SupportButton';
import TeamSheet from '@/components/ideation/TeamSheet';
import MemberLink from '@/components/MemberLink';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import ReportMemberSheet, { type ReportMemberTarget } from '@/components/ReportMemberSheet';
import ActionSheet from '@/components/ui/ActionSheet';
import { useAppToast } from '@/components/ui/AppToast';
import AppTopBar from '@/components/ui/AppTopBar';
import Avatar from '@/components/ui/Avatar';
import EmptyState from '@/components/ui/EmptyState';
import { Ionicons } from '@/components/ui/Icon';
import KeyboardAvoidingView from '@/components/ui/KeyboardAvoidingView';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import RemoteImage from '@/components/ui/RemoteImage';
import { Chip } from '@/components/ui/StatusChip';
import { useConfirm } from '@/components/ui/useConfirm';
import { useOpenExternalUrl } from '@/components/ui/useOpenExternalUrl';
import { withRouteGate } from '@/components/withRouteGate';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  deleteIdeationIdea,
  getIdeationIdea,
  getIdeationIdeas,
  getIdeationTeams,
  setIdeationIdeaStatus,
  type IdeationIdea,
  type IdeationIdeaStatus,
  type IdeationMedia,
} from '@/lib/api/ideation';
import { isRefusalStatus } from '@/lib/api/refusal';
import { useApi } from '@/lib/hooks/useApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import { daysLeft, formatDeadline, IDEA_STATUS_COLOUR, ideaStep, isWebAddress } from '@/lib/ideation/challengeStage';
import { announceIdeationChange, onIdeationChange } from '@/lib/ideation/ideationChanges';
import { mayRunChallenges } from '@/lib/ideation/organiser';
import { leavePage, sharePage } from '@/lib/ideation/pageActions';
import { useIdeaSupport } from '@/components/ideation/useIdeaSupport';
import { formatRelativeTime } from '@/lib/utils/formatRelativeTime';
import { useBottomInset } from '@/lib/ui/rootInsets';
import { memberText } from '@/lib/utils/plainText';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';

/** How many other ideas of the challenge are offered at the foot of the page. */
const MORE_SHOWN = 3;

const MEDIA_ICON: Record<IdeationMedia['media_type'], React.ComponentProps<typeof Ionicons>['name']> = {
  link: 'link-outline',
  image: 'image-outline',
  video: 'videocam-outline',
  document: 'document-outline',
};

function challengeHref(id: number): Href {
  return id > 0
    ? ({ pathname: '/(modals)/ideation-detail', params: { id: String(id) } } as unknown as Href)
    : ('/(modals)/ideation' as Href);
}

function IdeationIdeaScreen({ ideaId, routeChallengeId, startsInForm }: {
  ideaId: number;
  routeChallengeId: number;
  /** A draft picked from the challenge page opens straight in its form. */
  startsInForm: boolean;
}) {
  const { t } = useTranslation(['ideation', 'common']);
  const primary = usePrimaryColor();
  const bottomInset = useBottomInset();
  const theme = useTheme();
  const { user } = useAuth();
  const { tenant } = useTenant();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const openExternalUrl = useOpenExternalUrl();
  const { supportingId, support } = useIdeaSupport();

  const [isWriting, setIsWriting] = useState(startsInForm);
  const [sheet, setSheet] = useState<'menu' | 'team' | null>(null);
  const [reporting, setReporting] = useState<ReportMemberTarget | null>(null);
  const [comment, setComment] = useState('');
  const [isPosting, setIsPosting] = useState(false);
  const [formIsDirty, setFormIsDirty] = useState(false);
  // Leaving on purpose: a comment half typed on an idea that is gone is not worth a question.
  const [isLeaving, setIsLeaving] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const { data, isLoading, error, errorStatus, refresh } = useApi(() => getIdeationIdea(ideaId), [ideaId], { enabled: ideaId > 0 });
  const [patch, setPatch] = useState<{ of: IdeationIdea | null; fields: Partial<IdeationIdea> }>({ of: null, fields: {} });
  const dataRef = useRef(data);
  dataRef.current = data;
  const idea = useMemo(() => (data && patch.of === data ? { ...data, ...patch.fields } : data), [data, patch]);

  const challengeId = idea?.challenge_id ?? routeChallengeId;
  const isShared = Boolean(idea) && idea?.status !== 'draft' && idea?.status !== 'withdrawn';
  const teams = useApi(() => getIdeationTeams(challengeId), [challengeId], { enabled: isShared && challengeId > 0 });
  const others = useApi(() => getIdeationIdeas(challengeId, 'votes', null, MORE_SHOWN + 5), [challengeId], { enabled: isShared && challengeId > 0 });
  const { refresh: refreshTeams } = teams;
  const { refresh: refreshOthers } = others;

  useEffect(() => { if (!isLoading) setPulling(false); }, [isLoading]);

  useEffect(() => onIdeationChange((change) => {
    const of = dataRef.current;
    const challengeOf = of?.challenge_id ?? routeChallengeId;
    if (change.type === 'challenges-stale') { refresh(); return; }
    if (change.type === 'challenge') {
      // Another stage: who may support or change this idea has changed with it.
      if (change.id === challengeOf && change.fields.status && of?.challenge && of.challenge.status !== change.fields.status) refresh();
      return;
    }
    if ((change.type === 'ideas-stale' || (change.type === 'idea-deleted' && change.id !== ideaId)) && change.challengeId === challengeOf) {
      refreshOthers();
      return;
    }
    if (change.type !== 'idea' || change.id !== ideaId) return;
    setPatch((current) => ({ of, fields: current.of === of ? { ...current.fields, ...change.fields } : change.fields }));
  }), [ideaId, refresh, refreshOthers, routeChallengeId]);

  useUnsavedChangesGuard({
    // One question at a time: the open form asks for itself once something in it was changed.
    isDirty: !isLeaving && !formIsDirty && Boolean(comment.trim()),
    isSaving: isPosting,
    confirm,
    title: t('common:unsavedChanges.title'),
    message: t('common:unsavedChanges.message'),
    discardLabel: t('common:unsavedChanges.discard'),
    cancelLabel: t('common:buttons.cancel'),
  });

  function refreshAll() {
    refresh();
    refreshTeams();
    others.refresh();
    setRefreshSignal((value) => value + 1);
  }

  async function run(action: () => Promise<void>, fallback: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      await action();
    } catch (failure) {
      if (mountedRef.current) showToast({ title: t('common:errors.alertTitle'), description: describeApiError(failure, fallback), variant: 'danger' });
    } finally {
      busyRef.current = false;
    }
  }

  const isOwner = Boolean(user && idea && idea.user_id === user.id);
  const isManager = idea?.can_manage ?? mayRunChallenges(user);
  const canEdit = Boolean(idea) && idea?.status !== 'withdrawn' && (idea?.can_edit ?? isOwner);
  const team = teams.data?.find((item) => item.idea_id === ideaId);
  const isChosen = idea?.status === 'shortlisted' || idea?.status === 'winner';
  const canMakeTeam = isChosen && !team && Boolean(teams.data) && (isOwner || isManager);

  function askRemove() {
    // The author takes an idea back; an organiser deletes somebody else's.
    const words = isOwner && idea?.status !== 'draft'
      ? { title: 'idea_detail.withdraw_title', message: 'idea_detail.withdraw_message', label: t('ideation:idea_detail.withdraw'), done: 'idea_detail.withdrawn' }
      : { title: 'admin.delete_idea_title', message: 'ideas.delete_confirm', label: t('common:buttons.delete'), done: 'toast.idea_deleted' };
    confirm({
      title: t(`ideation:${words.title}`),
      message: t(`ideation:${words.message}`),
      confirmLabel: words.label,
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      confirmTestID: 'idea-withdraw-confirm',
      onConfirm: () => run(async () => {
        await deleteIdeationIdea(ideaId);
        announceIdeationChange({ type: 'idea-deleted', id: ideaId, challengeId });
        // The member may have left while the request ran; never pull them back.
        if (!mountedRef.current) return;
        setIsLeaving(true);
        showToast({ title: t(`ideation:${words.done}`), variant: 'success' });
        setTimeout(() => { if (mountedRef.current) leavePage(challengeHref(challengeId)); }, 0);
      }, t('ideation:idea_detail.withdraw_failed')),
    });
  }

  function askStatus(status: Exclude<IdeationIdeaStatus, 'draft'>, label: string) {
    confirm({
      title: label,
      message: t('ideation:admin.status_message'),
      confirmLabel: label,
      cancelLabel: t('common:buttons.cancel'),
      confirmTestID: 'idea-status-confirm',
      onConfirm: () => run(async () => {
        await setIdeationIdeaStatus(ideaId, status);
        announceIdeationChange({ type: 'idea', id: ideaId, challengeId, fields: { status } });
        if (!mountedRef.current) return;
        showToast({ title: t('ideation:admin.idea_status_updated'), variant: 'success' });
        refresh();
      }, t('ideation:toast.error_generic')),
    });
  }

  const share = () => sharePage(idea?.title ?? '', tenant?.slug, `/ideation/${challengeId}/ideas/${ideaId}`);
  const statusAction = (status: 'shortlisted' | 'winner' | 'submitted', key: string, icon: string) => {
    const label = t(`ideation:admin.${key}`);
    return { label, icon, onPress: () => askStatus(status, label) };
  };
  const menu = !idea ? [] : [
    ...(isShared ? [{ label: t('ideation:idea_detail.share'), icon: 'share-outline', onPress: () => void share() }] : []),
    ...(canEdit ? [{ label: t('ideation:ideas.edit'), icon: 'create-outline', onPress: () => setIsWriting(true) }] : []),
    ...(isManager && isShared && idea.status !== 'shortlisted' ? [statusAction('shortlisted', 'set_shortlisted', 'star-outline')] : []),
    ...(isManager && isShared && idea.status !== 'winner' ? [statusAction('winner', 'set_winner', 'trophy-outline')] : []),
    ...(isManager && isChosen ? [statusAction('submitted', 'remove_status', 'arrow-undo-outline')] : []),
    ...(isShared && user && !isOwner ? [{ label: t('common:memberReport.titleIdea'), icon: 'flag-outline', onPress: () => setReporting({ type: 'idea', id: ideaId }) }] : []),
    ...(isOwner || isManager ? [{
      label: isOwner && idea.status !== 'draft' ? t('ideation:idea_detail.withdraw') : t('ideation:ideas.delete'),
      icon: 'trash-outline',
      destructive: true,
      onPress: askRemove,
    }] : []),
  ];

  const refused = isRefusalStatus(errorStatus);
  const progress = idea?.challenge && isShared ? ideaStep(idea.status, idea.challenge) : null;
  const votingDays = daysLeft(idea?.challenge?.voting_deadline);
  const supportNote = !idea ? null
    : isOwner ? t('ideation:support.own_idea')
      : idea.can_vote === false ? t('ideation:support.finished')
        : votingDays ? t('ideation:support.days_left', { count: votingDays }) : t('ideation:support.open');
  const moreIdeas = (others.data?.items ?? []).filter((item) => item.id !== ideaId && item.status !== 'draft').slice(0, MORE_SHOWN);

  function renderPage() {
    if (ideaId <= 0 || refused) {
      // A withdrawn idea, or one this member may not see, is not a failure: trying again never helps.
      return <EmptyState icon="lock-closed-outline" title={t('common:errors.notAvailableTitle')} subtitle={t('common:errors.notAvailableHint')} testID="ideation-idea-refused" />;
    }
    if (!idea) {
      return error
        ? <EmptyState icon="warning-outline" title={t('ideation:idea_detail.load_error')} subtitle={error} actionLabel={t('common:buttons.retry')} onAction={refresh} testID="ideation-idea-error" />
        : <LoadingSpinner />;
    }

    const author = idea.creator?.name;
    const when = idea.created_at ? formatRelativeTime(idea.created_at) : null;
    const colour = IDEA_STATUS_COLOUR[idea.status];
    const description = memberText(idea.description);
    const media = (idea.media ?? []).filter((item) => isWebAddress(resolveImageUrl(item.url) ?? item.url));

    return (
      <View className="gap-3">
        <RefreshFailedNotice error={error} onRetry={refreshAll} isRetrying={isLoading} />
        {idea.challenge ? (
          <EventSection>
            <EventLinkRow icon="flag-outline" title={idea.challenge.title} detail={t('ideation:challengeTitle')} onPress={() => router.push(challengeHref(challengeId))} testID="idea-challenge" />
          </EventSection>
        ) : null}

        {idea.image_url ? (
          <RemoteImage uri={resolveImageUrl(idea.image_url)} style={{ width: '100%', height: 220, borderRadius: 16 }} accessibilityLabel={t('ideation:idea_image')} testID="idea-picture" />
        ) : null}

        <EventSection testID="idea-about">
          <Text accessibilityRole="header" className="text-2xl font-bold leading-8" style={{ color: theme.text }}>{idea.title.trim() || t('ideation:ideas.untitled_draft')}</Text>
          {colour ? (
            <View className="flex-row"><Chip size="sm" variant="soft" color={colour}><Chip.Label>{t(`ideation:ideaStatus.${idea.status}`)}</Chip.Label></Chip></View>
          ) : null}
          {author ? (
            <MemberLink memberId={idea.creator?.id} name={author} details={[when]} contentClassName="min-h-12 flex-row items-center gap-3" testID="idea-author">
              <Avatar uri={idea.creator?.avatar_url} name={author} size={36} decorative />
              <View className="min-w-0 flex-1">
                <Text className="text-sm font-semibold" style={{ color: theme.text }}>{author}</Text>
                {when ? <Text className="text-xs" style={{ color: theme.textSecondary }}>{when}</Text> : null}
              </View>
            </MemberLink>
          ) : null}
          {description ? <Text selectable className="text-base leading-7" style={{ color: theme.textSecondary }}>{description}</Text> : null}
          <ContentTranslation disabled={isOwner} align="start" contentType="ideation_idea" contentId={idea.id} fields={{ title: idea.title, body: idea.description }} />
          {isShared ? (
            <View className="gap-2 pt-1">
              <SupportButton idea={idea} size="lg" isBusy={supportingId === idea.id} onPress={() => void support(idea)} />
              <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{supportNote}</Text>
            </View>
          ) : (
            <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
              {t(idea.status !== 'draft' ? 'ideation:idea_detail.withdrawn_note'
                // It can no longer be shared, so it must not say "until you share it".
                : canEdit ? 'ideation:idea_detail.draft_note' : 'ideation:submissionUnavailable.phase')}
            </Text>
          )}
          {idea.status === 'draft' && canEdit ? (
            <HeroButton onPress={() => setIsWriting(true)} testID="idea-draft-open"><HeroButton.Label>{t('ideation:ideas.edit')}</HeroButton.Label></HeroButton>
          ) : null}
        </EventSection>

        {media.length > 0 ? (
          <EventSection title={t('ideation:media.title')} icon="attach-outline" testID="idea-media">
            {media.map((item) => {
              const name = item.caption || item.url;
              return (
                <EventLinkRow
                  key={item.id}
                  icon={MEDIA_ICON[item.media_type] ?? 'link-outline'}
                  title={name}
                  detail={t(`ideation:media.type_${item.media_type}`)}
                  accessibilityLabel={t('ideation:media.open', { name })}
                  trailingIcon="open-outline"
                  onPress={() => void openExternalUrl(resolveImageUrl(item.url) ?? item.url)}
                  testID={`idea-media-${item.id}`}
                />
              );
            })}
          </EventSection>
        ) : null}

        {progress ? (
          <EventSection title={t('ideation:progress.idea_title')} testID="idea-progress">
            <ProgressSteps
              current={progress.step}
              steps={['shared', 'support', 'review', 'decision', 'happen'].map((name) => t(`ideation:progress.idea_${name}`))}
              note={t(`ideation:progress.${progress.note}`, { date: formatDeadline(idea.challenge?.voting_deadline) ?? '' })}
            />
          </EventSection>
        ) : null}

        {team || canMakeTeam ? (
          <EventSection title={t('ideation:challenge.team_links')} icon="people-outline" testID="idea-team">
            {team ? (
              <EventLinkRow
                title={team.group_name}
                accessibilityLabel={t('ideation:convert_to_group.open', { name: team.group_name })}
                onPress={() => openTeam(team.group_id)}
                testID="idea-team-open"
              />
            ) : (
              <>
                <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('ideation:convert_to_group.phone_description')}</Text>
                <HeroButton variant="secondary" onPress={() => setSheet('team')} testID="idea-team-create"><HeroButton.Label>{t('ideation:convert_to_group.button')}</HeroButton.Label></HeroButton>
              </>
            )}
          </EventSection>
        ) : null}

        {isShared ? (
          <IdeaComments
            ideaId={ideaId}
            challengeId={challengeId}
            count={idea.comments_count ?? 0}
            canManage={isManager}
            text={comment}
            onText={setComment}
            onPosting={setIsPosting}
            onReport={(id) => setReporting({ type: 'ideaComment', id })}
            confirm={confirm}
            refreshSignal={refreshSignal}
          />
        ) : null}

        {moreIdeas.length > 0 ? (
          <EventSection title={t('ideation:idea_detail.more_from_challenge')} icon="bulb-outline" testID="idea-more">
            {moreIdeas.map((item) => (
              <EventLinkRow key={item.id} title={item.title} detail={item.creator?.name} onPress={() => openIdea(item.id, challengeId)} testID={`idea-more-${item.id}`} />
            ))}
            <HeroButton variant="secondary" onPress={() => router.push(challengeHref(challengeId))} testID="idea-more-all"><HeroButton.Label>{t('ideation:idea_detail.all_ideas')}</HeroButton.Label></HeroButton>
          </EventSection>
        ) : null}
      </View>
    );
  }

  const showsForm = isWriting && Boolean(idea) && canEdit;

  return (
    <SafeAreaView edges={['top', 'left', 'right']} className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }} testID="ideation-idea-screen">
      <View style={{ flex: 1 }}>
        <View style={{ flex: 1 }} accessibilityElementsHidden={showsForm} importantForAccessibility={showsForm ? 'no-hide-descendants' : 'auto'}>
          {showsForm ? null : (
            <AppTopBar
              title={t('ideation:idea_detail.page_title')}
              backLabel={t('common:back')}
              fallbackHref={challengeHref(challengeId)}
              rightAction={menu.length === 0 ? undefined
                : { accessibilityLabel: t('ideation:idea_detail.open_menu'), icon: 'ellipsis-horizontal', onPress: () => setSheet('menu') }}
            />
          )}
          <KeyboardAvoidingView className="flex-1" style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
            <ScrollView
              testID="ideation-idea-scroll"
              contentContainerStyle={{ padding: 16, paddingBottom: bottomInset + 24 }}
              keyboardShouldPersistTaps="handled"
              refreshControl={<RefreshControl refreshing={pulling} onRefresh={() => { setPulling(true); refreshAll(); }} tintColor={primary} colors={[primary]} />}
            >
              {renderPage()}
            </ScrollView>
          </KeyboardAvoidingView>
        </View>
        {showsForm && idea ? (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: theme.bg }]}>
            <IdeaForm
              challengeId={challengeId}
              idea={idea}
              onDirtyChange={setFormIsDirty}
              onClose={() => { setIsWriting(false); refresh(); }}
              onSaved={() => {
                setIsWriting(false);
                refresh();
                announceIdeationChange({ type: 'ideas-stale', challengeId });
              }}
            />
          </View>
        ) : null}
      </View>

      <ActionSheet visible={sheet === 'menu'} onClose={() => setSheet(null)} title={t('ideation:idea_detail.actions')} actions={menu} />
      {sheet === 'team' && idea ? (
        <TeamSheet
          idea={idea}
          onClose={() => setSheet(null)}
          onCreated={(groupId) => {
            setSheet(null);
            refreshTeams();
            announceIdeationChange({ type: 'ideas-stale', challengeId });
            openTeam(groupId);
          }}
        />
      ) : null}
      <ReportMemberSheet visible={reporting !== null} target={reporting} onClose={() => setReporting(null)} />
      {confirmDialog}
    </SafeAreaView>
  );
}

function openTeam(groupId: number) {
  router.push({ pathname: '/(modals)/group-detail', params: { id: String(groupId) } });
}

function IdeationIdeaRoute() {
  const { id, challengeId, edit } = useLocalSearchParams<{ id?: string; challengeId?: string; edit?: string }>();
  const { user } = useAuth();
  const { tenant } = useTenant();
  return (
    <ModalErrorBoundary>
      <IdeationIdeaScreen
        key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}:${id ?? 'invalid'}`}
        ideaId={Number(id ?? 0) || 0}
        routeChallengeId={Number(challengeId ?? 0) || 0}
        startsInForm={edit === '1'}
      />
    </ModalErrorBoundary>
  );
}

export default withRouteGate(IdeationIdeaRoute, 'ideation-idea');
