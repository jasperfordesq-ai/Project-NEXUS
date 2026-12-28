// Copyright (c) 2024-2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

const express = require('express');
const { confirmFirst } = require('../lib/confirm-action');
const fs = require('fs/promises');
const { requireAuth } = require('../middleware/auth');
const {
  ApiError,
  callAdminJobApi,
  callJobApi,
  callJobDownload,
  getJobs,
  getJob,
  getUserV2,
  searchUsers,
  uploadJobApplication
} = require('../lib/api');
const { asyncRoute } = require('../lib/routeHelpers');
const { rememberClientRefusal, consumeApiRefusal, rememberRefusalForPage, refusalForPage } = require('../lib/api-refusal');
const { readDate, readDateTime, splitDate } = require('../lib/date-input');
const { parseApiInstant } = require('../lib/api-instant');
const { wallClockInZone, wallClockToOffsetIso } = require('../lib/event-wall-clock');
const { communityTimeZone } = require('../lib/poll-view');
const { createTranslator } = require('../lib/localization');
const { formatRequestList } = require('../lib/list-format');
const { getRequestIntlLocale } = require('../lib/request-intl-locale');
const { translateForRequest } = require('../lib/request-translator');
const { getRequestProfile } = require('../lib/request-profile');
const { resolveBackendMediaUrl } = require('../lib/accessible-shell');

const { registerDetailTranslation, detailTranslationLocals } = require('../lib/ugc-translation');
const { htmlToPlainText: htmlToTranslationText } = require('../lib/html-sanitizer');
const router = express.Router();
const detailTranslation = {
  load: async (req, res, token) => dataFrom(await getJob(token, req.params.id)),
  spec: item => ({ type: 'job', id: item.id, fields: { title: item.title || '', body: htmlToTranslationText(item.description || '') } }),
  href: item => `/jobs/${item.id}`,
};
registerDetailTranslation(router, detailTranslation);
const fallbackTranslator = createTranslator('en');

const JOB_TYPES = ['paid', 'volunteer', 'timebank'];
const JOB_COMMITMENTS = ['full_time', 'part_time', 'flexible', 'one_off'];
const JOB_SALARY_TYPES = ['hourly', 'monthly', 'annual'];
const JOB_STATUSES = ['open', 'draft'];
const JOB_SORTS = ['newest', 'deadline', 'salary_desc'];
const JOBS_PER_PAGE = 12;
const TALENT_PER_PAGE = 20;
const JOB_CV_MAX_BYTES = 5 * 1024 * 1024;
const JOB_CV_EXTENSIONS = new Set(['.pdf', '.doc', '.docx']);
const JOB_FORM_FIELDS = new Set([
  'title', 'description', 'type', 'commitment', 'category', 'location', 'is_remote',
  'skills_required', 'deadline', 'salary_min', 'salary_max', 'salary_currency',
  'salary_type', 'salary_negotiable', 'hours_per_week', 'time_credits', 'contact_email', 'status',
  'contact_phone', 'blind_hiring', 'tagline', 'video_url', 'company_size', 'benefits', 'template_name'
]);
// React CreateJobPage COMPANY_SIZE_OPTIONS; the API stores the chosen string as-is.
const JOB_COMPANY_SIZES = ['1-10', '11-50', '51-200', '201-500', '500+'];
// The posting fields React sends beyond the original form. They are only sent
// when the submitted form actually showed them (`posting_extras=1`), so an older
// or partial form can never blank a stored tagline or benefit list.
const JOB_POSTING_EXTRA_FIELDS = ['contact_phone', 'blind_hiring', 'tagline', 'video_url', 'company_size', 'benefits'];
// Every field the posting form can submit, replayed as hidden inputs on the
// duplicate-advert page so "post anyway" re-sends exactly what was typed.
const JOB_FORM_REPLAY_FIELDS = [
  'title', 'description', 'type', 'commitment', 'category', 'location', 'is_remote', 'skills_required',
  'deadline', 'deadline-day', 'deadline-month', 'deadline-year', 'salary_min', 'salary_max', 'salary_currency',
  'salary_type', 'salary_negotiable', 'hours_per_week', 'time_credits', 'contact_email', 'status',
  'posting_extras', ...JOB_POSTING_EXTRA_FIELDS
];
const JOB_TEMPLATE_SUCCESS_MESSAGES = Object.freeze({
  'template-saved': 'Template saved',
  'template-deleted': 'Template deleted'
});
const JOB_TEMPLATE_ERROR_MESSAGES = Object.freeze({
  'template-name-required': 'Enter a name for the template.',
  'template-save-failed': 'The template could not be saved. Please try again.',
  'template-delete-failed': 'The template could not be deleted. Please try again.'
});
const JOB_TEMPLATE_MESSAGE_KEYS = Object.freeze({
  'template-saved': 'govuk_alpha_jobs.posting.template_saved',
  'template-deleted': 'govuk_alpha_jobs.posting.template_deleted',
  'template-name-required': 'govuk_alpha_jobs.posting.template_name_required',
  'template-save-failed': 'govuk_alpha_jobs.posting.template_save_failed',
  'template-delete-failed': 'govuk_alpha_jobs.posting.template_delete_failed'
});
const JOB_TEMPLATE_ERROR_HREFS = Object.freeze({
  'template-name-required': '#template_name',
  'template-save-failed': '#template_name'
});
const APPLICATION_STATUSES = [
  'applied',
  'pending',
  'screening',
  'reviewed',
  'shortlisted',
  'interview',
  'offer',
  'accepted',
  'rejected',
  'withdrawn'
];
const JOB_APPLICATION_STATUSES = [
  'applied',
  'pending',
  'screening',
  'reviewed',
  'interview',
  'offer',
  'accepted',
  'rejected',
  'withdrawn'
];
const JOB_TERMINAL_APPLICATION_STATUSES = ['accepted', 'rejected', 'withdrawn'];
const JOB_APPLICATION_LABELS = {
  applied: 'Applied',
  pending: 'Pending',
  screening: 'Screening',
  reviewed: 'Reviewed',
  shortlisted: 'Shortlisted',
  interview: 'Interview',
  offer: 'Offer',
  accepted: 'Accepted',
  rejected: 'Not selected',
  withdrawn: 'Withdrawn'
};
const JOB_POSTING_STATUS_LABELS = {
  open: 'Open',
  draft: 'Draft',
  closed: 'Closed',
  filled: 'Filled'
};
const JOB_ALERT_SUCCESS_MESSAGES = {
  'alert-created': 'Your job alert has been created.',
  'alert-paused': 'The alert has been paused.',
  'alert-resumed': 'The alert has been resumed.',
  'alert-deleted': 'The alert has been deleted.'
};
const JOB_ALERT_ERROR_MESSAGES = {
  'alert-failed': 'We could not complete that action. Please try again.'
};
const JOB_ALERT_MESSAGE_KEYS = Object.freeze({
  'alert-created': 'jobs_t4.states.alert-created',
  'alert-paused': 'jobs_t4.states.alert-paused',
  'alert-resumed': 'jobs_t4.states.alert-resumed',
  'alert-deleted': 'jobs_t4.states.alert-deleted',
  'alert-failed': 'jobs_t4.states.alert-failed'
});
const JOB_RESPONSE_SUCCESS_MESSAGES = {
  'interview-accepted': 'You accepted the interview. The employer has been notified.',
  'interview-declined': 'You declined the interview. The employer has been notified.',
  'offer-accepted': 'You accepted the offer. The employer has been notified.',
  'offer-rejected': 'You declined the offer. The employer has been notified.'
};
const JOB_RESPONSE_ERROR_MESSAGES = {
  'interview-failed': 'Sorry, we could not update that interview. It may have already been responded to.',
  'offer-failed': 'Sorry, we could not update that offer. It may have expired or already been responded to.',
  'calendar-failed': 'We could not prepare the calendar file. Please try again.'
};
const JOB_RESPONSE_MESSAGE_KEYS = Object.freeze({
  'interview-accepted': 'govuk_alpha_jobs.responses.states_interview_accepted',
  'interview-declined': 'govuk_alpha_jobs.responses.states_interview_declined',
  'interview-failed': 'govuk_alpha_jobs.responses.states_interview_failed',
  'offer-accepted': 'govuk_alpha_jobs.responses.states_offer_accepted',
  'offer-rejected': 'govuk_alpha_jobs.responses.states_offer_rejected',
  'offer-failed': 'govuk_alpha_jobs.responses.states_offer_failed',
  'calendar-failed': 'govuk_alpha_jobs.responses.states_calendar_failed'
});
const JOB_INTERVIEW_STATUSES = ['proposed', 'accepted', 'declined', 'cancelled'];
const JOB_OFFER_STATUSES = ['pending', 'accepted', 'rejected', 'withdrawn', 'expired'];
const JOB_APPLICANT_STAGE_OPTIONS = [
  'applied',
  'pending',
  'screening',
  'reviewed',
  'shortlisted',
  'interview',
  'offer',
  'accepted',
  'rejected'
];
const JOB_PIPELINE_COLUMNS = ['applied', 'screening', 'interview', 'offer', 'accepted', 'rejected'];
const JOB_PIPELINE_LABELS = {
  applied: 'Applied',
  screening: 'Screening',
  interview: 'Interview',
  offer: 'Offer',
  accepted: 'Accepted',
  rejected: 'Rejected',
  other: 'Other'
};
const JOB_APPLICANT_SUCCESS_MESSAGES = {
  'status-updated': 'The application stage has been updated.'
};
const JOB_APPLICANT_ERROR_MESSAGES = {
  'status-failed': 'We could not update the application. Please try again.',
  'export-failed': 'We could not prepare the download. Please try again.'
};
const JOB_APPLICANT_MESSAGE_KEYS = Object.freeze({
  'status-updated': 'jobs_t3.states.status-updated',
  'status-failed': 'jobs_t3.states.status-failed',
  'export-failed': 'jobs_t3.states.export-failed'
});
const JOB_PIPELINE_SUCCESS_MESSAGES = {
  'status-updated': 'Candidate moved to the new stage.',
  'bulk-updated': 'Applications updated',
  'interview-sent': 'Interview request sent. The candidate is now in the interview stage.',
  'offer-sent': 'Offer sent. The candidate is now in the offer stage.',
  'scorecard-saved': 'Scorecard saved'
};
const JOB_PIPELINE_ERROR_MESSAGES = {
  'status-failed': 'Sorry, we could not move that candidate. Please try again.',
  'bulk-failed': 'We could not update those applications. Please try again.',
  'bulk-none-selected': 'Select at least one candidate.',
  'bulk-stage-required': 'Choose a stage to move the candidates to.'
};
const JOB_PIPELINE_MESSAGE_KEYS = Object.freeze({
  'status-updated': 'govuk_alpha_jobs.pipeline.status_moved',
  'status-failed': 'govuk_alpha_jobs.pipeline.status_failed',
  'bulk-updated': 'govuk_alpha_jobs.hiring.bulk_updated',
  'bulk-failed': 'govuk_alpha_jobs.hiring.bulk_failed',
  'bulk-none-selected': 'govuk_alpha_jobs.hiring.bulk_none_selected',
  'bulk-stage-required': 'govuk_alpha_jobs.hiring.bulk_stage_required',
  'interview-sent': 'govuk_alpha_jobs.hiring.interview_sent',
  'offer-sent': 'govuk_alpha_jobs.hiring.offer_sent',
  'scorecard-saved': 'govuk_alpha_jobs.hiring.scorecard_saved'
});
// Employer hiring tools (React JobKanbanPage / JobPipelineRules / CreateJobPage team).
// React's bulk bar offers exactly these four stages.
const JOB_BULK_STAGES = ['screening', 'reviewed', 'interview', 'rejected'];
// React shows "Schedule interview" on screening/reviewed cards and "Send offer" on
// interview cards; the API itself only lets the vacancy owner do either.
const JOB_INTERVIEW_FROM_STAGES = ['screening', 'reviewed'];
const JOB_OFFER_FROM_STAGES = ['interview'];
const JOB_INTERVIEW_TYPES = ['video', 'phone', 'in_person'];
const JOB_INTERVIEW_DURATIONS = [30, 45, 60, 90];
const JOB_OFFER_CURRENCIES = ['EUR', 'GBP', 'USD'];
const JOB_SCORECARD_CRITERIA = ['communication', 'technical', 'cultural_fit', 'experience', 'motivation'];
// JobTeamService stores only these two roles (anything else becomes reviewer).
const JOB_TEAM_ROLES = ['reviewer', 'manager'];
const JOB_RULE_TRIGGER_STAGES = ['applied', 'screening', 'reviewed', 'interview'];
const JOB_RULE_TARGET_STAGES = ['screening', 'reviewed', 'interview', 'rejected'];
const JOB_RULE_ACTIONS = ['move_stage', 'reject', 'notify_reviewer'];
const JOB_AUDIT_PER_PAGE = 50;
const JOB_TEAM_MESSAGE_KEYS = Object.freeze({
  'team-added': 'govuk_alpha_jobs.hiring.team_added',
  'team-removed': 'govuk_alpha_jobs.hiring.team_removed',
  'team-add-failed': 'govuk_alpha_jobs.hiring.team_add_failed',
  'team-remove-failed': 'govuk_alpha_jobs.hiring.team_remove_failed'
});
const JOB_TEAM_SUCCESS = ['team-added', 'team-removed'];
const JOB_RULE_MESSAGE_KEYS = Object.freeze({
  'rule-added': 'govuk_alpha_jobs.hiring.rule_added',
  'rule-deleted': 'govuk_alpha_jobs.hiring.rule_deleted',
  'rule-add-failed': 'govuk_alpha_jobs.hiring.rule_add_failed',
  'rule-delete-failed': 'govuk_alpha_jobs.hiring.rule_delete_failed'
});
const JOB_RULE_SUCCESS = ['rule-added', 'rule-deleted'];
const JOB_STATUS_MESSAGES = Object.freeze({
  applied: 'Your application has been submitted.',
  'applied-message-kept': 'Your application has been submitted. We saved your message for future applications.',
  'applied-message-not-kept': 'Your application has been submitted, but we could not save your message for future applications.',
  'message-deleted': 'Your saved message has been deleted.',
  saved: 'Opportunity saved.',
  unsaved: 'Opportunity removed from your saved list.',
  withdrawn: 'Your application has been withdrawn.',
  deleted: 'The opportunity has been deleted.',
  created: 'Your opportunity has been posted.',
  updated: 'Your changes have been saved.',
  renewed: 'The closing date has been extended.',
  closed: 'This opportunity is closed and no longer accepts applications.',
  filled: 'This opportunity is marked as filled. Applicants who were still waiting will be told.',
  reopened: 'This opportunity is open again and accepting applications.',
  'reopen-pending-review': 'Your opportunity has been sent for review. It will reopen once it is approved.'
});
const JOB_STATUS_MESSAGE_KEYS = Object.freeze({
  applied: 'jobs.states.applied',
  'applied-message-kept': 'govuk_alpha_jobs.apply_extras.applied_kept',
  'applied-message-not-kept': 'govuk_alpha_jobs.apply_extras.applied_not_kept',
  'message-deleted': 'govuk_alpha_jobs.apply_extras.message_deleted',
  saved: 'jobs_t2.states.saved',
  unsaved: 'jobs_t2.states.unsaved',
  withdrawn: 'jobs_t2.states.withdrawn',
  deleted: 'jobs_t3.states.deleted',
  created: 'jobs_t3.states.created',
  updated: 'jobs_t3.states.updated',
  renewed: 'jobs_t3.states.renewed',
  closed: 'govuk_alpha_jobs.detail.states.closed',
  filled: 'govuk_alpha_jobs.detail.states.filled',
  reopened: 'govuk_alpha_jobs.detail.states.reopened',
  'reopen-pending-review': 'govuk_alpha_jobs.detail.states.reopen_pending_review'
});
const JOB_STATUS_ERROR_MESSAGES = Object.freeze({
  'delete-failed': 'We could not delete the opportunity. Please try again.',
  'create-failed': 'The opportunity could not be saved. Check the details and try again.'
});
const JOB_STATUS_ERROR_MESSAGE_KEYS = Object.freeze({
  'delete-failed': 'jobs_t3.states.delete-failed',
  'create-failed': 'jobs_t3.error_generic'
});
const JOB_APPLICATION_ERROR_MESSAGES = Object.freeze({
  'withdraw-failed': 'We could not withdraw your application. Please try again.',
  'export-failed': 'We could not prepare your data. Please try again.',
  'message-delete-failed': 'We could not delete your saved message. Please try again.'
});
const JOB_APPLICATION_ERROR_MESSAGE_KEYS = Object.freeze({
  'withdraw-failed': 'jobs_t2.states.withdraw-failed',
  'export-failed': 'govuk_alpha_jobs.apply_extras.export_failed',
  'message-delete-failed': 'govuk_alpha_jobs.apply_extras.message_delete_failed'
});
// Employer review form (React EmployerBrandPage). A refusal from the API carries
// its own translated reason (not eligible, already reviewed) and is shown instead.
const EMPLOYER_REVIEW_SUCCESS_MESSAGES = Object.freeze({
  'review-saved': 'Thank you. Your review has been published.'
});
const EMPLOYER_REVIEW_ERROR_MESSAGES = Object.freeze({
  'review-failed': 'We could not submit your review. Please try again.',
  'review-rating-required': 'Choose an overall rating from 1 to 5.'
});
const EMPLOYER_REVIEW_MESSAGE_KEYS = Object.freeze({
  'review-saved': 'govuk_alpha_jobs.employer.review_saved',
  'review-failed': 'govuk_alpha_jobs.employer.review_failed',
  'review-rating-required': 'govuk_alpha_jobs.employer.review_rating_required'
});
const EMPLOYER_REVIEW_DIMENSIONS = ['respect', 'communication', 'flexibility', 'impact'];
const JOB_ACTION_ERROR_MESSAGES = Object.freeze({
  'apply-failed': 'We could not submit your application. You may have already applied.',
  'message-delete-failed': 'We could not delete your saved message. Please try again.',
  'save-failed': 'We could not save this opportunity. Please try again.',
  'renew-failed': 'We could not renew the opportunity. Please try again.',
  'cv-invalid': 'Your CV must be a PDF, DOC or DOCX file. Your application was not submitted.',
  'cv-too-large': 'Your CV must be 5MB or smaller. Your application was not submitted.',
  'cover-required': 'Please tell the employer why you are a good fit. Your application was not submitted.',
  'status-change-failed': 'We could not change the status of this opportunity. Please try again.'
});
const JOB_ACTION_ERROR_MESSAGE_KEYS = Object.freeze({
  'message-delete-failed': 'govuk_alpha_jobs.apply_extras.message_delete_failed',
  'apply-failed': 'jobs.states.apply-failed',
  'save-failed': 'jobs_t2.states.save-failed',
  'renew-failed': 'jobs_t3.states.renew-failed',
  'cv-invalid': 'jobs.states.cv-invalid',
  'cv-too-large': 'jobs.states.cv-too-large',
  'cover-required': 'jobs.states.cover-required',
  'status-change-failed': 'govuk_alpha_jobs.detail.states.status_change_failed'
});
const JOB_FORM_ERROR_MESSAGES = Object.freeze({
  'title-required': 'Enter a title for the opportunity.',
  'create-failed': 'The opportunity could not be saved. Check the details and try again.',
  'update-failed': 'The opportunity could not be saved. Check the details and try again.'
});
const JOB_FORM_ERROR_MESSAGE_KEYS = Object.freeze({
  'title-required': 'jobs_t3.error_title_required',
  'create-failed': 'jobs_t3.error_generic',
  'update-failed': 'jobs_t3.error_generic'
});
const JOB_QUALIFICATION_LABELS = {
  excellent: 'Excellent match',
  good: 'Good match',
  moderate: 'Moderate match',
  low: 'Developing match'
};
const JOB_REVIEW_DIMENSION_LABELS = {
  respect: 'Respect',
  communication: 'Communication',
  flexibility: 'Flexibility',
  impact: 'Impact'
};
const JOB_BIAS_SOURCE_LABELS = {
  direct: 'Direct',
  referral: 'Referral'
};
const DOWNLOAD_HEADER_NAMES = [
  'content-type',
  'content-disposition',
  'content-length',
  'cache-control',
  'pragma',
  'expires',
  'etag',
  'last-modified'
];

router.use(requireAuth);

function tokenFrom(req) {
  return (req.signedCookies && req.signedCookies.token) || req.token || '';
}

function loginRedirect() {
  return '/login?status=auth-required';
}

function trimmed(value, limit = null) {
  const text = String(value || '').trim();
  return limit === null ? text : text.slice(0, limit);
}

function checkedOne(value) {
  return String(value || '') === '1';
}

function checked(value) {
  return value === true || value === 1 || value === '1';
}

function allowed(value, choices, fallback) {
  const text = trimmed(value);
  return choices.includes(text) ? text : fallback;
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function nonNegativeInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 ? number : 0;
}

function finiteNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function isAuthError(error) {
  return error instanceof ApiError && error.status === 401;
}

function redirectTo(res, pathname) {
  const urlFor = typeof res.locals.urlFor === 'function' ? res.locals.urlFor : (value) => value;
  return res.redirect(urlFor(pathname));
}

