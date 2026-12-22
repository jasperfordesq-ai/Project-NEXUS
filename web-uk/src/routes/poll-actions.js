// Copyright (c) 2024-2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

const { rememberApiRefusal, rememberClientRefusal, consumeApiRefusal } = require('../lib/api-refusal');
const { rememberFormReplay, consumeFormReplay } = require('../lib/form-replay');
const express = require('express');
const {
  getPolls,
  getPoll,
  getPollCategories,
  getPollRankedResults,
  getPollExport,
  getFeedItemV2,
  getComments,
  createPoll,
  updatePoll,
  closePoll,
  deletePoll,
  votePoll,
  rankPoll,
  createComment,
  toggleFeedLike,
  reportFeedItem,
  ApiError
} = require('../lib/api');
const { asyncRoute } = require('../lib/routeHelpers');
const { readDate, splitDate, dateParts } = require('../lib/date-input');
const {
  communityTimeZone,
  dateInZone,
  defaultClosingDate,
  normalizePoll,
  ownOrderFrom,
  pollContext,
  rankedResultFrom,
  todayIn
} = require('../lib/poll-view');
const { absoluteUrl } = require('../lib/absolute-url');

const router = express.Router();
const POLLS_PATH = '/polls';
const LOGIN_AUTH_REQUIRED_PATH = '/login?status=auth-required';

function redirectTo(res, pathname) {
  const urlFor = typeof res.locals.urlFor === 'function' ? res.locals.urlFor : (value) => value;
  return res.redirect(urlFor(pathname));
}

function tokenFrom(req) {
  return (req.signedCookies && req.signedCookies.token) || '';
}

