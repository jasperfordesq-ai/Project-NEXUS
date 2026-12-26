// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { TransactionItem } from '@/lib/api/wallet';
import {
  checkAmount, counterpartyName, kindLabel, openableMemberId, photoOf, relatedExchange, statusLabel, TRANSACTION_KINDS, transactionTitle,
} from './presentation';

const english = require('@/locales/en/wallet.json') as { kind: Record<string, string> };
const t = (key: string) => key;
const row = (over: Partial<TransactionItem>): TransactionItem => ({
  id: 1, type: 'credit', amount: 1, status: 'completed', transaction_type: 'transfer', category_id: null,
  created_at: '2026-09-01T10:00:00Z', description: null, ...over,
} as TransactionItem);

describe('what a transaction was for', () => {
  it.each([
    [{ subject: 'Tutoring', description: 'Exchange #4 for listing: Tutoring' }, 'Tutoring'],
    [{ description: 'Exchange #4 for listing: Tutoring' }, 'Tutoring'],
    [{ description: '[Exchange Reversal] #4: Cancelled by agreement' }, 'Cancelled by agreement'],
    [{ description: 'Exchange #4 for listing: ', transaction_type: 'exchange' }, 'kind.exchange'],
    [{ description: 'Help with exchange #4' }, 'Help with exchange #4'],
    [{ description: '  ' }, 'transactionFallback'],
    [{ description: null, transaction_type: 'donation' }, 'kind.donation'],
  ])('%j reads as "%s"', (over, title) => {
    expect(transactionTitle(row(over), t)).toBe(title);
  });
});

describe('the exchange behind a transaction', () => {
  it('uses the server’s answer when it gives one, including that there is none', () => {
    expect(relatedExchange(row({ related: { type: 'group_exchange', id: 9 } }))).toEqual({ type: 'group_exchange', id: 9 });
    expect(relatedExchange(row({ related: null, transaction_type: 'exchange', description: 'Exchange #4 for listing: X' }))).toBeNull();
    expect(relatedExchange(row({ related: { type: 'something_new', id: 9 } }))).toBeNull();
  });

  it('reads the number from an older server’s label, but only on a real exchange', () => {
    expect(relatedExchange(row({ transaction_type: 'exchange', description: 'Exchange #4 for listing: X' }))).toEqual({ type: 'exchange', id: 4 });
    expect(relatedExchange(row({ transaction_type: 'exchange_reversal', description: '[Exchange Reversal] #5: why' }))).toEqual({ type: 'exchange', id: 5 });
    // A member can type anything in a transfer's note.
    expect(relatedExchange(row({ transaction_type: 'transfer', description: 'Exchange #4 for listing: X' }))).toBeNull();
  });
});

describe('the other person', () => {
  const person = (over: object) => ({ other_user: { id: 5, name: 'Bob', ...over } });

  it('takes the photo from either field', () => {
    expect(photoOf({ avatar: '/a.jpg', avatar_url: null })).toBe('/a.jpg');
    expect(photoOf({ avatar_url: '/b.jpg' })).toBe('/b.jpg');
    expect(photoOf(null)).toBeNull();
  });

  it('opens a profile only when there is one to open', () => {
    expect(openableMemberId(row(person({ profile_available: true })))).toBe(5);
    expect(openableMemberId(row(person({ profile_available: false })))).toBeNull();
    expect(openableMemberId(row(person({})))).toBe(5);
    expect(openableMemberId(row(person({ id: 0 })))).toBeNull();
    expect(openableMemberId(row({ ...person({}), source: 'federation' } as never))).toBeNull();
  });

  it('adds the partner community once', () => {
    const federation = { partner_name: 'TimeOverflow' } as never;
    expect(counterpartyName(row({ ...person({ name: 'Maria' }), federation }), t)).toBe('Maria (TimeOverflow)');
    expect(counterpartyName(row({ ...person({ name: 'Maria (TimeOverflow)' }), federation }), t)).toBe('Maria (TimeOverflow)');
    expect(counterpartyName(row({}), t)).toBe('system');
  });
});

describe('codes', () => {
  it('has a name for every kind the server writes, and never shows a raw code', () => {
    for (const kind of TRANSACTION_KINDS) expect(english.kind[kind]).toBeTruthy();
    expect(kindLabel('admin_grant', t)).toBe('kind.admin_grant');
    expect(kindLabel('something_new', t)).toBe('kind.other');
    expect(statusLabel('something_new', t)).toBe('status.other');
  });
});

describe('the amount', () => {
  it.each([
    ['2', null], ['0.25', null], ['1.1', null], ['8.29', null],
    ['', 'validationAmount'], ['0', 'validationAmount'], ['-1', 'validationAmount'], ['abc', 'validationAmount'],
    ['0.125', 'validationDecimals'], ['11', 'validationInsufficient'], ['9', 'validationLimit'],
  ])('"%s" is judged %s', (text, problem) => {
    expect(checkAmount(text, { balance: 10, max: 8.5 }).problem).toBe(problem);
  });

  it('leaves the balance and the limit to the server when they are not known', () => {
    expect(checkAmount('5000', { balance: null, max: null })).toEqual({ amount: 5000, problem: null });
  });
});