function redirectOnAuthError(error, res) {
  if (isAuthError(error)) {
    redirectTo(res, loginRedirect());
    return true;
  }

  return false;
}

async function callJob(token, method, path, data = undefined) {
  if (data === undefined) {
    return callJobApi(token, method, path);
  }

  return callJobApi(token, method, path, data);
}

function uploadedFile(req, fieldName) {
  const file = req.files && req.files[fieldName];
  return file && typeof file === 'object' ? file : null;
}

async function removeUploadedFile(file) {
  if (!file || !file.filepath) return;
  try {
    await fs.unlink(file.filepath);
  } catch {
    // Temporary upload cleanup is best-effort only.
  }
}

async function callAdminJob(token, method, path, data = undefined) {
  if (data === undefined) {
    return callAdminJobApi(token, method, path);
  }

  return callAdminJobApi(token, method, path, data);
}

function applyDownloadHeaders(res, headers = {}) {
  DOWNLOAD_HEADER_NAMES.forEach((name) => {
    if (headers[name]) {
      res.set(name, headers[name]);
    }
  });
}

function dataFrom(result) {
  return result && typeof result === 'object' && result.data !== undefined
    ? result.data
    : result;
}

function collectionItems(result) {
  const data = dataFrom(result);
  if (Array.isArray(result && result.items)) return result.items;
  if (Array.isArray(data && data.items)) return data.items;
  if (Array.isArray(data)) return data;
  return [];
}

function collectionMeta(result, filters) {
  const data = dataFrom(result);
  const source = result && typeof result === 'object' ? result : {};
  const itemCount = collectionItems(result).length;
  const dataSource = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  const meta = (source.meta && typeof source.meta === 'object')
    ? source.meta
    : ((data && data.meta && typeof data.meta === 'object') ? data.meta : {});
  const filterOffset = filters && filters.offset !== undefined ? filters.offset : 0;
  const rawCursor = meta.cursor ?? source.cursor ?? dataSource.cursor ?? '';

  return {
    total: finiteNumber(meta.total ?? source.total ?? (Array.isArray(data) ? data.length : itemCount), itemCount),
    has_more: Boolean(meta.has_more ?? source.has_more ?? dataSource.has_more ?? false),
    offset: finiteNumber(meta.offset ?? source.offset ?? dataSource.offset ?? filterOffset, filterOffset),
    per_page: finiteNumber(meta.per_page ?? meta.limit ?? source.per_page ?? source.limit ?? dataSource.per_page ?? dataSource.limit ?? JOBS_PER_PAGE, JOBS_PER_PAGE),
    cursor: rawCursor ? trimmed(rawCursor, 500) : ''
  };
}

function jobFilters(query) {
  return {
    q: trimmed(query.q, 255),
    type: allowed(query.type, JOB_TYPES, ''),
    commitment: allowed(query.commitment, JOB_COMMITMENTS, ''),
    sort: allowed(query.sort, JOB_SORTS, 'newest'),
    remote: checkedOne(query.remote),
    cursor: trimmed(query.cursor, 500)
  };
}

// Laravel's JobVacanciesController::index paginates by per_page + cursor and
// ignores offset, so the browse page pages the same way as /saved and
// /applications rather than sending a no-op offset.
function jobsApiParams(filters) {
  const params = {
    per_page: JOBS_PER_PAGE,
    status: 'open',
    sort: filters.sort
  };

  if (filters.cursor !== '') params.cursor = filters.cursor;
  if (filters.q !== '') params.search = filters.q;
  if (filters.type !== '') params.type = filters.type;
  if (filters.commitment !== '') params.commitment = filters.commitment;
  if (filters.remote) params.is_remote = 1;

  return params;
}

function jobsHref(filters, cursor = null) {
  const query = new URLSearchParams();
  if (filters.q !== '') query.set('q', filters.q);
  if (filters.type !== '') query.set('type', filters.type);
  if (filters.commitment !== '') query.set('commitment', filters.commitment);
  if (filters.sort !== 'newest') query.set('sort', filters.sort);
  if (filters.remote) query.set('remote', '1');
  if (cursor) query.set('cursor', cursor);

  const queryString = query.toString();
  return `/jobs${queryString ? `?${queryString}` : ''}`;
}

function queryPath(path, params) {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== null && value !== undefined && value !== '') {
      query.set(key, value);
    }
  });

  const queryString = query.toString();
  return `${path}${queryString ? `?${queryString}` : ''}`;
}

function savedJobsPath(cursor) {
  return queryPath('/saved', {
    per_page: JOBS_PER_PAGE,
    cursor: cursor || null
  });
}

function savedJobsHref(cursor) {
  return queryPath('/jobs/saved', { cursor: cursor || null });
}

function applicationFilters(query) {
  return {
    statusFilter: allowed(query.status_filter, JOB_APPLICATION_STATUSES, ''),
    cursor: trimmed(query.cursor, 500)
  };
}

function applicationsPath(filters) {
  return queryPath('/my-applications', {
    per_page: JOBS_PER_PAGE,
    status: filters.statusFilter || null,
    cursor: filters.cursor || null
  });
}

function applicationsHref(filters, cursor) {
  return queryPath('/jobs/applications', {
    status_filter: filters.statusFilter || null,
    cursor: cursor || null
  });
}

function myPostingsPath(cursor) {
  return queryPath('/my-postings', {
    per_page: JOBS_PER_PAGE,
    cursor: cursor || null
  });
}

function myPostingsHref(cursor) {
  return queryPath('/jobs/mine', { cursor: cursor || null });
}

function talentSearchFilters(query) {
  return {
    keywords: trimmed(query.keywords, 120),
    skills: trimmed(query.skills, 200),
    location: trimmed(query.location, 120),
    offset: nonNegativeInteger(query.offset)
  };
}

function talentSearchPath(filters) {
  return queryPath('/talent-search', {
    per_page: TALENT_PER_PAGE,
    offset: filters.offset,
    keywords: filters.keywords || null,
    skills: filters.skills || null,
    location: filters.location || null
  });
}

function talentSearchHref(filters, offset = null) {
  return queryPath('/jobs/talent-search', {
    keywords: filters.keywords || null,
    skills: filters.skills || null,
    location: filters.location || null,
    offset: offset !== null && offset > 0 ? offset : null
  });
}

function talentHasSearched(filters) {
  return filters.keywords !== '' || filters.skills !== '' || filters.location !== '';
}

function formatDateLong(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return trimmed(value);
  return date.toLocaleDateString(getRequestIntlLocale(), {
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });
}

function formatUtcDateParts(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(getRequestIntlLocale(), {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC'
  });
}

function formatDateOnlyLong(value) {
  if (!value) return '';
  const text = trimmed(value);
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    return formatUtcDateParts(Number(match[1]), Number(match[2]), Number(match[3])) || text;
  }

  return formatDateLong(text);
}

function formatDateOnlyShort(value) {
  const label = formatDateOnlyLong(value);
  return label.replace(/\s+\d{4}$/, '');
}

function formatMonthYear(value) {
  if (!value) return '';
  const text = trimmed(value);
  const match = text.match(/^(\d{4})-(\d{2})-\d{2}/);
  const date = match
    ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1))
    : new Date(text);

  if (Number.isNaN(date.getTime())) return text;
  return date.toLocaleDateString(getRequestIntlLocale(), {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC'
  });
}

function dateInputValue(value) {
  if (!value) return '';
  const text = trimmed(value);
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : text;
}

/** An API time as the community's own clock shows it; anything else is left as it is. */
function onCommunityClock(value, req, res) {
  const instant = parseApiInstant(value);
  return instant ? wallClockInZone(instant.toISOString(), communityTimeZone(req, res)) : value;
}

/** The short name of the community's clock at that moment, e.g. "CEST". */
function communityClockName(value, req, res) {
  const instant = parseApiInstant(value);
  if (!instant) return '';
  return new Intl.DateTimeFormat(getRequestIntlLocale(), { timeZone: communityTimeZone(req, res), timeZoneName: 'short' })
    .formatToParts(instant).find((part) => part.type === 'timeZoneName')?.value || '';
}

function formatDateTimeLong(value) {
  if (!value) return '';
  const text = trimmed(value);
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})/);
  if (match) {
    const dateLabel = formatUtcDateParts(Number(match[1]), Number(match[2]), Number(match[3]));
    return dateLabel ? `${dateLabel}, ${match[4]}:${match[5]}` : text;
  }

  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return text;
  return date.toLocaleString(getRequestIntlLocale(), {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
}

// 🔴 Used to hardcode English 'am'/'pm' and a fixed day-month-year order. Intl
// now owns the whole label; the locale decides 12/24-hour form and field order
// (en-GB renders 24-hour '14:30', Arabic keeps its own day-period marker).
function formatDateTimeMeridiem(value) {
  if (!value) return '';
  const text = trimmed(value);
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})/);
  if (!match) return formatDateTimeLong(text);

  const date = new Date(Date.UTC(
    Number(match[1]), Number(match[2]) - 1, Number(match[3]),
    Number(match[4]), Number(match[5])
  ));
  if (Number.isNaN(date.getTime())) return text;

  return new Intl.DateTimeFormat(getRequestIntlLocale(), {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'UTC'
  }).format(date);
}

function timestampForFilename(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '_',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds())
  ].join('');
}

// Never rounded: "£12.50", and "£30,000" without its empty pence.
function money(value, currency) {
  const amount = Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(amount) || amount <= 0) return null;
  const locale = getRequestIntlLocale();
  const digits = Number.isInteger(amount) ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {};
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency: trimmed(currency, 10).toUpperCase(), ...digits }).format(amount);
  } catch {
    // No currency, or not one this server knows.
    return trimmed(`${currency || ''} ${amount.toLocaleString(locale)}`);
  }
}

function perPeriod(pay, type, translate) {
  if (!pay || !JOB_SALARY_TYPES.includes(type)) return pay || '';
  return `${pay} ${translate(`govuk_alpha_jobs.responses.period_${type}`)}`;
}

function salaryLabel(job) {
  const currency = trimmed(job.salary_currency, 10);
  const min = money(job.salary_min, currency);
  const max = money(job.salary_max, currency);
  let pay = null;
  if (min && max) pay = min === max ? min : `${min} – ${max}`;
  else if (min) pay = translateForRequest('govuk_alpha_jobs.responses.salary_from', { amount: min });
  else if (max) pay = translateForRequest('govuk_alpha_jobs.responses.salary_up_to', { amount: max });
  return perPeriod(pay, job.salary_type, translateForRequest);
}

function personName(value) {
  if (!value) return '';
  if (typeof value === 'string') return trimmed(value);
  if (typeof value === 'object') return trimmed(value.name || value.display_name || value.title || '');
  return '';
}

function listText(value) {
  if (Array.isArray(value)) {
    // Display-only list: locale list punctuation, not a hardcoded English ', '.
    return formatRequestList(value.map((item) => personName(item) || trimmed(item)));
  }

  return trimmed(value, 1000);
}

function skillsFrom(job) {
  if (Array.isArray(job.skills)) {
    return job.skills.map((skill) => trimmed(skill)).filter(Boolean);
  }

  return trimmed(job.skills_required, 2000)
    .split(',')
    .map((skill) => trimmed(skill))
    .filter(Boolean);
}

function optionalJobNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  return finiteNumber(value, null);
}

// The API stores benefits as a JSON list; tolerate a JSON string or newline text.
function benefitsFrom(value) {
  let list = value;
  if (typeof list === 'string') {
    try {
      const parsed = JSON.parse(list);
      list = Array.isArray(parsed) ? parsed : list.split(/\r?\n/);
    } catch {
      list = list.split(/\r?\n/);
    }
  }
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  return list
    .map((item) => trimmed(item, 100))
    .filter((item) => {
      if (item === '' || seen.has(item)) return false;
      seen.add(item);
      return true;
    })
    .slice(0, 30);
}

// Only an http(s) address is ever turned into a link.
function safeWebUrl(value) {
  const text = trimmed(value, 2000);
  if (!/^https?:\/\//i.test(text)) return '';
  try {
    return new globalThis.URL(text).href;
  } catch {
    return '';
  }
}

function decorateJob(job) {
  const organizationName = personName(job.organization);
  const benefitsList = benefitsFrom(job.benefits);
  const companySize = JOB_COMPANY_SIZES.includes(trimmed(job.company_size)) ? trimmed(job.company_size) : '';
  const tagline = trimmed(job.tagline, 160);
  const videoHref = safeWebUrl(job.video_url);
  const posterName = organizationName || personName(job.creator);
  const viewsCount = Math.trunc(finiteNumber(job.views_count, 0));
  const applicationsCount = Math.trunc(finiteNumber(job.applications_count, 0));

  return {
    ...job,
    id: positiveInteger(job.id) || 0,
    title: trimmed(job.title, 255) || 'Jobs',
    description: trimmed(job.description, 20000),
    typeLabel: translateForRequest(JOB_TYPES.includes(job.type) ? `jobs.type_${job.type}` : 'jobs.type_volunteer'),
    typeTranslationKey: JOB_TYPES.includes(job.type) ? `jobs.type_${job.type}` : 'jobs.type_volunteer',
    commitmentLabel: JOB_COMMITMENTS.includes(job.commitment)
      ? translateForRequest(`jobs_t2.commitment_${job.commitment}`)
      : '',
    commitmentTranslationKey: JOB_COMMITMENTS.includes(job.commitment)
      ? `jobs_t2.commitment_${job.commitment}`
      : '',
    organizationName,
    posterName,
    // Translated at the decorate site so index/saved/employer-brand render the
    // member's language, not only the detail page (which branches on isRemote).
    locationLabel: checked(job.is_remote) ? translateForRequest('jobs.remote') : trimmed(job.location, 255),
    salaryLabel: salaryLabel(job),
    deadlineLabel: formatDateLong(job.deadline),
    skillsList: skillsFrom(job),
    viewsCount,
    applicationsCount,
    isFeatured: checked(job.is_featured),
    hasApplied: checked(job.has_applied),
    isSaved: checked(job.is_saved),
    isRemote: checked(job.is_remote),
    // Shown on the detail as React's JobMetadataSidebar does.
    categoryLabel: trimmed(job.category, 255),
    hoursPerWeek: optionalJobNumber(job.hours_per_week),
    timeCredits: optionalJobNumber(job.time_credits),
    contactEmail: trimmed(job.contact_email, 255),
    contactPhone: trimmed(job.contact_phone, 50),
    contactPhoneHref: trimmed(job.contact_phone, 50).replace(/[^+\d]/g, ''),
    // Employer branding, shown as React's JobDescriptionCard "About the company".
    tagline,
    videoHref,
    companySize,
    benefitsList,
    hasBranding: Boolean(tagline || videoHref || companySize || benefitsList.length > 0),
    statusLabel: JOB_POSTING_STATUS_LABELS[job.status] || trimmed(job.status) || JOB_POSTING_STATUS_LABELS.open,
    statusTranslationKey: JOB_POSTING_STATUS_LABELS[job.status]
      ? `jobs_t3.status_${job.status}`
      : 'jobs_t3.status_open'
  };
}

function decorateApplication(application) {
  const vacancy = application.vacancy || application.job || application.job_vacancy || {};
  const vacancyId = positiveInteger(vacancy.id)
    || positiveInteger(application.vacancy_id)
    || positiveInteger(application.job_id)
    || 0;
  const status = allowed(application.status, JOB_APPLICATION_STATUSES, 'applied');

  return {
    ...application,
    id: positiveInteger(application.id) || 0,
    vacancyId,
    title: trimmed(vacancy.title, 255) || 'Jobs',
    status,
    statusLabel: JOB_APPLICATION_LABELS[status] || JOB_APPLICATION_LABELS.applied,
    statusTranslationKey: `jobs_t2.app_status_${status}`,
    appliedOnLabel: formatDateLong(application.created_at || application.applied_at),
    // The person who got the job knows why it is filled.
    jobIsFilled: vacancy.status === 'filled' && status !== 'accepted',
    canWithdraw: !JOB_TERMINAL_APPLICATION_STATUSES.includes(status)
  };
}

function decorateAlert(alert) {
  // 🔴 These lines were English concatenation ('Keywords: X'). Every line is now a
  // translated string with the ':' glue INSIDE it, so Japanese/French punctuation
  // is translatable, and the type/commitment values reuse their translated keys.
  const keywords = trimmed(alert.keywords, 255);
  const categories = listText(alert.categories || alert.category);
  const typeLabel = JOB_TYPES.includes(alert.type) ? translateForRequest(`jobs.type_${alert.type}`) : '';
  const commitmentLabel = JOB_COMMITMENTS.includes(alert.commitment)
    ? translateForRequest(`jobs_t2.commitment_${alert.commitment}`)
    : '';
  const location = trimmed(alert.location, 255);
  const isRemoteOnly = checked(alert.is_remote_only || alert.isRemoteOnly);
  const activeValue = alert.is_active !== undefined ? alert.is_active : alert.isActive;
  const criteria = [];

  if (keywords) criteria.push(translateForRequest('jobs_t4.criteria_keywords', { value: keywords }));
  if (categories) criteria.push(translateForRequest('jobs_t4.criteria_categories', { value: categories }));
  if (typeLabel) criteria.push(translateForRequest('jobs_t4.criteria_type', { value: typeLabel }));
  if (commitmentLabel) criteria.push(translateForRequest('jobs_t4.criteria_commitment', { value: commitmentLabel }));
  if (location) criteria.push(translateForRequest('jobs_t4.criteria_location', { value: location }));
  if (isRemoteOnly) criteria.push(translateForRequest('jobs_t4.criteria_remote'));
  if (criteria.length === 0) criteria.push(translateForRequest('jobs_t4.criteria_any'));

  return {
    ...alert,
    id: positiveInteger(alert.id) || 0,
    criteria,
    primaryCriteria: criteria[0],
    secondaryCriteria: criteria.slice(1),
    isActive: activeValue === undefined ? true : checked(activeValue)
  };
}

function vacancyTitle(row) {
  const vacancy = row.vacancy || row.job || row.job_vacancy || {};
  return trimmed(row.vacancy_title || row.job_title || vacancy.title || row.title, 255) || 'Jobs';
}

function vacancyId(row) {
  const vacancy = row.vacancy || row.job || row.job_vacancy || {};
  return positiveInteger(row.vacancy_id)
    || positiveInteger(row.job_id)
    || positiveInteger(vacancy.id)
    || 0;
}

function formatPlainNumber(value) {
  const number = Number(value);
  return Number.isFinite(number)
    ? number.toLocaleString(getRequestIntlLocale(), { maximumFractionDigits: 0 })
    : trimmed(value);
}

function jobTranslation(req, key, fallbackMessage = '', replacements = {}) {
  const requestTranslator = typeof req?.t === 'function' ? req.t : fallbackTranslator;
  const translated = requestTranslator(key, replacements);
  if (typeof translated === 'string' && translated !== '' && translated !== key) return translated;

  const english = fallbackTranslator(key, replacements);
  return typeof english === 'string' && english !== '' && english !== key ? english : fallbackMessage;
}

// React CreateJobPage shows the market rate for the title as it is typed. Without
// JavaScript the form shows it whenever it already has a title (edit, template,
// or a form returned with errors). Best effort: no benchmark, no line.
async function salaryBenchmarkLine(req, token, title) {
  const role = typeof title === 'string' ? title.trim() : '';
  if (!role) return '';
  let benchmark;
  try {
    const data = objectFrom(await callJob(token, 'GET', `/salary-benchmark?title=${encodeURIComponent(role)}`)) || {};
    benchmark = data.benchmark && typeof data.benchmark === 'object' ? data.benchmark : null;
  } catch {
    return '';
  }
  if (!benchmark || !Number.isFinite(Number(benchmark.salary_min)) || !Number.isFinite(Number(benchmark.salary_max))) {
    return '';
  }
  const currency = /^[A-Z]{3}$/.test(String(benchmark.currency || '')) ? benchmark.currency : null;
  const money = (value) => {
    try {
      return new Intl.NumberFormat(getRequestIntlLocale(), currency
        ? { style: 'currency', currency, maximumFractionDigits: 2 }
        : { maximumFractionDigits: 2 }).format(Number(value));
    } catch {
      return String(value);
    }
  };
  const type = String(benchmark.salary_type || '');
  const periodKey = `jobs_t3.salary_type_${type}`;
  const period = ['hourly', 'monthly', 'annual'].includes(type) ? jobTranslation(req, periodKey, type) : type;
  return jobTranslation(req, 'jobs_t3.salary_benchmark', '', {
    role: String(benchmark.role_keyword || role),
    min: money(benchmark.salary_min),
    max: money(benchmark.salary_max),
    median: money(benchmark.salary_median ?? (Number(benchmark.salary_min) + Number(benchmark.salary_max)) / 2),
    period
  });
}

function offerSalaryLine(offer, req) {
  const amount = offer.salary_offered ?? offer.salary_amount ?? offer.salary;
  if (amount === null || amount === undefined || amount === '' || Number(amount) <= 0) {
    return jobTranslation(req, 'govuk_alpha_jobs.responses.salary_unspecified', 'No pay specified');
  }

  return perPeriod(
    money(amount, offer.salary_currency || offer.currency),
    trimmed(offer.salary_type || offer.salary_period),
    (key) => jobTranslation(req, key)
  );
}

function compactUtcTimestamp(date) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function interviewCalendarHref(interview, req, title, typeLabel, details, duration) {
  const scheduled = new Date(interview.scheduled_at || interview.scheduled_for || '');
  if (Number.isNaN(scheduled.getTime())) return '';

  const end = new Date(scheduled.getTime() + ((duration || 30) * 60 * 1000));
  const text = jobTranslation(req, 'govuk_alpha_jobs.responses.calendar_event_title', `Interview: ${title}`, { title });
  const query = new URLSearchParams({
    action: 'TEMPLATE',
    text,
    dates: `${compactUtcTimestamp(scheduled)}/${compactUtcTimestamp(end)}`,
    details: typeLabel,
    location: details
  });
  return `https://calendar.google.com/calendar/render?${query.toString()}`;
}

// The same event as an Outlook web compose deep link, in the shape the API's
// calendar-links endpoint builds (React MyApplicationsPage offers both).
function interviewOutlookHref(interview, req, title, typeLabel, details, duration) {
  const scheduled = new Date(interview.scheduled_at || interview.scheduled_for || '');
  if (Number.isNaN(scheduled.getTime())) return '';

  const end = new Date(scheduled.getTime() + ((duration || 30) * 60 * 1000));
  const query = new URLSearchParams({
    subject: jobTranslation(req, 'govuk_alpha_jobs.responses.calendar_event_title', `Interview: ${title}`, { title }),
    startdt: scheduled.toISOString(),
    enddt: end.toISOString(),
    body: typeLabel,
    location: details,
    path: '/calendar/action/compose',
    rru: 'addevent'
  });
  return `https://outlook.live.com/calendar/0/deeplink/compose?${query.toString()}`;
}

function decorateInterview(interview, req, res) {
  const status = allowed(interview.status, JOB_INTERVIEW_STATUSES, 'proposed');
  const type = trimmed(interview.interview_type || interview.type);
  const duration = positiveInteger(interview.duration_mins || interview.duration_minutes || interview.duration);
  const typeKey = ['phone', 'in_person'].includes(type) ? type : 'video';
  const title = vacancyTitle(interview) || jobTranslation(req, 'govuk_alpha_jobs.responses.opportunity_unknown', 'An opportunity');
  const typeLabel = jobTranslation(req, `govuk_alpha_jobs.responses.type_${typeKey}`, typeKey);
  const scheduledAt = interview.scheduled_at || interview.scheduled_for;
  // A cancelled or declined interview has nowhere to go to and nothing to put in a calendar.
  const isOn = !['cancelled', 'declined'].includes(status);
  const details = isOn ? trimmed(interview.location_notes || interview.details || interview.notes || interview.message, 2000) : '';

  return {
    ...interview,
    id: positiveInteger(interview.id) || 0,
    vacancyId: vacancyId(interview),
    title,
    typeLabel,
    status,
    statusKey: status === 'cancelled' ? 'govuk_alpha.exchanges.statuses.cancelled' : `govuk_alpha_jobs.responses.interview_status_${status}`,
    tagClass: status === 'accepted' ? 'govuk-tag--green' : (['declined', 'cancelled'].includes(status) ? 'govuk-tag--grey' : 'govuk-tag--yellow'),
    scheduledLabel: `${formatDateTimeLong(onCommunityClock(scheduledAt, req, res))} ${communityClockName(scheduledAt, req, res)}`.trim(),
    duration,
    details,
    calendarHref: isOn ? interviewCalendarHref(interview, req, title, typeLabel, details, duration) : '',
    outlookHref: isOn ? interviewOutlookHref(interview, req, title, typeLabel, details, duration) : '',
    icsHref: isOn && positiveInteger(interview.id) ? `/jobs/interviews/${positiveInteger(interview.id)}/calendar.ics` : '',
    canRespond: status === 'proposed'
  };
}

function decorateOffer(offer, req) {
  const status = allowed(offer.status, JOB_OFFER_STATUSES, 'pending');
  const expiresValue = offer.expires_at || offer.respond_by || offer.response_due_at;
  const expiresAt = expiresValue ? new Date(expiresValue) : null;
  const isExpired = status === 'pending' && expiresAt && !Number.isNaN(expiresAt.getTime()) && expiresAt.getTime() < Date.now();
  const effectiveStatus = isExpired ? 'expired' : status;

  return {
    ...offer,
    id: positiveInteger(offer.id) || 0,
    vacancyId: vacancyId(offer),
    title: vacancyTitle(offer) || jobTranslation(req, 'govuk_alpha_jobs.responses.opportunity_unknown', 'An opportunity'),
    status,
    effectiveStatus,
    statusKey: `govuk_alpha_jobs.responses.offer_status_${effectiveStatus}`,
    tagClass: effectiveStatus === 'accepted' ? 'govuk-tag--green' : (['rejected', 'withdrawn', 'expired'].includes(effectiveStatus) ? 'govuk-tag--grey' : 'govuk-tag--yellow'),
    salaryLine: offerSalaryLine(offer, req),
    startLabel: formatDateOnlyLong(offer.start_date || offer.starts_at),
    expiresLabel: formatDateOnlyLong(expiresValue),
    messageText: trimmed(offer.message || offer.employer_message || offer.notes, 5000),
    canRespond: status === 'pending' && !isExpired
  };
}

function jobFormForEdit(job) {
  return {
    ...job,
    deadline: dateInputValue(job.deadline),
    // Three-field GOV.UK date pattern. Without this the deadline silently stopped
    // repopulating on the edit form — the member's stored date vanished from the field.
    deadlineParts: splitDate(dateInputValue(job.deadline)),
    is_remote: checked(job.is_remote || job.isRemote),
    salary_negotiable: checked(job.salary_negotiable || job.salaryNegotiable),
    contact_phone: trimmed(job.contact_phone, 50),
    blind_hiring: checked(job.blind_hiring),
    tagline: trimmed(job.tagline, 160),
    video_url: trimmed(job.video_url, 2000),
    company_size: JOB_COMPANY_SIZES.includes(trimmed(job.company_size)) ? trimmed(job.company_size) : '',
    benefitsText: benefitsFrom(job.benefits).join('\n')
  };
}

// A saved template (React applyTemplate) becomes form values. Only the fields a
// template carries are filled; everything else keeps the form's defaults.
function jobFormFromTemplate(template) {
  const values = {};
  const textFields = ['description', 'skills_required', 'category', 'salary_currency', 'salary_type', 'tagline'];
  textFields.forEach((field) => {
    if (template[field] !== null && template[field] !== undefined && trimmed(template[field]) !== '') {
      values[field] = trimmed(template[field], field === 'description' ? 20000 : 2000);
    }
  });
  ['salary_min', 'salary_max', 'hours_per_week', 'time_credits'].forEach((field) => {
    if (template[field] !== null && template[field] !== undefined && trimmed(template[field]) !== '') {
      const number = Number(template[field]);
      values[field] = Number.isFinite(number) ? String(number) : trimmed(template[field], 100);
    }
  });
  if (JOB_TYPES.includes(template.type)) values.type = template.type;
  if (JOB_COMMITMENTS.includes(template.commitment)) values.commitment = template.commitment;
  if (!JOB_SALARY_TYPES.includes(values.salary_type)) delete values.salary_type;
  values.is_remote = checked(template.is_remote);
  const benefits = benefitsFrom(template.benefits);
  if (benefits.length > 0) values.benefitsText = benefits.join('\n');
  return values;
}

// POST /v2/jobs/templates, shaped like React handleSaveTemplate. Empty numbers
// are left out: the API turns an empty string into 0.
function jobTemplatePayload(body) {
  const values = jobFormValues(body);
  const payload = {
    name: trimmed(body.template_name, 255),
    is_public: lastCheckbox(body.template_public),
    type: values.type,
    commitment: values.commitment,
    skills_required: values.skills_required,
    is_remote: values.is_remote,
    salary_type: values.salary_type,
    salary_currency: values.salary_currency,
    description: values.description,
    tagline: values.tagline,
    benefits: values.benefits
  };
  ['salary_min', 'salary_max', 'hours_per_week', 'time_credits'].forEach((field) => {
    if (values[field] !== '') payload[field] = values[field];
  });
  if (payload.salary_type === '') delete payload.salary_type;
  if (payload.salary_currency === '') delete payload.salary_currency;
  return payload;
}

function profileUserId(result) {
  const data = dataFrom(result);
  const profile = data && typeof data === 'object' && !Array.isArray(data) ? data : result;

  return positiveInteger(profile?.id || profile?.user_id || profile?.userId);
}

function jobOwnerId(job) {
  return positiveInteger(job.user_id || job.userId || job.creator?.id || job.owner?.id);
}

function analyticsFrom(result) {
  const data = dataFrom(result);
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    return data;
  }

  return null;
}

