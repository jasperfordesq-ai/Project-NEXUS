// Copyright (c) 2024-2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

const express = require('express');
const { confirmFirst } = require('../lib/confirm-action');
const fs = require('fs/promises');
const { randomUUID } = require('crypto');
const {
  ApiError,
  callVolunteeringApi,
  createDonationCheckout,
  getDonationCheckoutStatus,
  getDonationReceipt,
  getGroups,
  getVolunteeringCategories,
  searchUsers,
  submitVolunteerExpenseWithReceipt
} = require('../lib/api');
const { getRequestProfile } = require('../lib/request-profile');
const { asyncRoute } = require('../lib/routeHelpers');
const { rememberFormReplay, consumeFormReplay } = require('../lib/form-replay');
const { rememberApiRefusal, consumeApiRefusal } = require('../lib/api-refusal');
const { readDate, splitDate, dateParts } = require('../lib/date-input');
const { formatRequestList } = require('../lib/list-format');
const { getRequestIntlLocale } = require('../lib/request-intl-locale');
const { formatApiDateTime, parseApiInstant } = require('../lib/api-instant');
const { isValidEmail } = require('../lib/inputValidator');
const { volunteeringSections } = require('../lib/volunteering-sections');
const { htmlToPlainText } = require('../lib/html-sanitizer');
const { absoluteUrl } = require('../lib/absolute-url');
const {
  consumePaymentFormToken,
  issuePaymentFormToken,
  recentCheckoutUrl,
  rememberCheckoutUrl,
  safeStripeCheckoutUrl
} = require('../lib/payment-form-token');

const router = express.Router();
const ACCESSIBILITY_NEED_TYPES = [
  { value: 'mobility', label: 'Mobility' },
  { value: 'visual', label: 'Visual or sight' },
  { value: 'hearing', label: 'Hearing' },
  { value: 'cognitive', label: 'Cognitive or learning' },
  { value: 'dietary', label: 'Dietary' },
  { value: 'language', label: 'Language or communication' },
  { value: 'other', label: 'Other' }
];
const EXPENSE_TYPES = [
  { value: 'travel', label: 'Travel' },
  { value: 'meals', label: 'Meals' },
  { value: 'supplies', label: 'Supplies' },
  { value: 'equipment', label: 'Equipment' },
  { value: 'parking', label: 'Parking' },
  { value: 'other', label: 'Other' }
];
const EXPENSE_TYPE_LABELS = Object.fromEntries(EXPENSE_TYPES.map((type) => [type.value, type.label]));
const ALERT_PRIORITY_LABELS = {
  normal: 'Normal',
  urgent: 'Urgent',
  critical: 'Critical'
};
const ALERT_PRIORITY_CLASSES = {
  normal: 'govuk-tag--blue',
  urgent: 'govuk-tag--orange',
  critical: 'govuk-tag--red'
};
const GROUP_RESERVATION_STATUS_LABELS = {
  active: 'Active',
  confirmed: 'Confirmed',
  pending: 'Pending',
  cancelled: 'Cancelled'
};
const GROUP_RESERVATION_STATUS_CLASSES = {
  active: 'govuk-tag--green',
  confirmed: 'govuk-tag--green',
  pending: 'govuk-tag--yellow',
  cancelled: 'govuk-tag--grey'
};
const GROUP_MEMBER_STATUS_LABELS = {
  confirmed: 'Confirmed',
  pending: 'Pending',
  declined: 'Declined'
};
const GROUP_MEMBER_STATUS_CLASSES = {
  confirmed: 'govuk-tag--green',
  pending: 'govuk-tag--yellow',
  declined: 'govuk-tag--red'
};
const SAFEGUARDING_TRAINING_TYPES = [
  { value: 'children_first', label: 'Children First' },
  { value: 'vulnerable_adults', label: 'Vulnerable Adults' },
  { value: 'first_aid', label: 'First Aid' },
  { value: 'manual_handling', label: 'Manual Handling' },
  { value: 'other', label: 'Other' }
];
const SAFEGUARDING_TRAINING_TYPE_LABELS = Object.fromEntries(
  SAFEGUARDING_TRAINING_TYPES.map((type) => [type.value, type.label])
);
const SAFEGUARDING_TRAINING_STATUS_LABELS = {
  pending: 'Pending',
  verified: 'Verified',
  expired: 'Expired',
  rejected: 'Not approved'
};
const SAFEGUARDING_TRAINING_STATUS_CLASSES = {
  pending: 'govuk-tag--yellow',
  verified: 'govuk-tag--green',
  expired: 'govuk-tag--grey',
  rejected: 'govuk-tag--red'
};
const SAFEGUARDING_SEVERITY_LABELS = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  critical: 'Critical'
};
const SAFEGUARDING_SEVERITY_CLASSES = {
  low: 'govuk-tag--blue',
  medium: 'govuk-tag--yellow',
  high: 'govuk-tag--orange',
  critical: 'govuk-tag--red'
};
/** Plain words the member sees for each status (keys under safeguarding.member_status_*). */
const MEMBER_STATUS_WORDS = {
  open: 'received',
  investigating: 'looking_into',
  escalated: 'specialist',
  resolved: 'dealt_with',
  closed: 'closed'
};
const SAFEGUARDING_INCIDENT_STATUS_LABELS = {
  open: 'Open',
  investigating: 'Under review',
  escalated: 'Escalated',
  resolved: 'Resolved',
  closed: 'Closed'
};
// The kinds of report the API accepts. Order is the order the radios are shown in;
// `concern` is first because it is the right answer when a member is unsure, and it is
// what the handler falls back to when nothing (or something unknown) is posted.
const SAFEGUARDING_INCIDENT_TYPES = ['concern', 'allegation', 'disclosure', 'near_miss', 'other'];
const SAFEGUARDING_INCIDENT_DEFAULT_TYPE = 'concern';
const SAFEGUARDING_INCIDENT_STATUS_CLASSES = {
  open: 'govuk-tag--yellow',
  investigating: 'govuk-tag--blue',
  escalated: 'govuk-tag--red',
  resolved: 'govuk-tag--green',
  closed: 'govuk-tag--grey'
};
const SWAP_STATUS_LABELS = {
  pending: 'Pending',
  admin_pending: 'Awaiting approval',
  accepted: 'Accepted',
  admin_approved: 'Approved',
  rejected: 'Declined',
  admin_rejected: 'Declined by organiser',
  cancelled: 'Cancelled',
  expired: 'Expired'
};
const SWAP_STATUS_CLASSES = {
  pending: 'govuk-tag--yellow',
  admin_pending: 'govuk-tag--yellow',
  accepted: 'govuk-tag--green',
  admin_approved: 'govuk-tag--green',
  rejected: 'govuk-tag--red',
  admin_rejected: 'govuk-tag--red',
  cancelled: 'govuk-tag--grey',
  expired: 'govuk-tag--grey'
};
const VOLUNTEER_ORG_STATUS_LABELS = {
  approved: 'Approved',
  active: 'Active',
  pending: 'Pending',
  declined: 'Declined',
  suspended: 'Suspended'
};
const VOLUNTEER_ORG_STATUS_CLASSES = {
  approved: 'govuk-tag--green',
  active: 'govuk-tag--green',
  pending: 'govuk-tag--yellow',
  declined: 'govuk-tag--red',
  suspended: 'govuk-tag--red'
};
const VOLUNTEER_ORG_ROLE_LABELS = {
  owner: 'Owner',
  admin: 'Administrator',
  member: 'Member'
};

function tokenFrom(req) {
  return req.signedCookies.token || '';
}

function trimmed(value, limit = null) {
  const text = String(value || '').trim();
  return limit === null ? text : text.slice(0, limit);
}

function tenantCurrency(req) {
  const configuredCurrency = trimmed(req.accessibleRouting?.tenant?.settings?.default_currency).toUpperCase();
  return /^[A-Z]{3}$/.test(configuredCurrency) ? configuredCurrency : 'EUR';
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function decimalNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function checked(value) {
  return value === true || ['1', 'true', 'on', 'yes'].includes(String(value || '').toLowerCase());
}

function stringArray(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }

  const single = trimmed(value);
  return single ? [single] : [];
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

function loginRedirect() {
  return '/login?status=auth-required';
}

function redirectTo(res, pathname) {
  const target = res.locals && typeof res.locals.urlFor === 'function'
    ? res.locals.urlFor(pathname)
    : pathname;
  return res.redirect(target);
}

function isAuthError(error) {
  return error instanceof ApiError && error.status === 401;
}

function redirectOnAuthError(error, res) {
  if (isAuthError(error)) {
    redirectTo(res, loginRedirect());
    return true;
  }
  return false;
}

function dataFrom(result) {
  return result && typeof result === 'object' && result.data !== undefined
    ? result.data
    : result;
}

function collectionFrom(result) {
  const data = dataFrom(result);
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.items)) return data.items;
  if (data && Array.isArray(data.data)) return data.data;
  return [];
}

function collectionMetaFrom(result) {
  const source = result && typeof result === 'object' ? result : {};
  const data = dataFrom(result);
  const nestedMeta = data && typeof data === 'object' && !Array.isArray(data) && data.meta
    && typeof data.meta === 'object'
    ? data.meta
    : {};
  const topMeta = source.meta && typeof source.meta === 'object' ? source.meta : {};
  const dataMeta = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  return { ...dataMeta, ...nestedMeta, ...topMeta };
}

function resultId(result) {
  const data = dataFrom(result);
  return data && typeof data === 'object' ? positiveInteger(data.id) : null;
}

async function callApi(token, method, path, data = undefined) {
  if (data === undefined) {
    return callVolunteeringApi(token, method, path);
  }

  return callVolunteeringApi(token, method, path, data);
}

async function runAction(req, res, method, path, data, successRedirect, failureRedirect, options = {}) {
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }

  try {
    const result = await callApi(token, method, path, data);
    const redirect = typeof successRedirect === 'function'
      ? successRedirect(result)
      : successRedirect;
    return redirectTo(res, redirect);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    // A failure redirect may be a function, so a caller can turn a specific API
    // refusal into a specific answer instead of one generic "try again".
    const redirect = typeof failureRedirect === 'function'
      ? failureRedirect(error)
      : failureRedirect;
    if (options.refusalKey) {
      const status = Number(error && error.status);
      if (status >= 400 && status < 500) rememberApiRefusal(req, options.refusalKey, error);
    }
    return redirectTo(res, redirect);
  }
}

function orgManageRedirect(orgId, status) {
  return `/volunteering/organisations/${orgId}/manage?status=${encodeURIComponent(status)}`;
}

function orgWalletRedirect(orgId, status) {
  return `/volunteering/organisations/${orgId}/wallet?status=${encodeURIComponent(status)}`;
}

function orgSettingsRedirect(orgId, status) {
  return `/volunteering/organisations/${orgId}/settings?status=${encodeURIComponent(status)}`;
}

function orgVolunteersHref(orgId, cursor, show = 'active') {
  const retired = show === 'retired' ? 'show=retired&' : '';
  return `/volunteering/organisations/${orgId}/volunteers?${retired}cursor=${encodeURIComponent(cursor)}`;
}

function opportunityRedirect(id, status) {
  return `/volunteering/opportunities/${id}?status=${encodeURIComponent(status)}`;
}

// Preserve a rejected "create opportunity" submission so the re-render keeps what
// the member typed instead of blanking the form. Consumed exactly once by the
// create GET. Only failure exits store it, so the create GET reached after a
// successful create (which redirects with opp-created) finds nothing to echo.
function storeCreateOpportunityForm(req) {
  if (!req.session) return;
  req.session.createOpportunityForm = {
    organization_id: String(req.body.organization_id ?? ''),
    title: String(req.body.title ?? ''),
    description: String(req.body.description ?? ''),
    location: String(req.body.location ?? ''),
    skills_needed: String(req.body.skills_needed ?? ''),
    category_id: String(req.body.category_id ?? ''),
    is_remote: checked(req.body.is_remote),
    federated_visibility: checked(req.body.federated_visibility),
    start_date: dateParts(req.body, 'start_date'),
    end_date: dateParts(req.body, 'end_date')
  };
}

function consumeCreateOpportunityForm(req) {
  const stored = req.session && req.session.createOpportunityForm ? req.session.createOpportunityForm : null;
  if (req.session && req.session.createOpportunityForm) delete req.session.createOpportunityForm;
  return stored;
}

async function runOpportunityAction(req, res, options) {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  try {
    await callApi(token, options.method, options.path, options.data);
    return redirectTo(res, opportunityRedirect(options.opportunityId, options.successStatus));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    const code = apiErrorCode(error);
    if (code === 'SAFEGUARDING_POLICY_UNAVAILABLE') {
      return redirectTo(res, opportunityRedirect(options.opportunityId, options.unavailableStatus));
    }
    if (['SAFEGUARDING_CONTACT_RESTRICTED', 'SAFEGUARDING_INTERACTION_NOT_ALLOWED', 'VETTING_REQUIRED'].includes(code)) {
      return redirectTo(res, opportunityRedirect(options.opportunityId, options.restrictedStatus));
    }
    if (options.codeStatuses && Object.hasOwn(options.codeStatuses, code)) {
      return redirectTo(res, opportunityRedirect(options.opportunityId, options.codeStatuses[code]));
    }
    // A refusal whose reason only the API's own message can tell (lib/api-refusal.js):
    // stash that message for the page to show, rather than a generic failure.
    if (options.refusal && options.refusal.codes.includes(code)
      && rememberApiRefusal(req, options.refusal.key, error)) {
      return redirectTo(res, opportunityRedirect(options.opportunityId, options.refusal.status));
    }
    return redirectTo(res, opportunityRedirect(options.opportunityId, options.failureStatus));
  }
}

function accessibilityStatus(status, t = null) {
  if (status === 'accessibility-saved') {
    return {
      type: 'success',
      message: t ? t('govuk_alpha.volunteering.accessibility_saved') : 'Your accessibility needs have been saved.'
    };
  }
  if (status === 'accessibility-failed') {
    return {
      type: 'error',
      message: t
        ? t('govuk_alpha.volunteering.accessibility_failed')
        : 'Your accessibility needs could not be saved. Try again.'
    };
  }
  return null;
}

function dateLabel(value) {
  const text = trimmed(value);
  if (!text) return '';
  const dateOnly = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  const date = dateOnly
    ? new Date(Date.UTC(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3])))
    : new Date(text);
  if (Number.isNaN(date.getTime())) return '';

  return new Intl.DateTimeFormat(getRequestIntlLocale(), {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC'
  }).format(date);
}

