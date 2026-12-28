// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { api } from '@/lib/api/client';
import { API_V2, TIMEOUTS } from '@/lib/constants';

export type JobType = 'paid' | 'volunteer' | 'timebank';
export type JobCommitment = 'full_time' | 'part_time' | 'flexible' | 'one_off';
export type JobPayType = 'hourly' | 'monthly' | 'annual';
export type JobSort = 'newest' | 'deadline' | 'salary_desc';
export type JobApplicationStatus = 'applied' | 'pending' | 'screening' | 'reviewed' | 'shortlisted' | 'interview' | 'offer' | 'accepted' | 'rejected' | 'withdrawn';

export interface JobVacancy {
  id: number;
  user_id?: number;
  title: string;
  description: string;
  tagline?: string | null;
  video_url?: string | null;
  company_size?: string | null;
  benefits?: string[];
  location: string | null;
  is_remote: boolean;
  type: JobType;
  commitment: JobCommitment;
  category: string | null;
  /** Raw comma-separated string — the API keeps this as text (web renders it
   *  directly). Use `skills` for the parsed array; treating this field as an
   *  array crashed the Jobs screens (2026-06-11). */
  skills_required: string | null;
  /** Parsed skills array (added server-side by enrichVacancyArray) */
  skills?: string[];
  hours_per_week: number | null;
  time_credits: number | null;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string | null;
  salary_type: JobPayType | null;
  salary_negotiable: boolean;
  contact_email?: string | null;
  contact_phone?: string | null;
  blind_hiring?: boolean;
  deadline: string | null;
  accepting_applications?: boolean;
  applications_close_at?: string | null;
  application_availability_checked_at?: string | null;
  status: 'open' | 'closed' | 'filled' | 'draft';
  views_count: number;
  applications_count: number;
  is_featured: boolean;
  created_at: string;
  creator: {
    id: number;
    name: string;
    avatar_url: string | null;
  };
  organization: {
    id: number;
    name: string;
    logo_url: string | null;
  } | null;
  is_saved?: boolean;
  /** Only in the list of saved jobs. */
  saved_at?: string | null;
  /** 🔴 Stays true after a withdrawal: ask `myApplication` (lib/jobs/state.ts). */
  has_applied?: boolean;
  application_id?: number | null;
  application_status?: JobApplicationStatus | null;
  /** The signed-in member may use the owner's tools (owner, hiring manager or admin). */
  can_manage?: boolean;
  /** Empty when no approval was needed. */
  moderation_status?: 'pending_review' | 'approved' | 'rejected' | 'flagged' | null;
  /** The reason of a refusal, for the owner. */
  moderation_notes?: string | null;
  renewal_count?: number;
}

export interface JobInterview {
  id: number;
  scheduled_at: string;
  interview_type: 'video' | 'phone' | 'in_person';
  status: 'proposed' | 'accepted' | 'declined' | 'cancelled' | 'completed';
  duration_mins: number;
  location_notes: string | null;
}

export interface JobOffer {
  id: number;
  salary_offered: string | number | null;
  salary_currency: string | null;
  salary_type: JobPayType | null;
  start_date: string | null;
  message: string | null;
  status: 'pending' | 'accepted' | 'rejected' | 'withdrawn' | 'expired';
  expires_at?: string | null;
  responded_at?: string | null;
}

export interface JobApplication {
  id: number;
  vacancy_id: number;
  vacancy: Partial<JobVacancy>;
  message: string | null;
  status: JobApplicationStatus;
  cv_filename?: string | null;
  created_at: string;
  updated_at: string;
  interview?: JobInterview | null;
  offer?: JobOffer | null;
}

export interface JobApplicationHistoryEntry {
  id: number;
  application_id: number;
  from_status: string | null;
  to_status: string;
  notes: string | null;
  changed_by: number | null;
  changed_by_name: string | null;
  changed_at: string;
}

export interface JobAlert {
  id: number;
  user_id: number;
  tenant_id?: number;
  keywords: string | null;
  categories: string | null;
  type: JobType | null;
  commitment: JobCommitment | null;
  location: string | null;
  is_remote_only: boolean;
  is_active: boolean;
  last_notified_at: string | null;
  created_at: string;
}

export interface JobOwnerApplication {
  id: number;
  vacancy_id: number;
  user_id?: number;
  applicant?: {
    id: number;
    name: string | null;
    avatar_url: string | null;
    email: string | null;
  };
  message?: string | null;
  status: JobApplicationStatus;
  stage?: JobApplicationStatus | null;
  cv_filename?: string | null;
  /** 🔴 False where the download would be refused, whatever `cv_filename` says. */
  has_cv?: boolean;
  created_at: string;
  updated_at?: string;
  interview?: JobInterview | null;
  offer?: JobOffer | null;
}

