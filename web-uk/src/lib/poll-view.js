// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

'use strict';

/**
 * One reading of the API's poll object for every page that shows a poll: the polls
 * pages, the community feed, a group's feed and an event.
 *
 * The rule that matters most: a number the API withholds arrives as null, and null is
 * NOT zero. `Number(null)` is 0, which is how members came to see "0%" and "0 votes"
 * on polls that had plenty of both.
 */

const { formatLocaleDate } = require('./localization');
const { parseApiInstant } = require('./api-instant');
const { safeTimeZone, wallClockInZone } = require('./event-wall-clock');

const DEFAULT_POLL_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

function text(value) {
  return String(value ?? '').trim();
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

/** A count or percentage, or null when the API did not give one. */
function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function truthy(value) {
  return value === true || ['1', 'true', 'yes', 'on'].includes(String(value ?? '').toLowerCase());
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function asList(value) {
  return Array.isArray(value) ? value : [];
}

/** What the poll wording needs, from the request. */
function pollContext(req, res) {
  return {
    t: res.locals.t,
    tc: res.locals.tc,
    locale: res.locals.locale || (res.locals.t && res.locals.t.locale) || 'en',
    timeZone: communityTimeZone(req, res)
  };
}

/** The community's own time zone: a poll closes at the end of a day THERE. */
function communityTimeZone(req, res) {
  const tenant = req?.accessibleRouting?.tenant || res?.locals?.tenant || {};
  return safeTimeZone(asObject(tenant.settings).timezone);
}

/** `YYYY-MM-DD` of an instant in a zone; '' for no time. */
function dateInZone(value, timeZone) {
  const instant = parseApiInstant(value);
  return instant ? wallClockInZone(instant.toISOString(), timeZone).slice(0, 10) : '';
}

function todayIn(timeZone, now = new Date()) {
  return dateInZone(now, timeZone);
}

function defaultClosingDate(timeZone, now = new Date()) {
  return dateInZone(new Date(now.getTime() + DEFAULT_POLL_DAYS * DAY_MS), timeZone);
}

function optionFrom(raw) {
  const item = asObject(raw);
  return {
    id: positiveInteger(item.id),
    text: text(item.text || item.label || item.title || item.option_text),
    voteCount: numberOrNull(item.vote_count ?? item.voteCount),
    percentage: numberOrNull(item.percentage)
  };
}

function choiceFrom(raw) {
  const item = asObject(raw);
  return {
    optionId: positiveInteger(item.option_id ?? item.optionId ?? item.id),
    text: text(item.text || item.label || item.title),
    votes: numberOrNull(item.votes ?? item.vote_count ?? item.voteCount) || 0,
    percentage: numberOrNull(item.percentage)
  };
}

/** The ranked count: first choices, the rounds, and a winner or a tie. */
function rankedResultFrom(raw, unknownLabel = '') {
  const source = asObject(raw);
  const totalVoters = numberOrNull(source.total_voters ?? source.totalVoters) || 0;
  const withLabel = (item) => {
    const choice = choiceFrom(item);
    return {
      ...choice,
      text: choice.text || unknownLabel,
      percentage: choice.percentage ?? (totalVoters > 0 ? Math.round((choice.votes / totalVoters) * 100) : 0)
    };
  };
  const rows = asList(source.results).map(withLabel);
  const winner = source.winner ? withLabel(source.winner) : null;
  const tied = asList(source.tied).map(withLabel);
  const isTie = Boolean(source.is_tie ?? source.isTie);
  // Which rows to mark. Without a verdict (no count yet, or an older server) the most
  // first choices is only ever "leading", never a win.
  const decided = Boolean(winner) || isTie;
  const mostVotes = rows.reduce((most, row) => Math.max(most, row.votes), 0);
  let marked = rows.filter((row) => row.votes > 0 && row.votes === mostVotes);
  if (winner) marked = [winner];
  else if (isTie) marked = tied;

  return {
    totalVoters,
    rows,
    rounds: asList(source.rounds).map((round, index) => ({
      number: positiveInteger(asObject(round).number) || index + 1,
      counts: asList(asObject(round).counts).map(withLabel),
      eliminated: asList(asObject(round).eliminated).map(withLabel).map((item) => item.text).join(', '),
      exhausted: numberOrNull(asObject(round).exhausted) || 0
    })),
    winner,
    isTie,
    tiedText: tied.map((item) => item.text).join(', '),
    decided,
    markedIds: marked.map((item) => item.optionId)
  };
}

/** The member's own ballot, in order, as option names. */
function ownOrderFrom(rankings, options) {
  const names = new Map(options.map((option) => [option.id, option.text]));
  return asList(rankings)
    .map((entry) => ({
      optionId: positiveInteger(asObject(entry).option_id ?? asObject(entry).optionId),
      rank: positiveInteger(asObject(entry).rank)
    }))
    .filter((entry) => entry.optionId !== null && entry.rank !== null && names.has(entry.optionId))
    .sort((left, right) => left.rank - right.rank)
    .map((entry) => ({ ...entry, text: names.get(entry.optionId) }));
}

function closingText(poll, { t, locale, timeZone }) {
  const label = (value) => {
    const instant = parseApiInstant(value);
    return instant
      ? formatLocaleDate(instant, locale, { month: 'long', hour: '2-digit', minute: '2-digit', timeZone })
      : '';
  };
  const key = (name, date) => t(`govuk_alpha_gamification.poll_page.${name}`, date === undefined ? {} : { date });
  if (poll.status === 'open') {
    const date = label(poll.expiresAt);
    return date ? key('closes_at', date) : key('no_end_date');
  }
  if (poll.closedEarly) {
    const date = label(poll.closedAt);
    return date ? key('closed_early_at', date) : key('closed_early');
  }
  const date = label(poll.expiresAt || poll.closedAt);
  return date ? key('closed_at', date) : '';
}

/**
 * "12 of 40 members voted". Voters who have since left still count, so when there are more
 * votes than members only the plain number of votes makes sense: ''.
 */
function turnoutText({ totalVotes, eligible, turnout }, { tc }) {
  if (!eligible || totalVotes > eligible) return '';
  return tc('govuk_alpha_gamification.poll_page.turnout', eligible, {
    voted: totalVotes,
    percent: turnout ?? Math.round((totalVotes / eligible) * 1000) / 10
  });
}

/** `context` is { t, tc, locale, timeZone }: everything needed to word the poll. */
function normalizePoll(rawPoll, context) {
  const { t } = context;
  const raw = asObject(rawPoll);
  const creator = asObject(raw.creator || raw.user);
  const isOpen = raw.status
    ? text(raw.status) === 'open'
    : Boolean(raw.is_active || raw.isActive);
  const options = asList(raw.options).map(optionFrom).filter((option) => option.id !== null && option.text);
  const votedOptionId = positiveInteger(raw.voted_option_id || raw.user_vote_option_id || raw.votedOptionId);
  const isCreator = Boolean(raw.is_creator || raw.isCreator);
  const totalVotes = numberOrNull(raw.total_votes ?? raw.totalVotes) || 0;
  const hasVoted = Boolean(raw.has_voted || raw.hasVoted);
  const eligible = numberOrNull(raw.eligible_voters);
  const turnout = numberOrNull(raw.turnout_percentage);
  const rankedResult = raw.ranked_result
    ? rankedResultFrom(raw.ranked_result, t('govuk_alpha_gamification.common.unknown_member'))
    : null;

  const poll = {
    id: positiveInteger(raw.id),
    question: text(raw.question || raw.title),
    description: text(raw.description || raw.summary),
    status: isOpen ? 'open' : 'closed',
    pollType: text(raw.poll_type || raw.pollType) || 'standard',
    category: text(raw.category),
    creator: {
      id: positiveInteger(creator.id || raw.user_id),
      name: text(creator.name || raw.creator_name || creator.first_name) || t('members.unknown_member')
    },
    createdAt: text(raw.created_at || raw.createdAt),
    expiresAt: text(raw.expires_at || raw.end_date || raw.expiresAt),
    closedAt: text(raw.closed_at),
    closedEarly: Boolean(raw.closed_early),
    hasVoted,
    votedOptionId,
    votedOptionText: (options.find((option) => option.id === votedOptionId) || {}).text || '',
    ownOrder: ownOrderFrom(raw.user_rankings, options),
    totalVotes,
    resultsVisible: Boolean(raw.results_visible || raw.resultsVisible),
    rankedResult,
    isCreator,
    canEdit: raw.can_edit === undefined ? isCreator && isOpen : Boolean(raw.can_edit),
    canEditOptions: raw.can_edit_options === undefined
      ? isCreator && isOpen && totalVotes === 0
      : Boolean(raw.can_edit_options),
    canClose: raw.can_close === undefined ? isCreator && isOpen : Boolean(raw.can_close),
    isAnonymous: Boolean(raw.is_anonymous || raw.isAnonymous),
    likeCount: numberOrNull(raw.like_count ?? raw.likes_count ?? raw.likeCount) || 0,
    hasLiked: Boolean(raw.has_liked || raw.hasLiked || raw.is_liked),
    turnoutText: turnoutText({ totalVotes, eligible, turnout }, context),
    options
  };
  poll.closingText = closingText(poll, context);
  return poll;
}

/**
 * The smaller poll object carried by a feed item (community feed and group feed). With a
 * `context` (see normalizePoll) it also says when the poll closes and how many voted.
 */
function feedPollFrom(rawPoll, context = null) {
  if (!rawPoll || typeof rawPoll !== 'object') return null;
  const isRanked = text(rawPoll.poll_type) === 'ranked';
  const isActive = truthy(rawPoll.is_active);
  const userVoteOptionId = positiveInteger(rawPoll.user_vote_option_id ?? rawPoll.voted_option_id);
  const hasVoted = truthy(rawPoll.has_voted) || userVoteOptionId !== null;
  const options = asList(rawPoll.options).map((raw) => {
    const option = optionFrom(raw);
    return {
      id: option.id,
      label: option.text.slice(0, 500),
      voteCount: option.voteCount,
      percentage: option.percentage === null ? null : Math.min(100, Math.round(option.percentage)),
      isUserChoice: userVoteOptionId !== null && option.id === userVoteOptionId
    };
  }).filter((option) => option.id !== null);
  const resultsVisible = rawPoll.results_visible === undefined
    ? options.some((option) => option.voteCount !== null)
    : truthy(rawPoll.results_visible);
  const canTakePart = options.length > 0 && isActive && !hasVoted;
  const totalVotes = numberOrNull(rawPoll.total_votes);

  return {
    options,
    isRanked,
    isActive,
    hasVoted,
    userVoteOptionId,
    resultsVisible,
    totalVotes,
    status: isActive ? 'open' : 'closed',
    rankedResult: rawPoll.ranked_result ? rankedResultFrom(rawPoll.ranked_result) : null,
    closingText: context ? closingText({
      status: isActive ? 'open' : 'closed',
      expiresAt: rawPoll.expires_at,
      closedAt: rawPoll.closed_at,
      closedEarly: truthy(rawPoll.closed_early)
    }, context) : '',
    turnoutText: context && totalVotes !== null ? turnoutText({
      totalVotes,
      eligible: numberOrNull(rawPoll.eligible_voters),
      turnout: numberOrNull(rawPoll.turnout_percentage)
    }, context) : '',
    canVote: canTakePart && !isRanked,
    canRank: canTakePart && isRanked
  };
}

module.exports = {
  communityTimeZone,
  dateInZone,
  defaultClosingDate,
  feedPollFrom,
  normalizePoll,
  numberOrNull,
  pollContext,
  rankedResultFrom,
  ownOrderFrom,
  todayIn
};
