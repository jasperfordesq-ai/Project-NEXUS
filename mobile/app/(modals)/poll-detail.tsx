// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * One poll on its own page. Links and notifications that name a poll land here. Its
 * creator can edit, close or delete it; everyone else can report it.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, RefreshControl, ScrollView, Share, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Card as HeroCard } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import CommentSheet from '@/components/comments/CommentSheet';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import PollCard from '@/components/PollCard';
import EditPollForm from '@/components/polls/EditPollForm';
import ReportPollSheet from '@/components/polls/ReportPollSheet';
import { withRouteGate } from '@/components/withRouteGate';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import { Ionicons } from '@/components/ui/Icon';
import KeyboardAvoidingView from '@/components/ui/KeyboardAvoidingView';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { Chip } from '@/components/ui/StatusChip';
import { useConfirm } from '@/components/ui/useConfirm';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import { toggleLike, type PollData } from '@/lib/api/feed';
import { closePoll, deletePoll, getPoll, type Poll } from '@/lib/api/polls';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { announceFeedLike } from '@/lib/feed/feedListEdits';
import { announcePollChange } from '@/lib/polls/pollChanges';
import { buildWebUrl } from '@/lib/utils/webUrl';

const POLLS_HREF = '/(modals)/polls' as Href;

function PollDetailScreen({ pollId }: { pollId: number | null }) {
  const { t } = useTranslation(['home', 'exchanges', 'common']);
  const { tenant } = useTenant();
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const [poll, setPoll] = useState<Poll | null>(null);
  const [notFound, setNotFound] = useState(pollId === null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(pollId !== null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [showComments, setShowComments] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const likingRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const load = useCallback(async () => {
    if (pollId === null) return;
    setError(null);
    try {
      const response = await getPoll(pollId);
      if (!mountedRef.current) return;
      setPoll(response.data);
      setNotFound(false);
    } catch (err) {
      if (!mountedRef.current) return;
      const isGone = err instanceof ApiResponseError && err.status === 404;
      setNotFound(isGone);
      if (isGone) setPoll(null);
      else setError(describeApiError(err, t('pollsScreen.loadFailed')));
    } finally {
      if (mountedRef.current) {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    }
  }, [pollId, t]);

  useEffect(() => { void load(); }, [load]);

  function keep(updated: PollData) {
    if (!poll) return;
    const next: Poll = { ...poll, ...updated };
    setPoll(next);
    announcePollChange({ type: 'updated', poll: next });
  }

  function handleVoted(updated: PollData) {
    keep(updated);
    // A first vote changes what the creator may still edit, which the vote reply can omit.
    void load();
  }

  async function runClose() {
    if (!poll) return;
    try {
      const response = await closePoll(poll.id);
      if (!mountedRef.current) return;
      setIsEditing(false);
      keep(response.data);
      showToast({ title: t('pollsScreen.closedToast'), variant: 'success' });
    } catch (err) {
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('pollsScreen.closeFailed')), variant: 'danger' });
    }
  }

  async function runDelete() {
    if (!poll) return;
    try {
      await deletePoll(poll.id);
      announcePollChange({ type: 'deleted', id: poll.id });
      showToast({ title: t('pollsScreen.deletedToast'), variant: 'success' });
      if (router.canGoBack()) router.back();
      else router.replace(POLLS_HREF);
    } catch (err) {
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('pollsScreen.deleteFailed')), variant: 'danger' });
    }
  }

  async function handleLike() {
    if (!poll || likingRef.current) return;
    likingRef.current = true;
    try {
      const { data } = await toggleLike('poll', poll.id);
      announceFeedLike({ type: 'poll', id: poll.id }, data.action === 'liked', data.likes_count, data.reactions);
      if (mountedRef.current) {
        setPoll((current) => (current ? { ...current, is_liked: data.action === 'liked', likes_count: data.likes_count } : current));
      }
    } catch (err) {
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('exchanges:detail.likeFailed')), variant: 'danger' });
    } finally {
      likingRef.current = false;
    }
  }

  async function handleShare() {
    if (!poll) return;
    const link = buildWebUrl(tenant?.slug, `/polls/${poll.id}`);
    try {
      await Share.share({ message: `${poll.question}\n\n${link}`, url: link });
    } catch {
      // Cancelled.
    }
  }

  const likes = poll?.likes_count ?? 0;
  const comments = poll?.comments_count ?? 0;

  return (
    <ModalErrorBoundary>
      <SafeAreaView testID="poll-detail-screen" className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
        <AppTopBar
          title={t('feedTypes.poll')}
          backLabel={t('common:buttons.back')}
          fallbackHref={POLLS_HREF}
          rightAction={poll ? { accessibilityLabel: t('share'), icon: 'share-outline', onPress: handleShare } : undefined}
        />
        {isLoading ? (
          <View className="flex-1 items-center justify-center" style={{ flex: 1 }}><LoadingSpinner /></View>
        ) : notFound ? (
          <EmptyState
            icon="stats-chart-outline"
            title={t('pollsScreen.notFoundTitle')}
            subtitle={t('pollsScreen.notFoundDescription')}
            actionLabel={t('pollsScreen.title')}
            onAction={() => router.replace(POLLS_HREF)}
          />
        ) : !poll ? (
          <ErrorState subtitle={error ?? t('pollsScreen.loadFailed')} onRetry={() => { setIsLoading(true); void load(); }} />
        ) : (
          <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
            <ScrollView
              style={{ flex: 1, backgroundColor: theme.bg }}
              contentContainerStyle={{ flexGrow: 1, padding: 16, paddingBottom: 48, gap: 16 }}
              keyboardShouldPersistTaps="handled"
              refreshControl={(
                <RefreshControl
                  refreshing={isRefreshing}
                  onRefresh={() => { setIsRefreshing(true); void load(); }}
                  tintColor={primary}
                  colors={[primary]}
                />
              )}
            >
              {error ? <ErrorState subtitle={error} onRetry={() => void load()} /> : null}
              <HeroCard variant="default" className="rounded-panel p-0">
                <HeroCard.Body className="gap-4 p-4">
                  {isEditing ? (
                    <EditPollForm
                      poll={poll}
                      onCancel={() => setIsEditing(false)}
                      onSaved={(updated) => {
                        setIsEditing(false);
                        keep(updated);
                        showToast({ title: t('pollsScreen.updated'), variant: 'success' });
                      }}
                    />
                  ) : (
                    <>
                      <View className="gap-1">
                        <Text accessibilityRole="header" className="text-xl font-bold leading-7" style={{ color: theme.text }}>{poll.question}</Text>
                        <Text className="text-sm" style={{ color: theme.textSecondary }}>{poll.creator?.name || t('common:labels.member')}</Text>
                      </View>
                      {poll.category ? (
                        <View className="flex-row">
                          <Chip size="sm" variant="soft"><Chip.Label>{poll.category}</Chip.Label></Chip>
                        </View>
                      ) : null}
                      <PollCard pollData={poll} itemId={poll.id} onVoted={handleVoted} showQuestion={false} />
                      <View className="flex-row flex-wrap gap-2">
                        <HeroButton
                          variant="secondary"
                          onPress={() => void handleLike()}
                          accessibilityLabel={`${t(poll.is_liked ? 'unlikePost' : 'likePost')}, ${likes}`}
                          accessibilityState={{ selected: Boolean(poll.is_liked) }}
                        >
                          <Ionicons name={poll.is_liked ? 'heart' : 'heart-outline'} size={18} color={primary} />
                          <HeroButton.Label>{String(likes)}</HeroButton.Label>
                        </HeroButton>
                        <HeroButton variant="secondary" onPress={() => setShowComments(true)} testID="poll-comments">
                          <Ionicons name="chatbubble-outline" size={18} color={primary} />
                          <HeroButton.Label>{t('exchanges:detail.comments', { count: comments })}</HeroButton.Label>
                        </HeroButton>
                      </View>
                    </>
                  )}
                </HeroCard.Body>
              </HeroCard>

              {isEditing ? null : (
                <View className="gap-2" testID="poll-actions">
                  {poll.can_edit ? (
                    <HeroButton variant="secondary" onPress={() => setIsEditing(true)}>
                      <Ionicons name="create-outline" size={18} color={primary} />
                      <HeroButton.Label>{t('pollsScreen.editPoll')}</HeroButton.Label>
                    </HeroButton>
                  ) : null}
                  {poll.can_close ? (
                    <HeroButton
                      variant="secondary"
                      onPress={() => confirm({
                        title: t('pollsScreen.confirmCloseTitle'),
                        message: t('pollsScreen.confirmCloseMessage'),
                        confirmLabel: t('pollsScreen.closeNow'),
                        cancelLabel: t('common:buttons.cancel'),
                        variant: 'danger',
                        onConfirm: runClose,
                      })}
                    >
                      <Ionicons name="lock-closed-outline" size={18} color={primary} />
                      <HeroButton.Label>{t('pollsScreen.closeNow')}</HeroButton.Label>
                    </HeroButton>
                  ) : null}
                  {poll.is_creator ? (
                    <HeroButton
                      variant="danger-soft"
                      onPress={() => confirm({
                        title: t('pollsScreen.deletePoll'),
                        message: t('pollsScreen.confirmDeleteMessage'),
                        confirmLabel: t('common:buttons.delete'),
                        cancelLabel: t('common:buttons.cancel'),
                        variant: 'danger',
                        onConfirm: runDelete,
                      })}
                    >
                      <Ionicons name="trash-outline" size={18} color={theme.error} />
                      <HeroButton.Label>{t('pollsScreen.deletePoll')}</HeroButton.Label>
                    </HeroButton>
                  ) : (
                    <HeroButton variant="ghost" onPress={() => setShowReport(true)}>
                      <Ionicons name="flag-outline" size={18} color={theme.textSecondary} />
                      <HeroButton.Label>{t('pollsScreen.reportPoll')}</HeroButton.Label>
                    </HeroButton>
                  )}
                </View>
              )}
            </ScrollView>
          </KeyboardAvoidingView>
        )}
        {poll ? (
          <>
            <ReportPollSheet pollId={poll.id} visible={showReport} onClose={() => setShowReport(false)} />
            <CommentSheet
              visible={showComments}
              targetType="poll"
              targetId={poll.id}
              initialCount={comments}
              strings={{
                title: t('exchanges:detail.comment'),
                placeholder: t('exchanges:detail.commentPlaceholder'),
                empty: t('exchanges:detail.noComments'),
                loadFailed: t('exchanges:detail.commentsFailed'),
                submitFailed: t('exchanges:detail.commentFailed'),
                actionFailedTitle: t('exchanges:detail.actionFailedTitle'),
                reactionFailed: t('exchanges:detail.likeFailed'),
                send: t('common:buttons.send'),
                authorFallback: t('common:labels.member'),
                reply: t('exchanges:detail.commentReply'),
                replyingTo: t('exchanges:detail.commentReplyingTo'),
                edit: t('common:buttons.edit'),
                editing: t('exchanges:detail.commentEditing'),
                delete: t('common:buttons.delete'),
                deleteConfirmTitle: t('exchanges:detail.commentDeleteTitle'),
                deleteConfirmMessage: t('exchanges:detail.commentDeleteMessage'),
                edited: t('exchanges:detail.commentEdited'),
                cancel: t('common:buttons.cancel'),
                like: t('exchanges:detail.commentLike'),
                editFailed: t('exchanges:detail.commentEditFailed'),
                deleteFailed: t('exchanges:detail.commentDeleteFailed'),
              }}
              onClose={() => setShowComments(false)}
              onCountChange={(count) => setPoll((current) => (current ? { ...current, comments_count: count } : current))}
            />
          </>
        ) : null}
        {confirmDialog}
      </SafeAreaView>
    </ModalErrorBoundary>
  );
}

function PollDetailRoute() {
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const parsed = Number(Array.isArray(params.id) ? params.id[0] : params.id);
  const pollId = Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  return <PollDetailScreen key={pollId ?? 'none'} pollId={pollId} />;
}

export default withRouteGate(PollDetailRoute, 'poll-detail');