export interface ProposeJobInterviewPayload {
  scheduled_at: string;
  interview_type: JobInterview['interview_type'];
  duration_mins: number;
  location_notes?: string | null;
  idempotency_key?: string;
}

export interface CreateJobOfferPayload {
  salary_offered?: number | null;
  salary_currency?: string | null;
  salary_type?: JobPayType | null;
  start_date?: string | null;
  message?: string | null;
  idempotency_key?: string;
}

export interface JobAnalyticsData {
  job_id: number;
  total_views: number;
  unique_viewers: number;
  total_applications: number;
  conversion_rate: number;
  avg_time_to_apply_hours: number | null;
  time_to_fill_days: number | null;
  views_by_day: { date: string; count: number }[];
  applications_by_stage: { stage: string; count: number }[];
  /** `week` is a year and an ISO week run together: 202652. */
  weekly_trend: { week: number | string; count: number }[];
  referral_stats: {
    total_shares: number;
    referral_applications: number;
    referral_conversion_pct: number;
  } | null;
  scorecard_avg: number | null;
  created_at: string;
  status: string;
}

export interface JobPredictionsData {
  expected_applications: { value: number; current: number; label: string };
  estimated_time_to_fill: { value: number | null; days_posted: number; label: string };
  conversion_rate: { yours: number; average: number; label: string };
  salary_comparison: {
    your_salary: number;
    market_avg: number;
    diff_percent: number;
    currency?: string | null;
    salary_type?: JobPayType | null;
    label: string;
  } | null;
  similar_jobs_analyzed: number;
  ai_insights?: string[];
}

export interface JobsResponse {
  data: JobVacancy[];
  meta: { has_more: boolean; cursor: string | null; total?: number };
}

export interface ApplicationsResponse {
  data: JobApplication[];
  meta: { has_more: boolean; cursor: string | null };
}

export interface JobAlertsResponse {
  data: JobAlert[];
}

export interface CreateJobPayload {
  title: string;
  description: string;
  type: JobType;
  commitment: JobCommitment;
  location?: string | null;
  is_remote?: boolean;
  category?: string | null;
  /** Comma-separated string — the backend stores this verbatim in a text
   *  column (sending an array breaks the insert). */
  skills_required?: string | null;
  hours_per_week?: number | null;
  time_credits?: number | null;
  contact_email?: string | null;
  contact_phone?: string | null;
  salary_min?: number | null;
  salary_max?: number | null;
  salary_currency?: string | null;
  salary_type?: string | null;
  deadline?: string | null;
  status?: 'open' | 'draft';
  salary_negotiable?: boolean;
  blind_hiring?: boolean;
  tagline?: string | null;
  video_url?: string | null;
  company_size?: string | null;
  benefits?: string[];
  /** Reused for retries of one intended creation so a lost response cannot duplicate it. */
  idempotency_key?: string;
}

export type UpdateJobPayload = Partial<Omit<CreateJobPayload, 'status'>> & {
  status?: 'open' | 'closed' | 'filled' | 'draft';
};

export interface CreateJobAlertPayload {
  keywords?: string;
  categories?: string;
  type?: JobAlert['type'];
  commitment?: JobAlert['commitment'];
  location?: string;
  is_remote_only?: boolean;
  /** Reused for retries of one intended alert so a lost response cannot duplicate it. */
  idempotency_key?: string;
}

/**
 * GET /api/v2/jobs — list job vacancies for the current tenant.
 * Supports cursor-based pagination, full-text search, and filters.
 */
export function getJobs(params: {
  search?: string;
  type?: string;
  commitment?: string;
  is_remote?: boolean;
  sort?: JobSort;
  cursor?: string | null;
}): Promise<JobsResponse> {
  const query: Record<string, string> = {};
  if (params.cursor) query.cursor = params.cursor;
  if (params.search) query.search = params.search;
  if (params.type) query.type = params.type;
  if (params.commitment) query.commitment = params.commitment;
  // Left out when off: the server takes any answer, even "false", for yes.
  if (params.is_remote) query.is_remote = '1';
  if (params.sort) query.sort = params.sort;
  return api.get<JobsResponse>(`${API_V2}/jobs`, query);
}

/** `notice` is a translated sentence, sent when the community has to approve the job (again). */
export interface JobChange {
  data: JobVacancy;
  meta?: { notice?: string | null };
}

