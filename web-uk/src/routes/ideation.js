// Copyright (c) 2024-2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

const express = require('express');
const { callIdeationApi, ApiError } = require('../lib/api');
const { getRequestProfile } = require('../lib/request-profile');
const { resolveBackendMediaUrl } = require('../lib/accessible-shell');
const { translateForRequest } = require('../lib/request-translator');
const { parseApiInstant } = require('../lib/api-instant');
const { formatLocaleDate } = require('../lib/localization');
const { splitDateTime } = require('../lib/date-input');
const { isIdeasLimit } = require('../lib/ideas-limit');
const { communityTimeZone } = require('../lib/poll-view');
const { asyncRoute } = require('../lib/routeHelpers');
const { isValidationFailureStatus } = require('../lib/validation-status');
const {
  KEY: CONCERN_REPORT_KEY,
  renderForm: renderConcernReportForm,
  submitReport: submitConcernReport
} = require('../lib/member-concern-report');

const { registerDetailTranslation, detailTranslationLocals } = require('../lib/ugc-translation');
const { htmlToPlainText: htmlToTranslationText } = require('../lib/html-sanitizer');
const router = express.Router();
const detailTranslation = {
  load: async (req, res, token) => normalizeChallenge({ id: Number(req.params.id), ...itemFrom(await callIdeationApi(token, 'GET', `/ideation-challenges/${Number(req.params.id)}`)) }),
  spec: item => ({ type: 'ideation_challenge', id: item.id, fields: { title: item.title || '', body: htmlToTranslationText(item.description || '') } }),
  href: item => `/ideation/${encodeURIComponent(item.id)}`,
};
registerDetailTranslation(router, detailTranslation);
const ideaTranslation = {
  path: '/:id(\\d+)/ideas/:ideaId(\\d+)/translate',
  load: async (req, res, token) => {
    const idea = itemFrom(await callIdeationApi(token, 'GET', `/ideation-ideas/${Number(req.params.ideaId)}`));
    if (Number(idea.challenge_id) !== Number(req.params.id)) throw new ApiError('Not found', 404);
    return idea;
  },
  spec: item => ({ type: 'ideation_idea', id: item.id, fields: { title: item.title || '', body: htmlToTranslationText(item.description || '') } }),
  href: (item, req) => `/ideation/${Number(req.params.id)}/ideas/${item.id}`,
};
registerDetailTranslation(router, ideaTranslation);


function tokenFrom(req) {
  return (req.signedCookies && req.signedCookies.token) || req.token || '';
}

function loginRedirect() {
  return '/login?status=auth-required';
}

function urlFor(res, pathname) {
  const helper = res?.locals && typeof res.locals.urlFor === 'function'
    ? res.locals.urlFor
    : (value) => value;
  return helper(pathname);
}

function redirectTo(res, pathname) {
  return res.redirect(urlFor(res, pathname));
}

function trimmed(value, limit = null) {
  const text = String(value || '').trim();
  return limit === null ? text : text.slice(0, limit);
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function dataFrom(result) {
  return result && typeof result === 'object' && result.data !== undefined ? result.data : result;
}

function collectionFrom(result) {
  const data = dataFrom(result);
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.items)) return data.items;
  if (data && Array.isArray(data.data)) return data.data;
  if (Array.isArray(result?.items)) return result.items;
  return [];
}

function compact(items) {
  return items.filter(Boolean);
}

function itemFrom(result) {
  const data = dataFrom(result);
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    if (data.data && typeof data.data === 'object' && !Array.isArray(data.data)) return data.data;
    return data;
  }
  return {};
}

function ideationAdministrator(profileResult) {
  const profile = itemFrom(profileResult);
  const role = trimmed(profile.role || profile.user_role || profile.account_role);
  return ['admin', 'tenant_admin', 'tenant_super_admin', 'super_admin'].includes(role);
}

function compactQuery(params) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    const text = trimmed(value);
    if (text !== '') query.append(key, text);
  }
  return query.toString();
}

function plural(count, singular, pluralText) {
  return count === 1 ? `1 ${singular}` : `${count} ${pluralText}`;
}

function statusDetails(status) {
  switch (trimmed(status).toLowerCase()) {
    case 'open':
      return { label: 'Open', className: 'govuk-tag--green' };
    case 'voting':
      return { label: 'Voting', className: 'govuk-tag--blue' };
    case 'evaluating':
      return { label: 'Evaluating', className: 'govuk-tag--purple' };
    case 'closed':
    case 'archived':
      return { label: 'Closed', className: 'govuk-tag--grey' };
    default:
      return { label: 'Draft', className: 'govuk-tag--grey' };
  }
}

function normalizeTags(value) {
  if (Array.isArray(value)) return value.map((item) => trimmed(item)).filter(Boolean);
  return [];
}