function analyticsSeries(rows, labelKey, labelFormatter = null) {
  return (Array.isArray(rows) ? rows : []).map((row) => {
    const labelValue = row[labelKey];
    const label = labelFormatter ? labelFormatter(labelValue) : trimmed(labelValue);

    return {
      ...row,
      label: label || trimmed(labelValue) || 'Unknown',
      count: finiteNumber(row.count, 0)
    };
  });
}

function decorateAnalytics(result, req) {
  const analytics = analyticsFrom(result);
  if (!analytics) return null;

  const hasReferralStats = analytics.referral_stats && typeof analytics.referral_stats === 'object';
  const referralStats = hasReferralStats
    ? analytics.referral_stats
    : {};
  const totalApplications = finiteNumber(analytics.total_applications, 0);
  const viewsByDay = analyticsSeries(analytics.views_by_day, 'date', formatDateOnlyShort);
  const weeklyTrend = analyticsSeries(analytics.weekly_trend, 'week');
  const applicationsByStage = (Array.isArray(analytics.applications_by_stage) ? analytics.applications_by_stage : []).map((row) => {
    const stage = trimmed(row.stage) || 'applied';
    const count = finiteNumber(row.count, 0);
    const percentage = totalApplications > 0 ? Math.round((count / totalApplications) * 100) : 0;

    return {
      ...row,
      stage,
      label: translateStatusMessage(
        req,
        `govuk_alpha_jobs.stage.${stage}`,
        JOB_PIPELINE_LABELS[stage] || JOB_APPLICATION_LABELS[stage] || statusTitle(stage)
      ),
      count,
      percentage
    };
  });

  return {
    ...analytics,
    totalViews: finiteNumber(analytics.total_views, 0),
    totalViewsLabel: formatPlainNumber(analytics.total_views),
    uniqueViewers: finiteNumber(analytics.unique_viewers, 0),
    uniqueViewersLabel: formatPlainNumber(analytics.unique_viewers),
    totalApplications,
    totalApplicationsLabel: formatPlainNumber(totalApplications),
    conversionRate: finiteNumber(analytics.conversion_rate, 0),
    averageTimeToApplyHours: analytics.avg_time_to_apply_hours === null || analytics.avg_time_to_apply_hours === undefined
      ? null
      : finiteNumber(analytics.avg_time_to_apply_hours, 0),
    timeToFillDays: analytics.time_to_fill_days === null || analytics.time_to_fill_days === undefined
      ? null
      : finiteNumber(analytics.time_to_fill_days, 0),
    viewsByDay,
    maxViews: Math.max(1, ...viewsByDay.map((row) => row.count)),
    weeklyTrend,
    maxWeekly: Math.max(1, ...weeklyTrend.map((row) => row.count)),
    applicationsByStage,
    referralStats: hasReferralStats ? {
      totalShares: finiteNumber(referralStats.total_shares, 0),
      totalSharesLabel: formatPlainNumber(referralStats.total_shares),
      referralApplications: finiteNumber(referralStats.referral_applications, 0),
      referralApplicationsLabel: formatPlainNumber(referralStats.referral_applications),
      referralConversionPct: finiteNumber(referralStats.referral_conversion_pct, 0)
    } : null,
    scorecardAverage: analytics.scorecard_avg === null || analytics.scorecard_avg === undefined
      ? null
      : finiteNumber(analytics.scorecard_avg, 0)
  };
}

function objectFrom(result) {
  const data = dataFrom(result);
  return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
}

function predictionAboveAverage(value) {
  if (value.above_average !== undefined || value.aboveAverage !== undefined) {
    return checked(value.above_average ?? value.aboveAverage);
  }

  const label = trimmed(value.label || value.comparison_label || value.comparisonLabel).toLowerCase();
  return label.includes('above');
}

function decoratePredictions(result) {
  const predictions = objectFrom(result);
  if (!predictions) return null;

  const expectedApplications = predictions.expected_applications && typeof predictions.expected_applications === 'object'
    ? predictions.expected_applications
    : {};
  const estimatedTimeToFill = predictions.estimated_time_to_fill && typeof predictions.estimated_time_to_fill === 'object'
    ? predictions.estimated_time_to_fill
    : {};
  const conversionRate = predictions.conversion_rate && typeof predictions.conversion_rate === 'object'
    ? predictions.conversion_rate
    : {};
  const salaryComparison = predictions.salary_comparison && typeof predictions.salary_comparison === 'object'
    ? predictions.salary_comparison
    : null;

  return {
    ...predictions,
    similarJobsAnalyzed: finiteNumber(predictions.similar_jobs_analyzed ?? predictions.similarJobsAnalyzed, 0),
    expectedApplications: {
      value: finiteNumber(expectedApplications.value, 0),
      current: finiteNumber(expectedApplications.current, 0),
      aboveAverage: predictionAboveAverage(expectedApplications)
    },
    estimatedTimeToFill: {
      value: estimatedTimeToFill.value === null || estimatedTimeToFill.value === undefined
        ? null
        : finiteNumber(estimatedTimeToFill.value, 0),
      daysPosted: finiteNumber(estimatedTimeToFill.days_posted, 0)
    },
    conversionRate: {
      yours: finiteNumber(conversionRate.yours, 0),
      average: finiteNumber(conversionRate.average, 0),
      aboveAverage: predictionAboveAverage(conversionRate)
    },
    salaryComparison: salaryComparison ? {
      yourSalary: money(salaryComparison.your_salary),
      marketAverage: money(salaryComparison.market_avg),
      diffPercent: finiteNumber(salaryComparison.diff_percent, 0)
    } : null
  };
}

function decorateApplicant(application, req = null, anonymousKey = 'govuk_alpha_jobs.shared.anonymous') {
  const applicant = application.applicant || application.user || {};
  const status = allowed(application.stage || application.status, JOB_APPLICANT_STAGE_OPTIONS, 'applied');

  return {
    ...application,
    id: positiveInteger(application.id) || 0,
    applicantName: personName(applicant) || translateStatusMessage(
      req,
      anonymousKey,
      'Anonymous candidate'
    ),
    status,
    statusLabel: translateStatusMessage(
      req,
      `jobs_t2.app_status_${status}`,
      JOB_APPLICATION_LABELS[status] || statusTitle(status)
    ),
    appliedOnLabel: formatDateOnlyLong(application.created_at || application.applied_at),
    coverLetter: trimmed(application.message || application.cover_letter || application.notes, 5000),
    cvFilename: trimmed(application.cv_filename || application.cvFilename, 255)
  };
}

function groupPipeline(applications, req) {
  const grouped = new Map();
  JOB_PIPELINE_COLUMNS.forEach((stage) => grouped.set(stage, []));

  applications.forEach((application) => {
    const target = JOB_PIPELINE_COLUMNS.includes(application.status) ? application.status : 'other';
    if (!grouped.has(target)) grouped.set(target, []);
    grouped.get(target).push(application);
  });

  return Array.from(grouped.entries())
    .filter(([stage, rows]) => stage !== 'other' || rows.length > 0)
    .map(([stage, rows]) => ({
      stage,
      label: translateStatusMessage(
        req,
        `govuk_alpha_jobs.pipeline.column_${stage}`,
        JOB_PIPELINE_LABELS[stage] || statusTitle(stage) || 'Other'
      ),
      applications: rows,
      count: rows.length
    }));
}

function decorateQualification(result, req) {
  const qualification = objectFrom(result);
  if (!qualification) return null;

  const level = trimmed(qualification.level);
  const totalRequired = finiteNumber(qualification.total_required, 0);
  const totalMatched = finiteNumber(qualification.total_matched, 0);

  return {
    ...qualification,
    jobId: positiveInteger(qualification.job_id || qualification.jobId) || 0,
    jobTitle: trimmed(qualification.job_title || qualification.jobTitle, 255) || 'Opportunity',
    percentage: finiteNumber(qualification.percentage, 0),
    level,
    levelLabel: translateStatusMessage(
      req,
      `govuk_alpha_jobs.qualification.level_${level || 'low'}`,
      JOB_QUALIFICATION_LABELS[level] || JOB_QUALIFICATION_LABELS.low
    ),
    levelTagClass: level === 'excellent'
      ? 'govuk-tag--green'
      : level === 'good'
        ? 'govuk-tag--turquoise'
        : level === 'moderate'
          ? 'govuk-tag--yellow'
          : 'govuk-tag--grey',
    totalRequired,
    totalMatched,
    breakdown: (Array.isArray(qualification.breakdown) ? qualification.breakdown : []).map((row) => ({
      skill: trimmed(row.skill, 255),
      matched: checked(row.matched)
    })).filter((row) => row.skill),
    dimensions: (Array.isArray(qualification.dimensions) ? qualification.dimensions : []).map((row) => ({
      label: trimmed(row.label, 255),
      score: finiteNumber(row.score, 0),
      detail: trimmed(row.detail, 1000)
    })).filter((row) => row.label),
    aiSummary: trimmed(qualification.ai_summary || qualification.aiSummary, 5000)
  };
}

function candidateSkills(value) {
  if (Array.isArray(value)) {
    return value.map((skill) => personName(skill) || trimmed(skill)).filter(Boolean);
  }

  return trimmed(value, 2000)
    .split(',')
    .map((skill) => trimmed(skill))
    .filter(Boolean);
}

function candidateInitial(name) {
  return (trimmed(name).charAt(0) || 'A').toUpperCase();
}

function decorateCandidate(candidate, req) {
  const name = trimmed(candidate.name || candidate.display_name || candidate.full_name, 255)
    || translateStatusMessage(req, 'govuk_alpha_jobs.shared.anonymous', 'Anonymous candidate');
  const skills = candidateSkills(candidate.skills);

  return {
    ...candidate,
    id: positiveInteger(candidate.id) || 0,
    name,
    initial: candidateInitial(name),
    headline: trimmed(candidate.headline || candidate.resume_headline, 255)
      || translateStatusMessage(req, 'govuk_alpha_jobs.talent.headline_none', 'No headline provided'),
    location: trimmed(candidate.location, 255),
    avatarUrl: resolveBackendMediaUrl(candidate.avatar_url || candidate.avatarUrl),
    skills,
    skillsPreview: skills.slice(0, 6),
    lastActiveLabel: formatDateOnlyLong(candidate.last_active || candidate.lastActive),
    memberSinceLabel: formatMonthYear(candidate.member_since || candidate.memberSince || candidate.created_at),
    summary: trimmed(candidate.summary, 5000),
    bio: trimmed(candidate.bio, 5000)
  };
}

function talentSearchMeta(result, filters, itemCount) {
  const data = dataFrom(result);
  const source = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  const meta = source.meta && typeof source.meta === 'object' ? source.meta : {};
  const total = finiteNumber(meta.total ?? source.total, itemCount);
  const perPage = finiteNumber(meta.per_page ?? meta.limit ?? source.per_page ?? source.limit, TALENT_PER_PAGE);
  const offset = finiteNumber(meta.offset ?? source.offset, filters.offset);
  const hasMore = Boolean(meta.has_more ?? source.has_more ?? ((offset + perPage) < total));

  return {
    total,
    perPage,
    offset,
    hasMore,
    nextHref: hasMore ? talentSearchHref(filters, offset + perPage) : ''
  };
}

function employerName(user) {
  const first = trimmed(user.first_name || user.firstName, 120);
  const last = trimmed(user.last_name || user.lastName, 120);
  return trimmed(user.name || user.display_name || user.displayName || `${first} ${last}`, 255);
}

function decorateEmployer(result, employerId) {
  const user = objectFrom(result);
  if (!user) return null;

  const name = employerName(user) || 'Employer profile';

  return {
    ...user,
    id: positiveInteger(user.id) || employerId,
    name,
    initial: candidateInitial(name),
    avatarUrl: resolveBackendMediaUrl(user.avatar_url || user.avatarUrl),
    headline: trimmed(user.resume_headline || user.headline, 255),
    bio: trimmed(user.bio, 5000),
    location: trimmed(user.location, 255),
    memberSinceLabel: formatMonthYear(user.member_since || user.memberSince || user.created_at)
  };
}

function reviewRowsFrom(result) {
  const data = objectFrom(result) || {};
  const rows = Array.isArray(data.reviews) ? data.reviews : collectionItems(result);

  return rows.map((review) => ({
    ...review,
    id: positiveInteger(review.id) || 0,
    rating: finiteNumber(review.rating, 0),
    comment: trimmed(review.comment, 5000),
    reviewerName: personName(review.reviewer) || trimmed(review.reviewer_name || review.reviewerName, 255),
    createdLabel: formatDateOnlyLong(review.created_at || review.createdAt),
    dimensions: review.dimensions && typeof review.dimensions === 'object' ? review.dimensions : {}
  }));
}

