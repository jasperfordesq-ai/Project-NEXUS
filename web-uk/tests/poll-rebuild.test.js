// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * The polls pages after the 22 December 2026 rebuild.
 *
 * Each case below was a fault a member could meet: a ranked poll shown as a 0% bar
 * chart, a creator who could not rank their own poll, an order lost on any error, a
 * server reason thrown away, and no way to edit, close or make a poll anonymous.
 */
const path = require('path');
const express = require('express');
const nunjucks = require('nunjucks');
const session = require('express-session');
const request = require('supertest');
const { createChoiceTranslator, createTranslator } = require('../src/lib/localization');
const { registerTemplateFilters } = require('../src/lib/template-filters');

jest.mock('../src/lib/api', () => {
  class ApiError extends Error {
    constructor(message, status, data) {
      super(message);
      this.status = status;
      this.data = data;
    }
  }
  const mocks = { ApiError, ApiOfflineError: class ApiOfflineError extends Error {} };
  return new Proxy(mocks, {
    get(target, name) {
      if (!(name in target)) target[name] = jest.fn();
      return target[name];
    }
  });
});

const api = require('../src/lib/api');
const pollRoutes = require('../src/routes/poll-actions');

const VIEWS = path.join(__dirname, '..', 'src', 'views');
const GOVUK = path.join(__dirname, '..', 'node_modules', 'govuk-frontend', 'dist');
const t = createTranslator('en');

function mount({ timezone = 'UTC' } = {}) {
  const app = express();
  const env = nunjucks.configure([VIEWS, GOVUK], { autoescape: true, express: app, watch: false });
  registerTemplateFilters(env);
  env.addFilter('formatDate', (value) => String(value || ''));
  env.addFilter('nl2br', (value) => nunjucks.lib.escape(String(value || '')));
  env.addFilter('humanizeLabel', String);
  app.set('view engine', 'njk');
  app.set('views', VIEWS);
  app.use(express.urlencoded({ extended: true, verify: (req, _res, buffer) => { req.rawUrlencodedBody = buffer.toString('utf8'); } }));
  app.use(session({ secret: 'poll-rebuild-test-secret-of-32-chars', resave: false, saveUninitialized: false }));
  app.use('/polls', (req, res, next) => {
    req.signedCookies = { token: 'test-token' };
    req.accessibleRouting = { tenant: { id: 2, slug: 'acme', settings: { timezone } } };
    Object.assign(res.locals, {
      urlFor: (value) => String(value || '/'),
      serviceName: 'Project NEXUS', tenantName: 'Acme', isAuthenticated: true, csrfToken: 'x',
      alphaNavItems: [], alphaLocaleOptions: [], alphaLanguageQueryParams: [],
      htmlLang: 'en', htmlDirection: 'ltr', locale: 'en', t, tc: createChoiceTranslator('en')
    });
    next();
  }, pollRoutes);
  app.use((error, _req, res, _next) => res.status(500).send(String(error.stack)));
  return app;
}

function refusal(status, code, message, field) {
  return new api.ApiError(message, status, { errors: [{ code, message, ...(field ? { field } : {}) }] });
}

function daysFromNow(days) {
  return new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
}

