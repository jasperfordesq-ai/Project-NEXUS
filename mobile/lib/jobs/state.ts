// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { JobVacancy } from '@/lib/api/jobs';
import { jobHasClosed } from '@/lib/jobs/dates';

type Translate = (key: string, options?: Record<string, unknown>) => string;

export type JobState = 'live' | 'draft' | 'waiting' | 'refused' | 'closed' | 'filled' | 'expired';
export type JobTone = 'success' | 'warning' | 'danger' | 'accent' | 'default';
export type MyApplication = 'none' | 'active' | 'accepted' | 'rejected' | 'withdrawn';

type Standing = Partial<Pick<JobVacancy, 'moderation_status' | 'status' | 'deadline' | 'applications_close_at'>>;

/** Where a job stands. A job waiting for approval is stored as a draft, so approval comes first. */
export function jobState(job: Standing, now = new Date()): JobState {
  if (job.moderation_status === 'rejected') return 'refused';
  if (job.moderation_status === 'pending_review' || job.moderation_status === 'flagged') return 'waiting';
  if (job.status === 'draft' || job.status === 'closed' || job.status === 'filled') return job.status;
  return jobHasClosed(job, now) ? 'expired' : 'live';
}

export function jobStateLabel(state: JobState, t: Translate): string {
  return t(`jobs:state.${state}`);
}

export const JOB_STATE_TONE: Record<JobState, JobTone> = {
  live: 'success',
  draft: 'default',
  waiting: 'warning',
  refused: 'danger',
  closed: 'default',
  filled: 'accent',
  expired: 'warning',
};

/** What its owner can do with a job as it stands. Editing and deleting are always possible. */
export function jobOwnerActions(job: Standing, now = new Date()): Record<'publish' | 'close' | 'fill' | 'reopen' | 'renew', boolean> {
  const state = jobState(job, now);
  const isOver = jobHasClosed(job, now);
  return {
    publish: state === 'draft',
    close: state === 'live' || state === 'expired' || (state === 'waiting' && job.status !== 'closed'),
    fill: state === 'live' || state === 'expired' || state === 'closed',
    // Reopened after its closing date a job would still take nobody: renewing gives it a new one.
    reopen: (state === 'closed' || state === 'filled') && !isOver,
    renew: state === 'expired' || (state === 'closed' && isOver) || (state === 'live' && Boolean(job.deadline)),
  };
}

/** Still being considered, so it can be withdrawn. */
export function isActiveApplication(status: string | null | undefined): boolean {
  return Boolean(status) && !['accepted', 'rejected', 'withdrawn'].includes(status as string);
}

/** The member's own application to a job. 🔴 `has_applied` stays true after a withdrawal. */
export function myApplication(job: Partial<Pick<JobVacancy, 'has_applied' | 'application_status'>>): MyApplication {
  const status = job.application_status;
  if (status === 'accepted' || status === 'rejected' || status === 'withdrawn') return status;
  return status || job.has_applied ? 'active' : 'none';
}

const STATUS_TONE: Record<string, JobTone> = {
  // Applications.
  applied: 'default', pending: 'warning', screening: 'accent', reviewed: 'accent', shortlisted: 'accent',
  interview: 'accent', offer: 'accent', accepted: 'success', rejected: 'danger', withdrawn: 'default',
  // Interviews and offers.
  proposed: 'warning', declined: 'danger', cancelled: 'default', completed: 'default', expired: 'default',
};

/** For an application, an interview or an offer. A status this app does not know is neutral. */
export function statusTone(status: string | null | undefined): JobTone {
  return STATUS_TONE[status ?? ''] ?? 'default';
}

const APPLICATION_STATUSES: readonly string[] = [
  'applied', 'pending', 'screening', 'reviewed', 'shortlisted', 'interview', 'offer', 'accepted', 'rejected', 'withdrawn',
];

export function applicationStatusLabel(status: string | null | undefined, t: Translate): string {
  return t(`jobs:applications.status.${APPLICATION_STATUSES.includes(status ?? '') ? status : 'unknown'}`);
}