function trimmed(value, limit = null) {
  const text = String(value || '').trim();
  return limit === null ? text : text.slice(0, limit);
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function valuesFrom(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') return Object.values(value);
  if (value === undefined || value === null) return [];
  return [value];
}

function booleanFrom(value) {
  return ['1', 'true', 'yes', 'on'].includes(String(value || '').toLowerCase());
}

function isAuthError(error) {
  return error instanceof ApiError && error.status === 401;
}

function redirectAuthIfNeeded(error, res) {
  if (isAuthError(error)) {
    redirectTo(res, LOGIN_AUTH_REQUIRED_PATH);
    return true;
  }
  return false;
}

function dataFrom(result) {
  return result && typeof result === 'object' && result.data !== undefined
    ? result.data
    : result;
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function asList(value) {
  return Array.isArray(value) ? value : [];
}

function normalizeComment(comment, t) {
  const item = asObject(comment);
  const user = asObject(item.user || item.author);
  return {
    id: positiveInteger(item.id),
    content: trimmed(item.content || item.body),
    createdAt: trimmed(item.created_at || item.createdAt),
    user: {
      id: positiveInteger(user.id || item.user_id),
      // First name only: members are never shown a surname.
      name: trimmed(user.name || item.user_name || user.first_name) || t('members.unknown_member')
    },
    replies: asList(item.replies || item.children).map((reply) => normalizeComment(reply, t))
  };
}

function commentCount(comments) {
  return comments.reduce((count, comment) => count + 1 + commentCount(comment.replies || []), 0);
}

function categoriesFrom(result) {
  return asList(dataFrom(result))
    .map((category) => trimmed(category))
    .filter(Boolean);
}

function rankedPageData(result, context) {
  const payload = asObject(dataFrom(result));
  const poll = normalizePoll(payload.poll, context);
  const ownOrder = ownOrderFrom(payload.my_rankings || payload.myRankings, poll.options);
  const rankedResults = rankedResultFrom(
    payload.ranked_results || payload.rankedResults,
    context.t('govuk_alpha_gamification.common.unknown_member')
  );
  return {
    poll: { ...poll, totalVotes: Math.max(poll.totalVotes, rankedResults.totalVoters) },
    resultsVisible: Boolean(payload.results_visible ?? payload.resultsVisible),
    rankedResults,
    ownOrder: ownOrder.length ? ownOrder : poll.ownOrder
  };
}

function requirePollAuth(req, res) {
  const token = tokenFrom(req);
  if (!token) {
    redirectTo(res, LOGIN_AUTH_REQUIRED_PATH);
    return '';
  }
  return token;
}

const POLL_REFUSAL = 'poll-action';

/** Show the server's own reason, once, in place of a page's general failure message. */
function withRefusal(req, banner) {
  if (!banner || banner.type !== 'error') return banner;
  const refusal = consumeApiRefusal(req, POLL_REFUSAL);
  return refusal ? { ...banner, message: refusal } : banner;
}

function pollStatusBanner(status, t) {
  const banners = {
    voted: { type: 'success', message: t('polls.states.voted') },
    'vote-failed': { type: 'error', message: t('polls.states.vote-failed') },
    'poll-created': { type: 'success', message: t('polish_discovery.polls_create_success') },
    'poll-create-failed': { type: 'error', message: t('polish_discovery.polls_create_failed') },
    'poll-expires-past': { type: 'error', message: t('govuk_alpha_gamification.poll_create.expires_past_error') },
    'poll-expires-invalid': { type: 'error', message: t('web_uk.date_input.date_invalid') },
    'poll-deleted': { type: 'success', message: t('polls.states.deleted') },
    'poll-delete-failed': { type: 'error', message: t('polls.states.delete-failed') },
    ranked: { type: 'success', message: t('govuk_alpha_gamification.ranked.states.ranked') },
    'rank-failed': { type: 'error', message: t('govuk_alpha_gamification.ranked.states.rank-failed') },
    'poll-liked': { type: 'success', message: t('govuk_alpha_gamification.poll_detail.states.poll-liked') },
    'poll-unliked': { type: 'success', message: t('govuk_alpha_gamification.poll_detail.states.poll-unliked') },
    'poll-like-failed': { type: 'error', message: t('govuk_alpha_gamification.poll_detail.states.poll-like-failed') },
    'poll-comment-created': { type: 'success', message: t('govuk_alpha_gamification.poll_detail.states.poll-comment-created') },
    'poll-comment-empty': { type: 'error', message: t('govuk_alpha_gamification.poll_detail.states.poll-comment-empty') },
    'poll-comment-too-long': { type: 'error', message: t('govuk_alpha_gamification.poll_detail.states.poll-comment-too-long') },
    'poll-comment-failed': { type: 'error', message: t('govuk_alpha_gamification.poll_detail.states.poll-comment-failed') },
    'poll-updated': { type: 'success', message: t('govuk_alpha_gamification.poll_page.updated') },
    'poll-closed': { type: 'success', message: t('govuk_alpha_gamification.poll_page.close_done') },
    'poll-close-failed': { type: 'error', message: t('govuk_alpha_gamification.poll_page.close_failed') },
    'poll-not-changeable': { type: 'error', message: t('govuk_alpha_gamification.poll_page.not_changeable') },
    'content-reported': { type: 'success', message: t('states.content-reported') },
    'poll-report-empty': { type: 'error', message: t('govuk_alpha_gamification.poll_page.report_reason_required') },
    'poll-report-failed': { type: 'error', message: t('states.moderation-failed') }
  };
  return banners[trimmed(status)] || null;
}

function pollRedirect(status, id = null) {
  const suffix = id === null ? '' : `#poll-${id}`;
  return `${POLLS_PATH}?status=${encodeURIComponent(status)}${suffix}`;
}

function pollCreateStatusBanner(status, t) {
  const banners = {
    'poll-created': { type: 'success', message: t('govuk_alpha_gamification.poll_create.states.poll-created') },
    'poll-create-failed': { type: 'error', message: t('govuk_alpha_gamification.poll_create.states.poll-create-failed') },
    'poll-expires-past': { type: 'error', message: t('govuk_alpha_gamification.poll_create.expires_past_error') },
    'poll-expires-invalid': { type: 'error', message: t('web_uk.date_input.date_invalid') }
  };
  return banners[trimmed(status)] || null;
}

function pollManageStatusBanner(status, t) {
  const banners = {
    'poll-deleted': { type: 'success', message: t('govuk_alpha_gamification.poll_manage.states.poll-deleted') },
    'poll-delete-failed': { type: 'error', message: t('govuk_alpha_gamification.poll_manage.states.poll-delete-failed') }
  };
  return banners[trimmed(status)] || null;
}

function pollDetailRedirect(id, status, fragment) {
  const suffix = fragment ? `#${fragment}` : '';
  return `${POLLS_PATH}/${encodeURIComponent(id)}?status=${encodeURIComponent(status)}${suffix}`;
}

function rankRedirect(id, status) {
  return `${POLLS_PATH}/${encodeURIComponent(id)}/rank?status=${encodeURIComponent(status)}`;
}

function createPollRedirect(status, parity = false) {
  return parity
    ? `${POLLS_PATH}/parity/create?status=${encodeURIComponent(status)}`
    : pollRedirect(status);
}

function pollOptionsFrom(body) {
  return valuesFrom(body.options !== undefined ? body.options : body['options[]'])
    .map((option) => trimmed(option))
    .filter(Boolean)
    .slice(0, 20);
}

function pollPayloadFrom(body, { parity = false } = {}) {
  // Nothing is shortened here: a question or option that is too long is refused by the
  // server with a sentence saying so, rather than silently posted with its end missing.
  const payload = {
    question: trimmed(body.question),
    poll_type: trimmed(body.poll_type).toLowerCase() === 'ranked' ? 'ranked' : 'standard',
    options: pollOptionsFrom(body)
  };

  const description = trimmed(body.description);
  const expiresAt = trimmed(readDate(body, 'expires_at').value || '');
  const category = trimmed(body.category);
  if (description) payload.description = description;
  if (expiresAt) payload.expires_at = expiresAt;
  if (parity && category) payload.category = category;
  if (!parity || booleanFrom(body.is_anonymous)) payload.is_anonymous = booleanFrom(body.is_anonymous);

  return payload;
}

function hasDuplicateOptions(options) {
  const seen = options.map((option) => trimmed(option).toLocaleLowerCase()).filter(Boolean);
  return new Set(seen).size !== seen.length;
}

function isValidPollPayload(payload) {
  return payload.question !== '' && payload.options.length >= 2 && !hasDuplicateOptions(payload.options);
}

// The full positional list of raw option values the member typed, without the
// trim/filter/slice that pollOptionsFrom applies — a filtered list would collapse the
// positions and lose an option the member typed into (e.g.) box 4 while box 1 was empty.
function rawPollOptions(body) {
  return valuesFrom(body.options !== undefined ? body.options : body['options[]'])
    .map((option) => String(option || ''));
}

// Preserve a failed create-poll submission so the re-render keeps the member's question
// and every option (plus the other typed fields) instead of discarding them. Scoped by
// the parity flag because the two create forms live on different pages; consumed once by
// the matching GET. Never stored on the success path.
function storePollForm(req, parity, error = null) {
  if (!req.session) return;
  req.session.pollCreateForm = { parity: Boolean(parity), values: typedPollForm(req.body || {}, error) };
}

/**
 * Which field the server refused, and its own words. Only for a genuine refusal: a 5xx
 * or a network failure's text is not written for members.
 */
function refusedField(error) {
  const status = Number(error && error.status);
  if (!(status >= 400 && status < 500)) return null;
  const errors = Array.isArray(error.data?.errors) ? error.data.errors : [];
  const first = asObject(errors[0]);
  const message = trimmed(first.message || error.data?.message, 300);
  return message ? { field: trimmed(first.field, 60).split('.')[0], message } : null;
}

function typedPollForm(body, error = null) {
  return {
    question: String(body.question || ''),
    description: String(body.description || ''),
    category: String(body.category || ''),
    poll_type: String(body.poll_type || ''),
    expires_at: String(readDate(body, 'expires_at').value || ''),
    // Raw parts survive even when the composed date is invalid, so the
    // replayed form keeps exactly what the member typed.
    expires_at_parts: dateParts(body, 'expires_at'),
    is_anonymous: booleanFrom(body.is_anonymous),
    options: rawPollOptions(body),
    refused: refusedField(error)
  };
}

// Read (and clear) a stashed create-poll submission, mapping it to the template shape.
// Returns undefined when there is nothing stashed OR when the stash was for the other
// form (parity mismatch) — either way the stash is cleared so it cannot leak to a later
// render.
function consumePollForm(req, parity) {
  const stored = req.session && req.session.pollCreateForm ? req.session.pollCreateForm : null;
  if (req.session && req.session.pollCreateForm) delete req.session.pollCreateForm;
  if (!stored || stored.parity !== Boolean(parity)) return undefined;
  return pollFormFrom(stored.values);
}

function pollFormFrom(stored) {
  const values = stored || {};
  return {
    question: values.question || '',
    description: values.description || '',
    category: values.category || '',
    pollType: values.poll_type || 'standard',
    expiresAt: values.expires_at || '',
    expiresAtParts: values.expires_at_parts || splitDate(values.expires_at || ''),
    isAnonymous: Boolean(values.is_anonymous),
    options: Array.isArray(values.options) ? values.options : [],
    refused: values.refused || null
  };
}

function parseJsonMaybe(value) {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  if (!text) return value;
  try {
    return JSON.parse(text);
  } catch {
    return value;
  }
}

function rankingFromEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const optionId = positiveInteger(entry.option_id || entry.optionId || entry.id);
  const rank = positiveInteger(entry.rank || entry.position || entry.order);
  return optionId !== null && rank !== null ? { option_id: optionId, rank } : null;
}

function rankingsFromRankMap(rankMap) {
  if (!rankMap || typeof rankMap !== 'object' || Array.isArray(rankMap)) return [];

  return Object.entries(rankMap)
    .map(([optionId, rank]) => {
      const parsedOptionId = positiveInteger(optionId);
      const parsedRank = positiveInteger(rank);
      return parsedOptionId !== null && parsedRank !== null
        ? { option_id: parsedOptionId, rank: parsedRank }
        : null;
    })
    .filter(Boolean)
    .sort((left, right) => left.rank - right.rank);
}

function rankingsFromRawForm(rawBody) {
  if (typeof rawBody !== 'string' || rawBody === '') return [];

  return Array.from(new URLSearchParams(rawBody).entries())
    .map(([key, value]) => {
      const match = key.match(/^rank\[(\d+)\]$/);
      if (!match) return null;
      const optionId = positiveInteger(match[1]);
      const rank = positiveInteger(value);
      return optionId !== null && rank !== null ? { option_id: optionId, rank } : null;
    })
    .filter(Boolean)
    .sort((left, right) => left.rank - right.rank);
}

function rankingsFrom(body, rawBody = '') {
  const rawRows = rankingsFromRawForm(rawBody);
  if (rawRows.length > 0) return rawRows;

  const rankRows = rankingsFromRankMap(body.rank);
  if (rankRows.length > 0) return rankRows;

  const rawRankings = parseJsonMaybe(body.rankings);
  return valuesFrom(rawRankings)
    .map(rankingFromEntry)
    .filter(Boolean)
    .sort((left, right) => left.rank - right.rank);
}

function likeStatusFrom(result) {
  const data = dataFrom(result);
  return data && data.action === 'unliked' ? 'poll-unliked' : 'poll-liked';
}

/**
 * Per-field errors for the poll create form.
 *
 * 🔴 The summary was one hardcoded `href="#poll-question"` for every error, so "Enter a
 * real date" and "The closing date must be in the future" both moved focus to the QUESTION
 * box — a page about the closing date sending the member somewhere else entirely. The date
 * group also already accepted `errorMessage`/`errorFields` and was never given them.
 *
 * A refusal from the server names its field (`errors[0].field`), so its sentence goes next
 * to that field too.
 *
 * 🔴 `poll-create-failed` is emitted for TWO different things: the local validation check
 * (no question, or fewer than two options) and an API failure. They need different
 * treatment, so which one it was is recovered from the stashed form: if the submission
 * would still fail validation, it was validation; otherwise the API refused it and the
 * message becomes a page-level sentence rather than a link to a field that is fine.
 */
const POLL_FIELD_TARGETS = {
  question: '#poll-question',
  description: '#poll-description',
  category: '#poll-category',
  options: '#poll-option-1',
  expires_at: '#poll-expires-day'
};

function pollCreateFormErrors(form, status, t) {
  return pollFormErrors(form, trimmed(status), pollCreateStatusBanner(status, t), t);
}

function pollFormErrors(form, value, banner, t) {
  if (!banner || banner.type !== 'error') return { errorList: [], fieldErrors: {}, formMessage: '' };
  const forField = (field, message) => ({
    errorList: [{ text: message, href: POLL_FIELD_TARGETS[field] }],
    fieldErrors: { [field]: message },
    formMessage: ''
  });

  if (value === 'poll-expires-invalid' || value === 'poll-expires-past') {
    return forField('expires_at', banner.message);
  }
  if (form && form.refused) {
    return POLL_FIELD_TARGETS[form.refused.field]
      ? forField(form.refused.field, form.refused.message)
      : { errorList: [], fieldErrors: {}, formMessage: form.refused.message };
  }

  // Without the typed form (a bookmarked address) only the page's own sentence is known.
  const say = (key) => (form ? t(`govuk_alpha_gamification.poll_page.${key}`) : banner.message);
  // `consumePollForm` exposes the raw positional option boxes as `options`.
  const filledOptions = (Array.isArray(form && form.options) ? form.options : [])
    .filter((option) => trimmed(option) !== '');

  const errorList = [];
  const fieldErrors = {};
  const add = (field, message) => {
    errorList.push({ text: message, href: POLL_FIELD_TARGETS[field] });
    fieldErrors[field] = message;
  };
  if (trimmed(form && form.question) === '') add('question', say('question_required'));
  if (filledOptions.length < 2) add('options', say('options_required'));
  else if (hasDuplicateOptions(filledOptions)) add('options', say('options_duplicate'));
  if (errorList.length > 0) return { errorList, fieldErrors, formMessage: '' };

  // Nothing is wrong with the input, so this was the API failing to save it.
  return {
    errorList: [],
    fieldErrors: {},
    formMessage: t('govuk_alpha_gamification.poll_page.save_failed')
  };
}

/** The closing date a create form starts with: what was typed, or two weeks from now. */
function startingExpiry(form, req, res) {
  return form ? form.expiresAtParts : splitDate(defaultClosingDate(communityTimeZone(req, res)));
}

router.get('/parity/create', asyncRoute(async (req, res) => {
  const token = requirePollAuth(req, res);
  if (!token) return undefined;

  const categories = categoriesFrom(await getPollCategories(token));
  const form = consumePollForm(req, true);
  const status = req.query && req.query.status;
  return res.render('polls/create', {
    title: res.locals.t('govuk_alpha_gamification.poll_create.title'),
    activeNav: 'explore',
    categories,
    form,
    expiresParts: startingExpiry(form, req, res),
    statusBanner: pollCreateStatusBanner(status, res.locals.t),
    ...pollCreateFormErrors(form, status, res.locals.t)
  });
}));

router.get('/parity/manage', asyncRoute(async (req, res) => {
  const token = requirePollAuth(req, res);
  if (!token) return undefined;

  // Laravel lists only open polls unless told otherwise (PollsController
  // index: status defaults to 'open'), so a member's own closed polls — the ones
  // to export or delete — never showed here.
  const result = await getPolls(token, { mine: true, per_page: 100, status: 'all' });
  const context = pollContext(req, res);
  const polls = asList(dataFrom(result)).map((poll) => normalizePoll(poll, context));
  return res.render('polls/manage', {
    title: res.locals.t('govuk_alpha_gamification.poll_manage.title'),
    activeNav: 'explore',
    polls,
    statusBanner: withRefusal(req, pollManageStatusBanner(req.query && req.query.status, res.locals.t))
  });
}));

router.get('/:id(\\d+)/rank', asyncRoute(async (req, res) => {
  const token = requirePollAuth(req, res);
  if (!token) return undefined;

  const id = Number(req.params.id);
  const context = pollContext(req, res);
  const ranked = rankedPageData(await getPollRankedResults(token, id), context);
  const { poll } = ranked;
  const failed = trimmed(req.query && req.query.status) === 'rank-failed';
  const attempt = consumeFormReplay(req, 'poll-rank', id);
  const typedRanks = failed && attempt ? asObject(attempt.ranks) : null;
  const banner = withRefusal(req, pollStatusBanner(req.query && req.query.status, context.t));
  const canRank = poll.status === 'open' && !poll.hasVoted && ranked.ownOrder.length === 0;

  return res.render('polls/rank', {
    title: poll.question || context.t('govuk_alpha_gamification.ranked.title'),
    activeNav: 'explore',
    poll,
    canRank,
    // Each option with the position its list starts on: what the member chose last time,
    // or the order the options are written in.
    ballot: poll.options.map((option, index) => ({
      ...option,
      position: typedRanks ? String(typedRanks[option.id] || '') : String(index + 1)
    })),
    resultsVisible: ranked.resultsVisible,
    rankedResults: ranked.rankedResults,
    ownOrder: ranked.ownOrder,
    statusBanner: banner && failed && attempt && attempt.error
      ? { ...banner, message: context.t(`govuk_alpha_gamification.poll_page.${attempt.error}`) }
      : banner,
    errorTarget: failed && canRank && poll.options.length
      ? `#rank-${(attempt && attempt.optionId) || poll.options[0].id}`
      : ''
  });
}, { notFoundTitle: 'Poll not found' }));

router.get('/:id(\\d+)/export', asyncRoute(async (req, res) => {
  const token = requirePollAuth(req, res);
  if (!token) return undefined;

  const id = Number(req.params.id);
  const result = await getPollExport(token, id);
  const contentType = result.headers['content-type'] || 'text/csv; charset=utf-8';
  const disposition = result.headers['content-disposition'] || `attachment; filename="poll-${id}-export.csv"`;
  res.status(result.status || 200);
  res.type(contentType);
  res.set('Content-Disposition', disposition);
  return res.send(result.body);
}));

router.get('/:id(\\d+)', asyncRoute(async (req, res) => {
  const token = requirePollAuth(req, res);
  if (!token) return undefined;

  const id = Number(req.params.id);
  const context = pollContext(req, res);
  const [pollResult, feedItemResult] = await Promise.all([
    getPoll(token, id),
    Promise.resolve(getFeedItemV2(token, 'poll', id)).catch(() => null)
  ]);
  const pollData = asObject(dataFrom(pollResult));
  const feedItem = asObject(dataFrom(feedItemResult));
  const poll = normalizePoll({
    ...pollData,
    like_count: feedItem.likes_count ?? pollData.like_count ?? pollData.likes_count,
    has_liked: feedItem.is_liked === undefined
      ? pollData.has_liked ?? pollData.hasLiked
      : booleanFrom(feedItem.is_liked)
  }, context);
  let comments = [];
  let commentsTotal = 0;
  if (poll.id !== null) {
    const commentsResult = await getComments(token, { target_type: 'poll', target_id: poll.id })
      .catch(() => ({ data: { comments: [] } }));
    const commentsData = asObject(dataFrom(commentsResult));
    comments = asList(commentsData.comments || dataFrom(commentsResult)).map((comment) => normalizeComment(comment, context.t));
    commentsTotal = positiveInteger(commentsData.count) || commentCount(comments);
  }

  return res.render('polls/detail', {
    title: poll.question || context.t('govuk_alpha_gamification.poll_detail.title'),
    activeNav: 'explore',
    poll,
    comments,
    commentsTotal,
    commentDraft: trimmed((consumeFormReplay(req, 'poll-comment', id) || {}).content),
    shareUrl: absoluteUrl(req, res, `/polls/${id}`),
    errorTarget: detailErrorTarget(req.query && req.query.status, poll),
    statusBanner: withRefusal(req, pollStatusBanner(req.query && req.query.status, res.locals.t))
  });
}, { notFoundTitle: 'Poll not found' }));

router.get('/', asyncRoute(async (req, res) => {
  const token = requirePollAuth(req, res);
  if (!token) return undefined;

  const mine = String((req.query && req.query.mine) || '') === '1';
  const category = trimmed(req.query && req.query.category);
  // Open, closed or all (React's Open / Closed tabs). A member's own polls include the
  // closed ones until they choose otherwise.
  const pollStatus = ['open', 'closed', 'all'].includes(trimmed(req.query && req.query.status_filter))
    ? trimmed(req.query.status_filter)
    : (mine ? 'all' : 'open');
  const cursor = trimmed(req.query && req.query.cursor).slice(0, 500);
  const params = { per_page: 30, status: pollStatus };
  if (mine) params.mine = true;
  if (category) params.category = category;
  if (cursor) params.cursor = cursor;

  const [pollsResult, categoriesResult] = await Promise.all([
    getPolls(token, params),
    getPollCategories(token)
  ]);
  const context = pollContext(req, res);
  const polls = asList(dataFrom(pollsResult)).map((poll) => normalizePoll(poll, context));
  const status = req.query && req.query.status;
  const form = consumePollForm(req, false);
  const categories = categoriesFrom(categoriesResult);

  return res.render('polls/index', {
    title: (res.locals.t ? res.locals.t('govuk_alpha.polls.title') : 'Polls'),
    titleKey: 'polls.title',
    activeNav: 'explore',
    polls,
    categories,
    pollsMine: mine,
    voteErrorTarget: listVoteErrorTarget(req.query, polls),
    pollsCategory: category,
    pollsStatus: pollStatus,
    nextHref: (() => {
      const meta = (pollsResult && pollsResult.meta) || {};
      if (meta.has_more !== true || !meta.cursor) return '';
      const next = new URLSearchParams({ status_filter: pollStatus, cursor: String(meta.cursor) });
      if (mine) next.set('mine', '1');
      if (category) next.set('category', category);
      const nextPath = '/polls';
      return `${nextPath}?${next.toString()}`;
    })(),
    pollsCursor: cursor,
    form,
    expiresParts: startingExpiry(form, req, res),
    ...pollCreateFormErrors(form, status, res.locals.t),
    statusBanner: withRefusal(req, pollStatusBanner(status, res.locals.t))
  });
}));

async function storePoll(req, res, { parity = false } = {}) {
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, LOGIN_AUTH_REQUIRED_PATH);
  }

  const payload = pollPayloadFrom(req.body, { parity });
  if (!isValidPollPayload(payload)) {
    storePollForm(req, parity);
    return redirectTo(res, createPollRedirect('poll-create-failed', parity));
  }
  // A typed-but-unreal close date must be rejected, not silently dropped —
  // dropping it would create a never-closing poll without telling the member.
  if (readDate(req.body, 'expires_at').error) {
    storePollForm(req, parity);
    return redirectTo(res, createPollRedirect('poll-expires-invalid', parity));
  }
  // Today is allowed: the poll closes at the END of the chosen day, community time.
  if (payload.expires_at && payload.expires_at < todayIn(communityTimeZone(req, res))) {
    storePollForm(req, parity);
    return redirectTo(res, createPollRedirect('poll-expires-past', parity));
  }

  let status = 'poll-created';
  try {
    await createPoll(token, payload);
  } catch (error) {
    if (redirectAuthIfNeeded(error, res)) return undefined;
    status = 'poll-create-failed';
    storePollForm(req, parity, error);
  }

  return redirectTo(res, createPollRedirect(status, parity));
}