function dimensionAverages(reviews) {
  const totals = {};
  const counts = {};

  reviews.forEach((review) => {
    Object.entries(review.dimensions || {}).forEach(([key, value]) => {
      const score = Number(value);
      if (!Number.isFinite(score)) return;
      totals[key] = (totals[key] || 0) + score;
      counts[key] = (counts[key] || 0) + 1;
    });
  });

  return Object.fromEntries(Object.keys(totals).map((key) => [key, totals[key] / counts[key]]));
}

function decorateReviewStats(result, reviews) {
  const data = objectFrom(result) || {};
  const stats = data.stats && typeof data.stats === 'object' ? data.stats : {};
  const total = finiteNumber(stats.total_reviews ?? stats.totalReviews, reviews.length);
  const average = stats.average_rating ?? stats.averageRating;
  const dimensions = stats.dimensions && typeof stats.dimensions === 'object'
    ? stats.dimensions
    : dimensionAverages(reviews);

  return {
    averageRating: average === null || average === undefined ? null : finiteNumber(average, 0),
    totalReviews: total,
    dimensionRows: Object.entries(dimensions).map(([key, value]) => ({
      key,
      label: JOB_REVIEW_DIMENSION_LABELS[key] || statusTitle(key),
      labelKey: `govuk_alpha_jobs.employer.dimension_${key}`,
      score: finiteNumber(value, 0)
    })).filter((row) => row.label)
  };
}

function employerOpenJobsMeta(result, openJobs) {
  const meta = collectionMeta(result, { offset: 0 });
  const total = finiteNumber(meta.total, openJobs.length);

  return {
    total
  };
}

function onboardingHasPosted(result) {
  const meta = collectionMeta(result, { offset: 0 });
  return collectionItems(result).length > 0 || meta.total > 0;
}


function biasAuditFilters(query) {
  return {
    // Reads either the three GOV.UK fields or a single `?from=YYYY-MM-DD`, so a
    // bookmarked or shared filter link keeps working.
    from: readDate(query, 'from').value || '',
    to: readDate(query, 'to').value || '',
    jobId: positiveInteger(query.job_id)
  };
}

function biasAuditPath(filters) {
  return queryPath('/bias-audit', {
    job_id: filters.jobId || null,
    date_from: filters.from || null,
    date_to: filters.to || null
  });
}

function formatDecimal(value, maximumFractionDigits = 1) {
  const number = Number(value);
  if (!Number.isFinite(number)) return trimmed(value);

  return number.toLocaleString(getRequestIntlLocale(), {
    maximumFractionDigits,
    minimumFractionDigits: 0
  });
}

// Intl's percent style owns the digits AND the sign placement — a literal '%'
// appended in code is wrong for Arabic and Japanese (mirrors matches.js).
// Values arrive as 0–100 percentages.
function percentLabel(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return trimmed(value);
  return new Intl.NumberFormat(getRequestIntlLocale(), {
    style: 'percent',
    maximumFractionDigits: 1
  }).format(number / 100);
}

function dateRangeLabel(req, from, to) {
  const fromLabel = formatDateOnlyLong(from);
  const toLabel = formatDateOnlyLong(to);
  if (fromLabel && toLabel) {
    return translateStatusMessage(
      req,
      'govuk_alpha_jobs.bias_audit.period_label',
      `Period: ${fromLabel} to ${toLabel}`
    ).replace(':from', fromLabel).replace(':to', toLabel);
  }
  // Single-bound ranges were English concatenation ('From 5 June 2026').
  if (fromLabel) {
    return translateStatusMessage(req, 'govuk_alpha_jobs.bias_audit.period_from', `From ${fromLabel}`)
      .replace(':date', fromLabel);
  }
  if (toLabel) {
    return translateStatusMessage(req, 'govuk_alpha_jobs.bias_audit.period_to', `To ${toLabel}`)
      .replace(':date', toLabel);
  }
  return '';
}

function orderedKeys(source, preferred) {
  const keys = source && typeof source === 'object' ? Object.keys(source) : [];
  return [
    ...preferred.filter((key) => keys.includes(key)),
    ...keys.filter((key) => !preferred.includes(key))
  ];
}

function biasStageLabel(req, stage) {
  return translateStatusMessage(
    req,
    `govuk_alpha_jobs.stage.${stage}`,
    JOB_PIPELINE_LABELS[stage] || JOB_APPLICATION_LABELS[stage] || statusTitle(stage) || 'Other'
  );
}

function decorateBiasReport(result, req) {
  const report = objectFrom(result);
  if (!report) return null;

  const totalApplications = finiteNumber(report.total_applications ?? report.totalApplications, 0);
  const period = report.period && typeof report.period === 'object' ? report.period : {};
  const funnel = report.funnel && typeof report.funnel === 'object' ? report.funnel : {};
  const rejectionRates = report.rejection_rates && typeof report.rejection_rates === 'object' ? report.rejection_rates : {};
  const avgTime = report.avg_time_in_stage && typeof report.avg_time_in_stage === 'object' ? report.avg_time_in_stage : {};
  const outcomes = report.skills_match_correlation && typeof report.skills_match_correlation === 'object'
    ? report.skills_match_correlation
    : {};
  const sources = report.source_effectiveness && typeof report.source_effectiveness === 'object'
    ? report.source_effectiveness
    : {};
  const stageOrder = [...APPLICATION_STATUSES, 'other'];

  return {
    totalApplications,
    totalApplicationsLabel: formatPlainNumber(totalApplications),
    hiringVelocityLabel: report.hiring_velocity_days === null || report.hiring_velocity_days === undefined
      ? ''
      : `${formatDecimal(report.hiring_velocity_days, 1)} ${translateStatusMessage(req, 'govuk_alpha_jobs.bias_audit.days', 'days')}`,
    periodLabel: dateRangeLabel(req, period.from, period.to),
    funnelRows: orderedKeys(funnel, stageOrder).map((stage) => {
      const count = finiteNumber(funnel[stage], 0);
      return {
        stage,
        label: biasStageLabel(req, stage),
        count,
        countLabel: formatPlainNumber(count),
        percentLabel: percentLabel(totalApplications > 0 ? (count / totalApplications) * 100 : 0)
      };
    }),
    rejectionRows: orderedKeys(rejectionRates, stageOrder).map((stage) => {
      const row = rejectionRates[stage] && typeof rejectionRates[stage] === 'object' ? rejectionRates[stage] : {};
      return {
        stage,
        label: biasStageLabel(req, stage),
        entered: finiteNumber(row.total, 0),
        rejected: finiteNumber(row.rejected, 0),
        rateLabel: percentLabel(finiteNumber(row.rate, 0))
      };
    }),
    timeRows: orderedKeys(avgTime, stageOrder).map((stage) => ({
      stage,
      label: biasStageLabel(req, stage),
      daysLabel: `${formatDecimal(avgTime[stage], 1)} ${translateStatusMessage(req, 'govuk_alpha_jobs.bias_audit.days', 'days')}`
    })),
    outcomeRows: [
      {
        label: biasStageLabel(req, 'accepted'),
        count: finiteNumber(outcomes.accepted_count ?? outcomes.acceptedCount, 0),
        proportionLabel: percentLabel(finiteNumber(outcomes.accepted_avg ?? outcomes.acceptedAvg, 0) * 100)
      },
      {
        label: biasStageLabel(req, 'rejected'),
        count: finiteNumber(outcomes.rejected_count ?? outcomes.rejectedCount, 0),
        proportionLabel: percentLabel(finiteNumber(outcomes.rejected_avg ?? outcomes.rejectedAvg, 0) * 100)
      }
    ],
    sourceRows: orderedKeys(sources, ['direct', 'referral']).map((source) => {
      const row = sources[source] && typeof sources[source] === 'object' ? sources[source] : {};
      return {
        source,
        label: translateStatusMessage(
          req,
          `govuk_alpha_jobs.bias_audit.source_${source}`,
          JOB_BIAS_SOURCE_LABELS[source] || statusTitle(source)
        ),
        applications: finiteNumber(row.applications, 0),
        accepted: finiteNumber(row.accepted, 0),
        rateLabel: percentLabel(finiteNumber(row.rate, 0))
      };
    })
  };
}

function statusTitle(value) {
  const text = trimmed(value);
  if (!text) return '';

  return text
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1).toLowerCase()}`)
    .join(' ');
}

function decorateApplicationHistory(entry, req, res) {
  const toStatus = trimmed(entry.to_status || entry.toStatus);
  const fromStatus = trimmed(entry.from_status || entry.fromStatus);
  const changedByName = trimmed(entry.changed_by_name || entry.changedByName);

  return {
    ...entry,
    id: positiveInteger(entry.id) || 0,
    statusLabel: toStatus
      ? translateStatusMessage(
        req,
        `jobs_t2.app_status_${toStatus}`,
        JOB_APPLICATION_LABELS[toStatus] || statusTitle(toStatus)
      )
      : translateStatusMessage(req, 'govuk_alpha_jobs.history.status_unknown', 'Updated'),
    fromLabel: fromStatus
      ? translateStatusMessage(req, 'govuk_alpha_jobs.history.from', `from ${statusTitle(fromStatus)}`)
        .replace(
          ':status',
          translateStatusMessage(
            req,
            `jobs_t2.app_status_${fromStatus}`,
            JOB_APPLICATION_LABELS[fromStatus] || statusTitle(fromStatus)
          )
        )
      : '',
    changedAtLabel: formatDateTimeMeridiem(onCommunityClock(entry.changed_at || entry.changedAt, req, res)),
    changedByLabel: changedByName
      ? translateStatusMessage(req, 'govuk_alpha_jobs.history.by', `by ${changedByName}`)
        .replace(':name', changedByName)
      : '',
    notesText: trimmed(entry.notes, 5000)
  };
}

function translateStatusMessage(req, key, fallbackMessage = '') {
  if (!key) return fallbackMessage;

  const requestTranslator = typeof req?.t === 'function' ? req.t : fallbackTranslator;
  const translated = requestTranslator(key);
  if (typeof translated === 'string' && translated !== '' && translated !== key) return translated;

  const english = fallbackTranslator(key);
  return typeof english === 'string' && english !== '' && english !== key ? english : fallbackMessage;
}

function localizedStatusMessage(req, status, messages, messageKeys) {
  const fallbackMessage = messages[status] || '';
  if (!fallbackMessage) return '';

  return translateStatusMessage(req, messageKeys[status], fallbackMessage);
}

function statusMessage(req, status) {
  return localizedStatusMessage(req, status, JOB_STATUS_MESSAGES, JOB_STATUS_MESSAGE_KEYS);
}

function statusErrorMessage(req, status) {
  return localizedStatusMessage(req, status, JOB_STATUS_ERROR_MESSAGES, JOB_STATUS_ERROR_MESSAGE_KEYS);
}

function applicationErrorMessage(req, status) {
  return localizedStatusMessage(
    req,
    status,
    JOB_APPLICATION_ERROR_MESSAGES,
    JOB_APPLICATION_ERROR_MESSAGE_KEYS
  );
}

function actionErrorMessage(req, status) {
  const refusal = status === 'apply-failed' ? consumeApiRefusal(req, 'job-apply') : '';
  if (refusal) return refusal;
  const message = localizedStatusMessage(req, status, JOB_ACTION_ERROR_MESSAGES, JOB_ACTION_ERROR_MESSAGE_KEYS);
  return message ? (jobPageRefusal(req) || message) : message;
}

function jobFieldErrorMap(errors) {
  const map = {};
  for (const error of errors || []) {
    const href = error && typeof error.href === 'string' ? error.href : '';
    if (href.startsWith('#') && !map[href.slice(1)]) map[href.slice(1)] = error.text;
  }
  return map;
}

function formErrors(req, status) {
  const message = localizedStatusMessage(req, status, JOB_FORM_ERROR_MESSAGES, JOB_FORM_ERROR_MESSAGE_KEYS);
  return message ? [{ text: message, href: '#title' }] : [];
}

// A typed-but-unreal closing date is rejected rather than silently posting a
// vacancy without a deadline; the message reuses the shared date wording.
function jobDeadlineInvalidError(req) {
  return {
    text: translateStatusMessage(req, 'web_uk.date_input.date_invalid', 'Enter a real date'),
    href: '#deadline-day'
  };
}

function apiJobFormErrors(error, fallback) {
  if (!(error instanceof ApiError) || !Array.isArray(error.data?.errors)) {
    return [];
  }

  const errors = error.data.errors
    .filter((entry) => entry && typeof entry === 'object')
    .map((entry) => {
      const field = trimmed(entry.field);
      return {
        text: trimmed(entry.message) || fallback,
        ...(JOB_FORM_FIELDS.has(field) ? { href: `#${field}` } : {})
      };
    });

  return errors;
}

function alertSuccessMessage(req, status) {
  return localizedStatusMessage(req, status, JOB_ALERT_SUCCESS_MESSAGES, JOB_ALERT_MESSAGE_KEYS);
}

// Laravel's reason for a refused job action, stashed against the page the POST
// redirected to (lib/api-refusal.js); React shows the same message.
function jobPageRefusal(req) {
  return refusalForPage(req, `/jobs${req.path === '/' ? '' : req.path}`);
}

function alertErrorMessage(req, status) {
  const message = localizedStatusMessage(req, status, JOB_ALERT_ERROR_MESSAGES, JOB_ALERT_MESSAGE_KEYS);
  return message ? (jobPageRefusal(req) || message) : message;
}

function responseSuccessMessage(req, status) {
  return localizedStatusMessage(req, status, JOB_RESPONSE_SUCCESS_MESSAGES, JOB_RESPONSE_MESSAGE_KEYS);
}

function responseErrorMessage(req, status) {
  const message = localizedStatusMessage(req, status, JOB_RESPONSE_ERROR_MESSAGES, JOB_RESPONSE_MESSAGE_KEYS);
  return message ? (jobPageRefusal(req) || message) : message;
}

function applicantSuccessMessage(req, status) {
  return localizedStatusMessage(req, status, JOB_APPLICANT_SUCCESS_MESSAGES, JOB_APPLICANT_MESSAGE_KEYS);
}

function applicantErrorMessage(req, status) {
  return localizedStatusMessage(req, status, JOB_APPLICANT_ERROR_MESSAGES, JOB_APPLICANT_MESSAGE_KEYS);
}

function pipelineSuccessMessage(req, status) {
  return localizedStatusMessage(req, status, JOB_PIPELINE_SUCCESS_MESSAGES, JOB_PIPELINE_MESSAGE_KEYS);
}

function pipelineErrorMessage(req, status) {
  return localizedStatusMessage(req, status, JOB_PIPELINE_ERROR_MESSAGES, JOB_PIPELINE_MESSAGE_KEYS);
}

function resultId(result) {
  const data = dataFrom(result);
  if (!data || typeof data !== 'object') return null;

  return positiveInteger(data.id) || positiveInteger(data.job && data.job.id);
}

function statusRedirect(path, status) {
  return `${path}?status=${encodeURIComponent(status)}`;
}

function jobRedirect(id, status) {
  return statusRedirect(`/jobs/${id}`, status);
}

function bookmarkRedirect(id, from, status) {
  return statusRedirect(from === 'saved' ? '/jobs/saved' : `/jobs/${id}`, status);
}

function jobFormValues(body = {}) {
  return {
    title: trimmed(body.title, 255),
    description: trimmed(body.description, 20000),
    type: allowed(body.type, JOB_TYPES, 'volunteer'),
    commitment: allowed(body.commitment, JOB_COMMITMENTS, 'flexible'),
    category: trimmed(body.category, 255),
    location: trimmed(body.location, 255),
    is_remote: checkedOne(body.is_remote),
    skills_required: trimmed(body.skills_required, 2000),
    hours_per_week: trimmed(body.hours_per_week, 100),
    time_credits: trimmed(body.time_credits, 100),
    deadline: readDate(body, 'deadline').value || '',
    // Three-field pattern: replay after a validation failure must show what was typed,
    // including a date that failed to parse, or the member loses their entry.
    deadlineParts: readDate(body, 'deadline').parts,
    salary_min: trimmed(body.salary_min, 100),
    salary_max: trimmed(body.salary_max, 100),
    salary_currency: trimmed(body.salary_currency, 10),
    salary_type: allowed(body.salary_type, JOB_SALARY_TYPES, ''),
    salary_negotiable: checkedOne(body.salary_negotiable),
    contact_email: trimmed(body.contact_email, 255),
    status: allowed(body.status, JOB_STATUSES, 'open'),
    contact_phone: trimmed(body.contact_phone, 50),
    blind_hiring: lastCheckbox(body.blind_hiring),
    tagline: trimmed(body.tagline, 160),
    video_url: trimmed(body.video_url, 2000),
    company_size: allowed(body.company_size, JOB_COMPANY_SIZES, ''),
    benefits: benefitsFrom(String(body.benefits || '').split(/\r?\n/)),
    // View-only: the benefits box shows exactly what was typed on a replay.
    benefitsText: String(body.benefits || '').replace(/\r\n/g, '\n').slice(0, 5000),
    postingExtras: lastCheckbox(body.posting_extras),
    template_name: trimmed(body.template_name, 255),
    template_public: lastCheckbox(body.template_public)
  };
}

// A hidden "0" followed by a ticked "1" arrives as ['0', '1']; the last one wins.
function lastCheckbox(value) {
  const last = Array.isArray(value) ? value[value.length - 1] : value;
  return String(last || '') === '1';
}

// Pay, hours and credits are text boxes (GOV.UK "ask for numbers"), so "abc" can arrive.
// The API casts a non-number to 0 instead of refusing it, which would publish a 0 salary.
function jobNumbersInvalid(body = {}) {
  return ['salary_min', 'salary_max', 'hours_per_week', 'time_credits'].some((field) => {
    const text = trimmed(body[field], 100);
    return text !== '' && !(Number.isFinite(Number(text)) && Number(text) >= 0);
  });
}

function jobFormPayload(body) {
  // 🔴 `jobFormValues()` is BOTH the API payload and the form's re-render model, so a
  // field added for the view leaks straight into the request body. `deadlineParts` is
  // view-only — the API takes `deadline` as a single date — and must be stripped here.
  // Caught by a test asserting the exact payload; without that it would have been sent
  // silently and either ignored or rejected depending on the endpoint's strictness.
  const values = jobFormValues(body);
  // Drop the view-only field rather than destructuring it into an unused variable, which
  // lint flags and which needed a disable comment to silence.
  delete values.deadlineParts;
  delete values.benefitsText;
  delete values.template_name;
  delete values.template_public;
  if (!values.postingExtras) {
    JOB_POSTING_EXTRA_FIELDS.forEach((field) => { delete values[field]; });
  }
  delete values.postingExtras;
  return values.title === '' ? null : values;
}

// The submitted fields, as name/value pairs, for the duplicate-advert page.
function jobFormReplayFields(body = {}) {
  const pairs = [];
  JOB_FORM_REPLAY_FIELDS.forEach((name) => {
    const raw = body[name];
    if (raw === undefined || raw === null) return;
    const value = Array.isArray(raw) ? raw[raw.length - 1] : raw;
    pairs.push({ name, value: String(value).slice(0, 20000) });
  });
  return pairs;
}

function jobTemplateMessage(req, status) {
  return {
    success: localizedStatusMessage(req, status, JOB_TEMPLATE_SUCCESS_MESSAGES, JOB_TEMPLATE_MESSAGE_KEYS),
    error: localizedStatusMessage(req, status, JOB_TEMPLATE_ERROR_MESSAGES, JOB_TEMPLATE_MESSAGE_KEYS)
  };
}

// Templates the member can use (their own plus shared ones). Switched off (403)
// or unavailable simply means no template tools are offered.
async function loadJobTemplates(token, currentUserId) {
  try {
    const rows = collectionItems(await callJob(token, 'GET', '/templates'));
    return rows
      .filter((row) => row && typeof row === 'object' && positiveInteger(row.id))
      .map((row) => ({
        id: positiveInteger(row.id),
        name: trimmed(row.name, 255) || `#${positiveInteger(row.id)}`,
        isPublic: checked(row.is_public),
        isOwn: currentUserId !== null && positiveInteger(row.user_id) === currentUserId
      }));
  } catch (error) {
    if (isAuthError(error)) throw error;
    return null;
  }
}

async function saveJobTemplate(req, res, token, backPath) {
  const payload = jobTemplatePayload(req.body);
  if (payload.name === '') {
    rememberJobForm(req, req.body, [{
      text: translateStatusMessage(req, JOB_TEMPLATE_MESSAGE_KEYS['template-name-required'], JOB_TEMPLATE_ERROR_MESSAGES['template-name-required']),
      href: JOB_TEMPLATE_ERROR_HREFS['template-name-required']
    }]);
    return redirectTo(res, statusRedirect(backPath, 'template-name-required'));
  }
  try {
    await callJob(token, 'POST', '/templates', payload);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    rememberJobForm(req, req.body, [{
      text: translateStatusMessage(req, JOB_TEMPLATE_MESSAGE_KEYS['template-save-failed'], JOB_TEMPLATE_ERROR_MESSAGES['template-save-failed']),
      href: JOB_TEMPLATE_ERROR_HREFS['template-save-failed']
    }]);
    return redirectTo(res, statusRedirect(backPath, 'template-save-failed'));
  }
  rememberJobForm(req, req.body);
  return redirectTo(res, statusRedirect(backPath, 'template-saved'));
}

