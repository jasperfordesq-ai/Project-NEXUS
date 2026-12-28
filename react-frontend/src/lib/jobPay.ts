// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { formatMarketplaceCurrency } from '@/lib/marketplaceNumbers';

type Translate = (key: string, options?: Record<string, unknown>) => string;
type Amount = number | string | null | undefined;

export interface JobPay {
  salary_min?: Amount;
  salary_max?: Amount;
  salary_type?: string | null;
  salary_currency?: string | null;
}

const PAY_TYPES = ['hourly', 'monthly', 'annual'];

/** An amount worth showing, or null. The server can send an amount as text ("12.50"). */
function amountOf(value: Amount): number | null {
  const amount = Number(value ?? 0);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

/** Never rounded: "£12.50", and "£30,000" without its empty pence. */
function money(amount: number, currency: string | null | undefined): string {
  return formatMarketplaceCurrency(
    amount,
    currency ?? '',
    Number.isInteger(amount) ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : undefined,
  );
}

function perPeriod(pay: string, type: string | null | undefined, t: Translate): string {
  return type && PAY_TYPES.includes(type) ? `${pay} ${t(`salary.${type}`)}` : pay;
}

/** What a job pays: "€12.50 – €14 per hour". Null when no amount is given. `t` reads the jobs namespace. */
export function jobPayLabel(job: JobPay, t: Translate): string | null {
  const min = amountOf(job.salary_min);
  const max = amountOf(job.salary_max);
  const show = (amount: number) => money(amount, job.salary_currency);

  let pay: string;
  if (min !== null && max !== null) {
    pay = min === max ? show(min) : t('salary_display', { min: show(min), max: show(max) });
  } else if (min !== null) {
    pay = t('salary.min_only', { min: show(min) });
  } else if (max !== null) {
    pay = t('salary.max_only', { max: show(max) });
  } else {
    return null;
  }
  return perPeriod(pay, job.salary_type, t);
}

/** What an offer pays: "€30,000 per year". Null when it names no amount. */
export function offerPayLabel(
  offer: { salary_offered?: Amount; salary_type?: string | null; salary_currency?: string | null },
  t: Translate,
): string | null {
  const amount = amountOf(offer.salary_offered);
  return amount === null ? null : perPeriod(money(amount, offer.salary_currency), offer.salary_type, t);
}