router.post('/parity/create', asyncRoute(async (req, res) => (
  storePoll(req, res, { parity: true })
)));

router.post('/', asyncRoute(async (req, res) => (
  storePoll(req, res)
)));

/**
 * Where a vote goes back to: the poll's own page when it was cast there, otherwise the
 * same page of the same list, at that poll.
 */
function voteRedirect(req, status, id) {
  const body = req.body || {};
  if (trimmed(body.return_to) === 'detail') return pollDetailRedirect(id, status, 'poll-vote');
  const query = new URLSearchParams({ status });
  // Which poll the error summary links to.
  if (status === 'vote-failed') query.set('poll', String(id));
  const mine = trimmed(body.mine) === '1';
  // Leave out only what the list shows anyway: open polls, or for My polls every poll.
  const filter = trimmed(body.status_filter);
  if (['open', 'closed', 'all'].includes(filter) && filter !== (mine ? 'all' : 'open')) query.set('status_filter', filter);
  if (mine) query.set('mine', '1');
  if (trimmed(body.category)) query.set('category', trimmed(body.category, 120));
  if (trimmed(body.cursor)) query.set('cursor', trimmed(body.cursor, 500));
  return `${POLLS_PATH}?${query.toString()}#poll-${id}`;
}

/** The first choice of the poll a refused vote in the list was for. */
function listVoteErrorTarget(query, polls) {
  if (trimmed(query && query.status) !== 'vote-failed') return '';
  const poll = polls.find((item) => item.id !== null && item.id === positiveInteger(query.poll));
  if (!poll) return '';
  return poll.status === 'open' && !poll.hasVoted && poll.pollType !== 'ranked' && poll.options.length
    ? `#poll-${poll.id}-opt-${poll.options[0].id}`
    : `#poll-${poll.id}`;
}