export function createJob(payload: CreateJobPayload): Promise<JobChange> {
  if (payload.idempotency_key) {
    return api.post<JobChange>(`${API_V2}/jobs`, payload, {
      headers: { 'Idempotency-Key': payload.idempotency_key },
    });
  }
  return api.post<JobChange>(`${API_V2}/jobs`, payload);
}

export function updateJob(id: number, payload: UpdateJobPayload): Promise<JobChange> {
  return api.put<JobChange>(`${API_V2}/jobs/${id}`, payload);
}

export function updateJobStatus(id: number, status: 'open' | 'closed' | 'filled' | 'draft'): Promise<JobChange> {
  return api.put<JobChange>(`${API_V2}/jobs/${id}`, { status });
}

export function generateJobDescription(payload: {
  title: string;
  skills?: string[];
  type?: CreateJobPayload['type'];
  commitment?: CreateJobPayload['commitment'];
}): Promise<{ data: { description: string } }> {
  return api.post<{ data: { description: string } }>(`${API_V2}/jobs/generate-description`, payload);
}

/** POST /api/v2/jobs/{id}/renew — a later closing date, and open again. 1 to 90 days; 30 when left out. */
export function renewJob(id: number, days?: number): Promise<JobChange> {
  return api.post<JobChange>(`${API_V2}/jobs/${id}/renew`, days ? { days } : {});
}

/** DELETE /api/v2/jobs/{id} — for good, with its applications. */
export function deleteJob(id: number): Promise<void> {
  return api.delete<void>(`${API_V2}/jobs/${id}`);
}

/**
 * GET /api/v2/jobs/{id} — get a single job vacancy by ID.
 */
export function getJobDetail(id: number): Promise<{ data: JobVacancy }> {
  return api.get<{ data: JobVacancy }>(`${API_V2}/jobs/${id}`);
}

export function getJobApplications(id: number): Promise<{ data: JobOwnerApplication[] }> {
  return api.get<{ data: JobOwnerApplication[] }>(`${API_V2}/jobs/${id}/applications`);
}

export function getJobAnalytics(id: number): Promise<{ data: JobAnalyticsData }> {
  return api.get<{ data: JobAnalyticsData }>(`${API_V2}/jobs/${id}/analytics`);
}

export function getJobPredictions(id: number): Promise<{ data: JobPredictionsData }> {
  return api.get<{ data: JobPredictionsData }>(`${API_V2}/jobs/${id}/predictions`);
}

export function updateJobApplication(
  applicationId: number,
  payload: { status: JobApplicationStatus; expected_status?: JobApplicationStatus; notes?: string | null },
): Promise<{ data: { message: string } }> {
  return api.put<{ data: { message: string } }>(`${API_V2}/jobs/applications/${applicationId}`, payload);
}

export function proposeJobInterview(
  applicationId: number,
  payload: ProposeJobInterviewPayload,
): Promise<{ data: JobInterview }> {
  const options = payload.idempotency_key
    ? { headers: { 'Idempotency-Key': payload.idempotency_key } }
    : undefined;
  return api.post<{ data: JobInterview }>(`${API_V2}/jobs/applications/${applicationId}/interview`, payload, options);
}

export function cancelJobInterview(interviewId: number): Promise<void> {
  return api.delete<void>(`${API_V2}/jobs/interviews/${interviewId}`);
}

export function createJobOffer(
  applicationId: number,
  payload: CreateJobOfferPayload,
): Promise<{ data: JobOffer }> {
  const options = payload.idempotency_key
    ? { headers: { 'Idempotency-Key': payload.idempotency_key } }
    : undefined;
  return api.post<{ data: JobOffer }>(`${API_V2}/jobs/applications/${applicationId}/offer`, payload, options);
}

export function withdrawJobOffer(offerId: number): Promise<void> {
  return api.delete<void>(`${API_V2}/jobs/offers/${offerId}`);
}

export function getJobApplicationHistory(applicationId: number): Promise<{ data: JobApplicationHistoryEntry[] }> {
  return api.get<{ data: JobApplicationHistoryEntry[] }>(`${API_V2}/jobs/applications/${applicationId}/history`);
}

export function withdrawJobApplication(applicationId: number): Promise<{ data: { message: string } }> {
  return api.put<{ data: { message: string } }>(`${API_V2}/jobs/applications/${applicationId}`, { status: 'withdrawn' });
}

/**
 * POST /api/v2/jobs/{id}/apply — submit an application for a job vacancy.
 */
