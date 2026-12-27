// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import i18n from 'i18next';

import enCommon from '@/locales/en/common.json';
import { dateLocale } from '@/lib/utils/dateLocale';

/**
 * Formats a date value as a human-readable absolute date string.
 *
 * @param date - ISO 8601 string or Date object
 */
export function formatDate(date: string | Date): string {
  return new Date(date).toLocaleDateString(dateLocale(), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

type RelativeUnit = keyof typeof enCommon.relativeTime;

/**
 * The words come from our own translations, not `Intl.RelativeTimeFormat`: the JavaScript
 * engine on Android phones does not have it, so every language used to read "5m" and "2d ago"
 * there. Uses the i18next singleton for the reason given in `dateLocale`. English is the answer
 * only before the translations are ready.
 */
function relative(unit: RelativeUnit, n = 0): string {
  const key = `common:relativeTime.${unit}`;
  const translated = i18n.isInitialized ? i18n.t(key, { n, count: n }) : '';
  return translated && translated !== key && translated !== `relativeTime.${unit}`
    ? translated
    : enCommon.relativeTime[unit].replace('{{n}}', String(n));
}

/**
 * How long ago something happened, in the app's language: "5m ago", "vor 5 Min.". From a week
 * on it is a date, because "63d" tells nobody when that was.
 *
 * @param iso - ISO 8601 date string
 * @param short - If true, the compact form for a list row: "5m", or "3 Dec" from a week on
 */
export function formatRelativeTime(iso: string, short = false): string {
  const parsed = new Date(iso);
  const minutes = Math.floor((Date.now() - parsed.getTime()) / 60_000);
  if (!iso || Number.isNaN(minutes) || minutes < 1) return relative(short ? 'now' : 'justNow');

  if (minutes < 60) return relative(short ? 'minutesShort' : 'minutesAgo', minutes);

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return relative(short ? 'hoursShort' : 'hoursAgo', hours);

  const days = Math.floor(hours / 24);
  if (days < 7) return relative(short ? 'daysShort' : 'daysAgo', days);

  if (!short) return parsed.toLocaleDateString(dateLocale());
  const thisYear = parsed.getFullYear() === new Date().getFullYear();
  return parsed.toLocaleDateString(dateLocale(), {
    day: 'numeric',
    month: 'short',
    ...(thisYear ? {} : { year: 'numeric' }),
  });
}
