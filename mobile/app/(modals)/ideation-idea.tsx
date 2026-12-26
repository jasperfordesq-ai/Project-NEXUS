// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import KeyboardAvoidingView from '@/components/ui/KeyboardAvoidingView';
import ContentTranslation from '@/components/ContentTranslation';
import { useEffect, useRef, useState } from 'react';
import { Platform, RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { type Href, router, useLocalSearchParams } from 'expo-router';
import { Card as HeroCard } from 'heroui-native';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useTranslation } from 'react-i18next';

import AppTopBar from '@/components/ui/AppTopBar';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { useAppToast } from '@/components/ui/AppToast';
import EmptyState from '@/components/ui/EmptyState';
import Input from '@/components/ui/Input';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import MemberLink from '@/components/MemberLink';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import { Chip } from '@/components/ui/StatusChip';
import {
  addIdeationComment,
  deleteIdeationComment,
  deleteIdeationIdea,
  getIdeationComments,
  getIdeationIdea,
  updateIdeationIdea,
  voteIdeationIdea,
} from '@/lib/api/ideation';
import { describeApiError } from '@/lib/api/describeApiError';
import { isRefusalStatus } from '@/lib/api/refusal';
import { useConfirm } from '@/components/ui/useConfirm';
import { useAuth } from '@/lib/hooks/useAuth';
import { useApi } from '@/lib/hooks/useApi';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { withRouteGate } from '@/components/withRouteGate';
import { mutationAttemptFor, type MutationAttempt } from '@/lib/utils/idempotencyKey';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';