/** The field an error on the poll page is about, for the error summary's link. */
function detailErrorTarget(status, poll) {
  const value = trimmed(status);
  if (value === 'vote-failed') {
    return poll.status === 'open' && !poll.hasVoted && poll.pollType !== 'ranked' && poll.options.length
      ? `#poll-detail-${poll.id}-opt-${poll.options[0].id}`
      : '';
  }
  if (value.startsWith('poll-comment-')) return `#poll-comment-${poll.id}`;
  return value === 'poll-report-empty' ? '#poll-report-reason' : '';
}

router.post('/:id(\\d+)/vote', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  const id = Number(req.params.id);
  if (!token) {
    return redirectTo(res, LOGIN_AUTH_REQUIRED_PATH);
  }

  const optionId = positiveInteger(req.body.option_id);
  if (optionId === null) {
    const message = res.locals.t ? res.locals.t('govuk_alpha_gamification.poll_page.select_option') : '';
    rememberApiRefusal(req, POLL_REFUSAL, { data: { message } });
    return redirectTo(res, voteRedirect(req, 'vote-failed', id));
  }

  let status = 'voted';
  try {
    await votePoll(token, id, { option_id: optionId });
  } catch (error) {
    if (redirectAuthIfNeeded(error, res)) return undefined;
    // Already voted, poll closed, safeguarding (PollsController::vote): Laravel's words.
    rememberClientRefusal(req, POLL_REFUSAL, error);
    status = 'vote-failed';
  }

  return redirectTo(res, voteRedirect(req, status, id));
}));

