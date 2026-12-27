// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** What an employer fills in about a job, its checks, and what of it is sent. */

import type { CreateJobPayload, JobCommitment, JobPayType, JobType, JobVacancy, UpdateJobPayload } from '@/lib/api/jobs';
import type { JobSettings } from '@/lib/jobs/settings';
import { dayFromToday } from '@/lib/polls/pollForm';
import { parseDecimalInput } from '@/lib/utils/decimal';

export const COMMITMENTS: JobCommitment[] = ['flexible', 'part_time', 'full_time', 'one_off'];
export const PAY_TYPES: JobPayType[] = ['hourly', 'monthly', 'annual'];
export const COMPANY_SIZES = ['1-10', '11-50', '51-200', '201-500', '500+'] as const;

export interface JobForm {
  title: string;
  description: string;
  type: JobType;
  commitment: JobCommitment;
  payMin: string;
  payMax: string;
  currency: string;
  payType: JobPayType;
  negotiable: boolean;
  credits: string;
  location: string;
  isRemote: boolean;
  hours: string;
  contactEmail: string;
  contactPhone: string;
  /** `YYYY-MM-DD`, or empty. */
  closing: string;
  category: string;
  skills: string;
  blindHiring: boolean;
  tagline: string;
  videoUrl: string;
  companySize: string;
  benefits: string;
}

export type JobFormErrors = Partial<Record<keyof JobForm, string>>;

const text = (value: number | string | null | undefined) => (value === null || value === undefined ? '' : String(value));
const listOf = (value: string) => value.split(',').map((part) => part.trim()).filter(Boolean);
const orNull = (value: string) => value.trim() || null;

export const skillsOf = (form: Pick<JobForm, 'skills'>) => listOf(form.skills);

/** The form of a saved job, or an empty one. */
export function jobFormFrom(job: JobVacancy | null, communityCurrency: string): JobForm {
  return {
    title: text(job?.title),
    description: text(job?.description),
    type: job?.type ?? 'volunteer',
    commitment: job?.commitment ?? 'flexible',
    payMin: text(job?.salary_min),
    payMax: text(job?.salary_max),
    // A job without pay still carries the server's standard currency, which nobody chose.
    currency: (job?.type === 'paid' && job.salary_currency) || communityCurrency,
    payType: job?.salary_type ?? 'annual',
    negotiable: Boolean(job?.salary_negotiable),
    credits: text(job?.time_credits),
    location: text(job?.location),
    isRemote: Boolean(job?.is_remote),
    hours: text(job?.hours_per_week),
    contactEmail: text(job?.contact_email),
    contactPhone: text(job?.contact_phone),
    closing: text(job?.deadline).slice(0, 10),
    category: text(job?.category),
    skills: (job?.skills ?? []).join(', '),
    blindHiring: Boolean(job?.blind_hiring),
    tagline: text(job?.tagline),
    videoUrl: text(job?.video_url),
    companySize: text(job?.company_size),
    benefits: (job?.benefits ?? []).join(', '),
  };
}

const PAY_FIELDS = ['type', 'payMin', 'payMax', 'negotiable', 'credits'] as const;

/**
 * What still has to be put right, as keys of the `jobs` words. `saved` is an edited job as it is
 * stored: a closing date that has passed or an older job's missing pay does not stop other corrections.
 */
export function jobFormErrors(form: JobForm, saved?: JobForm): JobFormErrors {
  const errors: JobFormErrors = {};
  const isPayAsSaved = saved !== undefined && PAY_FIELDS.every((field) => form[field] === saved[field]);
  if (!form.title.trim()) errors.title = 'create.titleRequired';
  if (!form.description.trim()) errors.description = 'create.descriptionRequired';
  if (form.closing && form.closing !== saved?.closing && form.closing < dayFromToday(0)) errors.closing = 'create.closingPast';
  if (form.type === 'timebank' && !isPayAsSaved && !((parseDecimalInput(form.credits) ?? 0) > 0)) errors.credits = 'create.creditsRequired';
  if (form.type === 'paid') {
    const min = parseDecimalInput(form.payMin);
    const max = parseDecimalInput(form.payMax);
    if (!isPayAsSaved && !form.negotiable && (min === null || max === null)) errors.payMin = 'create.salaryRequired';
    else if (min !== null && max !== null && min > max) errors.payMin = 'create.salaryRangeInvalid';
    if (!/^[A-Za-z]{3}$/.test(form.currency.trim())) errors.currency = 'owner.offerCurrencyInvalid';
  }
  return errors;
}

/** The server's names for the fields whose mistakes only it can see. */
export const SERVER_FIELDS: Record<string, keyof JobForm> = {
  title: 'title', description: 'description', deadline: 'closing', time_credits: 'credits', video_url: 'videoUrl',
};

/** Leaves out what is not asked, so that an edit does not touch it. */
export function jobPayload(form: JobForm, settings: Pick<JobSettings, 'blindHiring' | 'companyDetails'>): Omit<CreateJobPayload, 'status'> {
  const isPaid = form.type === 'paid';
  return {
    title: form.title.trim(),
    description: form.description.trim(),
    type: form.type,
    commitment: form.commitment,
    salary_min: isPaid ? parseDecimalInput(form.payMin) : null,
    salary_max: isPaid ? parseDecimalInput(form.payMax) : null,
    salary_currency: isPaid ? form.currency.trim().toUpperCase() : null,
    salary_type: isPaid ? form.payType : null,
    salary_negotiable: isPaid && form.negotiable,
    time_credits: form.type === 'timebank' ? parseDecimalInput(form.credits) : null,
    location: orNull(form.location),
    is_remote: form.isRemote,
    hours_per_week: parseDecimalInput(form.hours),
    contact_email: orNull(form.contactEmail),
    contact_phone: orNull(form.contactPhone),
    deadline: form.closing || null,
    category: orNull(form.category),
    skills_required: skillsOf(form).join(', ') || null,
    ...(settings.blindHiring ? { blind_hiring: form.blindHiring } : {}),
    ...(isPaid && settings.companyDetails ? {
      tagline: orNull(form.tagline),
      video_url: orNull(form.videoUrl),
      company_size: form.companySize || null,
      benefits: listOf(form.benefits),
    } : {}),
  };
}

/** Only what differs. The parts of the pay go together, because the server reads them together. */
export function changedPayload(before: UpdateJobPayload, after: UpdateJobPayload): UpdateJobPayload {
  const keys = Object.keys(after) as (keyof UpdateJobPayload)[];
  const hasChanged = (key: keyof UpdateJobPayload) => JSON.stringify(before[key]) !== JSON.stringify(after[key]);
  const payHasChanged = keys.some((key) => key.startsWith('salary_') && hasChanged(key));
  return Object.fromEntries(keys
    .filter((key) => hasChanged(key) || (payHasChanged && key.startsWith('salary_')))
    .map((key) => [key, after[key]]));
}
