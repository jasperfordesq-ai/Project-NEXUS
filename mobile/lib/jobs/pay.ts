// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { JobOffer, JobPayType, JobVacancy } from '@/lib/api/jobs';
import { dateLocale } from '@/lib/utils/dateLocale';
import { formatDecimal } from '@/lib/utils/decimal';
import { formatMarketplaceCurrency } from '@/lib/utils/marketplaceCurrency';

type Translate = (key: string, options?: Record<string, unknown>) => string;

const PAY_TYPES: readonly JobPayType[] = ['hourly', 'monthly', 'annual'];

/** An amount worth showing, or null. The server sends offers' amounts as text ("30000.00"). */
function amountOf(value: number | string | null | undefined): number | null {
  const amount = Number(value ?? 0);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

/** Never rounded: "£12.50", and "£30,000" without its empty pence. */
function money(amount: number, currency: string | null | undefined): string {
  const code = currency?.trim().toUpperCase();
  if (code && Number.isInteger(amount)) {
    try {
      return new Intl.NumberFormat(dateLocale(), {
        style: 'currency', currency: code, minimumFractionDigits: 0, maximumFractionDigits: 0,
      }).format(amount);
    } catch { /* Not a currency this phone knows: written out below. */ }
  }
  return formatMarketplaceCurrency(amount, code);
}

function perPeriod(pay: string, type: string | null | undefined, t: Translate): string {
  return PAY_TYPES.includes(type as JobPayType) ? t(`jobs:pay.${type}`, { pay }) : pay;
}

/** "1 time credit", "2.5 time credits". Null when none are given. */
export function timeCreditsLabel(credits: number | string | null | undefined, t: Translate): string | null {
  const count = amountOf(credits);
  // `count` stays a number for the plural rules; `replace` is what is written.
  return count === null ? null : t('jobs:detail.timeCredits', { count, replace: { count: formatDecimal(count, 2) } });
}

/**
 * What a job pays, in words, for every screen that says it: "£12.50 to £15 an hour, negotiable",
 * "3 time credits". Null for a voluntary job and for pay that was not stated.
 */
export function jobPayLabel(
  job: Partial<Pick<JobVacancy, 'type' | 'salary_min' | 'salary_max' | 'salary_type' | 'salary_currency' | 'salary_negotiable' | 'time_credits'>>,
  t: Translate,
  communityCurrency?: string | null,
): string | null {
  if (job.type === 'timebank') return timeCreditsLabel(job.time_credits, t);
  if (job.type === 'volunteer') return null;

  const min = amountOf(job.salary_min);
  const max = amountOf(job.salary_max);
  const show = (amount: number) => money(amount, job.salary_currency?.trim() || communityCurrency);
  const pay = min !== null && max !== null
    ? (min === max ? show(min) : t('jobs:pay.range', { from: show(min), to: show(max) }))
    : min !== null ? t('jobs:pay.from', { amount: show(min) })
      : max !== null ? t('jobs:pay.upTo', { amount: show(max) }) : null;

  if (pay === null) return job.salary_negotiable ? t('jobs:pay.onlyNegotiable') : null;
  const label = perPeriod(pay, job.salary_type, t);
  return job.salary_negotiable ? t('jobs:pay.negotiable', { pay: label }) : label;
}

/** What an offer pays: "£30,000 a year". Null when it names no amount. */
export function offerPayLabel(
  offer: Pick<JobOffer, 'salary_offered' | 'salary_type' | 'salary_currency'>,
  t: Translate,
  communityCurrency?: string | null,
): string | null {
  const amount = amountOf(offer.salary_offered);
  return amount === null ? null : perPeriod(money(amount, offer.salary_currency?.trim() || communityCurrency), offer.salary_type, t);
}