function isoDateTime(value) {
  const text = trimmed(value);
  if (!text) return '';
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

function dateTimeLabel(value) {
  const text = trimmed(value);
  if (!text) return '';
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return '';

  return new Intl.DateTimeFormat(getRequestIntlLocale(), {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'UTC'
  }).format(date);
}

function hoursLabel(value) {
  const number = Number.isFinite(Number(value)) ? Number(value) : 0;
  return number.toLocaleString(getRequestIntlLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function monthLabel(value) {
  const text = trimmed(value);
  const match = text.match(/^(\d{4})-(\d{2})$/);
  if (!match) return text;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1));
  if (Number.isNaN(date.getTime())) return text;

  return new Intl.DateTimeFormat(getRequestIntlLocale(), {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC'
  }).format(date);
}

function certificateStatus(status, t = null, refusal = '') {
  if (status === 'certificate-no-hours' && refusal) {
    return { type: 'error', message: refusal };
  }
  if (status === 'certificate-generated') {
    return {
      type: 'success',
      message: t ? t('govuk_alpha.vol_depth.certificate_generated') : 'Your certificate has been generated.'
    };
  }
  if (status === 'certificate-no-hours') {
    return {
      type: 'error',
      message: t
        ? t('govuk_alpha.vol_depth.certificate_no_hours')
        : 'You do not have any approved volunteering hours to certify yet.'
    };
  }
  return null;
}

function hoursStatus(status, t = null, apiReason = '') {
  if (status === 'hours-created') {
    return {
      type: 'success',
      message: t ? t('govuk_alpha.volunteering.hours_created') : 'Your hours have been submitted for review.'
    };
  }
  if (status === 'hours-needs-approved-application') {
    return {
      type: 'error',
      message: t
        ? t('govuk_alpha.volunteering.hours_needs_approved_application')
        : 'You can log hours for this opportunity once the organisation has approved your application.'
    };
  }
  if (status === 'hours-needs-approved-organisation') {
    return {
      type: 'error',
      message: t
        ? t('govuk_alpha.volunteering.hours_needs_approved_organisation')
        : 'You can log hours for this organisation once it has approved you as a volunteer.'
    };
  }
  if (status === 'hours-failed') {
    return {
      type: 'error',
      // Laravel's own translated reason when it gave one (29 Oct 2026), e.g. a
      // date in the future or more hours than the shift allowed.
      message: apiReason || (t
        ? t('govuk_alpha.volunteering.hours_failed')
        : 'Your hours could not be logged. Check the details and try again.')
    };
  }
  return null;
}

// `toldAt` is the API's told_at for an "already told" outcome, carried across the
// redirect. It is shown as a date and time in UTC (21 Oct 2026): the window is 24
// hours, so "already told today (16:05)" could mean yesterday afternoon.
function wellbeingStatus(status, t = null, told = null, tc = null, toldAt = null) {
  // 20 Oct 2026: the member is told what actually happened. 'nobody' is a
  // warning, not an error: the check-in WAS saved; nobody could be reached yet.
  if (status === 'checkin-saved-nobody') {
    return {
      type: 'warning',
      message: t
        ? t('govuk_alpha_volunteering.wellbeing.checkin_saved_nobody')
        : 'Your check-in has been saved, but nobody could be told yet. We will try again with your next check-in.'
    };
  }
  // 21 Oct 2026: the volunteer is staff and the only person on the community's
  // team, so the only person "told" was themself. An Important notice, not an
  // error: the check-in was saved, but nobody else knows.
  if (status === 'checkin-saved-self') {
    return {
      type: 'warning',
      message: t
        ? t('govuk_alpha_volunteering.wellbeing.checkin_saved_self')
        : 'Your check-in has been saved. You are the only member of your community\'s team, so nobody else has been told. If you need support now, use the links on this page.'
    };
  }
  if (status === 'checkin-saved-already') {
    const toldAtLabel = wellbeingDateTimeLabel(toldAt);
    if (toldAtLabel) {
      return {
        type: 'success',
        message: t
          ? t('govuk_alpha_volunteering.wellbeing.checkin_saved_already_at', { date: toldAtLabel })
          : `Your check-in has been saved. Your community was already told on ${toldAtLabel}.`
      };
    }
    return {
      type: 'success',
      message: t
        ? t('govuk_alpha_volunteering.wellbeing.checkin_saved_already')
        : 'Your check-in has been saved. Your community was already told in the last 24 hours.'
    };
  }
  if (status === 'checkin-saved') {
    return {
      type: 'success',
      message: t ? t('govuk_alpha_volunteering.wellbeing.checkin_saved') : 'Your check-in has been saved.'
    };
  }
  // Only ever reached when the API answered team_notified: true, i.e. the member
  // chose Low or Struggling, ticked the box, and someone was actually told.
  if (status === 'checkin-saved-shared') {
    // `told` is the number of OTHER people told (the API's told_count excludes
    // the volunteer). The message is a Laravel-style plural ("1 other person" /
    // ":count other people"), so it needs the choice translator; plain t() would
    // print the whole "{1} ...|[2,*] ..." string.
    const count = positiveInteger(told);
    const counted = count && typeof tc === 'function'
      ? tc('govuk_alpha_volunteering.wellbeing.checkin_saved_shared_count', count)
      : null;
    return {
      type: 'success',
      message: counted
        || (t ? t('govuk_alpha_volunteering.wellbeing.checkin_saved_shared') : "Thank you for telling us. Your community's team has been told.")
    };
  }
  if (status === 'mood-invalid') {
    return {
      type: 'error',
      // The error summary links to the first radio, and the radios carry the error
      // too (GOV.UK error pattern).
      field: 'mood',
      message: t ? t('govuk_alpha_volunteering.wellbeing.mood_invalid') : 'Choose a mood between 1 and 5.'
    };
  }
  // 21 Oct 2026: two refusals the server will never accept on a retry, each with its
  // own answer instead of the generic "please try again".
  if (status === 'checkin-disabled') {
    return {
      type: 'error',
      message: t
        ? t('govuk_alpha_volunteering.wellbeing.checkin_disabled')
        : 'Your check-in was not saved, because this community has switched wellbeing check-ins off.'
    };
  }
  if (status === 'checkin-rate-limited') {
    return {
      type: 'error',
      message: t
        ? t('govuk_alpha_volunteering.wellbeing.checkin_rate_limited')
        : 'Your check-in was not saved, because several were sent in a short time. Wait a moment, then save it again.'
    };
  }
  if (status === 'checkin-failed') {
    return {
      type: 'error',
      message: t
        ? t('govuk_alpha_volunteering.wellbeing.checkin_failed')
        : 'Your check-in could not be saved. Please try again.'
    };
  }
  return null;
}

function donationStatus(status, donateError = '', t = null) {
  if (status === 'donate-recorded') {
    return {
      type: 'success',
      message: t
        ? t('govuk_alpha_volunteering.donations.donate_recorded')
        : 'Thank you. Your donation has been recorded and is awaiting confirmation of payment.'
    };
  }
  if (status === 'card-failed' || status === 'card-form-expired') {
    return {
      type: 'error',
      message: t
        ? t(status === 'card-failed' ? 'govuk_alpha_settings.card_payment.start_failed' : 'govuk_alpha_settings.card_payment.form_expired')
        : 'Your card payment could not be started. Please try again.',
      field: 'donate-amount'
    };
  }
  if (status === 'donate-failed') {
    const messages = {
      amount: 'error_amount',
      'amount-max': 'error_amount_max',
      validation: 'error_validation'
    };
    const key = messages[donateError] || 'donate_failed';
    return {
      type: 'error',
      message: t
        ? t(`govuk_alpha_volunteering.donations.${key}`)
        : {
          error_amount: 'Enter a donation amount greater than zero',
          error_amount_max: 'Enter a donation amount within the allowed limit',
          error_validation: 'Check your answers and try again',
          donate_failed: 'Your donation could not be recorded. Please try again.'
        }[key],
      field: 'donate-amount'
    };
  }
  return null;
}

function emergencyAlertStatus(status, t = null) {
  const messages = {
    'alert-accepted': {
      type: 'success',
      message: 'Thank you. You have accepted the shift and the coordinator has been notified.'
    },
    'alert-declined': {
      type: 'success',
      message: 'You have declined the shift request.'
    },
    'alert-respond-failed': {
      type: 'error',
      message: 'Your response could not be recorded. The request may have been filled or expired.'
    },
    'alert-safeguarding-restricted': {
      type: 'error',
      message: 'This member has asked for a coordinator to arrange contact on their behalf. Your message has not been sent. Please contact your broker or community administrator so they can help arrange the next safe step.'
    },
    'alert-safeguarding-unavailable': {
      type: 'error',
      message: 'We cannot confirm the community safeguarding policy right now. No message has been sent. Please try again shortly.'
    }
  };
  const config = messages[status] || null;
  const key = {
    'alert-accepted': 'govuk_alpha_volunteering.emergency.alert_accepted',
    'alert-declined': 'govuk_alpha_volunteering.emergency.alert_declined',
    'alert-respond-failed': 'govuk_alpha_volunteering.emergency.alert_respond_failed',
    'alert-safeguarding-restricted': 'safeguarding.errors.contact_restricted',
    'alert-safeguarding-unavailable': 'safeguarding.errors.policy_unavailable'
  }[status];
  if (key && typeof t === 'function') {
    const translated = t(key);
    return {
      type: ['alert-accepted', 'alert-declined'].includes(status) ? 'success' : 'error',
      message: translated !== key ? translated : config.message
    };
  }
  return config;
}

function apiErrorCode(error) {
  const firstError = Array.isArray(error?.data?.errors) ? error.data.errors[0] : null;
  return trimmed(firstError?.code ?? error?.data?.code).toUpperCase();
}

function apiErrorField(error) {
  const firstError = Array.isArray(error?.data?.errors) ? error.data.errors[0] : null;
  return trimmed(firstError?.field ?? error?.data?.field);
}

/** What the API said in its own words, or '' when it gave no message. */
function apiErrorMessage(error) {
  const firstError = Array.isArray(error?.data?.errors) ? error.data.errors[0] : null;
  return trimmed(firstError?.message ?? error?.data?.message, 300);
}

/**
 * Which "cannot log hours" is this?
 *
 * The API refuses with FORBIDDEN and names the field: `opportunity_id` when the
 * member has no approved application for that opportunity, `organization_id`
 * when they have no approved relationship with the organisation. Both are
 * "you are waiting on the organisation", not "your input is wrong", and telling
 * someone to check their details for either is a dead end.
 */
function hoursFailureStatus(error) {
  if (apiErrorCode(error) === 'FORBIDDEN') {
    const field = apiErrorField(error);
    if (field === 'opportunity_id') return 'hours-needs-approved-application';
    if (field === 'organization_id') return 'hours-needs-approved-organisation';
  }
  return 'hours-failed';
}

function groupSignupStatus(status, t = null) {
  const messages = {
    reserved: { type: 'success', key: 'govuk_alpha_volunteering.group_signups.success_reserved' },
    'member-added': { type: 'success', key: 'govuk_alpha_volunteering.group_signups.success_member_added' },
    'member-removed': { type: 'success', key: 'govuk_alpha_volunteering.group_signups.success_member_removed' },
    'reservation-cancelled': { type: 'success', key: 'govuk_alpha_volunteering.group_signups.success_reservation_cancelled' },
    // Nobody was chosen from the search results (gap B5: a member is chosen by name,
    // never typed as a number).
    'member-required': { type: 'error', key: 'govuk_alpha_volunteering.group_signups.error_member_required', field: 'user_id' },
    'member-add-failed': { type: 'error', key: 'govuk_alpha_volunteering.group_signups.error_member_add_failed' },
    'member-remove-failed': { type: 'error', key: 'govuk_alpha_volunteering.group_signups.error_member_remove_failed' },
    'reservation-cancel-failed': { type: 'error', key: 'govuk_alpha_volunteering.group_signups.error_reservation_cancel_failed' },
    'member-safeguarding-restricted': {
      type: 'error', key: 'safeguarding.errors.interaction_not_allowed',
      fallback: 'The recipient’s community safeguarding policy does not allow this direct interaction. Ask a coordinator for help.'
    },
    'member-safeguarding-unavailable': {
      type: 'error', key: 'safeguarding.errors.policy_unavailable',
      fallback: 'We cannot confirm the community safeguarding policy right now. No message has been sent. Please try again shortly.'
    }
  };
  const config = messages[status] || null;
  if (!config) return null;
  const translated = t ? t(config.key) : config.key;
  return { ...config, message: translated !== config.key ? translated : (config.fallback || translated) };
}

function safeguardingStatus(status, t = null) {
  const messages = {
    'training-added': { type: 'success', key: 'success_training_added' },
    'incident-reported': { type: 'success', key: 'success_incident_reported' },
    'training-type-required': { type: 'error', key: 'error_training_type_required', field: 'training_type' },
    'training-name-required': { type: 'error', key: 'error_training_name_required', field: 'training_name' },
    'training-date-required': { type: 'error', key: 'error_training_date_required', field: 'completed_at' },
    'training-failed': { type: 'error', key: 'error_training_failed' },
    'incident-title-required': { type: 'error', key: 'error_incident_title_required', field: 'title' },
    'incident-description-too-short': { type: 'error', key: 'error_incident_description_short', field: 'description' },
    'incident-date-invalid': { type: 'error', key: 'error_incident_date_invalid', field: 'incident_date' },
    'incident-date-future': { type: 'error', key: 'error_incident_date_future', field: 'incident_date' },
    'incident-opportunity-mismatch': { type: 'error', key: 'error_incident_opportunity_mismatch', field: 'opportunity_id' },
    'incident-person-search-short': { type: 'error', key: 'error_incident_person_search_short', field: 'person_q' },
    'incident-person-not-searched': { type: 'error', key: 'error_incident_person_not_searched', field: 'person_q' },
    'incident-failed': { type: 'error', key: 'error_incident_failed' }
  };
  const config = messages[status] || null;
  return config
    ? { ...config, message: t ? t(`govuk_alpha_volunteering.safeguarding.${config.key}`) : config.key }
    : null;
}

function waitlistStatus(status, t = null) {
  const messages = {
    'waitlist-left': {
      type: 'success',
      key: 'govuk_alpha.vol_depth.waitlist_left'
    },
    'waitlist-leave-failed': {
      type: 'error',
      key: 'govuk_alpha.vol_depth.waitlist_leave_failed'
    },
    // Claiming a freed place from this page (19 Oct 2026). Until then the page told
    // the member to go and sign up from the opportunity page.
    'waitlist-claimed': {
      type: 'success',
      key: 'govuk_alpha.vol_depth.waitlist_claimed'
    },
    'waitlist-claim-gone': {
      type: 'error',
      key: 'govuk_alpha.vol_depth.waitlist_claim_gone'
    },
    'waitlist-claim-failed': {
      type: 'error',
      key: 'govuk_alpha.vol_depth.waitlist_claim_failed'
    }
  };
  const config = messages[status] || null;
  return config ? { ...config, message: t ? t(config.key) : config.key } : null;
}

function swapPageStatus(status, t = null, refusal = '') {
  const messages = {
    'swap-requested': { type: 'success', key: 'govuk_alpha.vol_depth.swap_requested_success' },
    'swap-accepted': { type: 'success', key: 'govuk_alpha.vol_depth.swap_accepted_success' },
    'swap-rejected': { type: 'success', key: 'govuk_alpha.vol_depth.swap_rejected_success' },
    'swap-cancelled': { type: 'success', key: 'govuk_alpha.vol_depth.swap_cancelled_success' },
    'swap-invalid': { type: 'error', key: 'govuk_alpha.vol_depth.swap_invalid' },
    'swap-request-failed': { type: 'error', key: 'govuk_alpha.vol_depth.swap_request_failed' },
    'swap-respond-failed': { type: 'error', key: 'govuk_alpha.vol_depth.swap_respond_failed' },
    'swap-cancel-failed': { type: 'error', key: 'govuk_alpha.vol_depth.swap_cancel_failed' },
    'swap-safeguarding-restricted': {
      type: 'error', key: 'safeguarding.errors.interaction_not_allowed',
      fallback: 'The recipient’s community safeguarding policy does not allow this direct interaction. Ask a coordinator for help.'
    },
    'swap-safeguarding-unavailable': {
      type: 'error', key: 'safeguarding.errors.policy_unavailable',
      fallback: 'We cannot confirm the community safeguarding policy right now. No message has been sent. Please try again shortly.'
    }
  };
  const config = messages[status] || null;
  if (!config) return null;
  // A refused accept, decline or cancel shows the API's own reason when it gave one,
  // for example that the swap has expired (lib/api-refusal.js; never a 5xx text).
  if (refusal && ['swap-respond-failed', 'swap-cancel-failed'].includes(status)) {
    return { ...config, message: refusal };
  }
  const translated = t ? t(config.key) : config.key;
  return { ...config, message: translated !== config.key ? translated : (config.fallback || translated) };
}

function orgManageStatus(status, t = null, refusal = '') {
  const messages = {
    'application-approved': { type: 'success', key: 'govuk_alpha.vol_org.states.application-approved' },
    'application-declined': { type: 'success', key: 'govuk_alpha.vol_org.states.application-declined' },
    'hours-approved': { type: 'success', key: 'govuk_alpha.vol_org.states.hours-approved' },
    'hours-declined': { type: 'success', key: 'govuk_alpha.vol_org.states.hours-declined' },
    'application-failed': { type: 'error', key: 'govuk_alpha.vol_org.states.application-failed' },
    'application-safeguarding-restricted': {
      type: 'error',
      key: 'safeguarding.errors.interaction_not_allowed',
      fallback: 'The recipient’s community safeguarding policy does not allow this direct interaction. Ask a coordinator for help.'
    },
    'application-safeguarding-unavailable': {
      type: 'error',
      key: 'safeguarding.errors.policy_unavailable',
      fallback: 'We cannot confirm the community safeguarding policy right now. No message has been sent. Please try again shortly.'
    },
    'hours-verify-failed': { type: 'error', key: 'govuk_alpha.vol_org.states.hours-verify-failed' },
    // Taking an approved volunteer off an opportunity (8 Oct 2026).
    'application-removed': { type: 'success', key: 'govuk_alpha_volunteering.org_manage.removed' },
    'application-remove-failed': { type: 'error', key: 'govuk_alpha_volunteering.org_manage.remove_failed' }
  };
  const config = messages[status] || null;
  if (!config) return null;
  if (status === 'application-remove-failed' && refusal) {
    // The API's own reason, e.g. only an approved volunteer can be removed.
    return { ...config, message: refusal };
  }
  const translated = typeof t === 'function' ? t(config.key) : config.key;
  return {
    ...config,
    message: translated !== config.key ? translated : (config.fallback || translated)
  };
}

function orgSettingsStatus(status, t = null) {
  const messages = {
    'settings-saved': { type: 'success', key: 'govuk_alpha_volunteering.org_settings.saved' },
    'name-required': { type: 'error', key: 'govuk_alpha_volunteering.org_settings.error_name_required', field: 'name' },
    'email-invalid': { type: 'error', key: 'govuk_alpha_volunteering.org_settings.error_email_invalid', field: 'contact_email' },
    'settings-failed': { type: 'error', key: 'govuk_alpha_volunteering.org_settings.save_failed' }
  };
  const config = messages[status] || null;
  if (!config) return null;
  return {
    ...config,
    message: typeof t === 'function' ? t(config.key) : config.key
  };
}

/*
 * The organisation's team (gap D7, 7 Oct 2026). Owners and community admins
 * add, move and remove people; the organisation's admins see the team only.
 * The API decides who may (`can_manage`) and keeps the safeguards.
 */
const ORG_TEAM_ROLES = ['owner', 'admin', 'member'];

function orgTeamRedirect(orgId, status, extra = '') {
  return `/volunteering/organisations/${orgId}/team?status=${encodeURIComponent(status)}${extra}`;
}

/** Which refusal is this? Each safeguard gets its own sentence. */
function orgTeamFailureStatus(error) {
  const statuses = {
    SELF: 'self',
    CREATOR: 'creator',
    LAST_OWNER: 'last-owner',
    ALREADY_MEMBER: 'already',
    USER_NOT_FOUND: 'user-not-found',
    FORBIDDEN: 'forbidden'
  };
  return statuses[apiErrorCode(error)] || 'failed';
}

function orgTeamStatus(status, t = null) {
  const messages = {
    added: { type: 'success', key: 'govuk_alpha_volunteering.org_team.status_added' },
    'role-changed': { type: 'success', key: 'govuk_alpha_volunteering.org_team.status_role_changed' },
    removed: { type: 'success', key: 'govuk_alpha_volunteering.org_team.status_removed' },
    'choose-person': { type: 'error', key: 'govuk_alpha_volunteering.org_team.status_choose_person', field: 'user_id' },
    self: { type: 'error', key: 'govuk_alpha_volunteering.org_team.status_self' },
    creator: { type: 'error', key: 'govuk_alpha_volunteering.org_team.status_creator' },
    'last-owner': { type: 'error', key: 'govuk_alpha_volunteering.org_team.status_last_owner' },
    already: { type: 'error', key: 'govuk_alpha_volunteering.org_team.status_already' },
    'user-not-found': { type: 'error', key: 'govuk_alpha_volunteering.org_team.status_user_not_found' },
    forbidden: { type: 'error', key: 'govuk_alpha_volunteering.org_team.status_forbidden' },
    failed: { type: 'error', key: 'govuk_alpha_volunteering.org_team.status_failed' }
  };
  const config = messages[status] || null;
  if (!config) return null;
  return { ...config, message: typeof t === 'function' ? t(config.key) : config.key };
}

function normalizeOrgTeamMember(row, selfId, t = null) {
  const member = row && typeof row === 'object' ? row : {};
  const id = positiveInteger(member.user_id);
  const role = ORG_TEAM_ROLES.includes(member.role) ? member.role : 'member';
  const isCreator = member.is_creator === true;
  const isSelf = Boolean(id && selfId && id === selfId);
  return {
    id,
    name: trimmed(member.name) || `#${id}`,
    role,
    roleLabel: t ? t(`govuk_alpha_volunteering.org_team.role_${role}`) : role,
    isCreator,
    isSelf,
    locked: isCreator || isSelf
  };
}

function orgWalletStatus(status, t = null) {
  const messages = {
    'deposit-made': { type: 'success', key: 'govuk_alpha_volunteering.org_wallet.deposit_made' },
    'auto-credit-always-on': { type: 'success', key: 'govuk_alpha_volunteering.org_wallet.auto_credit_always_on' },
    'deposit-failed': { type: 'error', key: 'govuk_alpha_volunteering.org_wallet.deposit_failed' },
    'deposit-amount-invalid': { type: 'error', key: 'govuk_alpha_volunteering.org_wallet.deposit_amount_invalid' }
  };
  const config = messages[status] || null;
  if (!config) return null;
  return {
    ...config,
    message: typeof t === 'function' ? t(config.key) : config.key
  };
}

function expenseStatus(status, t = null, refusal = '') {
  const messages = {
    'expense-submitted': { type: 'success', key: 'success_submitted' },
    'expense-org-required': { type: 'error', key: 'error_org_required', field: 'organization_id' },
    'expense-opportunity-mismatch': { type: 'error', key: 'error_opportunity_mismatch', field: 'opportunity_id' },
    'expense-amount-invalid': { type: 'error', key: 'error_amount_invalid', field: 'amount' },
    'expense-description-required': { type: 'error', key: 'error_description_required', field: 'description' },
    'expense-receipt-invalid': { type: 'error', fullKey: 'govuk_alpha_volunteering.expense_receipt.invalid', field: 'receipt' },
    'expense-receipt-large': { type: 'error', fullKey: 'govuk_alpha_volunteering.expense_receipt.too_large', field: 'receipt' },
    'expense-validation': { type: 'error', key: 'error_validation' },
    'expense-forbidden': { type: 'error', key: 'error_forbidden' },
    'expense-not-found': { type: 'error', key: 'error_not_found' },
    'expense-failed': { type: 'error', key: 'error_failed' }
  };
  const config = messages[status] || null;
  if (config && status === 'expense-forbidden' && refusal) {
    // The API's own reason (expenseFailureRedirect), in the member's language.
    return { ...config, message: refusal };
  }
  return config
    ? { ...config, message: t ? t(config.fullKey || `govuk_alpha_volunteering.expenses.${config.key}`) : (config.fullKey || config.key) }
    : null;
}


function headline(value) {
  return trimmed(value)
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\b\w/g, (match) => match.toUpperCase());
}



function normalizeHourSummary(result) {
  const summary = dataFrom(result);
  const data = summary && typeof summary === 'object' ? summary : {};
  return {
    approvedHoursLabel: hoursLabel(data.total_approved_hours ?? data.approved_hours ?? data.total_verified),
    pendingHoursLabel: hoursLabel(data.pending_hours ?? data.total_pending),
    thisMonthHoursLabel: hoursLabel(data.this_month_hours),
    approvedTotal: Number(data.total_approved_hours ?? data.approved_hours ?? data.total_verified) || 0,
    byOrganization: Array.isArray(data.by_organization)
      ? data.by_organization.map((row) => ({
        name: trimmed(row?.name),
        hoursLabel: hoursLabel(row?.hours)
      })).filter((row) => row.name)
      : [],
    byMonth: Array.isArray(data.by_month)
      ? data.by_month.map((row) => ({
        monthLabel: monthLabel(row?.month),
        hoursLabel: hoursLabel(row?.hours)
      })).filter((row) => row.monthLabel)
      : []
  };
}

function riskPresentation(value, t = null) {
  const risk = ['low', 'moderate', 'high'].includes(trimmed(value)) ? trimmed(value) : 'low';
  const labels = {
    low: 'Low',
    moderate: 'Moderate',
    high: 'High'
  };
  const classNames = {
    low: 'govuk-tag--green',
    moderate: 'govuk-tag--yellow',
    high: 'govuk-tag--red'
  };
  return {
    value: risk,
    label: t ? t(`govuk_alpha_volunteering.wellbeing.risk_${risk}`) : labels[risk],
    className: classNames[risk]
  };
}

// 🔴 21 Oct 2026 (P1): the API sends each warning as a sentence it has already
// translated into the member's language ("Your volunteering frequency has decreased
// compared to last month."). This used to accept only the four tokens below, so
// every real warning became '' and was dropped, and the page then said "No
// wellbeing warnings right now. Keep up the good balance." to a member the API had
// just warned. The sentence is now shown as sent; the token map is only a fallback
// for an old-style token (a bare string or `{type}`).
const WARNING_TOKEN_LABELS = Object.freeze({
  frequency: 'Your shift frequency is declining.',
  cancellation: 'Your cancellation rate is higher than usual.',
  hours: 'Your logged hours are dropping significantly.',
  engagement: 'It has been a while since your last activity.'
});

function warningLabel(value, t = null) {
  const tokenLabel = (token) => (Object.hasOwn(WARNING_TOKEN_LABELS, token)
    ? (t ? t(`govuk_alpha_volunteering.wellbeing.warning_${token}`) : WARNING_TOKEN_LABELS[token])
    : '');

  if (typeof value === 'string') {
    const text = trimmed(value, 300);
    return tokenLabel(text) || text;
  }
  if (value && typeof value === 'object') {
    const message = typeof value.message === 'string' ? trimmed(value.message, 300) : '';
    if (message) return tokenLabel(message) || message;
    return typeof value.type === 'string' ? tokenLabel(trimmed(value.type)) : '';
  }
  return '';
}

function moodLabel(value, t = null) {
  const mood = Number(value);
  const labels = {
    1: '1 — Struggling',
    2: '2 — Low',
    3: '3 — Okay',
    4: '4 — Good',
    5: '5 — Great'
  };
  return Object.hasOwn(labels, mood) && t
    ? t(`govuk_alpha_volunteering.wellbeing.mood_${mood}`)
    : (labels[mood] || trimmed(value));
}

// 🔴 Used to hardcode English 'am'/'pm' and a fixed day-month-year order. Intl
// now owns the whole label; the locale decides field order and its own
// 12/24-hour clock (en-GB renders '14:30').
function bladeDateTimeLabel(value) {
  if (!value) return '';
  const text = String(value);
  const isoParts = text.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return '';
  const year = isoParts ? Number(isoParts[1]) : date.getFullYear();
  const monthIndex = isoParts ? Number(isoParts[2]) - 1 : date.getMonth();
  const day = isoParts ? Number(isoParts[3]) : date.getDate();
  const hours = isoParts ? Number(isoParts[4]) : date.getHours();
  const minutes = isoParts ? Number(isoParts[5]) : date.getMinutes();
  return new Intl.DateTimeFormat(getRequestIntlLocale(), {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'UTC'
  }).format(new Date(Date.UTC(year, monthIndex, day, hours, minutes)));
}

// Wellbeing times (21 Oct 2026). bladeDateTimeLabel above copies the wall-clock
// digits out of the string and ignores any offset, so `2026-10-21T15:05:00+01:00`
// would print 15:05 for a 14:05 UTC moment. Wellbeing times are moments: the bare
// database form is read as UTC, an ISO time by its offset, and both are shown in
// UTC with the zone named ("21 October 2026 at 14:05 UTC").
function wellbeingDateTimeLabel(value) {
  return formatApiDateTime(value, getRequestIntlLocale());
}

function normalizeCheckin(row, t = null) {
  const checkin = row && typeof row === 'object' ? row : {};
  const mood = Number(checkin.mood);
  return {
    id: positiveInteger(checkin.id),
    createdAtLabel: wellbeingDateTimeLabel(checkin.created_at ?? checkin.createdAt),
    moodLabel: moodLabel(mood, t),
    note: trimmed(checkin.note),
    // True only when the check-in was passed on to the community's team.
    shared: checkin.shared === true
  };
}

// `loaded: false` is the "the API could not be read" shape (21 Oct 2026). It used
// to be normalizeWellbeingDashboard({}), which defaults the score to 100 and the
// risk to Low, so a failed load rendered a perfect score beside the error. Now
// nothing is scored: no score, no risk tag, no warnings, no last-told line; only
// the check-in form (its mood options) survives.
function normalizeWellbeingDashboard(result, t = null, { loaded = true } = {}) {
  const dashboard = dataFrom(result);
  const data = dashboard && typeof dashboard === 'object' ? dashboard : {};
  const rawScore = Number(data.score);
  const score = Number.isFinite(rawScore) ? Math.max(0, Math.min(100, Math.round(rawScore))) : 100;
  // 'no_data' = nothing to score yet (no volunteering activity, no check-in); the
  // 100/100 the API still sends must not be shown as a good result. An older API
  // sends no score_basis at all, which means it scored from activity as before.
  const scoreBasis = trimmed(data.score_basis ?? data.scoreBasis) === 'no_data' ? 'no_data' : 'activity';
  const hasScore = loaded && scoreBasis === 'activity';
  const warnings = Array.isArray(data.warnings)
    ? data.warnings.map((warning) => warningLabel(warning, t)).filter(Boolean)
    : [];
  const checkins = Array.isArray(data.recent_checkins)
    ? data.recent_checkins
    : (Array.isArray(data.recentCheckins) ? data.recentCheckins : []);

  return {
    loaded,
    scoreBasis,
    // The page shows the score, risk tag and warnings only when true. The last-told
    // line is shown whenever the API was read (21 Oct 2026): it is a fact about who
    // was told, not part of the score, and a volunteer whose team was told fifteen
    // days ago still needs to see it once there is nothing left to score.
    hasScore,
    score: hasScore ? score : null,
    risk: hasScore ? riskPresentation(data.burnout_risk ?? data.burnoutRisk, t) : null,
    hoursThisWeekLabel: hoursLabel(data.hours_this_week ?? data.hoursThisWeek),
    hoursThisMonthLabel: hoursLabel(data.hours_this_month ?? data.hoursThisMonth),
    streakDays: Number.isFinite(Number(data.streak_days ?? data.streakDays))
      ? Number(data.streak_days ?? data.streakDays)
      : 0,
    warnings: hasScore ? warnings : [],
    moodOptions: [1, 2, 3, 4, 5].map((value) => ({
      value,
      label: moodLabel(value, t),
      checked: value === 3
    })),
    recentCheckins: checkins.map((checkin) => normalizeCheckin(checkin, t)),
    support: normalizeWellbeingSupport(data.support),
    lastToldLabel: (() => {
      const at = loaded ? trimmed(data.last_team_notified_at ?? data.lastTeamNotifiedAt) : '';
      const date = at ? wellbeingDateTimeLabel(at) : '';
      if (!date) return null;
      return t ? t('govuk_alpha_volunteering.wellbeing.last_told', { date }) : `Your community's team was last told on ${date}.`;
    })()
  };
}

// The community's "If you need support now" box, as the API sends it (text plus
// links that are https://, mailto:, tel: or a page on this site). Anything else is dropped.
function normalizeWellbeingSupport(raw) {
  const support = raw && typeof raw === 'object' ? raw : {};
  const text = trimmed(support.text, 2000);
  const links = (Array.isArray(support.links) ? support.links : [])
    .map((link) => ({ label: trimmed(link && link.label, 80), url: trimmed(link && link.url, 500) }))
    .filter((link) => link.label && link.url && (/^(https:\/\/|mailto:|tel:)/i.test(link.url) || (link.url.startsWith('/') && !link.url.startsWith('//'))))
    .map((link) => ({ ...link, internal: link.url.startsWith('/') }));
  if (!text && links.length === 0) return null;
  return { text, links, isDefault: support.is_default === true };
}

