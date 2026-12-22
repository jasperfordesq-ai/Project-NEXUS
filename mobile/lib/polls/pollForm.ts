// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** The words, options and end date of a poll being written or changed, with their checks. */

import { formatLocalDateInput } from '@/lib/utils/dateTimeInput';

/** The server's limits, repeated so a form stops before the request does. */
export const POLL_LIMITS = {
  question: 255,
  option: 255,
  category: 100,
  description: 5000,
  minOptions: 2,
  maxOptions: 10,
  /** Days ahead a new poll is set to end. The member can change or clear it. */
  defaultRunDays: 14,
} as const;

export interface PollFormValues {
  question: string;
  description: string;
  category: string;
  options: string[];
  /** `YYYY-MM-DD`, or null for no end date. */
  endDate: string | null;
}

/** Translation key (`home` namespace) of the first thing wrong with the form, or null. */
export type PollFormProblem = { key: string } | null;

export function dayFromToday(days: number, now: Date = new Date()): string {
  return shiftDay(formatLocalDateInput(now.toISOString()), days);
}

export function shiftDay(day: string, days: number): string {
  const date = dayToDate(day);
  date.setDate(date.getDate() + days);
  return dateToDay(date);
}

/** Noon, so a daylight-saving change can never move the day. */
export function dayToDate(day: string): Date {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date, 12);
}

export function dateToDay(date: Date): string {
  return formatLocalDateInput(date.toISOString());
}

export function defaultPollEndDate(): string {
  return dayFromToday(POLL_LIMITS.defaultRunDays);
}

export function lastPollEndDate(): string {
  const date = dayToDate(dayFromToday(0));
  date.setFullYear(date.getFullYear() + 1);
  return dateToDay(date);
}

export function emptyPollForm(): PollFormValues {
  return { question: '', description: '', category: '', options: ['', ''], endDate: defaultPollEndDate() };
}

export function filledOptions(options: string[]): string[] {
  return options.map((option) => option.trim()).filter(Boolean);
}

export function wordsProblem(values: PollFormValues): PollFormProblem {
  if (!values.question.trim()) return { key: 'pollsScreen.createQuestionRequired' };
  const options = filledOptions(values.options);
  if (options.length < POLL_LIMITS.minOptions) return { key: 'pollsScreen.createOptionsRequired' };
  if (new Set(options.map((option) => option.toLocaleLowerCase())).size < options.length) {
    return { key: 'pollsScreen.duplicateOptions' };
  }
  return null;
}

export function endDateProblem(endDate: string | null): PollFormProblem {
  if (!endDate) return null;
  // Days compare correctly as text.
  if (endDate < dayFromToday(0)) return { key: 'pollsScreen.endDatePast' };
  if (endDate > lastPollEndDate()) return { key: 'pollsScreen.endDateTooFar' };
  return null;
}