function rememberJobForm(req, body, errors = []) {
  if (typeof req.flash !== 'function') return;
  req.flash('jobFormValues', jobFormValues(body));
  if (errors.length > 0) req.flash('jobFormErrors', errors);
}

function recalledJobForm(req) {
  if (typeof req.flash !== 'function') return {};
  const values = req.flash('jobFormValues');
  return values.length > 0 && values[0] && typeof values[0] === 'object' ? values[0] : {};
}

function recalledJobFormErrors(req) {
  if (typeof req.flash !== 'function') return [];
  const errors = req.flash('jobFormErrors');
  if (errors.length > 0 && Array.isArray(errors[0])) return errors[0];
  return errors.filter((error) => error && typeof error === 'object' && trimmed(error.text));
}

function rememberJobApplication(req, jobId, body) {
  if (typeof req.flash !== 'function') return;
  req.flash('jobApplicationValues', {
    jobId,
    cover_letter: trimmed(body && body.cover_letter, 5000),
    remember_message: checkedOne(body && body.remember_message)
  });
}

function recalledJobApplication(req, jobId) {
  if (typeof req.flash !== 'function') return {};
  const values = req.flash('jobApplicationValues');
  const value = values.length > 0 && values[0] && typeof values[0] === 'object' ? values[0] : {};
  return Number(value.jobId) === Number(jobId) ? value : {};
}

// GET /v2/jobs/saved-profile answers { profile: {...} | null, can_save }. The community
// can stop keeping messages (can_save false; an older API says 403). Then nothing may be
// saved or reused, but a message kept before can still be deleted. Any other failure
// simply means no profile.
async function loadSavedProfile(token) {
  try {
    const data = objectFrom(await callJob(token, 'GET', '/saved-profile')) || {};
    const profile = data.profile && typeof data.profile === 'object' ? data.profile : null;
    const coverText = trimmed(profile && profile.cover_text, 5000);
    const isOff = data.can_save === false;
    return coverText || isOff ? { coverText, isOff } : null;
  } catch (error) {
    return Number(error?.status) === 403 ? { isOff: true } : null;
  }
}

// The sent cover message is kept only when the member ticks the box. A failure
// to save never undoes the application itself, so it is told and not thrown.
async function rememberCoverMessage(token, message) {
  try {
    await callJob(token, 'PUT', '/saved-profile', { headline: '', cover_text: message });
    return 'applied-message-kept';
  } catch {
    return 'applied-message-not-kept';
  }
}

// After a CV upload React reads the skills the API extracted from it
// (GET /v2/jobs/applications/{id}/parse-cv) and shows them. They are carried to
// the detail page in the flash so they never appear in a URL.
async function rememberCvSkills(req, token, jobId, applicationId) {
  if (!applicationId || typeof req.flash !== 'function') return;
  try {
    const data = objectFrom(await callJob(token, 'GET', `/applications/${encodeURIComponent(applicationId)}/parse-cv`)) || {};
    const skills = (Array.isArray(data.skills) ? data.skills : [])
      .map((skill) => trimmed(skill, 120))
      .filter(Boolean)
      .slice(0, 50);
    if (skills.length > 0) req.flash('jobCvSkills', { jobId, skills });
  } catch {
    // CV parsing is optional and may be switched off.
  }
}

function recalledCvSkills(req, jobId) {
  if (typeof req.flash !== 'function') return [];
  const values = req.flash('jobCvSkills');
  const value = values.length > 0 && values[0] && typeof values[0] === 'object' ? values[0] : {};
  return Number(value.jobId) === Number(jobId) && Array.isArray(value.skills) ? value.skills : [];
}

function apiRefusalReason(error) {
  if (!(error instanceof ApiError)) return '';
  const data = error.data && typeof error.data === 'object' ? error.data : {};
  const first = Array.isArray(data.errors) && data.errors[0] && typeof data.errors[0] === 'object' ? data.errors[0] : {};
  return trimmed(first.message || data.message || '', 500);
}

/** The API's own reason for a refusal; '' for a fault, whose text is not written for members. */
function clientRefusal(error) {
  return error?.status >= 400 && error.status < 500 ? apiRefusalReason(error) : '';
}

function employerReviewPayload(employerId, body) {
  const rating = Number(body.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return null;

  const payload = { employer_id: employerId, rating, comment: trimmed(body.comment, 2000) };
  EMPLOYER_REVIEW_DIMENSIONS.forEach((dimension) => {
    const score = Number(body[dimension]);
    if (trimmed(body[dimension]) !== '' && Number.isInteger(score) && score >= 1 && score <= 5) {
      payload[dimension] = score;
    }
  });
  return payload;
}

function jobCvErrorStatus(file) {
  if (!file) return '';
  if (Number(file.size) > JOB_CV_MAX_BYTES) return 'cv-too-large';
  const filename = trimmed(file.originalFilename || file.newFilename, 255).toLowerCase();
  const dot = filename.lastIndexOf('.');
  return JOB_CV_EXTENSIONS.has(dot >= 0 ? filename.slice(dot) : '') ? '' : 'cv-invalid';
}

function applicationStatusPayload(body) {
  return {
    status: allowed(body.app_status, APPLICATION_STATUSES, 'pending'),
    notes: trimmed(body.notes, 5000)
  };
}

function alertPayload(body) {
  return {
    keywords: trimmed(body.keywords, 255),
    categories: trimmed(body.categories, 1000),
    type: allowed(body.type, JOB_TYPES, ''),
    commitment: allowed(body.commitment, JOB_COMMITMENTS, ''),
    location: trimmed(body.location, 255),
    is_remote_only: checkedOne(body.is_remote_only)
  };
}

function notePayload(body) {
  return { notes: trimmed(body.note, 1000) };
}

router.get('/', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  const filters = jobFilters(req.query);
  const params = jobsApiParams(filters);
  let result = null;
  let loadError = false;

  try {
    result = await getJobs(token, params);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    loadError = true;
  }

  const jobs = collectionItems(result).map(decorateJob);
  const jobsMeta = collectionMeta(result, { offset: 0 });

  return res.render('jobs/index', {
    title: 'Jobs',
    loadError: loadError ? res.locals.t('states.load_error') : '',
    titleKey: 'jobs.title',
    activeNav: 'explore',
    jobs,
    filters,
    jobsMeta,
    nextHref: jobsMeta.has_more && jobsMeta.cursor ? jobsHref(filters, jobsMeta.cursor) : '',
    status: req.query.status || '',
    successMessage: statusMessage(req, req.query.status)
  });
}));

router.get('/saved', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  const cursor = trimmed(req.query.cursor, 500);
  let result = null;
  let loadError = false;

  try {
    result = await callJob(token, 'GET', savedJobsPath(cursor));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    loadError = true;
  }

  const jobs = collectionItems(result).map(decorateJob);
  const jobsMeta = collectionMeta(result, { offset: 0 });

  return res.render('jobs/saved', {
    title: 'Saved opportunities',
    loadError: loadError ? res.locals.t('states.load_error') : '',
    titleKey: 'jobs_t2.saved_title',
    activeNav: 'explore',
    jobs,
    jobsMeta,
    nextHref: jobsMeta.has_more && jobsMeta.cursor ? savedJobsHref(jobsMeta.cursor) : '',
    status: req.query.status || '',
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}));

// Notifications carry the main website's address for this page.
router.get('/my-applications', (req, res) => redirectTo(res, '/jobs/applications'));

router.get('/applications', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  const filters = applicationFilters(req.query);
  let result = null;
  let loadError = false;

  try {
    result = await callJob(token, 'GET', applicationsPath(filters));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    loadError = true;
  }

  const applications = collectionItems(result).map(decorateApplication);
  const jobsMeta = collectionMeta(result, { offset: 0 });
  const savedProfile = await loadSavedProfile(token);

  return res.render('jobs/applications', {
    savedMessage: savedProfile?.coverText || '',
    title: 'My applications',
    loadError: loadError ? res.locals.t('states.load_error') : '',
    titleKey: 'jobs_t2.applications_title',
    activeNav: 'explore',
    applications,
    filters,
    statusOptions: JOB_APPLICATION_STATUSES.filter((status) => status !== 'shortlisted').map((status) => ({
      value: status,
      label: JOB_APPLICATION_LABELS[status] || status
    })),
    jobsMeta,
    nextHref: jobsMeta.has_more && jobsMeta.cursor ? applicationsHref(filters, jobsMeta.cursor) : '',
    status: req.query.status || '',
    successMessage: statusMessage(req, req.query.status),
    errorMessage: applicationErrorMessage(req, req.query.status),
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}));

router.get('/applications/:appId(\\d+)/history', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  const appId = Number(req.params.appId);
  let result = null;
  let applicationsResult = null;

  try {
    result = await callJob(token, 'GET', `/applications/${encodeURIComponent(appId)}/history`);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    if (error instanceof ApiError && (error.status === 403 || error.status === 404)) {
      return res.status(404).render('errors/404', { title: jobTranslation(req, 'govuk_alpha.error_pages.404_title', 'Page not found') });
    }

    return res.status(503).render('errors/503', { title: jobTranslation(req, 'govuk_alpha.error_pages.503_title', 'Service unavailable') });
  }

  try {
    applicationsResult = await callJob(token, 'GET', '/my-applications?per_page=100');
  } catch {
    // History is still renderable with the tenant-name caption when the
    // secondary vacancy-title lookup is unavailable.
  }

  const application = collectionItems(applicationsResult)
    .find((row) => positiveInteger(row.id) === appId);

  return res.render('jobs/application-history', {
    title: 'Application timeline',
    titleKey: 'govuk_alpha_jobs.history.title',
    activeNav: 'explore',
    applicationId: appId,
    vacancyTitle: application ? vacancyTitle(application) : '',
    history: collectionItems(result).map((entry) => decorateApplicationHistory(entry, req, res))
  });
}));

router.get('/applications/:appId(\\d+)/cv', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  const appId = Number(req.params.appId);
  let download;

  try {
    download = await callJobDownload(token, `/applications/${encodeURIComponent(appId)}/cv`);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    if (error instanceof ApiError && error.status === 403) {
      return res.status(403).render('errors/403', { title: jobTranslation(req, 'govuk_alpha.error_pages.403_title', 'Forbidden') });
    }
    if (error instanceof ApiError && error.status === 404) {
      return res.status(404).render('errors/404', { title: jobTranslation(req, 'govuk_alpha.error_pages.404_title', 'Page not found') });
    }
    if (error instanceof ApiError && error.status === 429) {
      return res.status(429).render('errors/429', { title: jobTranslation(req, 'govuk_alpha.error_pages.429_title', 'Too many requests') });
    }

    return res.status(503).render('errors/503', { title: jobTranslation(req, 'govuk_alpha.error_pages.503_title', 'Service unavailable') });
  }

  applyDownloadHeaders(res, download.headers);
  return res.send(Buffer.isBuffer(download.body) ? download.body : Buffer.from(download.body || ''));
}));

router.get('/mine', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  const cursor = trimmed(req.query.cursor, 500);
  let result = null;
  let loadError = false;

  try {
    result = await callJob(token, 'GET', myPostingsPath(cursor));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    loadError = true;
  }

  const jobs = collectionItems(result).map(decorateJob);
  const jobsMeta = collectionMeta(result, { offset: 0 });

  return res.render('jobs/mine', {
    title: 'My postings',
    loadError: loadError ? res.locals.t('states.load_error') : '',
    titleKey: 'jobs_t3.mine_title',
    activeNav: 'explore',
    jobs,
    jobsMeta,
    nextHref: jobsMeta.has_more && jobsMeta.cursor ? myPostingsHref(jobsMeta.cursor) : '',
    status: req.query.status || '',
    successMessage: statusMessage(req, req.query.status),
    errorMessage: statusErrorMessage(req, req.query.status),
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}));

router.get('/create', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  const rememberedErrors = recalledJobFormErrors(req);
  let jobForm = recalledJobForm(req);
  let currentUserId = null;
  try {
    currentUserId = profileUserId(await getRequestProfile(req, token));
  } catch {
    // Without the member's id, shared templates are offered but none can be deleted.
  }

  let templates = null;
  let templateLoaded = false;
  let templateLoadFailed = false;
  try {
    templates = await loadJobTemplates(token, currentUserId);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
  }

  // React applyTemplate: choosing a template fills the form, which the member
  // then checks and posts. A link (GET) keeps this working without JavaScript.
  const templateId = positiveInteger(req.query.template);
  if (templates !== null && templateId !== null) {
    try {
      const data = objectFrom(await callJob(token, 'GET', `/templates/${encodeURIComponent(templateId)}`)) || {};
      const template = data.template && typeof data.template === 'object' ? data.template : data;
      jobForm = { ...jobForm, ...jobFormFromTemplate(template) };
      templateLoaded = true;
    } catch (error) {
      if (redirectOnAuthError(error, res)) return undefined;
      templateLoadFailed = true;
    }
  }

  const templateMessage = jobTemplateMessage(req, req.query.status);
  const errors = rememberedErrors.length > 0 ? rememberedErrors : formErrors(req, req.query.status);
  if (errors.length === 0 && templateMessage.error) errors.push({ text: templateMessage.error });
  if (templateLoadFailed) {
    errors.push({ text: jobTranslation(req, 'govuk_alpha_jobs.posting.template_load_failed', 'That template could not be loaded.') });
  }

  return res.render('jobs/form', {
    title: 'Post an opportunity',
    titleKey: 'jobs_t3.create_title',
    activeNav: 'explore',
    formMode: 'create',
    formAction: '/jobs',
    jobForm,
    jobFormErrors: errors,
    // Field -> message, for the inline error on each field (GOV.UK error message).
    jobErr: jobFieldErrorMap(errors),
    pageHasErrors: errors.length > 0,
    jobFormNotice: templateLoaded
      ? jobTranslation(req, 'govuk_alpha_jobs.posting.template_loaded', 'Template loaded.')
      : templateMessage.success,
    jobTemplates: templates,
    companySizes: JOB_COMPANY_SIZES,
    salaryBenchmark: await salaryBenchmarkLine(req, token, jobForm && jobForm.title),
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}));

router.get('/alerts', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  let result = null;
  let loadError = false;

  try {
    result = await callJob(token, 'GET', '/alerts');
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    loadError = true;
  }

  return res.render('jobs/alerts', {
    title: 'Job alerts',
    titleKey: 'jobs_t4.title',
    activeNav: 'explore',
    alerts: collectionItems(result).map(decorateAlert),
    status: req.query.status || '',
    successMessage: alertSuccessMessage(req, req.query.status),
    errorMessage: alertErrorMessage(req, req.query.status),
    loadError,
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}));

router.get('/responses', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  let interviewsResult = null;
  let offersResult = null;
  let loadError = false;

  try {
    interviewsResult = await callJob(token, 'GET', '/my-interviews');
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    loadError = true;
  }

  try {
    offersResult = await callJob(token, 'GET', '/my-offers');
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    loadError = true;
  }

  return res.render('jobs/responses', {
    title: 'Interviews and offers',
    titleKey: 'govuk_alpha_jobs.responses.title',
    activeNav: 'explore',
    interviews: collectionItems(interviewsResult).map(interview => decorateInterview(interview, req, res)),
    offers: collectionItems(offersResult).map(offer => decorateOffer(offer, req)),
    status: req.query.status || '',
    successMessage: responseSuccessMessage(req, req.query.status),
    errorMessage: responseErrorMessage(req, req.query.status),
    loadError,
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}));

router.get('/employer-onboarding', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  let postingsResult = null;
  let loadError = false;

  try {
    postingsResult = await callJob(token, 'GET', '/my-postings?per_page=1');
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    if (error instanceof ApiError && error.status === 403) {
      return res.status(403).render('errors/403', { title: jobTranslation(req, 'govuk_alpha.error_pages.403_title', 'Forbidden') });
    }
    if (error instanceof ApiError && error.status === 429) {
      return res.status(429).render('errors/429', { title: jobTranslation(req, 'govuk_alpha.error_pages.429_title', 'Too many requests') });
    }
    loadError = true;
  }

  return res.render('jobs/onboarding', {
    title: 'Post your first opportunity',
    titleKey: 'govuk_alpha_jobs.onboarding.title',
    activeNav: 'explore',
    hasPosted: onboardingHasPosted(postingsResult),
    loadError
  });
}));

router.get('/employers/:employerId(\\d+)', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  const employerId = Number(req.params.employerId);
  let employerResult;

  try {
    employerResult = await getUserV2(token, employerId);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    if (error instanceof ApiError && error.status === 403) {
      return res.status(403).render('errors/403', { title: jobTranslation(req, 'govuk_alpha.error_pages.403_title', 'Forbidden') });
    }
    if (error instanceof ApiError && error.status === 404) {
      return res.status(404).render('errors/404', { title: jobTranslation(req, 'govuk_alpha.error_pages.404_title', 'Page not found') });
    }

    return res.status(503).render('errors/503', { title: jobTranslation(req, 'govuk_alpha.error_pages.503_title', 'Service unavailable') });
  }

  const employer = decorateEmployer(employerResult, employerId);
  if (!employer) {
    return res.status(404).render('errors/404', { title: jobTranslation(req, 'govuk_alpha.error_pages.404_title', 'Page not found') });
  }

  const jobParams = {
    user_id: employerId,
    status: 'open',
    limit: 50,
    sort: 'newest'
  };
  let jobsResult = null;
  let reviewsResult = null;
  let loadError = false;

  try {
    jobsResult = await getJobs(token, jobParams);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    loadError = true;
  }

  try {
    reviewsResult = await callJob(token, 'GET', `/employer-reviews/${encodeURIComponent(employerId)}`);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    loadError = true;
  }

  const openJobs = collectionItems(jobsResult).map(decorateJob);
  const employerReviews = reviewRowsFrom(reviewsResult);

  let viewerId = 0;
  try {
    viewerId = profileUserId(await getRequestProfile(req, token)) || 0;
  } catch {
    // Without the viewer's id the form is still offered; the API refuses a
    // self-review on its own.
  }
  const reviewStatus = trimmed(req.query.status);
  const refusals = typeof req.flash === 'function' ? req.flash('employerReviewRefusal') : [];

  return res.render('jobs/employer-brand', {
    canReview: viewerId !== employer.id,
    reviewDimensions: EMPLOYER_REVIEW_DIMENSIONS,
    csrfToken: req.csrfToken ? req.csrfToken() : '',
    reviewStatus,
    reviewSuccessMessage: localizedStatusMessage(req, reviewStatus, EMPLOYER_REVIEW_SUCCESS_MESSAGES, EMPLOYER_REVIEW_MESSAGE_KEYS),
    reviewErrorMessage: reviewStatus === 'review-failed' && refusals.length > 0 && trimmed(refusals[0])
      ? trimmed(refusals[0], 500)
      : localizedStatusMessage(req, reviewStatus, EMPLOYER_REVIEW_ERROR_MESSAGES, EMPLOYER_REVIEW_MESSAGE_KEYS),
    title: employer.name,
    activeNav: 'explore',
    employer,
    openJobs,
    openJobsMeta: employerOpenJobsMeta(jobsResult, openJobs),
    employerReviews,
    reviewStats: decorateReviewStats(reviewsResult, employerReviews),
    loadError
  });
}));

router.get('/bias-audit', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  const filters = biasAuditFilters(req.query);
  let result;
  let jobsResult = null;

  try {
    result = await callAdminJob(token, 'GET', biasAuditPath(filters));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    if (error instanceof ApiError && error.status === 403) {
      return res.status(403).render('errors/403', { title: jobTranslation(req, 'govuk_alpha.error_pages.403_title', 'Forbidden') });
    }
    if (error instanceof ApiError && error.status === 404) {
      return res.status(404).render('errors/404', { title: jobTranslation(req, 'govuk_alpha.error_pages.404_title', 'Page not found') });
    }
    if (error instanceof ApiError && error.status === 429) {
      return res.status(429).render('errors/429', { title: jobTranslation(req, 'govuk_alpha.error_pages.429_title', 'Too many requests') });
    }

    return res.status(503).render('errors/503', { title: jobTranslation(req, 'govuk_alpha.error_pages.503_title', 'Service unavailable') });
  }

  try {
    jobsResult = await callAdminJob(token, 'GET', '/?limit=200');
  } catch {
    // The report remains useful when the optional filter choices cannot load.
  }

  const jobs = collectionItems(jobsResult)
    .map((job) => ({ id: positiveInteger(job.id), title: trimmed(job.title, 255) }))
    .filter((job) => job.id && job.title)
    .sort((left, right) => left.title.localeCompare(right.title, getRequestIntlLocale()));

  return res.render('jobs/bias-audit', {
    title: 'Hiring bias audit',
    titleKey: 'govuk_alpha_jobs.bias_audit.title',
    activeNav: 'admin',
    filters,
    jobs,
    report: decorateBiasReport(result, req)
  });
}));