const OPTIONS = [{ id: 11, text: 'Orchard' }, { id: 12, text: 'Repair cafe' }, { id: 13, text: 'Tool library' }];
const RANKED = {
  id: 43, question: 'Rank the ideas', status: 'open', poll_type: 'ranked', creator: { id: 5, name: 'Ada' },
  expires_at: '2030-01-05T23:59:59+00:00', has_voted: false, total_votes: 2, results_visible: false,
  is_creator: false, options: OPTIONS.map((option) => ({ ...option, vote_count: null, percentage: null }))
};
const RESULT = {
  total_voters: 5,
  results: [
    { option_id: 11, text: 'Orchard', votes: 2, percentage: 40 },
    { option_id: 12, text: 'Repair cafe', votes: 2, percentage: 40 },
    { option_id: 13, text: 'Tool library', votes: 1, percentage: 20 }
  ],
  rounds: [
    { number: 1, counts: [{ option_id: 11, text: 'Orchard', votes: 2, percentage: 40 }, { option_id: 12, text: 'Repair cafe', votes: 2, percentage: 40 }, { option_id: 13, text: 'Tool library', votes: 1, percentage: 20 }], eliminated: [{ option_id: 13, text: 'Tool library' }], exhausted: 0 },
    { number: 2, counts: [{ option_id: 12, text: 'Repair cafe', votes: 3, percentage: 60 }, { option_id: 11, text: 'Orchard', votes: 2, percentage: 40 }], eliminated: [], exhausted: 0 }
  ],
  winner: { option_id: 12, text: 'Repair cafe' }, tied: [], is_tie: false
};
const STANDARD = {
  id: 42, question: 'Which day?', status: 'open', poll_type: 'standard', creator: { id: 5, name: 'Ada' },
  expires_at: null, has_voted: false, total_votes: 12, eligible_voters: 40, turnout_percentage: 30,
  results_visible: false, is_creator: false,
  options: [{ id: 7, text: 'Monday', vote_count: null, percentage: null }, { id: 8, text: 'Tuesday', vote_count: null, percentage: null }]
};
const OWN = { ...STANDARD, is_creator: true, can_edit: true, can_edit_options: true, can_close: true, total_votes: 0 };

beforeEach(() => {
  for (const name of Object.keys(api)) if (api[name] && api[name].mockReset) api[name].mockReset();
  api.getFeedItemV2.mockResolvedValue({ data: {} });
  api.getComments.mockResolvedValue({ data: { comments: [], count: 0 } });
  api.getPollCategories.mockResolvedValue({ data: [] });
});

const ranked = (poll, extra = {}) => ({ data: { poll, results_visible: poll.results_visible, ranked_results: null, my_rankings: [], ...extra } });