function moneyLabel(value) {
  const number = Number.isFinite(Number(value)) ? Number(value) : 0;
  return number.toLocaleString(getRequestIntlLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function percentageLabel(value, total) {
  const amount = Number(value);
  const goal = Number(total);
  if (!Number.isFinite(amount) || !Number.isFinite(goal) || goal <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((amount / goal) * 100)));
}

/**
 * The ways a member can record a gift here. The API accepts any method string;
 * React offers these three for a pledge (0a17f2acd).
 *
 * Card (26 Oct 2026) is not a pledge: it posts the same fields to
 * `POST /api/v2/donations/checkout`, which creates a Stripe-hosted payment page
 * the member is sent to. React offers card donations to every member, so this
 * page does too; a community without card payments set up answers with an error
 * that is shown. A card gift is only ever confirmed by
 * `GET /donations/{id}/checkout-status`, never by the address Stripe returns to.
 */
const PLEDGE_METHODS = ['bank_transfer', 'paypal', 'cash'];
const CARD_METHOD = 'card';
const DONATION_PURPOSE = 'donation';
const DONATION_CHECKOUT_SESSION_KEY = 'donationCheckout';

function donationMethodLabel(value, t = null) {
  const keys = {
    bank_transfer: 'method_bank_transfer',
    paypal: 'method_paypal',
    cash: 'method_cash',
    card: 'method_card',
    stripe: 'method_stripe'
  };
  const method = trimmed(value);
  if (t) return t(`govuk_alpha_volunteering.donations.${keys[method] || 'method_other'}`);
  const labels = { bank_transfer: 'Bank transfer', paypal: 'PayPal', cash: 'Cash', card: 'Card', stripe: 'Card' };
  return labels[method] || method || '—';
}

function donationStatusPresentation(value, t = null) {
  const status = trimmed(value) || 'pending';
  const keys = {
    pending: 'status_pending',
    completed: 'status_completed',
    failed: 'status_failed',
    refunded: 'status_refunded'
  };
  const classNames = {
    pending: 'govuk-tag--yellow',
    completed: 'govuk-tag--green',
    failed: 'govuk-tag--red',
    refunded: 'govuk-tag--grey'
  };
  return {
    value: status,
    label: t
      ? t(`govuk_alpha_volunteering.donations.${keys[status] || 'status_pending'}`)
      : ({ pending: 'Pending', completed: 'Completed', failed: 'Failed', refunded: 'Refunded' }[status] || 'Pending'),
    className: classNames[status] || 'govuk-tag--grey'
  };
}

function givingDayStatusPresentation(value, isActive = false, t = null) {
  const status = trimmed(value) || (isActive ? 'active' : 'ended');
  const keys = {
    active: 'day_status_active',
    upcoming: 'day_status_upcoming',
    ended: 'day_status_ended'
  };
  const classNames = {
    active: 'govuk-tag--green',
    upcoming: 'govuk-tag--blue',
    ended: 'govuk-tag--grey'
  };
  return {
    value: status,
    label: t
      ? t(`govuk_alpha_volunteering.donations.${keys[status] || 'day_status_ended'}`)
      : ({ active: 'Active', upcoming: 'Upcoming', ended: 'Ended' }[status] || 'Ended'),
    className: classNames[status] || 'govuk-tag--grey'
  };
}

function normalizeGivingDay(row, t = null) {
  const day = row && typeof row === 'object' ? row : {};
  const goal = Number(day.goal_amount ?? day.target_amount);
  const raised = Number(day.raised_amount);
  const status = givingDayStatusPresentation(day.status, checked(day.is_active), t);
  const donorCount = Number(day.donor_count);
  const percent = percentageLabel(raised, goal);
  return {
    id: positiveInteger(day.id),
    title: trimmed(day.title ?? day.name),
    description: trimmed(day.description),
    status,
    goalLabel: moneyLabel(goal),
    // Raw numeric alongside the formatted label. Totals MUST sum this, never
    // Number(raisedLabel) — the label is locale-formatted ("1,234.56"), and
    // Number("1,234.56") is NaN, which collapsed the dashboard total to 0.00.
    raised: Number.isFinite(raised) ? raised : 0,
    raisedLabel: moneyLabel(raised),
    donorCount: Number.isFinite(donorCount) ? donorCount : 0,
    endDateLabel: dateLabel(day.end_date ?? day.ends_at ?? day.endsAt),
    percent,
    // Only a live campaign can be given to; an ended one stays visible as a record.
    isLive: status.value === 'active',
    // The organisation a campaign raises money for (25b96a05d), when it names one.
    organizationId: positiveInteger(day.organization_id),
    organizationName: trimmed(day.organization_name)
  };
}

function normalizeDonation(row, t = null) {
  const donation = row && typeof row === 'object' ? row : {};
  return {
    id: positiveInteger(donation.id),
    amountLabel: moneyLabel(donation.amount),
    currency: trimmed(donation.currency),
    status: donationStatusPresentation(donation.status, t),
    methodLabel: donationMethodLabel(donation.payment_method ?? donation.paymentMethod, t),
    createdAtLabel: dateLabel(donation.created_at ?? donation.createdAt),
    message: trimmed(donation.message),
    isAnonymous: checked(donation.is_anonymous ?? donation.isAnonymous),
    // Which campaign and organisation the gift went to (0a17f2acd, 25b96a05d).
    // The API names the campaign even after it has ended.
    givingDayId: positiveInteger(donation.giving_day_id),
    campaignTitle: trimmed(donation.giving_day_title),
    organizationId: positiveInteger(donation.organization_id),
    organizationName: trimmed(donation.organization_name),
    rawAmount: Number.isFinite(Number(donation.amount)) ? Number(donation.amount) : 0
  };
}

function normalizeDonationDashboard(givingDaysResult, donationsResult, t = null) {
  const givingDays = collectionFrom(givingDaysResult).map((day) => normalizeGivingDay(day, t));
  const donations = collectionFrom(donationsResult).map((donation) => normalizeDonation(donation, t));
  const campaignTitles = new Map(givingDays.filter((day) => day.id).map((day) => [day.id, day.title]));
  for (const donation of donations) {
    if (!donation.campaignTitle && donation.givingDayId) donation.campaignTitle = campaignTitles.get(donation.givingDayId) || '';
  }
  const live = givingDays.filter((day) => day.isLive);
  const upcoming = givingDays.filter((day) => day.status.value === 'upcoming');
  const past = givingDays.filter((day) => !day.isLive && day.status.value !== 'upcoming');

  // 🔴 The old tiles added every campaign's donor_count together, so a member who
  // gave to two campaigns was counted twice. React replaced that tile (0a17f2acd)
  // with what THIS member has given, plus their pending pledges; so does this page.
  const raisedLive = live.reduce((total, day) => total + day.raised, 0);
  const given = donations
    .filter((donation) => donation.status.value === 'completed')
    .reduce((total, donation) => total + donation.rawAmount, 0);

  return {
    givingDays,
    liveGivingDays: live,
    upcomingGivingDays: upcoming,
    pastGivingDays: past,
    donations,
    paymentMethods: PLEDGE_METHODS.concat([CARD_METHOD]).map((value, index) => ({
      value,
      label: donationMethodLabel(value, t),
      checked: index === 0
    })),
    stats: {
      liveCampaigns: live.length,
      raisedLiveLabel: moneyLabel(raisedLive),
      givenLabel: moneyLabel(given),
      pendingPledges: donations.filter((donation) => donation.status.value === 'pending').length
    }
  };
}

function alertRowsFrom(result) {
  const data = dataFrom(result);
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.alerts)) return data.alerts;
  if (data && Array.isArray(data.items)) return data.items;
  if (data && Array.isArray(data.data)) return data.data;
  return [];
}

function alertPriorityPresentation(value, t = null) {
  const priority = trimmed(value) || 'urgent';
  return {
    value: priority,
    label: typeof t === 'function'
      ? t(`govuk_alpha_volunteering.emergency.priority_${['normal', 'urgent', 'critical'].includes(priority) ? priority : 'urgent'}`)
      : (ALERT_PRIORITY_LABELS[priority] || headline(priority) || 'Urgent'),
    className: ALERT_PRIORITY_CLASSES[priority] || 'govuk-tag--grey'
  };
}

function normalizeEmergencyAlert(row, t = null) {
  const alert = row && typeof row === 'object' ? row : {};
  const shift = alert.shift && typeof alert.shift === 'object' ? alert.shift : {};
  const opportunity = alert.opportunity && typeof alert.opportunity === 'object' ? alert.opportunity : {};
  const organization = alert.organization && typeof alert.organization === 'object' ? alert.organization : {};
  const coordinator = alert.coordinator && typeof alert.coordinator === 'object' ? alert.coordinator : {};
  const startLabel = dateTimeLabel(shift.start_time ?? shift.startTime);
  const endLabel = dateTimeLabel(shift.end_time ?? shift.endTime);

  return {
    id: positiveInteger(alert.id),
    priority: alertPriorityPresentation(alert.priority, t),
    message: trimmed(alert.message),
    myResponse: trimmed(alert.my_response ?? alert.myResponse) || 'pending',
    skills: formatRequestList(stringArray(alert.required_skills ?? alert.requiredSkills)),
    expiresAtLabel: dateTimeLabel(alert.expires_at ?? alert.expiresAt),
    opportunityTitle: trimmed(opportunity.title) || (typeof t === 'function' ? t('volunteering.detail_title') : 'Volunteering opportunity'),
    location: trimmed(opportunity.location),
    organizationName: trimmed(organization.name),
    coordinatorName: trimmed(coordinator.name),
    shiftLabel: startLabel && endLabel ? `${startLabel} – ${endLabel}` : startLabel
  };
}

function normalizeEmergencyAlertDashboard(result, t = null) {
  const data = dataFrom(result);
  const meta = data && typeof data === 'object' ? data : {};
  const nextCursor = trimmed(meta.cursor ?? meta.next_cursor ?? meta.nextCursor);
  const hasMore = Boolean(meta.has_more ?? meta.hasMore);

  return {
    alerts: alertRowsFrom(result).map((alert) => normalizeEmergencyAlert(alert, t)).filter((alert) => alert.id),
    nextHref: hasMore && nextCursor ? `/volunteering/emergency-alerts?cursor=${encodeURIComponent(nextCursor)}` : ''
  };
}

function groupReservationRowsFrom(result) {
  const data = dataFrom(result);
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.reservations)) return data.reservations;
  if (data && Array.isArray(data.items)) return data.items;
  if (data && Array.isArray(data.data)) return data.data;
  return [];
}

function statusPresentation(value, labels, classNames, fallback) {
  const status = trimmed(value) || fallback;
  return {
    value: status,
    label: labels[status] || headline(status) || headline(fallback),
    className: classNames[status] || 'govuk-tag--grey'
  };
}

function normalizeGroupMember(row, t = null) {
  const member = row && typeof row === 'object' ? row : {};
  const statusValue = Object.hasOwn(GROUP_MEMBER_STATUS_LABELS, trimmed(member.status))
    ? trimmed(member.status)
    : 'pending';
  return {
    id: positiveInteger(member.id ?? member.user_id ?? member.userId),
    name: trimmed(member.name),
    status: {
      ...statusPresentation(statusValue, GROUP_MEMBER_STATUS_LABELS, GROUP_MEMBER_STATUS_CLASSES, 'pending'),
      label: t
        ? t(`govuk_alpha_volunteering.group_signups.member_status_${statusValue}`)
        : GROUP_MEMBER_STATUS_LABELS[statusValue]
    }
  };
}

function normalizeGroupReservation(row, t = null) {
  const reservation = row && typeof row === 'object' ? row : {};
  const shift = reservation.shift && typeof reservation.shift === 'object' ? reservation.shift : {};
  const opportunity = reservation.opportunity && typeof reservation.opportunity === 'object' ? reservation.opportunity : {};
  const organization = reservation.organization && typeof reservation.organization === 'object' ? reservation.organization : {};
  const members = Array.isArray(reservation.members)
    ? reservation.members.map((member) => normalizeGroupMember(member, t))
    : [];
  const confirmedCount = members.filter((member) => member.status.value === 'confirmed').length;
  const maxMembers = positiveInteger(reservation.max_members ?? reservation.maxMembers);
  const isLeader = checked(reservation.is_leader ?? reservation.isLeader);
  const statusValue = Object.hasOwn(GROUP_RESERVATION_STATUS_LABELS, trimmed(reservation.status))
    ? trimmed(reservation.status)
    : 'active';
  const status = {
    ...statusPresentation(statusValue, GROUP_RESERVATION_STATUS_LABELS, GROUP_RESERVATION_STATUS_CLASSES, 'active'),
    label: t
      ? t(`govuk_alpha_volunteering.group_signups.status_${statusValue}`)
      : GROUP_RESERVATION_STATUS_LABELS[statusValue]
  };
  const isCancelled = status.value === 'cancelled';
  const membersCountLabel = maxMembers
    ? (t
      ? t('govuk_alpha_volunteering.group_signups.members_count', { filled: confirmedCount, total: maxMembers })
      : `${confirmedCount} of ${maxMembers} slots filled`)
    : (t
      ? t('govuk_alpha_volunteering.group_signups.members_count_open', { count: members.length })
      : `${members.length} members`);

  return {
    id: positiveInteger(reservation.id),
    groupName: trimmed(reservation.group_name ?? reservation.groupName)
      || (t ? t('govuk_alpha_volunteering.group_signups.title') : 'Group sign-ups'),
    status,
    isLeader,
    isCancelled,
    opportunityId: positiveInteger(opportunity.id),
    opportunityTitle: trimmed(opportunity.title),
    organizationName: trimmed(organization.name),
    location: trimmed(opportunity.location),
    shiftLabel: dateTimeLabel(shift.start_time ?? shift.startTime),
    createdAtLabel: dateLabel(reservation.created_at ?? reservation.createdAt),
    members,
    confirmedCount,
    maxMembers,
    membersCountLabel,
    canAddMembers: isLeader && !isCancelled && (!maxMembers || confirmedCount < maxMembers)
  };
}

// ── Group sign-ups (gap B5, 8 Oct 2026) ──────────────────────────────────────
//
// A leader reserves places on a shift for a group they own or help run, then names
// the members one at a time by searching for them. Every control is its own page,
// so nothing needs JavaScript and nothing asks for a member number. The same rules
// as the website's GroupSignUpTab: groups come from /groups?member=me and only the
// ones the member owns or administers count; shifts come from the opportunity and
// only upcoming ones are offered; the API decides everything else.

function groupSignupNotFound(res) {
  return res.status(404).render('errors/404', { title: res.locals.t('error_pages.404_title') });
}

/** One of the member's reservations, normalised, or null when it is not theirs. */
async function groupReservationFor(token, id, t) {
  const rows = groupReservationRowsFrom(await callApi(token, 'GET', '/group-reservations'));
  return rows
    .map((row) => normalizeGroupReservation(row, t))
    .find((reservation) => reservation.id === id) || null;
}

/** The groups the member may reserve for: ones they own, or help run as an admin. */
async function leaderGroups(req, token) {
  const found = await getGroups(token, { member: 'me', per_page: 100 });
  const profile = await getRequestProfile(req, token).catch(() => null);
  const selfId = positiveInteger(dataFrom(profile)?.id);
  return collectionFrom(found)
    .map((row) => {
      const group = row && typeof row === 'object' ? row : {};
      const membership = group.viewer_membership && typeof group.viewer_membership === 'object'
        ? group.viewer_membership
        : {};
      const role = trimmed(membership.role);
      const owns = selfId !== null && positiveInteger(group.owner_id) === selfId;
      const helpsRun = trimmed(membership.status) === 'active'
        && (membership.is_admin === true || role === 'owner' || role === 'admin');
      return { id: positiveInteger(group.id), name: trimmed(group.name), allowed: owns || helpsRun };
    })
    .filter((group) => group.id && group.name && group.allowed)
    .map(({ id, name }) => ({ id, name }));
}

function normalizeReserveOpportunity(row) {
  const opportunity = row && typeof row === 'object' ? row : {};
  const organization = opportunity.organization && typeof opportunity.organization === 'object' ? opportunity.organization : {};
  return {
    id: positiveInteger(opportunity.id),
    title: trimmed(opportunity.title),
    organizationName: trimmed(organization.name ?? opportunity.organization_name)
  };
}

/** The opportunity's upcoming shifts that still have a place, soonest first. */
function reservableShifts(rows, t, now = Date.now()) {
  return rows
    .map((row) => {
      const shift = row && typeof row === 'object' ? row : {};
      const spots = shift.spots_available ?? shift.spotsAvailable;
      const placesLeft = spots === null || spots === undefined || spots === '' ? null : Number(spots);
      const known = placesLeft !== null && Number.isFinite(placesLeft);
      return {
        id: positiveInteger(shift.id),
        start: shiftEpoch(shift.start_time ?? shift.startTime),
        label: shiftWhenLabel(shift.start_time ?? shift.startTime, shift.end_time ?? shift.endTime, t),
        placesLeft: known ? placesLeft : null,
        placesLabel: known
          ? t('govuk_alpha_volunteering.group_signups.reserve_shift_places_left', { count: placesLeft })
          : ''
      };
    })
    .filter((shift) => shift.id && shift.start !== null && shift.start > now
      && (shift.placesLeft === null || shift.placesLeft > 0))
    .sort((a, b) => a.start - b.start);
}

/** The opportunity, its reservable shifts and the member's groups for the form. */
async function loadReserveChoices(req, token, opportunityId, t) {
  const detail = await callApi(token, 'GET', `/opportunities/${encodeURIComponent(opportunityId)}`);
  const opportunity = normalizeReserveOpportunity(dataFrom(detail));
  if (!opportunity.id) return null;
  const shiftRows = collectionFrom(await callApi(token, 'GET', `/opportunities/${encodeURIComponent(opportunityId)}/shifts`));
  const groups = await leaderGroups(req, token);
  return { opportunity, shifts: reservableShifts(shiftRows, t), groups };
}

function renderGroupReserve(req, res, choices, view = {}) {
  const errors = view.errors || [];
  const values = view.values || {};
  return res.status(view.statusCode || 200).render('volunteering/group-signup-reserve', {
    title: res.locals.t('govuk_alpha_volunteering.group_signups.reserve_title'),
    activeNav: 'volunteering',
    opportunity: choices.opportunity,
    shifts: choices.shifts,
    groups: choices.groups,
    values: {
      shiftId: values.shiftId || '',
      // One group needs no choosing.
      groupId: values.groupId || (choices.groups.length === 1 ? String(choices.groups[0].id) : ''),
      slots: values.slots === undefined ? '1' : values.slots,
      notes: values.notes || ''
    },
    errors,
    fieldErrors: Object.fromEntries(errors.map((error) => [error.field, error.message])),
    failure: view.failure || '',
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}

/** The add-a-member page for a reservation, carrying a status and the search back. */
function groupMemberSearchPage(id, status, query = '') {
  const params = new URLSearchParams();
  params.set('status', status);
  if (query) params.set('q', query);
  return `/volunteering/group-signups/${id}/members/new?${params.toString()}`;
}

function safeguardingRowsFrom(result, keys = []) {
  const data = dataFrom(result);
  if (Array.isArray(data)) return data;
  for (const key of keys) {
    if (data && Array.isArray(data[key])) return data[key];
  }
  if (data && Array.isArray(data.items)) return data.items;
  if (data && Array.isArray(data.data)) return data.data;
  return [];
}

function normalizeSafeguardingTraining(row, t = null) {
  const training = row && typeof row === 'object' ? row : {};
  const type = trimmed(training.training_type ?? training.trainingType);
  const rawStatus = trimmed(training.status);
  const statusValue = Object.hasOwn(SAFEGUARDING_TRAINING_STATUS_LABELS, rawStatus) ? rawStatus : 'pending';
  return {
    id: positiveInteger(training.id),
    trainingName: trimmed(training.training_name ?? training.trainingName),
    provider: trimmed(training.provider),
    type: {
      value: type,
      label: Object.hasOwn(SAFEGUARDING_TRAINING_TYPE_LABELS, type) && t
        ? t(`govuk_alpha_volunteering.safeguarding.training_type_${type}`)
        : (SAFEGUARDING_TRAINING_TYPE_LABELS[type] || headline(type))
    },
    completedAtLabel: dateLabel(training.completed_at ?? training.completedAt),
    expiresAtLabel: dateLabel(training.expires_at ?? training.expiresAt),
    status: {
      ...statusPresentation(statusValue, SAFEGUARDING_TRAINING_STATUS_LABELS, SAFEGUARDING_TRAINING_STATUS_CLASSES, 'pending'),
      label: t
        ? t(`govuk_alpha_volunteering.safeguarding.status_${statusValue}`)
        : SAFEGUARDING_TRAINING_STATUS_LABELS[statusValue]
    }
  };
}

function normalizeSafeguardingIncident(row, t = null) {
  const incident = row && typeof row === 'object' ? row : {};
  const description = trimmed(incident.description);
  const rawSeverity = trimmed(incident.severity);
  const severityValue = Object.hasOwn(SAFEGUARDING_SEVERITY_LABELS, rawSeverity) ? rawSeverity : 'low';
  const rawStatus = trimmed(incident.status);
  const statusValue = Object.hasOwn(SAFEGUARDING_INCIDENT_STATUS_LABELS, rawStatus) ? rawStatus : 'open';
  return {
    id: positiveInteger(incident.id),
    title: trimmed(incident.title),
    description,
    descriptionExcerpt: description.length > 100 ? `${description.slice(0, 97)}...` : description,
    severity: {
      ...statusPresentation(severityValue, SAFEGUARDING_SEVERITY_LABELS, SAFEGUARDING_SEVERITY_CLASSES, 'low'),
      label: t
        ? t(`govuk_alpha_volunteering.safeguarding.severity_${severityValue}`)
        : SAFEGUARDING_SEVERITY_LABELS[severityValue]
    },
    status: {
      ...statusPresentation(statusValue, SAFEGUARDING_INCIDENT_STATUS_LABELS, SAFEGUARDING_INCIDENT_STATUS_CLASSES, 'open'),
      // The same plain words as the report's own page (volunteering-incidents.js).
      label: t
        ? t(`govuk_alpha_volunteering.safeguarding.member_status_${MEMBER_STATUS_WORDS[statusValue] || 'received'}`)
        : SAFEGUARDING_INCIDENT_STATUS_LABELS[statusValue]
    },
    category: trimmed(incident.category),
    organizationName: trimmed(incident.organization_name ?? incident.organizationName),
    createdAtLabel: dateLabel(incident.created_at ?? incident.createdAt)
  };
}

/**
 * The organisations and opportunities a member may say a report is about, from
 * `GET /incidents/report-options`. Rows without a usable id and name are dropped rather
 * than rendered as blank options.
 *
 * An opportunity keeps its `organizationId` so the POST handler can refuse a mismatched
 * pair before sending it — without JavaScript the opportunity list cannot be filtered by
 * the organisation chosen above it.
 */
function normalizeIncidentReportOptions(result) {
  const data = dataFrom(result);
  const source = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  const organisations = (Array.isArray(source.organisations) ? source.organisations : [])
    .map((row) => ({
      id: positiveInteger(row?.id),
      name: trimmed(row?.name)
    }))
    .filter((row) => row.id && row.name);
  const opportunities = (Array.isArray(source.opportunities) ? source.opportunities : [])
    .map((row) => {
      const title = trimmed(row?.title);
      const organizationName = trimmed(row?.organization_name);
      return {
        id: positiveInteger(row?.id),
        title,
        organizationId: positiveInteger(row?.organization_id),
        organizationName,
        // Two names joined by a dash — no words of our own to translate.
        label: organizationName ? `${title} — ${organizationName}` : title
      };
    })
    .filter((row) => row.id && row.title);
  return { organisations, opportunities };
}

async function loadIncidentReportOptions(token) {
  return normalizeIncidentReportOptions(
    await callApi(token, 'GET', '/incidents/report-options')
  );
}

/**
 * The latest calendar date it can be anywhere on Earth right now (UTC+14).
 *
 * 🔴 Comparing against the web server's own "today" would refuse a member in Japan or
 * New Zealand who reports something that happened today, their time, while it is still
 * yesterday on the server. This local check only exists to catch an obviously future
 * date early; the API makes the final decision, and its refusal is mapped to the same
 * message.
 */
function latestPossibleToday(now = Date.now()) {
  return new Date(now + 14 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * Members a report may be about, for the "Is this about a particular person?" search.
 * The reporter is left out: a report is about someone else. Not the member search: that
 * leaves out anyone the reporter has a block with, and a block must never keep somebody
 * out of a report.
 */
async function searchIncidentPeople(req, token, query) {
  const [found, profile] = await Promise.all([
    callApi(token, 'GET', `/incidents/report-options?person=${encodeURIComponent(query)}`),
    getRequestProfile(req, token).catch(() => null)
  ]);
  const self = dataFrom(profile);
  const selfId = positiveInteger(self && self.id);
  const people = dataFrom(found)?.people;
  return (Array.isArray(people) ? people : [])
    .map((row) => ({ id: positiveInteger(row?.id), name: trimmed(row?.name) }))
    .filter((row) => row.id && row.name && row.id !== selfId);
}

/** Which incident refusal is this? Field-specific 422s get a specific answer. */
function incidentFailureStatus(error) {
  if (error instanceof ApiError && error.status === 422) {
    const field = apiErrorField(error);
    if (field === 'opportunity_id') return 'incident-opportunity-mismatch';
    if (field === 'incident_date') return 'incident-date-future';
  }
  return 'incident-failed';
}

function normalizeWaitlistEntry(row, t = null) {
  const entry = row && typeof row === 'object' ? row : {};
  const shift = entry.shift && typeof entry.shift === 'object' ? entry.shift : {};
  const opportunity = entry.opportunity && typeof entry.opportunity === 'object' ? entry.opportunity : {};
  const organization = entry.organization && typeof entry.organization === 'object' ? entry.organization : {};
  const status = trimmed(entry.status) || 'waiting';
  const position = Number(entry.position);
  return {
    id: positiveInteger(entry.id),
    position: Number.isFinite(position) ? position : 0,
    status,
    isNotified: status === 'notified',
    shiftId: positiveInteger(shift.id ?? entry.shift_id ?? entry.shiftId),
    opportunityId: positiveInteger(opportunity.id ?? entry.opportunity_id ?? entry.opportunityId),
    title: trimmed(opportunity.title)
      || (t ? t('govuk_alpha.volunteering.detail_title') : 'Volunteering opportunity'),
    location: trimmed(opportunity.location),
    organizationName: trimmed(organization.name),
    shiftLabel: dateTimeLabel(shift.start_time ?? shift.startTime),
    joinedAtLabel: dateTimeLabel(entry.joined_at ?? entry.joinedAt ?? entry.created_at ?? entry.createdAt),
    // When an unclaimed offer passes to the next person (API `expires_at`, set only
    // while the entry is 'notified').
    claimByLabel: status === 'notified' ? dateTimeLabel(entry.expires_at ?? entry.expiresAt) : ''
  };
}

/**
 * A shift time as a UTC epoch. The API sends the platform's naive wall-clock time
 * ("YYYY-MM-DD HH:mm:ss", UTC); a value carrying its own zone or offset is honoured.
 * The same reading as routes/volunteering-shifts.js.
 */
function shiftEpoch(value) {
  const text = trimmed(value);
  if (/(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(text) && text.includes('T')) {
    const parsed = Date.parse(text);
    return Number.isNaN(parsed) ? null : parsed;
  }
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return null;
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6] || 0));
}

/** "Saturday 14 March 2099, 09:00 to 12:00" for a shift, in the member's language. */
function shiftWhenLabel(startValue, endValue, t = null) {
  const start = shiftEpoch(startValue);
  if (start === null) return '';
  const locale = getRequestIntlLocale();
  const day = new Intl.DateTimeFormat(locale, {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'
  }).format(new Date(start));
  const clock = (epoch) => new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })
    .format(new Date(epoch));
  const end = shiftEpoch(endValue);
  if (end === null) return `${day}, ${clock(start)}`;
  const range = t
    ? t('govuk_alpha.vol_depth.swap_time_range', { start: clock(start), end: clock(end) })
    : `${clock(start)} to ${clock(end)}`;
  return `${day}, ${range}`;
}