router.get('/talent-search', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  const filters = talentSearchFilters(req.query);
  let result;

  try {
    result = await callJob(token, 'GET', talentSearchPath(filters));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    if (error instanceof ApiError && error.status === 403) {
      return res.status(403).render('errors/403', { title: jobTranslation(req, 'govuk_alpha.error_pages.403_title', 'Forbidden') });
    }
    if (error instanceof ApiError && error.status === 404) {
      return res.status(404).render('errors/404', { title: jobTranslation(req, 'govuk_alpha.error_pages.404_title', 'Page not found') });
    }
    if (error instanceof ApiError && error.status === 429) {
      return res.status(429).render('errors/429', { title: jobTranslation(req, 'govuk_alpha.error_pages.429_title', 'Too many requests') });
    }

    return res.status(503).render('errors/503', { title: jobTranslation(req, 'govuk_alpha.error_pages.503_title', 'Service unavailable') });
  }

  const candidates = collectionItems(result).map((candidate) => decorateCandidate(candidate, req));
  const meta = talentSearchMeta(result, filters, candidates.length);

  return res.render('jobs/talent-search', {
    title: 'Find candidates',
    titleKey: 'govuk_alpha_jobs.talent.title',
    activeNav: 'explore',
    filters,
    candidates,
    meta,
    hasSearched: talentHasSearched(filters)
  });
}));

router.get('/talent-search/:candidateId(\\d+)', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  const candidateId = Number(req.params.candidateId);
  let result;

  try {
    result = await callJob(token, 'GET', `/talent-search/${encodeURIComponent(candidateId)}`);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    if (error instanceof ApiError && error.status === 403) {
      return res.status(403).render('errors/403', { title: jobTranslation(req, 'govuk_alpha.error_pages.403_title', 'Forbidden') });
    }
    if (error instanceof ApiError && error.status === 404) {
      return res.status(404).render('errors/404', { title: jobTranslation(req, 'govuk_alpha.error_pages.404_title', 'Page not found') });
    }
    if (error instanceof ApiError && error.status === 429) {
      return res.status(429).render('errors/429', { title: jobTranslation(req, 'govuk_alpha.error_pages.429_title', 'Too many requests') });
    }

    return res.status(503).render('errors/503', { title: jobTranslation(req, 'govuk_alpha.error_pages.503_title', 'Service unavailable') });
  }

  const candidate = objectFrom(result);
  if (!candidate) {
    return res.status(404).render('errors/404', { title: jobTranslation(req, 'govuk_alpha.error_pages.404_title', 'Page not found') });
  }

  const authoredName = trimmed(candidate.name || candidate.display_name || candidate.full_name, 255);
  const decorated = decorateCandidate(candidate, req);
  return res.render('jobs/talent-profile', {
    title: authoredName || 'Candidate profile',
    titleKey: authoredName ? undefined : 'govuk_alpha_jobs.talent.profile_title',
    activeNav: 'explore',
    candidate: decorated
  });
}));

router.get('/:id(\\d+)/applications/export.csv', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  const id = Number(req.params.id);
  let csv;

  try {
    csv = await callJob(token, 'GET', `/${encodeURIComponent(id)}/applications/export-csv`);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    return redirectTo(res, statusRedirect(`/jobs/${id}/applications`, 'export-failed'));
  }

  const filename = `job_${id}_applications_${timestampForFilename()}.csv`;

  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Cache-Control': 'no-cache, no-store, must-revalidate',
    Pragma: 'no-cache'
  });

  return res.send(typeof csv === 'string' ? csv : String(csv || ''));
}));

router.get('/:id(\\d+)/analytics', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  const id = Number(req.params.id);
  let jobResult;
  let analyticsResult;
  let predictionsResult = null;

  try {
    jobResult = await getJob(token, id);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    if (error instanceof ApiError && error.status === 403) {
      return res.status(403).render('errors/403', { title: jobTranslation(req, 'govuk_alpha.error_pages.403_title', 'Forbidden') });
    }
    if (error instanceof ApiError && error.status === 404) {
      return res.status(404).render('errors/404', { title: jobTranslation(req, 'govuk_alpha.error_pages.404_title', 'Page not found') });
    }

    return res.status(503).render('errors/503', { title: jobTranslation(req, 'govuk_alpha.error_pages.503_title', 'Service unavailable') });
  }

  const job = dataFrom(jobResult);
  if (!job || typeof job !== 'object' || !job.id) {
    return res.status(404).render('errors/404', { title: jobTranslation(req, 'govuk_alpha.error_pages.404_title', 'Page not found') });
  }

  try {
    analyticsResult = await callJob(token, 'GET', `/${encodeURIComponent(id)}/analytics`);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    if (error instanceof ApiError && error.status === 403) {
      return res.status(403).render('errors/403', { title: jobTranslation(req, 'govuk_alpha.error_pages.403_title', 'Forbidden') });
    }
    if (error instanceof ApiError && error.status === 404) {
      return res.status(404).render('errors/404', { title: jobTranslation(req, 'govuk_alpha.error_pages.404_title', 'Page not found') });
    }
    if (error instanceof ApiError && error.status === 429) {
      return res.status(429).render('errors/429', { title: jobTranslation(req, 'govuk_alpha.error_pages.429_title', 'Too many requests') });
    }

    return res.status(503).render('errors/503', { title: jobTranslation(req, 'govuk_alpha.error_pages.503_title', 'Service unavailable') });
  }

  try {
    predictionsResult = await callJob(token, 'GET', `/${encodeURIComponent(id)}/predictions`);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
  }

  return res.render('jobs/analytics', {
    title: 'Opportunity analytics',
    titleKey: 'govuk_alpha_jobs.analytics.title',
    activeNav: 'explore',
    job: decorateJob(job),
    analytics: decorateAnalytics(analyticsResult, req),
    predictions: decoratePredictions(predictionsResult)
  });
}));

router.get('/:id(\\d+)/edit', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  const id = Number(req.params.id);
  let result;
  let profileResult;

  try {
    [result, profileResult] = await Promise.all([
      getJob(token, id),
      getRequestProfile(req, token)
    ]);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    if (error instanceof ApiError && error.status === 403) {
      return res.status(403).render('errors/403', { title: jobTranslation(req, 'govuk_alpha.error_pages.403_title', 'Forbidden') });
    }
    if (error instanceof ApiError && error.status === 404) {
      return res.status(404).render('errors/404', { title: jobTranslation(req, 'govuk_alpha.error_pages.404_title', 'Page not found') });
    }

    return res.status(503).render('errors/503', { title: jobTranslation(req, 'govuk_alpha.error_pages.503_title', 'Service unavailable') });
  }

  const job = dataFrom(result);
  if (!job || typeof job !== 'object' || !job.id) {
    return res.status(404).render('errors/404', { title: jobTranslation(req, 'govuk_alpha.error_pages.404_title', 'Page not found') });
  }

  if (jobOwnerId(job) !== profileUserId(profileResult)) {
    return res.status(403).render('errors/403', { title: jobTranslation(req, 'govuk_alpha.error_pages.403_title', 'Forbidden') });
  }

  const rememberedErrors = recalledJobFormErrors(req);
  let templates = null;
  try {
    templates = await loadJobTemplates(token, profileUserId(profileResult));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
  }
  const templateMessage = jobTemplateMessage(req, req.query.status);
  const errors = rememberedErrors.length > 0 ? rememberedErrors : formErrors(req, req.query.status);
  if (errors.length === 0 && templateMessage.error) errors.push({ text: templateMessage.error });
  const editForm = { ...jobFormForEdit(job), ...recalledJobForm(req) };
  return res.render('jobs/form', {
    title: 'Edit opportunity',
    titleKey: 'jobs_t3.edit_title',
    activeNav: 'explore',
    formMode: 'edit',
    formAction: `/jobs/${id}/update`,
    jobForm: editForm,
    jobFormErrors: errors,
    // Field -> message, for the inline error on each field (GOV.UK error message).
    jobErr: jobFieldErrorMap(errors),
    pageHasErrors: errors.length > 0,
    jobFormNotice: templateMessage.success,
    // On edit only "save as template" is offered; loading one would overwrite the advert.
    jobTemplates: templates,
    companySizes: JOB_COMPANY_SIZES,
    salaryBenchmark: await salaryBenchmarkLine(req, token, editForm.title),
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}));

router.get('/:id(\\d+)/pipeline', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  const id = Number(req.params.id);
  let jobResult;
  let applicationsResult;

  try {
    jobResult = await getJob(token, id);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    if (error instanceof ApiError && error.status === 403) {
      return res.status(403).render('errors/403', { title: jobTranslation(req, 'govuk_alpha.error_pages.403_title', 'Forbidden') });
    }
    if (error instanceof ApiError && error.status === 404) {
      return res.status(404).render('errors/404', { title: jobTranslation(req, 'govuk_alpha.error_pages.404_title', 'Page not found') });
    }

    return res.status(503).render('errors/503', { title: jobTranslation(req, 'govuk_alpha.error_pages.503_title', 'Service unavailable') });
  }

  const job = dataFrom(jobResult);
  if (!job || typeof job !== 'object' || !job.id) {
    return res.status(404).render('errors/404', { title: jobTranslation(req, 'govuk_alpha.error_pages.404_title', 'Page not found') });
  }

  try {
    applicationsResult = await callJob(token, 'GET', `/${encodeURIComponent(id)}/applications`);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    if (error instanceof ApiError && error.status === 403) {
      return res.status(403).render('errors/403', { title: jobTranslation(req, 'govuk_alpha.error_pages.403_title', 'Forbidden') });
    }
    if (error instanceof ApiError && error.status === 404) {
      return res.status(404).render('errors/404', { title: jobTranslation(req, 'govuk_alpha.error_pages.404_title', 'Page not found') });
    }
    if (error instanceof ApiError && error.status === 429) {
      return res.status(429).render('errors/429', { title: jobTranslation(req, 'govuk_alpha.error_pages.429_title', 'Too many requests') });
    }

    return res.status(503).render('errors/503', { title: jobTranslation(req, 'govuk_alpha.error_pages.503_title', 'Service unavailable') });
  }

  // The owner gets the interview, offer and team tools (the API refuses them to
  // anyone else); hiring-team members still get scorecards, bulk moves and the log.
  let profileResult = null;
  try {
    profileResult = await getRequestProfile(req, token);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
  }
  const isOwner = jobOwnerId(job) > 0 && jobOwnerId(job) === profileUserId(profileResult);
  const applications = collectionItems(applicationsResult).map((application) => {
    const decorated = decorateApplicant(application, req);
    return {
      ...decorated,
      canScheduleInterview: isOwner && JOB_INTERVIEW_FROM_STAGES.includes(decorated.status),
      canSendOffer: isOwner && JOB_OFFER_FROM_STAGES.includes(decorated.status)
    };
  });

  return res.render('jobs/pipeline', {
    title: 'Application pipeline',
    titleKey: 'govuk_alpha_jobs.pipeline.title',
    activeNav: 'explore',
    job: decorateJob(job),
    isOwner,
    bulkStageOptions: JOB_BULK_STAGES.map((stage) => ({
      value: stage,
      label: translateStatusMessage(req, `govuk_alpha_jobs.stage.${stage}`, JOB_APPLICATION_LABELS[stage] || stage)
    })),
    pipelineColumns: groupPipeline(applications, req),
    hasApplications: applications.length > 0,
    status: req.query.status || '',
    successMessage: pipelineSuccessMessage(req, req.query.status),
    errorMessage: pipelineErrorMessage(req, req.query.status),
    statusOptions: JOB_PIPELINE_COLUMNS.map((status) => ({
      value: status,
      label: translateStatusMessage(
        req,
        `govuk_alpha_jobs.stage.${status}`,
        JOB_PIPELINE_LABELS[status] || status
      )
    })),
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}));

router.get('/:id(\\d+)/applications', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  const id = Number(req.params.id);
  let jobResult;
  let applicationsResult = null;
  let analyticsResult = null;

  try {
    jobResult = await getJob(token, id);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    if (error instanceof ApiError && error.status === 403) {
      return res.status(403).render('errors/403', { title: jobTranslation(req, 'govuk_alpha.error_pages.403_title', 'Forbidden') });
    }
    if (error instanceof ApiError && error.status === 404) {
      return res.status(404).render('errors/404', { title: jobTranslation(req, 'govuk_alpha.error_pages.404_title', 'Page not found') });
    }

    return res.status(503).render('errors/503', { title: jobTranslation(req, 'govuk_alpha.error_pages.503_title', 'Service unavailable') });
  }

  const job = dataFrom(jobResult);
  if (!job || typeof job !== 'object' || !job.id) {
    return res.status(404).render('errors/404', { title: jobTranslation(req, 'govuk_alpha.error_pages.404_title', 'Page not found') });
  }

  try {
    applicationsResult = await callJob(token, 'GET', `/${encodeURIComponent(id)}/applications`);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    if (error instanceof ApiError && error.status === 403) {
      return res.status(403).render('errors/403', { title: jobTranslation(req, 'govuk_alpha.error_pages.403_title', 'Forbidden') });
    }
    if (error instanceof ApiError && error.status === 404) {
      return res.status(404).render('errors/404', { title: jobTranslation(req, 'govuk_alpha.error_pages.404_title', 'Page not found') });
    }
    return res.status(503).render('errors/503', { title: jobTranslation(req, 'govuk_alpha.error_pages.503_title', 'Service unavailable') });
  }

  try {
    analyticsResult = await callJob(token, 'GET', `/${encodeURIComponent(id)}/analytics`);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
  }

  return res.render('jobs/applicants', {
    title: 'Applications',
    titleKey: 'jobs_t3.applicants_title',
    activeNav: 'explore',
    job: decorateJob(job),
    applications: collectionItems(applicationsResult).map((application) => decorateApplicant(
      application,
      req,
      'jobs_t3.applicant_anonymous'
    )),
    analytics: analyticsFrom(analyticsResult),
    status: req.query.status || '',
    successMessage: applicantSuccessMessage(req, req.query.status),
    errorMessage: applicantErrorMessage(req, req.query.status),
    statusOptions: JOB_APPLICANT_STAGE_OPTIONS.map((status) => ({
      value: status,
      label: translateStatusMessage(
        req,
        `jobs_t2.app_status_${status}`,
        JOB_APPLICATION_LABELS[status] || statusTitle(status)
      )
    })),
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}));

router.get('/:id(\\d+)/qualified', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  const id = Number(req.params.id);
  let qualificationResult;

  try {
    qualificationResult = await callJob(token, 'GET', `/${encodeURIComponent(id)}/qualified`);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    if (error instanceof ApiError && error.status === 403) {
      return res.status(403).render('errors/403', { title: jobTranslation(req, 'govuk_alpha.error_pages.403_title', 'Forbidden') });
    }
    if (error instanceof ApiError && error.status === 404) {
      return res.status(404).render('errors/404', { title: jobTranslation(req, 'govuk_alpha.error_pages.404_title', 'Page not found') });
    }
    if (error instanceof ApiError && error.status === 429) {
      return res.status(429).render('errors/429', { title: jobTranslation(req, 'govuk_alpha.error_pages.429_title', 'Too many requests') });
    }

    return res.status(503).render('errors/503', { title: jobTranslation(req, 'govuk_alpha.error_pages.503_title', 'Service unavailable') });
  }

  const qualification = decorateQualification(qualificationResult, req);
  if (!qualification) {
    return res.status(404).render('errors/404', { title: jobTranslation(req, 'govuk_alpha.error_pages.404_title', 'Page not found') });
  }

  return res.render('jobs/qualification', {
    title: 'Am I qualified?',
    titleKey: 'govuk_alpha_jobs.qualification.title',
    activeNav: 'explore',
    qualification
  });
}));

router.get('/:id(\\d+)', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  let result;
  let profileResult = null;
  let matchResult = null;

  try {
    result = await getJob(token, req.params.id);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    if (error instanceof ApiError && error.status === 404) {
      return res.status(404).render('errors/404', { title: jobTranslation(req, 'govuk_alpha.error_pages.404_title', 'Page not found') });
    }

    return res.status(503).render('errors/503', { title: jobTranslation(req, 'govuk_alpha.error_pages.503_title', 'Service unavailable') });
  }

  const job = dataFrom(result);
  if (!job || typeof job !== 'object' || !job.id) {
    return res.status(404).render('errors/404', { title: jobTranslation(req, 'govuk_alpha.error_pages.404_title', 'Page not found') });
  }

  try {
    // 🔴 Previously called the user lookup with no id, which requested
    // /api/v2/users/undefined on every authenticated job view (a guaranteed 404,
    // swallowed here), so the owner fallback never matched and a real owner saw
    // no edit/manage controls. getRequestProfile returns the current member's
    // profile, like the edit route above.
    profileResult = await getRequestProfile(req, token);
  } catch {
    // The detail remains usable if the secondary owner lookup is unavailable.
  }

  if (skillsFrom(job).length > 0) {
    try {
      matchResult = await callJob(token, 'GET', `/${encodeURIComponent(job.id)}/match`);
    } catch {
      // Skills matching is optional and may be disabled for the tenant.
    }
  }

  const decorated = {
    ...decorateJob(job),
    isOwner: checked(job.is_owner || job.isOwner)
      || (jobOwnerId(job) > 0 && jobOwnerId(job) === profileUserId(profileResult))
  };
  const applicationValues = recalledJobApplication(req, decorated.id);
  const savedProfile = !decorated.isOwner && !decorated.hasApplied ? await loadSavedProfile(token) : null;
  // Other open jobs in the same category (React SimilarJobs): Laravel takes
  // category, exclude and status. Optional — a failure only hides the section.
  let similarJobs = [];
  if (trimmed(job.category) && token) {
    try {
      const similarQuery = new URLSearchParams({ category: trimmed(job.category), per_page: '5', exclude: String(job.id), status: 'open' });
      const similarResult = await callJob(token, 'GET', `?${similarQuery.toString()}`);
      const rows = dataFrom(similarResult);
      similarJobs = (Array.isArray(rows) ? rows : (Array.isArray(rows?.items) ? rows.items : []))
        .filter((row) => row && row.id && Number(row.id) !== Number(job.id))
        .slice(0, 4)
        .map((row) => ({ id: row.id, title: trimmed(row.title), organisation: trimmed(row.organization?.name || row.organization_name) }));
    } catch (error) {
      if (redirectOnAuthError(error, res)) return undefined;
    }
  }
  return res.render('jobs/detail', {
    ...await detailTranslationLocals(req, res, token, job, detailTranslation),
    similarJobs,
    title: decorated.title,
    activeNav: 'explore',
    job: decorated,
    jobMatch: dataFrom(matchResult),
    applicationValues,
    savedProfile,
    // A message the member typed and had refused wins over the saved one.
    coverLetterValue: applicationValues.cover_letter !== undefined
      ? applicationValues.cover_letter
      : ((!savedProfile?.isOff && savedProfile?.coverText) || ''),
    cvSkills: recalledCvSkills(req, decorated.id),
    status: req.query.status || '',
    successMessage: statusMessage(req, req.query.status),
    errorMessage: actionErrorMessage(req, req.query.status),
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}));

router.post('/', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const intent = trimmed(req.body.intent, 40);
  // "Go back and change it" from the duplicate-advert page.
  if (intent === 'edit') {
    rememberJobForm(req, req.body);
    return redirectTo(res, '/jobs/create');
  }
  if (intent === 'save_template') {
    return saveJobTemplate(req, res, token, '/jobs/create');
  }

  const payload = jobFormPayload(req.body);
  if (payload === null) {
    rememberJobForm(req, req.body);
    return redirectTo(res, statusRedirect('/jobs/create', 'title-required'));
  }
  if (jobNumbersInvalid(req.body)) {
    rememberJobForm(req, req.body);
    return redirectTo(res, statusRedirect('/jobs/create', 'create-failed'));
  }
  if (readDate(req.body, 'deadline').error) {
    rememberJobForm(req, req.body, [jobDeadlineInvalidError(req)]);
    return redirectTo(res, '/jobs/create');
  }

  // React warns about a similar open or draft advert before posting. Without
  // JavaScript that is a page of its own, carrying the whole form forward. The
  // check is advisory: if it is unavailable, posting carries on.
  if (!lastCheckbox(req.body.confirm_duplicate)) {
    let duplicates = [];
    try {
      const data = objectFrom(await callJob(token, 'POST', '/check-duplicate', { title: payload.title })) || {};
      duplicates = (Array.isArray(data.duplicates) ? data.duplicates : [])
        .filter((row) => row && typeof row === 'object' && positiveInteger(row.id))
        .map((row) => ({
          id: positiveInteger(row.id),
          title: trimmed(row.title, 255),
          statusTranslationKey: JOB_POSTING_STATUS_LABELS[row.status] ? `jobs_t3.status_${row.status}` : ''
        }));
    } catch (error) {
      if (redirectOnAuthError(error, res)) return undefined;
    }
    if (duplicates.length > 0) {
      return res.render('jobs/duplicate', {
        title: jobTranslation(req, 'govuk_alpha_jobs.posting.duplicate_title', 'A similar opportunity already exists'),
        activeNav: 'explore',
        duplicates,
        replayFields: jobFormReplayFields(req.body),
        csrfToken: req.csrfToken ? req.csrfToken() : ''
      });
    }
  }

  let result;
  try {
    result = await callJob(token, 'POST', '', payload);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    const fallback = fallbackTranslator('jobs_t3.error_generic');
    rememberJobForm(req, req.body, apiJobFormErrors(error, fallback));
    return redirectTo(res, statusRedirect('/jobs/create', 'create-failed'));
  }

  const id = resultId(result);
  return redirectTo(res, id ? jobRedirect(id, 'created') : statusRedirect('/jobs/mine', 'created'));
}));