describe('ranked polls', () => {
  it('lets the creator rank while showing them the running results', async () => {
    api.getPollRankedResults.mockResolvedValue(ranked({ ...RANKED, is_creator: true, results_visible: true }, { ranked_results: RESULT }));
    const page = await request(mount()).get('/polls/43/rank');
    expect(page.status).toBe(200);
    expect(page.text).toContain('name="rank[11]"');
    expect(page.text).toContain(t('govuk_alpha_gamification.poll_page.results_so_far'));
  });

  it('never describes up and down buttons the page does not have', async () => {
    api.getPollRankedResults.mockResolvedValue(ranked(RANKED));
    const page = await request(mount()).get('/polls/43/rank');
    expect(page.text).not.toMatch(/up and down buttons/i);
    expect(page.text).toContain(t('govuk_alpha_gamification.ranked.how_it_works'));
  });

  it('keeps the chosen order and says what is wrong when two options share a position', async () => {
    api.getPollRankedResults.mockResolvedValue(ranked(RANKED));
    const agent = request.agent(mount());
    const post = await agent.post('/polls/43/rank').type('form').send({ 'rank[11]': '3', 'rank[12]': '1', 'rank[13]': '1' });
    expect(post.headers.location).toBe('/polls/43/rank?status=rank-failed');
    expect(api.rankPoll).not.toHaveBeenCalled();
    const page = await agent.get('/polls/43/rank?status=rank-failed');
    expect(page.text).toContain(`<a href="#rank-13">${t('govuk_alpha_gamification.poll_page.rank_duplicate')}</a>`);
    expect(page.text).toMatch(/id="rank-11"[\s\S]*?<option value="3" selected>/);
    expect(page.text).toMatch(/id="rank-12"[\s\S]*?<option value="1" selected>/);
    // Used once: a later clean visit starts fresh.
    const clean = await agent.get('/polls/43/rank');
    expect(clean.text).toMatch(/id="rank-11"[\s\S]*?<option value="1" selected>/);
  });

  it('keeps the order and shows the server\'s own reason when the server refuses it', async () => {
    api.getPollRankedResults.mockResolvedValue(ranked(RANKED));
    api.rankPoll.mockRejectedValue(refusal(422, 'INVALID_RANKING', 'That ballot does not match this poll.'));
    const agent = request.agent(mount());
    await agent.post('/polls/43/rank').type('form').send({ 'rank[11]': '2', 'rank[12]': '1', 'rank[13]': '' });
    expect(api.rankPoll).toHaveBeenCalledWith('test-token', 43, { rankings: [{ option_id: 12, rank: 1 }, { option_id: 11, rank: 2 }] });
    const page = await agent.get('/polls/43/rank?status=rank-failed');
    expect(page.text).toContain('That ballot does not match this poll.');
    expect(page.text).toMatch(/id="rank-11"[\s\S]*?<option value="2" selected>/);
    expect(page.text).toMatch(/id="rank-13"[\s\S]*?<option value="" selected>/);
  });

  it.each([
    [{ 'rank[11]': '', 'rank[12]': '' }, 'rank_required'],
    [{ 'rank[11]': '2', 'rank[12]': '3' }, 'rank_gap']
  ])('refuses an incomplete order %j before calling the server', async (body, key) => {
    api.getPollRankedResults.mockResolvedValue(ranked(RANKED));
    const agent = request.agent(mount());
    await agent.post('/polls/43/rank').type('form').send(body);
    expect(api.rankPoll).not.toHaveBeenCalled();
    const page = await agent.get('/polls/43/rank?status=rank-failed');
    expect(page.text).toContain(t(`govuk_alpha_gamification.poll_page.${key}`));
  });

  it('shows a member their own order after they have voted', async () => {
    api.getPollRankedResults.mockResolvedValue(ranked({ ...RANKED, has_voted: true }, { my_rankings: [{ option_id: 12, rank: 1 }, { option_id: 11, rank: 2 }] }));
    const page = await request(mount()).get('/polls/43/rank');
    expect(page.text).toContain(t('govuk_alpha_gamification.ranked.your_ranking_heading'));
    expect(page.text).toMatch(/<ol[\s\S]*Repair cafe[\s\S]*Orchard[\s\S]*<\/ol>/);
    expect(page.text).not.toContain('name="rank[');
  });

  it('names the winner and shows every round once the poll has closed', async () => {
    api.getPollRankedResults.mockResolvedValue(ranked({ ...RANKED, status: 'closed', results_visible: true, total_votes: 5, eligible_voters: 40, turnout_percentage: 12.5 }, { ranked_results: RESULT }));
    const page = await request(mount()).get('/polls/43/rank');
    expect(page.text).toContain(t('govuk_alpha_gamification.poll_page.winner', { option: 'Repair cafe' }));
    expect(page.text).toContain(t('govuk_alpha_gamification.poll_page.round_heading', { number: 1 }));
    expect(page.text).toContain(t('govuk_alpha_gamification.poll_page.round_heading', { number: 2 }));
    expect(page.text).toContain(t('govuk_alpha_gamification.poll_page.eliminated', { options: 'Tool library' }));
    expect(page.text).toContain('5 of 40 members voted');
  });

  it('says it is a tie rather than naming a winner', async () => {
    const tie = { ...RESULT, winner: null, is_tie: true, tied: [{ option_id: 11, text: 'Orchard' }, { option_id: 12, text: 'Repair cafe' }] };
    api.getPollRankedResults.mockResolvedValue(ranked({ ...RANKED, status: 'closed', results_visible: true }, { ranked_results: tie }));
    const page = await request(mount()).get('/polls/43/rank');
    expect(page.text).toContain(t('govuk_alpha_gamification.poll_page.tie', { options: 'Orchard, Repair cafe' }));
  });

  it('lists a closed ranked poll with its winner, never as percentage bars', async () => {
    api.getPolls.mockResolvedValue({ data: [{ ...RANKED, status: 'closed', results_visible: true, ranked_result: RESULT, total_votes: 5 }] });
    const page = await request(mount()).get('/polls?status_filter=closed');
    expect(page.text).toContain(t('govuk_alpha_gamification.poll_page.winner', { option: 'Repair cafe' }));
    expect(page.text).toContain(t('govuk_alpha_gamification.nav.ranked_tag'));
    expect(page.text).not.toContain('<progress');
    expect(page.text).toContain('5 total votes');
  });
});