/**
 * What is wrong with a ballot before it is sent, if anything: nothing ranked, two options
 * in one position, or a missed position. A ballot may leave options out.
 */
function ballotProblem(rankings) {
  if (rankings.length === 0) return { error: 'rank_required', optionId: null };
  const seen = new Set();
  for (const { option_id: optionId, rank } of rankings) {
    if (seen.has(rank)) return { error: 'rank_duplicate', optionId };
    seen.add(rank);
  }
  const missed = rankings.find((entry, index) => entry.rank !== index + 1);
  return missed ? { error: 'rank_gap', optionId: missed.option_id } : null;
}

router.post('/:id(\\d+)/rank', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  const id = Number(req.params.id);
  if (!token) {
    return redirectTo(res, LOGIN_AUTH_REQUIRED_PATH);
  }

  const rankings = rankingsFrom(req.body, req.rawUrlencodedBody);
  // Working out an order takes effort. Every way of failing brings it back.
  const keepBallot = (problem = {}) => rememberFormReplay(req, 'poll-rank', id, {
    ...problem,
    ranks: Object.fromEntries(rankings.map((entry) => [entry.option_id, entry.rank]))
  });

  const problem = ballotProblem(rankings);
  if (problem) {
    keepBallot(problem);
    return redirectTo(res, rankRedirect(id, 'rank-failed'));
  }

  let status = 'ranked';
  try {
    await rankPoll(token, id, { rankings });
  } catch (error) {
    if (redirectAuthIfNeeded(error, res)) return undefined;
    keepBallot();
    rememberClientRefusal(req, POLL_REFUSAL, error);
    status = 'rank-failed';
  }

  return redirectTo(res, rankRedirect(id, status));
}));