function normalizeMyShift(row, t = null) {
  const shift = row && typeof row === 'object' ? row : {};
  const id = positiveInteger(shift.id ?? shift.shift_id ?? shift.shiftId);
  const title = trimmed(shift.opportunity_title ?? shift.opportunityTitle ?? shift.title) || 'Volunteering opportunity';
  const startValue = shift.start_time ?? shift.startTime;
  const when = shiftWhenLabel(startValue, shift.end_time ?? shift.endTime, t);
  return {
    id,
    opportunityId: positiveInteger(shift.opportunity_id ?? shift.opportunityId),
    title,
    whenLabel: when,
    start: shiftEpoch(startValue),
    label: when ? `${title} — ${when}` : title
  };
}

/** The member's own shifts that have not started yet, soonest first. */
function upcomingOwnShifts(rows, t = null, now = Date.now()) {
  return rows
    .map((row) => normalizeMyShift(row, t))
    .filter((shift) => shift.id && shift.start !== null && shift.start > now)
    .sort((a, b) => a.start - b.start);
}

function normalizeSwapShift(row, t = null) {
  const shift = row && typeof row === 'object' ? row : {};
  return {
    id: positiveInteger(shift.id),
    title: trimmed(shift.opportunity_title ?? shift.opportunityTitle)
      || (t ? t('govuk_alpha.volunteering.detail_title') : 'Volunteering opportunity'),
    organizationName: trimmed(shift.organization_name ?? shift.organizationName),
    startLabel: dateTimeLabel(shift.start_time ?? shift.startTime)
  };
}

function normalizeSwapRequest(row, t = null) {
  const swap = row && typeof row === 'object' ? row : {};
  const direction = trimmed(swap.direction) === 'received' ? 'received' : 'sent';
  const statusValue = Object.hasOwn(SWAP_STATUS_LABELS, trimmed(swap.status)) ? trimmed(swap.status) : 'pending';
  const completed = statusValue === 'accepted' || statusValue === 'admin_approved';
  const requester = swap.requester && typeof swap.requester === 'object' ? swap.requester : {};
  const recipient = swap.recipient && typeof swap.recipient === 'object' ? swap.recipient : {};
  return {
    id: positiveInteger(swap.id),
    direction,
    directionLabel: t
      ? t(`govuk_alpha.vol_depth.swap_${direction}`)
      : (direction === 'sent' ? 'Sent' : 'Received'),
    directionClassName: direction === 'sent' ? 'govuk-tag--blue' : 'govuk-tag--purple',
    status: {
      ...statusPresentation(statusValue, SWAP_STATUS_LABELS, SWAP_STATUS_CLASSES, 'pending'),
      label: t ? t(`govuk_alpha.vol_depth.swap_status_${statusValue}`) : SWAP_STATUS_LABELS[statusValue]
    },
    message: trimmed(swap.message),
    requesterName: trimmed(requester.name),
    recipientName: trimmed(recipient.name),
    originalShift: normalizeSwapShift(swap.original_shift ?? swap.originalShift, t),
    proposedShift: normalizeSwapShift(swap.proposed_shift ?? swap.proposedShift, t),
    // `original_shift` is always the requester's own and `proposed_shift` the one they
    // asked for, so which is "yours" depends on the direction (as on the website's
    // ShiftSwapsTab). Labelling the original "Their shift" on a request you SENT named
    // your own shift as someone else's.
    ownShift: normalizeSwapShift(direction === 'received'
      ? (swap.proposed_shift ?? swap.proposedShift)
      : (swap.original_shift ?? swap.originalShift), t),
    otherShift: normalizeSwapShift(direction === 'received'
      ? (swap.original_shift ?? swap.originalShift)
      : (swap.proposed_shift ?? swap.proposedShift), t),
    // Once the swap has gone through the two members have changed places, so "Your
    // shift" would name the shift the reader no longer has (found walking the journey,
    // 19 Oct 2026). A completed card says which shift the reader gave up and which they
    // now hold instead.
    ownShiftLabel: t
      ? t(`govuk_alpha.vol_depth.${completed ? 'swap_shift_gave_up' : 'swap_your_shift'}`)
      : (completed ? 'Shift you gave up' : 'Your shift'),
    otherShiftLabel: t
      ? t(`govuk_alpha.vol_depth.${completed ? 'swap_shift_now_have' : (direction === 'received' ? 'swap_original_shift' : 'swap_proposed_shift')}`)
      : (completed ? 'Shift you now have' : (direction === 'received' ? 'Their shift' : 'Proposed shift'))
  };
}

// Shown only when the API omits an organisation's name. Translated, never an
// English literal: the word "Organisation" already exists in all 11 catalogues.
function organisationFallbackName(t) {
  return typeof t === 'function' ? t('volunteering.organization') : '';
}

function normalizeVolunteerOrganizationCard(row, t = null) {
  const organization = row && typeof row === 'object' ? row : {};
  const id = positiveInteger(organization.id);
  const statusValue = trimmed(organization.status) || 'pending';
  const roleValue = trimmed(organization.member_role ?? organization.memberRole ?? organization.role) || 'member';
  const website = trimmed(organization.website);
  const websiteHref = /^https?:\/\//i.test(website) ? website : '';
  return {
    id,
    name: trimmed(organization.name) || organisationFallbackName(t),
    status: {
      ...statusPresentation(statusValue, VOLUNTEER_ORG_STATUS_LABELS, VOLUNTEER_ORG_STATUS_CLASSES, 'pending'),
      label: Object.hasOwn(VOLUNTEER_ORG_STATUS_LABELS, statusValue) && t
        ? t(`govuk_alpha.volunteering.status_values.${statusValue}`)
        : (VOLUNTEER_ORG_STATUS_LABELS[statusValue] || headline(statusValue))
    },
    roleValue,
    roleLabel: Object.hasOwn(VOLUNTEER_ORG_ROLE_LABELS, roleValue) && t
      ? t(`govuk_alpha.volunteering.roles.${roleValue}`)
      : (VOLUNTEER_ORG_ROLE_LABELS[roleValue] || headline(roleValue) || 'Member'),
    contactEmail: trimmed(organization.contact_email ?? organization.contactEmail ?? organization.email),
    website,
    websiteHref,
    description: trimmed(htmlToPlainText(organization.description), 220),
    canManage: ['owner', 'admin'].includes(roleValue),
    isApproved: ['approved', 'active'].includes(statusValue)
  };
}

function normalizeRecommendedShift(row, t = null) {
  const shift = row && typeof row === 'object' ? row : {};
  const matchScore = Number(shift.match_score ?? shift.matchScore);
  const spotsRemaining = Number(shift.spots_remaining ?? shift.spotsRemaining);
  return {
    id: positiveInteger(shift.shift_id ?? shift.shiftId ?? shift.id),
    opportunityId: positiveInteger(shift.opportunity_id ?? shift.opportunityId),
    title: trimmed(shift.title ?? shift.opportunity_title ?? shift.opportunityTitle)
      || (t ? t('govuk_alpha.volunteering.detail_title') : 'Volunteering opportunity'),
    organizationName: trimmed(shift.organization_name ?? shift.organizationName),
    location: trimmed(shift.location),
    startLabel: bladeDateTimeLabel(shift.start_time ?? shift.startTime),
    spotsRemaining: Number.isFinite(spotsRemaining) ? spotsRemaining : 0,
    matchScore: Number.isFinite(matchScore) ? Math.max(0, Math.min(100, Math.round(matchScore))) : 0,
    alreadyApplied: Boolean(shift.already_applied ?? shift.alreadyApplied)
  };
}

function volunteeringMyOrganisationsNextHref(roleFilter, meta) {
  const nextCursor = trimmed(meta.cursor ?? meta.next_cursor ?? meta.nextCursor);
  const hasMore = Boolean(meta.has_more ?? meta.hasMore);
  if (!hasMore || !nextCursor) {
    return '';
  }

  const params = new URLSearchParams();
  if (roleFilter) params.set('role', roleFilter);
  params.set('cursor', nextCursor);
  return `/volunteering/my-organisations?${params.toString()}`;
}

function normalizeOrgStats(result, t = null) {
  const data = dataFrom(result);
  const stats = data && typeof data === 'object' ? data : {};
  const orgStatus = trimmed(stats.status) || 'approved';
  return {
    orgName: trimmed(stats.org_name ?? stats.orgName) || organisationFallbackName(t),
    orgStatus,
    isApproved: ['approved', 'active'].includes(orgStatus),
    activeOpportunities: Number(stats.active_opportunities ?? stats.activeOpportunities) || 0,
    pendingApplications: Number(stats.pending_applications ?? stats.pendingApplications) || 0,
    pendingHours: Number(stats.pending_hours ?? stats.pendingHours) || 0,
    totalVolunteers: Number(stats.total_volunteers ?? stats.totalVolunteers) || 0,
    totalApprovedHoursLabel: hoursLabel(stats.total_approved_hours ?? stats.totalApprovedHours),
    walletBalanceLabel: hoursLabel(stats.wallet_balance ?? stats.walletBalance),
    autoPayEnabled: checked(stats.auto_pay_enabled ?? stats.autoPayEnabled)
  };
}

function normalizeOrgDetail(result) {
  const data = dataFrom(result);
  const organization = data && typeof data === 'object' ? data : {};
  return {
    id: positiveInteger(organization.id),
    name: trimmed(organization.name),
    description: trimmed(organization.description),
    contactEmail: trimmed(organization.contact_email ?? organization.contactEmail ?? organization.email),
    website: trimmed(organization.website)
  };
}

function normalizeOrgApplication(row, t = null) {
  const application = row && typeof row === 'object' ? row : {};
  const user = application.user && typeof application.user === 'object' ? application.user : {};
  const opportunity = application.opportunity && typeof application.opportunity === 'object' ? application.opportunity : {};
  const shift = application.shift && typeof application.shift === 'object' ? application.shift : null;
  return {
    id: positiveInteger(application.id),
    status: trimmed(application.status) || 'pending',
    message: trimmed(application.message),
    createdAtLabel: dateLabel(application.created_at ?? application.createdAt),
    applicant: {
      id: positiveInteger(user.id ?? application.user_id ?? application.userId),
      name: trimmed(user.name ?? application.user_name ?? application.userName)
        || (typeof t === 'function' ? t('govuk_alpha.vol_org.applicant_unknown') : 'A volunteer'),
      email: trimmed(user.email ?? application.user_email ?? application.userEmail)
    },
    opportunity: {
      id: positiveInteger(opportunity.id ?? application.opportunity_id ?? application.opportunityId),
      title: trimmed(opportunity.title ?? application.opportunity_title ?? application.opportunityTitle) || 'Volunteering opportunity'
    },
    shiftLabel: shift ? dateTimeLabel(shift.start_time ?? shift.startTime) : ''
  };
}

function normalizeOrgPendingHour(row, t = null) {
  const log = row && typeof row === 'object' ? row : {};
  const user = log.user && typeof log.user === 'object' ? log.user : {};
  const opportunity = log.opportunity && typeof log.opportunity === 'object' ? log.opportunity : {};
  return {
    id: positiveInteger(log.id),
    hoursLabel: hoursLabel(log.hours),
    dateLabel: dateLabel(log.date ?? log.date_logged ?? log.dateLogged),
    description: trimmed(log.description),
    volunteer: {
      id: positiveInteger(user.id ?? log.user_id ?? log.userId),
      name: trimmed(user.name ?? log.user_name ?? log.userName)
        || (typeof t === 'function' ? t('govuk_alpha.vol_org.applicant_unknown') : 'A volunteer')
    },
    opportunity: {
      id: positiveInteger(opportunity.id ?? log.opportunity_id ?? log.opportunityId),
      title: trimmed(opportunity.title ?? log.opportunity_title ?? log.opportunityTitle)
    }
  };
}

function normalizeOrgVolunteer(row, t = null) {
  const volunteer = row && typeof row === 'object' ? row : {};
  const totalHours = Number(volunteer.total_hours ?? volunteer.totalHours);
  const appliedAt = volunteer.applied_at ?? volunteer.appliedAt;
  const retiredAt = volunteer.retired_at ?? volunteer.retiredAt;
  return {
    retiredOnLabel: retiredAt && typeof t === 'function'
      ? t('govuk_alpha_volunteering.org_roster.retired_on', { date: dateLabel(retiredAt) })
      : '',
    id: positiveInteger(volunteer.id),
    name: trimmed(volunteer.name) || (typeof t === 'function' ? t('members.unknown_member') : 'Unknown member'),
    email: trimmed(volunteer.email),
    totalHoursLabel: (Number.isFinite(totalHours) ? totalHours : 0).toLocaleString(getRequestIntlLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    applicationsCount: Number(volunteer.applications_count ?? volunteer.applicationsCount) || 0,
    appliedAtLabel: dateLabel(appliedAt),
    appliedAtIso: isoDateTime(appliedAt)
  };
}

function orgVolunteersNextHref(orgId, meta, show = 'active') {
  const nextCursor = trimmed(meta.cursor ?? meta.next_cursor ?? meta.nextCursor);
  const hasMore = Boolean(meta.has_more ?? meta.hasMore);
  return hasMore && nextCursor ? orgVolunteersHref(orgId, nextCursor, show) : '';
}

function normalizeOrgWalletSummary(result) {
  const data = dataFrom(result);
  const summary = data && typeof data === 'object' ? data : {};
  return {
    balanceLabel: hoursLabel(summary.balance),
    totalDepositedLabel: hoursLabel(summary.total_deposited ?? summary.totalDeposited),
    totalPaidOutLabel: hoursLabel(summary.total_paid_out ?? summary.totalPaidOut),
    pendingHoursValueLabel: hoursLabel(summary.pending_hours_value ?? summary.pendingHoursValue)
  };
}

function normalizeOrgWalletTransaction(row) {
  const transaction = row && typeof row === 'object' ? row : {};
  return {
    id: positiveInteger(transaction.id),
    createdAtLabel: dateTimeLabel(transaction.created_at ?? transaction.createdAt) || '—',
    typeLabel: headline(transaction.type) || 'Transaction',
    amountLabel: hoursLabel(transaction.amount),
    balanceAfterLabel: hoursLabel(transaction.balance_after ?? transaction.balanceAfter),
    description: trimmed(transaction.description)
  };
}

function expenseRowsFrom(result) {
  const data = dataFrom(result);
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.expenses)) return data.expenses;
  if (data && Array.isArray(data.items)) return data.items;
  if (data && Array.isArray(data.data)) return data.data;
  return [];
}

function expenseStatusPresentation(value, t = null) {
  const rawStatus = trimmed(value);
  const status = ['pending', 'approved', 'rejected', 'paid'].includes(rawStatus) ? rawStatus : 'pending';
  const labels = {
    pending: 'Pending',
    approved: 'Approved',
    rejected: 'Rejected',
    paid: 'Paid'
  };
  const classNames = {
    pending: 'govuk-tag--yellow',
    approved: 'govuk-tag--green',
    rejected: 'govuk-tag--red',
    paid: 'govuk-tag--blue'
  };
  return {
    value: status,
    label: t ? t(`govuk_alpha_volunteering.expenses.status_${status}`) : labels[status],
    className: classNames[status] || 'govuk-tag--grey'
  };
}

function normalizeExpense(row, t = null) {
  const expense = row && typeof row === 'object' ? row : {};
  const type = trimmed(expense.expense_type ?? expense.expenseType);
  const status = expenseStatusPresentation(expense.status, t);
  const currency = trimmed(expense.currency);
  return {
    id: positiveInteger(expense.id),
    type,
    typeLabel: Object.hasOwn(EXPENSE_TYPE_LABELS, type) && t
      ? t(`govuk_alpha_volunteering.expenses.type_${type}`)
      : (EXPENSE_TYPE_LABELS[type] || headline(type) || (t ? t('govuk_alpha_volunteering.expenses.type_other') : 'Other')),
    // Raw numeric for summing; amountLabel is locale-formatted and Number()s to NaN.
    amount: Number.isFinite(Number(expense.amount)) ? Number(expense.amount) : 0,
    amountLabel: moneyLabel(expense.amount),
    currency,
    amountWithCurrency: `${currency ? `${currency} ` : ''}${moneyLabel(expense.amount)}`,
    description: trimmed(expense.description),
    status,
    submittedAtLabel: dateLabel(expense.submitted_at ?? expense.submittedAt ?? expense.created_at ?? expense.createdAt),
    reviewNotes: trimmed(expense.review_notes ?? expense.reviewNotes)
  };
}

function normalizeExpenseDashboard(expensesResult, organizationsResult, t = null) {
  const data = dataFrom(expensesResult);
  const statsData = data && typeof data === 'object' && data.stats && typeof data.stats === 'object'
    ? data.stats
    : {};
  const expenses = expenseRowsFrom(expensesResult).map((expense) => normalizeExpense(expense, t));
  const fallbackStats = expenses.reduce((totals, expense) => {
    const amount = expense.amount;
    return {
      totalClaimed: totals.totalClaimed + amount,
      approved: totals.approved + (['approved', 'paid'].includes(expense.status.value) ? amount : 0),
      paid: totals.paid + (expense.status.value === 'paid' ? amount : 0)
    };
  }, { totalClaimed: 0, approved: 0, paid: 0 });

  return {
    expenses,
    organizations: collectionFrom(organizationsResult).map(normalizeOrganization).filter(Boolean),
    expenseTypes: EXPENSE_TYPES.map((type) => ({
      ...type,
      label: t ? t(`govuk_alpha_volunteering.expenses.type_${type.value}`) : type.label
    })),
    stats: {
      totalClaimedLabel: moneyLabel(statsData.total_submitted ?? statsData.total_claimed ?? fallbackStats.totalClaimed),
      approvedLabel: moneyLabel(statsData.approved_total ?? statsData.total_approved ?? fallbackStats.approved),
      paidLabel: moneyLabel(statsData.paid_total ?? statsData.total_paid ?? fallbackStats.paid)
    }
  };
}

function normalizeOrganization(row, t = null) {
  const organization = row && typeof row === 'object' ? row : {};
  const id = positiveInteger(organization.id);
  return id === null ? null : {
    id,
    name: trimmed(organization.name) || organisationFallbackName(t)
  };
}

function normalizeApplication(row, t = null) {
  const application = row && typeof row === 'object' ? row : {};
  const opportunity = application.opportunity && typeof application.opportunity === 'object'
    ? application.opportunity
    : {};
  const organization = application.organization && typeof application.organization === 'object'
    ? application.organization
    : {};
  return {
    id: positiveInteger(application.id),
    status: trimmed(application.status),
    opportunity: {
      id: positiveInteger(opportunity.id ?? application.opportunity_id ?? application.opportunityId),
      title: trimmed(opportunity.title ?? application.opportunity_title ?? application.opportunityTitle)
    },
    organization: normalizeOrganization({
      id: organization.id ?? application.organization_id ?? application.organizationId,
      name: organization.name ?? application.organization_name ?? application.organizationName
    }, t)
  };
}

function hoursOrganizations(organizations, applications) {
  const byId = new Map();
  for (const organization of organizations.map(normalizeOrganization).filter(Boolean)) {
    byId.set(organization.id, organization);
  }
  for (const application of applications) {
    if (application.organization) {
      byId.set(application.organization.id, application.organization);
    }
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
}

/**
 * The opportunities a volunteer may name on an expense claim: ones they were
 * accepted onto, grouped by organisation. The page works without JavaScript, so
 * it is one list (an optgroup per organisation) checked again on submit.
 */
function expenseOpportunityGroups(applications) {
  const groups = new Map();
  for (const application of applications) {
    if (application.status !== 'approved' || !application.organization || !application.opportunity.id) continue;
    const org = application.organization;
    if (!groups.has(org.id)) groups.set(org.id, { organization: org, opportunities: [] });
    const group = groups.get(org.id);
    if (!group.opportunities.some((opp) => opp.id === application.opportunity.id)) {
      group.opportunities.push({
        id: application.opportunity.id,
        title: application.opportunity.title || `#${application.opportunity.id}`
      });
    }
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      opportunities: group.opportunities.sort((a, b) => a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }))
    }))
    .sort((a, b) => a.organization.name.localeCompare(b.organization.name, 'en', { sensitivity: 'base' }));
}

function hourStatusPresentation(status, t = null) {
  const value = trimmed(status) || 'pending';
  if (value === 'pending') {
    return {
      value,
      label: t ? t('govuk_alpha.vol_clarity.status_submitted') : 'Submitted',
      className: 'govuk-tag--yellow',
      note: t
        ? t('govuk_alpha.vol_clarity.status_pending_note')
        : 'Waiting for the organisation to review and approve these hours.'
    };
  }
  if (value === 'approved') {
    return {
      value,
      label: t ? t('govuk_alpha.volunteering.status_values.approved') : 'Approved',
      className: 'govuk-tag--green',
      note: t
        ? t('govuk_alpha.vol_clarity.status_approved_credited')
        : 'Approved. The time credits for these hours have been added to your wallet automatically.'
    };
  }
  if (value === 'declined' || value === 'rejected') {
    return {
      value,
      label: t ? t('govuk_alpha.volunteering.status_values.declined') : 'Declined',
      className: 'govuk-tag--red',
      note: ''
    };
  }
  const key = `govuk_alpha.volunteering.status_values.${value}`;
  const translated = t ? t(key) : key;
  return {
    value,
    label: translated !== key ? translated : headline(value),
    className: 'govuk-tag--grey',
    note: ''
  };
}

function normalizeHourLog(row, t = null) {
  const log = row && typeof row === 'object' ? row : {};
  const organization = log.organization && typeof log.organization === 'object' ? log.organization : {};
  const status = hourStatusPresentation(log.status, t);
  return {
    id: positiveInteger(log.id),
    dateLabel: dateLabel(log.date ?? log.date_logged ?? log.dateLogged ?? log.logged_at ?? log.loggedAt ?? log.created_at),
    hoursLabel: hoursLabel(log.hours),
    status,
    organizationName: trimmed(organization.name ?? log.organization_name ?? log.organizationName),
    description: trimmed(log.description)
  };
}

/** An API page cursor from the query string: opaque base64, refused if it is anything else. */
function pageCursor(value) {
  const text = trimmed(value, 64);
  return /^[A-Za-z0-9+/=_-]{1,64}$/.test(text) ? text : '';
}

/** The cursor for the next page, when the API says there is one. */
function nextPageCursor(result) {
  const data = dataFrom(result);
  if (!data || typeof data !== 'object' || Array.isArray(data)) return '';
  return data.has_more ? pageCursor(data.cursor) : '';
}

/** One shift the member holds (GET /v2/volunteering/shifts), upcoming or past. */
function normalizeHeldShift(row, now = Date.now(), t = null) {
  const shift = row && typeof row === 'object' ? row : {};
  const startValue = shift.start_time ?? shift.startTime;
  const endValue = shift.end_time ?? shift.endTime;
  // Shift times are wall-clock times, read the way the rest of the shift pages read them.
  const finishes = shiftEpoch(endValue) ?? shiftEpoch(startValue);
  return {
    id: positiveInteger(shift.id),
    whenLabel: shiftWhenLabel(startValue, endValue, t),
    opportunityId: positiveInteger(shift.opportunity_id),
    opportunityTitle: trimmed(shift.opportunity_title),
    location: trimmed(shift.location),
    isPast: finishes !== null && finishes < now
  };
}

