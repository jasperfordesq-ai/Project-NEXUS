// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * A group exchange waits for a coordinator when somebody in it asked for one to look
 * over their exchanges. This file pins what the accessible site owes a member then:
 *
 * - the waiting state has its own words, on the page, in the list and in the filter;
 * - the organiser can still change or cancel it, and nobody is offered Confirm;
 * - nobody is ever told WHO asked;
 * - Start and a later change report where the exchange has gone;
 * - a refusal and its reason are shown to the organiser alone.
 */

const path = require('path');
const express = require('express');
const session = require('express-session');
const nunjucks = require('nunjucks');
const request = require('supertest');
const { createChoiceTranslator, createTranslator } = require('../src/lib/localization');
const { registerTemplateFilters } = require('../src/lib/template-filters');

jest.mock('../src/lib/api', () => ({
  ApiError: class ApiError extends Error {},
  ApiOfflineError: class ApiOfflineError extends Error {},
  callGroupExchangeApi: jest.fn(),
  previewGroupExchange: jest.fn(),
  searchUsers: jest.fn(),
  getProfile: jest.fn()
}));

const api = require('../src/lib/api');

const MOUNT = '/group-exchanges';
const VIEWS = path.join(__dirname, '..', 'src', 'views');
const GOVUK = path.join(__dirname, '..', 'node_modules', 'govuk-frontend', 'dist');
const LOCALES = ['en', 'ga', 'de', 'fr', 'it', 'pt', 'es', 'nl', 'pl', 'ja', 'ar'];
const NOTICE_FOR_ORGANISER = 'Someone in this exchange asked for a coordinator to look over their exchanges.';
const NOTICE_FOR_OTHERS = 'This exchange is waiting for a coordinator to approve it.';
const START_SENTENCE = 'If anyone in it has asked for a coordinator to look over their exchanges, a coordinator reads it first.';

function createApp() {
  const app = express();
  const env = nunjucks.configure([VIEWS, GOVUK], { autoescape: true, express: app, watch: false });
  registerTemplateFilters(env);
  env.addFilter('formatDate', (value) => String(value || ''));
  env.addFilter('nl2br', (value) => String(value || ''));
  env.addFilter('string', String);
  app.set('view engine', 'njk');
  app.set('views', VIEWS);
  app.use(express.urlencoded({ extended: true }));
  app.use(session({ secret: 'group-exchange-coordinator-test', resave: false, saveUninitialized: false }));
  app.use(MOUNT, (req, res, next) => {
    req.signedCookies = { token: 'test-token' };
    req.token = 'test-token';
    Object.assign(res.locals, {
      urlFor: (value) => String(value || '/'),
      serviceName: 'Project NEXUS',
      tenantName: 'Acme Timebank',
      isAuthenticated: true,
      csrfToken: 'test-csrf-token',
      alphaNavItems: [],
      feedbackUrl: '/feedback',
      currentPath: MOUNT,
      alphaLocaleOptions: [],
      alphaLanguageQueryParams: [],
      htmlLang: 'en',
      htmlDirection: 'ltr',
      t: createTranslator('en'),
      tc: createChoiceTranslator('en'),
      formatLocaleNumber: (value) => String(value ?? ''),
      formatLocaleDate: (value) => String(value ?? '')
    });
    next();
  }, require('../src/routes/group-exchange-actions'), require('../src/routes/group-exchanges'));
  return app;
}

function exchange(overrides = {}) {
  return {
    id: 7,
    title: 'Garden day',
    status: 'pending_broker',
    split_type: 'equal',
    total_hours: 2,
    organizer_id: 101,
    broker_id: null,
    broker_notes: null,
    coordinator_decision: null,
    participants: [
      { user_id: 101, name: 'Avery', role: 'provider', hours: 2, confirmed: false },
      { user_id: 55, name: 'Sam', role: 'receiver', hours: 2, confirmed: false }
    ],
    calculated_split: [],
    ...overrides
  };
}

