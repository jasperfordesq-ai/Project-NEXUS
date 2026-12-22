// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** The poll object as `GET /v2/polls` and `GET /v2/polls/{id}` return it. */

export interface PollOption {
  id: number;
  label: string;
  /** null while the results are withheld (open poll, viewer is not its creator). */
  vote_count: number | null;
  percentage: number | null;
}

export interface PollRanking {
  option_id: number;
  rank: number;
}

export interface RankedOptionRef {
  option_id: number;
  text: string;
}

export interface RankedCount extends RankedOptionRef {
  votes: number;
  percentage: number;
}

export interface RankedRound {
  number: number;
  counts: RankedCount[];
  eliminated: RankedOptionRef[];
  /** Ballots with no option left in the count. */
  exhausted: number;
}

export interface RankedResult {
  total_voters: number;
  results: RankedCount[];
  rounds?: RankedRound[];
  winner?: RankedOptionRef | null;
  tied?: RankedOptionRef[];
  is_tie?: boolean;
}

export interface Poll {
  id: number;
  question: string;
  description: string | null;
  /** ISO 8601 with an offset, or null when the poll has no end date. */
  expires_at: string | null;
  created_at: string;
  total_votes: number;
  status: 'open' | 'closed';
  has_voted: boolean;
  voted_option_id: number | null;
  options: PollOption[];
  creator: {
    id: number;
    name: string;
    avatar_url: string | null;
  };
  poll_type?: 'standard' | 'ranked';
  category?: string | null;
  is_anonymous?: boolean;
  results_visible?: boolean;
  /** Taken down or held by moderation: only its creator and staff receive it, and it takes no votes. */
  is_hidden?: boolean;
  user_rankings?: PollRanking[] | null;
  is_creator?: boolean;
  can_edit?: boolean;
  can_edit_options?: boolean;
  can_close?: boolean;
  closed_early?: boolean;
  closed_at?: string | null;
  eligible_voters?: number | null;
  turnout_percentage?: number | null;
  ranked_result?: RankedResult | null;
  is_liked?: boolean;
  likes_count?: number;
  comments_count?: number;
}

export type PollTab = 'open' | 'closed' | 'mine';

/** Server limits, repeated here so a form can stop before the request does. */
export const POLL_LIMITS = {
  question: 255,
  option: 255,
  category: 100,
  description: 5000,
  minOptions: 2,
  maxOptions: 10,
  /** Days ahead a new poll is set to end. The member can change or clear it. */
  defaultRunDays: 14,
} as const;

/** True when a response body is a whole poll, which can replace the one on screen. */
export function isPoll(value: unknown): value is Poll {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<Poll>;
  return typeof candidate.id === 'number'
    && typeof candidate.question === 'string'
    && Array.isArray(candidate.options)
    && typeof candidate.creator === 'object'
    && candidate.creator !== null;
}

export function isRankedPoll(poll: Poll): boolean {
  return poll.poll_type === 'ranked';
}

/** Per-option numbers may be shown. */
export function resultsAreVisible(poll: Poll): boolean {
  return poll.results_visible ?? poll.options.some((option) => option.vote_count !== null);
}

export function isPollCreator(poll: Poll, currentUserId?: number): boolean {
  return poll.is_creator ?? (currentUserId !== undefined && currentUserId === poll.creator.id);
}