function normalizeCertificate(row, t = null) {
  const certificate = row && typeof row === 'object' ? row : {};
  const code = trimmed(certificate.verification_code ?? certificate.verificationCode);
  const dateRange = certificate.date_range && typeof certificate.date_range === 'object'
    ? certificate.date_range
    : (certificate.dateRange && typeof certificate.dateRange === 'object' ? certificate.dateRange : {});
  const organizations = Array.isArray(certificate.organizations)
    ? certificate.organizations
    : (Array.isArray(certificate.organisations) ? certificate.organisations : []);
  const totalHoursLabel = hoursLabel(certificate.total_hours ?? certificate.totalHours);
  // Withdrawn by the community (gap D8): it fails every check and the server
  // refuses its printable copy, so neither is offered.
  const revokedAt = certificate.revoked_at ?? certificate.revokedAt ?? null;
  const revoked = Boolean(revokedAt);

  return {
    verificationCode: code,
    revoked,
    revokedAtLabel: revoked ? dateLabel(revokedAt) : '',
    totalHoursLabel,
    heading: t
      ? t('govuk_alpha.vol_depth.certificate_hours', { hours: totalHoursLabel })
      : `${totalHoursLabel} hours of approved volunteering`,
    rangeStartLabel: dateLabel(dateRange.start ?? certificate.start_date ?? certificate.startDate),
    rangeEndLabel: dateLabel(dateRange.end ?? certificate.end_date ?? certificate.endDate),
    generatedAtLabel: dateLabel(certificate.generated_at ?? certificate.generatedAt),
    organizations: organizations.map((organization) => {
      const name = trimmed(organization?.name)
        || (t ? t('govuk_alpha.vol_depth.certificate_independent') : 'Independent volunteering');
      const organizationHoursLabel = hoursLabel(organization?.hours);
      return {
        name,
        hoursLabel: organizationHoursLabel,
        label: t
          ? t('govuk_alpha.vol_depth.certificate_org_hours', { name, hours: organizationHoursLabel })
          : `${name} (${organizationHoursLabel} hours)`
      };
    }),
    downloadPath: code && !revoked ? `/volunteering/certificates/${encodeURIComponent(code)}/download` : ''
  };
}

function normalizeManageableOrganization(row) {
  const organization = row && typeof row === 'object' ? row : {};
  const id = positiveInteger(organization.id);
  const role = trimmed(organization.member_role ?? organization.memberRole ?? organization.role).toLowerCase();
  const status = trimmed(organization.status ?? organization.membership_status ?? organization.membershipStatus).toLowerCase();
  if (
    id === null
    || !['owner', 'admin'].includes(role)
    || !['approved', 'active'].includes(status)
  ) {
    return null;
  }

  return {
    id,
    name: trimmed(organization.name) || `#${id}`
  };
}

function normalizeCategory(row) {
  const category = row && typeof row === 'object' ? row : {};
  const id = positiveInteger(category.id);
  if (id === null) return null;

  return {
    id,
    name: trimmed(category.name) || `#${id}`
  };
}

function createOpportunityStatus(status, t = null) {
  if (status === 'opp-validation') {
    return {
      type: 'validation',
      errors: [
        { href: '#organization_id', text: t ? t('govuk_alpha_volunteering.create_opp.error_org_required') : 'Select an organisation' },
        { href: '#title', text: t ? t('govuk_alpha_volunteering.create_opp.error_title_required') : 'Enter an opportunity title' },
        { href: '#description', text: t ? t('govuk_alpha_volunteering.create_opp.error_description_required') : 'Enter a description' }
      ]
    };
  }

  const messages = {
    'opp-forbidden': 'govuk_alpha_volunteering.create_opp.forbidden',
    'opp-org-not-found': 'govuk_alpha_volunteering.create_opp.org_not_found',
    'opp-create-failed': 'govuk_alpha_volunteering.create_opp.create_failed'
  };

  return messages[status]
    ? { type: 'error', message: t ? t(messages[status]) : messages[status] }
    : null;
}


/**
 * A member's accessibility needs, keyed by need type.
 *
 * 🔴 This used to collapse EVERY need into one shared detail set — it kept the
 * first non-empty description, accommodations and emergency contact it saw across
 * all rows, and the save handler then fanned that one set back across every
 * selected need. A member who recorded a mobility need AND a separate sensory need
 * saw one description here, and saving overwrote the other permanently. On the
 * accessibility page of the frontend built for disabled members.
 *
 * The API has always stored these per need — `VolunteerFormService::updateAccessibilityNeeds`
 * writes description / accommodations_required / emergency_contact_name /
 * emergency_contact_phone on each row — so the collapse was purely this frontend's.
 *
 * 🔴 `unknownNeeds` matters because that API call is a DELETE-AND-REPLACE of every
 * need for the member: anything not sent back is destroyed. A need whose type this
 * build does not recognise (a type added server-side later) would therefore be
 * silently deleted by an ordinary save, so those rows are carried through the form
 * untouched instead.
 */
function accessibilityPayload(rows) {
  const selected = [];
  const detailsByType = {};
  const unknownNeeds = [];

  for (const item of rows) {
    const row = item && typeof item === 'object' ? item : {};
    const needType = trimmed(row.need_type ?? row.needType);
    if (!needType) continue;

    const details = {
      description: trimmed(row.description),
      accommodations: trimmed(row.accommodations_required ?? row.accommodationsRequired),
      emergencyName: trimmed(row.emergency_contact_name ?? row.emergencyContactName),
      emergencyPhone: trimmed(row.emergency_contact_phone ?? row.emergencyContactPhone)
    };

    if (!ACCESSIBILITY_NEED_TYPES.some((type) => type.value === needType)) {
      unknownNeeds.push({ needType, ...details });
      continue;
    }

    selected.push(needType);
    detailsByType[needType] = details;
  }

  return {
    selectedTypes: [...new Set(selected)],
    detailsByType,
    unknownNeeds
  };
}

router.get('/certificates', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }

  let certificates = [];
  let loadError = null;
  let nextHref = '';
  try {
    // Laravel pages certificates by cursor (VolunteerCertificateController::
    // myCertificates returns { items, cursor, has_more }); only the newest 20
    // were reachable before.
    const listParams = new URLSearchParams({ per_page: '50' });
    const cursor = trimmed(req.query.cursor).slice(0, 200);
    if (cursor) listParams.set('cursor', cursor);
    const listResult = await callApi(token, 'GET', `/certificates?${listParams.toString()}`);
    certificates = collectionFrom(listResult)
      .map((certificate) => normalizeCertificate(certificate, res.locals.t));
    const listData = dataFrom(listResult) || {};
    if (listData.has_more === true && listData.cursor) {
      nextHref = `/volunteering/certificates?${new URLSearchParams({ cursor: String(listData.cursor) }).toString()}`;
    }
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    loadError = res.locals.t('govuk_alpha.vol_depth.certificates_error');
  }

  return res.render('volunteering/certificates', {
    title: res.locals.t('govuk_alpha.vol_depth.certificates_title'),
    activeNav: 'volunteering',
    certificates,
    nextHref,
    loadError,
    status: certificateStatus(trimmed(req.query.status), res.locals.t,
      trimmed(req.query.status) === 'certificate-no-hours' ? consumeApiRefusal(req, 'certificate-generate') : ''),
    idempotencyKey: randomUUID(),
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}, { redirectOn401: loginRedirect() }));

router.get('/certificates/:code([A-Za-z0-9]+)/download', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }

  const code = trimmed(req.params.code);
  // Laravel's /certificates/{code}/html does not check who owns the certificate,
  // so this ownership check stays — but across every page of the member's
  // certificates, not just the newest 20 (older ones answered 404).
  let ownsCertificate = false;
  let listCursor = '';
  for (let page = 0; page < 20 && !ownsCertificate; page += 1) {
    const params = new URLSearchParams({ per_page: '50' });
    if (listCursor) params.set('cursor', listCursor);
    const pageResult = await callApi(token, 'GET', `/certificates?${params.toString()}`);
    ownsCertificate = collectionFrom(pageResult).some((certificate) => (
      trimmed(certificate?.verification_code ?? certificate?.verificationCode) === code
      && !(certificate?.revoked_at ?? certificate?.revokedAt)
    ));
    const pageData = dataFrom(pageResult) || {};
    listCursor = pageData.has_more === true && pageData.cursor ? String(pageData.cursor) : '';
    if (!listCursor) break;
  }

  if (!ownsCertificate) {
    return res.status(404).render('errors/404', { title: (res.locals.t ? res.locals.t('govuk_alpha.error_pages.404_title') : 'Page not found') });
  }

  const html = await callApi(token, 'GET', `/certificates/${encodeURIComponent(code)}/html`);
  const safeCode = code.replace(/[^A-Za-z0-9_-]/g, '');
  res.set('Content-Type', 'text/html; charset=UTF-8');
  res.set('Content-Disposition', `inline; filename="volunteer-certificate-${safeCode}.html"`);
  return res.send(String(html));
}, { redirectOn401: loginRedirect(), notFoundTitle: 'Certificate not found' }));

router.get('/accessibility', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }

  const accessibility = accessibilityPayload(collectionFrom(await callApi(token, 'GET', '/accessibility-needs')));
  return res.render('volunteering/accessibility', {
    title: res.locals.t('govuk_alpha.volunteering.accessibility_title'),
    activeNav: 'volunteering',
    needTypes: ACCESSIBILITY_NEED_TYPES.map((type) => ({
      ...type,
      label: res.locals.t(`govuk_alpha.volunteering.need_type_labels.${type.value}`)
    })),
    selectedTypes: accessibility.selectedTypes,
    accessibilityByType: accessibility.detailsByType,
    unknownNeeds: accessibility.unknownNeeds,
    status: accessibilityStatus(trimmed(req.query.status), res.locals.t),
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}, { redirectOn401: loginRedirect() }));

router.get('/emergency-alerts', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }

  let dashboard = normalizeEmergencyAlertDashboard({});
  let loadError = null;
  const cursor = trimmed(req.query.cursor, 512);
  try {
    const result = cursor
      ? await callApi(token, 'GET', `/emergency-alerts?cursor=${encodeURIComponent(cursor)}`)
      : await callApi(token, 'GET', '/emergency-alerts');
    dashboard = normalizeEmergencyAlertDashboard(result, res.locals.t);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    loadError = res.locals.t('govuk_alpha_volunteering.load_errors.urgent_requests');
  }

  return res.render('volunteering/emergency-alerts', {
    title: res.locals.t('govuk_alpha_volunteering.emergency.title'),
    activeNav: 'volunteering',
    dashboard,
    loadError,
    status: emergencyAlertStatus(trimmed(req.query.status), res.locals.t),
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}, { redirectOn401: loginRedirect() }));

router.get('/group-signups', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }

  let reservations = [];
  let loadError = null;
  try {
    reservations = groupReservationRowsFrom(await callApi(token, 'GET', '/group-reservations'))
      .map((reservation) => normalizeGroupReservation(reservation, res.locals.t))
      .filter((reservation) => reservation.id);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    loadError = res.locals.t('govuk_alpha_volunteering.load_errors.group_signups');
  }

  return res.render('volunteering/group-signups', {
    title: res.locals.t('govuk_alpha_volunteering.group_signups.title'),
    activeNav: 'volunteering',
    reservations,
    loadError,
    status: groupSignupStatus(trimmed(req.query.status), res.locals.t),
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}, { redirectOn401: loginRedirect() }));

// Reserve places, step 1: which opportunity (gap B5). Only a member who owns or
// helps run a group has anything to click; everyone else is told why.
router.get('/group-signups/new', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());
  const t = res.locals.t;
  const groups = await leaderGroups(req, token);
  let opportunities = [];
  if (groups.length) {
    opportunities = collectionFrom(await callApi(token, 'GET', '/opportunities?per_page=100'))
      .map((row) => normalizeReserveOpportunity(row))
      .filter((opportunity) => opportunity.id && opportunity.title);
  }
  return res.render('volunteering/group-signup-new', {
    title: t('govuk_alpha_volunteering.group_signups.reserve_title'),
    activeNav: 'volunteering',
    groups,
    opportunities,
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}, { redirectOn401: loginRedirect() }));

// Reserve places, step 2: the shift, the group, how many, and a note.
router.get('/group-signups/new/:opportunityId(\\d+)', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());
  const choices = await loadReserveChoices(req, token, Number(req.params.opportunityId), res.locals.t);
  if (!choices) return groupSignupNotFound(res);
  return renderGroupReserve(req, res, choices);
}, { redirectOn401: loginRedirect() }));

router.post('/group-signups/new/:opportunityId(\\d+)', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());
  const t = res.locals.t;
  const choices = await loadReserveChoices(req, token, Number(req.params.opportunityId), t);
  if (!choices) return groupSignupNotFound(res);

  const shiftId = positiveInteger(req.body.shift_id);
  const groupId = positiveInteger(req.body.group_id);
  const slotsText = trimmed(req.body.reserved_slots);
  const slots = /^\d+$/.test(slotsText) ? Number(slotsText) : null;
  const notes = trimmed(req.body.notes).slice(0, 500);
  const values = { shiftId: trimmed(req.body.shift_id), groupId: trimmed(req.body.group_id), slots: slotsText, notes };

  // Only what the page offered counts: an upcoming shift of this opportunity, a group
  // the member may reserve for, and a whole number of places. The API checks again.
  const errors = [];
  if (shiftId === null || !choices.shifts.some((shift) => shift.id === shiftId)) {
    errors.push({
      field: 'shift_id',
      href: `#shift_id-${choices.shifts.length ? choices.shifts[0].id : ''}`,
      message: t('govuk_alpha_volunteering.group_signups.error_shift_required')
    });
  }
  if (groupId === null || !choices.groups.some((group) => group.id === groupId)) {
    errors.push({
      field: 'group_id',
      href: `#group_id-${choices.groups.length ? choices.groups[0].id : ''}`,
      message: t('govuk_alpha_volunteering.group_signups.error_group_required')
    });
  }
  if (slots === null || slots < 1) {
    errors.push({
      field: 'reserved_slots',
      href: '#reserved_slots',
      message: t('govuk_alpha_volunteering.group_signups.error_slots_invalid')
    });
  }
  if (errors.length) {
    return renderGroupReserve(req, res, choices, { statusCode: 400, values, errors });
  }

  const payload = { group_id: groupId, reserved_slots: slots };
  if (notes) payload.notes = notes;
  try {
    await callApi(token, 'POST', `/shifts/${encodeURIComponent(shiftId)}/group-reserve`, payload);
    return redirectTo(res, '/volunteering/group-signups?status=reserved');
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    // The API names the real reason (not enough places, shift started, already
    // reserved); show that, and fall back to our own words when it gives none.
    return renderGroupReserve(req, res, choices, {
      statusCode: 400,
      values,
      failure: apiErrorMessage(error) || t('govuk_alpha_volunteering.group_signups.error_reserve_failed')
    });
  }
}, { redirectOn401: loginRedirect() }));

// Add a member: search by name, choose from the results (gap B5). People already on
// the reservation, and the leader themselves, are left out of the results.
router.get('/group-signups/:id(\\d+)/members/new', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());
  const t = res.locals.t;
  const reservation = await groupReservationFor(token, Number(req.params.id), t);
  if (!reservation || !reservation.isLeader || reservation.isCancelled) return groupSignupNotFound(res);

  const query = trimmed(req.query.q, 100);
  const searched = query.length >= 2;
  let results = [];
  if (searched) {
    const found = await searchUsers(token, query, { limit: 10 });
    const profile = await getRequestProfile(req, token).catch(() => null);
    const selfId = positiveInteger(dataFrom(profile)?.id);
    const onReservation = new Set(reservation.members.map((member) => member.id));
    results = collectionFrom(found)
      .map((row) => ({
        id: positiveInteger(row?.id),
        name: trimmed(row?.name) || [trimmed(row?.first_name), trimmed(row?.last_name)].filter(Boolean).join(' ')
      }))
      .filter((row) => row.id && row.name && row.id !== selfId && !onReservation.has(row.id));
  }

  return res.render('volunteering/group-signup-add-member', {
    title: t('govuk_alpha_volunteering.group_signups.add_member_title'),
    activeNav: 'volunteering',
    reservation,
    query,
    searched,
    results,
    status: groupSignupStatus(trimmed(req.query.status), t),
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}, { redirectOn401: loginRedirect() }));

// "Are you sure?" before a member is taken off the reservation (gap B5).
router.get('/group-signups/:id(\\d+)/members/:userId(\\d+)/remove', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());
  const t = res.locals.t;
  const reservation = await groupReservationFor(token, Number(req.params.id), t);
  const member = reservation
    ? reservation.members.find((row) => row.id === Number(req.params.userId))
    : null;
  if (!reservation || !reservation.isLeader || reservation.isCancelled || !member) return groupSignupNotFound(res);

  return res.render('volunteering/group-signup-member-remove', {
    title: t('govuk_alpha_volunteering.group_signups.remove_member_title', { name: member.name }),
    activeNav: 'volunteering',
    reservation,
    member,
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}, { redirectOn401: loginRedirect() }));

// "Are you sure?" before the whole reservation is cancelled (gap B5).
router.get('/group-signups/:id(\\d+)/cancel', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());
  const t = res.locals.t;
  const reservation = await groupReservationFor(token, Number(req.params.id), t);
  if (!reservation || !reservation.isLeader || reservation.isCancelled) return groupSignupNotFound(res);

  return res.render('volunteering/group-signup-cancel', {
    title: t('govuk_alpha_volunteering.group_signups.cancel_confirm_title', { group: reservation.groupName }),
    activeNav: 'volunteering',
    reservation,
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}, { redirectOn401: loginRedirect() }));

async function renderSafeguarding(req, res) {
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }

  const queryTab = trimmed(req.query.tab);
  const subView = ['training', 'incidents'].includes(queryTab)
    ? queryTab
    : (req.path.includes('/incidents') ? 'incidents' : 'training');
  let trainings = [];
  let incidents = [];
  let loadError = null;

  try {
    trainings = safeguardingRowsFrom(
      await callApi(token, 'GET', '/training'),
      ['training', 'trainings']
    ).map((training) => normalizeSafeguardingTraining(training, res.locals.t));
    incidents = safeguardingRowsFrom(
      await callApi(token, 'GET', '/incidents'),
      ['incidents']
    ).map((incident) => normalizeSafeguardingIncident(incident, res.locals.t));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    loadError = res.locals.t('govuk_alpha_volunteering.load_errors.safeguarding');
  }

  // Only the incident form uses these, and it must still work without them: a member
  // reporting a concern is never turned away because a list of organisations failed.
  let reportOptions = { organisations: [], opportunities: [] };
  let reportOptionsUnavailable = false;
  if (subView === 'incidents') {
    try {
      reportOptions = await loadIncidentReportOptions(token);
    } catch (error) {
      if (redirectOnAuthError(error, res)) return undefined;
      reportOptionsUnavailable = true;
    }
  }

  // The person search runs on the server: the member typed a name and pressed "Find
  // member", the POST handler kept the whole form, and this page searches and shows the
  // matches as radios. The name is never put in the address — it would land in browser
  // history and server logs, on a safeguarding form.
  const incidentForm = consumeFormReplay(req, 'volunteering', 'incidents');
  const personQuery = subView === 'incidents' && incidentForm ? trimmed(incidentForm.personQuery) : '';
  const chosenSubjectId = incidentForm ? positiveInteger(incidentForm.subjectUserId) : null;
  let personResults = [];
  let personSearched = false;
  let personSearchFailed = false;
  if (personQuery.length >= 2) {
    try {
      personResults = await searchIncidentPeople(req, token, personQuery);
      personSearched = true;
    } catch (error) {
      if (redirectOnAuthError(error, res)) return undefined;
      personSearchFailed = true;
    }
  }
  // Keep a choice the member already made, even if this search no longer finds them.
  if (chosenSubjectId && !personResults.some((row) => row.id === chosenSubjectId)) {
    personResults.unshift({
      id: chosenSubjectId,
      name: res.locals.t('govuk_alpha_volunteering.safeguarding.incident_person_previous')
    });
  }

  const status = safeguardingStatus(trimmed(req.query.status), res.locals.t);
  return res.render('volunteering/safeguarding', {
    title: res.locals.t('govuk_alpha_volunteering.safeguarding.title'),
    activeNav: 'volunteering',
    subView,
    trainings,
    incidents,
    trainingForm: consumeFormReplay(req, 'volunteering', 'training'),
    incidentForm,
    personQuery,
    personResults,
    personSearched,
    personSearchFailed,
    // Only a query that was actually looked up counts as searched.
    personSearchedFor: personSearched || personSearchFailed ? personQuery : '',
    chosenSubjectId: chosenSubjectId ? String(chosenSubjectId) : '',
    trainingTypes: SAFEGUARDING_TRAINING_TYPES.map((type) => ({
      ...type,
      label: res.locals.t(`govuk_alpha_volunteering.safeguarding.training_type_${type.value}`)
    })),
    severities: Object.keys(SAFEGUARDING_SEVERITY_LABELS).map((value) => ({
      value,
      label: res.locals.t(`govuk_alpha_volunteering.safeguarding.severity_${value}`)
    })),
    incidentTypes: SAFEGUARDING_INCIDENT_TYPES.map((value) => ({
      value,
      label: res.locals.t(`govuk_alpha_volunteering.safeguarding.incident_type_${value}`),
      hint: res.locals.t(`govuk_alpha_volunteering.safeguarding.incident_type_${value}_hint`)
    })),
    reportOrganisations: reportOptions.organisations,
    reportOpportunities: reportOptions.opportunities,
    reportOptionsUnavailable,
    loadError,
    status,
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}

router.get('/training', asyncRoute(renderSafeguarding, { redirectOn401: loginRedirect() }));
router.get('/incidents', asyncRoute(renderSafeguarding, { redirectOn401: loginRedirect() }));

router.get('/waitlist', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }

  let entries = [];
  let loadError = null;
  try {
    entries = collectionFrom(await callApi(token, 'GET', '/my-waitlists'))
      .map((entry) => normalizeWaitlistEntry(entry, res.locals.t))
      .filter((entry) => entry.id);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    loadError = res.locals.t('govuk_alpha.vol_depth.waitlist_error');
  }

  return res.render('volunteering/waitlist', {
    title: res.locals.t('govuk_alpha.vol_depth.waitlist_title'),
    activeNav: 'volunteering',
    entries,
    loadError,
    status: waitlistStatus(trimmed(req.query.status), res.locals.t),
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}, { redirectOn401: loginRedirect() }));

router.get('/swaps', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }

  let swaps = [];
  let myShifts = [];
  let loadError = null;
  // The API pages swap requests, 20 at a time, by an opaque cursor in `meta`
  // (React 7df3def06). "Load more" follows it; only the first page was ever read.
  const cursor = pageCursor(req.query.cursor);
  let nextHref = '';
  try {
    const swapsResult = cursor
      ? await callApi(token, 'GET', `/swaps?cursor=${encodeURIComponent(cursor)}`)
      : await callApi(token, 'GET', '/swaps');
    swaps = collectionFrom(swapsResult)
      .map((swap) => normalizeSwapRequest(swap, res.locals.t))
      .filter((swap) => swap.id);
    const swapsMeta = collectionMetaFrom(swapsResult);
    const nextCursor = swapsMeta.has_more ? pageCursor(swapsMeta.cursor) : '';
    nextHref = nextCursor ? `/volunteering/swaps?cursor=${encodeURIComponent(nextCursor)}` : '';
    // `per_page`, not `limit`: VolunteerController::myShifts reads per_page (max 50) and
    // ignored `limit`, so only the newest 20 shifts ever reached this page.
    myShifts = upcomingOwnShifts(collectionFrom(await callApi(token, 'GET', '/shifts?per_page=50')), res.locals.t);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    loadError = res.locals.t('govuk_alpha.vol_depth.swaps_error');
  }

  return res.render('volunteering/swaps', {
    title: res.locals.t('govuk_alpha.vol_depth.swaps_title'),
    activeNav: 'volunteering',
    swaps,
    myShifts,
    nextHref,
    loadError,
    status: swapPageStatus(
      trimmed(req.query.status),
      res.locals.t,
      ['swap-respond-failed', 'swap-cancel-failed'].includes(trimmed(req.query.status)) ? consumeApiRefusal(req, 'swaps') : ''
    ),
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}, { redirectOn401: loginRedirect() }));

router.get('/my-organisations', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }

  const roleFilter = ['owner', 'admin', 'member'].includes(trimmed(req.query.role))
    ? trimmed(req.query.role)
    : '';
  const cursor = trimmed(req.query.cursor);
  const params = new URLSearchParams({ per_page: '20' });
  if (cursor) params.set('cursor', cursor);

  let organizations = [];
  let nextHref = '';
  let loadError = null;
  try {
    const result = await callApi(token, 'GET', `/my-organisations?${params.toString()}`);
    organizations = collectionFrom(result)
      .map((organization) => normalizeVolunteerOrganizationCard(organization, res.locals.t))
      .filter((organization) => organization.id)
      .filter((organization) => !roleFilter || organization.roleValue === roleFilter);
    nextHref = volunteeringMyOrganisationsNextHref(roleFilter, collectionMetaFrom(result));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    loadError = res.locals.t('govuk_alpha_volunteering.load_errors.organisations');
  }

  return res.render('volunteering/my-organisations', {
    title: res.locals.t('govuk_alpha_volunteering.my_orgs.title'),
    activeNav: 'volunteering',
    organizations,
    roleFilter,
    nextHref,
    loadError
  });
}, { redirectOn401: loginRedirect() }));

