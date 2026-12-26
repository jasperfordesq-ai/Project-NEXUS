// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { api } from '@/lib/api/client';
import { API_V2 } from '@/lib/constants';

// ─── Types ───────────────────────────────────────────────────────────────────

/**
 * The person at the other end of a transaction.
 *
 * 🔴 Every wallet route sends the picture as `avatar`. The list was typed (and read) as
 * `avatar_url`, which the server has never sent here, so no photo was ever shown.
 */
export interface TransactionOtherUser {
  id: number | string;
  name: string;
  avatar?: string | null;
  avatar_url?: string | null;
  /** Whether this member's profile can be opened. Absent on an older server. */
  profile_available?: boolean;
}

/** What a transaction was for, when it paid for an exchange. */
export interface TransactionRelated {
  type: 'exchange' | 'group_exchange' | string;
  id: number;
}

/**
 * A single wallet transaction as returned by GET /api/v2/wallet/transactions.
 *
 * - type 'credit'  → the current user *received* time credits
 * - type 'debit'   → the current user *sent* time credits
 */
export interface TransactionItem {
  id: number | string;
  source?: 'native' | 'federation' | string;
  type: 'credit' | 'debit';
  amount: number;
  description: string | null;
  /** A short plain title in the member's language. Absent on an older server. */
  subject?: string | null;
  related?: TransactionRelated | null;
  other_user?: TransactionOtherUser | null;
  other_party?: {
    id?: number | string;
    name?: string | null;
  } | null;
  created_at: string;
  status: string;
  transaction_type: string;
  category_id: number | null;
  federation?: {
    transaction_id?: number;
    partner_id?: number;
    partner_name?: string | null;
    external_sender_name?: string | null;
  } | null;
}

/**
 * A single transaction, from `GET /v2/wallet/transactions/{id}`.
 *
 * It carries both `sender` and `receiver` as well as the viewer-relative `other_user`.
 * `balance_after` is always null: the server does not record it. A negative id addresses a
 * `federation_transactions` row (see `WalletController::showTransaction`).
 */
export interface WalletTransactionDetail {
  id: number;
  type: 'credit' | 'debit';
  status: string;
  amount: number;
  description: string | null;
  subject?: string | null;
  related?: TransactionRelated | null;
  source?: string;
  transaction_type: string;
  sender?: TransactionOtherUser | null;
  receiver?: TransactionOtherUser | null;
  other_user?: TransactionOtherUser | null;
  balance_after?: number | null;
  created_at: string;
  federation?: {
    partner_id?: number;
    partner_name?: string | null;
  } | null;
}

export interface WalletTransactionsResponse {
  data: TransactionItem[];
  meta: {
    per_page: number;
    has_more: boolean;
    cursor?: string;
  };
}

export interface WalletBalance {
  balance: number;
  total_credits: number;
  total_debits: number;
  total_earned?: number;
  total_spent?: number;
  pending_in?: number;
  pending_out?: number;
  pending_incoming?: number;
  pending_outgoing?: number;
  currency: string;
}

export interface WalletBalanceResponse {
  data: WalletBalance;
}

export interface CommunityFundBalance {
  balance: number;
  total_deposited?: number;
  total_withdrawn?: number;
  total_donated?: number;
}

export interface CommunityFundResponse {
  data: CommunityFundBalance;
}

export interface WalletUserSearchResult {
  id: number | string;
  name: string;
  username?: string | null;
  email?: string | null;
  avatar?: string | null;
  avatar_url?: string | null;
  location?: string | null;
  balance?: number | null;
}

export interface WalletUserSearchResponse {
  data: {
    users: WalletUserSearchResult[];
  };
}

export interface WalletTransferPayload {
  recipient: number | string;
  amount: number;
  description: string;
  /**
   * One id per transfer the member CONFIRMED, reused verbatim on every retry of that
   * same transfer (audit 2026-09-06, F07).
   *
   * 🔴 Without it `WalletService::transfer` falls back to a 120-second fingerprint of
   * the request content. That window is both too short and too blunt: a retry after a
   * timeout that outlives it debits a second time, while two transfers a member really
   * did mean to send twice inside it collapse into one. With this key the server holds
   * the claim for 24 hours and replays the ORIGINAL transaction on a duplicate, so an
   * uncertain retry settles itself instead of risking a second debit.
   */
  idempotency_key?: string;
}

export interface WalletDonatePayload {
  recipient_type: 'community_fund' | 'user';
  recipient_id?: number | string;
  amount: number;
  message: string;
  /** Client-generated once per intended donation; the server replays a duplicate instead of debiting twice. */
  idempotency_key?: string;
}