function IdeationIdeaScreen() {
  const { t } = useTranslation(['ideation', 'common']);
  const primary = usePrimaryColor();
  const { id, challengeId: routeChallengeId } = useLocalSearchParams<{ id?: string; challengeId?: string }>();
  const ideaId = Number(id ?? 0);
  const { user } = useAuth();
  const { hasFeature } = useTenant();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const ideaState = useApi(() => getIdeationIdea(ideaId), [ideaId], { enabled: hasFeature('ideation_challenges') && ideaId > 0 });
  const commentsState = useApi(() => getIdeationComments(ideaId), [ideaId], { enabled: hasFeature('ideation_challenges') && ideaId > 0 });
  const idea = ideaState.data;
  const challengeId = Number(routeChallengeId ?? idea?.challenge_id ?? 0);
  const isOwner = Boolean(user && idea?.user_id === user.id);

  /*
    🔴 A member could post an idea to their whole community and then had no way to take
    it back: a typo in public, a duplicate, or something they thought better of, all
    permanent from the phone. Same for their own comment. Both endpoints allow the
    author (or an admin) and had no caller in the app at all.
    Audit 2026-09-07 F-19, fixed 2026-09-08.
  */
  const [isDeleting, setIsDeleting] = useState(false);
  const deletePendingRef = useRef(false);

  async function removeIdea() {
    if (deletePendingRef.current) return;
    deletePendingRef.current = true;
    setIsDeleting(true);
    try {
      await deleteIdeationIdea(ideaId);
      // The member may have left while the request ran; never pull them back from
      // wherever they are now (vote, comment and save already follow this rule).
      if (!isMountedRef.current) return;
      showToast({ title: t('ideation:idea_detail.withdrawn'), variant: 'success' });
      // Back to the list: the screen they are standing on no longer describes anything.
      router.replace('/(modals)/ideation');
    } catch (err) {
      if (!isMountedRef.current) return;
      showToast({
        title: t('common:errors.alertTitle'),
        description: describeApiError(err, t('ideation:idea_detail.withdraw_failed')),
        variant: 'danger',
      });
    } finally {
      deletePendingRef.current = false;
      setIsDeleting(false);
    }
  }

  function confirmRemoveIdea() {
    confirm({
      title: t('ideation:idea_detail.withdraw_title'),
      message: t('ideation:idea_detail.withdraw_message'),
      confirmLabel: t('ideation:idea_detail.withdraw'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      confirmTestID: 'idea-withdraw-confirm',
      onConfirm: () => removeIdea(),
    });
  }

  async function removeComment(commentId: number) {
    if (deletePendingRef.current) return;
    deletePendingRef.current = true;
    setIsDeleting(true);
    try {
      await deleteIdeationComment(commentId);
      commentsState.refresh();
    } catch (err) {
      showToast({
        title: t('common:errors.alertTitle'),
        description: describeApiError(err, t('ideation:comments.delete_failed')),
        variant: 'danger',
      });
    } finally {
      deletePendingRef.current = false;
      setIsDeleting(false);
    }
  }

  function confirmRemoveComment(commentId: number) {
    confirm({
      title: t('ideation:comments.delete_title'),
      message: t('ideation:comments.delete_message'),
      confirmLabel: t('common:buttons.delete'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      confirmTestID: 'idea-comment-delete-confirm',
      onConfirm: () => removeComment(commentId),
    });
  }
  const [comment, setComment] = useState('');
  const [isPosting, setIsPosting] = useState(false);
  const [isVoting, setIsVoting] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const votePendingRef = useRef(false);
  const commentPendingRef = useRef(false);
  const savePendingRef = useRef(false);
  const voteAttemptRef = useRef<MutationAttempt | null>(null);
  const commentAttemptRef = useRef<MutationAttempt | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    if (!idea) return;
    setEditTitle(idea.title);
    setEditDescription(idea.description);
  }, [idea]);

  useEffect(() => () => { isMountedRef.current = false; }, []);

  const editIsDirty = Boolean(idea && isEditing && (
    editTitle !== idea.title || editDescription !== idea.description
  ));
  useUnsavedChangesGuard({
    isDirty: Boolean(comment.trim()) || editIsDirty,
    isSaving: isPosting || isSaving,
    confirm,
    title: t('common:unsavedChanges.title'),
    message: t('common:unsavedChanges.message'),
    discardLabel: t('common:unsavedChanges.discard'),
    cancelLabel: t('common:buttons.cancel'),
  });

  async function vote() {
    if (!idea || votePendingRef.current) return;
    const desiredVoted = !Boolean(idea.has_voted);
    const attempt = mutationAttemptFor(
      voteAttemptRef.current,
      JSON.stringify({ ideaId: idea.id, voted: desiredVoted }),
      'mobile-idea-vote',
    );
    voteAttemptRef.current = attempt;
    votePendingRef.current = true;
    setIsVoting(true);
    try {
      const result = await voteIdeationIdea(idea.id, desiredVoted, attempt.key);
      if (!isMountedRef.current) return;
      voteAttemptRef.current = null;
      showToast({ title: result.voted ? t('ideation:toast.vote_added') : t('ideation:toast.vote_removed'), variant: 'success' });
      await ideaState.refresh();
    } catch (error) {
      if (!isMountedRef.current) return;
      showToast({ title: t('ideation:voteFailed'), description: error instanceof Error ? error.message : t('ideation:toast.error_generic'), variant: 'danger' });
    } finally {
      votePendingRef.current = false;
      if (isMountedRef.current) setIsVoting(false);
    }
  }

  async function postComment() {
    const body = comment.trim();
    if (!body || commentPendingRef.current) return;
    const attempt = mutationAttemptFor(
      commentAttemptRef.current,
      JSON.stringify({ body, ideaId }),
      'mobile-idea-comment',
    );
    commentAttemptRef.current = attempt;
    commentPendingRef.current = true;
    setIsPosting(true);
    try {
      await addIdeationComment(ideaId, body, attempt.key);
      if (!isMountedRef.current) return;
      commentAttemptRef.current = null;
      setComment('');
      showToast({ title: t('ideation:toast.comment_added'), variant: 'success' });
      await Promise.all([commentsState.refresh(), ideaState.refresh()]);
    } catch (error) {
      if (!isMountedRef.current) return;
      showToast({ title: t('ideation:comments.load_error'), description: error instanceof Error ? error.message : t('ideation:toast.error_generic'), variant: 'danger' });
    } finally {
      commentPendingRef.current = false;
      if (isMountedRef.current) setIsPosting(false);
    }
  }

  async function saveIdea() {
    if (!idea || !editTitle.trim() || !editDescription.trim() || savePendingRef.current) return;
    savePendingRef.current = true;
    setIsSaving(true);
    try {
      await updateIdeationIdea(idea.id, { title: editTitle.trim(), description: editDescription.trim() });
      if (!isMountedRef.current) return;
      setIsEditing(false);
      showToast({ title: t('ideation:toast.idea_updated'), variant: 'success' });
      await ideaState.refresh();
    } catch (error) {
      if (!isMountedRef.current) return;
      showToast({ title: t('ideation:toast.error_generic'), description: error instanceof Error ? error.message : undefined, variant: 'danger' });
    } finally {
      savePendingRef.current = false;
      if (isMountedRef.current) setIsSaving(false);
    }
  }

  const ideaRefused = Boolean(ideaState.error)
    && isRefusalStatus(ideaState.errorStatus);

  const fallback = challengeId > 0
    ? ({ pathname: '/(modals)/ideation-detail', params: { id: String(challengeId) } } as unknown as Href)
    : ('/(modals)/ideation' as Href);

  return (
    <ModalErrorBoundary>
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
        <AppTopBar title={idea?.title ?? t('ideation:idea_detail.page_title')} backLabel={t('common:back')} fallbackHref={fallback} />
        <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={ideaState.isLoading && Boolean(idea)} onRefresh={() => { ideaState.refresh(); commentsState.refresh(); }} tintColor={primary} colors={[primary]} />}>
            <RefreshFailedNotice error={idea && !ideaRefused ? (ideaState.error ?? commentsState.error) : null} onRetry={() => { ideaState.refresh(); commentsState.refresh(); }} />
            {!hasFeature('ideation_challenges') ? (
              <EmptyState icon="bulb-outline" title={t('ideation:disabledTitle')} subtitle={t('ideation:disabledSubtitle')} />
            ) : ideaState.isLoading && !idea ? <LoadingSpinner /> : ideaRefused ? (
              /*
                🔴 A refusal is not a failure. A withdrawn idea, or one in a challenge this
                member cannot see, answers 404 or 403 — and that was rendered as
                "could not load" with a Retry that could never succeed (F/F-8).
              */
              <EmptyState
                icon="lock-closed-outline"
                title={t('common:errors.notAvailableTitle')}
                subtitle={t('common:errors.notAvailableHint')}
                testID="ideation-idea-refused"
              />
            ) : !idea ? (
              <EmptyState icon="warning-outline" title={t('ideation:ideas.load_error')} subtitle={ideaState.error ?? undefined} actionLabel={t('ideation:actions.retry')} onAction={ideaState.refresh} testID="ideation-idea-error" />
            ) : (
              <View className="gap-4">
                <HeroCard className="rounded-panel"><HeroCard.Body className="gap-3 p-5">
                  {isEditing ? <>
                    <Input label={t('ideation:form.title_label')} value={editTitle} onChangeText={setEditTitle} editable={!isSaving} />
                    <Input label={t('ideation:form.description_label')} value={editDescription} onChangeText={setEditDescription} multiline numberOfLines={6} editable={!isSaving} style={{ minHeight: 132, textAlignVertical: 'top' }} />
                    <View className="flex-row gap-2">
                      <HeroButton className="flex-1" variant="secondary" isDisabled={isSaving} onPress={() => setIsEditing(false)}><HeroButton.Label>{t('ideation:form.cancel')}</HeroButton.Label></HeroButton>
                      <HeroButton className="flex-1" isDisabled={isSaving || !editTitle.trim() || !editDescription.trim()} onPress={() => void saveIdea()}><HeroButton.Label>{isSaving ? t('ideation:form.saving') : t('ideation:form.save')}</HeroButton.Label></HeroButton>
                    </View>
                  </> : <>
                    <Text accessibilityRole="header" className="text-2xl font-bold" style={{ color: theme.text }}>{idea.title}</Text>
                    <View className="flex-row flex-wrap gap-2"><Chip size="sm" variant="secondary"><Chip.Label>{t(`ideation:ideaStatus.${idea.status}`)}</Chip.Label></Chip><Chip size="sm" variant="secondary"><Chip.Label>{t('ideation:votesCount', { count: idea.votes_count ?? 0 })}</Chip.Label></Chip></View>
                    {idea.creator?.name ? (
                      <MemberLink memberId={idea.creator.id} name={idea.creator.name} details={[t('ideation:idea_detail.submitted_by', { name: idea.creator.name })]} className="rounded-xl" contentClassName="min-h-12 justify-center" testID="idea-author">
                        <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('ideation:idea_detail.submitted_by', { name: idea.creator.name })}</Text>
                      </MemberLink>
                    ) : null}
                    <Text className="text-base leading-7" style={{ color: theme.textSecondary }}>{stripHtml(idea.description)}</Text>
            <ContentTranslation contentType="ideation_idea" contentId={idea.id} fields={{ title: idea.title, body: idea.description }} />
                    <View className="flex-row gap-2">
                      <HeroButton className="flex-1" variant={idea.has_voted ? 'primary' : 'secondary'} isDisabled={isVoting} onPress={() => void vote()}><HeroButton.Label>{idea.has_voted ? t('ideation:voted') : t('ideation:vote')}</HeroButton.Label></HeroButton>
                      {isOwner ? <HeroButton className="flex-1" variant="secondary" onPress={() => setIsEditing(true)}><HeroButton.Label>{t('ideation:ideas.edit')}</HeroButton.Label></HeroButton> : null}
                    </View>
                    {isOwner ? (
                      <HeroButton
                        variant="danger"
                        isDisabled={isDeleting}
                        testID="idea-withdraw"
                        onPress={confirmRemoveIdea}
                      >
                        <HeroButton.Label>{t('ideation:idea_detail.withdraw')}</HeroButton.Label>
                      </HeroButton>
                    ) : null}
                  </>}
                </HeroCard.Body></HeroCard>

                <HeroCard className="rounded-panel"><HeroCard.Body className="gap-3 p-5">
                  <Text accessibilityRole="header" className="text-lg font-bold" style={{ color: theme.text }}>{t('ideation:comments.title')}</Text>
                  <Input label={t('ideation:comments.add_label')} value={comment} onChangeText={setComment} placeholder={t('ideation:comments.add_placeholder')} multiline numberOfLines={3} editable={!isPosting} style={{ minHeight: 88, textAlignVertical: 'top' }} />
                  <HeroButton testID="ideation-comment-submit" isDisabled={!comment.trim() || isPosting} onPress={() => void postComment()}><HeroButton.Label>{isPosting ? t('ideation:form.saving') : t('ideation:comments.add_button')}</HeroButton.Label></HeroButton>
                  {commentsState.isLoading && !commentsState.data ? <LoadingSpinner /> : commentsState.error ? <EmptyState icon="warning-outline" title={t('ideation:comments.load_error')} subtitle={commentsState.error} actionLabel={t('ideation:actions.retry')} onAction={commentsState.refresh} /> : (commentsState.data?.items.length ?? 0) === 0 ? <EmptyState icon="chatbubble-outline" title={t('ideation:comments.empty_title')} subtitle={t('ideation:comments.empty_description')} /> : commentsState.data?.items.map((item) => (
                    <View key={item.id} className="gap-1 border-t border-divider py-3">
                      <MemberLink memberId={item.author?.id} name={item.author?.name || t('common:unknown')} className="rounded-xl" contentClassName="min-h-12 justify-center" testID={`idea-comment-author-${item.id}`}>
                        <Text className="text-sm font-semibold" style={{ color: theme.text }}>{item.author?.name || t('common:unknown')}</Text>
                      </MemberLink>
                      <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{item.body}</Text>
                      {/* Their own comment only. The server refuses anyone else, and an
                          offer that is always refused is worse than no offer. */}
                      {user && item.user_id === user.id ? (
                        <HeroButton
                          size="sm"
                          variant="ghost"
                          className="min-h-0 items-start px-0 py-0"
                          isDisabled={isDeleting}
                          testID={`idea-comment-delete-${item.id}`}
                          onPress={() => confirmRemoveComment(item.id)}
                        >
                          <HeroButton.Label className="text-xs">{t('common:buttons.delete')}</HeroButton.Label>
                        </HeroButton>
                      ) : null}
                    </View>
                  ))}
                </HeroCard.Body></HeroCard>
              </View>
            )}
          </ScrollView>
        </KeyboardAvoidingView>
        {confirmDialog}
      </SafeAreaView>
    </ModalErrorBoundary>
  );
}

function stripHtml(value: string): string {
  return value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function IdeationIdeaRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { user } = useAuth();
  const { tenant } = useTenant();
  return <IdeationIdeaScreen key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}:${id ?? 'invalid'}`} />;
}

export default withRouteGate(IdeationIdeaRoute, 'ideation-idea');