router.get('/recommended-shifts', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }

  let shifts = [];
  let loadError = null;
  try {
    shifts = collectionFrom(await callApi(token, 'GET', '/recommended-shifts?limit=15&min_score=20'))
      .map((shift) => normalizeRecommendedShift(shift, res.locals.t))
      .filter((shift) => shift.id || shift.opportunityId);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    loadError = res.locals.t('govuk_alpha_volunteering.load_errors.recommended');
  }

  return res.render('volunteering/recommended-shifts', {
    title: res.locals.t('govuk_alpha_volunteering.recommended.title'),
    activeNav: 'volunteering',
    shifts,
    loadError
  });
}, { redirectOn401: loginRedirect() }));

router.get('/organisations/:id(\\d+)/dashboard', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }

  const id = Number(req.params.id);
  let dashboard = normalizeOrgStats({}, res.locals.t);
  let loadError = null;
  try {
    dashboard = normalizeOrgStats(await callApi(token, 'GET', `/organisations/${encodeURIComponent(id)}/stats`), res.locals.t);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    loadError = res.locals.t('govuk_alpha_volunteering.load_errors.org_dashboard');
  }

  return res.render('volunteering/org-dashboard', {
    title: res.locals.t('govuk_alpha_volunteering.org_dashboard.title'),
    activeNav: 'volunteering',
    orgId: id,
    dashboard,
    loadError
  });
}, { redirectOn401: loginRedirect() }));

router.get('/organisations/:id(\\d+)/manage', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }

  const id = Number(req.params.id);
  // Gap B12 (7 Oct 2026): the queue showed the first 20 pending applications and hours
  // and nothing else. Applications can now be filtered by status (the API accepts
  // pending, approved and declined) and both lists page on with the API's cursor.
  const appStatus = ['pending', 'approved', 'declined', 'all'].includes(trimmed(req.query.app_status))
    ? trimmed(req.query.app_status)
    : 'pending';
  const appCursor = positiveInteger(req.query.app_cursor);
  const hoursCursor = positiveInteger(req.query.hours_cursor);
  const applicationsQuery = new URLSearchParams({ per_page: '20' });
  if (appStatus !== 'all') applicationsQuery.set('status', appStatus);
  if (appCursor) applicationsQuery.set('cursor', String(appCursor));
  const hoursQuery = new URLSearchParams({ per_page: '20' });
  if (hoursCursor) hoursQuery.set('cursor', String(hoursCursor));
  let dashboard = normalizeOrgStats({}, res.locals.t);
  let applications = [];
  let hours = [];
  let applicationsMore = '';
  let hoursMore = '';
  let loadError = null;
  try {
    dashboard = normalizeOrgStats(await callApi(token, 'GET', `/organisations/${encodeURIComponent(id)}/stats`), res.locals.t);
    const applicationsResult = await callApi(token, 'GET', `/organisations/${encodeURIComponent(id)}/applications?${applicationsQuery.toString()}`);
    applications = collectionFrom(applicationsResult)
      .map((application) => normalizeOrgApplication(application, res.locals.t)).filter((application) => application.id);
    const hoursResult = await callApi(token, 'GET', `/organisations/${encodeURIComponent(id)}/hours/pending?${hoursQuery.toString()}`);
    // Gap B14: nobody may approve their own hours (VolunteerService refuses with
    // FORBIDDEN), so an organiser's own entry shows a note instead of the buttons.
    const viewer = await getRequestProfile(req, token).catch(() => null);
    const viewerId = positiveInteger((dataFrom(viewer) || {}).id);
    hours = collectionFrom(hoursResult)
      .map((log) => normalizeOrgPendingHour(log, res.locals.t)).filter((log) => log.id)
      .map((log) => ({ ...log, isOwn: viewerId !== null && log.volunteer.id === viewerId }));
    const applicationsMeta = collectionMetaFrom(applicationsResult);
    const hoursMeta = collectionMetaFrom(hoursResult);
    const nextApplications = applicationsMeta.has_more ? positiveInteger(applicationsMeta.cursor ?? applicationsMeta.next_cursor) : null;
    const nextHours = hoursMeta.has_more ? positiveInteger(hoursMeta.cursor ?? hoursMeta.next_cursor) : null;
    const managePath = (params) => `/volunteering/organisations/${id}/manage?${new URLSearchParams(params).toString()}`;
    if (nextApplications) {
      applicationsMore = managePath({ ...(appStatus !== 'pending' ? { app_status: appStatus } : {}), app_cursor: String(nextApplications) });
    }
    if (nextHours) {
      hoursMore = `${managePath({ ...(appStatus !== 'pending' ? { app_status: appStatus } : {}), hours_cursor: String(nextHours) })}#hours`;
    }
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    loadError = res.locals.t('govuk_alpha_volunteering.load_errors.org_manage');
  }

  return res.render('volunteering/org-manage', {
    title: res.locals.t('govuk_alpha.vol_org.manage_title'),
    activeNav: 'volunteering',
    orgId: id,
    orgName: dashboard.orgName,
    // "No one has applied yet" is shown only while that is true (gap list section 5).
    totalVolunteers: dashboard.totalVolunteers,
    applications,
    hours,
    appStatus,
    applicationsMore,
    hoursMore,
    loadError,
    status: orgManageStatus(
      trimmed(req.query.status),
      res.locals.t,
      trimmed(req.query.status) === 'application-remove-failed' ? consumeApiRefusal(req, `org-${id}-remove`) : ''
    ),
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}, { redirectOn401: loginRedirect() }));

// Take an approved volunteer off an opportunity (8 Oct 2026): confirm first. Until now
// an organisation could approve a volunteer but never remove one.
router.get('/organisations/:id(\\d+)/applications/:appId(\\d+)/remove', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }

  const id = Number(req.params.id);
  const appId = Number(req.params.appId);
  const t = res.locals.t;
  // The API lists an organisation's applications newest first, paging on `id < cursor`,
  // so a cursor one past this id returns exactly this application when it is approved.
  // Anything else (not approved, not this organisation's) is "not found" here.
  const result = await callApi(
    token,
    'GET',
    `/organisations/${encodeURIComponent(id)}/applications?status=approved&per_page=1&cursor=${appId + 1}`
  );
  const application = collectionFrom(result)
    .map((row) => normalizeOrgApplication(row, t))
    .find((row) => row.id === appId && row.status === 'approved');
  if (!application) {
    return res.status(404).render('errors/404', { title: t('govuk_alpha.error_pages.404_title') });
  }

  return res.render('volunteering/org-application-remove', {
    title: t('govuk_alpha_volunteering.org_manage.remove_title', {
      name: application.applicant.name,
      opportunity: application.opportunity.title
    }),
    activeNav: 'volunteering',
    orgId: id,
    application,
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}, { redirectOn401: loginRedirect() }));

router.get('/organisations/:id(\\d+)/settings', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }

  const id = Number(req.params.id);
  let organization = normalizeOrgDetail({});
  let loadError = null;
  try {
    organization = normalizeOrgDetail(await callApi(token, 'GET', `/organisations/${encodeURIComponent(id)}`));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    loadError = res.locals.t('govuk_alpha_volunteering.load_errors.org_settings');
  }

  return res.render('volunteering/org-settings', {
    title: res.locals.t('govuk_alpha_volunteering.org_settings.title'),
    activeNav: 'volunteering',
    orgId: id,
    organization,
    loadError,
    status: orgSettingsStatus(trimmed(req.query.status), res.locals.t),
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}, { redirectOn401: loginRedirect() }));

router.get('/organisations/:id(\\d+)/volunteers', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }

  const id = Number(req.params.id);
  const cursor = trimmed(req.query.cursor);
  // Active roster by default; ?show=retired lists those the organisation retired (parity gap 3).
  const show = req.query.show === 'retired' ? 'retired' : 'active';
  const params = new URLSearchParams({ per_page: '20' });
  if (show === 'retired') params.set('status', 'retired');
  if (cursor) params.set('cursor', cursor);

  let dashboard = normalizeOrgStats({}, res.locals.t);
  let volunteers = [];
  let nextHref = '';
  let loadError = null;
  try {
    dashboard = normalizeOrgStats(await callApi(token, 'GET', `/organisations/${encodeURIComponent(id)}/stats`), res.locals.t);
    const result = await callApi(token, 'GET', `/organisations/${encodeURIComponent(id)}/volunteers?${params.toString()}`);
    volunteers = collectionFrom(result)
      .map((volunteer) => normalizeOrgVolunteer(volunteer, res.locals.t))
      .filter((volunteer) => volunteer.id);
    nextHref = orgVolunteersNextHref(id, collectionMetaFrom(result), show);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    loadError = res.locals.t('govuk_alpha_volunteering.load_errors.org_volunteers');
  }

  // What a retire, reinstate or remove just did, from routes/volunteering-org-roster.js.
  // The name travels in the session, never the address.
  const outcome = consumeFormReplay(req, 'orgRoster', `roster-${id}`);
  return res.render('volunteering/org-volunteers', {
    title: res.locals.t('govuk_alpha_volunteering.org_volunteers.title'),
    activeNav: 'volunteering',
    orgId: id,
    orgName: dashboard.orgName || res.locals.tenantName,
    volunteers,
    nextHref,
    loadError,
    show,
    outcome: outcome && typeof outcome.message === 'string' && outcome.message
      ? { type: outcome.type === 'success' ? 'success' : 'error', message: outcome.message }
      : null,
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}, { redirectOn401: loginRedirect() }));

/**
 * The organisation's safeguarding lead and deputy from GET .../members
 * (`safeguarding: { lead, deputy }`, each `{ user_id, name }` or null; React d6e0a1c06).
 * Names only; community admins appoint them.
 */
function normalizeSafeguardingLeads(value) {
  const source = value && typeof value === 'object' ? value : {};
  const person = (row) => {
    const name = row && typeof row === 'object' ? trimmed(row.name) : '';
    return name ? { id: positiveInteger(row.user_id), name } : null;
  };
  return { lead: person(source.lead), deputy: person(source.deputy) };
}

router.get('/organisations/:id(\\d+)/team', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }

  const id = Number(req.params.id);
  const t = res.locals.t;
  const query = trimmed(req.query.q);
  let orgName = '';
  let members = [];
  let canManage = false;
  let safeguarding = normalizeSafeguardingLeads(null);
  let results = [];
  let loadError = null;
  try {
    const [team, dashboard, profile] = await Promise.all([
      callApi(token, 'GET', `/organisations/${encodeURIComponent(id)}/members`),
      callApi(token, 'GET', `/organisations/${encodeURIComponent(id)}/stats`).catch(() => ({})),
      getRequestProfile(req, token).catch(() => null)
    ]);
    const selfId = positiveInteger(dataFrom(profile)?.id);
    const teamData = dataFrom(team) || {};
    members = collectionFrom(team).map((row) => normalizeOrgTeamMember(row, selfId, t)).filter((member) => member.id);
    canManage = teamData.can_manage === true;
    safeguarding = normalizeSafeguardingLeads(teamData.safeguarding);
    orgName = normalizeOrgStats(dashboard, res.locals.t).orgName;

    // People to add: anyone found who is not on the team already.
    if (canManage && query.length >= 2) {
      const onTeam = new Set(members.map((member) => member.id));
      results = collectionFrom(await searchUsers(token, query, { limit: 10 }))
        .map((row) => ({
          id: positiveInteger(row?.id),
          name: trimmed(row?.name) || [trimmed(row?.first_name), trimmed(row?.last_name)].filter(Boolean).join(' ')
        }))
        .filter((row) => row.id && row.name && !onTeam.has(row.id));
    }
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    loadError = t('govuk_alpha_volunteering.org_team.load_error');
  }

  return res.render('volunteering/org-team', {
    title: t('govuk_alpha_volunteering.org_team.title'),
    activeNav: 'volunteering',
    orgId: id,
    orgName: orgName || res.locals.tenantName,
    members,
    canManage,
    safeguarding,
    query,
    searched: query.length >= 2,
    results,
    roles: ORG_TEAM_ROLES,
    loadError,
    status: orgTeamStatus(trimmed(req.query.status), t),
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}, { redirectOn401: loginRedirect() }));

router.get('/organisations/:id(\\d+)/team/:memberId(\\d+)/remove', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }

  const id = Number(req.params.id);
  const memberId = Number(req.params.memberId);
  const t = res.locals.t;
  const team = await callApi(token, 'GET', `/organisations/${encodeURIComponent(id)}/members`);
  const member = collectionFrom(team)
    .map((row) => normalizeOrgTeamMember(row, null, t))
    .find((row) => row.id === memberId);
  if (!member || dataFrom(team)?.can_manage !== true) {
    return res.status(404).render('errors/404', { title: t('govuk_alpha.error_pages.404_title') });
  }

  return res.render('volunteering/org-team-remove', {
    title: t('govuk_alpha_volunteering.org_team.remove_title', { name: member.name }),
    activeNav: 'volunteering',
    orgId: id,
    member,
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}, { redirectOn401: loginRedirect() }));

router.get('/organisations/:id(\\d+)/wallet', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }

  const id = Number(req.params.id);
  let dashboard = normalizeOrgStats({}, res.locals.t);
  let summary = normalizeOrgWalletSummary({});
  let transactions = [];
  let loadError = null;
  try {
    dashboard = normalizeOrgStats(await callApi(token, 'GET', `/organisations/${encodeURIComponent(id)}/stats`), res.locals.t);
    summary = normalizeOrgWalletSummary(await callApi(token, 'GET', `/organisations/${encodeURIComponent(id)}/wallet`));
    transactions = collectionFrom(
      await callApi(token, 'GET', `/organisations/${encodeURIComponent(id)}/wallet/transactions?per_page=20`)
    ).map(normalizeOrgWalletTransaction).filter((transaction) => transaction.id);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    loadError = res.locals.t('govuk_alpha_volunteering.load_errors.org_wallet');
  }

  return res.render('volunteering/org-wallet', {
    title: res.locals.t('govuk_alpha_volunteering.org_wallet.title'),
    activeNav: 'volunteering',
    orgId: id,
    orgName: dashboard.orgName,
    summary,
    transactions,
    loadError,
    // Fresh per render, like the wallet transfer and donate forms: a resubmit
    // of the SAME page carries the same key, so the server collapses it to one
    // movement of credits.
    depositIdempotencyKey: randomUUID(),
    status: orgWalletStatus(trimmed(req.query.status), res.locals.t),
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}, { redirectOn401: loginRedirect() }));

// The old document-upload page (gap B15, 7 Oct 2026). Qualifications are recorded,
// never uploaded (owner decision), and the register lives at /volunteering/qualifications.
// Kept as a permanent redirect: the address is in the frozen route inventory and in
// bookmarks.
router.get('/credentials', (req, res) => {
  const target = res.locals && typeof res.locals.urlFor === 'function'
    ? res.locals.urlFor('/volunteering/qualifications')
    : '/volunteering/qualifications';
  return res.redirect(301, target);
});
// The old upload and delete forms post here; both now do nothing but send the
// member to the register (303 so the browser follows with a GET).
function toQualificationsRegister(req, res) {
  const target = res.locals && typeof res.locals.urlFor === 'function'
    ? res.locals.urlFor('/volunteering/qualifications')
    : '/volunteering/qualifications';
  return res.redirect(303, target);
}
router.post('/credentials', toQualificationsRegister);
router.post('/credentials/:id(\\d+)/delete', toQualificationsRegister);


router.get('/hours', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }

  let summary = normalizeHourSummary({});
  let logs = [];
  let logsNextCursor = '';
  let applications = [];
  let organizations = [];
  let loadError = null;
  // Every logged entry is reachable (React 7831de104): the API pages them by an
  // opaque cursor, which this page carries in ?hours_cursor= — "Older entries"
  // goes one page further, "Back to the newest" returns to the first page.
  const hoursCursor = pageCursor(req.query.hours_cursor);
  const shiftsCursor = pageCursor(req.query.shifts_cursor);
  try {
    summary = normalizeHourSummary(await callApi(token, 'GET', '/hours/summary'));
    const logsResult = await callApi(token, 'GET', `/hours?per_page=10${hoursCursor ? `&cursor=${encodeURIComponent(hoursCursor)}` : ''}`);
    logs = collectionFrom(logsResult).map((log) => normalizeHourLog(log, res.locals.t));
    logsNextCursor = nextPageCursor(logsResult);
    applications = collectionFrom(
      await callApi(token, 'GET', '/applications?status=approved&per_page=50')
    ).map((row) => normalizeApplication(row, res.locals.t));
    organizations = hoursOrganizations(
      collectionFrom(await callApi(token, 'GET', '/my-organisations?per_page=50')),
      applications
    );
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    loadError = res.locals.t('govuk_alpha_volunteering.load_errors.hours');
  }

  // The shifts the member holds, upcoming and past (GET /v2/volunteering/shifts,
  // as React's "Your shifts"). Loaded on its own so a failure here does not hide
  // the hours above it.
  let shifts = [];
  let shiftsNextCursor = '';
  let shiftsLoadError = false;
  if (!loadError) {
    try {
      const shiftsResult = await callApi(token, 'GET', `/shifts?per_page=10${shiftsCursor ? `&cursor=${encodeURIComponent(shiftsCursor)}` : ''}`);
      const now = Date.now();
      shifts = collectionFrom(shiftsResult).map((row) => normalizeHeldShift(row, now, res.locals.t)).filter((shift) => shift.id);
      shiftsNextCursor = nextPageCursor(shiftsResult);
    } catch (error) {
      if (redirectOnAuthError(error, res)) return undefined;
      shiftsLoadError = true;
    }
  }
  const pageLink = (hours, shiftsPage, anchor) => {
    const params = new URLSearchParams();
    if (hours) params.set('hours_cursor', hours);
    if (shiftsPage) params.set('shifts_cursor', shiftsPage);
    const query = params.toString();
    return `${res.locals.urlFor('/volunteering/hours')}${query ? `?${query}` : ''}#${anchor}`;
  };

  const nextGoal = summary.approvedTotal > 0 ? Math.ceil(summary.approvedTotal / 50) * 50 : 0;
  const nextGoalLabel = nextGoal
    ? res.locals.t('govuk_alpha.volunteering.hours_of_goal', {
      hours: summary.approvedHoursLabel,
      goal: nextGoal
    })
    : '';

  return res.render('volunteering/hours', {
    title: res.locals.t('govuk_alpha.volunteering.hours_title'),
    activeNav: 'volunteering',
    summary,
    nextGoal,
    nextGoalLabel,
    logs,
    logsPaging: {
      older: logsNextCursor ? pageLink(logsNextCursor, shiftsCursor, 'logged-hours') : '',
      newest: hoursCursor ? pageLink('', shiftsCursor, 'logged-hours') : ''
    },
    shifts,
    shiftsLoadError,
    shiftsPaging: {
      older: shiftsNextCursor ? pageLink(hoursCursor, shiftsNextCursor, 'your-shifts') : '',
      newest: shiftsCursor ? pageLink(hoursCursor, '', 'your-shifts') : ''
    },
    applications,
    organizations,
    // Where "Check my applications" may point when there is nothing to log for.
    applicationsTabEnabled: volunteeringSections(req.accessibleRouting?.tenant).enabled('applications'),
    loadError,
    today: new Date().toISOString().slice(0, 10),
    // Three-field GOV.UK date pattern needs the same default split into parts.
    // `today` stays because other views still read it.
    dateParts: splitDate(new Date().toISOString().slice(0, 10)),
    status: hoursStatus(trimmed(req.query.status), res.locals.t,
      trimmed(req.query.status) === 'hours-failed' ? consumeApiRefusal(req, 'hours-log') : ''),
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}, { redirectOn401: loginRedirect() }));

router.get('/wellbeing', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }

  // Until the API answers there is no assessment to show (loaded: false): a
  // failed load must not fall back to the 100/100, Low-risk defaults.
  let wellbeing = normalizeWellbeingDashboard({}, res.locals.t, { loaded: false });
  let loadError = null;
  // 21 Oct 2026: the community has switched wellbeing check-ins off (403
  // FEATURE_DISABLED). That is a calm, settled state, not a failure to retry: no
  // load error, and no form, because the API refuses every check-in.
  let switchedOff = false;
  try {
    wellbeing = normalizeWellbeingDashboard(await callApi(token, 'GET', '/wellbeing'), res.locals.t);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    if (error instanceof ApiError && error.status === 403 && apiErrorCode(error) === 'FEATURE_DISABLED') {
      switchedOff = true;
    } else if (error instanceof ApiError && error.status === 429) {
      // The rate limit answers in a different envelope ({success, error, code}); the
      // status alone is enough to say "wait a moment".
      loadError = res.locals.t('govuk_alpha_volunteering.wellbeing.load_rate_limited');
    } else {
      loadError = res.locals.t('govuk_alpha_volunteering.wellbeing.load_error');
    }
  }

  return res.render('volunteering/wellbeing', {
    title: res.locals.t('govuk_alpha_volunteering.wellbeing.title'),
    activeNav: 'volunteering',
    wellbeing,
    loadError,
    switchedOff,
    checkinForm: consumeFormReplay(req, 'volunteering', 'wellbeing'),
    status: wellbeingStatus(
      trimmed(req.query.status),
      res.locals.t,
      trimmed(req.query.told),
      res.locals.tc,
      parseApiInstant(trimmed(req.query.told_at, 40))
    ),
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}, { redirectOn401: loginRedirect() }));

/**
 * Back from Stripe's payment page. The donation id was kept in the session when
 * the page was opened; its status is asked of the server (which asks Stripe).
 */
async function donationCheckoutReturn(req, token, t) {
  const checkout = trimmed(req.query.checkout);
  if (checkout === 'cancelled') return { state: 'cancelled' };
  if (checkout !== 'success') return null;
  const remembered = req.session && req.session[DONATION_CHECKOUT_SESSION_KEY];
  const donationId = remembered ? positiveInteger(remembered.id) : null;
  // Nothing remembered (another browser, an expired session): say only that the
  // payment is being confirmed; the gift shows in the list once it is.
  if (!donationId) return { state: 'confirming' };

  let status = '';
  try {
    const result = await getDonationCheckoutStatus(token, donationId);
    const data = result && result.data && typeof result.data === 'object' ? result.data : (result || {});
    status = trimmed(data.status);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) throw error;
    status = '';
  }
  if (['completed', 'failed', 'refunded'].includes(status)) {
    delete req.session[DONATION_CHECKOUT_SESSION_KEY];
  }
  if (status === 'completed') {
    return {
      state: 'completed',
      title: t('govuk_alpha_volunteering.donations.card_success_title'),
      message: t('govuk_alpha_volunteering.donations.card_success_message', { amount: trimmed(remembered.amountLabel) })
    };
  }
  if (status === 'failed') return { state: 'failed' };
  return { state: 'confirming' };
}

router.get('/donations', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }

  let dashboard = normalizeDonationDashboard({}, {}, res.locals.t);
  let loadError = null;
  try {
    const givingDays = await callApi(token, 'GET', '/giving-days');
    const donations = await callApi(token, 'GET', '/donations?per_page=20');
    dashboard = normalizeDonationDashboard(givingDays, donations, res.locals.t);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    loadError = res.locals.t('govuk_alpha_volunteering.load_errors.donations');
  }

  return res.render('volunteering/donations', {
    title: res.locals.t('govuk_alpha_volunteering.donations.title'),
    activeNav: 'volunteering',
    dashboard,
    tenantCurrency: tenantCurrency(req),
    loadError,
    donateForm: consumeFormReplay(req, 'volunteering', 'donations'),
    status: donationStatus(trimmed(req.query.status), trimmed(req.query.donate_error), res.locals.t),
    cardReturn: await donationCheckoutReturn(req, token, res.locals.t),
    checkAgainHref: res.locals.urlFor('/volunteering/donations?checkout=success'),
    donationFormToken: issuePaymentFormToken(req, DONATION_PURPOSE),
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}, { redirectOn401: loginRedirect() }));

/**
 * A receipt for one of the member's donations (React `donations/:id/receipt`).
 * GET /api/v2/donations/{id}/receipt answers 404 for a gift that is not theirs.
 * Printing is the browser's own print command; the page has no script.
 */
router.get('/donations/:id(\\d+)/receipt', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }
  const t = res.locals.t;

  let result;
  try {
    result = await getDonationReceipt(token, Number(req.params.id));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
      return res.status(404).render('errors/404', { title: t('govuk_alpha_volunteering.donations.receipt_not_found') });
    }
    throw error;
  }

  const data = dataFrom(result) || {};
  const organisationName = trimmed(data.organization_name);
  const communityName = trimmed(data.tenant_name);
  const amount = Number(data.amount);
  return res.render('volunteering/donation-receipt', {
    title: t('govuk_alpha_volunteering.donations.receipt_title'),
    activeNav: 'volunteering',
    receipt: {
      id: positiveInteger(data.donation_id) || Number(req.params.id),
      amountLabel: moneyLabel(Number.isFinite(amount) ? amount : 0),
      currency: trimmed(data.currency),
      status: donationStatusPresentation(data.status, t),
      donorName: trimmed(data.donor_name),
      dateLabel: dateLabel(data.date),
      organisationName,
      campaignTitle: trimmed(data.giving_day_title),
      communityName,
      // The money goes to the community's account and is passed on (9c402fbae).
      heldOnBehalf: organisationName && communityName
        ? t('govuk_alpha_volunteering.donations.held_on_behalf', { community: communityName, organisation: organisationName })
        : '',
      methodLabel: donationMethodLabel(data.payment_method, t),
      reference: trimmed(data.payment_reference),
      message: trimmed(data.message)
    }
  });
}, { redirectOn401: loginRedirect() }));

