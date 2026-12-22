// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** What a poll's data means on screen. One place, so every poll surface agrees. */

import type { PollData, PollOption } from '@/lib/api/feed';
import { dateLocale } from '@/lib/utils/dateLocale';

export function isPollOpen(poll: Pick<PollData, 'status' | 'is_active'>): boolean {
  return poll.status ? poll.status === 'open' : poll.is_active !== false;
}

export function isRankedPoll(poll: Pick<PollData, 'poll_type'>): boolean {
  return poll.poll_type === 'ranked';
}

/** The member's single choice, or null. */
export function votedOptionId(poll: PollData): number | null {
  return poll.user_vote_option_id ?? poll.voted_option_id ?? null;
}

export function hasVotedInPoll(poll: PollData): boolean {
  if (poll.has_voted) return true;
  return isRankedPoll(poll) ? Boolean(poll.user_rankings?.length) : votedOptionId(poll) !== null;
}

/** False while the server withholds the counts: an open poll, for anyone but its creator. */
export function pollResultsVisible(poll: PollData): boolean {
  if (poll.results_visible !== undefined) return poll.results_visible;
  if (poll.total_votes == null) return false;
  return poll.options.some((option) => option.vote_count != null || option.percentage != null);
}

/** The member's submitted order, or the poll's own order when there is none. */
export function pollRankOrder(poll: PollData | null | undefined): number[] {
  const saved = [...(poll?.user_rankings ?? [])].sort((a, b) => a.rank - b.rank).map((row) => row.option_id);
  return saved.length ? saved : (poll?.options ?? []).map((option) => option.id);
}

export function pollOptionLabel(option: PollOption): string {
  return option.text || option.label || '';
}

export function formatPollPercent(value: number): string {
  return new Intl.NumberFormat(dateLocale(), { style: 'percent', maximumFractionDigits: 1 }).format(value / 100);
}

/** Date and time in the reader's own time zone and language. */
export function formatPollMoment(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(dateLocale(), {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}