router.post('/:id(\\d+)/update', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const id = Number(req.params.id);
  if (trimmed(req.body.intent, 40) === 'save_template') {
    return saveJobTemplate(req, res, token, `/jobs/${id}/edit`);
  }
  const payload = jobFormPayload(req.body);
  if (payload === null) {
    rememberJobForm(req, req.body);
    return redirectTo(res, statusRedirect(`/jobs/${id}/edit`, 'title-required'));
  }
  if (jobNumbersInvalid(req.body)) {
    rememberJobForm(req, req.body);
    return redirectTo(res, statusRedirect(`/jobs/${id}/edit`, 'update-failed'));
  }
  if (readDate(req.body, 'deadline').error) {
    rememberJobForm(req, req.body, [jobDeadlineInvalidError(req)]);
    return redirectTo(res, `/jobs/${id}/edit`);
  }

  try {
    await callJob(token, 'PUT', `/${encodeURIComponent(id)}`, payload);
    return redirectTo(res, jobRedirect(id, 'updated'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    const fallback = fallbackTranslator('jobs_t3.error_generic');
    rememberJobForm(req, req.body, apiJobFormErrors(error, fallback));
    return redirectTo(res, statusRedirect(`/jobs/${id}/edit`, 'update-failed'));
  }
}));

// DELETE /v2/jobs/templates/{id}: the API deletes only the caller's own template.
router.post('/templates/:templateId(\\d+)/delete', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  try {
    await callJob(token, 'DELETE', `/templates/${encodeURIComponent(req.params.templateId)}`);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    return redirectTo(res, statusRedirect('/jobs/create', 'template-delete-failed'));
  }
  return redirectTo(res, statusRedirect('/jobs/create', 'template-deleted'));
}));

router.post('/:id(\\d+)/delete', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const id = Number(req.params.id);
  try {
    await callJob(token, 'DELETE', `/${encodeURIComponent(id)}`);
    return redirectTo(res, statusRedirect('/jobs/mine', 'deleted'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    return redirectTo(res, statusRedirect('/jobs/mine', 'delete-failed'));
  }
}));

router.post('/:id(\\d+)/renew', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const id = Number(req.params.id);
  try {
    // The owner picks how long (React's renew dialog); Laravel accepts 1-90.
    const days = [7, 14, 30, 60, 90].includes(Number(req.body.days)) ? Number(req.body.days) : 30;
    const saved = dataFrom(await callJob(token, 'POST', `/${encodeURIComponent(id)}/renew`, { days }));
    // As when reopening: under job moderation it may go back for approval first.
    const heldForReview = saved && typeof saved === 'object' && saved.status === 'draft';
    return redirectTo(res, jobRedirect(id, heldForReview ? 'reopen-pending-review' : 'renewed'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    rememberRefusalForPage(req, `/jobs/${id}`, error);
    return redirectTo(res, jobRedirect(id, 'renew-failed'));
  }
}));

// Close, fill or reopen a vacancy — the same PUT /v2/jobs/{id} { status } React's
// JobOwnerBanner sends. The API checks ownership. Under job moderation a reopen
// is stored as a draft awaiting review (JobVacancyService F-211), so the
// returned vacancy decides which confirmation the owner sees.
async function changeJobStatus(req, res, status) {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const id = Number(req.params.id);
  try {
    const result = await callJob(token, 'PUT', '/' + encodeURIComponent(id), { status });
    if (status !== 'open') return redirectTo(res, jobRedirect(id, status));
    const saved = dataFrom(result);
    const heldForReview = saved && typeof saved === 'object' && saved.status === 'draft';
    return redirectTo(res, jobRedirect(id, heldForReview ? 'reopen-pending-review' : 'reopened'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    return redirectTo(res, jobRedirect(id, 'status-change-failed'));
  }
}

router.post('/:id(\\d+)/close', asyncRoute(async (req, res) => changeJobStatus(req, res, 'closed')));
router.post('/:id(\\d+)/fill', asyncRoute(async (req, res) => changeJobStatus(req, res, 'filled')));
router.post('/:id(\\d+)/reopen', asyncRoute(async (req, res) => changeJobStatus(req, res, 'open')));

router.post('/:id(\\d+)/apply', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const id = Number(req.params.id);
  const payload = { message: trimmed(req.body.cover_letter, 5000) };
  const file = uploadedFile(req, 'cv');
  const cvErrorStatus = jobCvErrorStatus(file);

  if (cvErrorStatus) {
    rememberJobApplication(req, id, req.body);
    await removeUploadedFile(file);
    return redirectTo(res, jobRedirect(id, cvErrorStatus));
  }

  let result;
  try {
    if (file) {
      const buffer = await fs.readFile(file.filepath);
      result = await uploadJobApplication(token, id, {
        ...payload,
        file: {
          buffer,
          filename: file.originalFilename || file.newFilename || 'cv',
          contentType: file.mimetype || 'application/octet-stream',
          size: file.size
        }
      });
    } else {
      result = await callJob(token, 'POST', `/${encodeURIComponent(id)}/apply`, payload);
    }
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    rememberJobApplication(req, id, req.body);
    await removeUploadedFile(file);
    // e.g. "you have already applied" or a cover message the employer requires.
    rememberClientRefusal(req, 'job-apply', error);
    return redirectTo(res, jobRedirect(id, 'apply-failed'));
  }

  // The application is in. Both follow-ups below swallow their own failures.
  let status = 'applied';
  try {
    if (checkedOne(req.body.remember_message) && payload.message) {
      status = await rememberCoverMessage(token, payload.message);
    }
    if (file) {
      await rememberCvSkills(req, token, id, resultId(result));
    }
  } finally {
    await removeUploadedFile(file);
  }
  return redirectTo(res, jobRedirect(id, status));
}));

// Delete the message kept for future applications. An empty message does that.
// Deletes the message kept for the next application, from "My applications" or from the
// form to apply (job_id). What was typed in that form is not lost with it.
router.post('/saved-message/delete', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const jobId = /^[1-9]\d{0,9}$/.test(String(req.body?.job_id || '')) ? Number(req.body.job_id) : null;
  const backTo = (status) => redirectTo(res, jobId ? jobRedirect(jobId, status) : statusRedirect('/jobs/applications', status));
  const typed = trimmed(req.body?.cover_letter, 5000);
  // Browsers send line breaks as CRLF.
  const plain = (text) => String(text || '').replace(/\r\n/g, '\n');
  const isSavedText = jobId && typed ? plain((await loadSavedProfile(token))?.coverText) === plain(typed) : false;
  try {
    await callJob(token, 'PUT', '/saved-profile', { headline: '', cover_text: '' });
    if (jobId && typed && !isSavedText) rememberJobApplication(req, jobId, req.body);
    return backTo('message-deleted');
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    if (jobId && typed) rememberJobApplication(req, jobId, req.body);
    return backTo('message-delete-failed');
  }
}));

// Quick apply (React ApplySection): send the member's saved cover message as it
// stands. The message is read again here rather than trusted from the form.
router.post('/:id(\\d+)/quick-apply', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const id = Number(req.params.id);
  const savedProfile = await loadSavedProfile(token);
  if (!savedProfile?.coverText || savedProfile.isOff) {
    return redirectTo(res, jobRedirect(id, 'apply-failed'));
  }

  try {
    await callJob(token, 'POST', `/${encodeURIComponent(id)}/apply`, { message: savedProfile.coverText });
    return redirectTo(res, jobRedirect(id, 'applied'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    rememberClientRefusal(req, 'job-apply', error);
    return redirectTo(res, jobRedirect(id, 'apply-failed'));
  }
}));

// Interview calendar file (React InlineInterviewCard / MyApplicationsPage).
router.get('/interviews/:interviewId(\\d+)/calendar.ics', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  let download;
  try {
    download = await callJobDownload(token, `/interviews/${encodeURIComponent(Number(req.params.interviewId))}/calendar`);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    return redirectTo(res, statusRedirect('/jobs/responses', 'calendar-failed'));
  }

  applyDownloadHeaders(res, download.headers || {});
  if (!res.get('content-type')) res.set('content-type', 'text/calendar; charset=utf-8');
  if (!res.get('content-disposition')) res.set('content-disposition', 'attachment; filename="interview.ics"');
  return res.status(download.status || 200).send(download.body);
}));

// "Download my data" for job applications (React MyApplicationsPage).
router.get('/applications/export.json', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  let data;
  try {
    data = dataFrom(await callJob(token, 'GET', '/gdpr-export'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    return redirectTo(res, statusRedirect('/jobs/applications', 'export-failed'));
  }

  res.set('Cache-Control', 'private, no-store');
  res.set('Content-Type', 'application/json; charset=utf-8');
  res.set('Content-Disposition', 'attachment; filename="my-job-data.json"');
  return res.status(200).send(JSON.stringify(data ?? {}, null, 2));
}));

// Write an employer review (React EmployerBrandPage).
router.post('/employers/:employerId(\\d+)/reviews', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const employerId = Number(req.params.employerId);
  const back = `/jobs/employers/${employerId}`;
  const payload = employerReviewPayload(employerId, req.body || {});
  if (!payload) {
    return redirectTo(res, statusRedirect(back, 'review-rating-required'));
  }

  try {
    await callJob(token, 'POST', '/employer-reviews', payload);
    return redirectTo(res, statusRedirect(back, 'review-saved'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    const reason = apiRefusalReason(error);
    if (reason && typeof req.flash === 'function') req.flash('employerReviewRefusal', reason);
    return redirectTo(res, statusRedirect(back, 'review-failed'));
  }
}));

router.post('/:id(\\d+)/save', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const id = Number(req.params.id);
  try {
    await callJob(token, 'POST', `/${encodeURIComponent(id)}/save`);
    return redirectTo(res, bookmarkRedirect(id, req.body.from, 'saved'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    return redirectTo(res, bookmarkRedirect(id, req.body.from, 'save-failed'));
  }
}));

router.post('/:id(\\d+)/unsave', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const id = Number(req.params.id);
  try {
    await callJob(token, 'DELETE', `/${encodeURIComponent(id)}/save`);
    return redirectTo(res, bookmarkRedirect(id, req.body.from, 'unsaved'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    return redirectTo(res, bookmarkRedirect(id, req.body.from, 'save-failed'));
  }
}));

router.post('/:id(\\d+)/applications/:appId(\\d+)/status', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const id = Number(req.params.id);
  const appId = Number(req.params.appId);
  try {
    await callJob(token, 'PUT', `/applications/${encodeURIComponent(appId)}`, applicationStatusPayload(req.body));
    return redirectTo(res, statusRedirect(`/jobs/${id}/applications`, 'status-updated'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    return redirectTo(res, statusRedirect(`/jobs/${id}/applications`, 'status-failed'));
  }
}));

router.post('/applications/:appId(\\d+)/withdraw', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const appId = Number(req.params.appId);
  try {
    await callJob(token, 'PUT', `/applications/${encodeURIComponent(appId)}`, { status: 'withdrawn' });
    return redirectTo(res, statusRedirect('/jobs/applications', 'withdrawn'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    return redirectTo(res, statusRedirect('/jobs/applications', 'withdraw-failed'));
  }
}));

router.post('/alerts', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  try {
    await callJob(token, 'POST', '/alerts', alertPayload(req.body));
    return redirectTo(res, statusRedirect('/jobs/alerts', 'alert-created'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    rememberRefusalForPage(req, '/jobs/alerts', error);
    return redirectTo(res, statusRedirect('/jobs/alerts', 'alert-failed'));
  }
}));

router.post('/alerts/:alertId(\\d+)/pause', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const alertId = Number(req.params.alertId);
  try {
    await callJob(token, 'PUT', `/alerts/${encodeURIComponent(alertId)}/unsubscribe`);
    return redirectTo(res, statusRedirect('/jobs/alerts', 'alert-paused'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    rememberRefusalForPage(req, '/jobs/alerts', error);
    return redirectTo(res, statusRedirect('/jobs/alerts', 'alert-failed'));
  }
}));

router.post('/alerts/:alertId(\\d+)/resume', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const alertId = Number(req.params.alertId);
  try {
    await callJob(token, 'PUT', `/alerts/${encodeURIComponent(alertId)}/resubscribe`);
    return redirectTo(res, statusRedirect('/jobs/alerts', 'alert-resumed'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    rememberRefusalForPage(req, '/jobs/alerts', error);
    return redirectTo(res, statusRedirect('/jobs/alerts', 'alert-failed'));
  }
}));

router.post('/alerts/:alertId(\\d+)/delete', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const alertId = Number(req.params.alertId);
  try {
    await callJob(token, 'DELETE', `/alerts/${encodeURIComponent(alertId)}`);
    return redirectTo(res, statusRedirect('/jobs/alerts', 'alert-deleted'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    rememberRefusalForPage(req, '/jobs/alerts', error);
    return redirectTo(res, statusRedirect('/jobs/alerts', 'alert-failed'));
  }
}));

router.post('/interviews/:interviewId(\\d+)/accept', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const interviewId = Number(req.params.interviewId);
  try {
    await callJob(token, 'PUT', `/interviews/${encodeURIComponent(interviewId)}/accept`, notePayload(req.body));
    return redirectTo(res, statusRedirect('/jobs/responses', 'interview-accepted'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    rememberRefusalForPage(req, '/jobs/responses', error);
    return redirectTo(res, statusRedirect('/jobs/responses', 'interview-failed'));
  }
}));

router.post('/interviews/:interviewId(\\d+)/decline', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());
  if (confirmFirst(req, res, 'decline_interview', { cancelHref: '/jobs/responses', button: 'govuk_alpha_jobs.responses.decline_interview' })) return undefined;

  const interviewId = Number(req.params.interviewId);
  try {
    await callJob(token, 'PUT', `/interviews/${encodeURIComponent(interviewId)}/decline`, notePayload(req.body));
    return redirectTo(res, statusRedirect('/jobs/responses', 'interview-declined'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    rememberRefusalForPage(req, '/jobs/responses', error);
    return redirectTo(res, statusRedirect('/jobs/responses', 'interview-failed'));
  }
}));

router.post('/offers/:offerId(\\d+)/accept', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const offerId = Number(req.params.offerId);
  try {
    await callJob(token, 'PUT', `/offers/${encodeURIComponent(offerId)}/accept`);
    return redirectTo(res, statusRedirect('/jobs/responses', 'offer-accepted'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    rememberRefusalForPage(req, '/jobs/responses', error);
    return redirectTo(res, statusRedirect('/jobs/responses', 'offer-failed'));
  }
}));

router.post('/offers/:offerId(\\d+)/reject', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const offerId = Number(req.params.offerId);
  try {
    await callJob(token, 'PUT', `/offers/${encodeURIComponent(offerId)}/reject`);
    return redirectTo(res, statusRedirect('/jobs/responses', 'offer-rejected'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    rememberRefusalForPage(req, '/jobs/responses', error);
    return redirectTo(res, statusRedirect('/jobs/responses', 'offer-failed'));
  }
}));

// ---------------------------------------------------------------------------
// Employer hiring tools — parity with React JobKanbanPage (interviews, offers,
// scorecards, bulk status, activity log), JobPipelineRules and the CreateJobPage
// hiring team. HTML-first: each React modal is a page with a form, the kanban
// drag-and-drop is a per-candidate select plus one bulk form, and every removal
// goes through a confirmation page.
// ---------------------------------------------------------------------------

function renderErrorPage(req, res, status) {
  const code = [403, 404, 429].includes(status) ? status : 503;
  return res.status(code).render(`errors/${code}`, {
    title: jobTranslation(req, `govuk_alpha.error_pages.${code}_title`, '')
  });
}

function apiErrorStatus(error) {
  return error instanceof ApiError ? error.status : 503;
}

function hiringText(req, key, replacements = {}) {
  return jobTranslation(req, `govuk_alpha_jobs.hiring.${key}`, '', replacements);
}

function stageLabel(req, stage) {
  return translateStatusMessage(req, `govuk_alpha_jobs.stage.${stage}`, JOB_APPLICATION_LABELS[stage] || statusTitle(stage));
}

function hiringStatusMessage(req, status, keys, successStatuses) {
  const key = keys[status];
  if (!key) return { success: '', error: '' };
  const text = jobTranslation(req, key, '');
  return successStatuses.includes(status) ? { success: text, error: '' } : { success: '', error: text };
}

// Loads the vacancy and the member, and (optionally) one application of it.
// Returns null after it has already answered the request with an error page.
async function loadHiringContext(req, res, { appId = null, ownerOnly = false } = {}) {
  const token = tokenFrom(req);
  if (!token) {
    redirectTo(res, loginRedirect());
    return null;
  }
  const id = Number(req.params.id);
  let job;
  try {
    job = dataFrom(await getJob(token, id));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return null;
    renderErrorPage(req, res, apiErrorStatus(error));
    return null;
  }
  if (!job || typeof job !== 'object' || !job.id) {
    renderErrorPage(req, res, 404);
    return null;
  }

  let profileResult = null;
  try {
    profileResult = await getRequestProfile(req, token);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return null;
  }
  const profileId = profileUserId(profileResult);
  const isOwner = jobOwnerId(job) > 0 && jobOwnerId(job) === profileId;
  if (ownerOnly && !isOwner) {
    renderErrorPage(req, res, 403);
    return null;
  }

  let application = null;
  if (appId !== null) {
    let applicationsResult;
    try {
      applicationsResult = await callJobApi(token, 'GET', `/${encodeURIComponent(id)}/applications`);
    } catch (error) {
      if (redirectOnAuthError(error, res)) return null;
      renderErrorPage(req, res, apiErrorStatus(error));
      return null;
    }
    const raw = collectionItems(applicationsResult).find((row) => positiveInteger(row.id) === appId);
    if (!raw) {
      renderErrorPage(req, res, 404);
      return null;
    }
    application = decorateApplicant(raw, req);
  }

  return { token, id, job: decorateJob(job), isOwner, profileId, application };
}

function postedList(value) {
  if (value === undefined || value === null || value === '') return [];
  return Array.isArray(value) ? value : [value];
}

// --- 4. Bulk status change -------------------------------------------------

router.post('/:id(\\d+)/applications/bulk-status', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const id = Number(req.params.id);
  const pipelinePath = `/jobs/${id}/pipeline`;
  const applicationIds = [...new Set(postedList(req.body.application_ids).map(positiveInteger).filter(Boolean))].slice(0, 1000);
  const status = trimmed(req.body.bulk_status);

  if (applicationIds.length === 0) return redirectTo(res, statusRedirect(pipelinePath, 'bulk-none-selected'));
  if (!JOB_BULK_STAGES.includes(status)) return redirectTo(res, statusRedirect(pipelinePath, 'bulk-stage-required'));

  try {
    await callJobApi(token, 'POST', `/${encodeURIComponent(id)}/applications/bulk-status`, {
      application_ids: applicationIds,
      status
    });
    return redirectTo(res, statusRedirect(pipelinePath, 'bulk-updated'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    return redirectTo(res, statusRedirect(pipelinePath, 'bulk-failed'));
  }
}));

// --- 1. Interviews ---------------------------------------------------------

function interviewFormValues(body = {}) {
  const duration = Number(body.duration_mins);
  return {
    interview_type: allowed(body.interview_type, JOB_INTERVIEW_TYPES, 'video'),
    duration_mins: JOB_INTERVIEW_DURATIONS.includes(duration) ? duration : 60,
    location_notes: trimmed(body.location_notes, 500)
  };
}

