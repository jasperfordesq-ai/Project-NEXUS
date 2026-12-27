// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { formatDecimal } from '@/lib/utils/decimal';

/**
 * "1 hr", "1.5 hrs". The server sends hours as text ("1.00"), which i18next can neither
 * count nor tidy. Null when no time was given.
 */
export function listingHoursLabel(value: number | string | null | undefined, t: (key: string, options: Record<string, unknown>) => string): string | null {
  const hours = Number(value ?? 0);
  if (!Number.isFinite(hours) || hours <= 0) return null;
  // `count` stays a number for the plural rules; `replace` is what is written.
  return t('exchanges:detail.hours', { count: hours, replace: { count: formatDecimal(hours, 2) } });
}
