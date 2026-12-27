// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { JobInterview, JobVacancy } from '@/lib/api/jobs';
import { parseServerInstant } from '@/lib/feed/feedCard';
import { dateLocale } from '@/lib/utils/dateLocale';

type Translate = (key: string, options?: Record<string, unknown>) => string;
type Closing = Partial<Pick<JobVacancy, 'deadline' | 'applications_close_at'>>;

const INTERVIEW_TYPES: readonly string[] = ['video', 'phone', 'in_person'];

/** The calendar day the server wrote, whatever time and zone follow it: "2027-01-15". */
function dayOf(value: string | null | undefined): string | null {
  return /^\d{4}-\d{2}-\d{2}/.exec(value?.trim() ?? '')?.[0] ?? null;
}

/**
 * A day without a time: "15 Jan 2027".
 *
 * 🔴 The server writes a day as midnight UTC. Read as a moment, it is the evening before for
 * everybody west of London, so the day itself is read, and shown, in UTC.
 */
export function jobDay(value: string | null | undefined): string | null {
  const date = new Date(`${dayOf(value)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date);
}

export function jobClosingDate(job: Closing): string | null {
  return jobDay(job.deadline);
}

/** A job stays open to the end of its closing day, by the server's clock. */
export function jobHasClosed(job: Closing, now = new Date()): boolean {
  const closesAt = parseServerInstant(job.applications_close_at);
  if (closesAt) return now >= closesAt;
  const day = dayOf(job.deadline);
  return day !== null && day < now.toISOString().slice(0, 10);
}

/** "Closes 15 Jan 2027", "Closes today", "Closed on 15 Jan 2027". Null when it has no closing date. */
export function jobClosingLabel(job: Closing, t: Translate, now = new Date()): string | null {
  const date = jobClosingDate(job);
  if (!date) return null;
  if (jobHasClosed(job, now)) return t('jobs:card.closedOn', { date });
  return dayOf(job.deadline) === now.toISOString().slice(0, 10) ? t('jobs:detail.closesToday') : t('jobs:card.deadline', { date });
}

/** "Thu 14 Jan 2027, 10:00" in the phone's own time zone. */
export function interviewWhen(interview: Pick<JobInterview, 'scheduled_at'>): string | null {
  const date = parseServerInstant(interview.scheduled_at);
  if (!date) return null;
  const day = date.toLocaleDateString(dateLocale(), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  return `${day}, ${date.toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' })}`;
}

/** When, how long and what kind. The joining details are the caller's to show: they can be long. */
export function interviewFacts(interview: Pick<JobInterview, 'scheduled_at' | 'duration_mins' | 'interview_type'>, t: Translate): string {
  const minutes = Number(interview.duration_mins);
  return [
    interviewWhen(interview),
    minutes > 0 ? t('jobs:owner.interviewMinutes', { count: minutes }) : null,
    INTERVIEW_TYPES.includes(interview.interview_type) ? t(`jobs:owner.interviewTypes.${interview.interview_type}`) : null,
  ].filter(Boolean).join(' · ');
}

/** It is over: an answer, or a place in the calendar, no longer helps. */
export function interviewHasPassed(interview: Pick<JobInterview, 'scheduled_at' | 'duration_mins'>, now = new Date()): boolean {
  const start = parseServerInstant(interview.scheduled_at);
  return start !== null && start.getTime() + (Number(interview.duration_mins) || 0) * 60_000 <= now.getTime();
}