/** The member's own poll when it can still be changed in the given way, or null. */
async function changeablePoll(token, id, context, permission) {
  const poll = normalizePoll(dataFrom(await getPoll(token, id)), context);
  return poll.id !== null && poll.isCreator && poll[permission] ? poll : null;
}

function editFormFrom(poll, timeZone) {
  return {
    question: poll.question,
    description: poll.description,
    category: poll.category,
    expiresAtParts: splitDate(dateInZone(poll.expiresAt, timeZone)),
    options: poll.options.map((option) => option.text)
  };
}

router.get('/:id(\\d+)/edit', asyncRoute(async (req, res) => {
  const token = requirePollAuth(req, res);
  if (!token) return undefined;

  const id = Number(req.params.id);
  const context = pollContext(req, res);
  const poll = await changeablePoll(token, id, context, 'canEdit');
  if (!poll) return redirectTo(res, pollDetailRedirect(id, 'poll-not-changeable'));

  const stored = consumeFormReplay(req, 'poll-edit', id);
  const failed = trimmed(req.query && req.query.status) === 'poll-edit-failed';
  const typed = failed && stored ? pollFormFrom(stored.values) : null;
  let errors = { errorList: [], fieldErrors: {}, formMessage: '' };
  if (typed && stored.dateError) {
    errors = pollFormErrors(typed, 'poll-expires-invalid', { type: 'error', message: context.t(stored.dateError) }, context.t);
  } else if (typed && !poll.canEditOptions && !typed.refused) {
    errors.formMessage = context.t('govuk_alpha_gamification.poll_page.save_failed');
  } else if (typed) {
    errors = pollFormErrors(typed, 'poll-edit-failed', { type: 'error', message: '' }, context.t);
  }
  const form = typed || editFormFrom(poll, context.timeZone);
  const categories = poll.canEditOptions ? categoriesFrom(await getPollCategories(token)) : [];

  return res.render('polls/edit', {
    title: context.t('govuk_alpha_gamification.poll_page.edit_link'),
    activeNav: 'explore',
    poll,
    categories,
    form,
    expiresParts: form.expiresAtParts,
    ...errors
  });
}, { notFoundTitle: 'Poll not found' }));