export function applyToJob(
  id: number,
  message: string,
  cv?: { uri: string; name: string; mimeType: string } | null,
): Promise<{ success: boolean; message: string }> {
  // See TIMEOUTS.API_JOB_APPLY: this endpoint sends two emails inside the request and was
  // measured at 9.5s against the ordinary 15s mutation timeout, on a write that has already
  // committed by the time it is still waiting.
  if (!cv) {
    return api.post<{ success: boolean; message: string }>(`${API_V2}/jobs/${id}/apply`, { message }, {
      timeout: TIMEOUTS.API_JOB_APPLY,
    });
  }

  /*
    🔴 The `cv` part has always been accepted here and the phone never sent one, so every
    application made from the app arrived with nothing to read — including from members who
    had saved a CV, which the server does NOT attach for them.

    `Content-Type` is deliberately left unset: React Native writes its own multipart
    boundary, and setting the header by hand produces a body the server cannot parse. The
    shared client already knows this (see the FormData branch in `client.ts`).
  */
  const form = new FormData();
  form.append('message', message);
  form.append('cv', {
    uri: cv.uri,
    name: cv.name,
    type: cv.mimeType || 'application/octet-stream',
  } as unknown as Blob);
  return api.upload<{ success: boolean; message: string }>(`${API_V2}/jobs/${id}/apply`, form, {
    timeout: TIMEOUTS.API_JOB_APPLY,
  });
}

/**
 * POST /api/v2/jobs/{id}/save — save a job vacancy for later.
 */
export function saveJob(id: number): Promise<void> {
  return api.post<void>(`${API_V2}/jobs/${id}/save`);
}

/**
 * DELETE /api/v2/jobs/{id}/save — unsave a previously saved job vacancy.
 */
export function unsaveJob(id: number): Promise<void> {
  return api.delete<void>(`${API_V2}/jobs/${id}/save`);
}

/** GET /api/v2/jobs/saved — the jobs the authenticated user saved, closed and filled ones included. */
export function getSavedJobs(params: { cursor?: string | null }): Promise<JobsResponse> {
  return api.get<JobsResponse>(`${API_V2}/jobs/saved`, params.cursor ? { cursor: params.cursor } : {});
}

/**
 * GET /api/v2/jobs/my-applications — list the authenticated user's job applications.
 *
 * 🔴 Unlike every other list here, the server puts these inside `data.items` with the page
 * details beside them, not in `meta`. Read as a plain list, the page was always empty.
 */
export async function getMyApplications(params: {
  status?: string;
  cursor?: string | null;
}): Promise<ApplicationsResponse> {
  const query: Record<string, string> = {};
  if (params.cursor) query.cursor = params.cursor;
  if (params.status) query.status = params.status;
  const { data, meta } = await api.get<{
    data: JobApplication[] | ({ items: JobApplication[] } & Partial<ApplicationsResponse['meta']>);
    meta?: Partial<ApplicationsResponse['meta']>;
  }>(`${API_V2}/jobs/my-applications`, query);
  const page = Array.isArray(data) ? meta : data;
  return {
    data: Array.isArray(data) ? data : data.items,
    meta: { has_more: page?.has_more ?? false, cursor: page?.cursor ?? null },
  };
}

/**
 * GET /api/v2/jobs/my-postings — list job vacancies posted by the authenticated user.
 */
export function getMyPostings(params: {
  cursor?: string | null;
}): Promise<JobsResponse> {
  const query: Record<string, string> = {};
  if (params.cursor) query.cursor = params.cursor;
  return api.get<JobsResponse>(`${API_V2}/jobs/my-postings`, query);
}

/**
 * GET /api/v2/jobs/alerts — list the authenticated user's job alerts.
 */
export function getJobAlerts(): Promise<JobAlertsResponse> {
  return api.get<JobAlertsResponse>(`${API_V2}/jobs/alerts`);
}

/**
 * POST /api/v2/jobs/alerts — create a saved job alert.
 */
export function createJobAlert(payload: CreateJobAlertPayload): Promise<{ data: { id: number; message: string } }> {
  if (payload.idempotency_key) {
    return api.post<{ data: { id: number; message: string } }>(`${API_V2}/jobs/alerts`, payload, {
      headers: { 'Idempotency-Key': payload.idempotency_key },
    });
  }
  return api.post<{ data: { id: number; message: string } }>(`${API_V2}/jobs/alerts`, payload);
}

/**
 * DELETE /api/v2/jobs/alerts/{id} — permanently delete a saved job alert.
 */
export function deleteJobAlert(id: number): Promise<void> {
  return api.delete<void>(`${API_V2}/jobs/alerts/${id}`);
}

/**
 * PUT /api/v2/jobs/alerts/{id}/unsubscribe — pause a saved job alert.
 */
