// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** Dates and money as the volunteering screens show them. */

import type { VolunteerOpportunity } from '@/lib/api/volunteering';
import { dateLocale } from '@/lib/utils/dateLocale';

/**
 * A calendar day the server stores without a time (`2027-01-04`, or that day at midnight UTC).
 *
 * Read as local noon: `new Date('2027-01-04T00:00:00Z')` is still 3 January in New York, so a
 * role was shown starting a day early in every country behind UTC.
 */
export function parseDay(value?: string | null): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? '');
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12);
  return Number.isNaN(date.getTime()) ? null : date;
}

function parseMoment(value?: string | null): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** The year only when it is not this one. */
function yearIfOther(date: Date): { year?: 'numeric' } {
  return date.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' };
}

/** "4 Jan", for a stored day. */
export function formatDay(value?: string | null): string | null {
  const date = parseDay(value);
  return date
    ? new Intl.DateTimeFormat(dateLocale(), { day: 'numeric', month: 'short', ...yearIfOther(date) }).format(date)
    : null;
}

/** "4 Jan 2027", for a moment. */
export function formatDate(value?: string | null): string | null {
  const date = parseMoment(value);
  return date
    ? new Intl.DateTimeFormat(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' }).format(date)
    : null;
}

/** "Wed 30 Dec": a shift is planned around the day of the week. */
export function formatShiftDay(value?: string | null): string | null {
  const date = parseMoment(value);
  return date
    ? new Intl.DateTimeFormat(dateLocale(), { weekday: 'short', day: 'numeric', month: 'short', ...yearIfOther(date) }).format(date)
    : null;
}

export function formatTime(value?: string | null): string | null {
  const date = parseMoment(value);
  return date ? new Intl.DateTimeFormat(dateLocale(), { hour: '2-digit', minute: '2-digit' }).format(date) : null;
}

/** "Wed 30 Dec · 10:00–15:00", or as much of it as is known. */
export function formatShiftTime(shift?: { start_time?: string | null; end_time?: string | null } | null): string | null {
  const day = formatShiftDay(shift?.start_time);
  if (!day) return null;
  const start = formatTime(shift?.start_time);
  const end = formatTime(shift?.end_time);
  return start && end ? `${day} · ${start}–${end}` : day;
}

/** True once a shift has begun: the server refuses to cancel, swap or join it from then on. */
export function hasStarted(shift: { start_time?: string | null }, now = Date.now()): boolean {
  const start = parseMoment(shift.start_time);
  return start !== null && start.getTime() <= now;
}

/** True the day after the last day. The server keeps listing a role until somebody closes it. */
export function hasEnded(opportunity: Pick<VolunteerOpportunity, 'end_date'>, now = Date.now()): boolean {
  const end = parseDay(opportunity.end_date);
  if (!end) return false;
  end.setHours(23, 59, 59, 999);
  return end.getTime() < now;
}

export function formatMoney(value: number | string | null | undefined, currency?: string | null): string {
  const amount = Number(value ?? 0);
  const code = currency?.trim().toUpperCase() ?? '';
  try {
    return new Intl.NumberFormat(dateLocale(), {
      ...(code ? { style: 'currency' as const, currency: code } : {}),
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${code} ${amount.toFixed(2)}`.trim();
  }
}

/**
 * The sum of some money records, each in its OWN currency: "£12.35", or "£12.35 + €4.60".
 *
 * 🔴 The totals used to add every amount together and print the sum in whatever currency was
 * typed in the form underneath, so a £ claim was shown as €.
 */
export function formatMoneyTotal(
  records: readonly { amount: number | string; currency?: string | null }[],
  fallbackCurrency?: string | null,
): string {
  const totals = new Map<string, number>();
  for (const record of records) {
    const code = (record.currency || fallbackCurrency || '').trim().toUpperCase();
    totals.set(code, (totals.get(code) ?? 0) + Number(record.amount ?? 0));
  }
  if (totals.size === 0) return formatMoney(0, fallbackCurrency);
  return [...totals].map(([code, sum]) => formatMoney(sum, code)).join(' + ');
}
