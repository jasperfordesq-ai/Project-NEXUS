// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { TransactionItem, TransactionOtherUser, TransactionRelated } from '@/lib/api/wallet';
import { dateLocale } from '@/lib/utils/dateLocale';
import { parseDecimalInput } from '@/lib/utils/decimal';

export type Translate = (key: string, options?: Record<string, unknown>) => string;

/** Every kind the server writes on a transaction. Each has its own name in `wallet:kind.*`. */
export const TRANSACTION_KINDS = [
  'transfer', 'exchange', 'exchange_reversal', 'group_exchange', 'donation', 'community_fund',
  'starting_balance', 'opening_balance', 'admin_grant', 'volunteer', 'job_completion',
  'event_attendance_reward', 'event_attendance_reversal', 'federation', 'komunitin_external',
  'marketplace_purchase', 'marketplace_refund', 'community_delivery', 'other',
] as const;

/** Never the raw code: a kind this app has not heard of is simply "Other". */
export function kindLabel(type: string | null | undefined, t: Translate): string {
  const known = (TRANSACTION_KINDS as readonly string[]).includes(type ?? '');
  return t(`kind.${known ? type : 'other'}`);
}

const STATUSES = new Set(['completed', 'pending', 'cancelled', 'disputed', 'failed']);

export function statusLabel(status: string, t: Translate): string {
  return STATUSES.has(status) ? t(`status.${status}`) : t('status.other');
}

/** How the server labels an exchange when it sends no `subject`: its own wording, in English only. */
const EXCHANGE_PREFIX = /^\s*(?:Exchange #(\d+) for listing|\[Exchange Reversal\] #(\d+))\s*:\s*/i;

type Described = Pick<TransactionItem, 'description' | 'transaction_type'> & { subject?: string | null };

/** What the credits were for, in words a member would use. */
export function transactionTitle(tx: Described, t: Translate): string {
  const subject = tx.subject?.trim();
  if (subject) return subject;
  const description = (tx.description ?? '').replace(EXCHANGE_PREFIX, '').trim();
  if (description) return description;
  // A transfer needs no note, so its kind ("Credits sent") would only repeat the amount.
  return !tx.transaction_type || ['transfer', 'other'].includes(tx.transaction_type)
    ? t('transactionFallback')
    : kindLabel(tx.transaction_type, t);
}

/** The exchange these credits paid for, read from the server's label when it sends nothing better. */
export function relatedExchange(
  tx: Pick<TransactionItem, 'description' | 'transaction_type'> & { related?: TransactionRelated | null },
): { type: 'exchange' | 'group_exchange'; id: number } | null {
  if (tx.related !== undefined) {
    const related = tx.related;
    if (!related || !Number.isSafeInteger(related.id) || related.id <= 0) return null;
    return related.type === 'exchange' || related.type === 'group_exchange' ? { type: related.type, id: related.id } : null;
  }
  if (!['exchange', 'exchange_reversal'].includes(tx.transaction_type)) return null;
  const match = EXCHANGE_PREFIX.exec(tx.description ?? '');
  const id = Number(match?.[1] ?? match?.[2]);
  return Number.isSafeInteger(id) && id > 0 ? { type: 'exchange', id } : null;
}

export function photoOf(party: { avatar?: string | null; avatar_url?: string | null } | null | undefined): string | null {
  return party?.avatar ?? party?.avatar_url ?? null;
}

type WithParty = {
  other_user?: TransactionOtherUser | null;
  other_party?: { name?: string | null } | null;
  federation?: { partner_name?: string | null } | null;
};

/** Who the credits came from or went to, with their community when it is another one. */
export function counterpartyName(tx: WithParty, t: Translate): string {
  const name = tx.other_user?.name?.trim() || tx.other_party?.name?.trim() || t('system');
  const partner = tx.federation?.partner_name?.trim();
  return partner && !name.includes(partner) ? `${name} (${partner})` : name;
}

/** The member whose profile and messages can be opened from this transaction, if any. */
export function openableMemberId(tx: WithParty & { source?: string; transaction_type: string }): number | null {
  const id = Number(tx.other_user?.id);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  if (typeof tx.other_user?.profile_available === 'boolean') return tx.other_user.profile_available ? id : null;
  // An older server does not say. Someone in another community cannot be opened from here.
  return tx.federation || tx.source === 'federation' || tx.transaction_type === 'federation' ? null : id;
}

export function formatDay(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' });
}

export function signedAmount(tx: Pick<TransactionItem, 'type' | 'amount'>, t: Translate): string {
  return t('signedHours', { sign: tx.type === 'credit' ? '+' : '-', count: Math.abs(tx.amount) });
}

/** One sentence for a screen reader: how much, which way, who, what for, when, and any status. */
export function transactionLabel(tx: TransactionItem, t: Translate): string {
  const hours = t('hoursAmount', { count: Math.abs(tx.amount) });
  const name = counterpartyName(tx, t);
  return [
    tx.type === 'credit' ? t('row.received', { hours, name }) : t('row.sent', { hours, name }),
    transactionTitle(tx, t),
    formatDay(tx.created_at),
    tx.status === 'completed' ? '' : statusLabel(tx.status, t),
  ].filter(Boolean).join('. ');
}

export type AmountProblem = 'validationAmount' | 'validationDecimals' | 'validationInsufficient' | 'validationLimit';

/** The same rules the server applies, so a member hears them before confirming. */
export function checkAmount(text: string, limits: { balance: number | null; max: number | null }): { amount: number; problem: AmountProblem | null } {
  const amount = parseDecimalInput(text) ?? Number.NaN;
  if (!Number.isFinite(amount) || amount <= 0) return { amount, problem: 'validationAmount' };
  if (Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) return { amount, problem: 'validationDecimals' };
  if (limits.balance !== null && amount > limits.balance) return { amount, problem: 'validationInsufficient' };
  if (limits.max !== null && amount > limits.max) return { amount, problem: 'validationLimit' };
  return { amount, problem: null };
}