export function pauseJobAlert(id: number): Promise<{ data: { message: string } }> {
  return api.put<{ data: { message: string } }>(`${API_V2}/jobs/alerts/${id}/unsubscribe`);
}

/**
 * PUT /api/v2/jobs/alerts/{id}/resubscribe — resume a saved job alert.
 */
export function resumeJobAlert(id: number): Promise<{ data: { message: string } }> {
  return api.put<{ data: { message: string } }>(`${API_V2}/jobs/alerts/${id}/resubscribe`);
}

/**
 * GET /api/v2/jobs/my-interviews — list the authenticated user's scheduled interviews.
 */
export async function getMyInterviews(): Promise<JobInterview[]> {
  const response = await api.get<{ data: JobInterview[] }>(`${API_V2}/jobs/my-interviews`);
  return Array.isArray(response?.data) ? response.data : [];
}

/**
 * GET /api/v2/jobs/interviews/{id}/calendar-links — pages that add the interview to a calendar.
 * `ics` answers only to a signed-in request, so a browser cannot open it.
 */
export async function getInterviewCalendarLinks(interviewId: number): Promise<{ google: string; outlook: string; ics: string }> {
  const response = await api.get<{ data: { google: string; outlook: string; ics: string } }>(`${API_V2}/jobs/interviews/${interviewId}/calendar-links`);
  return response.data;
}

/**
 * PUT /api/v2/jobs/interviews/{id}/accept — accept an interview invitation.
 */
export async function acceptInterview(interviewId: number): Promise<void> {
  // 🔴 This used to swallow the error and return false. The only caller checked `if (ok)`
  // with no else branch, so a 409/422 ("offer already withdrawn") or a dropped connection
  // ended with the spinner stopping and nothing else (audit 2026-09-05, S1-05). The
  // server's reason now reaches the screen, which shows it beside the buttons.
  await api.put<void>(`${API_V2}/jobs/interviews/${interviewId}/accept`);
}

/**
 * PUT /api/v2/jobs/interviews/{id}/decline — decline an interview invitation.
 */
export async function declineInterview(interviewId: number): Promise<void> {
  // 🔴 This used to swallow the error and return false. The only caller checked `if (ok)`
  // with no else branch, so a 409/422 ("offer already withdrawn") or a dropped connection
  // ended with the spinner stopping and nothing else (audit 2026-09-05, S1-05). The
  // server's reason now reaches the screen, which shows it beside the buttons.
  await api.put<void>(`${API_V2}/jobs/interviews/${interviewId}/decline`);
}

/**
 * GET /api/v2/jobs/my-offers — list the authenticated user's pending job offers.
 */
export async function getMyOffers(): Promise<JobOffer[]> {
  const response = await api.get<{ data: JobOffer[] }>(`${API_V2}/jobs/my-offers`);
  return Array.isArray(response?.data) ? response.data : [];
}

/**
 * PUT /api/v2/jobs/offers/{id}/accept — accept a job offer.
 */
export async function acceptOffer(offerId: number): Promise<void> {
  // 🔴 This used to swallow the error and return false. The only caller checked `if (ok)`
  // with no else branch, so a 409/422 ("offer already withdrawn") or a dropped connection
  // ended with the spinner stopping and nothing else (audit 2026-09-05, S1-05). The
  // server's reason now reaches the screen, which shows it beside the buttons.
  await api.put<void>(`${API_V2}/jobs/offers/${offerId}/accept`);
}

/**
 * PUT /api/v2/jobs/offers/{id}/reject — reject a job offer.
 */
export async function rejectOffer(offerId: number): Promise<void> {
  // 🔴 This used to swallow the error and return false. The only caller checked `if (ok)`
  // with no else branch, so a 409/422 ("offer already withdrawn") or a dropped connection
  // ended with the spinner stopping and nothing else (audit 2026-09-05, S1-05). The
  // server's reason now reaches the screen, which shows it beside the buttons.
  await api.put<void>(`${API_V2}/jobs/offers/${offerId}/reject`);
}

/**
 * GET /api/v2/jobs/saved-profile — the cover message the member keeps for their next application.
 */
export async function getSavedCoverMessage(): Promise<string | null> {
  const response = await api.get<{ data?: { profile?: { cover_text?: string | null } | null } }>(`${API_V2}/jobs/saved-profile`);
  return response?.data?.profile?.cover_text || null;
}

/** PUT /api/v2/jobs/saved-profile — keep a cover message, or delete the kept one with an empty text. */
export async function saveCoverMessage(text: string): Promise<void> {
  await api.put<void>(`${API_V2}/jobs/saved-profile`, { headline: '', cover_text: text });
}
