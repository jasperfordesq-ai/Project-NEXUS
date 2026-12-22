// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { formatDateTime, formatUnit } from '@/lib/helpers';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Time left in the reader's language ("3 days"), or null once the time has passed. */
export function formatTimeLeft(expiresAt: string, now: number = Date.now()): string | null {
  const left = new Date(expiresAt).getTime() - now;
  if (!Number.isFinite(left) || left <= 0) return null;
  if (left >= DAY) return formatUnit(Math.floor(left / DAY), 'day', { unitDisplay: 'long' });
  if (left >= HOUR) return formatUnit(Math.floor(left / HOUR), 'hour', { unitDisplay: 'long' });
  return formatUnit(Math.max(1, Math.floor(left / MINUTE)), 'minute', { unitDisplay: 'long' });
}

/** Closing or closed time, with the date, in the reader's language. */
export function formatPollMoment(value: string): string {
  return formatDateTime(value, { dateStyle: 'medium', timeStyle: 'short' });
}
