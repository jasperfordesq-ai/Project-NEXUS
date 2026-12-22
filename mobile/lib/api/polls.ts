// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { api } from '@/lib/api/client';
import type { PollData, RankedPollResults } from '@/lib/api/feed';
import { API_V2 } from '@/lib/constants';

export type { RankedPollResults };

/** A poll as `GET /v2/polls` and `GET /v2/polls/{id}` return it. */
export interface Poll extends PollData {
  category?: string | null;
  group_id?: number | null;
  event_id?: number | null;
  can_edit?: boolean;
  /** Nobody has voted yet, so the words and options may still change. */
  can_edit_options?: boolean;
  can_close?: boolean;
  is_liked?: boolean;
  likes_count?: number;
  comments_count?: number;
  creator?: { id: number; name: string; avatar_url?: string | null } | null;
}

export interface PollListQuery {
  status?: 'open' | 'closed' | 'all';
  mine?: boolean;
  category?: string | null;
}

export interface PollListResponse {
  data: Poll[];
  meta?: { per_page?: number; has_more?: boolean; cursor?: string | null };
}

export interface CreatePollPayload {
  question: string;
  description?: string;
  options: string[];
  poll_type?: 'standard' | 'ranked';
  is_anonymous?: boolean;
  category?: string;
  /** `YYYY-MM-DD`: voting closes at the end of that day in the community's time zone. */
  expires_at?: string;
  /** Create the poll in a group rather than the community-wide feed. */
  group_id?: number;
}

export interface RankedPollResponse {
  data: {
    poll: PollData;
    ranked_results: RankedPollResults | null;
    results_visible: boolean;
    idempotent_replay?: boolean;
  };
}

export interface RankedPollResultsResponse {
  data: {
    poll: PollData;
    ranked_results: RankedPollResults | null;
    results_visible: boolean;
    my_rankings: { option_id: number; rank: number }[] | null;
  };
}

export function createPoll(payload: CreatePollPayload, idempotencyKey?: string): Promise<{ data?: unknown }> {
  const body = {
    poll_type: 'standard',
    is_anonymous: false,
    ...payload,
    ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
  };
  if (!idempotencyKey) return api.post<{ data?: unknown }>(`${API_V2}/polls`, body);
  return api.post<{ data?: unknown }>(`${API_V2}/polls`, body, { headers: { 'Idempotency-Key': idempotencyKey } });
}

export function rankPoll(pollId: number, optionIds: number[]): Promise<RankedPollResponse> {
  return api.post<RankedPollResponse>(`${API_V2}/polls/${pollId}/rank`, {
    rankings: optionIds.map((optionId, index) => ({ option_id: optionId, rank: index + 1 })),
  });
}

export function getRankedPollResults(pollId: number): Promise<RankedPollResultsResponse> {
  return api.get<RankedPollResultsResponse>(`${API_V2}/polls/${pollId}/ranked-results`);
}

export function listPolls(cursor: string | null, query: PollListQuery = {}): Promise<PollListResponse> {
  return api.get<PollListResponse>(`${API_V2}/polls`, {
    per_page: '20',
    ...(query.mine ? { mine: '1' } : { status: query.status ?? 'open' }),
    ...(query.category ? { category: query.category } : {}),
    ...(cursor ? { cursor } : {}),
  });
}

export function getPollCategories(): Promise<{ data: string[] }> {
  return api.get<{ data: string[] }>(`${API_V2}/polls/categories`);
}

export function getPoll(pollId: number): Promise<{ data: Poll }> {
  return api.get<{ data: Poll }>(`${API_V2}/polls/${pollId}`);
}

export interface UpdatePollPayload {
  question?: string;
  description?: string | null;
  category?: string | null;
  options?: string[];
  /** Send only when it changed: a poll that has votes accepts a later day and nothing else. */
  expires_at?: string | null;
}

export function updatePoll(pollId: number, payload: UpdatePollPayload): Promise<{ data: Poll }> {
  return api.put<{ data: Poll }>(`${API_V2}/polls/${pollId}`, payload);
}

/** Stop the voting now. A closed poll cannot be opened again. */
export function closePoll(pollId: number): Promise<{ data: Poll }> {
  return api.post<{ data: Poll }>(`${API_V2}/polls/${pollId}/close`);
}

export function deletePoll(pollId: number): Promise<unknown> {
  return api.delete<unknown>(`${API_V2}/polls/${pollId}`);
}
