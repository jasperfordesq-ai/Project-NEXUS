// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { JobType } from '@/lib/api/jobs';
import type { JobConfig, TenantConfig } from '@/lib/api/tenant';
import { useTenant } from '@/lib/hooks/useTenant';

type JobSwitch = Exclude<keyof JobConfig, 'jobs.default_currency' | 'jobs.default_deadline_days'>;

/** The community's switch, or the server's own default when it did not say. */
const SWITCHES = {
  savedTab: ['jobs.tab_saved', true],
  myJobsTab: ['jobs.tab_my_postings', true],
  alerts: ['jobs.page_alerts', true],
  applicantsPage: ['jobs.page_kanban', true],
  figuresPage: ['jobs.page_analytics', true],
  paid: ['jobs.allow_paid', true],
  volunteer: ['jobs.allow_volunteer', true],
  timebank: ['jobs.allow_timebank', true],
  payRequired: ['jobs.require_salary', false],
  coverMessageRequired: ['jobs.require_cover_message', false],
  cvUpload: ['jobs.enable_cv_upload', true],
  savedProfiles: ['jobs.enable_saved_profiles', true],
  interviews: ['jobs.enable_interview_scheduling', true],
  offers: ['jobs.enable_offers', true],
  blindHiring: ['jobs.enable_blind_hiring', false],
  needsApproval: ['jobs.moderation_enabled', false],
  companyDetails: ['jobs.enable_employer_branding', true],
} as const satisfies Record<string, readonly [JobSwitch, boolean]>;

export type JobSettings = Record<keyof typeof SWITCHES, boolean>;

export function jobSettings(tenant: Pick<TenantConfig, 'job_config'> | null | undefined): JobSettings {
  return Object.fromEntries(Object.entries(SWITCHES).map(([name, [key, standard]]) => [
    name, tenant?.job_config?.[key] ?? standard,
  ])) as JobSettings;
}

export function useJobSettings(): JobSettings {
  return jobSettings(useTenant().tenant);
}

/** Days until a job closes when its closing date is left empty; 0 when it then stays open. */
export function defaultClosingDays(tenant: Pick<TenantConfig, 'job_config'> | null | undefined): number {
  return tenant?.job_config?.['jobs.default_deadline_days'] ?? 30;
}

/** The kinds of job this community posts. */
export function jobTypesOffered(settings: Pick<JobSettings, JobType>): JobType[] {
  return (['paid', 'volunteer', 'timebank'] as const).filter((type) => settings[type]);
}