describe('one-choice polls', () => {
  it('uses the question as the name of the group of choices and says the vote is final', async () => {
    api.getPoll.mockResolvedValue({ data: STANDARD });
    const page = await request(mount()).get('/polls/42');
    expect(page.text).toMatch(/<legend[^>]*>[\s\S]*?Which day\?[\s\S]*?<\/legend>/);
    expect(page.text).toContain(t('govuk_alpha_gamification.poll_page.vote_final'));
    expect(page.text).toContain('12 of 40 members voted');
    expect(page.text).toContain(t('govuk_alpha_gamification.poll_page.no_end_date'));
    expect(page.text).not.toMatch(/once you have voted/i);
  });

  it('tells a member what they chose, with no percentage, while the poll is open', async () => {
    api.getPoll.mockResolvedValue({ data: { ...STANDARD, has_voted: true, voted_option_id: 8 } });
    const page = await request(mount()).get('/polls/42');
    expect(page.text).toContain(t('govuk_alpha_gamification.poll_page.you_chose', { option: 'Tuesday' }));
    expect(page.text).toContain(t('polls.results_hidden'));
    expect(page.text).not.toContain('<progress');
    expect(page.text).not.toMatch(/>\s*%/);
  });

  it('returns a vote made on the poll page to that page, with the server\'s reason on refusal', async () => {
    api.getPoll.mockResolvedValue({ data: STANDARD });
    api.votePoll.mockRejectedValue(refusal(409, 'POLL_CLOSED', 'This poll has closed.'));
    const agent = request.agent(mount());
    const post = await agent.post('/polls/42/vote').type('form').send({ option_id: '7', return_to: 'detail' });
    expect(post.headers.location).toBe('/polls/42?status=vote-failed#poll-vote');
    expect((await agent.get('/polls/42?status=vote-failed')).text).toContain('This poll has closed.');
  });

  it('asks for a choice when none was made, linked to the first choice', async () => {
    api.getPoll.mockResolvedValue({ data: STANDARD });
    const agent = request.agent(mount());
    await agent.post('/polls/42/vote').type('form').send({ return_to: 'detail' });
    const page = await agent.get('/polls/42?status=vote-failed');
    expect(page.text).toContain(`<a href="#poll-detail-42-opt-7">${t('govuk_alpha_gamification.poll_page.select_option')}</a>`);
    expect(api.votePoll).not.toHaveBeenCalled();
  });

  it('shows the closing date and time in the community\'s time zone, and says closed early', async () => {
    api.getPoll.mockResolvedValue({ data: { ...STANDARD, expires_at: '2030-07-05T22:59:59+00:00' } });
    const open = await request(mount({ timezone: 'Europe/Dublin' })).get('/polls/42');
    expect(open.text).toMatch(/Closes 5 July 2030(?:,| at) 23:59/);
    api.getPoll.mockResolvedValue({ data: { ...STANDARD, status: 'closed', closed_early: true, closed_at: '2026-12-01T10:30:00+00:00', results_visible: true } });
    const closed = await request(mount()).get('/polls/42');
    expect(closed.text).toMatch(/Closed early on 1 December 2026(?:,| at) 10:30/);
  });
});

