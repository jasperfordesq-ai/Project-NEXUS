// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { Card as HeroCard, Spinner, Surface } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import {
  EmptyCard,
  formatDate,
  ListFailed,
  LoadingCard,
  LoadMoreRow,
  SectionTitle,
  useAsyncMutationBoundary,
} from '@/components/groups/panels/shared';
import RecoveryErrorCard from '@/components/groups/RecoveryErrorCard';
import AccentIcon from '@/components/ui/AccentIcon';
import { useAppToast } from '@/components/ui/AppToast';
import { Ionicons } from '@/components/ui/Icon';
import Input from '@/components/ui/Input';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import NativePressable from '@/components/ui/NativePressable';
import { Chip } from '@/components/ui/StatusChip';
import TextArea from '@/components/ui/TextArea';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  acceptGroupAnswer,
  answerGroupQuestion,
  getGroupQuestion,
  voteGroupQA,
  type GroupQuestion,
  type GroupQuestionDetail,
} from '@/lib/api/groups';
import { isRefusalStatus } from '@/lib/api/refusal';
import {
  completeGroupContentCreationOperation,
  discardGroupContentCreationOperation,
  loadGroupContentCreationOperation,
  reserveGroupContentCreationOperation,
  type GroupContentCreationOperation,
} from '@/lib/groupContentCreationOperation';
import { definitelyRefused } from '@/lib/groups/definitelyRefused';
import * as Haptics from '@/lib/haptics';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { toPlainText } from '@/lib/utils/plainText';

const VOTES = {
  question: { up: 'detail.qa.upvoteQuestion', down: 'detail.qa.downvoteQuestion' },
  answer: { up: 'detail.qa.upvoteAnswer', down: 'detail.qa.downvoteAnswer' },
} as const;

/** The up and down votes, with the member's own vote shown and spoken as chosen. */
function VoteButtons({ type, targetId, userVote, votingTarget, onVote }: {
  type: 'question' | 'answer';
  targetId: number;
  userVote: 1 | -1 | 0;
  votingTarget: string | null;
  onVote: (type: 'question' | 'answer', targetId: number, vote: 'up' | 'down') => void;
}) {
  const { t } = useTranslation(['groups']);
  const primary = usePrimaryColor();
  return (['up', 'down'] as const).map((vote) => {
    const busy = votingTarget === `${type}:${targetId}:${vote}`;
    const selected = userVote === (vote === 'up' ? 1 : -1);
    const icon = vote === 'up' ? 'arrow-up-outline' : 'arrow-down-outline';
    return (
      <HeroButton
        key={vote}
        size="sm"
        variant={selected ? 'primary' : 'secondary'}
        isDisabled={busy}
        onPress={() => onVote(type, targetId, vote)}
        accessibilityLabel={t(VOTES[type][vote])}
        accessibilityState={{ selected, busy, disabled: busy }}
      >
        {busy ? <Spinner size="sm" /> : selected ? <AccentIcon name={icon} size={15} /> : <Ionicons name={icon} size={15} color={primary} />}
        <HeroButton.Label>{t(vote === 'up' ? 'detail.qa.upvote' : 'detail.qa.downvote')}</HeroButton.Label>
      </HeroButton>
    );
  });
}