function renderInterviewForm(req, res, context, { values, whenParts, errors = [], whenError = null, statusCode = 200 }) {
  return res.status(statusCode).render('jobs/hiring-interview', {
    title: hiringText(req, 'schedule_interview'),
    activeNav: 'explore',
    job: context.job,
    application: context.application,
    values,
    whenParts,
    whenError,
    errors,
    typeOptions: JOB_INTERVIEW_TYPES.map((type) => ({
      value: type,
      text: jobTranslation(req, `govuk_alpha_jobs.responses.type_${type}`, type),
      checked: values.interview_type === type
    })),
    durationOptions: JOB_INTERVIEW_DURATIONS.map((mins) => ({
      value: String(mins),
      text: hiringText(req, 'duration_minutes', { count: mins }),
      selected: values.duration_mins === mins
    })),
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}

router.get('/:id(\\d+)/applications/:appId(\\d+)/interview', asyncRoute(async (req, res) => {
  const context = await loadHiringContext(req, res, { appId: Number(req.params.appId), ownerOnly: true });
  if (!context) return undefined;
  return renderInterviewForm(req, res, context, {
    values: interviewFormValues({}),
    whenParts: { day: '', month: '', year: '', time: '' }
  });
}));

router.post('/:id(\\d+)/applications/:appId(\\d+)/interview', asyncRoute(async (req, res) => {
  const appId = Number(req.params.appId);
  const context = await loadHiringContext(req, res, { appId, ownerOnly: true });
  if (!context) return undefined;

  const values = interviewFormValues(req.body);
  const when = readDateTime(req.body, 'scheduled_at', { required: true });
  // Typed on the community's clock. An hour the clock change skips does not exist.
  const scheduledAt = when.error ? null : wallClockToOffsetIso(when.value, communityTimeZone(req, res));
  if (!when.error && !scheduledAt) Object.assign(when, { error: 'time_invalid', errorFields: ['time'] });
  if (when.error) {
    const message = jobTranslation(req, `web_uk.date_input.${when.error}`, '');
    return renderInterviewForm(req, res, context, {
      values,
      whenParts: when.parts,
      whenError: { message, fields: when.errorFields },
      errors: [{ text: message, href: when.errorFields.includes('time') ? '#scheduled_at-time' : '#scheduled_at-day' }],
      statusCode: 400
    });
  }

  try {
    await callJobApi(context.token, 'POST', `/applications/${encodeURIComponent(appId)}/interview`, {
      interview_type: values.interview_type,
      scheduled_at: scheduledAt,
      duration_mins: values.duration_mins,
      location_notes: values.location_notes
    });
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    return renderInterviewForm(req, res, context, {
      values,
      whenParts: when.parts,
      errors: [{ text: clientRefusal(error) || hiringText(req, 'interview_failed'), href: '#scheduled_at-day' }],
      statusCode: 422
    });
  }

  // React then moves the card to the interview column (handleMoveCard).
  try {
    await callJobApi(context.token, 'PUT', `/applications/${encodeURIComponent(appId)}`, { status: 'interview' });
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
  }
  return redirectTo(res, statusRedirect(`/jobs/${context.id}/pipeline`, 'interview-sent'));
}));

// --- 2. Offers -------------------------------------------------------------

function offerFormValues(body = {}) {
  return {
    salary_offered: trimmed(body.salary_offered, 20),
    salary_currency: allowed(body.salary_currency, JOB_OFFER_CURRENCIES, 'EUR'),
    salary_type: allowed(body.salary_type, JOB_SALARY_TYPES, 'annual'),
    message: trimmed(body.message, 5000)
  };
}

function renderOfferForm(req, res, context, { values, startParts, errors = [], salaryError = '', startError = null, statusCode = 200 }) {
  return res.status(statusCode).render('jobs/hiring-offer', {
    title: hiringText(req, 'offer_title'),
    activeNav: 'explore',
    job: context.job,
    application: context.application,
    values,
    startParts,
    salaryError,
    startError,
    errors,
    currencyOptions: JOB_OFFER_CURRENCIES.map((code) => ({ value: code, text: code, selected: values.salary_currency === code })),
    periodOptions: JOB_SALARY_TYPES.map((period) => ({
      value: period,
      text: hiringText(req, `period_${period}`),
      selected: values.salary_type === period
    })),
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}

router.get('/:id(\\d+)/applications/:appId(\\d+)/offer', asyncRoute(async (req, res) => {
  const context = await loadHiringContext(req, res, { appId: Number(req.params.appId), ownerOnly: true });
  if (!context) return undefined;
  return renderOfferForm(req, res, context, {
    values: offerFormValues({}),
    startParts: { day: '', month: '', year: '' }
  });
}));

router.post('/:id(\\d+)/applications/:appId(\\d+)/offer', asyncRoute(async (req, res) => {
  const appId = Number(req.params.appId);
  const context = await loadHiringContext(req, res, { appId, ownerOnly: true });
  if (!context) return undefined;

  const values = offerFormValues(req.body);
  const start = readDate(req.body, 'start_date');
  const errors = [];
  let salaryError = '';
  let startError = null;
  if (values.salary_offered !== '' && !(/^\d+(\.\d{1,2})?$/.test(values.salary_offered))) {
    salaryError = hiringText(req, 'offer_salary_invalid');
    errors.push({ text: salaryError, href: '#salary_offered' });
  }
  if (start.error) {
    const message = jobTranslation(req, `web_uk.date_input.${start.error}`, '');
    startError = { message, fields: start.errorFields };
    errors.push({ text: message, href: '#start_date-day' });
  }
  if (errors.length > 0) {
    return renderOfferForm(req, res, context, { values, startParts: start.parts, errors, salaryError, startError, statusCode: 400 });
  }

  // The same body React's offer modal posts: empty strings stay empty strings.
  try {
    await callJobApi(context.token, 'POST', `/applications/${encodeURIComponent(appId)}/offer`, {
      salary_offered: values.salary_offered,
      salary_currency: values.salary_currency,
      salary_type: values.salary_type,
      start_date: start.value || '',
      message: values.message
    });
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    return renderOfferForm(req, res, context, {
      values,
      startParts: start.parts,
      errors: [{ text: clientRefusal(error) || hiringText(req, 'offer_failed'), href: '#salary_offered' }],
      statusCode: 422
    });
  }

  try {
    await callJobApi(context.token, 'PUT', `/applications/${encodeURIComponent(appId)}`, { status: 'offer' });
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
  }
  return redirectTo(res, statusRedirect(`/jobs/${context.id}/pipeline`, 'offer-sent'));
}));

// --- 3. Scorecards ---------------------------------------------------------

function scorecardCriteria(req, scores) {
  return JOB_SCORECARD_CRITERIA.map((criterion, index) => ({
    index,
    name: `score_${index}`,
    label: hiringText(req, `criterion_${criterion}`),
    value: scores[index]
  }));
}

function renderScorecardForm(req, res, context, { scores, notes, errors = [], fieldErrors = {}, prefilled = false, statusCode = 200 }) {
  return res.status(statusCode).render('jobs/hiring-scorecard', {
    title: hiringText(req, 'scorecard_title'),
    activeNav: 'explore',
    job: context.job,
    application: context.application,
    criteria: scorecardCriteria(req, scores).map((row) => ({ ...row, error: fieldErrors[row.name] || '' })),
    notes,
    prefilled,
    errors,
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}

router.get('/:id(\\d+)/applications/:appId(\\d+)/scorecard', asyncRoute(async (req, res) => {
  const appId = Number(req.params.appId);
  const context = await loadHiringContext(req, res, { appId });
  if (!context) return undefined;

  // React always opens the scorecard at 5 for every criterion. Here a reviewer
  // who has already scored sees their OWN saved card (never anyone else's), so
  // saving again does not silently overwrite it with defaults.
  let scores = JOB_SCORECARD_CRITERIA.map(() => 5);
  let notes = '';
  let prefilled = false;
  try {
    const cards = collectionItems(await callJobApi(context.token, 'GET', `/applications/${encodeURIComponent(appId)}/scorecards`));
    const mine = context.profileId
      ? cards.find((card) => positiveInteger(card.reviewer_id) === context.profileId)
      : null;
    if (mine) {
      const saved = Array.isArray(mine.criteria) ? mine.criteria : [];
      scores = scores.map((fallback, index) => {
        const value = Number(saved[index] && saved[index].score);
        return Number.isInteger(value) && value >= 1 && value <= 10 ? value : fallback;
      });
      notes = trimmed(mine.notes, 5000);
      prefilled = true;
    }
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
  }

  return renderScorecardForm(req, res, context, { scores, notes, prefilled });
}));

router.post('/:id(\\d+)/applications/:appId(\\d+)/scorecard', asyncRoute(async (req, res) => {
  const appId = Number(req.params.appId);
  const context = await loadHiringContext(req, res, { appId });
  if (!context) return undefined;

  const notes = trimmed(req.body.notes, 5000);
  const errors = [];
  const fieldErrors = {};
  const raw = JOB_SCORECARD_CRITERIA.map((criterion, index) => trimmed(req.body[`score_${index}`], 4));
  const scores = raw.map((value) => (/^\d{1,2}$/.test(value) ? Number(value) : NaN));
  scores.forEach((score, index) => {
    if (!(score >= 1 && score <= 10)) {
      const message = hiringText(req, 'scorecard_score_invalid', {
        criterion: hiringText(req, `criterion_${JOB_SCORECARD_CRITERIA[index]}`)
      });
      fieldErrors[`score_${index}`] = message;
      errors.push({ text: message, href: `#score_${index}` });
    }
  });
  if (errors.length > 0) {
    return renderScorecardForm(req, res, context, { scores: raw, notes, errors, fieldErrors, statusCode: 400 });
  }

  // React sends each criterion's translated label with max_score 10.
  try {
    await callJobApi(context.token, 'PUT', `/applications/${encodeURIComponent(appId)}/scorecard`, {
      criteria: JOB_SCORECARD_CRITERIA.map((criterion, index) => ({
        label: hiringText(req, `criterion_${criterion}`),
        score: scores[index],
        max_score: 10
      })),
      notes
    });
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    return renderScorecardForm(req, res, context, {
      scores,
      notes,
      errors: [{ text: hiringText(req, 'scorecard_failed'), href: '#score_0' }],
      statusCode: 422
    });
  }
  return redirectTo(res, statusRedirect(`/jobs/${context.id}/pipeline`, 'scorecard-saved'));
}));

// --- 5. Activity log -------------------------------------------------------

router.get('/:id(\\d+)/activity', asyncRoute(async (req, res) => {
  const context = await loadHiringContext(req, res);
  if (!context) return undefined;

  const page = positiveInteger(req.query.page) || 1;
  let result;
  try {
    result = await callJobApi(context.token, 'GET', `/${encodeURIComponent(context.id)}/audit-trail?page=${page}&limit=${JOB_AUDIT_PER_PAGE}`);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    return renderErrorPage(req, res, apiErrorStatus(error));
  }

  const meta = (result && typeof result.meta === 'object' && result.meta) || {};
  const total = Math.max(0, Math.trunc(finiteNumber(meta.total, 0)));
  // Actor names and candidate labels are shown exactly as the API returns them:
  // under blind hiring it has already replaced candidate names with "Candidate #N".
  const events = collectionItems(result).map((event) => {
    const type = trimmed(event.type);
    const typeKey = ['status_change', 'interview', 'offer'].includes(type) ? type : 'other';
    return {
      description: trimmed(event.description, 1000),
      actor: trimmed(event.actor, 255),
      details: trimmed(event.details, 2000),
      typeLabel: hiringText(req, `event_${typeKey}`),
      tagClass: typeKey === 'status_change' ? 'govuk-tag--blue' : (typeKey === 'offer' ? 'govuk-tag--yellow' : 'govuk-tag--grey'),
      whenLabel: formatDateTimeLong(onCommunityClock(event.timestamp, req, res))
    };
  });
  const basePath = `/jobs/${context.id}/activity`;

  return res.render('jobs/hiring-activity', {
    title: hiringText(req, 'activity_title'),
    activeNav: 'explore',
    job: context.job,
    events,
    previousHref: page > 1 ? `${basePath}?page=${page - 1}` : '',
    nextHref: page * JOB_AUDIT_PER_PAGE < total ? `${basePath}?page=${page + 1}` : ''
  });
}));

// --- 6. Hiring team --------------------------------------------------------

function teamMemberName(row) {
  const user = row.user && typeof row.user === 'object' ? row.user : {};
  if (trimmed(user.profile_type) === 'organisation' && trimmed(user.organization_name)) {
    return trimmed(user.organization_name, 255);
  }
  return trimmed([user.first_name, user.last_name].map((part) => trimmed(part)).filter(Boolean).join(' '), 255)
    || personName(user)
    || trimmed(row.name, 255);
}

function decorateTeamMember(row, req) {
  const role = JOB_TEAM_ROLES.includes(trimmed(row.role)) ? trimmed(row.role) : 'reviewer';
  // Name and role only, as React shows: the API row also carries the member's
  // email address, which is deliberately never rendered.
  return {
    userId: positiveInteger(row.user_id) || positiveInteger(row.user && row.user.id) || 0,
    name: teamMemberName(row),
    roleLabel: hiringText(req, `role_${role}`)
  };
}

async function loadTeam(token, id) {
  return collectionItems(await callJobApi(token, 'GET', `/${encodeURIComponent(id)}/team`));
}

router.get('/:id(\\d+)/team', asyncRoute(async (req, res) => {
  const context = await loadHiringContext(req, res, { ownerOnly: true });
  if (!context) return undefined;

  let members;
  try {
    members = (await loadTeam(context.token, context.id)).map((row) => decorateTeamMember(row, req)).filter((m) => m.userId);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    return renderErrorPage(req, res, apiErrorStatus(error));
  }

  const query = trimmed(req.query.q, 100);
  let searchResults = null;
  if (query !== '') {
    const excluded = new Set([...members.map((m) => m.userId), context.profileId].filter(Boolean));
    try {
      searchResults = collectionItems(await searchUsers(context.token, query, { limit: 5 }))
        .map((user) => ({
          id: positiveInteger(user.id) || 0,
          name: personName(user) || trimmed([user.first_name, user.last_name].filter(Boolean).join(' '), 255)
        }))
        .filter((user) => user.id && user.name && !excluded.has(user.id));
    } catch (error) {
      if (redirectOnAuthError(error, res)) return undefined;
      searchResults = [];
    }
  }

  const message = hiringStatusMessage(req, req.query.status, JOB_TEAM_MESSAGE_KEYS, JOB_TEAM_SUCCESS);
  return res.render('jobs/hiring-team', {
    title: hiringText(req, 'team_title'),
    activeNav: 'explore',
    job: context.job,
    members,
    query,
    searchResults,
    roleOptions: JOB_TEAM_ROLES.map((role) => ({ value: role, text: hiringText(req, `role_${role}`) })),
    successMessage: message.success,
    errorMessage: message.error,
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}));

router.post('/:id(\\d+)/team', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());
  const id = Number(req.params.id);
  const userId = positiveInteger(req.body.user_id);
  const teamPath = `/jobs/${id}/team`;
  if (!userId) return redirectTo(res, statusRedirect(teamPath, 'team-add-failed'));

  try {
    await callJobApi(token, 'POST', `/${encodeURIComponent(id)}/team`, {
      user_id: userId,
      role: allowed(req.body.role, JOB_TEAM_ROLES, 'reviewer')
    });
    return redirectTo(res, statusRedirect(teamPath, 'team-added'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    return redirectTo(res, statusRedirect(teamPath, 'team-add-failed'));
  }
}));

router.get('/:id(\\d+)/team/:userId(\\d+)/remove', asyncRoute(async (req, res) => {
  const context = await loadHiringContext(req, res, { ownerOnly: true });
  if (!context) return undefined;
  const userId = Number(req.params.userId);
  let member;
  try {
    member = (await loadTeam(context.token, context.id)).map((row) => decorateTeamMember(row, req)).find((m) => m.userId === userId);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    return renderErrorPage(req, res, apiErrorStatus(error));
  }
  if (!member) return renderErrorPage(req, res, 404);

  return res.render('jobs/hiring-confirm', {
    title: hiringText(req, 'team_remove_title', { name: member.name }),
    activeNav: 'explore',
    job: context.job,
    heading: hiringText(req, 'team_remove_title', { name: member.name }),
    body: hiringText(req, 'team_remove_body'),
    confirmLabel: hiringText(req, 'team_remove_confirm'),
    formAction: `/jobs/${context.id}/team/${userId}/remove`,
    cancelHref: `/jobs/${context.id}/team`,
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}));

router.post('/:id(\\d+)/team/:userId(\\d+)/remove', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());
  const id = Number(req.params.id);
  const userId = Number(req.params.userId);
  try {
    await callJobApi(token, 'DELETE', `/${encodeURIComponent(id)}/team/${encodeURIComponent(userId)}`);
    return redirectTo(res, statusRedirect(`/jobs/${id}/team`, 'team-removed'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    return redirectTo(res, statusRedirect(`/jobs/${id}/team`, 'team-remove-failed'));
  }
}));

// --- 7. Automation rules ---------------------------------------------------
// The API offers list, create and delete only (no update and no enable/disable
// endpoint), which is exactly what React's JobPipelineRules offers.

function ruleActionLabel(req, rule) {
  if (rule.action === 'reject') return hiringText(req, 'action_reject');
  if (rule.action === 'notify_reviewer') return hiringText(req, 'action_notify');
  return hiringText(req, 'action_move_to', { stage: rule.action_target ? stageLabel(req, rule.action_target) : '' });
}

function decorateRule(rule, req) {
  const decorated = {
    id: positiveInteger(rule.id) || 0,
    name: trimmed(rule.name, 255),
    trigger_stage: trimmed(rule.trigger_stage),
    condition_days: Math.trunc(finiteNumber(rule.condition_days, 0)),
    action: trimmed(rule.action),
    action_target: trimmed(rule.action_target)
  };
  return {
    ...decorated,
    stageLabel: stageLabel(req, decorated.trigger_stage),
    actionLabel: ruleActionLabel(req, decorated)
  };
}

async function loadRules(token, id, req) {
  return collectionItems(await callJobApi(token, 'GET', `/${encodeURIComponent(id)}/pipeline-rules`))
    .map((rule) => decorateRule(rule, req))
    .filter((rule) => rule.id);
}

function ruleFormValues(body = {}) {
  return {
    trigger_stage: allowed(body.trigger_stage, JOB_RULE_TRIGGER_STAGES, 'applied'),
    condition_days: trimmed(body.condition_days, 6) || '7',
    action: allowed(body.action, JOB_RULE_ACTIONS, 'move_stage'),
    action_target: allowed(body.action_target, JOB_RULE_TARGET_STAGES, 'screening')
  };
}

async function renderRules(req, res, context, { values, errors = [], daysError = '', statusCode = 200 }) {
  let rules;
  try {
    rules = await loadRules(context.token, context.id, req);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    return renderErrorPage(req, res, apiErrorStatus(error));
  }
  const message = hiringStatusMessage(req, req.query.status, JOB_RULE_MESSAGE_KEYS, JOB_RULE_SUCCESS);
  return res.status(statusCode).render('jobs/hiring-rules', {
    title: hiringText(req, 'rules_title'),
    activeNav: 'explore',
    job: context.job,
    rules,
    values,
    errors,
    daysError,
    triggerOptions: JOB_RULE_TRIGGER_STAGES.map((stage) => ({ value: stage, text: stageLabel(req, stage), selected: values.trigger_stage === stage })),
    targetOptions: JOB_RULE_TARGET_STAGES.map((stage) => ({ value: stage, text: stageLabel(req, stage), selected: values.action_target === stage })),
    actionOptions: [
      { value: 'move_stage', text: hiringText(req, 'action_move_option') },
      { value: 'reject', text: hiringText(req, 'action_reject') },
      { value: 'notify_reviewer', text: hiringText(req, 'action_notify') }
    ].map((option) => ({ ...option, checked: values.action === option.value })),
    successMessage: message.success,
    errorMessage: message.error,
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}

router.get('/:id(\\d+)/rules', asyncRoute(async (req, res) => {
  const context = await loadHiringContext(req, res);
  if (!context) return undefined;
  return renderRules(req, res, context, { values: ruleFormValues({}) });
}));

router.post('/:id(\\d+)/rules', asyncRoute(async (req, res) => {
  const context = await loadHiringContext(req, res);
  if (!context) return undefined;

  const values = ruleFormValues(req.body);
  const days = /^\d{1,4}$/.test(values.condition_days) ? Number(values.condition_days) : 0;
  if (days < 1) {
    const daysError = hiringText(req, 'rule_days_invalid');
    return renderRules(req, res, context, { values, daysError, errors: [{ text: daysError, href: '#condition_days' }], statusCode: 400 });
  }

  const isMove = values.action === 'move_stage';
  const target = isMove ? values.action_target : null;
  // React stores a generated, translated name built from the same parts.
  const name = hiringText(req, 'rule_generated_name', {
    stage: stageLabel(req, values.trigger_stage),
    target: isMove ? stageLabel(req, target) : ruleActionLabel(req, { action: values.action }),
    count: days
  });

  const rulesPath = `/jobs/${context.id}/rules`;
  try {
    await callJobApi(context.token, 'POST', `/${encodeURIComponent(context.id)}/pipeline-rules`, {
      name,
      trigger_stage: values.trigger_stage,
      condition_days: days,
      action: values.action,
      action_target: target
    });
    return redirectTo(res, statusRedirect(rulesPath, 'rule-added'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    return redirectTo(res, statusRedirect(rulesPath, 'rule-add-failed'));
  }
}));

router.get('/:id(\\d+)/rules/:ruleId(\\d+)/delete', asyncRoute(async (req, res) => {
  const context = await loadHiringContext(req, res);
  if (!context) return undefined;
  const ruleId = Number(req.params.ruleId);
  let rule;
  try {
    rule = (await loadRules(context.token, context.id, req)).find((row) => row.id === ruleId);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    return renderErrorPage(req, res, apiErrorStatus(error));
  }
  if (!rule) return renderErrorPage(req, res, 404);

  return res.render('jobs/hiring-confirm', {
    title: hiringText(req, 'rule_delete_title'),
    activeNav: 'explore',
    job: context.job,
    heading: hiringText(req, 'rule_delete_title'),
    body: hiringText(req, 'rule_delete_body', { name: rule.name || rule.actionLabel }),
    confirmLabel: hiringText(req, 'rule_delete_confirm'),
    formAction: `/jobs/${context.id}/rules/${ruleId}/delete`,
    cancelHref: `/jobs/${context.id}/rules`,
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}));

router.post('/:id(\\d+)/rules/:ruleId(\\d+)/delete', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());
  const id = Number(req.params.id);
  const ruleId = Number(req.params.ruleId);
  try {
    await callJobApi(token, 'DELETE', `/pipeline-rules/${encodeURIComponent(ruleId)}`);
    return redirectTo(res, statusRedirect(`/jobs/${id}/rules`, 'rule-deleted'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    return redirectTo(res, statusRedirect(`/jobs/${id}/rules`, 'rule-delete-failed'));
  }
}));

module.exports = router;
