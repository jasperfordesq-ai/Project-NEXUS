// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** The result of a ranked poll: who won (or tied), the final count, and each round. */

import { useEffect, useId, useState } from 'react';
import Trophy from 'lucide-react/icons/trophy';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { api } from '@/lib/api';
import { getFormattingLocale } from '@/lib/helpers';
import { joinList } from '@/lib/listFormat';
import { logError } from '@/lib/logger';
import { PollResults } from './PollResults';
import type { Poll, RankedCount, RankedOptionRef, RankedResult } from './types';

type RankedPoll = Pick<Poll, 'id' | 'status' | 'total_votes' | 'ranked_result'>;

interface RankedResultsProps {
  poll: RankedPoll;
  /** The option's name as shown on screen, which may be a translation. */
  labelFor: (optionId: number, fallback: string) => string;
  /** Show every round straight away (the poll's own page) instead of on request. */
  showRounds?: boolean;
}

const formatList = (names: string[]) => joinList(names, getFormattingLocale());

/** The result travels with the poll. Ask for it only when it did not. */
function useRankedResult(poll: RankedPoll): RankedResult | null {
  const [fetched, setFetched] = useState<RankedResult | null>(null);
  const isMissing = !poll.ranked_result;

  useEffect(() => {
    if (!isMissing) return;
    const request = new AbortController();
    api.get<{ ranked_results?: RankedResult | null }>(`/v2/polls/${poll.id}/ranked-results`, { signal: request.signal })
      .then((response) => {
        if (!request.signal.aborted && response.success) setFetched(response.data?.ranked_results ?? null);
      })
      .catch((err) => {
        if (!request.signal.aborted) logError('Failed to load ranked results', err);
      });
    return () => request.abort();
  }, [isMissing, poll.id, poll.total_votes]);

  return poll.ranked_result ?? fetched;
}

export function RankedResults({ poll, labelFor, showRounds = false }: RankedResultsProps) {
  const { t } = useTranslation('polls');
  const roundsId = useId();
  const result = useRankedResult(poll);
  const [roundsOpen, setRoundsOpen] = useState(showRounds);

  if (!result) return null;

  const rounds = result.rounds ?? [];
  const finalRound = rounds[rounds.length - 1];
  const isOpen = poll.status === 'open';
  const name = (option: RankedOptionRef) => labelFor(option.option_id, option.text);
  const toRows = (counts: RankedCount[], eliminated: RankedOptionRef[] = []) => counts.map((count) => ({
    id: count.option_id,
    label: name(count),
    votes: count.votes,
    percentage: count.percentage,
    isStruck: eliminated.some((option) => option.option_id === count.option_id),
  }));

  let headline: string | null = null;
  if (result.total_voters === 0) headline = t('no_votes');
  else if (result.winner) headline = t(isOpen ? 'leading_label' : 'winner_label', { name: name(result.winner) });
  else if (result.is_tie && result.tied?.length) headline = t('tie_label', { names: formatList(result.tied.map(name)) });

  return (
    <div className="space-y-4">
      {headline && (
        <p className="flex items-center gap-2 rounded-lg border border-[var(--color-success)]/40 bg-[var(--color-success)]/10 px-3 py-2 text-sm font-semibold text-[var(--text-primary)]">
          <Trophy className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{headline}</span>
        </p>
      )}

      {result.total_voters > 0 && (
        <div>
          <p className="mb-2 text-xs text-[var(--text-muted)]">
            {finalRound && rounds.length > 1 ? t('final_round') : t('first_choices')}
          </p>
          <PollResults
            label={finalRound && rounds.length > 1 ? t('final_round') : t('first_choices')}
            rows={toRows(finalRound?.counts ?? result.results)}
          />
        </div>
      )}

      {rounds.length > 1 && (
        <div>
          {!showRounds && (
            <Button
              variant="tertiary"
              className="min-h-11 px-3 text-[var(--color-primary)]"
              onPress={() => setRoundsOpen((open) => !open)}
              aria-expanded={roundsOpen}
              aria-controls={roundsId}
            >
              {t(roundsOpen ? 'hide_rounds' : 'show_rounds')}
            </Button>
          )}
          <div id={roundsId} hidden={!roundsOpen} className="mt-2 space-y-3">
            <p className="text-sm font-semibold text-[var(--text-primary)]">{t('ranked_results_title')}</p>
            <p className="text-xs text-[var(--text-muted)]">{t('rounds_explained')}</p>
            {rounds.map((round) => (
              <div key={round.number} className="rounded-lg border border-[var(--border-default)] p-3">
                <p className="mb-2 text-xs font-semibold text-[var(--text-secondary)]">
                  {t('round_number', { number: round.number })}
                </p>
                <PollResults
                  label={t('round_number', { number: round.number })}
                  rows={toRows(round.counts, round.eliminated)}
                />
                {round.eliminated.length > 0 && (
                  <p className="mt-2 text-xs text-[var(--text-secondary)]">
                    {t('eliminated_candidate', { name: formatList(round.eliminated.map(name)) })}
                  </p>
                )}
                {round.exhausted > 0 && (
                  <p className="mt-1 text-xs text-[var(--text-muted)]">
                    {t('exhausted_ballots', { count: round.exhausted })}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
