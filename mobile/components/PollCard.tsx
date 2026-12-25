// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState, useCallback, useRef, useEffect } from 'react';
import { AccessibilityInfo, View, Text, Animated, useWindowDimensions } from 'react-native';
import { Ionicons } from '@/components/ui/Icon';
import { Chip } from '@/components/ui/StatusChip';
import * as Haptics from '@/lib/haptics';
import { useTranslation } from 'react-i18next';

import RankedPollResults from '@/components/polls/RankedPollResults';
import { voteFeedPoll, type PollData, type PollOption, type RankedPollResults as RankedResults } from '@/lib/api/feed';
import { getRankedPollResults, rankPoll } from '@/lib/api/polls';
import {
  formatPollMoment,
  formatPollPercent,
  hasVotedInPoll,
  isPollOpen,
  isRankedPoll,
  pollOptionLabel,
  pollRankOrder,
  pollResultsVisible,
  votedOptionId,
} from '@/lib/polls/pollState';
import { useReadableAccent } from '@/lib/theme/accentForeground';
import { useTheme } from '@/lib/hooks/useTheme';
import { withAlpha } from '@/lib/utils/color';
import NativePressable from '@/components/ui/NativePressable';
import { useAppToast } from '@/components/ui/AppToast';
import { describeApiError } from '@/lib/api/describeApiError';
import { useReducedMotion } from '@/lib/hooks/useReducedMotion';

interface PollCardProps {
  pollData: PollData;
  itemId: number;
  onVoted?: (updated: PollData) => void;
  /**
   * A feed card already prints the poll's question as its own title, so the card asks for
   * it to be left out here. Without this the question appeared twice, one line under
   * itself (seen on a device, 2026-08-22).
   */
  showQuestion?: boolean;
  /** False where the surrounding card already prints the poll's description. */
  showDescription?: boolean;
  /** Sends a single-choice vote. The feed's vote endpoint unless given. */
  submitVote?: (pollId: number, optionId: number) => Promise<{ data: PollData }>;
}

