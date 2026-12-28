// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** What a goal's numbers and dates mean on screen, the same in the list and on its own page. */

import type { Goal } from '@/lib/api/goals';
import { dayFromToday } from '@/lib/polls/pollForm';
import { formatDecimal } from '@/lib/utils/decimal';

type Translate = (key: string, options?: Record<string, unknown>) => string;

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function goalTarget(goal: Goal): number {
  return toNumber(goal.target_value) ?? toNumber(goal.target_hours) ?? 0;
}

export function goalProgress(goal: Goal): number {
  return toNumber(goal.current_value) ?? toNumber(goal.progress_hours) ?? 0;
}

export function goalPercent(goal: Goal): number {
  const target = goalTarget(goal);
  const percent = toNumber(goal.progress_percentage) ?? (target > 0 ? (goalProgress(goal) / target) * 100 : 0);
  // Never "100%" for a goal that is nearly there.
  return Math.max(0, Math.min(100, percent < 100 ? Math.floor(percent) : 100));
}

/** A target of 100 is the server's for "no target given": the percentage already says it all. */
export function countsInPercent(goal: Goal): boolean {
  return goalTarget(goal) === 100 || goalTarget(goal) <= 0;
}

export function amount(value: number): string {
  return formatDecimal(value, 2);
}

export function progressText(goal: Goal, t: Translate): string {
  const percent = t('percent', { percent: goalPercent(goal) });
  if (countsInPercent(goal)) return percent;
  return `${t('progress', { current: amount(goalProgress(goal)), target: amount(goalTarget(goal)) })} · ${percent}`;
}

/** `achieved` is an older word for the same thing, still found in the database. */
export function goalStatus(goal: Goal): 'active' | 'completed' | 'abandoned' {
  const status: string = goal.status;
  if (status === 'completed' || status === 'achieved') return 'completed';
  return status === 'abandoned' ? 'abandoned' : 'active';
}

/** The day it is due, `YYYY-MM-DD`. A day, not a moment: read as a moment it can show as the day before. */
export function goalDueDay(goal: Goal): string {
  return (goal.deadline ?? goal.due_date ?? '').slice(0, 10);
}

export function isOverdue(goal: Goal): boolean {
  const day = goalDueDay(goal);
  return goalStatus(goal) === 'active' && day !== '' && day < dayFromToday(0);
}
