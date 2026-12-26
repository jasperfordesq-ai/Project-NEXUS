// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { api } from '@/lib/api/client';
import { API_V2 } from '@/lib/constants';

export type GroupExchangeStatus =
  | 'draft'
  | 'pending_participants'
  | 'pending_broker'
  | 'active'
  | 'pending_confirmation'
  | 'completed'
  | 'cancelled'
  | 'disputed';

export interface GroupExchange {
  id: number;
  title: string;
  description?: string | null;
  organizer_id: number;
  organizer_name?: string | null;
  organizer_avatar?: string | null;
  status: GroupExchangeStatus;
  /** The five kinds, in the order members see them. Older exchanges are `equal`, `weighted` or `custom`. */
  split_type: 'workshop' | 'team' | 'equal' | 'weighted' | 'custom';
  total_hours: number;
  participant_count?: number;
  /** How many of them have confirmed. Absent on an older server. */
  confirmed_count?: number;
  /** True when the exchange is waiting for the signed-in member. Absent on an older server. */
  needs_my_confirmation?: boolean;
  created_at: string;
  updated_at?: string;
  completed_at?: string | null;
}

export interface GroupExchangeParticipant {
  id: number;
  user_id: number;
  name: string;
  avatar_url: string | null;
  role: 'provider' | 'receiver' | string;
  hours: number;
  weight: number;
  confirmed: boolean;
  confirmed_at: string | null;
  notes: string | null;
}

/**
 * One participant's share of the exchange, as the server computes it.
 *
 * 🔴 This was typed as `Record<string, Record<string, number>>` — a from-member /
 * to-member matrix — and the server has never returned that. `calculateSplit()` returns a
 * flat list of `{user_id, role, hours}` for every split type (equal, weighted and custom).
 * Nothing checked, so the screen iterated the list's indices and then each object's KEYS,
 * and showed members lines like "From member #0" and "To member #role: provider hours".
 * Seen on a device on 2026-08-24 on a group exchange created through the app.
 *
 * There is no transfer matrix in the model at all: hours are allocated per participant
 * within their role, which is why the preview now reads as a list of shares.
 */
export interface GroupExchangeSplitShare {
  user_id: number;
  role: 'provider' | 'receiver' | string;
  hours: number;
}

export interface GroupExchangeDetail extends GroupExchange {
  terms_token?: string;
  tenant_id: number;
  listing_id: number | null;
  broker_id: number | null;
  /** What a coordinator decided. The organiser only; null for everyone else, absent on an older server. */
  coordinator_decision?: 'approved' | 'refused' | null;
  /** Why a coordinator refused it, for the organiser. Only a reason when `coordinator_decision` is `refused`. */
  broker_notes: string | null;
  participants: GroupExchangeParticipant[];
  calculated_split: GroupExchangeSplitShare[];
  /**
   * Hours that go to the community time fund (a workshop's leftover). The fund is NOT a line in
   * `calculated_split`; it is only this number. Absent on an older server, which means none.
   */
  community_fund_hours?: number;
  /** Someone taking part may still say no. Absent on an older server, which has no way to. */
  can_decline?: boolean;
  /** Who has declined, for the organiser only. Already a sentence in their language: show it as it is. */
  declined_notice?: string | null;
  /**
   * Somebody cannot pay yet, in the reader's language. A warning only: it must never stop anything.
   * The organiser hears about others only once everyone has been asked to confirm; do not work it
   * out here, or changing a draft's hours would give a person's balance away.
   */
  credit_warning?: string | null;
}

/**
 * 🔴 Typed from the server, not from the client's assumption. `GET /v2/group-exchanges`
 * answers `{ data: GroupExchange[], meta: { has_more } }`. This interface described
 * `{ data: { data, has_more } }`, which nothing has ever sent, and the list screen read
 * that shape faithfully — so it was always empty. See the note in
 * `app/(modals)/group-exchanges.tsx`.
 */
export interface GroupExchangeListResponse {
  data: GroupExchange[];
  meta?: {
    has_more?: boolean;
  };
}

export interface CreateGroupExchangePayload {
  title: string;
  description?: string | null;
  split_type: GroupExchange['split_type'];
  total_hours: number;
  participants?: {
    user_id: number;
    role: 'provider' | 'receiver';
    hours?: number;
    weight?: number;
  }[];
}

/** What the server says everyone will earn or pay, before anything is saved. */
export interface GroupExchangePreviewLine {
  user_id: number;
  /** May be null for someone who is not a member of this community: show "A member". */
  name: string | null;
  role: 'provider' | 'receiver' | string;
  hours: number;
  verb: 'earns' | 'pays' | string;
}