export default function PollCard({ pollData, itemId, onVoted, showQuestion = true, showDescription = true, submitVote = voteFeedPoll }: PollCardProps) {
  const { t } = useTranslation('home');
  const { show: showToast } = useAppToast();
  const primary = useReadableAccent();
  const theme = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const isLargeText = width < 320 || fontScale > 1.3;
  const scaleKey = isLargeText ? 'large' : 'compact';

  const safePollData = pollData && pollData.options ? pollData : null;
  const [poll, setPoll] = useState<PollData | null>(safePollData);
  const [isVoting, setIsVoting] = useState(false);
  const [rankedResults, setRankedResults] = useState<RankedResults | null>(null);
  const [rankedResultsLoading, setRankedResultsLoading] = useState(false);
  const [rankedResultsError, setRankedResultsError] = useState(false);
  const [rankedResultsAttempt, setRankedResultsAttempt] = useState(0);
  const votingRef = useRef(false);
  const [rankOrder, setRankOrder] = useState<number[]>(() => pollRankOrder(safePollData));

  // Keep local poll in sync if parent updates pollData prop
  useEffect(() => {
    if (pollData && pollData.options) {
      setPoll(pollData);
      setRankOrder(pollRankOrder(pollData));
    }
  }, [pollData]);

  const selectedOptionId = poll ? votedOptionId(poll) : null;
  const isRanked = poll ? isRankedPoll(poll) : false;
  const hasVoted = poll ? hasVotedInPoll(poll) : false;
  const isOpen = poll ? isPollOpen(poll) : false;
  const pollId = poll?.id;
  const suppliedRankedResults = poll?.ranked_result ?? null;
  const needsRankedResults = isRanked && !isOpen && !suppliedRankedResults;

  // The count of a closed ranked poll travels with the poll. Ask for it only when it did not.
  useEffect(() => {
    if (pollId == null || !needsRankedResults) {
      setRankedResults(null);
      setRankedResultsLoading(false);
      setRankedResultsError(false);
      return undefined;
    }

    let active = true;
    setRankedResultsLoading(true);
    setRankedResultsError(false);
    void getRankedPollResults(pollId)
      .then((response) => {
        if (!active) return;
        if (response.data.results_visible && response.data.ranked_results) {
          setRankedResults(response.data.ranked_results);
          return;
        }
        setRankedResultsError(true);
      })
      .catch(() => {
        if (active) setRankedResultsError(true);
      })
      .finally(() => {
        if (active) setRankedResultsLoading(false);
      });
    return () => { active = false; };
  }, [needsRankedResults, pollId, rankedResultsAttempt]);

  /*
    🔴 The server WITHHOLDS the counts from anyone but the poll's creator while the poll is
    open, so nobody's vote is swayed by the running result: every option's `vote_count` and
    `percentage` is null. Nothing may be drawn from those nulls (measured on a device,
    2026-08-22: `null + 1` is `1` in JavaScript, so an invented total looked plausible).
    How many people voted is public, so that is shown whenever the server sent it.
  */
  const resultsWithheld = poll ? !pollResultsVisible(poll) : false;
  // Once the member has voted (or the poll has closed) the options stop being buttons and
  // become a read-out with the member's choice ticked — even while the counts are withheld.
  // Gating this on the counts as well left every option looking untouched after a vote, so
  // the only sign of it was a small chip (owner, 2026-10-08).
  const showResults = hasVoted || !isOpen;
  // The creator sees the running result, and can still vote.
  const showRunningNote = isOpen && !resultsWithheld && Boolean(poll?.is_creator);

  const handleVote = useCallback(async (optionId: number) => {
    if (!poll || isRanked || votingRef.current || hasVoted || !isOpen) return;

    votingRef.current = true;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setIsVoting(true);

    // Optimistic update. With the tallies withheld there is no number to add to, so the
    // counts are left exactly as the server sent them (null) and only the member's own
    // choice is recorded — never `null + 1`, which would invent a total of 1.
    const previousPoll = poll;
    const previousTotal = resultsWithheld ? null : poll.total_votes;
    const newTotalVotes = previousTotal == null ? null : previousTotal + 1;
    const optimisticOptions = poll.options.map((opt) => {
      if (newTotalVotes == null || opt.vote_count == null) return opt;
      const newCount = opt.id === optionId ? opt.vote_count + 1 : opt.vote_count;
      return {
        ...opt,
        vote_count: newCount,
        percentage: newTotalVotes > 0 ? Math.round((newCount / newTotalVotes) * 100) : 0,
      };
    });
    const optimisticPoll: PollData = {
      ...poll,
      options: optimisticOptions,
      total_votes: newTotalVotes ?? poll.total_votes,
      user_vote_option_id: optionId,
    };
    setPoll(optimisticPoll);

    try {
      const result = await submitVote(itemId, optionId);
      setPoll(result.data);
      AccessibilityInfo.announceForAccessibility(t('poll.voteRecorded'));
      onVoted?.(result.data);
    } catch (err) {
      // Revert, and SAY so. A silent rollback reads as the app ignoring the tap, and it
      // threw away the server's reason (poll closed, already voted).
      setPoll(previousPoll);
      showToast({
        title: t('poll.voteFailedTitle'),
        description: describeApiError(err, t('poll.voteFailed')),
        variant: 'danger',
      });
    } finally {
      votingRef.current = false;
      setIsVoting(false);
    }
  }, [hasVoted, isOpen, isRanked, itemId, onVoted, poll, resultsWithheld, showToast, submitVote, t]);

  const moveRank = useCallback((index: number, direction: -1 | 1) => {
    if (votingRef.current || hasVoted) return;
    const destination = index + direction;
    if (destination < 0 || destination >= rankOrder.length) return;
    const next = [...rankOrder];
    [next[index], next[destination]] = [next[destination], next[index]];
    setRankOrder(next);
    const moved = poll?.options.find((option) => option.id === rankOrder[index]);
    if (moved) {
      AccessibilityInfo.announceForAccessibility(
        t('poll.rankMoved', { option: pollOptionLabel(moved), position: destination + 1, total: next.length }),
      );
    }
  }, [hasVoted, poll, rankOrder, t]);

  const handleRankedVote = useCallback(async () => {
    if (!poll || !isRanked || votingRef.current || hasVoted || !isOpen || rankOrder.length < 2) return;
    votingRef.current = true;
    setIsVoting(true);
    try {
      const result = await rankPoll(itemId, rankOrder);
      const updated = result.data.poll;
      setPoll(updated);
      onVoted?.(updated);
      AccessibilityInfo.announceForAccessibility(t('poll.voteRecorded'));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      showToast({
        title: t('poll.voteFailedTitle'),
        description: describeApiError(err, t('poll.rankFailed')),
        variant: 'danger',
      });
    } finally {
      votingRef.current = false;
      setIsVoting(false);
    }
  }, [hasVoted, isOpen, isRanked, itemId, onVoted, poll, rankOrder, showToast, t]);

  if (!poll || !poll.options?.length) return null;

  const rankedResult = suppliedRankedResults ?? rankedResults;
  const canVote = isOpen && !hasVoted;
  const chosen = poll.options.find((option) => option.id === selectedOptionId);
  const totalVotes = poll.total_votes ?? rankedResult?.total_voters ?? null;

  return (
    <View key={`poll-${itemId}-${scaleKey}`} className="gap-3" testID="poll-card-layout">
      {showQuestion ? (
        <Text accessibilityRole="header" className="text-base font-semibold leading-6 text-foreground">{poll.question}</Text>
      ) : null}
      {showDescription && poll.description ? (
        <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{poll.description}</Text>
      ) : null}

      {canVote ? (
        <Text className="text-xs leading-4" style={{ color: theme.textSecondary }}>{t('poll.voteFinal')}</Text>
      ) : null}
      {showRunningNote ? (
        <Text className="text-xs font-semibold leading-4" style={{ color: theme.textSecondary }}>{t('poll.runningResults')}</Text>
      ) : null}

      {isRanked ? (
        <View className="gap-2">
          {canVote ? (
            <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('poll.rankInstructions')}</Text>
          ) : hasVoted ? (
            <Text className="text-sm font-semibold leading-5" style={{ color: theme.text }}>
              {t(poll.user_rankings?.length ? 'poll.yourRanking' : 'poll.rankSubmitted')}
            </Text>
          ) : null}
          {(canVote || poll.user_rankings?.length) ? rankOrder.map((optionId, index) => {
            const option = poll.options.find((candidate) => candidate.id === optionId);
            if (!option) return null;
            const label = pollOptionLabel(option);
            return (
              <View key={optionId} className="min-h-[56px] gap-2 rounded-panel-inner border px-3 py-2" style={{ borderColor: theme.border }}>
                <View className="flex-row items-start gap-2">
                  <View className="size-8 items-center justify-center rounded-full" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
                    <Text className="text-sm font-bold" style={{ color: primary }}>{index + 1}</Text>
                  </View>
                  <Text className={`min-w-0 flex-1 text-sm font-semibold leading-5 ${!isLargeText && canVote ? 'pr-24' : ''}`} style={{ color: theme.text }} numberOfLines={isLargeText ? 0 : 3}>{label}</Text>
                </View>
                {canVote ? <View className={`flex-row gap-2 ${isLargeText ? 'self-stretch justify-end' : 'absolute right-2 top-1'}`}>
                  <NativePressable
                    className="size-11 items-center justify-center rounded-full"
                    disabled={index === 0 || isVoting}
                    onPress={() => moveRank(index, -1)}
                    accessibilityLabel={t('poll.moveUp', { option: label })}
                    style={{ opacity: index === 0 ? 0.35 : 1 }}
                  >
                    <Ionicons name="chevron-up" size={20} color={theme.textSecondary} />
                  </NativePressable>
                  <NativePressable
                    className="size-11 items-center justify-center rounded-full"
                    disabled={index === rankOrder.length - 1 || isVoting}
                    onPress={() => moveRank(index, 1)}
                    accessibilityLabel={t('poll.moveDown', { option: label })}
                    style={{ opacity: index === rankOrder.length - 1 ? 0.35 : 1 }}
                  >
                    <Ionicons name="chevron-down" size={20} color={theme.textSecondary} />
                  </NativePressable>
                </View> : null}
              </View>
            );
          }) : null}
          {canVote ? <NativePressable
            className="min-h-[48px] items-center justify-center rounded-panel-inner px-4 py-3"
            disabled={isVoting}
            onPress={() => void handleRankedVote()}
            accessibilityLabel={t('poll.submitRankings')}
            accessibilityHint={t('poll.rankIn', { question: poll.question })}
            style={{ backgroundColor: primary, opacity: isVoting ? 0.65 : 1 }}
          >
            <Text className="font-semibold" style={{ color: theme.onPrimary }}>{isVoting ? t('poll.submittingRankings') : t('poll.submitRankings')}</Text>
          </NativePressable> : null}
          {rankedResultsLoading ? (
            <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('poll.resultsLoading')}</Text>
          ) : rankedResultsError ? (
            <View className="gap-2">
              <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('poll.resultsLoadFailed')}</Text>
              <NativePressable
                className="min-h-[48px] items-center justify-center rounded-panel-inner border px-4 py-3"
                style={{ borderColor: theme.border }}
                onPress={() => setRankedResultsAttempt((attempt) => attempt + 1)}
                accessibilityLabel={t('poll.retryResults')}
              >
                <Text className="font-semibold" style={{ color: primary }}>{t('poll.retryResults')}</Text>
              </NativePressable>
            </View>
          ) : rankedResult && (!isOpen || showRunningNote) ? (
            <RankedPollResults results={rankedResult} isOpen={isOpen} isLargeText={isLargeText} />
          ) : null}
        </View>
      ) : (
        <View className="gap-3">
          {!isOpen && totalVotes === 0 ? (
            <Text className="text-sm font-semibold" style={{ color: theme.text }}>{t('poll.nobodyVoted')}</Text>
          ) : null}
          {poll.options.map((option) => (
            <PollOptionRow
              key={option.id}
              option={option}
              showResults={showResults}
              countsHidden={resultsWithheld}
              isUserVote={selectedOptionId === option.id}
              groupName={t('poll.voteIn', { question: poll.question })}
              yourVoteLabel={t('poll.yourVote')}
              figures={resultsWithheld || (canVote && !showRunningNote) ? null : optionFigures(option, t)}
              primary={primary}
              theme={theme}
              isLargeText={isLargeText}
              onPress={() => handleVote(option.id)}
              disabled={isVoting || !canVote}
            />
          ))}
          {chosen ? (
            <Text className="text-sm leading-5" style={{ color: theme.text }}>{t('poll.votedFor', { option: pollOptionLabel(chosen) })}</Text>
          ) : null}
        </View>
      )}

      <PollTimes poll={poll} isOpen={isOpen} color={theme.textSecondary} />

      <View className="mt-0.5 flex-row flex-wrap items-center gap-2">
        {totalVotes != null ? (
          <Chip size="sm" variant="soft">
            <Ionicons name="bar-chart-outline" size={12} color={theme.textSecondary} />
            <Chip.Label>{turnoutText(poll, totalVotes, t)}</Chip.Label>
          </Chip>
        ) : null}
        {isOpen && resultsWithheld ? (
          <Chip size="sm" variant="soft">
            <Ionicons name="eye-off-outline" size={12} color={theme.textSecondary} />
            <Chip.Label>{t('poll.resultsHiddenUntilClose')}</Chip.Label>
          </Chip>
        ) : null}
        {hasVoted && (
          <Chip size="sm" variant="secondary" color="accent">
            <Ionicons name="checkmark-circle" size={14} color={primary} />
            <Chip.Label>{t('poll.voted')}</Chip.Label>
          </Chip>
        )}
        {isRanked && (
          <Chip size="sm" variant="soft">
            <Ionicons name="list-outline" size={12} color={theme.textSecondary} />
            <Chip.Label>{t('poll.ranked')}</Chip.Label>
          </Chip>
        )}
        {!isOpen && (
          <Chip size="sm" variant="soft">
            <Ionicons name="lock-closed-outline" size={12} color={theme.textSecondary} />
            <Chip.Label>{t('poll.closed')}</Chip.Label>
          </Chip>
        )}
      </View>
    </View>
  );
}

