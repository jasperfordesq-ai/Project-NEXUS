// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * The two closing times of a community idea, on the accessible form (24 Dec 2026).
 *
 * The form had one text box for each, asked for "ISO date format", filled it with the
 * stored UTC text, and never sent it: a closing time typed here was thrown away without
 * a word. The boxes now hold the community's own clock, and a day without a time closes
 * at the end of that day. After that moment the page still offered the form for a new idea,
 * and answered it with "Something went wrong". Real pages; only the API's answers are made up.
 */

const request = require('supertest');
const signature = require('cookie-signature');
const { createTranslator, SUPPORTED_LOCALES } = require('../src/lib/localization');

jest.mock('../src/lib/api', () => require('./support/api-mock').apiMockFactory([
  'validateToken', 'getUnreadCount', 'getTenants', 'getTenantBootstrap', 'getProfile', 'callIdeationApi'
]));

const COOKIE_SECRET = 'test-secret-at-least-32-characters';
process.env.COOKIE_SECRET = COOKIE_SECRET;
process.env.SESSION_SECRET = 'test-session-secret-32-chars!!';
process.env.NODE_ENV = 'test';

const COMMUNITY = {
  id: 2,
  name: 'Acme Timebank',
  slug: 'acme',
  features: { ideation_challenges: true },
  settings: { timezone: 'Europe/London' }
};
const HINT = 'govuk_alpha_ideation.form.deadline_hint';

