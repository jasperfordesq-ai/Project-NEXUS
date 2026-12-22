// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * A poll inside a feed card: vote in place, or see where it stands. Ranked
 * polls are ordered on the poll's own page, so here they only show the options.
 */

import { useEffect, useId, useRef } from 'react';
import { Link } from 'react-router-dom';
import ArrowRight from 'lucide-react/icons/arrow-right';
import BarChart3 from 'lucide-react/icons/chart-column';
import Clock from 'lucide-react/icons/clock';
import EyeOff from 'lucide-react/icons/eye-off';
import ListOrdered from 'lucide-react/icons/list-ordered';
import Users from 'lucide-react/icons/users';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { Chip } from '@/components/ui/Chip';
import { useTenant } from '@/contexts';
import { PollOptionList, PollOwnVote, PollTiming } from '@/pages/polls/PollParts';
import { PollResults } from '@/pages/polls/PollResults';
import { PollVoteForm } from '@/pages/polls/PollVoteForm';
import { RankedResults } from '@/pages/polls/RankedResults';
import { PRIMARY_ACTION } from '@/pages/polls/pollStyles';
import type { PollData } from './types';

interface FeedPollProps {
  poll: PollData;
  isAuthenticated: boolean;
  onVote: (optionId: number) => void | Promise<void>;
}

export function FeedPoll({ poll, isAuthenticated, onVote }: FeedPollProps) {
  const { t } = useTranslation('polls');
  const { t: tFeed } = useTranslation('feed');
  const { tenantPath } = useTenant();
  const questionId = useId();
  const ownVoteRef = useRef<HTMLParagraphElement>(null);
  const focusOwnVote = useRef(false);

  const endHasPassed = Boolean(poll.expires_at && new Date(poll.expires_at).getTime() <= Date.now());
  const isOpen = (poll.status ?? (poll.is_active ? 'open' : 'closed')) === 'open' && !endHasPassed;
  const isRanked = poll.poll_type === 'ranked';
  const hasVoted = poll.has_voted ?? poll.user_vote_option_id !== null;
  const canVote = isOpen && !hasVoted && isAuthenticated;
  const resultsVisible = poll.results_visible ?? poll.options.some((option) => option.vote_count !== null);
  const pollPath = tenantPath(`/polls/${poll.id}`);

  // The ballot is replaced by the member's own vote: keep focus with it.
  useEffect(() => {
    if (!hasVoted || !focusOwnVote.current) return;
    focusOwnVote.current = false;
    ownVoteRef.current?.focus();
  }, [hasVoted]);

  const vote = async (optionId: number) => {
    focusOwnVote.current = true;
    await onVote(optionId);
    return true;
  };

  const options = poll.options.map((option) => ({ id: option.id, label: option.text }));
  const ranking = [...(poll.user_rankings ?? [])]
    .sort((a, b) => a.rank - b.rank)
    .flatMap((ranked) => options.filter((option) => option.id === ranked.option_id));
  const labelFor = (id: number, fallback: string) => options.find((option) => option.id === id)?.label ?? fallback;

  const votes = poll.total_votes;
  const turnout = votes === null
    ? null
    : poll.eligible_voters
      ? t('turnout', { voted: votes, count: poll.eligible_voters })
      : t('total_votes', { count: votes });

  return (
    <div className="overflow-hidden rounded-2xl border border-theme-default bg-theme-elevated shadow-sm">
      <div className={`h-1 vivid:h-1.5 bg-gradient-to-r ${isOpen ? 'from-amber-500 via-orange-500 to-amber-500' : 'from-gray-400/30 to-gray-500/30'}`} />

      <div className="space-y-3 px-5 pt-4 pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <Chip size="sm" variant="soft" color={isOpen ? 'warning' : 'default'} startContent={<BarChart3 className="h-3 w-3" aria-hidden="true" />}>
            {t(isOpen ? 'status.open' : 'status.closed')}
          </Chip>
          {isRanked && (
            <Chip size="sm" variant="soft" color="default" startContent={<ListOrdered className="h-3 w-3" aria-hidden="true" />}>
              {t('badges.ranked')}
            </Chip>
          )}
          {poll.is_anonymous && (
            <Chip size="sm" variant="soft" color="default" startContent={<EyeOff className="h-3 w-3" aria-hidden="true" />}>
              {t('badges.anonymous')}
            </Chip>
          )}
        </div>

        <div>
          <h3 id={questionId} className="break-words text-[15px] font-semibold leading-snug text-theme-primary sm:text-base">
            {poll.question}
          </h3>
          {/* Keep the author's paragraphs and lists. */}
          {poll.description && (
            <p className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-theme-secondary">
              {poll.description}
            </p>
          )}
        </div>

        {hasVoted && (
          <PollOwnVote
            ref={ownVoteRef}
            isRanked={isRanked}
            choice={options.find((option) => option.id === poll.user_vote_option_id)?.label}
            ranking={ranking}
            note={isOpen && !resultsVisible ? t('results_hidden_until_close') : null}
          />
        )}

        {canVote && !isRanked && <PollVoteForm options={options} question={poll.question} onVote={vote} />}

        {resultsVisible ? (
          <div>
            {isOpen && <p className="mb-3 text-xs font-medium text-theme-secondary">{t('running_results')}</p>}
            {isRanked ? (
              <RankedResults
                poll={{ id: poll.id, status: isOpen ? 'open' : 'closed', total_votes: votes ?? 0, ranked_result: poll.ranked_result }}
                labelFor={labelFor}
              />
            ) : (
              <PollResults
                labelledBy={questionId}
                rows={poll.options.map((option) => ({
                  id: option.id,
                  label: option.text,
                  votes: option.vote_count,
                  percentage: option.percentage,
                  isOwnChoice: option.id === poll.user_vote_option_id,
                }))}
              />
            )}
          </div>
        ) : (
          (!canVote || isRanked) && ranking.length === 0 && (
            <PollOptionList options={options} labelledBy={questionId} ownChoiceId={poll.user_vote_option_id} />
          )
        )}

        {canVote && isRanked && (
          <Button
            as={Link}
            to={pollPath}
            className={`min-h-11 ${PRIMARY_ACTION}`}
            startContent={<ListOrdered className="h-4 w-4" aria-hidden="true" />}
            aria-label={t('rank_in', { question: poll.question })}
          >
            {t('rank_preferences')}
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-[var(--border-subtle)] bg-[var(--surface-base)]/40 px-5 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-xs text-theme-secondary">
          {turnout && (
            <span className="flex items-center gap-1.5">
              <Users className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {turnout}
            </span>
          )}
          <span className="flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              <PollTiming
                poll={{
                  status: isOpen ? 'open' : 'closed',
                  expires_at: poll.expires_at ?? null,
                  closed_at: poll.closed_at,
                  closed_early: poll.closed_early,
                }}
              />
            </span>
          </span>
        </div>
        <Button
          as={Link}
          to={pollPath}
          size="sm"
          variant="tertiary"
          endContent={<ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />}
          className="min-h-11 font-semibold text-[var(--color-primary)]"
        >
          {tFeed('poll.view_full')}
        </Button>
      </div>
    </div>
  );
}