type Translate = (key: string, opts?: Record<string, unknown>) => string;

/** "3 votes (60%)", or null when there is no number to show. */
function optionFigures(option: PollOption, t: Translate): string | null {
  const percent = option.percentage == null ? null : formatPollPercent(option.percentage);
  if (option.vote_count == null) return percent;
  const votes = t('poll.totalVotes', { count: option.vote_count });
  return percent === null ? votes : t('poll.optionFigures', { votes, percent });
}

/**
 * "12 of 40 members voted". Voters who have since left still count, so with more votes than
 * members, or an unknown number of members, only the number of votes makes sense.
 */
function turnoutText(poll: PollData, totalVotes: number, t: Translate): string {
  return poll.eligible_voters && totalVotes <= poll.eligible_voters
    ? t('poll.turnout', { voted: totalVotes, count: poll.eligible_voters })
    : t('poll.totalVotes', { count: totalVotes });
}

/** When voting closes or closed. Nothing when the server did not say. */
function PollTimes({ poll, isOpen, color }: { poll: PollData; isOpen: boolean; color: string }) {
  const { t } = useTranslation('home');
  const moment = isOpen ? poll.expires_at : (poll.closed_at ?? poll.expires_at);
  let text: string | null = null;
  if (moment) {
    text = t(isOpen ? 'poll.closesOn' : poll.closed_early ? 'poll.closedEarlyOn' : 'poll.closedOn', { date: formatPollMoment(moment) });
  } else if (isOpen && poll.expires_at === null) {
    text = t('poll.noEndDate');
  }
  if (!text) return null;
  return (
    <View className="flex-row items-center gap-1.5">
      <Ionicons name="time-outline" size={14} color={color} />
      <Text className="min-w-0 flex-1 text-xs leading-4" style={{ color }}>{text}</Text>
    </View>
  );
}