describe('the closing times of a community idea', () => {
  let app;
  let api;
  let agent;
  let stored;
  let ideas;
  let refusal;

  beforeAll(() => {
    app = require('../src/server');
    api = require('../src/lib/api');
  });

  beforeEach(() => {
    agent = request.agent(app);
    stored = { id: 7, title: 'Greener streets', description: 'More trees.', status: 'open', accepting_submissions: true };
    ideas = [];
    refusal = null;
    api.getTenants.mockResolvedValue({ data: [{ id: 2, name: COMMUNITY.name, slug: COMMUNITY.slug }] });
    api.getTenantBootstrap.mockResolvedValue({ data: COMMUNITY });
    api.getUnreadCount.mockResolvedValue({ data: { count: 0 } });
    api.getProfile.mockResolvedValue({ data: { id: 5, role: 'tenant_admin' } });
    api.callIdeationApi.mockReset();
    api.callIdeationApi.mockImplementation(async (_token, method, path) => {
      if (method === 'POST' && refusal) throw refusal;
      if (path === '/ideation-challenges/7') return { data: stored };
      return { data: path.startsWith('/ideation-challenges/7/ideas') ? ideas : [] };
    });
  });

  const signedIn = (call) => call.set('Cookie', 'token=' + encodeURIComponent('s:' + signature.sign('token:test', COOKIE_SECRET)));
  const open = async (path) => {
    const response = await signedIn(agent.get(`/acme/accessible${path}`));
    expect(response.status).toBe(200);
    return response.text;
  };
  /** What the four boxes of one closing time hold, by the names they are sent under. */
  const boxes = (html, name) => Object.fromEntries(['day', 'month', 'year', 'time'].map((part) => {
    const input = html.match(new RegExp(`<input[^>]*name="${name}-${part}"[^>]*>`))?.[0];
    return [`${name}-${part}`, input?.match(/ value="([^"]*)"/)?.[1] ?? (input ? '' : undefined)];
  }));
  const when = (name, day, month, year, time) => ({
    [`${name}-day`]: day, [`${name}-month`]: month, [`${name}-year`]: year, [`${name}-time`]: time
  });
  const save = async (path, fields) => {
    const csrf = (await open(path)).match(/name="_csrf" value="([^"]+)"/)[1];
    return signedIn(agent.post(`/acme/accessible${path}`)).type('form')
      .send({ _csrf: csrf, title: 'Greener streets', description: 'More trees.', ...fields });
  };
  const sent = () => api.callIdeationApi.mock.calls.filter(([, method]) => method !== 'GET').map(([, , , data]) => data);

  const FORMS = [['a new challenge', '/ideation/new'], ['an existing challenge', '/ideation/7/edit']];

  it.each(FORMS)('go to the server as they were typed for %s', async (_which, path) => {
    await save(path, {
      ...when('submission_deadline', '15', '7', '2027', '8pm'),
      ...when('voting_deadline', '31', '7', '2027', '')
    });
    expect(sent()).toEqual([expect.objectContaining({ submission_deadline: '2027-07-15T20:00', voting_deadline: '2027-07-31' })]);
  });

  it('are taken away when the boxes are emptied', async () => {
    await save('/ideation/7/edit', { ...when('submission_deadline', '', '', '', ''), ...when('voting_deadline', '', '', '', '') });
    expect(sent()).toEqual([expect.objectContaining({ submission_deadline: null, voting_deadline: null })]);
  });

  // A page opened before this change holds the stored UTC text in a single box.
  it('are left alone by a page that is still open in its old form', async () => {
    await save('/ideation/7/edit', { submission_deadline: '2027-07-15 19:00:00', voting_deadline: '' });
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).not.toHaveProperty('submission_deadline');
    expect(sent()[0]).not.toHaveProperty('voting_deadline');
  });

  it('come back on the community’s own clock, and saving without a change does not move them', async () => {
    Object.assign(stored, { submission_deadline: '2027-07-15T20:00:00+01:00', voting_deadline: '2027-07-31T23:59:59+01:00' });
    const html = await open('/ideation/7/edit');
    const shown = { ...boxes(html, 'submission_deadline'), ...boxes(html, 'voting_deadline') };
    expect(shown).toEqual({
      ...when('submission_deadline', '15', '7', '2027', '20:00'),
      ...when('voting_deadline', '31', '7', '2027', '23:59')
    });
    await save('/ideation/7/edit', shown);
    expect(sent()).toEqual([expect.objectContaining({ submission_deadline: '2027-07-15T20:00', voting_deadline: '2027-07-31T23:59' })]);
  });

  it('are shown on the page of the challenge at the time that was typed', async () => {
    Object.assign(stored, { submission_deadline: '2027-07-15T20:00:00+01:00', voting_deadline: '2027-01-31T23:59:59+00:00' });
    const html = await open('/ideation/7');
    expect(html).toContain('<dd class="govuk-summary-list__value">15 July 2027 at 20:00</dd>');
    expect(html).toContain('<dd class="govuk-summary-list__value">31 January 2027 at 23:59</dd>');
  });

  it.each(FORMS)('are refused with a reason when they are not real, for %s', async (_which, path) => {
    const typed = {
      ...when('submission_deadline', '31', '2', '2027', '8pm'),
      ...when('voting_deadline', '15', '3', '2027', '25:00')
    };
    const answer = await save(path, { ...typed, title: 'Safer crossings' });
    expect(answer.status).toBe(302);
    expect(sent()).toEqual([]);

    const html = await open(answer.headers.location.replace('/acme/accessible', ''));
    expect(html).toMatch(/<title>\s*Error: /);
    expect(html).toContain('<a href="#submission_deadline-day">Enter a real date</a>');
    expect(html).toContain('<a href="#voting_deadline-time">Enter a real time, like 9:30am</a>');
    expect(html).toMatch(/id="submission_deadline-error"[^>]*>\s*<span class="govuk-visually-hidden">Error:<\/span> Enter a real date/);
    expect(html).toMatch(/id="voting_deadline-time-error"[^>]*>\s*<span class="govuk-visually-hidden">Error:<\/span> Enter a real time, like 9:30am/);
    // Nothing that was typed is lost.
    expect({ ...boxes(html, 'submission_deadline'), ...boxes(html, 'voting_deadline') }).toEqual(typed);
    expect(html).toContain('value="Safer crossings"');

    const again = await open(path);
    expect(again).not.toContain('govuk-error-summary');
    expect(again).not.toMatch(/<title>\s*Error: /);
  });

  it('need a day when there is a time', async () => {
    const answer = await save('/ideation/new', when('submission_deadline', '', '', '', '20:00'));
    expect(sent()).toEqual([]);
    expect(await open(answer.headers.location.replace('/acme/accessible', '')))
      .toContain('<a href="#submission_deadline-day">Enter a day</a>');
  });

  it('say whose clock they are on', async () => {
    const html = await open('/ideation/new');
    const hint = 'Use your community’s time (Europe/London). If you leave the time empty, it closes at the end of that day.';
    expect(html.split(hint)).toHaveLength(3);
  });

  describe('and what the page still offers', () => {
    const REASONS = [
      ['the time has passed', 'deadline', 'The submission deadline has passed.'],
      ['this member has reached the limit', 'limit', 'You have reached the limit of 3 ideas for this challenge.'],
      ['this part of the challenge is over', 'phase', 'This challenge is not accepting new ideas.']
    ];
    const takeNoMoreIdeas = (reason) => Object.assign(stored, {
      accepting_submissions: false, submission_unavailable_reason: reason, max_ideas_per_user: 3
    });
    const summary = (html) => html.match(/<div class="govuk-error-summary"[\s\S]*?<\/ul>/)?.[0];
    const send = async (path, fields) => {
      const csrf = (await open('/ideation/7')).match(/name="_csrf" value="([^"]+)"/)[1];
      refusal = Object.assign(new Error('Refused.'), { status: 409 });
      takeNoMoreIdeas('deadline');
      const answer = await signedIn(agent.post(`/acme/accessible${path}`)).type('form').send({ _csrf: csrf, ...fields });
      return open(answer.headers.location.replace('/acme/accessible', ''));
    };

    it.each(REASONS)('says why instead of showing the form for a new idea when %s', async (_why, reason, words) => {
      const before = await open('/ideation/7');
      expect(before).toContain('name="idea_title"');
      expect(before).not.toContain(words);

      takeNoMoreIdeas(reason);
      const after = await open('/ideation/7');
      expect(after).not.toContain('name="idea_title"');
      expect(after).toContain(words);
      expect(before).toContain('Be the first.');
      expect(after).not.toContain('Be the first.');
      expect(after).toContain('No ideas yet');
    });

    it('gives back what somebody was still writing, with the reason', async () => {
      const html = await send('/ideation/7/ideas', { idea_title: 'Plant fruit trees', idea_content: 'Apples and pears.' });
      expect(summary(html)).toContain('<a href="#idea_title">The submission deadline has passed.</a>');
      expect(html).toMatch(/name="idea_title"[^>]* value="Plant fruit trees"/);
      expect(html).toContain('>Apples and pears.</textarea>');
      expect(await open('/ideation/7')).not.toContain('Plant fruit trees');
    });

    it('does not blame the closing time of ideas for a vote that failed', async () => {
      const html = await send('/ideation/7/ideas/9/vote', {});
      expect(summary(html)).toContain('Something went wrong. Please try again.');
      expect(summary(html)).not.toContain('The submission deadline has passed.');
    });

    it('has a vote button only for the ideas that take a vote', async () => {
      ideas = [{ id: 9, title: 'Benches', can_vote: true }, { id: 10, title: 'My own idea', can_vote: false }];
      const html = await open('/ideation/7');
      expect(html).toContain('/ideation/7/ideas/9/vote"');
      expect(html).not.toContain('/ideation/7/ideas/10/vote"');
    });
  });

  it('explain themselves in every language', () => {
    const hints = SUPPORTED_LOCALES.map((locale) => createTranslator(locale)(HINT, { timezone: 'Europe/London' }));
    expect(hints).toHaveLength(11);
    expect(new Set(hints).size).toBe(11);
    for (const hint of hints) {
      expect(hint).toContain('Europe/London');
      expect(hint).not.toMatch(/deadline_hint|:timezone|YYYY/);
    }
  });
});