router.get('/expenses', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }

  let dashboard = normalizeExpenseDashboard({}, {}, res.locals.t);
  let loadError = null;
  let expensesNextHref = '';
  try {
    // Laravel pages expense claims by cursor, 50 at most (VolunteerExpenseController).
    const expenseParams = new URLSearchParams({ per_page: '50' });
    const expenseCursor = trimmed(req.query.cursor).slice(0, 200);
    if (expenseCursor) expenseParams.set('cursor', expenseCursor);
    const expenses = await callApi(token, 'GET', `/expenses?${expenseParams.toString()}`);
    const expenseMeta = dataFrom(expenses) || {};
    if (expenseMeta.has_more === true && expenseMeta.cursor) {
      expensesNextHref = `/volunteering/expenses?${new URLSearchParams({ cursor: String(expenseMeta.cursor) }).toString()}#expense-history`;
    }
    const organizations = await callApi(token, 'GET', '/my-organisations?per_page=50');
    const applications = collectionFrom(
      await callApi(token, 'GET', '/applications?status=approved&per_page=50')
    ).map((row) => normalizeApplication(row, res.locals.t));
    dashboard = normalizeExpenseDashboard(expenses, organizations, res.locals.t);
    // The API accepts a claim from an organisation that accepted the volunteer onto
    // an opportunity, or one they belong to (userCanClaimAgainstOrganization). Being
    // accepted does not make someone a member, so the member list alone hid the
    // organisation most volunteers claim from. Same merge as the hours page.
    dashboard.organizations = hoursOrganizations(collectionFrom(organizations), applications);
    dashboard.opportunityGroups = expenseOpportunityGroups(applications);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    loadError = res.locals.t('govuk_alpha_volunteering.load_errors.expenses');
  }

  return res.render('volunteering/expenses', {
    title: res.locals.t('govuk_alpha_volunteering.expenses.title'),
    activeNav: 'volunteering',
    dashboard,
    expensesNextHref,
    applicationsTabEnabled: volunteeringSections(req.accessibleRouting?.tenant).enabled('applications'),
    loadError,
    expenseForm: consumeFormReplay(req, 'volunteering', 'expenses'),
    status: expenseStatus(
      trimmed(req.query.status),
      res.locals.t,
      trimmed(req.query.status) === 'expense-forbidden' ? consumeApiRefusal(req, 'expenses') : ''
    ),
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}, { redirectOn401: loginRedirect() }));

router.get('/opportunities/create', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }

  let organizations = [];
  let categories = [];
  let loadError = null;
  try {
    organizations = collectionFrom(await callApi(token, 'GET', '/my-organisations?per_page=50'))
      .map(normalizeManageableOrganization)
      .filter(Boolean);
    categories = collectionFrom(await getVolunteeringCategories(token))
      .map(normalizeCategory)
      .filter(Boolean);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    loadError = res.locals.t('govuk_alpha_volunteering.load_errors.create_opportunity');
  }

  // Echo back a rejected submission once, so a validation error or API failure
  // does not blank the form. Falls back to empty values when there is no stash.
  const stashed = consumeCreateOpportunityForm(req);
  const emptyParts = { day: '', month: '', year: '' };
  const form = {
    organizationId: stashed ? stashed.organization_id : '',
    title: stashed ? stashed.title : '',
    description: stashed ? stashed.description : '',
    location: stashed ? stashed.location : '',
    skillsNeeded: stashed ? stashed.skills_needed : '',
    categoryId: stashed ? stashed.category_id : '',
    isRemote: stashed ? !!stashed.is_remote : false,
    federatedVisibility: stashed ? !!stashed.federated_visibility : false,
    startDateParts: (stashed && stashed.start_date) ? stashed.start_date : emptyParts,
    endDateParts: (stashed && stashed.end_date) ? stashed.end_date : emptyParts
  };

  return res.render('volunteering/create-opportunity', {
    title: res.locals.t('govuk_alpha_volunteering.create_opp.title'),
    activeNav: 'volunteering',
    organizations,
    categories,
    loadError,
    form,
    status: createOpportunityStatus(trimmed(req.query.status), res.locals.t),
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}, { redirectOn401: loginRedirect() }));

router.post('/opportunities/create', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const organizationId = positiveInteger(req.body.organization_id);
  const title = trimmed(req.body.title);
  const description = trimmed(req.body.description);
  if (organizationId === null || title === '' || description === '') {
    storeCreateOpportunityForm(req);
    return redirectTo(res, '/volunteering/opportunities/create?status=opp-validation');
  }

  const categoryId = positiveInteger(req.body.category_id);
  const payload = {
    organization_id: organizationId,
    title,
    description,
    location: trimmed(req.body.location),
    is_remote: checked(req.body.is_remote),
    skills_needed: trimmed(req.body.skills_needed),
    start_date: readDate(req.body, 'start_date').value,
    end_date: readDate(req.body, 'end_date').value,
    category_id: categoryId,
    federated_visibility: checked(req.body.federated_visibility) ? 'listed' : 'none'
  };

  try {
    const result = await callApi(token, 'POST', '/opportunities', payload);
    return redirectTo(res, opportunityRedirect(resultId(result) || 'create', 'opp-created'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    const status = {
      FORBIDDEN: 'opp-forbidden',
      NOT_FOUND: 'opp-org-not-found',
      VALIDATION_ERROR: 'opp-validation'
    }[apiErrorCode(error)] || 'opp-create-failed';
    storeCreateOpportunityForm(req);
    return redirectTo(res, `/volunteering/opportunities/create?status=${status}`);
  }
}));

router.post('/opportunities/:id(\\d+)/apply', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const payload = {
    message: trimmed(req.body.message),
    shift_id: positiveInteger(req.body.shift_id)
  };

  return runOpportunityAction(req, res, {
    method: 'POST',
    path: `/opportunities/${id}/apply`,
    data: payload,
    opportunityId: id,
    successStatus: 'apply-created',
    failureStatus: 'apply-failed',
    // 422 covers "you run this organisation" (8 Oct 2026), "this is your own
    // opportunity" and "no longer active"; only the message says which.
    refusal: { codes: ['VALIDATION_ERROR', 'FORBIDDEN'], key: `apply-${id}`, status: 'apply-refused' },
    restrictedStatus: 'apply-safeguarding-restricted',
    unavailableStatus: 'apply-safeguarding-unavailable'
  });
}));

router.post('/opportunities/:id(\\d+)/shifts/:shiftId(\\d+)/signup', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const shiftId = Number(req.params.shiftId);
  // A volunteer holds one shift per opportunity, so signing up for another MOVES them
  // (VolunteerService::signUpForShift). The page offers that as "Switch shift" and
  // sends the shift it showed them holding; the API refuses with DECISION_CONFLICT if
  // that has changed since, rather than moving them off a shift they never saw (B11).
  const expectedShiftId = Number(req.body && req.body.expected_shift_id);
  const switching = Number.isInteger(expectedShiftId) && expectedShiftId > 0 && expectedShiftId !== shiftId;

  return runOpportunityAction(req, res, {
    method: 'POST',
    path: `/shifts/${shiftId}/signup`,
    data: switching ? { expected_shift_id: expectedShiftId } : undefined,
    opportunityId: id,
    successStatus: switching ? 'shift-switched' : 'shift-signed-up',
    codeStatuses: { DECISION_CONFLICT: 'shift-switch-conflict' },
    failureStatus: 'shift-signup-failed',
    // Approved application required, shift started or full, opportunity closed
    // (VolunteerService::signUpForShift): Laravel's words, as React shows them.
    refusal: { codes: ['FORBIDDEN', 'VALIDATION_ERROR', 'NOT_FOUND'], key: `shift-${id}`, status: 'shift-signup-refused' },
    restrictedStatus: 'shift-safeguarding-restricted',
    unavailableStatus: 'shift-safeguarding-unavailable'
  });
}));

// Join a full shift's waitlist (gap B4, 7 Oct 2026). Offered on the opportunity page
// for a full, upcoming shift to a volunteer whose application is approved, which is
// exactly who ShiftWaitlistService::join() accepts. Until now the page showed only a
// "full" tag, and the waitlist page told volunteers they could join one.
router.post('/opportunities/:id(\\d+)/shifts/:shiftId(\\d+)/waitlist', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const shiftId = Number(req.params.shiftId);

  return runOpportunityAction(req, res, {
    method: 'POST',
    path: `/shifts/${shiftId}/waitlist`,
    opportunityId: id,
    successStatus: 'waitlist-joined',
    failureStatus: 'waitlist-join-failed',
    restrictedStatus: 'shift-safeguarding-restricted',
    unavailableStatus: 'shift-safeguarding-unavailable',
    // ALREADY_EXISTS: already waiting, or already holds this shift. VALIDATION_ERROR:
    // a place has come free, or the shift has started — the page then shows which.
    codeStatuses: { ALREADY_EXISTS: 'waitlist-already', VALIDATION_ERROR: 'waitlist-not-available' }
  });
}));

router.post('/opportunities/:id(\\d+)/shifts/:shiftId(\\d+)/cancel', asyncRoute(async (req, res) => {
  if (confirmFirst(req, res, 'cancel_shift', { cancelHref: `/volunteering/opportunities/${req.params.id}`, button: 'govuk_alpha.volunteering.cancel_shift' })) return undefined;
  const id = Number(req.params.id);
  const shiftId = Number(req.params.shiftId);

  return runOpportunityAction(req, res, {
    method: 'DELETE',
    path: `/shifts/${shiftId}/signup`,
    opportunityId: id,
    successStatus: 'shift-cancelled',
    failureStatus: 'shift-cancel-failed',
    refusal: { codes: ['FORBIDDEN', 'VALIDATION_ERROR', 'NOT_FOUND'], key: `shift-${id}`, status: 'shift-cancel-refused' },
    restrictedStatus: 'shift-safeguarding-restricted',
    unavailableStatus: 'shift-safeguarding-unavailable'
  });
}));

router.post('/applications/:id(\\d+)/withdraw', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  return runAction(
    req,
    res,
    'DELETE',
    `/applications/${id}`,
    undefined,
    '/volunteering?tab=applications&status=application-withdrawn',
    '/volunteering?tab=applications&status=application-withdraw-failed'
  );
}));

router.post('/hours', asyncRoute(async (req, res) => {
  const payload = {
    organization_id: positiveInteger(req.body.organization_id),
    opportunity_id: positiveInteger(req.body.opportunity_id),
    date: readDate(req.body, 'date').value || '',
    hours: decimalNumber(req.body.hours),
    description: trimmed(req.body.description)
  };

  return runAction(
    req,
    res,
    'POST',
    '/hours',
    payload,
    '/volunteering/hours?status=hours-created',
    // 🔴 The commonest refusal here is NOT bad input. Logging hours requires an
    // APPROVED application (or an approved relationship with the organisation),
    // and the API says exactly that — naming the field. The generic
    // "check the details and try again" sent members back to re-read a date and
    // an hours figure that were both fine, with no way to discover that they
    // were waiting on the organisation.
    (error) => `/volunteering/hours?status=${hoursFailureStatus(error)}`,
    { refusalKey: 'hours-log' }
  );
}));

// One posted field per need type, e.g. `description[mobility]`. Express is
// configured with `extended: true`, so those arrive as an object keyed by need type.
// A plain string is tolerated so an older cached form cannot 500.
function keyedDetail(bag, needType, limit) {
  if (bag && typeof bag === 'object' && !Array.isArray(bag)) {
    return trimmed(bag[needType], limit);
  }
  return '';
}

router.post('/accessibility', asyncRoute(async (req, res) => {
  const selectedTypes = stringArray(req.body.need_types).filter((value) => (
    ACCESSIBILITY_NEED_TYPES.some((type) => type.value === value)
  ));

  // 🔴 Each need carries its OWN details. This used to build one shared detail set
  // and spread it into every selected need, so saving overwrote a member's distinct
  // entries with whichever one the read path had surfaced.
  const detailsFor = (needType) => ({
    description: keyedDetail(req.body.description, needType, 2000) || null,
    accommodations_required: keyedDetail(req.body.accommodations_required, needType, 2000) || null,
    emergency_contact_name: keyedDetail(req.body.emergency_contact_name, needType, 255) || null,
    emergency_contact_phone: keyedDetail(req.body.emergency_contact_phone, needType, 32) || null
  });

  // 🔴 Refuse a submission from the OLD form shape rather than writing nulls over
  // real details. Until 2026-08-17 this page posted flat `description`,
  // `accommodations_required` and emergency-contact fields. A member holding that
  // page in a browser tab or cache would otherwise submit values this handler no
  // longer reads, and — because the API replaces the member's whole set — every
  // detail they had recorded would be silently erased. Failing loudly is the only
  // safe answer: they reload and their data is still there.
  const DETAIL_FIELDS = ['description', 'accommodations_required', 'emergency_contact_name', 'emergency_contact_phone'];
  const hasPerNeedFields = DETAIL_FIELDS.some((field) => {
    const value = req.body[field];
    return value && typeof value === 'object' && !Array.isArray(value);
  });
  const hasFlatDetail = DETAIL_FIELDS.some((field) => typeof req.body[field] === 'string' && trimmed(req.body[field]) !== '');
  if (!hasPerNeedFields && hasFlatDetail) {
    return redirectTo(res, '/volunteering/accessibility?status=accessibility-failed');
  }

  // Needs whose type this build does not recognise are round-tripped through hidden
  // fields, because the API call replaces the member's whole set — omitting them
  // would delete them.
  const preservedTypes = stringArray(req.body.preserved_need_types).filter((value) => (
    !ACCESSIBILITY_NEED_TYPES.some((type) => type.value === value)
  ));

  const payload = {
    needs: [...new Set([...selectedTypes, ...preservedTypes])].map((needType) => ({
      need_type: needType,
      ...detailsFor(needType)
    }))
  };

  return runAction(
    req,
    res,
    'PUT',
    '/accessibility-needs',
    payload,
    '/volunteering/accessibility?status=accessibility-saved',
    '/volunteering/accessibility?status=accessibility-failed'
  );
}));

// The form carries an idempotency key so a double submit cannot make two
// certificates (VolunteerCertificateController::generateCertificate reads it).
// A refusal shows Laravel's reason: only "no approved hours" is that message;
// a rate limit or conflict used to be reported as "no approved hours" too.
router.post('/certificates/generate', asyncRoute(async (req, res) => {
  const idempotencyKey = trimmed(req.body && req.body.idempotency_key).slice(0, 100);
  return runAction(
    req,
    res,
    'POST',
    '/certificates',
    idempotencyKey ? { idempotency_key: idempotencyKey } : undefined,
    '/volunteering/certificates?status=certificate-generated',
    '/volunteering/certificates?status=certificate-no-hours',
    { refusalKey: 'certificate-generate' }
  );
}));

router.post('/waitlist/:shiftId(\\d+)/leave', asyncRoute(async (req, res) => {
  const shiftId = Number(req.params.shiftId);
  return runAction(
    req,
    res,
    'DELETE',
    `/shifts/${shiftId}/waitlist`,
    undefined,
    '/volunteering/waitlist?status=waitlist-left',
    '/volunteering/waitlist?status=waitlist-leave-failed'
  );
}));

// Claim the place the server has offered (19 Oct 2026). {shiftId} is the SHIFT: the
// API resolves the caller's own offer for it, so nobody can claim another member's.
// The website and the app have had this button since the offer flow was built; the
// accessible site sent members off to "sign up from the opportunity page" instead.
router.post('/waitlist/:shiftId(\\d+)/claim', asyncRoute(async (req, res) => {
  const shiftId = Number(req.params.shiftId);
  return runAction(
    req,
    res,
    'POST',
    `/shifts/${shiftId}/waitlist/promote`,
    {},
    '/volunteering/waitlist?status=waitlist-claimed',
    // VALIDATION_ERROR: the place went to someone else, or the offer expired. The
    // page then explains that, rather than a bare "try again".
    (error) => (apiErrorCode(error) === 'VALIDATION_ERROR'
      ? '/volunteering/waitlist?status=waitlist-claim-gone'
      : '/volunteering/waitlist?status=waitlist-claim-failed')
  );
}));

// The original numeric form posted here. Kept so an old open page still works, but a
// member is never asked for a member number any more: the API resolves who holds the
// shift itself (ShiftSwapService::requestSwap), so to_user_id is passed only if given.
router.post('/swaps', asyncRoute(async (req, res) => {
  const fromShiftId = positiveInteger(req.body.from_shift_id);
  const toShiftId = positiveInteger(req.body.to_shift_id);
  const toUserId = positiveInteger(req.body.to_user_id);
  if (fromShiftId === null || toShiftId === null) {
    return redirectTo(res, '/volunteering/swaps?status=swap-invalid');
  }

  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());
  try {
    await callApi(token, 'POST', '/swaps', {
      from_shift_id: fromShiftId,
      to_shift_id: toShiftId,
      ...(toUserId !== null ? { to_user_id: toUserId } : {}),
      message: trimmed(req.body.message)
    });
    return redirectTo(res, '/volunteering/swaps?status=swap-requested');
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    const code = apiErrorCode(error);
    if (code === 'SAFEGUARDING_POLICY_UNAVAILABLE') {
      return redirectTo(res, '/volunteering/swaps?status=swap-safeguarding-unavailable');
    }
    if (['SAFEGUARDING_CONTACT_RESTRICTED', 'VETTING_REQUIRED'].includes(code)) {
      return redirectTo(res, '/volunteering/swaps?status=swap-safeguarding-restricted');
    }
    return redirectTo(res, '/volunteering/swaps?status=swap-request-failed');
  }
}));

// ── Ask to swap one of your shifts (gap B3, 7 Oct 2026) ───────────────────────
//
// The member picks one of their own upcoming shifts on /volunteering/swaps, then on
// this page picks the shift they would rather do: another upcoming shift on the same
// opportunity that has someone on it. They never choose (or see) a person: the API
// resolves who holds that shift and names them to the requester only once they agree.
// The same rule as the website's ShiftSwapRequestModal.

/** The member's own upcoming shift and the shifts they could swap it for, or null. */
async function loadSwapChoices(token, shiftId, t) {
  const own = upcomingOwnShifts(collectionFrom(await callApi(token, 'GET', '/shifts?per_page=50')), t)
    .find((shift) => shift.id === shiftId);
  if (!own || !own.opportunityId) return null;
  const now = Date.now();
  const rows = collectionFrom(await callApi(token, 'GET', `/opportunities/${encodeURIComponent(own.opportunityId)}/shifts`));
  const options = rows
    .map((row) => ({
      id: positiveInteger(row?.id),
      start: shiftEpoch(row?.start_time),
      signedUp: Number(row?.signup_count) || 0,
      label: shiftWhenLabel(row?.start_time, row?.end_time, t)
    }))
    .filter((option) => option.id && option.id !== own.id && option.signedUp > 0 && option.start !== null && option.start > now)
    .sort((a, b) => a.start - b.start);
  return { own, options };
}

function renderSwapRequest(req, res, choices, view = {}) {
  return res.status(view.statusCode || 200).render('volunteering/swap-request', {
    title: res.locals.t('govuk_alpha.vol_depth.swap_new_title'),
    activeNav: 'volunteering',
    own: choices.own,
    options: choices.options,
    selected: view.selected || '',
    message: view.message || '',
    error: view.error || '',
    failure: view.failure || '',
    idempotencyKey: view.idempotencyKey || randomUUID(),
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}

function swapNotFound(res) {
  return res.status(404).render('errors/404', { title: res.locals.t('error_pages.404_title') });
}

router.get('/swaps/new/:shiftId(\\d+)', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());
  const choices = await loadSwapChoices(token, Number(req.params.shiftId), res.locals.t);
  if (!choices) return swapNotFound(res);
  return renderSwapRequest(req, res, choices);
}, { redirectOn401: loginRedirect() }));

router.post('/swaps/new/:shiftId(\\d+)', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());
  const shiftId = Number(req.params.shiftId);
  const choices = await loadSwapChoices(token, shiftId, res.locals.t);
  if (!choices) return swapNotFound(res);

  const toShiftId = positiveInteger(req.body.to_shift_id);
  const message = trimmed(req.body.message).slice(0, 500);
  const typedKey = trimmed(req.body.idempotency_key);
  const idempotencyKey = /^[A-Za-z0-9-]{8,100}$/.test(typedKey) ? typedKey : randomUUID();
  if (toShiftId === null || !choices.options.some((option) => option.id === toShiftId)) {
    return renderSwapRequest(req, res, choices, {
      statusCode: 400,
      message,
      idempotencyKey,
      error: res.locals.t('govuk_alpha.vol_depth.swap_choose_required')
    });
  }

  try {
    await callApi(token, 'POST', '/swaps', {
      from_shift_id: shiftId,
      to_shift_id: toShiftId,
      message,
      idempotency_key: idempotencyKey
    });
    return redirectTo(res, '/volunteering/swaps?status=swap-requested');
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    const code = apiErrorCode(error);
    if (code === 'SAFEGUARDING_POLICY_UNAVAILABLE') {
      return redirectTo(res, '/volunteering/swaps?status=swap-safeguarding-unavailable');
    }
    if (['SAFEGUARDING_CONTACT_RESTRICTED', 'VETTING_REQUIRED'].includes(code)) {
      return redirectTo(res, '/volunteering/swaps?status=swap-safeguarding-restricted');
    }
    return renderSwapRequest(req, res, choices, {
      statusCode: 400,
      selected: String(toShiftId),
      message,
      idempotencyKey,
      failure: res.locals.t('govuk_alpha.vol_depth.swap_request_failed')
    });
  }
}, { redirectOn401: loginRedirect() }));

/**
 * Keep the API's reason for a refused swap decision (an expired swap answers 409
 * DECISION_CONFLICT with a translated sentence). Only a 4xx refusal: a server error's
 * message is never shown to the member.
 */
function rememberSwapRefusal(req, error) {
  const status = Number(error && error.status);
  if (status >= 400 && status < 500) rememberApiRefusal(req, 'swaps', error);
}

router.post('/swaps/:id(\\d+)/respond',asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const action = trimmed(req.body.action) === 'reject' ? 'reject' : 'accept';
  const status = action === 'accept' ? 'swap-accepted' : 'swap-rejected';

  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());
  try {
    await callApi(token, 'PUT', `/swaps/${encodeURIComponent(id)}`, { action });
    return redirectTo(res, `/volunteering/swaps?status=${status}`);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    const code = apiErrorCode(error);
    if (code === 'SAFEGUARDING_POLICY_UNAVAILABLE') {
      return redirectTo(res, '/volunteering/swaps?status=swap-safeguarding-unavailable');
    }
    if (['SAFEGUARDING_CONTACT_RESTRICTED', 'VETTING_REQUIRED'].includes(code)) {
      return redirectTo(res, '/volunteering/swaps?status=swap-safeguarding-restricted');
    }
    rememberSwapRefusal(req, error);
    return redirectTo(res, '/volunteering/swaps?status=swap-respond-failed');
  }
}));

router.post('/swaps/:id(\\d+)/cancel', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  return runAction(
    req,
    res,
    'DELETE',
    `/swaps/${id}`,
    undefined,
    '/volunteering/swaps?status=swap-cancelled',
    (error) => {
      rememberSwapRefusal(req, error);
      return '/volunteering/swaps?status=swap-cancel-failed';
    }
  );
}));

router.post('/emergency-alerts/:id(\\d+)/respond', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const response = trimmed(req.body.response) === 'declined' ? 'declined' : 'accepted';
  const status = response === 'accepted' ? 'alert-accepted' : 'alert-declined';
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  try {
    await callApi(token, 'PUT', `/emergency-alerts/${encodeURIComponent(id)}`, { response });
    return redirectTo(res, `/volunteering/emergency-alerts?status=${status}`);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    const code = apiErrorCode(error);
    const failureStatus = code === 'SAFEGUARDING_POLICY_UNAVAILABLE'
      ? 'alert-safeguarding-unavailable'
      : (['SAFEGUARDING_CONTACT_RESTRICTED', 'VETTING_REQUIRED'].includes(code)
        ? 'alert-safeguarding-restricted'
        : 'alert-respond-failed');
    return redirectTo(res, `/volunteering/emergency-alerts?status=${failureStatus}`);
  }
}));



// An unticked HTML checkbox submits nothing at all, so absence means "no".
function wellbeingShareTicked(value) {
  const values = Array.isArray(value) ? value : [value];
  return values.some((item) => ['1', 'true', 'on', 'yes'].includes(String(item ?? '').trim().toLowerCase()));
}