const app = createApp();

async function pageFor(viewerId, data, query = '') {
  api.getProfile.mockResolvedValue({ data: { id: viewerId } });
  api.callGroupExchangeApi.mockResolvedValue({ data });
  const response = await request(app).get(`${MOUNT}/7${query}`);
  expect(response.status).toBe(200);
  return response.text;
}

async function locationAfter(pathname, before, after, body = {}) {
  api.callGroupExchangeApi.mockImplementation(async (_token, method) => ({ data: method === 'GET' ? before : after }));
  const response = await request(app).post(`${MOUNT}/7${pathname}`).type('form').send({ confirmed: '1', ...body });
  expect(response.status).toBe(302);
  return response.headers.location;
}

beforeEach(() => jest.resetAllMocks());

describe('while a group exchange waits for a coordinator', () => {
  it('tells the organiser, and leaves changing and cancelling open but not Start, Confirm or Complete', async () => {
    const html = await pageFor(101, exchange());
    expect(html).toContain('Waiting for a coordinator');
    expect(html).toContain(NOTICE_FOR_ORGANISER);
    expect(html).toContain('/group-exchanges/7/participants/55/remove');
    expect(html).toContain('Add a person');
    expect(html).toContain('/group-exchanges/7/cancel');
    expect(html).not.toContain('/group-exchanges/7/start');
    expect(html).not.toContain('/group-exchanges/7/confirm"');
    expect(html).not.toContain('/group-exchanges/7/complete');
  });

  it('tells everyone else there is nothing to do, without saying that somebody asked', async () => {
    const html = await pageFor(55, exchange());
    expect(html).toContain('Waiting for a coordinator');
    expect(html).toContain(NOTICE_FOR_OTHERS);
    expect(html).not.toContain(NOTICE_FOR_ORGANISER);
    expect(html).not.toContain('/group-exchanges/7/confirm"');
    expect(html).not.toContain('/group-exchanges/7/cancel');
  });

  it('tells the organiser, and only the organiser, when it cannot be approved as it is now', async () => {
    const problem = 'Add at least one person receiving time.';
    expect(await pageFor(101, exchange({ waiting_problem: problem }))).toContain(problem);
    expect(await pageFor(55, exchange({ waiting_problem: problem }))).not.toContain(problem);
  });

  it('is named in the list and can be filtered for', async () => {
    api.callGroupExchangeApi.mockResolvedValue({ data: { data: [exchange()], has_more: false } });
    const everything = await request(app).get(MOUNT);
    expect(everything.text).toContain('href="/group-exchanges?state=pending_broker">Waiting for a coordinator</a>');
    const response = await request(app).get(`${MOUNT}?state=pending_broker`);
    expect(response.status).toBe(200);
    expect(response.text.match(/Waiting for a coordinator/g).length).toBeGreaterThanOrEqual(2);
    expect(response.text).not.toContain('Waiting for broker');
    expect(api.callGroupExchangeApi).toHaveBeenCalledWith('test-token', 'GET', '?limit=50&status=pending_broker');
  });
});

describe('starting', () => {
  it('always says that a coordinator may read it first', async () => {
    expect(await pageFor(101, exchange({ status: 'draft' }))).toContain(START_SENTENCE);
    expect(await pageFor(101, exchange({ status: 'draft', participants: [] }))).toContain(START_SENTENCE);
  });

  it('reports what the server decided', async () => {
    expect(await locationAfter('/start', null, exchange())).toContain('status=waiting-coordinator#');
    expect(await locationAfter('/start', null, exchange({ status: 'pending_confirmation' }))).toContain('status=started#');
    expect(await pageFor(101, exchange(), '?status=waiting-coordinator')).toContain('Your exchange is now waiting for a coordinator.');
  });

  it('is not done by creating one, which only saves a draft', async () => {
    api.callGroupExchangeApi.mockResolvedValue({ data: exchange({ status: 'draft' }) });
    const response = await request(app).post(`${MOUNT}/new`).type('form').send({ title: 'Garden day', split_type: 'equal', total_hours_equal: '2' });
    expect(response.headers.location).toBe('/group-exchanges/7?status=created');
    expect(api.callGroupExchangeApi).toHaveBeenCalledTimes(1);
    expect(api.callGroupExchangeApi.mock.calls[0][3].status).toBe('draft');
  });
});