describe('creating a poll', () => {
  it('offers ten options, an anonymous choice, and a closing date two weeks ahead', async () => {
    const page = await request(mount()).get('/polls/parity/create');
    expect(page.text).toContain('id="poll-option-10"');
    expect(page.text).toContain('name="is_anonymous"');
    const [year, month, day] = daysFromNow(14).split('-').map(Number);
    expect(page.text).toMatch(new RegExp(`name="expires_at-day"[^>]*value="${day}"`));
    expect(page.text).toMatch(new RegExp(`name="expires_at-month"[^>]*value="${month}"`));
    expect(page.text).toMatch(new RegExp(`name="expires_at-year"[^>]*value="${year}"`));
    expect(page.text).toContain('data-maxlength="255"');
  });

  it('sends the anonymous choice, and accepts today as the closing date', async () => {
    api.createPoll.mockResolvedValue({ data: { id: 9 } });
    const post = await request(mount()).post('/polls/parity/create').type('form').send({
      question: 'Q', 'options[]': ['A', 'B'], poll_type: 'ranked', is_anonymous: '1', expires_at: daysFromNow(0)
    });
    expect(post.headers.location).toContain('poll-created');
    expect(api.createPoll).toHaveBeenCalledWith('test-token', expect.objectContaining({ is_anonymous: true, poll_type: 'ranked', expires_at: daysFromNow(0) }));
  });

  it('puts the server\'s reason next to the field it is about, and keeps the form', async () => {
    api.createPoll.mockRejectedValue(refusal(422, 'VALIDATION_INVALID_VALUE', 'The closing date can be at most one year ahead.', 'expires_at'));
    const agent = request.agent(mount());
    await agent.post('/polls/parity/create').type('form').send({ question: 'Keep me', 'options[]': ['A', 'B'], expires_at: '2030-01-01', is_anonymous: '1' });
    const page = await agent.get('/polls/parity/create?status=poll-create-failed');
    expect(page.text).toContain('<a href="#poll-expires-day">The closing date can be at most one year ahead.</a>');
    expect(page.text).toContain('value="Keep me"');
    expect(page.text).toMatch(/name="is_anonymous"[^>]*checked/);
  });

  it('refuses two options that are the same', async () => {
    const agent = request.agent(mount());
    await agent.post('/polls/parity/create').type('form').send({ question: 'Q', 'options[]': ['Tea', ' tea '] });
    expect(api.createPoll).not.toHaveBeenCalled();
    const page = await agent.get('/polls/parity/create?status=poll-create-failed');
    expect(page.text).toContain(t('govuk_alpha_gamification.poll_page.options_duplicate'));
  });
});

describe('looking after your own poll', () => {
  it('offers edit, close, export and delete to the creator, and report to everyone else', async () => {
    api.getPoll.mockResolvedValue({ data: OWN });
    const own = await request(mount()).get('/polls/42');
    for (const target of ['/polls/42/edit', '/polls/42/close', '/polls/42/export']) expect(own.text).toContain(`href="${target}"`);
    expect(own.text).toContain('action="/polls/42/delete"');
    expect(own.text).not.toContain('/polls/42/report');
    expect(own.text).toContain('name="option_id"');
    api.getPoll.mockResolvedValue({ data: STANDARD });
    const other = await request(mount()).get('/polls/42');
    expect(other.text).toContain('action="/polls/42/report"');
    expect(other.text).not.toContain('/polls/42/edit');
  });

  it('edits every field before anyone has voted', async () => {
    api.getPoll.mockResolvedValue({ data: { ...OWN, expires_at: '2030-01-05T23:59:59+00:00' } });
    api.updatePoll.mockResolvedValue({ data: OWN });
    const app = mount();
    const page = await request(app).get('/polls/42/edit');
    expect(page.text).toContain('value="Which day?"');
    expect(page.text).toContain('value="Monday"');
    expect(page.text).toMatch(/name="expires_at-day"[^>]*value="5"/);
    const post = await request(app).post('/polls/42/edit').type('form').send({
      question: 'Which date?', description: '', 'options[]': ['Mon', 'Tue'], 'expires_at-day': '5', 'expires_at-month': '1', 'expires_at-year': '2030'
    });
    expect(post.headers.location).toBe('/polls/42?status=poll-updated');
    // The date was not changed, so it is not sent: the stored time must survive.
    expect(api.updatePoll).toHaveBeenCalledWith('test-token', 42, { question: 'Which date?', description: '', options: ['Mon', 'Tue'] });
  });

  it('offers only a later closing date once people have voted', async () => {
    api.getPoll.mockResolvedValue({ data: { ...OWN, total_votes: 3, can_edit_options: false, expires_at: '2030-01-05T23:59:59+00:00' } });
    const agent = request.agent(mount());
    const page = await agent.get('/polls/42/edit');
    expect(page.text).not.toContain('name="question"');
    expect(page.text).toContain(t('govuk_alpha_gamification.poll_page.edit_date_only'));
    const early = await agent.post('/polls/42/edit').type('form').send({ expires_at: '2030-01-04' });
    expect(early.headers.location).toBe('/polls/42/edit?status=poll-edit-failed');
    expect(api.updatePoll).not.toHaveBeenCalled();
    expect((await agent.get('/polls/42/edit?status=poll-edit-failed')).text).toContain(`<a href="#poll-expires-day">${t('govuk_alpha_gamification.poll_page.expires_later')}</a>`);
    await agent.post('/polls/42/edit').type('form').send({ expires_at: '2030-02-04' });
    expect(api.updatePoll).toHaveBeenCalledWith('test-token', 42, { expires_at: '2030-02-04' });
  });

  it('asks before closing, then closes', async () => {
    api.getPoll.mockResolvedValue({ data: OWN });
    api.closePoll.mockResolvedValue({ data: {} });
    const app = mount();
    const page = await request(app).get('/polls/42/close');
    expect(page.text).toContain(t('govuk_alpha_gamification.poll_page.close_warning'));
    expect(page.text).toContain('action="/polls/42/close"');
    const post = await request(app).post('/polls/42/close');
    expect(api.closePoll).toHaveBeenCalledWith('test-token', 42);
    expect(post.headers.location).toBe('/polls/42?status=poll-closed');
  });

  it('does not show the edit or close page to anyone else', async () => {
    api.getPoll.mockResolvedValue({ data: STANDARD });
    const app = mount();
    for (const page of ['edit', 'close']) {
      const response = await request(app).get(`/polls/42/${page}`);
      expect(response.headers.location).toBe('/polls/42?status=poll-not-changeable');
    }
  });

  it('reports someone else\'s poll', async () => {
    api.reportFeedItem.mockResolvedValue({ data: {} });
    const post = await request(mount()).post('/polls/42/report').type('form').send({ reason: 'Unkind' });
    expect(api.reportFeedItem).toHaveBeenCalledWith('test-token', 'poll', 42, { reason: 'Unkind' });
    expect(post.headers.location).toBe('/polls/42?status=content-reported');
  });
});