export interface WalletMutationResponse {
  success?: boolean;
  message?: string;
  data?: TransactionItem | Record<string, unknown> | null;
}

// ─── API Functions ────────────────────────────────────────────────────────────

/**
 * GET /api/v2/wallet/balance
 * Returns the current user's time-credit balance with lifetime stats.
 */
export function getWalletBalance(): Promise<WalletBalanceResponse> {
  return api.get<WalletBalanceResponse>(`${API_V2}/wallet/balance`);
}

/** GET /api/v2/wallet/transactions/{id} — one transaction, for the detail screen. */
export function getWalletTransaction(id: number): Promise<{ data: WalletTransactionDetail }> {
  return api.get<{ data: WalletTransactionDetail }>(`${API_V2}/wallet/transactions/${id}`);
}

export type WalletTransactionType = 'all' | 'sent' | 'received' | 'pending';

/**
 * GET /api/v2/wallet/transactions
 * Returns cursor-paginated transaction history for the current user.
 *
 * @param cursor  Opaque cursor string from the previous page's meta
 * @param perPage Number of items per page (default 20, max 100)
 * @param type    'pending' is the only one that returns pending rows
 */
export function getWalletTransactions(
  cursor?: string,
  perPage = 20,
  type: WalletTransactionType = 'all',
): Promise<WalletTransactionsResponse> {
  const params: Record<string, string> = {
    per_page: String(perPage),
    type,
  };
  if (cursor) {
    params.cursor = cursor;
  }
  return api.get<WalletTransactionsResponse>(`${API_V2}/wallet/transactions`, params);
}

/**
 * GET /api/v2/wallet/config
 * The most one member may send another at once. The same limit the server enforces.
 */
export function getWalletConfig(): Promise<{ data: { max_transfer?: number | null } }> {
  return api.get(`${API_V2}/wallet/config`);
}

/**
 * Where the CSV statement is downloaded from. Dates are `YYYY-MM-DD`; both are optional. Without
 * `locale` the server writes it in the language saved on the account, not the one the app shows.
 */
export function walletStatementPath(range: { start?: string | null; end?: string | null; locale?: string }): string {
  const query = [
    range.start ? `start_date=${encodeURIComponent(range.start)}` : null,
    range.end ? `end_date=${encodeURIComponent(range.end)}` : null,
    range.locale ? `locale=${encodeURIComponent(range.locale)}` : null,
  ].filter(Boolean).join('&');
  return `${API_V2}/wallet/statement${query ? `?${query}` : ''}`;
}

/**
 * GET /api/v2/wallet/community-fund
 * Returns tenant-level community fund balance and totals.
 */
export function getCommunityFundBalance(): Promise<CommunityFundResponse> {
  return api.get<CommunityFundResponse>(`${API_V2}/wallet/community-fund`);
}

/**
 * GET /api/v2/wallet/user-search
 * Searches members who can receive time credits.
 */
export function searchWalletUsers(query: string, limit = 10): Promise<WalletUserSearchResponse> {
  return api.get<WalletUserSearchResponse>(`${API_V2}/wallet/user-search`, {
    q: query,
    limit: String(limit),
  });
}

/**
 * POST /api/v2/wallet/transfer
 * Sends time credits to another member.
 */
export function transferWalletCredits(payload: WalletTransferPayload): Promise<WalletMutationResponse> {
  // Sent as a header as well as in the body: `WalletController::transfer` reads either,
  // and the header is what the rest of this app's idempotent endpoints use.
  const options = payload.idempotency_key
    ? { headers: { 'Idempotency-Key': payload.idempotency_key } }
    : undefined;
  return api.post<WalletMutationResponse>(`${API_V2}/wallet/transfer`, payload, options);
}

export type WalletOperationKind = 'transfer' | 'donation' | 'organisation-deposit' | 'federation';

/** Read-only: an unknown result is not permission to create a replacement debit. */
export function getWalletOperationStatus(kind: WalletOperationKind, key: string, intent: unknown[]): Promise<{ data: { status: 'confirmed' | 'unknown' } }> {
  return api.post(`${API_V2}/wallet/operation-status`, { kind, idempotency_key: key, intent });
}

/**
 * POST /api/v2/wallet/donate
 * Donates time credits to the community fund or another member.
 */
export function donateWalletCredits(payload: WalletDonatePayload): Promise<WalletMutationResponse> {
  return api.post<WalletMutationResponse>(`${API_V2}/wallet/donate`, payload);
}