/** The date problem in an edit, as a translation key, or ''. */
function editDateError(poll, date, current, timeZone) {
  if (date.error) return 'web_uk.date_input.date_invalid';
  if (!poll.canEditOptions && (!date.value || (current && date.value <= current))) {
    return 'govuk_alpha_gamification.poll_page.expires_later';
  }
  return date.value && date.value !== current && date.value < todayIn(timeZone)
    ? 'govuk_alpha_gamification.poll_create.expires_past_error'
    : '';
}

function editPayloadFrom(body, poll, date, current) {
  const payload = {};
  if (poll.canEditOptions) {
    payload.question = trimmed(body.question);
    payload.description = trimmed(body.description);
    payload.options = pollOptionsFrom(body);
    if (body.category !== undefined) payload.category = trimmed(body.category) || null;
  }
  // Only a CHANGED date is sent. The form holds a day; the poll may hold an exact time,
  // and saving other edits must not move it.
  if ((date.value || '') !== current) payload.expires_at = date.value || null;
  return payload;
}

router.post('/:id(\\d+)/edit', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, LOGIN_AUTH_REQUIRED_PATH);

  const id = Number(req.params.id);
  const context = pollContext(req, res);
  const poll = await changeablePoll(token, id, context, 'canEdit');
  if (!poll) return redirectTo(res, pollDetailRedirect(id, 'poll-not-changeable'));

  const fail = (dateError = '', error = null) => {
    rememberFormReplay(req, 'poll-edit', id, { values: typedPollForm(req.body || {}, error), dateError });
    return redirectTo(res, `${POLLS_PATH}/${id}/edit?status=poll-edit-failed`);
  };

  const date = readDate(req.body, 'expires_at');
  const current = dateInZone(poll.expiresAt, context.timeZone);
  const dateError = editDateError(poll, date, current, context.timeZone);
  if (dateError) return fail(dateError);
  const payload = editPayloadFrom(req.body, poll, date, current);
  if (poll.canEditOptions && !isValidPollPayload(payload)) return fail();

  try {
    await updatePoll(token, id, payload);
  } catch (error) {
    if (redirectAuthIfNeeded(error, res)) return undefined;
    return fail('', error);
  }
  return redirectTo(res, pollDetailRedirect(id, 'poll-updated'));
}, { notFoundTitle: 'Poll not found' }));