describe('poll data in the feed', () => {
  const { feedPollFrom } = require('../src/lib/poll-view');

  it('never offers one choice on a ranked poll', () => {
    const poll = feedPollFrom({ poll_type: 'ranked', is_active: true, options: [{ id: 1, text: 'A' }, { id: 2, text: 'B' }] });
    expect(poll).toMatchObject({ isRanked: true, canVote: false, canRank: true });
  });

  it('does not turn hidden numbers into zero votes', () => {
    const poll = feedPollFrom({ is_active: true, user_vote_option_id: 1, results_visible: false, options: [{ id: 1, text: 'A', vote_count: null, percentage: null }] });
    expect(poll.resultsVisible).toBe(false);
    expect(poll.options[0]).toMatchObject({ voteCount: null, percentage: null, isUserChoice: true });
  });
});

describe('what the second review found', () => {
  const RUNNING = {
    ...OWN, total_votes: 3, results_visible: true,
    options: [{ id: 7, text: 'Monday', vote_count: 2, percentage: 66.7 }, { id: 8, text: 'Tuesday', vote_count: 1, percentage: 33.3 }]
  };

  it('My polls includes the closed ones unless a status is chosen', async () => {
    api.getPolls.mockResolvedValue({ data: [], meta: {} });
    await request(mount()).get('/polls?mine=1');
    expect(api.getPolls.mock.calls[0][1]).toMatchObject({ mine: true, status: 'all' });
    await request(mount()).get('/polls?mine=1&status_filter=open');
    expect(api.getPolls.mock.calls[1][1]).toMatchObject({ mine: true, status: 'open' });
    await request(mount()).get('/polls');
    expect(api.getPolls.mock.calls[2][1]).toMatchObject({ status: 'open' });
  });

  it.each([['before', false], ['after', true]])('shows the creator the running results in the list %s they vote', async (_when, voted) => {
    api.getPolls.mockResolvedValue({ data: [{ ...RUNNING, has_voted: voted, voted_option_id: voted ? 7 : null }], meta: {} });
    const page = await request(mount()).get('/polls');
    expect(page.text).toContain(t('govuk_alpha_gamification.poll_page.results_so_far'));
    expect(page.text).toContain('66.7% - 2 votes');
    expect(page.text).not.toContain(t('govuk_alpha.polls.results_pending_note'));
    expect(page.text.includes('name="option_id"')).toBe(!voted);
  });

  it('links the creator of a ranked poll to its running results, voted or not', async () => {
    for (const voted of [false, true]) {
      api.getPolls.mockResolvedValue({ data: [{ ...RANKED, is_creator: true, results_visible: true, has_voted: voted }], meta: {} });
      const page = await request(mount()).get('/polls');
      expect(page.text).toContain(t('govuk_alpha_gamification.nav.view_ranked_poll'));
      expect(page.text).not.toContain(t('govuk_alpha.polls.results_pending_note'));
    }
  });

  it('links the creator of a ranked poll from the poll page to the running results before they vote', async () => {
    api.getPoll.mockResolvedValue({ data: { ...RANKED, is_creator: true, results_visible: true } });
    const page = await request(mount()).get('/polls/43');
    expect(page.text).toContain(t('govuk_alpha_gamification.poll_detail.rank_link'));
    expect(page.text).toContain(t('govuk_alpha_gamification.nav.view_ranked_poll'));
  });

  it('returns to the open polls of the member, when that is what they chose', async () => {
    api.votePoll.mockResolvedValue({ data: {} });
    const response = await request(mount()).post('/polls/42/vote').type('form').send({ option_id: 7, mine: '1', status_filter: 'open' });
    expect(response.headers.location).toContain('status_filter=open');
  });

  it('does not tell the creator that results are hidden while showing them', async () => {
    api.getPoll.mockResolvedValue({ data: RUNNING });
    const page = await request(mount()).get('/polls/42');
    expect(page.text).toContain('66.7% - 2 votes');
    expect(page.text).not.toContain(t('govuk_alpha.polls.results_hidden'));
  });

  it('gives the poll page an address to share', async () => {
    api.getPoll.mockResolvedValue({ data: STANDARD });
    const page = await request(mount()).get('/polls/42').set('Host', 'accessible.example.org');
    expect(page.text).toContain(t('govuk_alpha_gamification.poll_page.share_label'));
    expect(page.text).toContain('http://accessible.example.org/polls/42');
  });

  it('links a vote with no choice, made in the list, to that poll\'s first choice', async () => {
    api.getPolls.mockResolvedValue({ data: [STANDARD], meta: {} });
    const agent = request.agent(mount());
    const post = await agent.post('/polls/42/vote').type('form').send({});
    const page = await agent.get(post.headers.location.split('#')[0]);
    expect(page.text).toContain(`<a href="#poll-42-opt-7">${t('govuk_alpha_gamification.poll_page.select_option')}</a>`);
  });

  it('never says more people voted than there are members', () => {
    const { normalizePoll } = require('../src/lib/poll-view');
    const context = { t, tc: createChoiceTranslator('en'), locale: 'en', timeZone: 'UTC' };
    expect(normalizePoll({ ...STANDARD, total_votes: 14, eligible_voters: 12, turnout_percentage: 100 }, context).turnoutText).toBe('');
    expect(normalizePoll(STANDARD, context).turnoutText).toBe('12 of 40 members voted (30%)');
  });

  describe('in a feed', () => {
    const { feedPollFrom } = require('../src/lib/poll-view');
    const context = { t, tc: createChoiceTranslator('en'), locale: 'en', timeZone: 'UTC' };
    const render = (raw) => {
      const env = new nunjucks.Environment(new nunjucks.FileSystemLoader([VIEWS, GOVUK]), { autoescape: true });
      return env.renderString(
        '{% from "polls/_feed-poll.njk" import feedPollState %}{{ feedPollState(poll, "/polls/43/rank", "Q", t, tc) }}',
        { poll: feedPollFrom(raw, context), t, tc: createChoiceTranslator('en') }
      );
    };

    it('says when the poll closes and how many have voted', () => {
      const html = render({ ...STANDARD, is_active: true, has_voted: true, voted_option_id: 7, expires_at: '2030-07-05T23:59:59+00:00' });
      expect(html).toMatch(/Closes 5 July 2030(?:,| at) 23:59/);
      expect(html).toContain('12 of 40 members voted (30%)');
    });

    it('names the winner of a closed ranked poll', () => {
      const html = render({ ...RANKED, is_active: false, status: 'closed', results_visible: true, ranked_result: RESULT });
      expect(html).toContain('Repair cafe came first');
    });
  });
});