function limitText(value, maxLength = 160) {
  const text = trimmed(value);
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1).trim()}...`;
}

function normalizeChallenge(item) {
  const row = item && typeof item === 'object' ? item : {};
  const id = positiveInteger(row.id);
  const status = statusDetails(row.status);
  const ideasCount = Number(row.ideas_count ?? row.ideasCount ?? 0) || 0;
  return {
    ...row,
    id,
    title: trimmed(row.title) || 'Ideas',
    description: trimmed(row.description),
    statusLabel: status.label,
    statusClass: status.className,
    ideasCount,
    ideasCountText: ideasCount === 0 ? 'No ideas yet' : plural(ideasCount, 'idea', 'ideas'),
    tags: normalizeTags(row.tags),
    category: trimmed(row.category),
    submissionDeadline: trimmed(row.submission_deadline ?? row.submissionDeadline),
    votingDeadline: trimmed(row.voting_deadline ?? row.votingDeadline),
    maxIdeasPerUser: row.max_ideas_per_user ?? row.maxIdeasPerUser ?? null,
    viewsCount: Number(row.views_count ?? row.viewsCount ?? 0) || 0,
    favoritesCount: Number(row.favorites_count ?? row.favoritesCount ?? 0) || 0,
    prizeDescription: trimmed(row.prize_description ?? row.prizeDescription),
    // Laravel decides (phase, closing time, ideas per person) and refuses anything else.
    isOpenForIdeas: typeof row.accepting_submissions === 'boolean'
      ? row.accepting_submissions
      : ['open', 'voting'].includes(trimmed(row.status).toLowerCase()),
    isOpenForVotes: ['open', 'voting'].includes(trimmed(row.status).toLowerCase())
  };
}

/**
 * A closing date in words. The API stops taking ideas or votes at the moment it sends
 * ("2027-07-06T20:00:00+01:00", or UTC with no zone from an older one), so it is shown as the time it
 * will be in the community, as polls are. A day with no time of day stays a day.
 */
function deadlineLabel(value, req, res) {
  const locale = res.locals.locale || (res.locals.t && res.locals.t.locale) || 'en';
  const dayOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const label = dayOnly
    ? formatLocaleDate(`${value}T00:00:00Z`, locale, { month: 'long', timeZone: 'UTC' })
    : formatLocaleDate(parseApiInstant(value), locale, { month: 'long', hour: '2-digit', minute: '2-digit', timeZone: communityTimeZone(req, res) });
  return label || value;
}

/** Why the page has no form for a new idea; '' while it has one. */
function noNewIdeasText(challenge, t) {
  if (challenge.isOpenForIdeas) return '';
  const reason = challenge.submission_unavailable_reason;
  return t(`govuk_alpha_ideation.detail.no_new_ideas_${['deadline', 'limit'].includes(reason) ? reason : 'phase'}`, {
    limit: challenge.maxIdeasPerUser
  });
}

/**
 * The two closing times as form boxes: what was typed when the form comes back, or else the stored time.
 * The API sends that on the community's own clock, so its digits are the ones to show.
 */
function deadlineFields(challenge, savedForm, req, res) {
  const { t } = res.locals;
  return [['submission_deadline', challenge.submissionDeadline], ['voting_deadline', challenge.votingDeadline]]
    .map(([name, stored]) => {
      const typed = savedForm?.deadlines?.[name];
      return {
        name,
        legend: t(`govuk_alpha_ideation.detail.${name}`),
        hint: t('govuk_alpha_ideation.form.deadline_hint', { timezone: communityTimeZone(req, res) }),
        value: typed ? typed.parts : splitDateTime(stored),
        errorMessage: typed?.error ? t(`web_uk.date_input.${typed.error}`) : '',
        errorFields: typed?.errorFields
      };
    });
}

function normalizeChallengeForm(item) {
  const challenge = normalizeChallenge(item);
  const row = item && typeof item === 'object' ? item : {};
  return {
    ...challenge,
    description: trimmed(row.description),
    categoryId: positiveInteger(row.category_id ?? row.categoryId),
    prizeDescription: trimmed(row.prize_description ?? row.prizeDescription),
    coverImage: trimmed(row.cover_image ?? row.coverImage),
    tagsText: challenge.tags.join(', ')
  };
}

/** Why the number of ideas that was typed came back; '' when there is nothing wrong with it. */
function maxIdeasErrorText(savedForm, t) {
  return !savedForm || isIdeasLimit(savedForm.max_ideas_per_user) ? '' : t('govuk_alpha_ideation.form.max_ideas_invalid');
}

function challengeTransitions(status) {
  const transitions = {
    draft: ['open'],
    open: ['voting', 'evaluating', 'closed'],
    voting: ['evaluating', 'closed'],
    evaluating: ['closed'],
    closed: ['open', 'archived'],
    archived: ['closed']
  };
  return transitions[trimmed(status).toLowerCase()] || [];
}

function normalizeTag(item) {
  const row = item && typeof item === 'object' ? item : {};
  const name = trimmed(row.tag || row.name);
  const count = Number(row.count ?? row.challenge_count ?? row.challengeCount ?? 0) || 0;
  if (!name) return null;
  return {
    name,
    count,
    countText: plural(count, 'challenge', 'challenges')
  };
}

function normalizeCategory(item) {
  const row = item && typeof item === 'object' ? item : {};
  const id = positiveInteger(row.id);
  const name = trimmed(row.name || row.title);
  if (id === null || !name) return null;
  return { id, name };
}

function normalizeTemplate(item) {
  const row = item && typeof item === 'object' ? item : {};
  const id = positiveInteger(row.id);
  const title = trimmed(row.title || row.name);
  if (id === null || !title) return null;
  return {
    id,
    title,
    description: limitText(row.description, 120)
  };
}

function campaignStatusDetails(status) {
  switch (trimmed(status).toLowerCase()) {
    case 'active':
      return { label: 'Active', className: 'govuk-tag--green' };
    case 'completed':
      return { label: 'Completed', className: 'govuk-tag--blue' };
    case 'archived':
      return { label: 'Archived', className: 'govuk-tag--grey' };
    default:
      return { label: 'Draft', className: 'govuk-tag--grey' };
  }
}

function normalizeCampaign(item) {
  const row = item && typeof item === 'object' ? item : {};
  const id = positiveInteger(row.id);
  const statusValue = ['active', 'completed', 'archived'].includes(trimmed(row.status).toLowerCase())
    ? trimmed(row.status).toLowerCase()
    : 'draft';
  const status = campaignStatusDetails(statusValue);
  const challengeCount = Number(row.challenge_count ?? row.challengeCount ?? 0) || 0;
  const creator = row.creator && typeof row.creator === 'object' ? row.creator : {};
  return {
    ...row,
    id,
    title: trimmed(row.title) || 'Campaigns',
    description: limitText(row.description),
    status: statusValue,
    statusLabel: status.label,
    statusClass: status.className,
    challengeCount,
    challengeCountText: plural(challengeCount, 'challenge', 'challenges'),
    creatorName: trimmed(creator.name || row.creator_name || row.creatorName)
  };
}

function normalizeCampaignDetail(item) {
  const campaign = normalizeCampaign(item);
  const row = item && typeof item === 'object' ? item : {};
  return {
    ...campaign,
    description: trimmed(row.description),
    startDate: trimmed(row.start_date ?? row.startDate),
    endDate: trimmed(row.end_date ?? row.endDate),
    challenges: collectionFrom(row.challenges)
      .map(normalizeChallenge)
      .filter((challenge) => challenge.id !== null)
  };
}

function outcomeStatusDetails(status) {
  switch (trimmed(status).toLowerCase()) {
    case 'implemented':
      return { label: 'Implemented', className: 'govuk-tag--green' };
    case 'in_progress':
      return { label: 'In progress', className: 'govuk-tag--blue' };
    case 'abandoned':
      return { label: 'Abandoned', className: 'govuk-tag--red' };
    default:
      return { label: 'Not started', className: 'govuk-tag--grey' };
  }
}

function dashboardFrom(result) {
  const data = dataFrom(result);
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    if (data.data && typeof data.data === 'object' && !Array.isArray(data.data)) return data.data;
    return data;
  }
  return {};
}

function normalizeStats(stats, res) {
  const row = stats && typeof stats === 'object' ? stats : {};
  // Formatted here rather than in the template, matching aboutFigures (public-info.js):
  // these are backend totals with no ceiling, so a four-figure count would
  // otherwise render in US grouping for every language.
  const formatNumber = typeof res?.locals?.formatLocaleNumber === 'function'
    ? res.locals.formatLocaleNumber
    : (value) => String(value);
  const count = (value) => formatNumber(Number(value ?? 0) || 0, { maximumFractionDigits: 0 });
  return {
    total: count(row.total),
    implemented: count(row.implemented),
    inProgress: count(row.in_progress ?? row.inProgress),
    notStarted: count(row.not_started ?? row.notStarted),
    abandoned: count(row.abandoned)
  };
}

function normalizeOutcome(item) {
  const row = item && typeof item === 'object' ? item : {};
  const challengeId = positiveInteger(row.challenge_id ?? row.challengeId);
  const status = outcomeStatusDetails(row.status);
  return {
    ...row,
    challengeId,
    challengeTitle: trimmed(row.challenge_title ?? row.challengeTitle) || 'Challenges',
    ideaTitle: trimmed(row.idea_title ?? row.ideaTitle) || 'Not set',
    statusLabel: status.label,
    statusClass: status.className
  };
}

function normalizeOutcomeForm(item) {
  const row = item && typeof item === 'object' ? item : {};
  return {
    winningIdeaId: positiveInteger(row.winning_idea_id ?? row.winningIdeaId),
    status: trimmed(row.status) || 'not_started',
    impactDescription: trimmed(row.impact_description ?? row.impactDescription, 5000)
  };
}

function ideationStateMessage(status, t, aliases = {}) {
  const value = trimmed(status);
  if (!value || typeof t !== 'function') return '';
  return t(`govuk_alpha_ideation.states.${aliases[value] || value}`);
}

function outcomeEditStatusMessage(status, t) {
  return trimmed(status) === 'outcome-saved' ? ideationStateMessage(status, t) : '';
}

function outcomeEditErrorMessage(status, t) {
  return ['outcome-failed', 'outcome-save-failed'].includes(trimmed(status))
    ? ideationStateMessage(status, t, { 'outcome-save-failed': 'outcome-failed' })
    : '';
}

function normalizeIdea(item) {
  const row = item && typeof item === 'object' ? item : {};
  const id = positiveInteger(row.id);
  const votes = Number(row.vote_count ?? row.voteCount ?? row.votes_count ?? 0) || 0;
  const creator = row.creator && typeof row.creator === 'object' ? row.creator : {};
  return {
    ...row,
    id,
    title: trimmed(row.title) || 'Your idea',
    description: trimmed(row.description),
    imageUrl: resolveBackendMediaUrl(row.image_url),
    voteCount: votes,
    voteText: votes === 0 ? 'No votes' : plural(votes, 'vote', 'votes'),
    authorName: trimmed(creator.name || row.creator_name || row.creatorName)
  };
}

function normalizeDraft(item) {
  const row = item && typeof item === 'object' ? item : {};
  const id = positiveInteger(row.id);
  return {
    ...row,
    id,
    title: trimmed(row.title),
    description: trimmed(row.description),
    updatedAt: trimmed(row.updated_at ?? row.updatedAt),
    createdAt: trimmed(row.created_at ?? row.createdAt)
  };
}

function ideaStatusDetails(status) {
  switch (trimmed(status).toLowerCase()) {
    case 'shortlisted':
      return { label: 'Shortlisted', className: 'govuk-tag--yellow' };
    case 'winner':
      return { label: 'Winner', className: 'govuk-tag--green' };
    case 'withdrawn':
      return { label: 'Withdrawn', className: 'govuk-tag--grey' };
    default:
      return { label: 'Submitted', className: 'govuk-tag--blue' };
  }
}

function normalizeIdeaDetail(item, challenge, viewerId) {
  const idea = normalizeIdea(item);
  const row = item && typeof item === 'object' ? item : {};
  const status = ideaStatusDetails(row.status);
  const challengeStatus = trimmed(challenge?.status).toLowerCase();
  // The API names the author and says whether this viewer runs challenges. It has
  // never sent is_owner or is_admin, so neither ever saw their own buttons here.
  const isOwner = viewerId !== null && positiveInteger(row.user_id) === viewerId;
  const isAdmin = row.can_manage === true;
  const ideaStatus = trimmed(row.status || 'submitted').toLowerCase();
  const hasVoted = Boolean(row.has_voted || row.hasVoted);
  return {
    ...idea,
    challengeId: positiveInteger(row.challenge_id ?? row.challengeId),
    status: ideaStatus || 'submitted',
    statusLabel: status.label,
    statusClass: status.className,
    hasVoted,
    isOwner,
    isAdmin,
    canReport: viewerId !== null && !isOwner && !['withdrawn', 'draft'].includes(ideaStatus),
    // Laravel decides (own idea, phase, voting deadline) and refuses anything else.
    canVote: typeof row.can_vote === 'boolean'
      ? row.can_vote
      : hasVoted || (['open', 'voting'].includes(challengeStatus) && !isOwner && !['withdrawn', 'draft'].includes(ideaStatus)),
    canComment: row.can_comment !== false && row.canComment !== false && !['withdrawn', 'draft'].includes(ideaStatus),
    canConvert: Boolean(row.can_convert || row.canConvert || ((isAdmin || isOwner) && ['shortlisted', 'winner'].includes(ideaStatus)))
  };
}

function normalizeComment(item, viewerId) {
  const row = item && typeof item === 'object' ? item : {};
  const author = row.author && typeof row.author === 'object' ? row.author : {};
  return {
    id: positiveInteger(row.id),
    body: trimmed(row.body || row.comment || row.content),
    authorName: trimmed(author.name || row.author_name || row.authorName),
    isOwn: viewerId !== null && positiveInteger(row.user_id) === viewerId
  };
}

function normalizeMedia(item) {
  const row = item && typeof item === 'object' ? item : {};
  const type = trimmed(row.media_type ?? row.mediaType ?? row.type).toLowerCase();
  // The add-attachment form in this module already uses these translated keys;
  // the display labels used to hardcode their English values.
  const safeType = ['image', 'video', 'document', 'link'].includes(type) ? type : 'link';
  return {
    id: positiveInteger(row.id),
    url: trimmed(row.url),
    caption: trimmed(row.caption),
    type: safeType,
    typeLabel: translateForRequest(`govuk_alpha_ideation.media.type_${safeType}`)
  };
}

function statusMessage(status, t) {
  return ['idea-submitted', 'idea-voted', 'challenge-created', 'challenge-duplicated', 'favorited', 'unfavorited'].includes(trimmed(status)) ? ideationStateMessage(status, t) : '';
}

function indexStatusMessage(status, t) {
  return trimmed(status) === 'challenge-deleted' ? ideationStateMessage(status, t) : '';
}

function errorMessage(status, t) {
  if (trimmed(status) === 'idea-invalid') return t('ideation.states.idea-invalid');
  if (trimmed(status) === 'challenge-failed') return ideationStateMessage(status, t);
  return trimmed(status) === 'idea-failed' ? t('ideation.states.idea-failed') : '';
}

function ideaDetailStatusMessage(status, t) {
  const allowed = ['idea-voted', 'idea-status-updated', 'idea-deleted', 'comment-added', 'comment-deleted', 'media-added', 'converted'];
  return allowed.includes(trimmed(status)) ? ideationStateMessage(status, t) : '';
}

function ideaDetailErrorMessage(status, t) {
  const allowed = ['idea-failed', 'comment-invalid', 'comment-failed', 'media-invalid', 'media-failed', 'convert-failed'];
  return allowed.includes(trimmed(status)) ? ideationStateMessage(status, t) : '';
}

function draftStatusMessage(status, t) {
  return trimmed(status) === 'draft-saved' ? ideationStateMessage(status, t) : '';
}

function draftErrorMessage(status, t) {
  return ['draft-invalid', 'draft-failed'].includes(trimmed(status)) ? ideationStateMessage(status, t) : '';
}

function manageStatusMessage(status, t) {
  const allowed = ['challenge-updated', 'challenge-status-updated', 'campaign-linked', 'favorited', 'unfavorited'];
  return allowed.includes(trimmed(status)) ? ideationStateMessage(status, t) : '';
}

function manageErrorMessage(status, t) {
  const allowed = ['challenge-status-failed', 'challenge-failed', 'campaign-link-failed'];
  return allowed.includes(trimmed(status)) ? ideationStateMessage(status, t) : '';
}

// --- Failed-submission preservation (consumers) ---------------------------
// The POST handlers in ideation-actions.js stash a rejected submission in the
// session under one of these keys, tagged with a `formKey` discriminator. Each
// consumer reads once and deletes: it returns the stashed values only when the
// formKey matches this GET (so a create stash never seeds an edit form, and
// vice versa) and discards a non-matching stash so it cannot leak into a later
// page. Returns null when there is nothing to echo.
function consumeStash(req, sessionKey, formKey) {
  const stored = req.session && req.session[sessionKey];
  if (stored && req.session) delete req.session[sessionKey];
  return stored && stored.formKey === formKey ? stored.values : null;
}

function consumeChallengeForm(req, formKey) {
  return consumeStash(req, 'ideationChallengeForm', formKey);
}

function consumeIdeaForm(req, challengeId) {
  return consumeStash(req, 'ideationIdeaForm', String(challengeId));
}

function consumeCampaignForm(req, formKey) {
  return consumeStash(req, 'ideationCampaignForm', formKey);
}

function consumeIdeaCommentForm(req, challengeId, ideaId) {
  return consumeStash(req, 'ideationIdeaCommentForm', `${challengeId}:${ideaId}`);
}

const CAMPAIGN_STATUS_VALUES = ['draft', 'active', 'completed', 'archived'];

// The index filter radios offer exactly these values (ideation/index.njk).
// Laravel's member-visible statuses (IdeationChallengeService::MEMBER_VISIBLE_STATUSES).
const IDEATION_FILTER_STATUSES = ['open', 'voting', 'evaluating', 'closed'];

router.get('/', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  // Only real challenge filters may reach Laravel's status WHERE clause; any
  // other value (e.g. the challenge-deleted confirmation) is a page message.
  const rawStatus = trimmed(req.query.status);
  // "favorites" is React's favourites tab: a filter of its own, not a status.
  const favourites = rawStatus === 'favorites';
  const status = IDEATION_FILTER_STATUSES.includes(rawStatus) ? rawStatus : '';
  const query = trimmed(req.query.q);
  const category = trimmed(req.query.category, 100);
  const tag = trimmed(req.query.tag, 100);
  const [categoriesResult, tagsResult] = await Promise.all([
    callIdeationApi(token, 'GET', '/ideation-categories').catch(() => ({ data: [] })),
    callIdeationApi(token, 'GET', '/ideation-tags/popular').catch(() => ({ data: [] }))
  ]);
  const categories = collectionFrom(categoriesResult)
    .map((row) => ({ slug: trimmed(row && row.slug, 100), name: trimmed(row && (row.name || row.title)) }))
    .filter((row) => row.slug && row.name);
  const tags = collectionFrom(tagsResult)
    .map((row) => trimmed(row && row.tag, 100))
    .filter(Boolean)
    .slice(0, 15);
  // Laravel reads per_page (default 20) and pages by cursor; `limit` was ignored,
  // so challenges past the first 20 never appeared (29 Oct deep audit M1).
  // category (slug), favorites and tags are what React sends; Laravel applies them
  // since 29 Oct 2026 (before that every filter, search included, was ignored).
  const queryString = compactQuery({
    per_page: 30,
    status,
    favorites: favourites ? 1 : '',
    category,
    tags: tag,
    search: query,
    cursor: trimmed(req.query.cursor)
  });
  const result = await callIdeationApi(token, 'GET', `/ideation-challenges?${queryString}`);
  const challenges = collectionFrom(result)
    .map(normalizeChallenge)
    .filter((challenge) => challenge.id !== null);

  return res.render('ideation/index', {
    title: res.locals.t('govuk_alpha.ideation.title'),
    activeNav: 'explore',
    challenges,
    activeStatus: favourites ? 'favorites' : status,
    activeQuery: query,
    activeCategory: category,
    activeTag: tag,
    categories,
    tags,
    nextPageHref: result && result.meta && result.meta.has_more && result.meta.cursor
      ? `/ideation?${compactQuery({ status: favourites ? 'favorites' : status, q: query, category, tag, cursor: result.meta.cursor })}`
      : '',
    successMessage: (status || favourites) ? '' : indexStatusMessage(rawStatus, res.locals.t)
  });
}, { redirectOn401: loginRedirect() }));

router.get('/new', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const isAdmin = ideationAdministrator(await getRequestProfile(req, token));
  if (!isAdmin) {
    return res.status(403).render('errors/403', { title: (res.locals.t ? res.locals.t('govuk_alpha.error_pages.403_title') : 'Forbidden') });
  }

  const categoriesResult = await callIdeationApi(token, 'GET', '/ideation-categories');
  const templatesResult = await callIdeationApi(token, 'GET', '/ideation-templates');
  const categories = compact(collectionFrom(categoriesResult).map(normalizeCategory));
  const templates = compact(collectionFrom(templatesResult).map(normalizeTemplate));
  const status = trimmed(req.query.status);

  // Echo a rejected create submission back into the form instead of blanks.
  const savedForm = consumeChallengeForm(req, 'create');
  const challenge = savedForm
    ? {
      title: savedForm.title,
      description: savedForm.description,
      categoryId: positiveInteger(savedForm.category_id),
      category: savedForm.category,
      prizeDescription: savedForm.prize_description,
      maxIdeasPerUser: savedForm.max_ideas_per_user,
      coverImage: savedForm.cover_image,
      tagsText: savedForm.tags,
      status: savedForm.challenge_status || 'draft'
    }
    : {
      status: 'draft',
      tagsText: ''
    };

  const deadlines = deadlineFields(challenge, savedForm, req, res);
  const maxIdeasError = maxIdeasErrorText(savedForm, res.locals.t);
  return res.render('ideation/challenge-form', {
    title: (res.locals.t ? res.locals.t('govuk_alpha_ideation.form.submit_create') : 'Create challenge'),
    activeNav: 'explore',
    mode: 'create',
    statusOptions: ['draft', 'open', 'voting', 'evaluating', 'closed', 'archived'],
    challenge,
    deadlines,
    maxIdeasError,
    categories,
    templates,
    status,
    // layouts/base.njk cannot see a validation failure signalled ONLY by a `-invalid`
    // status string, so the "Error:" page-title prefix is passed from the route. A
    // template-level {% set %} would run after the parent rendered <head>.
    pageHasErrors: isValidationFailureStatus(status) || Boolean(maxIdeasError) || deadlines.some((deadline) => deadline.errorMessage),
    errorMessage: status === 'challenge-failed' ? ideationStateMessage(status, res.locals.t) : ''
  });
}, { redirectOn401: loginRedirect() }));

router.get('/campaigns', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const [result, profileResult] = await Promise.all([
    callIdeationApi(token, 'GET', '/ideation-campaigns?per_page=50'),
    getRequestProfile(req, token)
  ]);
  const campaigns = collectionFrom(result)
    .map(normalizeCampaign)
    .filter((campaign) => campaign.id !== null);
  const status = trimmed(req.query.status);

  // Echo a rejected campaign create submission back into the create form.
  const campaignFormValues = consumeCampaignForm(req, 'create');
  const campaignForm = {
    title: campaignFormValues ? campaignFormValues.title : '',
    description: campaignFormValues ? campaignFormValues.description : '',
    coverImage: campaignFormValues ? campaignFormValues.cover_image : '',
    startDate: campaignFormValues ? campaignFormValues.start_date : '',
    endDate: campaignFormValues ? campaignFormValues.end_date : '',
    status: campaignFormValues && CAMPAIGN_STATUS_VALUES.includes(campaignFormValues.campaign_status)
      ? campaignFormValues.campaign_status
      : 'draft'
  };

  return res.render('ideation/campaigns', {
    title: (res.locals.t ? res.locals.t('govuk_alpha_ideation.campaigns.title') : 'Campaigns'),
    activeNav: 'explore',
    campaigns,
    campaignForm,
    ideationIsAdmin: ideationAdministrator(profileResult),
    status,
    // layouts/base.njk cannot see a validation failure signalled ONLY by a `-invalid`
    // status string, so the "Error:" page-title prefix is passed from the route. A
    // template-level {% set %} would run after the parent rendered <head>.
    pageHasErrors: isValidationFailureStatus(status)
  });
}, { redirectOn401: loginRedirect() }));

router.get('/campaigns/:id(\\d+)', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const id = positiveInteger(req.params.id);
  const [result, profileResult] = await Promise.all([
    callIdeationApi(token, 'GET', `/ideation-campaigns/${encodeURIComponent(id)}`),
    getRequestProfile(req, token)
  ]);
  const campaign = normalizeCampaignDetail({ id, ...itemFrom(result) });
  const status = trimmed(req.query.status);

  // Echo a rejected edit submission back into the edit form. The edit form has
  // no cover_image field, so cover_image is deliberately not overridden here.
  const savedForm = consumeCampaignForm(req, `edit:${id}`);
  if (savedForm) {
    const statusValue = CAMPAIGN_STATUS_VALUES.includes(savedForm.campaign_status)
      ? savedForm.campaign_status
      : campaign.status;
    const statusDisplay = campaignStatusDetails(statusValue);
    campaign.title = savedForm.title;
    campaign.description = savedForm.description;
    campaign.startDate = savedForm.start_date;
    campaign.endDate = savedForm.end_date;
    campaign.status = statusValue;
    campaign.statusLabel = statusDisplay.label;
    campaign.statusClass = statusDisplay.className;
  }

  return res.render('ideation/campaign-detail', {
    title: campaign.title,
    activeNav: 'explore',
    campaign,
    status,
    // layouts/base.njk cannot see a validation failure signalled ONLY by a `-invalid`
    // status string, so the "Error:" page-title prefix is passed from the route. A
    // template-level {% set %} would run after the parent rendered <head>.
    pageHasErrors: isValidationFailureStatus(status),
    ideationIsAdmin: ideationAdministrator(profileResult)
  });
}, { redirectOn401: loginRedirect(), notFoundTitle: 'Ideation campaign not found' }));

router.get('/outcomes', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const [result, profileResult] = await Promise.all([
    callIdeationApi(token, 'GET', '/ideation-outcomes/dashboard'),
    getRequestProfile(req, token)
  ]);
  const dashboard = dashboardFrom(result);
  const outcomes = collectionFrom(dashboard.outcomes)
    .map(normalizeOutcome)
    .filter((outcome) => outcome.challengeId !== null);

  return res.render('ideation/outcomes', {
    title: (res.locals.t ? res.locals.t('govuk_alpha_ideation.outcomes.title') : 'Outcomes'),
    activeNav: 'explore',
    stats: normalizeStats(dashboard.stats, res),
    outcomes,
    ideationIsAdmin: ideationAdministrator(profileResult)
  });
}, { redirectOn401: loginRedirect() }));

router.get('/tags', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const selectedTag = trimmed(req.query.tag, 100);
  const tagsResult = await callIdeationApi(token, 'GET', '/ideation-tags/popular');
  const tags = compact(collectionFrom(tagsResult).map(normalizeTag));
  let matches = [];

  if (selectedTag) {
    const selected = selectedTag.toLowerCase();
    const challengesResult = await callIdeationApi(token, 'GET', '/ideation-challenges?per_page=100');
    matches = collectionFrom(challengesResult)
      .map(normalizeChallenge)
      .filter((challenge) => challenge.id !== null)
      .filter((challenge) => challenge.tags.some((tag) => tag.toLowerCase() === selected))
      .map((challenge) => ({
        ...challenge,
        description: limitText(challenge.description)
      }));
  }

  return res.render('ideation/tags', {
    title: (res.locals.t ? res.locals.t('govuk_alpha_ideation.tags.title') : 'Browse by tag'),
    activeNav: 'explore',
    tags,
    selectedTag,
    matches
  });
}, { redirectOn401: loginRedirect() }));

router.get('/:id(\\d+)/manage', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const id = positiveInteger(req.params.id);
  const challengeResult = await callIdeationApi(token, 'GET', `/ideation-challenges/${encodeURIComponent(id)}`);
  const campaignsResult = await callIdeationApi(token, 'GET', '/ideation-campaigns?per_page=100');
  const challenge = normalizeChallenge({ id, ...itemFrom(challengeResult) });
  const campaigns = collectionFrom(campaignsResult)
    .map(normalizeCampaign)
    .filter((campaign) => campaign.id !== null);
  const status = trimmed(req.query.status);

  return res.render('ideation/manage', {
    title: (res.locals.t ? res.locals.t('govuk_alpha_ideation.manage.heading') : 'Manage challenge'),
    activeNav: 'explore',
    challenge,
    campaigns,
    transitions: challengeTransitions(challenge.status),
    isFavorited: Boolean(challenge.is_favorited || challenge.isFavorited || challenge.has_favorited || challenge.hasFavorited),
    status,
    successMessage: manageStatusMessage(status, res.locals.t),
    errorMessage: manageErrorMessage(status, res.locals.t)
  });
}, { redirectOn401: loginRedirect(), notFoundTitle: 'Ideation challenge not found' }));

router.get('/:id(\\d+)/outcome', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const id = positiveInteger(req.params.id);
  const challengeResult = await callIdeationApi(token, 'GET', `/ideation-challenges/${encodeURIComponent(id)}`);
  const ideasResult = await callIdeationApi(token, 'GET', `/ideation-challenges/${encodeURIComponent(id)}/ideas?per_page=100&sort=votes`);
  const outcomeResult = await callIdeationApi(token, 'GET', `/ideation-challenges/${encodeURIComponent(id)}/outcome`);
  const challenge = normalizeChallenge({ id, ...itemFrom(challengeResult) });
  const ideas = collectionFrom(ideasResult)
    .map(normalizeIdea)
    .filter((idea) => idea.id !== null);
  const outcome = normalizeOutcomeForm(itemFrom(outcomeResult));
  const status = trimmed(req.query.status);

  return res.render('ideation/outcome-form', {
    title: (res.locals.t ? res.locals.t('govuk_alpha_ideation.outcomes.edit_title') : 'Record challenge outcome'),
    activeNav: 'explore',
    challenge,
    ideas,
    outcome,
    status,
    successMessage: outcomeEditStatusMessage(status, res.locals.t),
    errorMessage: outcomeEditErrorMessage(status, res.locals.t)
  });
}, { redirectOn401: loginRedirect(), notFoundTitle: 'Ideation challenge not found' }));

router.get('/:id(\\d+)/drafts', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const id = positiveInteger(req.params.id);
  const challengeResult = await callIdeationApi(token, 'GET', `/ideation-challenges/${encodeURIComponent(id)}`);
  const draftsResult = await callIdeationApi(token, 'GET', `/ideation-challenges/${encodeURIComponent(id)}/ideas/drafts`);
  const challenge = normalizeChallenge({ id, ...itemFrom(challengeResult) });
  const drafts = collectionFrom(draftsResult)
    .map(normalizeDraft)
    .filter((draft) => draft.id !== null);
  const status = trimmed(req.query.status);

  return res.render('ideation/drafts', {
    title: (res.locals.t ? res.locals.t('govuk_alpha_ideation.drafts.title') : 'Your draft ideas'),
    activeNav: 'explore',
    challenge,
    drafts,
    status,
    // layouts/base.njk cannot see a validation failure signalled ONLY by a `-invalid`
    // status string, so the "Error:" page-title prefix is passed from the route. A
    // template-level {% set %} would run after the parent rendered <head>.
    pageHasErrors: isValidationFailureStatus(status),
    successMessage: draftStatusMessage(status, res.locals.t),
    errorMessage: draftErrorMessage(status, res.locals.t)
  });
}, { redirectOn401: loginRedirect(), notFoundTitle: 'Ideation challenge not found' }));

router.get('/:id(\\d+)/ideas/:ideaId(\\d+)', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const id = positiveInteger(req.params.id);
  const ideaId = positiveInteger(req.params.ideaId);
  const ideaResult = await callIdeationApi(token, 'GET', `/ideation-ideas/${encodeURIComponent(ideaId)}`);
  const ideaData = itemFrom(ideaResult);
  if (positiveInteger(ideaData.challenge_id ?? ideaData.challengeId) !== id) {
    return res.status(404).render('errors/404', { title: 'Ideation idea not found' });
  }

  const challengeResult = await callIdeationApi(token, 'GET', `/ideation-challenges/${encodeURIComponent(id)}`);
  const commentsResult = await callIdeationApi(token, 'GET', `/ideation-ideas/${encodeURIComponent(ideaId)}/comments?per_page=30`);
  const mediaResult = await callIdeationApi(token, 'GET', `/ideation-ideas/${encodeURIComponent(ideaId)}/media`);
  const challenge = normalizeChallenge({ id, ...itemFrom(challengeResult) });
  const viewer = itemFrom(await getRequestProfile(req, token).catch(() => null));
  const viewerId = positiveInteger(viewer.id);
  const idea = normalizeIdeaDetail({ id: ideaId, ...ideaData }, challenge, viewerId);
  // An idea becomes a group once: after that, the page leads to the group.
  const teams = idea.canConvert
    ? collectionFrom(await callIdeationApi(token, 'GET', `/ideation-challenges/${encodeURIComponent(id)}/team-links`).catch(() => null))
    : [];
  const team = teams.find((link) => positiveInteger(link?.idea_id) === Number(ideaId) && positiveInteger(link?.group_id) !== null);
  idea.team = team ? { id: positiveInteger(team.group_id), name: trimmed(team.group_name) } : null;
  const comments = collectionFrom(commentsResult)
    .map((comment) => normalizeComment(comment, viewerId))
    .filter((comment) => comment.id !== null && comment.body);
  const media = collectionFrom(mediaResult)
    .map(normalizeMedia)
    .filter((item) => item.id !== null && item.url);
  const status = trimmed(req.query.status);

  return res.render('ideation/idea-detail', {
    ...await detailTranslationLocals(req, res, token, idea, ideaTranslation),
    title: idea.title,
    activeNav: 'explore',
    challenge,
    idea,
    comments,
    media,
    ideaCommentForm: consumeIdeaCommentForm(req, id, ideaId),
    status,
    // layouts/base.njk cannot see a validation failure signalled ONLY by a `-invalid`
    // status string, so the "Error:" page-title prefix is passed from the route. A
    // template-level {% set %} would run after the parent rendered <head>.
    pageHasErrors: isValidationFailureStatus(status),
    successMessage: ideaDetailStatusMessage(status, res.locals.t),
    errorMessage: ideaDetailErrorMessage(status, res.locals.t)
  });
}, { redirectOn401: loginRedirect(), notFoundTitle: 'Ideation idea not found' }));

// Report an idea, or a comment on one, to the community's coordinators. The shared
// journey lives in src/lib/member-concern-report.js; the API refuses a member's own
// words and anything they cannot see.
for (const { path, heading, anchor } of [
  { path: '', heading: 'idea_heading', anchor: '' },
  { path: '/comments/:commentId(\\d+)', heading: 'comment_heading', anchor: '#comments' }
]) {
  const answer = (handle) => asyncRoute(async (req, res) => {
    const token = tokenFrom(req);
    if (!token) return redirectTo(res, loginRedirect());
    const ideaHref = `/ideation/${Number(req.params.id)}/ideas/${Number(req.params.ideaId)}`;
    const subject = {
      formAction: `${ideaHref}${req.params.commentId ? `/comments/${Number(req.params.commentId)}` : ''}/report`,
      backHref: `${ideaHref}${anchor}`,
      backText: res.locals.t(`${CONCERN_REPORT_KEY}.back_to_idea`),
      doneHref: `${ideaHref}${anchor}`
    };
    return handle(req, res, token, subject, res.locals.t(`${CONCERN_REPORT_KEY}.${heading}`));
  }, { redirectOn401: loginRedirect() });

  router.get(`/:id(\\d+)/ideas/:ideaId(\\d+)${path}/report`, answer(
    (req, res, token, subject, title) => renderConcernReportForm(req, res, subject, title)
  ));
  router.post(`/:id(\\d+)/ideas/:ideaId(\\d+)${path}/report`, answer(
    (req, res, token, subject, title) => submitConcernReport(req, res, {
      token,
      send: (bearer, payload) => (req.params.commentId
        ? callIdeationApi(bearer, 'POST', `/ideation-comments/${encodeURIComponent(req.params.commentId)}/report`, payload)
        : callIdeationApi(bearer, 'POST', `/ideation-ideas/${encodeURIComponent(req.params.ideaId)}/report`, payload)),
      subject,
      headingFor: () => title,
      loginPath: loginRedirect()
    })
  ));
}

router.get('/:id(\\d+)/edit', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const id = positiveInteger(req.params.id);
  const challengeResult = await callIdeationApi(token, 'GET', `/ideation-challenges/${encodeURIComponent(id)}`);
  const categoriesResult = await callIdeationApi(token, 'GET', '/ideation-categories');
  const challenge = normalizeChallengeForm({ id, ...itemFrom(challengeResult) });
  const categories = compact(collectionFrom(categoriesResult).map(normalizeCategory));
  const status = trimmed(req.query.status);

  const storedStatus = trimmed(challenge.status).toLowerCase();

  // Echo a rejected edit submission back rather than reverting to saved values.
  const savedForm = consumeChallengeForm(req, `edit:${id}`);
  if (savedForm) {
    challenge.title = savedForm.title;
    challenge.description = savedForm.description;
    challenge.categoryId = positiveInteger(savedForm.category_id);
    challenge.category = savedForm.category;
    challenge.prizeDescription = savedForm.prize_description;
    challenge.maxIdeasPerUser = savedForm.max_ideas_per_user;
    challenge.coverImage = savedForm.cover_image;
    challenge.tagsText = savedForm.tags;
    challenge.status = savedForm.challenge_status || challenge.status;
  }

  const deadlines = deadlineFields(challenge, savedForm, req, res);
  const maxIdeasError = maxIdeasErrorText(savedForm, res.locals.t);
  return res.render('ideation/challenge-form', {
    title: (res.locals.t ? res.locals.t('govuk_alpha_ideation.form.edit_title') : 'Edit challenge'),
    activeNav: 'explore',
    mode: 'edit',
    storedStatus,
    statusOptions: [storedStatus, ...challengeTransitions(storedStatus)],
    challenge,
    deadlines,
    maxIdeasError,
    categories,
    templates: [],
    status,
    // layouts/base.njk cannot see a validation failure signalled ONLY by a `-invalid`
    // status string, so the "Error:" page-title prefix is passed from the route. A
    // template-level {% set %} would run after the parent rendered <head>.
    pageHasErrors: isValidationFailureStatus(status) || Boolean(maxIdeasError) || deadlines.some((deadline) => deadline.errorMessage),
    errorMessage: status === 'challenge-failed' ? ideationStateMessage(status, res.locals.t) : ''
  });
}, { redirectOn401: loginRedirect(), notFoundTitle: 'Ideation challenge not found' }));

router.get('/:id(\\d+)', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());

  const id = positiveInteger(req.params.id);
  const challengeResult = await callIdeationApi(token, 'GET', `/ideation-challenges/${encodeURIComponent(id)}`);
  const ideasResult = await callIdeationApi(token, 'GET', `/ideation-challenges/${encodeURIComponent(id)}/ideas?per_page=30&sort=votes`);
  const challengeData = itemFrom(challengeResult);
  const challenge = normalizeChallenge({ id, ...challengeData });
  // React IdeationDetailPage offers favourite, drafts and (for admins) management
  // from the challenge itself; the pages existed here but nothing linked to them.
  const isAdmin = ideationAdministrator(await getRequestProfile(req, token).catch(() => null));
  const ideas = collectionFrom(ideasResult)
    .map(normalizeIdea)
    .filter((idea) => idea.id !== null)
    .map((idea) => ({ ...idea, canVote: typeof idea.can_vote === 'boolean' ? idea.can_vote : challenge.isOpenForVotes }));
  const status = trimmed(req.query.status);
  const noNewIdeas = noNewIdeasText(challenge, res.locals.t);

  // Echo a rejected idea submission back into the "submit an idea" form.
  const ideaFormValues = consumeIdeaForm(req, id);
  const ideaForm = {
    title: ideaFormValues ? ideaFormValues.idea_title : '',
    content: ideaFormValues ? ideaFormValues.idea_content : ''
  };

  return res.render('ideation/detail', {
    ...await detailTranslationLocals(req, res, token, challenge, detailTranslation),
    title: challenge.title,
    activeNav: 'explore',
    challenge,
    submissionDeadlineLabel: deadlineLabel(challenge.submissionDeadline, req, res),
    votingDeadlineLabel: deadlineLabel(challenge.votingDeadline, req, res),
    ideas,
    ideaForm,
    // An idea that came too late is given back once, so that nothing is lost.
    showIdeaForm: challenge.isOpenForIdeas || Boolean(ideaFormValues),
    noNewIdeas,
    status,
    isAdmin,
    isFavorited: Boolean(challengeData.is_favorited || challengeData.isFavorited || challengeData.has_favorited || challengeData.hasFavorited),
    // layouts/base.njk cannot see a validation failure signalled ONLY by a `-invalid`
    // status string, so the "Error:" page-title prefix is passed from the route. A
    // template-level {% set %} would run after the parent rendered <head>.
    pageHasErrors: isValidationFailureStatus(status),
    successMessage: statusMessage(status, res.locals.t),
    errorMessage: (ideaFormValues && noNewIdeas) || errorMessage(status, res.locals.t)
  });
}, { redirectOn401: loginRedirect(), notFoundTitle: 'Ideation challenge not found' }));

module.exports = router;