// Closing cannot be undone, so it has its own confirmation page.
router.get('/:id(\\d+)/close', asyncRoute(async (req, res) => {
  const token = requirePollAuth(req, res);
  if (!token) return undefined;

  const id = Number(req.params.id);
  const context = pollContext(req, res);
  const poll = await changeablePoll(token, id, context, 'canClose');
  if (!poll) return redirectTo(res, pollDetailRedirect(id, 'poll-not-changeable'));
  return res.render('polls/close', {
    title: context.t('govuk_alpha_gamification.poll_page.close_title'),
    activeNav: 'explore',
    poll
  });
}, { notFoundTitle: 'Poll not found' }));

router.post('/:id(\\d+)/close', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, LOGIN_AUTH_REQUIRED_PATH);

  const id = Number(req.params.id);
  let status = 'poll-closed';
  try {
    await closePoll(token, id);
  } catch (error) {
    if (redirectAuthIfNeeded(error, res)) return undefined;
    rememberClientRefusal(req, POLL_REFUSAL, error);
    status = 'poll-close-failed';
  }
  return redirectTo(res, pollDetailRedirect(id, status));
}));

router.post('/:id(\\d+)/report', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, LOGIN_AUTH_REQUIRED_PATH);

  const id = Number(req.params.id);
  const reason = trimmed(req.body.reason, 1000);
  if (reason === '') return redirectTo(res, pollDetailRedirect(id, 'poll-report-empty', 'poll-report'));

  let status = 'content-reported';
  try {
    await reportFeedItem(token, 'poll', id, { reason });
  } catch (error) {
    if (redirectAuthIfNeeded(error, res)) return undefined;
    // 409: this member has already reported it, which is the outcome they wanted.
    if (error.status !== 409) {
      rememberClientRefusal(req, POLL_REFUSAL, error);
      status = 'poll-report-failed';
    }
  }
  return redirectTo(res, pollDetailRedirect(id, status));
}));

router.post('/:id(\\d+)/delete', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  const id = Number(req.params.id);
  if (!token) {
    return redirectTo(res, LOGIN_AUTH_REQUIRED_PATH);
  }

  let status = 'poll-deleted';
  try {
    await deletePoll(token, id);
  } catch (error) {
    if (redirectAuthIfNeeded(error, res)) return undefined;
    rememberClientRefusal(req, POLL_REFUSAL, error);
    status = 'poll-delete-failed';
  }

  return redirectTo(res, `${POLLS_PATH}/parity/manage?status=${encodeURIComponent(status)}`);
}));

router.post('/:id(\\d+)/like', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  const id = Number(req.params.id);
  if (!token) {
    return redirectTo(res, LOGIN_AUTH_REQUIRED_PATH);
  }

  let status = 'poll-like-failed';
  try {
    const result = await toggleFeedLike(token, {
      target_type: 'poll',
      target_id: id
    });
    status = likeStatusFrom(result);
  } catch (error) {
    if (redirectAuthIfNeeded(error, res)) return undefined;
    status = 'poll-like-failed';
  }

  return redirectTo(res, pollDetailRedirect(id, status, 'poll-social'));
}));

router.post('/:id(\\d+)/comment', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  const id = Number(req.params.id);
  if (!token) {
    return redirectTo(res, LOGIN_AUTH_REQUIRED_PATH);
  }

  const content = trimmed(req.body.content || req.body.body, 10000);
  const rawContent = String(req.body.content || req.body.body || '');
  const parentId = positiveInteger(req.body.parent_id);
  if (content === '') {
    return redirectTo(res, pollDetailRedirect(id, 'poll-comment-empty', 'poll-comments'));
  }
  if (rawContent.length > 10000) {
    rememberFormReplay(req, 'poll-comment', id, { content: rawContent.slice(0, 20000) });
    return redirectTo(res, pollDetailRedirect(id, 'poll-comment-too-long', 'poll-comments'));
  }

  let status = 'poll-comment-created';
  try {
    await createComment(token, {
      target_type: 'poll',
      target_id: id,
      content,
      parent_id: parentId
    });
  } catch (error) {
    if (redirectAuthIfNeeded(error, res)) return undefined;
    rememberClientRefusal(req, POLL_REFUSAL, error);
    rememberFormReplay(req, 'poll-comment', id, { content });
    status = 'poll-comment-failed';
  }

  return redirectTo(res, pollDetailRedirect(id, status, 'poll-comments'));
}));

module.exports = router;