export function GroupQAPanel({
  groupId,
  questions,
  isLoading,
  hasMore,
  isLoadingMore,
  onLoadMore,
  canView,
  canManage,
  currentUserId,
  showComposer,
  setShowComposer,
  title,
  setTitle,
  body,
  setBody,
  creating,
  isRestoring,
  recoveryError,
  pendingOperation,
  onRetryRecovery,
  onCreate,
  onRefresh,
  onAuthorityLost,
  error,
}: {
  groupId: number;
  questions: GroupQuestion[];
  isLoading: boolean;
  hasMore: boolean;
  isLoadingMore: boolean;
  onLoadMore: () => void;
  canView: boolean;
  canManage: boolean;
  currentUserId: number | null;
  showComposer: boolean;
  setShowComposer: React.Dispatch<React.SetStateAction<boolean>>;
  title: string;
  setTitle: (value: string) => void;
  body: string;
  setBody: (value: string) => void;
  creating: boolean;
  isRestoring: boolean;
  recoveryError: string | null;
  pendingOperation: GroupContentCreationOperation<'question'> | null;
  onRetryRecovery: () => void;
  onCreate: () => void;
  onRefresh: () => void;
  onAuthorityLost: () => void;
  error?: string | null;
}) {
  const { t } = useTranslation(['groups', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const [expandedId, setExpandedId] = useState<number | null>(null);
  /* Newer counts for a question in the list, by the row they replace. A reloaded list brings new
     rows, so these fall away by themselves. */
  const [updatedRows, setUpdatedRows] = useState<ReadonlyMap<GroupQuestion, GroupQuestion>>(new Map());
  const [detail, setDetail] = useState<GroupQuestionDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [answerBody, setAnswerBody] = useState('');
  const [answering, setAnswering] = useState(false);
  const [isRestoringAnswer, setIsRestoringAnswer] = useState(false);
  const [answerRecoveryError, setAnswerRecoveryError] = useState<string | null>(null);
  const [pendingAnswerOperation, setPendingAnswerOperation] = useState<GroupContentCreationOperation<'answer'> | null>(null);
  const [votingTarget, setVotingTarget] = useState<string | null>(null);
  const [acceptingAnswerId, setAcceptingAnswerId] = useState<number | null>(null);
  const { isMountedRef, beginMutation, finishMutation } = useAsyncMutationBoundary();
  const detailRequestVersionRef = useRef(0);
  const answerRestoreVersionRef = useRef(0);

  const restoreAnswerOperation = useCallback(async () => {
    const version = ++answerRestoreVersionRef.current;
    setIsRestoringAnswer(true);
    setAnswerRecoveryError(null);
    setPendingAnswerOperation(null);
    if (!canView) {
      setIsRestoringAnswer(false);
      return;
    }
    try {
      const operation = await loadGroupContentCreationOperation(groupId, 'answer');
      if (!isMountedRef.current || version !== answerRestoreVersionRef.current) return;
      if (operation) {
        setPendingAnswerOperation(operation);
        setAnswerBody(operation.payload.body);
        setExpandedId(operation.payload.questionId);
      }
    } catch (err) {
      if (!isMountedRef.current || version !== answerRestoreVersionRef.current) return;
      setAnswerRecoveryError(describeApiError(err, t('detail.qa.answerRecoveryError')));
    } finally {
      if (isMountedRef.current && version === answerRestoreVersionRef.current) setIsRestoringAnswer(false);
    }
  // The encrypted operation store owns identity scoping. Avoid restarting recovery when i18n changes function identity.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canView, groupId]);

  useEffect(() => {
    void restoreAnswerOperation();
    return () => { answerRestoreVersionRef.current += 1; };
  }, [restoreAnswerOperation]);

  async function toggleQuestion(questionId: number) {
    if (expandedId === questionId) {
      detailRequestVersionRef.current += 1;
      setExpandedId(null);
      setDetail(null);
      setAnswerBody('');
      return;
    }

    const requestVersion = ++detailRequestVersionRef.current;
    setExpandedId(questionId);
    setDetail(null);
    setAnswerBody('');
    setLoadingDetail(true);
    try {
      const response = await getGroupQuestion(groupId, questionId);
      if (!isMountedRef.current || requestVersion !== detailRequestVersionRef.current) return;
      setDetail(response.data);
    } catch (err) {
      if (!isMountedRef.current || requestVersion !== detailRequestVersionRef.current) return;
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.qa.loadError')), variant: 'danger' });
      setExpandedId(null);
    } finally {
      if (isMountedRef.current && requestVersion === detailRequestVersionRef.current) setLoadingDetail(false);
    }
  }

  async function submitAnswer() {
    const questionId = pendingAnswerOperation?.payload.questionId ?? expandedId;
    const content = pendingAnswerOperation?.payload.body ?? answerBody.trim();
    if (!questionId || !content) {
      showToast({ title: t('common:errors.alertTitle'), description: t('detail.qa.answerValidation'), variant: 'warning' });
      return;
    }

    if (!beginMutation()) return;
    const selectionVersion = detailRequestVersionRef.current;
    const isCurrentQuestion = () => isMountedRef.current && selectionVersion === detailRequestVersionRef.current;
    let operation: GroupContentCreationOperation<'answer'> | null = null;
    setAnswering(true);
    try {
      operation = await reserveGroupContentCreationOperation(groupId, 'answer', { questionId, body: content });
      if (!isMountedRef.current) return;
      setPendingAnswerOperation(operation);
      await answerGroupQuestion(groupId, questionId, { body: operation.payload.body }, operation.key);
      await completeGroupContentCreationOperation(operation);
      if (!isMountedRef.current) return;
      setPendingAnswerOperation(null);
      if (isCurrentQuestion()) setAnswerBody('');
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      // The answer was saved. A failed read inside must not invite another post.
      await refreshQuestion(questionId, selectionVersion);
    } catch (err) {
      let displayError = err;
      if (operation && definitelyRefused(err)) {
        try {
          await discardGroupContentCreationOperation(operation);
          if (isMountedRef.current) setPendingAnswerOperation(null);
        } catch (cleanupError) {
          displayError = cleanupError;
        }
      }
      if (!isMountedRef.current) return;
      if (err instanceof ApiResponseError && isRefusalStatus(err.status)) onAuthorityLost();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(displayError, t('detail.qa.answerError')), variant: 'danger' });
    } finally {
      finishMutation();
      if (isMountedRef.current) setAnswering(false);
    }
  }

  function showLatest(latest: GroupQuestionDetail, selectionVersion: number) {
    const row = questions.find((question) => question.id === latest.id);
    if (row) {
      setUpdatedRows((current) => new Map(current).set(row, {
        ...row,
        vote_count: latest.vote_count,
        user_vote: latest.user_vote,
        answer_count: latest.answer_count,
        has_accepted_answer: latest.has_accepted_answer,
      }));
    }
    if (expandedId === latest.id && selectionVersion === detailRequestVersionRef.current) setDetail(latest);
  }

  /** Updates one question where it stands: reloading the list would lose the reader's place. */
  async function refreshQuestion(questionId: number, selectionVersion: number) {
    if (!isMountedRef.current) return;
    if (selectionVersion !== detailRequestVersionRef.current) {
      onRefresh();
      return;
    }
    try {
      const latest = (await getGroupQuestion(groupId, questionId)).data;
      if (isMountedRef.current) showLatest(latest, selectionVersion);
    } catch {
      if (!isMountedRef.current) return;
      onRefresh();
      if (selectionVersion !== detailRequestVersionRef.current) return;
      showToast({ title: t('common:errors.refreshFailedTitle'), description: t('common:errors.refreshFailedSubtitle'), variant: 'warning' });
    }
  }

  async function voteTarget(type: 'question' | 'answer', targetId: number, vote: 'up' | 'down') {
    const questionId = type === 'question' ? targetId : expandedId;
    if (!questionId || !beginMutation()) return;
    const selectionVersion = detailRequestVersionRef.current;
    const targetKey = `${type}:${targetId}:${vote}`;
    setVotingTarget(targetKey);
    try {
      await voteGroupQA(groupId, { type, target_id: targetId, vote });
      await refreshQuestion(questionId, selectionVersion);
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      if (err instanceof ApiResponseError && err.status === 0) {
        try {
          const latest = (await getGroupQuestion(groupId, questionId)).data;
          if (!isMountedRef.current) return;
          const target = type === 'question' ? latest : latest.answers.find((answer) => answer.id === targetId);
          if (target?.user_vote === (vote === 'up' ? 1 : -1)) {
            showLatest(latest, selectionVersion);
            return;
          }
        } catch {
          // Both the response and authoritative readback remain unknown.
        }
      }
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.qa.voteError')), variant: 'danger' });
    } finally {
      finishMutation();
      if (isMountedRef.current) setVotingTarget(null);
    }
  }

  async function acceptAnswer(answerId: number) {
    if (!expandedId || !beginMutation()) return;
    const selectionVersion = detailRequestVersionRef.current;
    setAcceptingAnswerId(answerId);
    try {
      await acceptGroupAnswer(groupId, answerId);
      await refreshQuestion(expandedId, selectionVersion);
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      if (err instanceof ApiResponseError && err.status === 0) {
        try {
          const latest = (await getGroupQuestion(groupId, expandedId)).data;
          if (!isMountedRef.current) return;
          if (latest.answers.some((answer) => answer.id === answerId && answer.is_accepted)) {
            showLatest(latest, selectionVersion);
            return;
          }
        } catch {
          // Both the response and authoritative readback remain unknown.
        }
      }
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.qa.acceptError')), variant: 'danger' });
    } finally {
      finishMutation();
      if (isMountedRef.current) setAcceptingAnswerId(null);
    }
  }

  if (!canView) {
    return <EmptyCard icon="lock-closed-outline" message={t('detail.qa.joinToView')} />;
  }

  return (
    <View className="gap-3">
      <SectionTitle
        title={t('detail.qa.title')}
        action={(
          <HeroButton testID="group-question-composer-toggle" size="sm" variant={showComposer ? 'secondary' : 'primary'} isDisabled={isRestoring || Boolean(recoveryError) || Boolean(pendingOperation)} onPress={() => setShowComposer((value) => !value)}>
            <HeroButton.Label>{showComposer ? t('common:buttons.cancel') : t('detail.qa.ask')}</HeroButton.Label>
          </HeroButton>
        )}
      />

      {showComposer ? (
        <HeroCard className="rounded-panel p-0">
          <HeroCard.Body className="gap-3 p-4">
            {pendingOperation ? (
              <Text accessibilityRole="alert" className="text-sm" style={{ color: theme.textSecondary }}>
                {t('detail.qa.recoveryNotice')}
              </Text>
            ) : null}
            <Input
              label={t('detail.titleLabel')}
              containerClassName="mb-0"
              value={title}
              onChangeText={setTitle}
              placeholder={t('detail.qa.titlePlaceholder')}
              editable={!creating && !pendingOperation}
            />
            <TextArea
              label={t('detail.qa.bodyLabel')}
              containerClassName="mb-0"
              value={body}
              onChangeText={setBody}
              placeholder={t('detail.qa.bodyPlaceholder')}
              editable={!creating && !pendingOperation}
            />
            <HeroButton isDisabled={creating} accessibilityState={{ busy: creating, disabled: creating }} onPress={onCreate}>
              {creating ? <Spinner size="sm" /> : null}
              <HeroButton.Label>{t('detail.qa.publish')}</HeroButton.Label>
            </HeroButton>
          </HeroCard.Body>
        </HeroCard>
      ) : null}

      {recoveryError ? (
        <RecoveryErrorCard message={recoveryError} isRetrying={isRestoring} onRetry={onRetryRecovery} testID="group-question-recovery-error" />
      ) : null}
      {answerRecoveryError ? (
        <RecoveryErrorCard message={answerRecoveryError} isRetrying={isRestoringAnswer} onRetry={() => void restoreAnswerOperation()} testID="group-answer-recovery-error" />
      ) : null}

      {pendingAnswerOperation ? (
        <HeroCard className="rounded-panel p-0" testID="group-answer-recovery">
          <HeroCard.Body className="gap-3 p-4">
            <Text accessibilityRole="alert" className="text-sm" style={{ color: theme.textSecondary }}>{t('detail.qa.answerRecoveryNotice')}</Text>
            <Text className="text-xs font-semibold" style={{ color: theme.textMuted }}>{t('detail.qa.answerRecoveryQuestion', { id: pendingAnswerOperation.payload.questionId })}</Text>
            <Text className="text-sm leading-5" style={{ color: theme.text }}>{pendingAnswerOperation.payload.body}</Text>
            <HeroButton isDisabled={answering} accessibilityState={{ busy: answering, disabled: answering }} onPress={() => void submitAnswer()}>
              {answering ? <Spinner size="sm" /> : null}
              <HeroButton.Label>{t('detail.qa.retryAnswer')}</HeroButton.Label>
            </HeroButton>
          </HeroCard.Body>
        </HeroCard>
      ) : null}

      {isLoading && questions.length === 0 ? (
        <LoadingCard />
      ) : error && questions.length === 0 ? (
        <ListFailed error={error} refusedMessage={t('detail.qa.joinToView')} isRetrying={isLoading} onRetry={onRefresh} testID="group-questions-load-error" />
      ) : questions.length === 0 ? (
        <EmptyCard icon="help-circle-outline" message={t('detail.qa.empty')} />
      ) : (
        questions.map((row) => {
          const question = updatedRows.get(row) ?? row;
          const expanded = expandedId === question.id;
          const answers = expanded && detail?.id === question.id ? detail.answers : [];
          const questionAuthorId = detail?.id === question.id ? detail.author?.id : question.author?.id;
          const canAcceptAnswers = canManage || (currentUserId !== null && questionAuthorId === currentUserId);
          const questionText = toPlainText(question.body);
          const facts = [
            t('detail.qa.answers', { count: question.answer_count ?? 0 }),
            t('detail.qa.votes', { count: question.vote_count ?? 0 }),
            question.author?.name,
            formatDate(question.created_at),
          ].filter(Boolean);
          // The card is one button, so a screen reader reads this label and nothing inside it.
          const spoken = [question.title, question.has_accepted_answer ? t('detail.qa.answered') : null, questionText, ...facts].filter(Boolean).join('. ');
          return (
            <HeroCard key={question.id} className="rounded-panel p-0">
              <HeroCard.Body className="gap-3 p-4">
                <NativePressable
                  testID={`group-question-${question.id}`}
                  contentClassName="gap-2"
                  onPress={() => void toggleQuestion(question.id)}
                  accessibilityLabel={spoken}
                  accessibilityState={{ expanded }}
                >
                  <View className="flex-row items-start justify-between gap-3">
                    <Text className="min-w-0 flex-1 text-base font-semibold" style={{ color: theme.text }} numberOfLines={expanded ? undefined : 2}>
                      {question.title}
                    </Text>
                    {question.has_accepted_answer ? (
                      <Chip size="sm" variant="secondary" color="success">
                        <Chip.Label>{t('detail.qa.answered')}</Chip.Label>
                      </Chip>
                    ) : null}
                  </View>
                  {questionText ? (
                    <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={expanded ? undefined : 3}>
                      {questionText}
                    </Text>
                  ) : null}
                  <Text className="text-xs" style={{ color: theme.textMuted }}>{facts.join(' - ')}</Text>
                </NativePressable>

                <View className="flex-row flex-wrap gap-2">
                  <VoteButtons type="question" targetId={question.id} userVote={question.user_vote} votingTarget={votingTarget} onVote={(...vote) => void voteTarget(...vote)} />
                </View>

                {expanded ? (
                  <View className="gap-3 border-t pt-3" style={{ borderColor: theme.borderSubtle }}>
                    {loadingDetail ? (
                      <View className="items-center py-4">
                        <Spinner size="sm" />
                      </View>
                    ) : answers.length === 0 ? (
                      <Text className="text-sm" style={{ color: theme.textSecondary }}>
                        {t('detail.qa.noAnswers')}
                      </Text>
                    ) : (
                      answers.map((answer) => {
                        const accepting = acceptingAnswerId === answer.id;
                        return (
                          <Surface key={answer.id} variant="secondary" className="gap-2 rounded-panel-inner p-3">
                            <View className="flex-row items-start justify-between gap-2">
                              <Text className="min-w-0 flex-1 text-sm leading-5" style={{ color: theme.text }}>
                                {toPlainText(answer.body)}
                              </Text>
                              {answer.is_accepted ? (
                                <Chip size="sm" variant="secondary" color="success">
                                  <Chip.Label>{t('detail.qa.accepted')}</Chip.Label>
                                </Chip>
                              ) : null}
                            </View>
                            <Text className="text-xs" style={{ color: theme.textMuted }}>
                              {[answer.author?.name, formatDate(answer.created_at)].filter(Boolean).join(' - ')}
                            </Text>
                            <View className="flex-row flex-wrap gap-2">
                              <VoteButtons type="answer" targetId={answer.id} userVote={answer.user_vote} votingTarget={votingTarget} onVote={(...vote) => void voteTarget(...vote)} />
                              {canAcceptAnswers && !answer.is_accepted ? (
                                <HeroButton
                                  size="sm"
                                  variant="secondary"
                                  isDisabled={accepting}
                                  accessibilityLabel={answer.author?.name ? t('detail.qa.acceptNamed', { name: answer.author.name }) : t('detail.qa.acceptAnswer')}
                                  accessibilityState={{ busy: accepting, disabled: accepting }}
                                  onPress={() => void acceptAnswer(answer.id)}
                                >
                                  {accepting ? <Spinner size="sm" /> : <Ionicons name="checkmark-circle-outline" size={15} color={primary} />}
                                  <HeroButton.Label>{t('detail.qa.acceptAnswer')}</HeroButton.Label>
                                </HeroButton>
                              ) : null}
                            </View>
                          </Surface>
                        );
                      })
                    )}
                    {!pendingAnswerOperation ? (
                      <>
                        <TextArea
                          label={t('detail.qa.answerLabel')}
                          containerClassName="mb-0"
                          value={answerBody}
                          editable={!answering}
                          onChangeText={setAnswerBody}
                          placeholder={t('detail.qa.answerPlaceholder')}
                        />
                        <HeroButton isDisabled={answering} accessibilityState={{ busy: answering, disabled: answering }} onPress={() => void submitAnswer()}>
                          {answering ? <Spinner size="sm" /> : null}
                          <HeroButton.Label>{t('detail.qa.postAnswer')}</HeroButton.Label>
                        </HeroButton>
                      </>
                    ) : null}
                  </View>
                ) : null}
              </HeroCard.Body>
            </HeroCard>
          );
        })
      )}
      <LoadMoreRow hasMore={hasMore} isLoadingMore={isLoadingMore} onPress={onLoadMore} error={questions.length > 0 ? error : null} onRefresh={onRefresh} testID="group-questions-load-more" />
    </View>
  );
}