export interface GroupExchangePreviewProblem {
  code: 'EARNED_EXCEEDS_PAID' | 'HOURS_MISSING' | 'NO_GIVERS' | 'NO_RECEIVERS' | 'UNBALANCED' | string;
  /** Already translated by the server: show as it is. */
  message: string;
}

export interface GroupExchangePreview {
  lines: GroupExchangePreviewLine[];
  community_fund_hours: number;
  totals: { earned: number; paid: number; to_fund: number };
  /** A problem is still an HTTP 200; it means the exchange cannot go ahead as entered. */
  problem: GroupExchangePreviewProblem | null;
}

export interface PreviewGroupExchangePayload {
  split_type: GroupExchange['split_type'];
  total_hours: number;
  participants: {
    user_id: number;
    role: 'provider' | 'receiver';
    hours?: number;
    weight?: number;
  }[];
}

export function getGroupExchanges(params: { status?: string; limit?: number; offset?: number } = {}): Promise<GroupExchangeListResponse> {
  const query: Record<string, string> = {
    limit: String(params.limit ?? 20),
    offset: String(params.offset ?? 0),
  };
  if (params.status && params.status !== 'all') query.status = params.status;
  return api.get<GroupExchangeListResponse>(`${API_V2}/group-exchanges`, query);
}

export function getGroupExchange(id: number): Promise<{ data: GroupExchangeDetail }> {
  return api.get<{ data: GroupExchangeDetail }>(`${API_V2}/group-exchanges/${id}`);
}

export function createGroupExchange(payload: CreateGroupExchangePayload, idempotencyKey?: string): Promise<{ data: GroupExchangeDetail }> {
  return idempotencyKey
    ? api.post<{ data: GroupExchangeDetail }>(
        `${API_V2}/group-exchanges`,
        { ...payload, idempotency_key: idempotencyKey },
        { headers: { 'Idempotency-Key': idempotencyKey } },
      )
    : api.post<{ data: GroupExchangeDetail }>(`${API_V2}/group-exchanges`, payload);
}

export function confirmGroupExchange(id: number, termsToken?: string): Promise<{ data: GroupExchangeDetail }> {
  return api.post<{ data: GroupExchangeDetail }>(`${API_V2}/group-exchanges/${id}/confirm`, { terms_token: termsToken });
}

export function completeGroupExchange(id: number): Promise<{ data: { message: string; transaction_ids: number[] } }> {
  return api.post<{ data: { message: string; transaction_ids: number[] } }>(`${API_V2}/group-exchanges/${id}/complete`);
}

/** Takes the signed-in member out of it. Afterwards the server refuses to show them the exchange. */
export function declineGroupExchange(id: number): Promise<{ data: { declined: true } }> {
  return api.post<{ data: { declined: true } }>(`${API_V2}/group-exchanges/${id}/decline`);
}

export function cancelGroupExchange(id: number): Promise<{ data: { message: string } }> {
  return api.delete<{ data: { message: string } }>(`${API_V2}/group-exchanges/${id}`);
}

/** Writes nothing: the server works out what each person earns or pays, so no client does the arithmetic. */
export function previewGroupExchange(payload: PreviewGroupExchangePayload): Promise<{ data: GroupExchangePreview }> {
  return api.post<{ data: GroupExchangePreview }>(`${API_V2}/group-exchanges/preview`, payload);
}

/**
 * Organiser only, and only from a draft. The answer's status says what happened: everyone taking part
 * was asked to confirm, or it waits for a coordinator first (`pending_broker`).
 */
/** Refused if the people or hours changed since `termsToken` was read, for example because somebody declined. */
export function startGroupExchange(id: number, termsToken?: string): Promise<{ data: GroupExchangeDetail }> {
  return api.post<{ data: GroupExchangeDetail }>(`${API_V2}/group-exchanges/${id}/start`, { terms_token: termsToken });
}

export interface AddGroupExchangePersonPayload {
  user_id: number;
  role: 'provider' | 'receiver';
  /** Nothing can change these later, so a custom exchange must send the hours now. */
  hours?: number;
  weight?: number;
}

export function addGroupExchangePerson(id: number, payload: AddGroupExchangePersonPayload): Promise<{ data: GroupExchangeDetail }> {
  return api.post<{ data: GroupExchangeDetail }>(`${API_V2}/group-exchanges/${id}/participants`, payload);
}

/** Takes the person out altogether, whether they were giving time, receiving it or both. */
export function removeGroupExchangePerson(id: number, userId: number): Promise<{ data: GroupExchangeDetail }> {
  return api.delete<{ data: GroupExchangeDetail }>(`${API_V2}/group-exchanges/${id}/participants/${userId}`);
}