router.post('/wellbeing/checkin', asyncRoute(async (req, res) => {
  const mood = positiveInteger(req.body.mood);
  const shareTicked = wellbeingShareTicked(req.body.share_with_team);
  // The note is a 500-character box; both failure exits used to blank it, so a written
  // check-in was thrown away over a mood radio or a passing API failure. The share box
  // is replayed too, so an unticked box does not come back ticked.
  rememberFormReplay(req, 'volunteering', 'wellbeing', {
    mood: trimmed(req.body.mood),
    note: trimmed(req.body.note, 500),
    shareWithTeam: shareTicked
  });

  if (mood === null || mood < 1 || mood > 5) {
    return redirectTo(res, '/volunteering/wellbeing?status=mood-invalid');
  }

  return runAction(
    req,
    res,
    'POST',
    '/wellbeing/checkin',
    {
      mood,
      note: trimmed(req.body.note, 500),
      // The server decides, so this works without JavaScript: the team is only asked
      // to get in touch for Low (2) or Struggling (1), and only when the box is ticked.
      // The API defaults to false when the field is missing, so it is always sent.
      share_with_team: shareTicked && mood <= 2
    },
    // Nothing to replay after a success: the GET clears the stash either way, and on the
    // success path it is simply discarded unread.
    (result) => {
      const saved = dataFrom(result);
      const row = saved && typeof saved === 'object' ? saved : {};
      // The API says what happened (20 Oct 2026); an older API only says team_notified.
      if (row.outcome === 'nobody_available') return '/volunteering/wellbeing?status=checkin-saved-nobody';
      if (row.outcome === 'already_told_today') {
        // Carry the moment the team was told, so the page can say WHEN (21 Oct
        // 2026); "today" was wrong for anything up to 24 hours old. Only a time the
        // page can read is passed on.
        const toldAt = parseApiInstant(row.told_at);
        return toldAt
          ? `/volunteering/wellbeing?status=checkin-saved-already&told_at=${encodeURIComponent(trimmed(row.told_at, 40))}`
          : '/volunteering/wellbeing?status=checkin-saved-already';
      }
      // The volunteer is staff and the only person on the team: the only person
      // told was themself (21 Oct 2026). told_count counts OTHER people, so it is 0.
      if (row.outcome === 'told_self_only') return '/volunteering/wellbeing?status=checkin-saved-self';
      if (row.team_notified === true) {
        const told = positiveInteger(row.told_count);
        return told ? `/volunteering/wellbeing?status=checkin-saved-shared&told=${told}` : '/volunteering/wellbeing?status=checkin-saved-shared';
      }
      return '/volunteering/wellbeing?status=checkin-saved';
    },
    // 21 Oct 2026: a check-in the server will never accept is not "please try
    // again". Wellbeing switched off answers 403 FEATURE_DISABLED; the rate limit
    // answers 429 in its own envelope ({success, error, code}).
    (error) => {
      if (error instanceof ApiError && error.status === 403 && apiErrorCode(error) === 'FEATURE_DISABLED') {
        return '/volunteering/wellbeing?status=checkin-disabled';
      }
      if (error instanceof ApiError && error.status === 429) {
        return '/volunteering/wellbeing?status=checkin-rate-limited';
      }
      return '/volunteering/wellbeing?status=checkin-failed';
    }
  );
}));

router.post('/donations', asyncRoute(async (req, res) => {
  const amount = decimalNumber(req.body.amount);
  // A rejected amount used to wipe the 500-character message with it.
  rememberFormReplay(req, 'volunteering', 'donations', {
    amount: trimmed(req.body.amount),
    givingDayId: trimmed(req.body.giving_day_id),
    paymentMethod: trimmed(req.body.payment_method),
    paymentReference: trimmed(req.body.payment_reference, 100),
    message: trimmed(req.body.message, 500),
    isAnonymous: checked(req.body.is_anonymous)
  });

  if (amount <= 0) {
    return redirectTo(res, '/volunteering/donations?status=donate-failed&donate_error=amount#donate');
  }
  if (amount > 1000000) {
    return redirectTo(res, '/volunteering/donations?status=donate-failed&donate_error=amount-max#donate');
  }

  const givingDayId = positiveInteger(req.body.giving_day_id);
  const chosenMethod = trimmed(req.body.payment_method);
  if (chosenMethod === CARD_METHOD) {
    return startCardDonation(req, res, { amount, givingDayId });
  }
  const payload = {
    amount,
    payment_method: PLEDGE_METHODS.includes(chosenMethod) ? chosenMethod : 'bank_transfer',
    message: trimmed(req.body.message, 500),
    is_anonymous: checked(req.body.is_anonymous)
  };
  if (givingDayId !== null) {
    payload.giving_day_id = givingDayId;
  }
  // The reference the member put on the transfer, so an administrator can match it.
  const paymentReference = trimmed(req.body.payment_reference, 100);
  if (paymentReference) {
    payload.payment_reference = paymentReference;
  }

  return runAction(
    req,
    res,
    'POST',
    '/donations',
    payload,
    '/volunteering/donations?status=donate-recorded#donate',
    '/volunteering/donations?status=donate-failed#donate'
  );
}));

/**
 * A card donation: the same fields as React's card checkout, sent to the hosted
 * checkout endpoint, then a 303 to Stripe. A single-use form token stops a double
 * submit opening two payments (and two pending donations).
 */
async function startCardDonation(req, res, { amount, givingDayId }) {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  if (!consumePaymentFormToken(req, DONATION_PURPOSE, req.body.form_token)) {
    const recent = recentCheckoutUrl(req, DONATION_PURPOSE);
    if (recent) return res.redirect(303, recent);
    return redirectTo(res, '/volunteering/donations?status=card-form-expired#donate');
  }

  const currency = tenantCurrency(req);
  const payload = {
    amount,
    currency,
    message: trimmed(req.body.message, 500),
    is_anonymous: checked(req.body.is_anonymous),
    return_url: absoluteUrl(req, res, '/volunteering/donations')
  };
  if (givingDayId !== null) payload.giving_day_id = givingDayId;

  let data;
  try {
    const result = await createDonationCheckout(token, payload);
    data = result && result.data && typeof result.data === 'object' ? result.data : (result || {});
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    if (error instanceof ApiError && error.status === 422) {
      return redirectTo(res, '/volunteering/donations?status=donate-failed&donate_error=validation#donate');
    }
    return redirectTo(res, '/volunteering/donations?status=card-failed#donate');
  }

  const checkoutUrl = safeStripeCheckoutUrl(data.checkout_url);
  if (!checkoutUrl) return redirectTo(res, '/volunteering/donations?status=card-failed#donate');
  if (req.session) {
    req.session[DONATION_CHECKOUT_SESSION_KEY] = {
      id: positiveInteger(data.donation_id),
      amountLabel: `${moneyLabel(amount)} ${currency}`
    };
  }
  rememberCheckoutUrl(req, DONATION_PURPOSE, checkoutUrl);
  return res.redirect(303, checkoutUrl);
}

// The chosen person is posted from the name search (gap B5). A refusal goes back to
// the search, with the search kept, so the leader can try again or choose someone else.
router.post('/group-signups/:id(\\d+)/members', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const userId = positiveInteger(req.body.user_id);
  const query = trimmed(req.body.q, 100);
  if (userId === null) {
    return redirectTo(res, groupMemberSearchPage(id, 'member-required', query));
  }

  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());
  try {
    await callApi(token, 'POST', `/group-reservations/${encodeURIComponent(id)}/members`, { user_id: userId });
    return redirectTo(res, '/volunteering/group-signups?status=member-added');
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    const code = apiErrorCode(error);
    if (code === 'SAFEGUARDING_POLICY_UNAVAILABLE') {
      return redirectTo(res, groupMemberSearchPage(id, 'member-safeguarding-unavailable', query));
    }
    if (['SAFEGUARDING_CONTACT_RESTRICTED', 'VETTING_REQUIRED'].includes(code)) {
      return redirectTo(res, groupMemberSearchPage(id, 'member-safeguarding-restricted', query));
    }
    return redirectTo(res, groupMemberSearchPage(id, 'member-add-failed', query));
  }
}));

router.post('/group-signups/:id(\\d+)/members/:userId(\\d+)/remove', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const userId = Number(req.params.userId);
  return runAction(
    req,
    res,
    'DELETE',
    `/group-reservations/${id}/members/${userId}`,
    undefined,
    '/volunteering/group-signups?status=member-removed',
    '/volunteering/group-signups?status=member-remove-failed'
  );
}));

router.post('/group-signups/:id(\\d+)/cancel', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  return runAction(
    req,
    res,
    'DELETE',
    `/group-reservations/${id}`,
    undefined,
    '/volunteering/group-signups?status=reservation-cancelled',
    '/volunteering/group-signups?status=reservation-cancel-failed'
  );
}));

// The receipt types the API accepts (SubmitExpenseRequest: mimes:pdf,jpg,jpeg,png,webp).
const EXPENSE_RECEIPT_TYPES = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
};

/**
 * A refused claim (8 Oct 2026). FORBIDDEN has more than one cause — no approved
 * relationship with the organisation, no approved application for the opportunity —
 * and only the API's message says which, so it is stashed for the page to show in
 * place of the generic "not allowed". Anything else stays the generic failure.
 */
function expenseFailureRedirect(req, error) {
  if (apiErrorCode(error) === 'FORBIDDEN') {
    rememberApiRefusal(req, 'expenses', error);
    return '/volunteering/expenses?status=expense-forbidden';
  }
  return '/volunteering/expenses?status=expense-failed';
}

router.post('/expenses', asyncRoute(async (req, res) => {
  // Gap B13: an optional receipt. The temporary upload is removed however the
  // request ends.
  const upload = uploadedFile(req, 'receipt');
  const receipt = upload && Number(upload.size) > 0 ? upload : null;
  try {
    const organizationId = positiveInteger(req.body.organization_id);
    const opportunityId = positiveInteger(req.body.opportunity_id);
    const amount = decimalNumber(req.body.amount);
    const description = trimmed(req.body.description);
    // Every select and typed field came back blank on any failure exit, so a bad
    // amount made the member retype the whole claim.
    rememberFormReplay(req, 'volunteering', 'expenses', {
      organizationId: trimmed(req.body.organization_id),
      opportunityId: trimmed(req.body.opportunity_id),
      expenseType: trimmed(req.body.expense_type),
      amount: trimmed(req.body.amount),
      description
    });

    if (organizationId === null) {
      return redirectTo(res, '/volunteering/expenses?status=expense-org-required');
    }
    if (amount <= 0) {
      return redirectTo(res, '/volunteering/expenses?status=expense-amount-invalid');
    }
    if (description === '') {
      return redirectTo(res, '/volunteering/expenses?status=expense-description-required');
    }

    // One list holds every organisation's opportunities, so the member can pick one
    // from a different organisation. Catch that here with a message that names the
    // field, rather than letting the API answer a bare "not found".
    if (opportunityId !== null) {
      const token = tokenFrom(req);
      const applications = token
        ? collectionFrom(await callApi(token, 'GET', '/applications?status=approved&per_page=50')).map((row) => normalizeApplication(row, res.locals.t))
        : [];
      const belongs = applications.some((application) => application.status === 'approved'
        && application.opportunity.id === opportunityId
        && application.organization
        && application.organization.id === organizationId);
      if (!belongs) {
        return redirectTo(res, '/volunteering/expenses?status=expense-opportunity-mismatch');
      }
    }

    // No currency: the API always records the community's own currency.
    const expenseType = trimmed(req.body.expense_type);
    const fields = {
      organization_id: organizationId,
      ...(opportunityId !== null ? { opportunity_id: opportunityId } : {}),
      expense_type: ['travel', 'meals', 'supplies', 'equipment', 'parking', 'other'].includes(expenseType)
        ? expenseType
        : 'travel',
      amount,
      description
    };
    if (!receipt) {
      return runAction(
        req,
        res,
        'POST',
        '/expenses',
        fields,
        '/volunteering/expenses?status=expense-submitted',
        (error) => expenseFailureRedirect(req, error)
      );
    }

    const contentType = trimmed(receipt.mimetype).toLowerCase();
    if (!EXPENSE_RECEIPT_TYPES[contentType]) {
      return redirectTo(res, '/volunteering/expenses?status=expense-receipt-invalid');
    }
    const token = tokenFrom(req);
    if (!token) return redirectTo(res, loginRedirect());
    try {
      await submitVolunteerExpenseWithReceipt(token, {
        fields,
        receipt: {
          buffer: await fs.readFile(receipt.filepath),
          filename: trimmed(receipt.originalFilename) || `receipt.${EXPENSE_RECEIPT_TYPES[contentType]}`,
          contentType
        }
      });
    } catch (error) {
      if (redirectOnAuthError(error, res)) return undefined;
      return redirectTo(res, expenseFailureRedirect(req, error));
    }
    return redirectTo(res, '/volunteering/expenses?status=expense-submitted');
  } finally {
    await removeUploadedFile(upload);
  }
}));

router.post('/training', asyncRoute(async (req, res) => {
  const trainingType = trimmed(req.body.training_type);
  const trainingName = trimmed(req.body.training_name);
  const completedAt = readDate(req.body, 'completed_at').value || '';
  // Eight typed fields including two date triples, all blanked on every failure exit.
  rememberFormReplay(req, 'volunteering', 'training', {
    trainingType,
    trainingName,
    provider: trimmed(req.body.provider, 255),
    completedAtParts: dateParts(req.body, 'completed_at'),
    expiresAtParts: dateParts(req.body, 'expires_at')
  });

  if (trainingType === '') {
    return redirectTo(res, '/volunteering/training?status=training-type-required&tab=training');
  }
  if (trainingName === '') {
    return redirectTo(res, '/volunteering/training?status=training-name-required&tab=training');
  }
  if (completedAt === '') {
    return redirectTo(res, '/volunteering/training?status=training-date-required&tab=training');
  }

  return runAction(
    req,
    res,
    'POST',
    '/training',
    {
      training_type: trainingType,
      training_name: trainingName,
      provider: trimmed(req.body.provider) || null,
      completed_at: completedAt,
      // 🔴 Was `trimmed(req.body.expires_at)`, which is ALWAYS undefined: the template
      // posts the GOV.UK three-field date pattern, so a typed expiry was silently
      // discarded and every training record was saved as never expiring. Read the same
      // way `completed_at` above is read.
      expires_at: readDate(req.body, 'expires_at').value || null
    },
    '/volunteering/training?status=training-added&tab=training',
    '/volunteering/training?status=training-failed&tab=training'
  );
}));

router.post('/incidents', asyncRoute(async (req, res) => {
  const title = trimmed(req.body.title);
  const description = trimmed(req.body.description);
  // 🔴 The worst case on this page. The `description.length < 20` check below rejected and
  // then DISCARDED up to 2,000 characters of a safeguarding report — something a member
  // may not be able to write again from memory.
  const rawType = trimmed(req.body.incident_type);
  const organizationId = positiveInteger(req.body.organization_id);
  const opportunityId = positiveInteger(req.body.opportunity_id);
  const incidentDate = readDate(req.body, 'incident_date');
  const personQuery = trimmed(req.body.person_q, 100);
  // What the page last searched for, carried in a hidden field, so a name typed but
  // never looked up can be told apart from one already searched.
  const personSearchedFor = trimmed(req.body.person_searched, 100);
  const subjectUserId = positiveInteger(req.body.subject_user_id);
  rememberFormReplay(req, 'volunteering', 'incidents', {
    title,
    description,
    severity: trimmed(req.body.severity),
    category: trimmed(req.body.category, 100),
    incidentType: SAFEGUARDING_INCIDENT_TYPES.includes(rawType) ? rawType : '',
    organizationId: organizationId ? String(organizationId) : '',
    opportunityId: opportunityId ? String(opportunityId) : '',
    incidentDateParts: dateParts(req.body, 'incident_date'),
    incidentDateErrorFields: incidentDate.errorFields,
    personQuery,
    subjectUserId: subjectUserId ? String(subjectUserId) : ''
  });

  const back = (status) => redirectTo(res, `/volunteering/incidents?status=${status}&tab=incidents`);

  // "Find member" — search, and come back to the same form with the matches. Nothing is
  // validated or sent yet: the member is still filling the form in.
  if (trimmed(req.body.find_person) !== '') {
    if (personQuery.length < 2) {
      return back('incident-person-search-short');
    }
    return redirectTo(res, '/volunteering/incidents?tab=incidents#incident-person');
  }
  // A name typed but never looked up would otherwise be dropped without a word, and the
  // report would reach staff about nobody.
  if (personQuery !== '' && personQuery !== personSearchedFor && !subjectUserId) {
    return back('incident-person-not-searched');
  }

  if (title === '') {
    return back('incident-title-required');
  }
  if (description.length < 20) {
    return back('incident-description-too-short');
  }
  // Optional, but a half-typed or unreal date is refused rather than silently dropped:
  // dropping it would file the report as "today" without the member knowing.
  if (incidentDate.error) {
    return back('incident-date-invalid');
  }
  if (incidentDate.value && incidentDate.value > latestPossibleToday()) {
    return back('incident-date-future');
  }

  // Without JavaScript the opportunity list cannot be narrowed to the organisation chosen
  // above it, so a mismatched pair is easy to pick. Catch it here with a clear message
  // instead of an API refusal. If the options cannot be read, the API still refuses the
  // pair, and that refusal maps to the same message.
  if (organizationId && opportunityId) {
    const token = tokenFrom(req);
    if (token) {
      let options = null;
      try {
        options = await loadIncidentReportOptions(token);
      } catch (error) {
        if (redirectOnAuthError(error, res)) return undefined;
      }
      const opportunity = options
        ? options.opportunities.find((row) => row.id === opportunityId)
        : null;
      if (opportunity && opportunity.organizationId && opportunity.organizationId !== organizationId) {
        return back('incident-opportunity-mismatch');
      }
    }
  }

  const severity = trimmed(req.body.severity);
  const payload = {
    title,
    description,
    severity: ['low', 'medium', 'high', 'critical'].includes(severity)
      ? severity
      : 'low',
    category: trimmed(req.body.category) || 'general',
    // Was hardcoded to 'other', so every report reached staff unclassified.
    incident_type: SAFEGUARDING_INCIDENT_TYPES.includes(rawType) ? rawType : SAFEGUARDING_INCIDENT_DEFAULT_TYPE
  };
  // Optional fields are sent only when they have a value, so an empty choice means
  // "not about a particular one" rather than an id of 0 or an empty date string.
  if (incidentDate.value) payload.incident_date = incidentDate.value;
  if (organizationId) payload.organization_id = organizationId;
  if (opportunityId) payload.opportunity_id = opportunityId;
  if (subjectUserId) payload.subject_user_id = subjectUserId;

  return runAction(
    req,
    res,
    'POST',
    '/incidents',
    payload,
    (result) => {
      // The stash is for failures. Left in place after a success, the confirmation page
      // re-rendered the form pre-filled with the report just sent, inviting a duplicate.
      consumeFormReplay(req, 'volunteering', 'incidents');
      // The new report's own page shows its reference and lets the member follow it.
      const created = positiveInteger(dataFrom(result) && dataFrom(result).id);
      return created
        ? `/volunteering/incidents/${created}?status=incident-reported`
        : '/volunteering/incidents?status=incident-reported&tab=incidents';
    },
    (error) => `/volunteering/incidents?status=${incidentFailureStatus(error)}&tab=incidents`
  );
}));

router.post('/organisations/:id(\\d+)/applications/:appId(\\d+)', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const appId = Number(req.params.appId);
  const action = trimmed(req.body.action) === 'decline' ? 'decline' : 'approve';
  const status = action === 'approve' ? 'application-approved' : 'application-declined';
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }

  try {
    await callApi(token, 'PUT', `/applications/${encodeURIComponent(appId)}`, {
      action,
      org_note: trimmed(req.body.org_note)
    });
    return redirectTo(res, orgManageRedirect(id, status));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    const code = apiErrorCode(error);
    if (code === 'SAFEGUARDING_POLICY_UNAVAILABLE') {
      return redirectTo(res, orgManageRedirect(id, 'application-safeguarding-unavailable'));
    }
    if (['SAFEGUARDING_CONTACT_RESTRICTED', 'VETTING_REQUIRED'].includes(code)) {
      return redirectTo(res, orgManageRedirect(id, 'application-safeguarding-restricted'));
    }
    return redirectTo(res, orgManageRedirect(id, 'application-failed'));
  }
}));

// Remove an approved volunteer (8 Oct 2026). The API tells them, frees any shift place
// and records it; they may apply again later. Back to the approved list either way.
router.post('/organisations/:id(\\d+)/applications/:appId(\\d+)/remove', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const appId = Number(req.params.appId);

  return runAction(
    req,
    res,
    'POST',
    `/applications/${appId}/remove`,
    {},
    `${orgManageRedirect(id, 'application-removed')}&app_status=approved`,
    (error) => {
      rememberApiRefusal(req, `org-${id}-remove`, error);
      return `${orgManageRedirect(id, 'application-remove-failed')}&app_status=approved`;
    }
  );
}));

router.post('/organisations/:id(\\d+)/hours/:logId(\\d+)', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const logId = Number(req.params.logId);
  const action = trimmed(req.body.action) === 'decline' ? 'decline' : 'approve';
  const status = action === 'approve' ? 'hours-approved' : 'hours-declined';

  return runAction(
    req,
    res,
    'PUT',
    `/hours/${logId}/verify`,
    { action },
    orgManageRedirect(id, status),
    orgManageRedirect(id, 'hours-verify-failed')
  );
}));

router.post('/organisations/:id(\\d+)/team', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const userId = positiveInteger(req.body.user_id);
  const role = ORG_TEAM_ROLES.includes(req.body.role) ? req.body.role : 'member';
  if (!userId) {
    const q = trimmed(req.body.q);
    return redirectTo(res, orgTeamRedirect(id, 'choose-person', q ? `&q=${encodeURIComponent(q)}` : ''));
  }

  return runAction(
    req,
    res,
    'POST',
    `/organisations/${id}/members`,
    { user_id: userId, role },
    orgTeamRedirect(id, 'added'),
    (error) => orgTeamRedirect(id, orgTeamFailureStatus(error))
  );
}));

router.post('/organisations/:id(\\d+)/team/:memberId(\\d+)/role', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const memberId = Number(req.params.memberId);
  const role = ORG_TEAM_ROLES.includes(req.body.role) ? req.body.role : '';
  if (!role) {
    return redirectTo(res, orgTeamRedirect(id, 'failed'));
  }

  return runAction(
    req,
    res,
    'PUT',
    `/organisations/${id}/members/${memberId}`,
    { role },
    orgTeamRedirect(id, 'role-changed'),
    (error) => orgTeamRedirect(id, orgTeamFailureStatus(error))
  );
}));

router.post('/organisations/:id(\\d+)/team/:memberId(\\d+)/remove', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const memberId = Number(req.params.memberId);

  return runAction(
    req,
    res,
    'DELETE',
    `/organisations/${id}/members/${memberId}`,
    {},
    orgTeamRedirect(id, 'removed'),
    (error) => orgTeamRedirect(id, orgTeamFailureStatus(error))
  );
}));

router.post('/organisations/:id(\\d+)/settings', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const name = trimmed(req.body.name);
  const contactEmail = trimmed(req.body.contact_email);
  if (name === '') {
    return redirectTo(res, orgSettingsRedirect(id, 'name-required'));
  }
  if (contactEmail !== '' && !isValidEmail(contactEmail)) {
    return redirectTo(res, orgSettingsRedirect(id, 'email-invalid'));
  }

  return runAction(
    req,
    res,
    'PUT',
    `/organisations/${id}`,
    {
      name,
      description: trimmed(req.body.description),
      contact_email: contactEmail,
      website: trimmed(req.body.website)
    },
    orgSettingsRedirect(id, 'settings-saved'),
    orgSettingsRedirect(id, 'settings-failed')
  );
}));

router.post('/organisations/:id(\\d+)/wallet/deposit', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const amount = decimalNumber(req.body.amount);
  if (amount <= 0) {
    return redirectTo(res, orgWalletRedirect(id, 'deposit-amount-invalid'));
  }

  // A stubby key is worse than none: it would collapse unrelated deposits.
  // The form renders a fresh UUID per page, so a real submit always carries a
  // long one — reject anything shorter rather than send it on.
  const idempotencyKey = trimmed(req.body.idempotency_key, 191);
  if (idempotencyKey.length < 8) {
    return redirectTo(res, orgWalletRedirect(id, 'deposit-failed'));
  }

  return runAction(
    req,
    res,
    'POST',
    `/organisations/${id}/wallet/deposit`,
    {
      amount,
      note: trimmed(req.body.note) || null,
      idempotency_key: idempotencyKey
    },
    orgWalletRedirect(id, 'deposit-made'),
    orgWalletRedirect(id, 'deposit-failed')
  );
}));

router.post('/organisations/:id(\\d+)/wallet/auto-pay', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }

  await callApi(token, 'GET', `/organisations/${encodeURIComponent(id)}/stats`);
  return redirectTo(res, orgWalletRedirect(id, 'auto-credit-always-on'));
}));

module.exports = router;