describe('changing who is taking part', () => {
  const started = exchange({ status: 'pending_confirmation' });
  const add = { participant_id: '60', role: 'receiver' };

  it('says when the change sent it back to a coordinator', async () => {
    expect(await locationAfter('/participants', started, exchange(), add)).toContain('status=back-to-coordinator#');
    expect(await locationAfter('/participants/55/remove', started, exchange())).toContain('status=back-to-coordinator#');
    expect(await pageFor(101, exchange(), '?status=back-to-coordinator')).toContain('this exchange has gone back to a coordinator');
  });

  it('does not say so when it was already waiting, or did not go back', async () => {
    expect(await locationAfter('/participants', exchange(), exchange(), add)).toContain('status=participant-added#');
    expect(await locationAfter('/participants/55/remove', exchange(), exchange())).toContain('status=participant-removed#');
    expect(await locationAfter('/participants/55/remove', started, started)).toContain('status=participant-removed#');
  });

  it('still removes the person when the exchange cannot be read first', async () => {
    api.callGroupExchangeApi.mockImplementation(async (_token, method) => {
      if (method === 'GET') throw new Error('offline');
      return { data: exchange() };
    });
    const response = await request(app).post(`${MOUNT}/7/participants/55/remove`).type('form').send({ confirmed: '1' });
    expect(response.headers.location).toContain('status=participant-removed#');
    expect(api.callGroupExchangeApi).toHaveBeenLastCalledWith('test-token', 'DELETE', '/7/participants/55');
  });
});

describe('when a coordinator did not approve it', () => {
  const refused = exchange({ status: 'cancelled', coordinator_decision: 'refused', broker_notes: 'Please <b>agree</b> the hours.' });

  it('gives the organiser the reason, escaped', async () => {
    const html = await pageFor(101, refused);
    expect(html).toContain('A coordinator did not approve this exchange');
    expect(html).toContain('Please &lt;b&gt;agree&lt;/b&gt; the hours.');
  });

  it('shows everyone else a cancelled exchange and nothing more', async () => {
    const html = await pageFor(55, refused);
    expect(html).toContain('Cancelled');
    expect(html).not.toContain('did not approve');
    expect(html).not.toContain('agree');
  });

  it('shows nothing for an approval, or on a server that sends no decision', async () => {
    const oldServer = { ...refused };
    delete oldServer.coordinator_decision;
    for (const data of [{ ...refused, coordinator_decision: 'approved' }, oldServer]) {
      const html = await pageFor(101, data);
      expect(html).not.toContain('did not approve');
      expect(html).not.toContain('agree');
    }
  });
});

describe('the words', () => {
  const KEYS = ['statuses.pending_broker', 'waiting_organiser', 'waiting_participant', 'refused_title', 'refused_reason',
    'start_coordinator', 'states.waiting-coordinator', 'states.back-to-coordinator'].map((key) => `group_exchanges.${key}`);

  it.each(LOCALES)('exist in %s, and the two waiting states read differently', (locale) => {
    const t = createTranslator(locale);
    const english = createTranslator('en');
    for (const key of KEYS) {
      expect(t(key)).toBeTruthy();
      expect(t(key)).not.toContain('group_exchanges.');
      if (locale !== 'en') expect(t(key)).not.toBe(english(key));
    }
    expect(t('group_exchanges.statuses.pending_broker')).not.toBe(t('group_exchanges.statuses.pending_confirmation'));
  });
});