interface PollOptionRowProps {
  option: PollOption;
  showResults: boolean;
  /** The server withheld the tallies: show the member's choice, but no bar or percentage. */
  countsHidden: boolean;
  isUserVote: boolean;
  /** Which poll this choice belongs to, for a screen reader. */
  groupName: string;
  yourVoteLabel: string;
  /** This option's count, or null while it is withheld. */
  figures: string | null;
  primary: string;
  theme: {
    surface: string;
    border: string;
    borderSubtle: string;
    text: string;
    textSecondary: string;
    onPrimary: string;
  };
  onPress: () => void;
  disabled: boolean;
  isLargeText: boolean;
}

function PollOptionRow({ option, showResults, countsHidden, isUserVote, groupName, yourVoteLabel, figures, primary, theme, onPress, disabled, isLargeText }: PollOptionRowProps) {
  const fillAnim = useRef(new Animated.Value(0)).current;
  const reduceMotion = useReducedMotion();
  // Withheld tallies arrive as null; animating to null leaves the bar in an undefined
  // state, so treat it as an empty bar.
  const percentage = option.percentage ?? 0;
  const showTally = showResults && !countsHidden;
  const label = pollOptionLabel(option);

  useEffect(() => {
    if (!showTally) {
      fillAnim.setValue(0);
      return;
    }
    if (reduceMotion) {
      fillAnim.setValue(percentage);
      return;
    }
    Animated.timing(fillAnim, {
      toValue: percentage,
      duration: 500,
      useNativeDriver: false,
    }).start();
  }, [showTally, percentage, fillAnim, reduceMotion]);

  const fillWidth = fillAnim.interpolate({
    inputRange: [0, 100],
    outputRange: ['0%', '100%'],
  });

  if (showResults) {
    const resultBorderColor = isUserVote ? withAlpha(primary, 0.65) : theme.border;
    const resultFillColor = isUserVote ? withAlpha(primary, 0.18) : withAlpha(theme.textSecondary, 0.12);

    return (
      <View
        className="min-h-[56px] justify-center overflow-hidden rounded-panel-inner"
        accessible
        accessibilityLabel={[label, isUserVote ? yourVoteLabel : null, figures].filter(Boolean).join(', ')}
        accessibilityState={{ selected: isUserVote }}
        style={{
          borderWidth: isUserVote ? 2 : 1,
          borderColor: resultBorderColor,
          // A withheld tally draws no bar, so tint the chosen row itself instead.
          backgroundColor: isUserVote && countsHidden ? withAlpha(primary, 0.1) : withAlpha(theme.surface, 0.82),
        }}
      >
        <Animated.View
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            bottom: 0,
            width: fillWidth,
            backgroundColor: resultFillColor,
            borderRadius: 11,
          }}
        />
        <View className={`gap-3 px-3 py-3.5 ${isLargeText ? 'items-start' : 'flex-row items-center justify-between'}`}>
          <View className={`${isLargeText ? 'w-full' : 'min-w-0 flex-1'} flex-row items-start gap-2.5`}>
            <View
              testID={isUserVote ? `poll-option-${option.id}-your-vote` : undefined}
              className="size-7 items-center justify-center rounded-full"
              style={{
                // A solid filled tick, as on the website — a faint outline was easy to miss.
                backgroundColor: isUserVote ? primary : withAlpha(theme.textSecondary, 0.08),
                borderWidth: 1,
                borderColor: isUserVote ? primary : theme.borderSubtle,
              }}
            >
              <Ionicons
                name={isUserVote ? 'checkmark' : 'ellipse-outline'}
                size={isUserVote ? 16 : 14}
                color={isUserVote ? theme.onPrimary : theme.textSecondary}
              />
            </View>
            <View className="min-w-0 flex-1 gap-0.5">
              <Text
                className="text-sm leading-5"
                style={{ color: isUserVote ? primary : theme.text, fontWeight: isUserVote ? '700' : '500' }}
                numberOfLines={isLargeText ? 0 : 3}
              >
                {label}
              </Text>
              {isUserVote ? (
                <Text className="text-xs font-semibold" style={{ color: primary }}>{yourVoteLabel}</Text>
              ) : null}
            </View>
          </View>
          {showTally && figures ? (
            <View className={`${isLargeText ? 'self-start' : 'min-w-[48px]'} rounded-full px-2 py-1`} style={{ backgroundColor: isUserVote ? withAlpha(primary, 0.14) : withAlpha(theme.textSecondary, 0.1) }}>
              <Text
                className="text-center text-xs font-bold"
                style={{ color: isUserVote ? primary : theme.textSecondary }}
              >
                {figures}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    );
  }

  return (
    <NativePressable
      className="min-h-[56px] w-full justify-center rounded-panel-inner border px-3 py-3"
      onPress={onPress}
      disabled={disabled}
      accessibilityLabel={label}
      accessibilityHint={[figures, groupName].filter(Boolean).join(', ')}
      style={{
        backgroundColor: withAlpha(primary, 0.07),
        // Strong enough to show the edge of the button on a white card.
        borderColor: withAlpha(primary, 0.65),
        opacity: disabled ? 0.65 : 1,
      }}
    >
      <View className="flex-row items-center gap-3">
        <View
          className="size-8 items-center justify-center rounded-full"
          style={{
            backgroundColor: withAlpha(primary, 0.12),
            borderWidth: 1,
            borderColor: withAlpha(primary, 0.32),
          }}
        >
          <Ionicons name="ellipse-outline" size={16} color={primary} />
        </View>
        <Text className="min-w-0 flex-1 text-sm font-semibold leading-5" style={{ color: theme.text }} numberOfLines={isLargeText ? 0 : 3}>
          {label}
        </Text>
        {figures ? <Text className="text-xs font-semibold" style={{ color: theme.textSecondary }}>{figures}</Text> : null}
      </View>
    </NativePressable>
  );
}
